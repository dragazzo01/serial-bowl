import { app, safeStorage, shell } from 'electron';
import fs from 'fs/promises';
import path from 'path';
import { User } from 'firebase/auth';
import {
    auth,
    signInInteractivelyAsOwner,
    signInSilently,
    signOutOfFirebase,
    isOwner,
} from './firebaseClient';

// Electron's sign-in session. The Firebase SDK keeps its session in memory only
// under Node, so to stay signed in across launches this stores the Google
// refresh token, encrypted with the OS keyring via safeStorage, and trades it
// for a fresh Google ID token at startup.

export type AuthState =
    | { signedIn: false; error?: string }
    | { signedIn: true; uid: string; email: string | null; isOwner: boolean };

function tokenPath(): string {
    return path.join(app.getPath('userData'), 'google-refresh-token.bin');
}

async function readRefreshToken(): Promise<string | null> {
    if (!safeStorage.isEncryptionAvailable()) return null;
    try {
        return safeStorage.decryptString(await fs.readFile(tokenPath()));
    } catch {
        return null;
    }
}

async function writeRefreshToken(token: string): Promise<void> {
    // With no keyring to encrypt it, don't write the token at all - the cost is
    // signing in again on every launch.
    if (!safeStorage.isEncryptionAvailable()) {
        console.warn('safeStorage unavailable - Google sign-in will not be remembered between launches.');
        return;
    }
    await fs.writeFile(tokenPath(), safeStorage.encryptString(token), { mode: 0o600 });
}

async function deleteRefreshToken(): Promise<void> {
    await fs.rm(tokenPath(), { force: true });
}

function stateOf(user: User | null): AuthState {
    if (!user) return { signedIn: false };
    return { signedIn: true, uid: user.uid, email: user.email, isOwner: isOwner(user) };
}

// Restores the previous launch's session, once. Every IPC call waits on it so
// the renderer never sees a signed-out state that's only "not restored yet".
let restored: Promise<void> | null = null;
export function restoreSession(): Promise<void> {
    if (!restored) {
        restored = (async () => {
            try {
                await signInSilently(await readRefreshToken());
            } catch (error) {
                console.error('Could not restore the Google sign-in:', error);
                if ((error as { code?: string }).code === 'invalid_grant') await deleteRefreshToken();
            }
        })();
    }
    return restored;
}

export async function getAuthState(): Promise<AuthState> {
    await restoreSession();
    return stateOf(auth.currentUser);
}

export async function signIn(): Promise<AuthState> {
    await restoreSession();
    try {
        const { user, refreshToken } = await signInInteractivelyAsOwner((url) => shell.openExternal(url));
        if (refreshToken) await writeRefreshToken(refreshToken);
        return stateOf(user);
    } catch (error) {
        console.error('Google sign-in failed:', error);
        return { signedIn: false, error: error instanceof Error ? error.message : String(error) };
    }
}

export async function signOut(): Promise<AuthState> {
    await restoreSession();
    await deleteRefreshToken();
    await signOutOfFirebase();
    return stateOf(null);
}
