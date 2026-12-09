import { searchBestMove, DIFFICULTY_PRESETS } from './aiSearch';
import type { DifficultyId, PromotionPiece } from '../types';

export interface WorkerSearchRequest {
  type: 'search';
  searchId: number;
  fen: string;
  difficulty: DifficultyId;
  isHint?: boolean;
}

export interface WorkerCancelRequest {
  type: 'cancel';
  searchId: number;
}

export type WorkerRequest = WorkerSearchRequest | WorkerCancelRequest;

export interface WorkerSearchResponse {
  type: 'result';
  searchId: number;
  bestMove: { from: string; to: string; promotion?: PromotionPiece } | null;
  score: number;
  depthReached: number;
  nodesSearched: number;
  aborted: boolean;
}

let activeSearchId = 0;

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (msg.type === 'cancel') {
    if (msg.searchId === activeSearchId) {
      activeSearchId = -1;
    }
    return;
  }

  activeSearchId = msg.searchId;
  const preset = msg.isHint ? DIFFICULTY_PRESETS.master : DIFFICULTY_PRESETS[msg.difficulty];

  const result = searchBestMove(msg.fen, {
    maxDepth: preset.maxDepth,
    timeBudgetMs: preset.timeBudgetMs,
    randomnessCp: msg.isHint ? 0 : preset.randomnessCp,
    shouldAbort: () => activeSearchId !== msg.searchId,
  });

  const response: WorkerSearchResponse = {
    type: 'result',
    searchId: msg.searchId,
    bestMove: result.bestMove,
    score: result.score,
    depthReached: result.depthReached,
    nodesSearched: result.nodesSearched,
    aborted: result.aborted,
  };

  self.postMessage(response);
};
