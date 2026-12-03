import { applicationDefault, cert, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT
  ? JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)
  : null;

export const firebaseConfigured = Boolean(
  serviceAccount ||
  process.env.GOOGLE_APPLICATION_CREDENTIALS ||
  process.env.FIRESTORE_EMULATOR_HOST ||
  (
    process.env.FIREBASE_PROJECT_ID &&
    (process.env.K_SERVICE || process.env.GAE_ENV || process.env.GCE_METADATA_HOST)
  )
);

function ensureFirebaseApp() {
  if (!firebaseConfigured) {
    throw new Error('Firebase is not configured');
  }
  if (getApps().length === 0) {
    initializeApp({
      credential: serviceAccount ? cert(serviceAccount) : applicationDefault(),
      ...(process.env.FIREBASE_PROJECT_ID ? { projectId: process.env.FIREBASE_PROJECT_ID } : {})
    });
  }
}

export function getDb() {
  ensureFirebaseApp();
  return getFirestore();
}

export function getFirebaseAuth() {
  ensureFirebaseApp();
  return getAuth();
}
