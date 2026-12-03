import { initializeApp } from 'firebase/app';
import { getFirestore } from 'firebase/firestore';
import { getDatabase } from 'firebase/database';
import { browserSessionPersistence, getAuth, setPersistence, signInAnonymously, type User } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const rtdb = getDatabase(app);
export const auth = getAuth(app);

let sessionPersistenceReady: Promise<void> | null = null;
let signInPromise: Promise<User> | null = null;

export function ensureSignedIn(): Promise<User> {
  if (auth.currentUser) return Promise.resolve(auth.currentUser);
  if (!signInPromise) {
    signInPromise = (async () => {
      await auth.authStateReady();
      if (auth.currentUser) return auth.currentUser;

      if (!sessionPersistenceReady) {
        sessionPersistenceReady = setPersistence(auth, browserSessionPersistence).catch((error) => {
          sessionPersistenceReady = null;
          throw error;
        });
      }
      await sessionPersistenceReady;
      return (await signInAnonymously(auth)).user;
    })().catch((error: unknown) => {
      signInPromise = null;
      throw error;
    });
  }
  return signInPromise;
}

export function getOrCreateGuestId(): string {
  const storageKey = 'photoboox-guest-id';
  try {
    const storedGuestId = window.localStorage.getItem(storageKey);
    if (storedGuestId) return storedGuestId;

    let legacyGuestId: string | null = null;
    try {
      legacyGuestId = window.sessionStorage.getItem(storageKey);
    } catch {
      // Older browsers may disable session storage while local storage remains available.
    }
    const guestId = legacyGuestId
      || (typeof globalThis.crypto?.randomUUID === 'function'
        ? `guest-${globalThis.crypto.randomUUID()}`
        : `guest-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);
    window.localStorage.setItem(storageKey, guestId);
    return guestId;
  } catch (error) {
    throw new Error(`Tidak dapat menyimpan identitas guest di perangkat ini: ${error instanceof Error ? error.message : String(error)}`);
  }
}
