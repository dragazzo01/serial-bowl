import { initializeApp, deleteApp, FirebaseApp } from 'firebase/app';
import {
    getFirestore,
    connectFirestoreEmulator,
    collection,
    collectionGroup,
    getDocs,
    doc,
    writeBatch,
    Firestore,
} from 'firebase/firestore';
import { spawn } from 'child_process';
import {
    getAuth,
    connectAuthEmulator,
    signInWithCredential,
    signInWithCustomToken,
    GoogleAuthProvider,
} from 'firebase/auth';
import { signInInteractively } from '../main/googleAuth';
// Imported from firebaseConfig.ts, not firebaseClient.ts: the client picks one
// target (real or emulator) at import time, and this script needs both at once.
import {
    REAL_FIREBASE_CONFIG,
    firebaseConfig,
    EMULATOR_HOST,
    FIRESTORE_EMULATOR_PORT,
    AUTH_EMULATOR_PORT,
    OWNER_UID,
    GOOGLE_DESKTOP_CLIENT_ID,
    GOOGLE_DESKTOP_CLIENT_SECRET,
    emulatorOwnerToken,
} from '../main/firebaseConfig';

// Makes the local emulator an exact copy of the real project's library: every
// local story and chapter chunk is deleted, then everything is copied down from
// the real project. The real project is only ever read here, never written.
//
// The local copy goes under the project id the dev apps use (firebaseConfig's,
// from .env), since the emulator keeps each project id's data separate and that
// id is where `npm run dev` reads and writes.

const LOCAL_PROJECT_ID = firebaseConfig.projectId;
const FIRESTORE_EMULATOR_URL = `http://${EMULATOR_HOST}:${FIRESTORE_EMULATOR_PORT}`;
const AUTH_EMULATOR_URL = `http://${EMULATOR_HOST}:${AUTH_EMULATOR_PORT}`;

// Firestore batches cap at 500 writes; stay comfortably under that.
const BATCH_SIZE = 400;

interface CopiedDoc {
    path: string;
    data: Record<string, unknown>;
}

async function assertEmulatorRunning(): Promise<void> {
    for (const url of [FIRESTORE_EMULATOR_URL, AUTH_EMULATOR_URL]) {
        try {
            await fetch(url, { signal: AbortSignal.timeout(2000) });
        } catch {
            throw new Error(
                `No emulator answering at ${url}. Start them first with \`npm run emulators\`, then re-run this.`,
            );
        }
    }
}

async function signedInFirestore(app: FirebaseApp, emulator: boolean): Promise<Firestore> {
    const db = getFirestore(app);
    const auth = getAuth(app);
    if (emulator) {
        connectFirestoreEmulator(db, EMULATOR_HOST, FIRESTORE_EMULATOR_PORT);
        connectAuthEmulator(auth, AUTH_EMULATOR_URL, { disableWarnings: true });
    }
    // firestore.rules only let OWNER_UID through, on the emulator as well as the
    // real project. The emulator takes an unsigned token for that UID; the real
    // project needs an actual Google sign-in (see ../main/googleAuth.ts).
    if (emulator) {
        await signInWithCustomToken(auth, emulatorOwnerToken());
        return db;
    }
    const { idToken } = await signInInteractively(
        { clientId: GOOGLE_DESKTOP_CLIENT_ID, clientSecret: GOOGLE_DESKTOP_CLIENT_SECRET },
        (url) => {
            console.log(`Sign in with Google to read the real library:\n  ${url}\n`);
            spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
        },
    );
    const { user } = await signInWithCredential(auth, GoogleAuthProvider.credential(idToken));
    if (user.uid !== OWNER_UID) {
        throw new Error(`Signed in as ${user.email ?? user.uid}, which isn't the library owner (OWNER_UID).`);
    }
    return db;
}

async function readRemoteLibrary(remote: Firestore): Promise<{ stories: CopiedDoc[]; chunks: CopiedDoc[] }> {
    const [storiesSnap, chunksSnap] = await Promise.all([
        getDocs(collection(remote, 'stories')),
        getDocs(collectionGroup(remote, 'chapterChunks')),
    ]);

    return {
        stories: storiesSnap.docs.map((d) => ({ path: d.ref.path, data: d.data() })),
        chunks: chunksSnap.docs.map((d) => ({ path: d.ref.path, data: d.data() })),
    };
}

// The emulator's own reset endpoint: removes every document under this project
// id in one call, including subcollections a client-side delete would miss.
// Hard-coded to the emulator host, so it can never reach the real project.
async function clearLocal(): Promise<void> {
    const url = `${FIRESTORE_EMULATOR_URL}/emulator/v1/projects/${LOCAL_PROJECT_ID}/databases/(default)/documents`;
    const response = await fetch(url, { method: 'DELETE' });
    if (!response.ok) {
        throw new Error(`Clearing the local emulator failed: HTTP ${response.status} ${await response.text()}`);
    }
}

async function writeLocal(local: Firestore, docs: CopiedDoc[]): Promise<void> {
    for (let i = 0; i < docs.length; i += BATCH_SIZE) {
        const batch = writeBatch(local);
        for (const { path, data } of docs.slice(i, i + BATCH_SIZE)) {
            batch.set(doc(local, path), data);
        }
        await batch.commit();
    }
}

async function run(): Promise<void> {
    await assertEmulatorRunning();

    console.log(`Source: real project "${REAL_FIREBASE_CONFIG.projectId}" (read only)`);
    console.log(`Target: local emulator, project id "${LOCAL_PROJECT_ID}"\n`);

    const remoteApp = initializeApp(REAL_FIREBASE_CONFIG, 'sync-remote');
    const localApp = initializeApp({ ...firebaseConfig, projectId: LOCAL_PROJECT_ID }, 'sync-local');

    try {
        const remote = await signedInFirestore(remoteApp, false);
        const local = await signedInFirestore(localApp, true);

        console.log('Reading the real library...');
        const { stories, chunks } = await readRemoteLibrary(remote);
        const chapterCount = chunks.reduce(
            (sum, chunk) => sum + ((chunk.data.chapters as unknown[] | undefined)?.length ?? 0),
            0,
        );
        console.log(`  ${stories.length} stories, ${chapterCount} chapters (${chunks.length} chunk docs)`);

        // Read everything before deleting anything, so a failed read leaves the
        // local data as it was.
        if (stories.length === 0) {
            throw new Error('The real project returned no stories - refusing to wipe the local copy.');
        }

        console.log('Clearing the local emulator...');
        await clearLocal();

        console.log('Writing to the local emulator...');
        await writeLocal(local, [...stories, ...chunks]);

        console.log(`\nDone. The local emulator now matches the real project.`);
        console.log(
            'It saves to .emulator-data/ when `npm run emulators` stops (Ctrl+C) - a crash before then loses the copy, but re-running this restores it.',
        );
    } finally {
        await Promise.all([deleteApp(remoteApp), deleteApp(localApp)]);
    }
}

run()
    .then(() => process.exit(0))
    .catch((err) => {
        console.error(err instanceof Error ? err.message : err);
        process.exit(1);
    });
