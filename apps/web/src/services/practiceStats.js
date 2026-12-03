const PRACTICE_KEY = 'stonepit_practice_stats';

const DEFAULT_PRACTICE = {
  games: 0,
  wins: 0,
  captures: 0,
  streak: 0
};

export function loadPracticeStats() {
  try {
    const raw = localStorage.getItem(PRACTICE_KEY);
    if (!raw) return { ...DEFAULT_PRACTICE };
    return { ...DEFAULT_PRACTICE, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_PRACTICE };
  }
}

export function recordPracticeGame({ won, draw, captured = 0 }) {
  const current = loadPracticeStats();
  const next = {
    games: current.games + 1,
    wins: current.wins + (won ? 1 : 0),
    captures: current.captures + captured,
    streak: won ? current.streak + 1 : draw ? current.streak : 0
  };
  try {
    localStorage.setItem(PRACTICE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
  return next;
}
