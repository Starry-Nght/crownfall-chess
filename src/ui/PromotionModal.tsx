import { useEffect } from 'react';
import type { PieceColor, PromotionPiece } from '../types';
import { PIECE_NAME, PIECE_UNICODE } from './Icons';

interface PromotionModalProps {
  color: PieceColor;
  onSelect: (piece: PromotionPiece) => void;
  onCancel: () => void;
}

const CHOICES: PromotionPiece[] = ['q', 'r', 'b', 'n'];

export function PromotionModal({ color, onSelect, onCancel }: PromotionModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        className="modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="promotion-modal-title"
      >
        <div className="modal-header">
          <h2 id="promotion-modal-title" className="modal-title">
            Promote Pawn
          </h2>
        </div>

        <div className="promotion-grid">
          {CHOICES.map((piece) => (
            <button
              key={piece}
              type="button"
              className="promotion-choice"
              onClick={() => onSelect(piece)}
            >
              <span style={{ fontSize: '2rem', lineHeight: 1 }} aria-hidden="true">
                {PIECE_UNICODE[color][piece]}
              </span>
              <span>{PIECE_NAME[piece]}</span>
            </button>
          ))}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn" onClick={onCancel}>
            Cancel Move
          </button>
        </div>
      </div>
    </div>
  );
}
