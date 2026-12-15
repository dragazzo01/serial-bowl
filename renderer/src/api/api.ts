// Extend window type for electronAPI
import {StoryData, ChapterData} from '../data/library'
import {
    loadLibraryFromFirestore,
    updateStoryMetaFirestore,
    upsertChaptersFirestore,
    replaceChaptersFirestore,
    deleteStoryFirestore,
    getAuthState as getBrowserAuthState,
    signInWithGoogle,
    signOutOfGoogle,
} from '../data/firebaseClient'
import type { AuthState } from '../data/firebaseClient'

export type { AuthState };

export type OrderedChapterData = ChapterData & { order: number };

// api.ts
export interface AppAPI {
    // Firestore only lets the owner's Google account through; AuthGate uses these
    // to get the user signed in before anything below is called.
    getAuthState: () => Promise<AuthState>;
    signIn: () => Promise<AuthState>;
    signOut: () => Promise<AuthState>;
    loadLibrary: () => Promise<StoryData[]>;
    updateStoryMeta: (storyId: string, meta: Partial<StoryData>) => Promise<{ success: boolean }>;
    upsertChapters: (storyId: string, chapters: OrderedChapterData[]) => Promise<{ success: boolean }>;
    replaceChapters: (storyId: string, chapters: ChapterData[]) => Promise<{ success: boolean }>;
    deleteStoryRemote: (storyId: string) => Promise<{ success: boolean }>;
    getUpdateHTML: (story: StoryData) => Promise<string>;
    parseUpdateHTML: (story: StoryData, response: string) => Promise<ChapterData[]>
    openExternal: (url: string) => void;
    getImageUrl: (relativePath: string) => Promise<string>;
    isElectron: boolean;
}

declare global {
    interface Window {
        electronAPI: {
            getAuthState: () => Promise<AuthState>;
            signIn: () => Promise<AuthState>;
            signOut: () => Promise<AuthState>;
            loadLibrary: () => Promise<StoryData[]>;
            updateStoryMeta: (storyId: string, meta: Partial<StoryData>) => Promise<{ success: boolean }>;
            upsertChapters: (storyId: string, chapters: OrderedChapterData[]) => Promise<{ success: boolean }>;
            replaceChapters: (storyId: string, chapters: ChapterData[]) => Promise<{ success: boolean }>;
            deleteStoryRemote: (storyId: string) => Promise<{ success: boolean }>;
            getUpdateHTML: (story: StoryData) => Promise<string>;
            parseUpdateHTML: (story: StoryData, response: string) => Promise<ChapterData[]>
            openExternal: (url: string) => void;
            getImageUrl: (relativePath: string) => Promise<string>;
            // Electron-only manual export/import via native file dialogs - not part
            // of AppAPI since the PWA build has no equivalent.
            saveLibraryToFile: (data: StoryData[]) => Promise<{ success: boolean; canceled?: boolean; filePath?: string; error?: string }>;
            loadLibraryFromFile: () => Promise<{ success: boolean; canceled?: boolean; stories?: StoryData[]; error?: string }>;
        };
    }
}

const electronAPI: AppAPI = {
    getAuthState: () => window.electronAPI.getAuthState(),
    signIn: () => window.electronAPI.signIn(),
    signOut: () => window.electronAPI.signOut(),
    loadLibrary: () => window.electronAPI.loadLibrary(),
    updateStoryMeta: (storyId, meta) => window.electronAPI.updateStoryMeta(storyId, meta),
    upsertChapters: (storyId, chapters) => window.electronAPI.upsertChapters(storyId, chapters),
    replaceChapters: (storyId, chapters) => window.electronAPI.replaceChapters(storyId, chapters),
    deleteStoryRemote: (storyId) => window.electronAPI.deleteStoryRemote(storyId),
    getUpdateHTML: (story: StoryData) => window.electronAPI.getUpdateHTML(story),
    parseUpdateHTML: (story: StoryData, response: string) => window.electronAPI.parseUpdateHTML(story, response),
    openExternal: (url) => window.electronAPI.openExternal(url),
    getImageUrl: (path) => window.electronAPI.getImageUrl(path),
    isElectron: true,
};
const defaultUA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

async function baseRequest(url: string, userAgent: string = defaultUA): Promise<string> {
    const response = await fetch(url, {
        method: "GET",
        credentials: "include",
        headers: {
            "User-Agent": userAgent,
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
    });

    if (!response.ok) {
        console.log(`Failed to fetch page. Status code: ${response.status}`);
        throw new Error(`Failed to fetch page. Status code: ${response.status}`);
    }

    return await response.text();
}


// GitHub Pages mirror of the serial-bowl-assests repo, which is where every
// cover image lives - see scripts/rehostCovers.ts, which downloads third-party
// covers into that repo so the app never hotlinks a site that can rate-limit or
// drop them. Electron reads the same files off local disk instead (main.ts's
// app-image:// protocol handler), falling back to this host when a file isn't there yet.
export const ASSETS_BASE_URL = 'https://dragazzo01.github.io/serial-bowl-assests';

const browserAPI: AppAPI = {
    getAuthState: () => getBrowserAuthState(),
    signIn: () => signInWithGoogle(),
    signOut: () => signOutOfGoogle(),

    loadLibrary: () => loadLibraryFromFirestore(),

    updateStoryMeta: async (storyId, meta) => {
        try {
            await updateStoryMetaFirestore(storyId, meta);
            return { success: true };
        } catch (error) {
            console.error('Error updating story meta:', error);
            return { success: false };
        }
    },

    upsertChapters: async (storyId, chapters) => {
        try {
            await upsertChaptersFirestore(storyId, chapters);
            return { success: true };
        } catch (error) {
            console.error('Error upserting chapters:', error);
            return { success: false };
        }
    },

    replaceChapters: async (storyId, chapters) => {
        try {
            await replaceChaptersFirestore(storyId, chapters);
            return { success: true };
        } catch (error) {
            console.error('Error replacing chapters:', error);
            return { success: false };
        }
    },

    deleteStoryRemote: async (storyId) => {
        try {
            await deleteStoryFirestore(storyId);
            return { success: true };
        } catch (error) {
            console.error('Error deleting story:', error);
            return { success: false };
        }
    },

    getUpdateHTML: async (_story: StoryData) => {
        console.log('Not actually going to scrape stories')
        return "";
    },

    parseUpdateHTML: async (story: StoryData, response: string) => {
        throw new Error("Got passed the response!!");
    },

    openExternal: (url: string) => {
        window.open(url, "_blank");
    },

    getImageUrl: async (relativePath: string): Promise<string> => {
        return `${ASSETS_BASE_URL}/images/${encodeURIComponent(relativePath)}`;
    },

    isElectron: false,
};


function isElectron(): boolean {
    return !!(window as any).electronAPI;
}

const api: AppAPI = isElectron() ? electronAPI : browserAPI;

export default api;
