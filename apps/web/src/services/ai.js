import { chooseAiMove } from '@stonepit/game';

let worker = null;
let requestSeq = 0;

function getWorker() {
  if (typeof Worker === 'undefined') return null;
  if (!worker) {
    worker = new Worker(new URL('../workers/ai-worker.js', import.meta.url), { type: 'module' });
  }
  return worker;
}

export function chooseAiMoveAsync(state, difficulty = 'easy') {
  const instance = getWorker();
  if (!instance) {
    return Promise.resolve(chooseAiMove(state, difficulty));
  }
  const id = ++requestSeq;
  return new Promise((resolve, reject) => {
    const onMessage = event => {
      if (event.data?.id !== id) return;
      cleanup();
      if (event.data.error) reject(new Error(event.data.error));
      else resolve(event.data.pit);
    };
    const onError = error => {
      cleanup();
      reject(error);
    };
    function cleanup() {
      instance.removeEventListener('message', onMessage);
      instance.removeEventListener('error', onError);
    }
    instance.addEventListener('message', onMessage);
    instance.addEventListener('error', onError);
    instance.postMessage({ id, state, difficulty });
  });
}
