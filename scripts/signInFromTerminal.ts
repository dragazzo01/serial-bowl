import { spawn } from 'child_process';
import { signInInteractivelyAsOwner, isOwner, useEmulators } from '../main/firebaseClient';

// Signs the shared main/firebaseClient connection in as the owner, for scripts.
// Against the emulator that's instant; against the real project it opens Google's
// sign-in page in the default browser (and prints the link, in case it can't).
// Scripts don't remember the session - each run signs in again.
export async function signInFromTerminal(): Promise<void> {
    const { user } = await signInInteractivelyAsOwner((url) => {
        if (useEmulators) return;
        console.log(`Sign in with Google to continue:\n  ${url}\n`);
        spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
    });
    if (!isOwner(user)) {
        throw new Error(`Signed in as ${user.email ?? user.uid}, which isn't the library owner (OWNER_UID).`);
    }
}
