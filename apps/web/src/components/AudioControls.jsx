import { musicTracks } from '../services/audio.js';

export function AudioControls({ track, enabled, onChange }) {
  return (
    <div className="audio-controls">
      <label>
        Music
        <select aria-label="Music track" value={track} onChange={event => onChange(event.target.value, enabled)}>
          {musicTracks.map(option => (
            <option key={option.id} value={option.id}>{option.name}</option>
          ))}
        </select>
      </label>
      <button type="button" className="audio-toggle" aria-pressed={enabled} onClick={() => onChange(track, !enabled)}>
        {enabled ? '🔊 Sound on' : '🔇 Sound off'}
      </button>
    </div>
  );
}
