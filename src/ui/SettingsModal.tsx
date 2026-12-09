import { useEffect } from 'react';
import type { CameraMode, QualityPreset, ThemeId, UserSettings } from '../types';
import { CloseIcon } from './Icons';

interface SettingsModalProps {
  open: boolean;
  settings: UserSettings;
  onUpdate: (patch: Partial<UserSettings>) => void;
  onClose: () => void;
}

const QUALITY_OPTIONS: Array<{ id: QualityPreset; label: string; detail: string }> = [
  { id: 'low', label: 'Low', detail: 'No shadows or bloom' },
  { id: 'medium', label: 'Medium', detail: 'Soft shadows, no bloom' },
  { id: 'high', label: 'High', detail: '1024px shadows + bloom' },
  { id: 'ultra', label: 'Ultra', detail: '2048px shadows + full pool' },
];

const THEME_OPTIONS: Array<{ id: ThemeId; label: string }> = [
  { id: 'obsidian', label: 'Obsidian & Gold' },
  { id: 'nordic', label: 'Nordic Marble' },
  { id: 'walnut', label: 'Royal Walnut' },
  { id: 'cyber', label: 'Cyber Neon' },
];

export function SettingsModal({ open, settings, onUpdate, onClose }: SettingsModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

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
        aria-labelledby="settings-modal-title"
      >
        <div className="modal-header">
          <h2 id="settings-modal-title" className="modal-title">
            Settings &amp; Themes
          </h2>
          <button
            type="button"
            className="btn btn--icon"
            aria-label="Close settings"
            onClick={onClose}
          >
            <CloseIcon />
          </button>
        </div>

        <section className="settings-section" aria-label="Visual Theme">
          <span className="field-label" id="theme-group-label">
            Board &amp; Interface Theme
          </span>
          <div className="segmented-row" role="group" aria-labelledby="theme-group-label">
            {THEME_OPTIONS.map((t) => (
              <button
                key={t.id}
                type="button"
                className="choice-btn"
                aria-pressed={settings.theme === t.id}
                onClick={() => onUpdate({ theme: t.id })}
              >
                {t.label}
              </button>
            ))}
          </div>
        </section>

        <section className="settings-section" aria-label="Graphics Quality">
          <span className="field-label" id="quality-group-label">
            Graphics Quality Preset
          </span>
          <div className="segmented-row" role="group" aria-labelledby="quality-group-label">
            {QUALITY_OPTIONS.map((q) => (
              <button
                key={q.id}
                type="button"
                className="choice-btn"
                aria-pressed={settings.quality === q.id}
                onClick={() => onUpdate({ quality: q.id })}
              >
                <span>{q.label}</span>
                <span className="choice-meta">{q.detail}</span>
              </button>
            ))}
          </div>

          <div className="range-wrap">
            <div className="range-header">
              <label className="field-label" htmlFor="effects-intensity-range">
                Effects Intensity
              </label>
              <span className="range-value">{settings.effectsIntensity}%</span>
            </div>
            <input
              id="effects-intensity-range"
              type="range"
              className="range-input"
              min={0}
              max={100}
              step={5}
              value={settings.effectsIntensity}
              onChange={(e) => onUpdate({ effectsIntensity: Number(e.target.value) })}
            />
          </div>
        </section>

        <section className="settings-section" aria-label="Camera and Board">
          <span className="field-label" id="camera-group-label">
            Camera View
          </span>
          <div className="segmented-row" role="group" aria-labelledby="camera-group-label">
            {(
              [
                { id: '3d', label: '3D Perspective' },
                { id: 'topdown', label: '2D Top-Down Lock' },
              ] as Array<{ id: CameraMode; label: string }>
            ).map((cam) => (
              <button
                key={cam.id}
                type="button"
                className="choice-btn"
                aria-pressed={settings.cameraMode === cam.id}
                onClick={() => onUpdate({ cameraMode: cam.id })}
              >
                {cam.label}
              </button>
            ))}
          </div>

          <label className="toggle-label" htmlFor="settings-autoflip">
            <span>Auto-flip board in Pass &amp; Play</span>
            <input
              id="settings-autoflip"
              type="checkbox"
              checked={settings.autoFlipLocal}
              onChange={(e) => onUpdate({ autoFlipLocal: e.target.checked })}
            />
          </label>
        </section>

        <section className="settings-section" aria-label="Audio">
          <div className="range-wrap">
            <div className="range-header">
              <label className="field-label" htmlFor="master-volume-range">
                Master Volume
              </label>
              <span className="range-value">{settings.masterVolume}%</span>
            </div>
            <input
              id="master-volume-range"
              type="range"
              className="range-input"
              min={0}
              max={100}
              step={5}
              value={settings.masterVolume}
              onChange={(e) => onUpdate({ masterVolume: Number(e.target.value) })}
            />
          </div>

          <div className="range-wrap">
            <div className="range-header">
              <label className="field-label" htmlFor="sfx-volume-range">
                Effects Volume
              </label>
              <span className="range-value">{settings.sfxVolume}%</span>
            </div>
            <input
              id="sfx-volume-range"
              type="range"
              className="range-input"
              min={0}
              max={100}
              step={5}
              value={settings.sfxVolume}
              onChange={(e) => onUpdate({ sfxVolume: Number(e.target.value) })}
            />
          </div>

          <label className="toggle-label" htmlFor="settings-mute">
            <span>Mute all sound effects</span>
            <input
              id="settings-mute"
              type="checkbox"
              checked={settings.muted}
              onChange={(e) => onUpdate({ muted: e.target.checked })}
            />
          </label>
        </section>

        <section className="settings-section" aria-label="Accessibility">
          <label className="toggle-label" htmlFor="settings-reduce-motion">
            <span>Reduce Motion (disables shake, hit-stop, and orbit)</span>
            <input
              id="settings-reduce-motion"
              type="checkbox"
              checked={settings.reduceMotion}
              onChange={(e) => onUpdate({ reduceMotion: e.target.checked })}
            />
          </label>
        </section>

        <div className="modal-footer">
          <button type="button" className="btn btn--primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
