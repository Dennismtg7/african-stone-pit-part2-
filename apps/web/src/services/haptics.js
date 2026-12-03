const PATTERNS = {
  sow: 16,
  chain: [18, 28, 18],
  capture: [70, 40, 70],
  turn: 25,
  win: [80, 60, 80, 60, 100],
  tap: 12
};

export function triggerHaptic(type, enabled = true) {
  if (!enabled || typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
  const pattern = PATTERNS[type] || 20;
  try {
    navigator.vibrate(pattern);
  } catch {
    // Ignore unsupported platforms
  }
}
