import type { DifficultyId, PromotionPiece, SkillGameState } from '../types';
import type { AiSkillCast } from './aiSearch';
import type { WorkerRequest, WorkerSearchResponse } from './chessAi.worker';

export interface AiMoveSuggestion {
  from?: string;
  to?: string;
  promotion?: PromotionPiece;
  skillCast?: AiSkillCast;
  score: number;
  depthReached: number;
  nodesSearched: number;
}

/**
 * Lazy-loaded Web Worker client for off-main-thread chess AI and hints.
 * Spawns the worker only on first search request and supports hard cancellation
 * whenever the player restarts, undoes, or exits to menu.
 */
export class ChessAiClient {
  private worker: Worker | null = null;
  private nextSearchId = 1;
  private pending: {
    searchId: number;
    resolve: (res: AiMoveSuggestion | null) => void;
  } | null = null;

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./chessAi.worker.ts', import.meta.url), {
        type: 'module',
      });
      this.worker.onmessage = (event: MessageEvent<WorkerSearchResponse>) => {
        const data = event.data;
        if (!this.pending || data.searchId !== this.pending.searchId) return;
        const { resolve } = this.pending;
        this.pending = null;
        if (data.aborted || (!data.bestMove && !data.skillCast)) {
          resolve(null);
          return;
        }
        resolve({
          from: data.bestMove?.from,
          to: data.bestMove?.to,
          promotion: data.bestMove?.promotion,
          skillCast: data.skillCast,
          score: data.score,
          depthReached: data.depthReached,
          nodesSearched: data.nodesSearched,
        });
      };
      this.worker.onerror = () => {
        if (this.pending) {
          const { resolve } = this.pending;
          this.pending = null;
          resolve(null);
        }
      };
    }
    return this.worker;
  }

  requestMove(
    fen: string,
    difficulty: DifficultyId,
    isHint = false,
    skillState?: SkillGameState
  ): Promise<AiMoveSuggestion | null> {
    this.cancelCurrent();
    const searchId = this.nextSearchId++;
    const worker = this.ensureWorker();

    return new Promise<AiMoveSuggestion | null>((resolve) => {
      this.pending = { searchId, resolve };
      const req: WorkerRequest = {
        type: 'search',
        searchId,
        fen,
        difficulty,
        isHint,
        skillState,
      };
      worker.postMessage(req);
    });
  }

  cancelCurrent(): void {
    if (!this.pending) return;
    const { searchId, resolve } = this.pending;
    this.pending = null;
    if (this.worker) {
      const cancelMsg: WorkerRequest = { type: 'cancel', searchId };
      this.worker.postMessage(cancelMsg);
    }
    resolve(null);
  }

  dispose(): void {
    this.cancelCurrent();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }
}
