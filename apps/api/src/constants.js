export const ALLOWED_AVATARS = new Set([
  '🦁', '🐘', '🦅', '🐆', '🦓', '🌍', '⚡', '🔥', '🐊', '🦈', '🦊', '🐉'
]);

export const ALLOWED_STICKERS = new Set(['🔥', '👏', '😎', '🤝', '🎉', '⚡', '😅', '🏆']);

export const STARTING_COINS = 120;

export const COIN_PACKS = new Map([
  ['sc-sm', { amount: 500, price: 50 }],
  ['sc-bg', { amount: 1200, price: 100 }],
  ['sc-xl', { amount: 3000, price: 200 }]
]);

export const MIN_FORFEIT_MOVES = 4;

export function parsePaidCents(value) {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ''] = text.split('.');
  return Number(whole) * 100 + Number(frac.padEnd(2, '0'));
}

export function sanitizeNickname(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
