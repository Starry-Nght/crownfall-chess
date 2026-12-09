import { useState } from 'react';
import {
  PIECE_TO_SKILL,
  SKILL_CATALOG,
  type SkillDefinition,
} from '../engine/skills';
import type {
  ChessGameState,
  PieceColor,
  PieceStatusKind,
  PieceType,
  SkillId,
} from '../types';
import {
  AegisIcon,
  BeamIcon,
  CloseIcon,
  EnergyBoltIcon,
  LightningIcon,
  NovaIcon,
  PIECE_NAME,
  PIECE_UNICODE,
  ShieldIcon,
  SwapIcon,
} from './Icons';

export interface ActiveSkillTargeting {
  skillId: SkillId;
  sourceSquare: string;
  targets: string[];
}

interface SkillDockProps {
  state: ChessGameState;
  activePlayerColor: PieceColor;
  canActNow: boolean;
  selectedSquare: string | null;
  targeting: ActiveSkillTargeting | null;
  canCastPieceSkill: (skillId: SkillId, sourceSquare: string) => boolean;
  onArmSkill: (skillId: SkillId, sourceSquare: string) => void;
  onCastSelfSkill: (skillId: SkillId, sourceSquare: string) => void;
  onCancelTargeting: () => void;
}

const PIECE_ORDER: PieceType[] = ['p', 'n', 'b', 'r', 'q', 'k'];

const STATUS_LABELS: Record<PieceStatusKind, string> = {
  shielded: 'Shielded',
  frozen: 'Frozen',
  aegis: 'Aegis',
  disarmed: 'Disarmed',
};

function renderSkillIcon(skillId: SkillId, size = 16) {
  switch (skillId) {
    case 'iron-phalanx':
      return <ShieldIcon size={size} />;
    case 'phantom-blink':
      return <LightningIcon size={size} />;
    case 'phase-beam':
      return <BeamIcon size={size} />;
    case 'siege-swap':
      return <SwapIcon size={size} />;
    case 'royal-nova':
      return <NovaIcon size={size} />;
    case 'sovereign-aegis':
      return <AegisIcon size={size} />;
  }
}

export function SkillDock({
  state,
  activePlayerColor,
  canActNow,
  selectedSquare,
  targeting,
  canCastPieceSkill,
  onArmSkill,
  onCastSelfSkill,
  onCancelTargeting,
}: SkillDockProps) {
  const [inspectedPieceType, setInspectedPieceType] = useState<PieceType>('p');

  if (state.skills.variant !== 'gambit') return null;

  const mySkillState = state.skills[activePlayerColor];
  const selectedPiece = selectedSquare
    ? state.pieces.find((p) => p.square === selectedSquare) ?? null
    : null;

  const focusedType: PieceType =
    targeting
      ? SKILL_CATALOG[targeting.skillId].pieceType
      : selectedPiece && selectedPiece.color === activePlayerColor
        ? selectedPiece.type
        : inspectedPieceType;

  const focusedSkill: SkillDefinition = SKILL_CATALOG[PIECE_TO_SKILL[focusedType]];
  const cooldownLeft = mySkillState.cooldowns[focusedSkill.id];

  // Resolve source square: selected matching piece, else first castable friendly piece of that type
  const matchingPieces = state.pieces.filter(
    (p) => p.color === activePlayerColor && p.type === focusedType
  );
  const preferredSource =
    selectedPiece && selectedPiece.color === activePlayerColor && selectedPiece.type === focusedType
      ? selectedPiece.square
      : (matchingPieces.find((p) => canCastPieceSkill(focusedSkill.id, p.square))?.square ??
          matchingPieces[0]?.square ??
          null);

  const isCastable =
    canActNow &&
    preferredSource !== null &&
    canCastPieceSkill(focusedSkill.id, preferredSource);

  const isSelfCast =
    focusedSkill.id === 'iron-phalanx' ||
    focusedSkill.id === 'royal-nova' ||
    focusedSkill.id === 'sovereign-aegis';

  let disabledReason: string | null = null;
  if (!canActNow) {
    disabledReason = 'Wait for your turn';
  } else if (mySkillState.skillCastThisTurn) {
    disabledReason = '1 skill per turn used';
  } else if (cooldownLeft > 0) {
    disabledReason = `Cooldown: ${cooldownLeft}t`;
  } else if (mySkillState.energy < focusedSkill.cost) {
    disabledReason = `Needs ${focusedSkill.cost} Energy`;
  } else if (!preferredSource) {
    disabledReason = `No ${PIECE_NAME[focusedType]} on board`;
  } else if (!isCastable) {
    disabledReason = 'No legal targets right now';
  }

  const handleCastClick = () => {
    if (!preferredSource || !isCastable) return;
    if (isSelfCast) {
      onCastSelfSkill(focusedSkill.id, preferredSource);
    } else {
      onArmSkill(focusedSkill.id, preferredSource);
    }
  };

  return (
    <section className="skill-dock" aria-label="Crownfall Gambit tactical skills">
      <div className="skill-dock-header">
        <div className="skill-dock-title-row">
          <EnergyBoltIcon size={15} />
          <h2 className="skill-dock-heading">Gambit Skills</h2>
        </div>
        <span className="skill-energy-pill" aria-label={`Your Crown Energy ${mySkillState.energy} of 10`}>
          {mySkillState.energy} / 10
        </span>
      </div>

      {/* 6 Piece Skill Quick-Picker */}
      <div className="skill-picker-grid" role="group" aria-label="Select piece ability">
        {PIECE_ORDER.map((pt) => {
          const skill = SKILL_CATALOG[PIECE_TO_SKILL[pt]];
          const cd = mySkillState.cooldowns[skill.id];
          const hasReady =
            canActNow &&
            state.pieces.some(
              (p) => p.color === activePlayerColor && p.type === pt && canCastPieceSkill(skill.id, p.square)
            );
          const isFocused = focusedType === pt;

          return (
            <button
              key={pt}
              type="button"
              className={`skill-slot-btn ${isFocused ? 'skill-slot-btn--selected' : ''} ${
                hasReady ? 'skill-slot-btn--ready' : ''
              }`}
              aria-pressed={isFocused}
              aria-label={`${PIECE_NAME[pt]}: ${skill.name}, cost ${skill.cost} energy${
                cd > 0 ? `, cooldown ${cd} turns` : ''
              }`}
              title={`${skill.name} (${skill.cost} Energy)`}
              onClick={() => {
                setInspectedPieceType(pt);
                if (targeting && targeting.skillId !== skill.id) {
                  onCancelTargeting();
                }
              }}
            >
              <span className="skill-slot-glyph" aria-hidden="true">
                {PIECE_UNICODE[activePlayerColor][pt]}
              </span>
              <span className="skill-slot-meta">
                {cd > 0 ? `CD ${cd}` : `${skill.cost}E`}
              </span>
            </button>
          );
        })}
      </div>

      {/* Focused Skill Detail & Cast Controls */}
      <div className="skill-detail-card">
        <div className="skill-detail-top">
          <div className="skill-name-row">
            <span className="skill-icon-badge" style={{ color: focusedSkill.accentHex }}>
              {renderSkillIcon(focusedSkill.id, 16)}
            </span>
            <div>
              <div className="skill-name">{focusedSkill.name}</div>
              <div className="skill-submeta">
                {PIECE_NAME[focusedSkill.pieceType]}
                {preferredSource ? ` (${preferredSource})` : ''} · Cost {focusedSkill.cost} · CD{' '}
                {focusedSkill.cooldown}
              </div>
            </div>
          </div>
          <span
            className={`skill-action-tag ${
              focusedSkill.actionType === 'free' ? 'skill-action-tag--free' : 'skill-action-tag--turn'
            }`}
          >
            {focusedSkill.actionType === 'free' ? 'Free' : 'Turn'}
          </span>
        </div>

        <p className="skill-desc">{focusedSkill.shortDesc}</p>

        {targeting ? (
          <div className="skill-targeting-bar" role="status">
            <span className="skill-targeting-hint">
              Click a highlighted square ({targeting.targets.length}) or press Esc
            </span>
            <button
              type="button"
              className="btn btn--danger skill-cancel-btn"
              onClick={onCancelTargeting}
            >
              <CloseIcon size={14} />
              <span>Cancel (Esc)</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            className={`btn ${isCastable ? 'btn--primary' : ''} skill-cast-btn`}
            disabled={!isCastable}
            onClick={handleCastClick}
          >
            {renderSkillIcon(focusedSkill.id, 15)}
            <span>
              {isCastable && preferredSource
                ? isSelfCast
                  ? `Cast ${focusedSkill.name} (${preferredSource})`
                  : `Target ${focusedSkill.name} (${preferredSource})`
                : disabledReason ?? 'Unavailable'}
            </span>
          </button>
        )}
      </div>

      {/* Active Board Status Effects */}
      {state.skills.statuses.length > 0 ? (
        <div className="status-badges-wrap" aria-label="Active piece statuses">
          {state.skills.statuses.map((st) => (
            <span
              key={`${st.square}-${st.kind}`}
              className={`status-badge status-badge--${st.kind}`}
            >
              <strong>{st.square}</strong> {STATUS_LABELS[st.kind]}
            </span>
          ))}
        </div>
      ) : null}
    </section>
  );
}
