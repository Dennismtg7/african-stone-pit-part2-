import { firebaseConfigured } from '../db.js';
import { createFirestoreStore } from './firestore-store.js';
import { createMemoryStore } from './memory-store.js';

export function createStore() {
  return firebaseConfigured ? createFirestoreStore() : createMemoryStore();
}
