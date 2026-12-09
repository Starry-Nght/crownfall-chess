import { useState } from 'react';
import type { RoomIdentity, RoomSnapshot } from '../net/roomProtocol';
import type { ConnectionState } from '../net/roomClient';
import type { RuleVariant } from '../types';
import { CopyIcon, EnergyBoltIcon, SwapIcon } from './Icons';

interface RoomLobbyProps {
  room: RoomSnapshot;
  identity: RoomIdentity;
  connectionState: ConnectionState;
  errorMessage: string | null;
  onToggleReady: (ready: boolean) => void;
  onSwapColors: () => void;
  onSetVariant: (variant: RuleVariant) => void;
  onStartMatch: () => void;
  onLeaveRoom: () => void;
}

export function RoomLobby({
  room,
  identity,
  connectionState,
  errorMessage,
  onToggleReady,
  onSwapColors,
  onSetVariant,
  onStartMatch,
  onLeaveRoom,
}: RoomLobbyProps) {
  const [copiedField, setCopiedField] = useState<'code' | 'link' | null>(null);

  const isHost = identity.seat === 'host';
  const mySeat = isHost ? room.host : room.guest;
  const inviteUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}${window.location.pathname}?room=${room.roomCode}`
      : `?room=${room.roomCode}`;

  const copyText = async (value: string, kind: 'code' | 'link') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(kind);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Fallback for restricted clipboard environments
      const area = document.createElement('textarea');
      area.value = value;
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      try {
        document.execCommand('copy');
        setCopiedField(kind);
        window.setTimeout(() => setCopiedField(null), 1800);
      } finally {
        document.body.removeChild(area);
      }
    }
  };

  const canStart = isHost && Boolean(room.guest && room.guest.connected && room.guest.ready);

  return (
    <main id="main-content" className="menu-overlay">
      <section className="menu-card room-lobby-card" aria-labelledby="room-lobby-title">
        <header className="menu-header">
          <div className="lobby-title-row">
            <h1 id="room-lobby-title" className="menu-title" style={{ fontSize: '1.65rem' }}>
              Room Lobby
            </h1>
            <span
              className={`conn-pill ${
                connectionState === 'connected' ? 'conn-pill--ok' : 'conn-pill--warn'
              }`}
              role="status"
            >
              {connectionState === 'connected' ? 'Connected' : 'Reconnecting…'}
            </span>
          </div>
          <p className="menu-subtitle">
            {room.variant === 'gambit' ? 'Skill Chess (Gambit)' : 'Classic Chess'} ·{' '}
            {room.timeControl.category}: {room.timeControl.label} · Match {room.matchCount}
          </p>
        </header>

        {isHost ? (
          <div className="field-group">
            <span className="field-label" id="lobby-variant-label">
              Ruleset
            </span>
            <div className="segmented-row" role="group" aria-labelledby="lobby-variant-label">
              <button
                type="button"
                className="choice-btn"
                aria-pressed={room.variant === 'classic'}
                onClick={() => onSetVariant('classic')}
              >
                Classic Chess
              </button>
              <button
                type="button"
                className="choice-btn"
                aria-pressed={room.variant === 'gambit'}
                onClick={() => onSetVariant('gambit')}
              >
                <EnergyBoltIcon size={14} />
                <span>Skill Chess (Gambit)</span>
              </button>
            </div>
          </div>
        ) : null}

        <div className="room-code-box" aria-label="Room invite details">
          <div className="room-code-row">
            <div>
              <span className="stat-label">Room Code</span>
              <div className="room-code-value" translate="no">
                {room.roomCode}
              </div>
            </div>
            <div className="room-copy-actions">
              <button
                type="button"
                className="btn"
                onClick={() => void copyText(room.roomCode, 'code')}
              >
                <CopyIcon />
                <span>{copiedField === 'code' ? 'Copied' : 'Copy Code'}</span>
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => void copyText(inviteUrl, 'link')}
              >
                <CopyIcon />
                <span>{copiedField === 'link' ? 'Link Copied' : 'Copy Invite Link'}</span>
              </button>
            </div>
          </div>
        </div>

        <div className="lobby-seats" aria-label="Room players">
          <div className="lobby-seat">
            <div className="player-identity">
              <span
                className={`piece-swatch ${
                  room.host.color === 'w' ? 'piece-swatch--white' : 'piece-swatch--black'
                }`}
                aria-hidden="true"
              />
              <div>
                <div className="player-name">
                  {room.host.name} {isHost ? '(You)' : ''}
                </div>
                <div className="stat-label">
                  Host · {room.host.color === 'w' ? 'White' : 'Black'}
                </div>
              </div>
            </div>
            <span className="turn-tag">
              {room.host.connected ? 'Ready' : 'Disconnected'}
            </span>
          </div>

          <div className="lobby-seat">
            {room.guest ? (
              <>
                <div className="player-identity">
                  <span
                    className={`piece-swatch ${
                      room.guest.color === 'w' ? 'piece-swatch--white' : 'piece-swatch--black'
                    }`}
                    aria-hidden="true"
                  />
                  <div>
                    <div className="player-name">
                      {room.guest.name} {!isHost ? '(You)' : ''}
                    </div>
                    <div className="stat-label">
                      Guest · {room.guest.color === 'w' ? 'White' : 'Black'}
                    </div>
                  </div>
                </div>
                <span
                  className={`turn-tag ${room.guest.ready ? '' : 'turn-tag--muted'}`}
                >
                  {!room.guest.connected
                    ? 'Disconnected'
                    : room.guest.ready
                      ? 'Ready'
                      : 'Not Ready'}
                </span>
              </>
            ) : (
              <div className="lobby-waiting">
                Waiting for opponent to join with code <strong translate="no">{room.roomCode}</strong>…
              </div>
            )}
          </div>
        </div>

        {errorMessage ? (
          <p className="inline-error" role="alert">
            {errorMessage}
          </p>
        ) : null}

        <div className="menu-actions">
          {isHost ? (
            <>
              <button
                type="button"
                className="btn btn--primary"
                disabled={!canStart}
                onClick={onStartMatch}
              >
                {!room.guest
                  ? 'Waiting for Guest…'
                  : !room.guest.ready
                    ? 'Waiting for Guest Ready…'
                    : 'Start Online Match'}
              </button>
              <div className="menu-secondary-row">
                <button type="button" className="btn" onClick={onSwapColors}>
                  <SwapIcon />
                  <span>Swap Colors</span>
                </button>
                <button type="button" className="btn btn--danger" onClick={onLeaveRoom}>
                  Leave Room
                </button>
              </div>
            </>
          ) : (
            <>
              <button
                type="button"
                className={`btn ${mySeat?.ready ? '' : 'btn--primary'}`}
                aria-pressed={Boolean(mySeat?.ready)}
                onClick={() => onToggleReady(!mySeat?.ready)}
              >
                {mySeat?.ready ? 'Cancel Ready (Waiting for Host…)' : 'Mark Ready'}
              </button>
              <button type="button" className="btn btn--danger" onClick={onLeaveRoom}>
                Leave Room
              </button>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
