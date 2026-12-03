import { chooseAiMove } from '@stonepit/game';

self.onmessage = event => {
  const { id, state, difficulty } = event.data;
  try {
    const pit = chooseAiMove(state, difficulty);
    self.postMessage({ id, pit });
  } catch (error) {
    self.postMessage({ id, error: error?.message || 'AI computation failed' });
  }
};
