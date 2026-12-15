import { app as electronApp } from 'electron';
import { initializeApp } from 'firebase/app';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getAuth, connectAuthEmulator, signInAnonymously } from 'firebase/auth';
// Real project config plus `.env` FIREBASE_* overrides - see firebaseConfig.ts.
// `.env`'s SB_USE_FIREBASE_EMULATORS still lets a dev build point at the local
// emulator instead - see useEmulators below.
import {
    firebaseConfig,
    EMULATOR_HOST,
    FIRESTORE_EMULATOR_PORT,
    AUTH_EMULATOR_PORT,
} from './firebaseConfig';

// SB_USE_FIREBASE_EMULATORS, when explicitly set in `.env`, always wins - this is
// how a dev build can be pointed at the real project (set to "false") or a packaged
// build could be pointed at a local emulator for testing (set to "true"). With no
// `.env` at all - always true for a packaged/installed build, since electron-builder
// never bundles one - default to emulators only in an unpackaged dev run, and to the
// real project otherwise. This matters: without it, a packaged app on a machine with
// no local emulator running would default to `true` and fail to connect to anything.
const emulatorsEnvOverride = process.env.SB_USE_FIREBASE_EMULATORS;
export const useEmulators =
    emulatorsEnvOverride !== undefined ? emulatorsEnvOverride !== 'false' : !electronApp.isPackaged;

export const firebaseApp = initializeApp(firebaseConfig);
const app = firebaseApp;
export const db = getFirestore(app);
const auth = getAuth(app);

if (useEmulators) {
    connectFirestoreEmulator(db, EMULATOR_HOST, FIRESTORE_EMULATOR_PORT);
    connectAuthEmulator(auth, `http://${EMULATOR_HOST}:${AUTH_EMULATOR_PORT}`, { disableWarnings: true });
}

// Firestore rules require request.auth != null (see ../firestore.rules) - this
// isn't per-user access control, just a gate against anyone who didn't come
// through the app. Every Firestore call below must await this first.
export const authReady: Promise<void> = signInAnonymously(auth)
    .then(() => {})
    .catch((error) => {
        console.error('Firebase anonymous sign-in failed:', error);
        throw error;
    });

// Firestore document IDs can't contain "/"; titles are otherwise safe to use directly.
export function toDocId(title: string): string {
    const cleaned = title.trim().replace(/\//g, '-');
    if (!cleaned || cleaned === '.' || cleaned === '..') {
        throw new Error(`Story title can't be used as a Firestore doc id: "${title}"`);
    }
    return cleaned;
}
