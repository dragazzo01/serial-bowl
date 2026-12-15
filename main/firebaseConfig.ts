import 'dotenv/config';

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
