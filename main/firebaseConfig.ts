import 'dotenv/config';
import fs from 'fs';
import path from 'path';

// Kept separate from firebaseClient.ts (which pulls in electron and opens a
// connection on import) so plain Node scripts like scripts/syncLocalEmulator.ts
// can read the config without starting an app.

// Real project config, compiled in as the default so packaged builds work
// without needing a `.env` file bundled alongside them (electron-builder's
// `files` allowlist doesn't include one - see package.json's `build` config).
// This is not a secret: a Firebase web apiKey only identifies which project a
// client talks to, it grants no access by itself - that's enforced by
// firestore.rules (request.auth != null) + Firebase Auth. The same values are
// already shipped inside the deployed PWA's JS bundle via renderer/.env.
export const REAL_PROJECT_ID = 'serialbowl-691dc';
export const REAL_FIREBASE_CONFIG = {
    apiKey: 'AIzaSyAK_QR8MCdCLz-1WpfcUFI6u76DYaTt9yk',
    authDomain: 'serialbowl-691dc.firebaseapp.com',
    projectId: REAL_PROJECT_ID,
    storageBucket: 'serialbowl-691dc.firebasestorage.app',
    messagingSenderId: '1035811294974',
    appId: '1:1035811294974:web:0893eccc3f06664a229faf',
};

// The config this process actually uses: `.env` FIREBASE_* values override the
// real ones. The project id matters even against the emulator, since the
// emulator keeps each project id's data separate - whatever id this resolves
// to is the one the dev app reads and writes locally.
export const firebaseConfig = {
    apiKey: process.env.FIREBASE_API_KEY || REAL_FIREBASE_CONFIG.apiKey,
    authDomain: process.env.FIREBASE_AUTH_DOMAIN || REAL_FIREBASE_CONFIG.authDomain,
    projectId: process.env.FIREBASE_PROJECT_ID || REAL_PROJECT_ID,
    storageBucket: process.env.FIREBASE_STORAGE_BUCKET || REAL_FIREBASE_CONFIG.storageBucket,
    messagingSenderId: process.env.FIREBASE_MESSAGING_SENDER_ID || REAL_FIREBASE_CONFIG.messagingSenderId,
    appId: process.env.FIREBASE_APP_ID || REAL_FIREBASE_CONFIG.appId,
};

// Ports from ../firebase.json's "emulators" block.
export const EMULATOR_HOST = '127.0.0.1';
export const FIRESTORE_EMULATOR_PORT = 8080;
export const AUTH_EMULATOR_PORT = 9099;

// The one Firebase Auth UID allowed to read or write the library - the owner's
// Google account, signed in through Firebase. firestore.rules hard-codes the same
// value; keep the two (and OWNER_UID in renderer/src/data/firebaseClient.ts) in
// sync. A UID isn't a credential: knowing it doesn't let anyone sign in as it.
// The emulator path signs in as this UID directly (see firebaseClient.ts), so a
// dev build behaves like the owner against the local rules too.
export const OWNER_UID = '21LDYc8K6weWktK81hJuAvgGIB92';

// Google OAuth "Desktop app" client, used by Electron and the scripts to sign in
// through the system browser (see googleAuth.ts) - Google blocks its sign-in page
// inside embedded Electron windows, so Firebase's own popup flow can't be used.
// Created at Google Cloud Console > APIs & Services > Credentials > OAuth client
// ID > Desktop app, in the serialbowl-691dc project.
//
// Kept out of git: the values live in `.env`, and `npm run build:main` copies
// them to dist/main/googleClient.json (scripts/writeGoogleClient.ts) so a
// packaged build, which gets no `.env`, still has them.
function readBuiltGoogleClient(): { clientId?: string; clientSecret?: string } {
    try {
        return JSON.parse(fs.readFileSync(path.join(__dirname, 'googleClient.json'), 'utf-8'));
    } catch {
        return {};
    }
}
const builtGoogleClient = readBuiltGoogleClient();
export const GOOGLE_DESKTOP_CLIENT_ID = process.env.GOOGLE_DESKTOP_CLIENT_ID || builtGoogleClient.clientId || '';
export const GOOGLE_DESKTOP_CLIENT_SECRET =
    process.env.GOOGLE_DESKTOP_CLIENT_SECRET || builtGoogleClient.clientSecret || '';

// A custom token for OWNER_UID that only the auth emulator accepts: it skips
// signature checks, so this needs no service account. The real project rejects
// it outright.
export function emulatorOwnerToken(): string {
    if (!OWNER_UID) throw new Error('OWNER_UID is not set (see main/firebaseConfig.ts).');
    const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url');
    const now = Math.floor(Date.now() / 1000);
    return `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
        uid: OWNER_UID,
        sub: OWNER_UID,
        iat: now,
        exp: now + 3600,
        aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    })}.`;
}
