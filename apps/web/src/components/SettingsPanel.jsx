import { TABLE_SKINS } from '../constants.js';
import { AudioControls } from './AudioControls.jsx';

export function SettingsPanel({ settings, onUpdateSettings, compact = false }) {
  return (
    <section className={`panel settings-panel${compact ? ' compact' : ''}`} aria-label="Game settings">
      <h2>⚙️ Game Settings</h2>

      <div className="settings-grid">
        <label className="setting-row">
          <span>Confirm moves on tap</span>
          <select
            aria-label="Confirm moves on tap"
            value={settings.confirmMoves}
            onChange={event => onUpdateSettings({ confirmMoves: event.target.value })}
          >
            <option value="auto">Auto (Tap twice on touch)</option>
            <option value="on">Always confirm</option>
            <option value="off">Single tap / click</option>
          </select>
        </label>

        <label className="setting-toggle">
          <input
            type="checkbox"
            checked={settings.colorBlindSafe}
            onChange={event => onUpdateSettings({ colorBlindSafe: event.target.checked })}
          />
          <span>Colour-blind-safe palette & symbols</span>
        </label>

        <label className="setting-toggle">
          <input
            type="checkbox"
            checked={settings.hapticsEnabled}
            onChange={event => onUpdateSettings({ hapticsEnabled: event.target.checked })}
          />
          <span>Haptic vibration (mobile)</span>
        </label>

        <label className="setting-toggle">
          <input
            type="checkbox"
            checked={settings.reducedMotion}
            onChange={event => onUpdateSettings({ reducedMotion: event.target.checked })}
          />
          <span>Reduce board animations</span>
        </label>
      </div>

      <div className="skin-picker">
        <h3>🎨 Game Table Skin</h3>
        <div>
          {TABLE_SKINS.map(option => (
            <button
              key={option.id}
              type="button"
              aria-label={option.label}
              aria-pressed={settings.skin === option.id}
              title={option.label}
              className={`skin-${option.id}${settings.skin === option.id ? ' selected' : ''}`}
              onClick={() => onUpdateSettings({ skin: option.id })}
            />
          ))}
        </div>
      </div>

      <div className="audio-settings">
        <h3>🎵 Sound & Music</h3>
        <AudioControls
          track={settings.musicTrack}
          enabled={settings.soundEnabled}
          onChange={(track, enabled) => onUpdateSettings({ musicTrack: track, soundEnabled: enabled })}
        />
      </div>
    </section>
  );
}
