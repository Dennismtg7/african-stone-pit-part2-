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

export function sanitizeNickname(raw) {
  return String(raw || '')
    .replace(/[\u0000-\u001F\u007F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
