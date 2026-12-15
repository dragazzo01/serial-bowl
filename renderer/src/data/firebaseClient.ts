import { initializeApp } from 'firebase/app';
import {
    connectFirestoreEmulator,
    getFirestore,
    collection,
    collectionGroup,
    getDocs,
    getDoc,
    query,
    orderBy,
    doc,
    setDoc,
    deleteDoc,
    writeBatch,
    QueryDocumentSnapshot,
} from 'firebase/firestore';
import { connectStorageEmulator, getStorage } from 'firebase/storage';
import {
    getAuth,
    connectAuthEmulator,
    signInWithCustomToken,
    signInWithPopup,
    signInWithRedirect,
    getRedirectResult,
    signOut,
    GoogleAuthProvider,
    User,
} from 'firebase/auth';
// Type-only: library.ts imports api.ts, which will import from this file, so this
// must never become a real runtime import or it'd be a circular dependency.
import type { StoryData, ChapterData } from './library';

// Matches the "demo-" project the local emulator suite runs under
// (see ../../../.firebaserc) so the app works with zero setup before
// a real Firebase project exists.
const DEMO_PROJECT_ID = 'demo-serial-bowl';

const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID || DEMO_PROJECT_ID;

const firebaseConfig = {
    apiKey: import.meta.env.VITE_FIREBASE_API_KEY || 'demo-api-key',
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`,
    projectId,
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || `${projectId}.appspot.com`,
    messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || '000000000000',
    appId: import.meta.env.VITE_FIREBASE_APP_ID || '1:000000000000:web:0000000000000000000000',
};

const useEmulators = import.meta.env.VITE_USE_FIREBASE_EMULATORS !== 'false';

export const firebaseApp = initializeApp(firebaseConfig);
export const db = getFirestore(firebaseApp);
export const storage = getStorage(firebaseApp);
const auth = getAuth(firebaseApp);

// The one Firebase Auth UID allowed through firestore.rules - the owner's Google
// account. Must match OWNER_UID in main/firebaseConfig.ts and firestore.rules.
// Not a secret: a UID can't be used to sign in.
export const OWNER_UID = '21LDYc8K6weWktK81hJuAvgGIB92';

// Vite HMR can re-run this module; guard so we don't connect the emulators twice.
const globalFlags = globalThis as unknown as {
    __sbEmulatorsConnected?: boolean;
};

if (useEmulators && !globalFlags.__sbEmulatorsConnected) {
    connectFirestoreEmulator(db, 'localhost', 8080);
    connectStorageEmulator(storage, 'localhost', 9199);
    connectAuthEmulator(auth, 'http://localhost:9099', { disableWarnings: true });
    globalFlags.__sbEmulatorsConnected = true;
}

export type AuthState =
    | { signedIn: false; error?: string }
    | { signedIn: true; uid: string; email: string | null; isOwner: boolean };

function stateOf(user: User | null): AuthState {
    if (!user) return { signedIn: false };
    return { signedIn: true, uid: user.uid, email: user.email, isOwner: !!OWNER_UID && user.uid === OWNER_UID };
}

// Browser sign-in, used by the PWA only - in Electron every Firestore call runs
// in the main process, which signs itself in (see main/authSession.ts), so
// nothing here runs there. Firebase keeps the browser session in IndexedDB, so
// this only has to happen once per device.
export async function getAuthState(): Promise<AuthState> {
    try {
        // Completes a signInWithRedirect started on the previous page load.
        await getRedirectResult(auth);
    } catch (error) {
        console.error('Google sign-in redirect failed:', error);
    }
    await auth.authStateReady();
    return stateOf(auth.currentUser);
}

// Same trick as main/firebaseClient.ts: the auth emulator accepts unsigned
// custom tokens, so `npm run dev` signs in as the owner with no Google round trip.
async function signInToEmulatorAsOwner(): Promise<User> {
    if (!OWNER_UID) throw new Error('OWNER_UID is not set in renderer/src/data/firebaseClient.ts.');
    const encode = (part: object) =>
        btoa(JSON.stringify(part)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    const now = Math.floor(Date.now() / 1000);
    const unsignedToken = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({
        uid: OWNER_UID,
        sub: OWNER_UID,
        iat: now,
        exp: now + 3600,
        aud: 'https://identitytoolkit.googleapis.com/google.identity.identitytoolkit.v1.IdentityToolkit',
    })}.`;
    return (await signInWithCustomToken(auth, unsignedToken)).user;
}

export async function signInWithGoogle(): Promise<AuthState> {
    try {
        if (useEmulators) return stateOf(await signInToEmulatorAsOwner());
        const provider = new GoogleAuthProvider();
        provider.setCustomParameters({ prompt: 'select_account' });
        try {
            return stateOf((await signInWithPopup(auth, provider)).user);
        } catch (error) {
            // Some installed-PWA shells block popups outright; a full-page
            // redirect works there, and getAuthState() picks up the result.
            if ((error as { code?: string }).code === 'auth/popup-blocked') {
                await signInWithRedirect(auth, provider);
            }
            throw error;
        }
    } catch (error) {
        console.error('Google sign-in failed:', error);
        return { signedIn: false, error: error instanceof Error ? error.message : String(error) };
    }
}

export async function signOutOfGoogle(): Promise<AuthState> {
    await signOut(auth);
    return stateOf(null);
}

// Every exported Firestore call below runs this first: a clear error beats the
// permission-denied Firestore would otherwise return.
function requireSignedIn(): void {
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

// Chapters are stored in fixed-size chunks (one Firestore doc holds up to this
// many chapters) instead of one doc per chapter, so loading/reading the library
// costs a handful of document reads instead of one per chapter. Must match the
// chunk size used by main/main.ts and scripts/migrateToFirebase.ts.
const CHAPTER_CHUNK_SIZE = 100;

function chunkDocRef(storyRef: ReturnType<typeof doc>, chunkIndex: number) {
    return doc(collection(storyRef, 'chapterChunks'), chunkIndex.toString().padStart(4, '0'));
}

function chunkArray<T>(items: T[], size: number): T[][] {
    const result: T[][] = [];
    for (let i = 0; i < items.length; i += size) {
        result.push(items.slice(i, i + size));
    }
    return result;
}

// Firestore batches cap at 500 writes; stay comfortably under that.
async function commitInBatches(refs: { ref: any; data?: any }[], op: 'set' | 'delete'): Promise<void> {
    for (const group of chunkArray(refs, 400)) {
        const batch = writeBatch(db);
        group.forEach(({ ref, data }) => {
            if (op === 'set') batch.set(ref, data);
            else batch.delete(ref);
        });
        await batch.commit();
    }
}

// Reconstructs StoryData[] from Firestore's story-doc + chapterChunks-subcollection
// shape - mirrors main/main.ts's loadLibraryFromFirestore for the Electron side.
export async function loadLibraryFromFirestore(): Promise<StoryData[]> {
    requireSignedIn();
    const [storiesSnap, chunksSnap] = await Promise.all([
        getDocs(collection(db, 'stories')),
        getDocs(query(collectionGroup(db, 'chapterChunks'), orderBy('chunkIndex'))),
    ]);

    // A global orderBy('chunkIndex') still guarantees each story's own chunks
    // arrive in ascending order relative to each other, even though it's
    // interleaved with every other story's chunks in the same stream.
    const chaptersByStoryId = new Map<string, ChapterData[]>();
    for (const chunkDoc of chunksSnap.docs) {
        const storyId = chunkDoc.ref.parent.parent!.id;
        const { chapters } = chunkDoc.data() as { chunkIndex: number; chapters: ChapterData[] };
        if (!chaptersByStoryId.has(storyId)) chaptersByStoryId.set(storyId, []);
        chaptersByStoryId.get(storyId)!.push(...chapters);
    }

    return storiesSnap.docs.map((storyDoc) => ({
        ...(storyDoc.data() as Omit<StoryData, 'chapters'>),
        chapters: chaptersByStoryId.get(storyDoc.id) ?? [],
    }));
}

export async function updateStoryMetaFirestore(storyId: string, meta: Partial<StoryData>): Promise<void> {
    requireSignedIn();
    const storyRef = doc(db, 'stories', toDocId(storyId));
    await setDoc(storyRef, meta, { merge: true });
}

// Chapters only ever change a few at a time (mark read, check for updates), but
// each one lives inside a ~100-chapter chunk doc. So for each touched chunk: read
// its current contents, patch just the changed slots, write the whole chunk back.
// Still one read + one write per touched CHUNK, not per chapter.
export async function upsertChaptersFirestore(
    storyId: string,
    chapters: Array<ChapterData & { order: number }>
): Promise<void> {
    requireSignedIn();
    const storyRef = doc(db, 'stories', toDocId(storyId));
    const byChunk = new Map<number, Array<ChapterData & { order: number }>>();
    for (const chapter of chapters) {
        const chunkIndex = Math.floor(chapter.order / CHAPTER_CHUNK_SIZE);
        if (!byChunk.has(chunkIndex)) byChunk.set(chunkIndex, []);
        byChunk.get(chunkIndex)!.push(chapter);
    }

    for (const [chunkIndex, dirtyChapters] of byChunk) {
        const chunkRef = chunkDocRef(storyRef, chunkIndex);
        const existing = await getDoc(chunkRef);
        const currentChapters: ChapterData[] = existing.exists()
            ? (existing.data().chapters as ChapterData[])
            : [];

        for (const { order, ...chapterData } of dirtyChapters) {
            currentChapters[order - chunkIndex * CHAPTER_CHUNK_SIZE] = chapterData;
        }

        await setDoc(chunkRef, { chunkIndex, chapters: currentChapters });
    }
}

// Full rewrite of one story's chapter chunks - mirrors main/main.ts's replaceChapters
// handler. Writes the new chunks first and only deletes now-unneeded leftover chunks
// afterward, so a crash/connection loss mid-operation still leaves the story's
// chapters intact - at worst a few stale extra chunk docs to clean up next time.
export async function replaceChaptersFirestore(storyId: string, chapters: ChapterData[]): Promise<void> {
    requireSignedIn();
    const storyRef = doc(db, 'stories', toDocId(storyId));
    const chunksCol = collection(storyRef, 'chapterChunks');

    const newChunks = chunkArray(chapters, CHAPTER_CHUNK_SIZE);
    const refs = newChunks.map((group, chunkIndex) => ({
        ref: chunkDocRef(storyRef, chunkIndex),
        data: { chunkIndex, chapters: group },
    }));
    await commitInBatches(refs, 'set');

    const existing = await getDocs(chunksCol);
    const staleRefs = existing.docs
        .filter((d: QueryDocumentSnapshot) => (d.data().chunkIndex as number) >= newChunks.length)
        .map((d: QueryDocumentSnapshot) => ({ ref: d.ref }));
    await commitInBatches(staleRefs, 'delete');
}

export async function deleteStoryFirestore(storyId: string): Promise<void> {
    requireSignedIn();
    const storyRef = doc(db, 'stories', toDocId(storyId));
    const chunksCol = collection(storyRef, 'chapterChunks');
    const existing = await getDocs(chunksCol);

    await commitInBatches(existing.docs.map((d: QueryDocumentSnapshot) => ({ ref: d.ref })), 'delete');
    await deleteDoc(storyRef);
}
