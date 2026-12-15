import { app as electronApp } from 'electron';
import { initializeApp } from 'firebase/app';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import {
    getAuth,
    connectAuthEmulator,
    signInWithCredential,
    signInWithCustomToken,
    signOut,
    GoogleAuthProvider,
    User,
} from 'firebase/auth';
import { signInInteractively, refreshIdToken, GoogleTokens } from './googleAuth';
// Real project config plus `.env` FIREBASE_* overrides - see firebaseConfig.ts.
// `.env`'s SB_USE_FIREBASE_EMULATORS still lets a dev build point at the local
// emulator instead - see useEmulators below.
import {
    firebaseConfig,
    EMULATOR_HOST,
    FIRESTORE_EMULATOR_PORT,
    AUTH_EMULATOR_PORT,
    OWNER_UID,
    GOOGLE_DESKTOP_CLIENT_ID,
    GOOGLE_DESKTOP_CLIENT_SECRET,
    emulatorOwnerToken,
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
export const auth = getAuth(app);

if (useEmulators) {
    connectFirestoreEmulator(db, EMULATOR_HOST, FIRESTORE_EMULATOR_PORT);
    connectAuthEmulator(auth, `http://${EMULATOR_HOST}:${AUTH_EMULATOR_PORT}`, { disableWarnings: true });
}

// firestore.rules only let OWNER_UID through, so nothing below works until one
// of the sign-in functions has run. This module only signs in; remembering the
// session between launches is the caller's job (see authSession.ts for Electron).

const googleClient = { clientId: GOOGLE_DESKTOP_CLIENT_ID, clientSecret: GOOGLE_DESKTOP_CLIENT_SECRET };

// The auth emulator accepts unsigned custom tokens, so a dev build can sign in
// as the owner's UID without any Google round trip - and the emulator still
// enforces firestore.rules, so dev exercises the same owner-only check.
async function signInToEmulatorAsOwner(): Promise<User> {
    return (await signInWithCustomToken(auth, emulatorOwnerToken())).user;
}

async function signInWithGoogleIdToken(idToken: string): Promise<User> {
    return (await signInWithCredential(auth, GoogleAuthProvider.credential(idToken))).user;
}

// Opens Google's sign-in page via `openUrl` (on the real project). Returns the
// Google refresh token too, if any, so the caller can store it for signInSilently.
export async function signInInteractivelyAsOwner(
    openUrl: (url: string) => void | Promise<void>,
): Promise<{ user: User; refreshToken?: string }> {
    if (useEmulators) return { user: await signInToEmulatorAsOwner() };
    const tokens: GoogleTokens = await signInInteractively(googleClient, openUrl);
    return { user: await signInWithGoogleIdToken(tokens.idToken), refreshToken: tokens.refreshToken };
}

// Signs in from a stored Google refresh token, with no UI. Throws (code
// 'invalid_grant') if Google no longer accepts it.
export async function signInSilently(refreshToken: string | null): Promise<User | null> {
    if (useEmulators) return signInToEmulatorAsOwner();
    if (!refreshToken) return null;
    return signInWithGoogleIdToken(await refreshIdToken(googleClient, refreshToken));
}

export async function signOutOfFirebase(): Promise<void> {
    await signOut(auth);
}

export function isOwner(user: User | null): boolean {
    return !!user && !!OWNER_UID && user.uid === OWNER_UID;
}

// Every Firestore call awaits this first: a clear error beats the
// permission-denied Firestore would otherwise return.
export function requireSignedIn(): void {
    if (!auth.currentUser) throw new Error('Not signed in to Firebase.');
}

// Firestore document IDs can't contain "/"; titles are otherwise safe to use directly.
export function toDocId(title: string): string {
    const cleaned = title.trim().replace(/\//g, '-');
    if (!cleaned || cleaned === '.' || cleaned === '..') {
        throw new Error(`Story title can't be used as a Firestore doc id: "${title}"`);
    }
    return cleaned;
}
