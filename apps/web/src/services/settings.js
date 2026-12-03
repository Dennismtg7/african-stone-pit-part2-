const SETTINGS_KEY = 'stonepit_settings';

export const DEFAULT_SETTINGS = {
  skin: 'wood',
  musicTrack: 'savanna',
  soundEnabled: true,
  hapticsEnabled: true,
  confirmMoves: 'auto', // 'auto' | 'on' | 'off'
  colorBlindSafe: false,
  reducedMotion: false,
  muteStickers: false
};

export function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    const legacySkin = localStorage.getItem('stonepit_skin');
    const legacyMusic = localStorage.getItem('stonepit_music');
    const legacySound = localStorage.getItem('stonepit_sound');
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      ...DEFAULT_SETTINGS,
      ...(legacySkin ? { skin: legacySkin } : {}),
      ...(legacyMusic ? { musicTrack: legacyMusic } : {}),
      ...(legacySound !== null ? { soundEnabled: legacySound !== 'false' } : {}),
      ...parsed
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}
