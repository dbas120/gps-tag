import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  connectAuthEmulator,
  getReactNativePersistence,
  initializeAuth,
  onAuthStateChanged,
  signInAnonymously,
  type Auth,
} from '@firebase/auth'; // the RN build (with getReactNativePersistence); firebase/auth re-exports it at runtime
import { connectFirestoreEmulator, initializeFirestore, type Firestore } from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable, type Functions } from 'firebase/functions';
import { Storage } from './storage';
import { extra, firebaseConfigured } from './env';

interface FB {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
  functions: Functions;
}

let fb: FB | null = null;

/** Returns null when Firebase isn't configured — the app then runs fully offline. */
export function firebase(): FB | null {
  if (!firebaseConfigured) return null;
  if (fb) return fb;
  const app = initializeApp(extra.firebase);
  const auth = initializeAuth(app, { persistence: getReactNativePersistence(Storage) });
  const db = initializeFirestore(app, { experimentalAutoDetectLongPolling: true, ignoreUndefinedProperties: true });
  const functions = getFunctions(app);
  if (extra.useEmulators) {
    const host = '10.0.2.2';
    connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(db, host, 8080);
    connectFunctionsEmulator(functions, host, 5001);
  }
  fb = { app, auth, db, functions };
  return fb;
}

/** Signs in anonymously (an account is created on first launch with internet). */
export function ensureSignedIn(): Promise<string | null> {
  const f = firebase();
  if (!f) return Promise.resolve(null);
  if (f.auth.currentUser) return Promise.resolve(f.auth.currentUser.uid);
  return new Promise((resolve) => {
    const unsub = onAuthStateChanged(f.auth, (u) => {
      if (u) {
        unsub();
        resolve(u.uid);
      }
    });
    signInAnonymously(f.auth).catch(() => {
      unsub();
      resolve(f.auth.currentUser?.uid ?? null);
    });
  });
}

export function currentUid(): string | null {
  return fb?.auth.currentUser?.uid ?? null;
}

export async function serverNow(): Promise<number> {
  const f = firebase();
  if (!f) throw new Error('offline');
  const res = await httpsCallable<unknown, { now: number }>(f.functions, 'serverTime')({});
  return res.data.now;
}
