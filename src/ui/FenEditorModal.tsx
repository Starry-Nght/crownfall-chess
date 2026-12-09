import { useEffect, useState } from 'react';
import { STANDARD_START_FEN, validateFenPosition } from '../engine/chessEngine';
import type { PieceColor } from '../types';
import { CloseIcon } from './Icons';

interface FenEditorModalProps {
  open: boolean;
  onStartFromFen: (fen: string) => void;
  onClose: () => void;
}

const PRESET_POSITIONS: Array<{ label: string; fen: string }> = [
  { label: 'Standard Start', fen: STANDARD_START_FEN },
  { label: 'Castling Ready', fen: 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1' },
  { label: 'En Passant', fen: '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1' },
  { label: 'Promotion Race', fen: '4k3/1P6/8/8/8/8/6p1/4K3 w - - 0 1' },
  {
    label: 'Mate in 1',
    fen: 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4',
  },
];

const PALETTE: Array<{ code: string | null; glyph: string; label: string }> = [
  { code: 'K', glyph: '♔', label: 'White King' },
  { code: 'Q', glyph: '♕', label: 'White Queen' },
  { code: 'R', glyph: '♖', label: 'White Rook' },
  { code: 'B', glyph: '♗', label: 'White Bishop' },
  { code: 'N', glyph: '♘', label: 'White Knight' },
  { code: 'P', glyph: '♙', label: 'White Pawn' },
  { code: 'k', glyph: '♚', label: 'Black King' },
  { code: 'q', glyph: '♛', label: 'Black Queen' },
  { code: 'r', glyph: '♜', label: 'Black Rook' },
  { code: 'b', glyph: '♝', label: 'Black Bishop' },
  { code: 'n', glyph: '♞', label: 'Black Knight' },
  { code: 'p', glyph: '♟', label: 'Black Pawn' },
  { code: null, glyph: '×', label: 'Erase square' },
];

const CODE_TO_GLYPH: Record<string, string> = Object.fromEntries(
  PALETTE.filter((p) => p.code !== null).map((p) => [p.code as string, p.glyph])
);

function parseBoardGrid(fen: string): (string | null)[][] {
  const rows: (string | null)[][] = [];
  const boardPart = fen.trim().split(/\s+/)[0] ?? '';
  const ranks = boardPart.split('/');
  for (let r = 0; r < 8; r++) {
    const row: (string | null)[] = [];
    const str = ranks[r] ?? '8';
    for (const ch of str) {
      const num = parseInt(ch, 10);
      if (!Number.isNaN(num)) {
        for (let k = 0; k < num; k++) row.push(null);
      } else {
        row.push(ch);
      }
    }
    while (row.length < 8) row.push(null);
    rows.push(row.slice(0, 8));
  }
  return rows;
}

function encodeBoardGrid(grid: (string | null)[][], turn: PieceColor): string {
  const rankStrings = grid.map((row) => {
    let out = '';
    let empty = 0;
    for (const cell of row) {
      if (!cell) {
        empty += 1;
      } else {
        if (empty > 0) {
          out += String(empty);
          empty = 0;
        }
        out += cell;
      }
    }
    if (empty > 0) out += String(empty);
    return out;
  });
  return `${rankStrings.join('/')} ${turn} - - 0 1`;
}

export function FenEditorModal({ open, onStartFromFen, onClose }: FenEditorModalProps) {
  const [fenInput, setFenInput] = useState(STANDARD_START_FEN);
  const [selectedBrush, setSelectedBrush] = useState<string | null>('Q');
  const [sideToMove, setSideToMove] = useState<PieceColor>('w');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const validation = validateFenPosition(fenInput);
  const grid = parseBoardGrid(fenInput);

  const handleSquareClick = (r: number, c: number) => {
    const next = grid.map((row) => [...row]);
    // Clicking an occupied square with the same piece clears it
    next[r][c] = next[r][c] === selectedBrush ? null : selectedBrush;
    setFenInput(encodeBoardGrid(next, sideToMove));
  };

  const handleSideChange = (nextSide: PieceColor) => {
    setSideToMove(nextSide);
    const parts = fenInput.trim().split(/\s+/);
    if (parts.length === 6) {
      parts[1] = nextSide;
      setFenInput(parts.join(' '));
    } else {
      setFenInput(encodeBoardGrid(grid, nextSide));
    }
  };

  const handleClearToKings = () => {
    setFenInput(`4k3/8/8/8/8/8/8/4K3 ${sideToMove} - - 0 1`);
  };

  const handleApplyPreset = (fen: string) => {
    setFenInput(fen);
    const turn = fen.split(' ')[1] === 'b' ? 'b' : 'w';
    setSideToMove(turn);
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="fen-editor-title"
      >
        <div className="modal-header">
          <h2 id="fen-editor-title" className="modal-title">
            Board Editor &amp; Load FEN
          </h2>
          <button
            type="button"
            className="btn btn--icon"
            aria-label="Close board editor"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>

        <div className="field-group">
          <span className="field-label">Quick Presets</span>
          <div className="fen-palette">
            {PRESET_POSITIONS.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="btn"
                style={{ minHeight: '38px', padding: '6px 10px', fontSize: '0.82rem' }}
                onClick={() => handleApplyPreset(preset.fen)}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>

        <div className="fen-palette" role="group" aria-label="Piece brush palette">
          {PALETTE.map((item) => (
            <button
              key={item.label}
              type="button"
              className="fen-palette-btn"
              aria-label={item.label}
              aria-pressed={selectedBrush === item.code}
              onClick={() => setSelectedBrush(item.code)}
            >
              <span aria-hidden="true">{item.glyph}</span>
            </button>
          ))}
        </div>

        <div className="fen-editor-grid" role="grid" aria-label="Board position painter">
          {grid.map((row, r) =>
            row.map((cell, c) => {
              const isLight = (r + c) % 2 === 0;
              const sqName = `${String.fromCharCode(97 + c)}${8 - r}`;
              return (
                <button
                  key={sqName}
                  type="button"
                  className={`fen-square ${isLight ? 'fen-square--light' : 'fen-square--dark'}`}
                  aria-label={`Square ${sqName}, ${cell ? cell : 'empty'}`}
                  onClick={() => handleSquareClick(r, c)}
                >
                  <span aria-hidden="true">{cell ? CODE_TO_GLYPH[cell] ?? '' : ''}</span>
                </button>
              );
            })
          )}
        </div>

        <div className="settings-row">
          <div className="segmented-row" style={{ flex: 1 }} role="group" aria-label="Side to move">
            <button
              type="button"
              className="choice-btn"
              aria-pressed={sideToMove === 'w'}
              onClick={() => handleSideChange('w')}
            >
              White to Move
            </button>
            <button
              type="button"
              className="choice-btn"
              aria-pressed={sideToMove === 'b'}
              onClick={() => handleSideChange('b')}
            >
              Black to Move
            </button>
          </div>
          <button type="button" className="btn" onClick={handleClearToKings}>
            Kings Only
          </button>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="fen-text-input">
            FEN String
          </label>
          <input
            id="fen-text-input"
            name="fen"
            type="text"
            className="text-input"
            spellCheck={false}
            autoComplete="off"
            placeholder="Paste 6-field FEN string…"
            value={fenInput}
            onChange={(e) => setFenInput(e.target.value)}
            aria-invalid={!validation.valid}
            aria-describedby="fen-validation-msg"
          />
          <p id="fen-validation-msg" className="inline-error" role="alert">
            {validation.valid ? '' : validation.error}
          </p>
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!validation.valid}
            onClick={() => onStartFromFen(fenInput.trim())}
          >
            Play Custom Position
          </button>
        </div>
      </div>
    </div>
  );
}
