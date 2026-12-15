import fs from 'fs/promises';
import path from 'path';
import {
    collection,
    doc,
    getDocs,
    updateDoc,
} from 'firebase/firestore';
// Reuses the same env-driven config, emulator switch, and Auth sign-in as the
// Electron app itself, so this script always talks to whichever project (demo
// emulator or real) main.ts would - see ../main/firebaseClient.ts. To rehost
// against the real project, run with SB_USE_FIREBASE_EMULATORS=false.
import { db, useEmulators } from '../main/firebaseClient';
import { signInFromTerminal } from './signInFromTerminal';

// Same checkout main.ts's app-image handler reads from, and the same repo that
// GitHub Pages serves at ASSETS_BASE_URL. Override with SB_ASSETS_DIR if the
// assets repo is cloned somewhere else.
const ASSETS_DIR = process.env.SB_ASSETS_DIR || '/home/dragazzo/Documents/SerialBowl/serial-bowl-assests';
const IMAGES_DIR = path.join(ASSETS_DIR, 'images');

// Every coverImage value as it stood before this run, so a bad rehost can be
// undone - the original third-party URLs are otherwise gone from Firestore once
// they're overwritten. Gitignored; kept alongside the repo, not inside the
// assets checkout, so it never gets committed and published.
const BACKUP_PATH = path.join(__dirname, '..', 'covers-backup.json');

// Third-party cover hosts reject or rate-limit some clients; a browser-ish UA
// plus a Referer from the story's own host is what a normal page load sends.
const USER_AGENT =
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36';

const EXTENSION_BY_MIME: Record<string, string> = {
    'image/jpeg': '.jpg',
    'image/png': '.png',
    'image/gif': '.gif',
    'image/webp': '.webp',
    'image/avif': '.avif',
};

interface StoryMeta {
    id: string;
    title: string;
    coverImage: string;
}

// Long light-novel titles slugify into filenames that push against the 255-byte
// limit most filesystems impose, so cut them off at a word boundary. Collisions
// this introduces are handled by reserveFilename.
const MAX_SLUG_LENGTH = 60;

// Matches the existing hand-named files in images/ (shadow_slave.jpg,
// re-monarch.jpg, ...): lowercase, non-alphanumerics collapsed to underscores.
function slugifyTitle(title: string): string {
    const slug = title
        .toLowerCase()
        .replace(/['’]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');

    if (slug.length <= MAX_SLUG_LENGTH) return slug || 'untitled';

    const cut = slug.slice(0, MAX_SLUG_LENGTH);
    const lastBreak = cut.lastIndexOf('_');
    return (lastBreak > 0 ? cut.slice(0, lastBreak) : cut) || 'untitled';
}

function isRemote(coverImage: string): boolean {
    return /^https?:\/\//i.test(coverImage);
}

async function downloadCover(url: string): Promise<{ bytes: Uint8Array; extension: string }> {
    const response = await fetch(url, {
        redirect: 'follow',
        headers: {
            'User-Agent': USER_AGENT,
            'Accept': 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
            'Referer': new URL(url).origin + '/',
        },
    });

    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!contentType.startsWith('image/')) {
        // A redirect to an HTML error/landing page still comes back as 200 - that's
        // how the dead lightnovelworld covers present, so reject on type not status.
        throw new Error(`not an image (content-type: ${contentType || 'none'})`);
    }

    const extension = EXTENSION_BY_MIME[contentType] || path.extname(new URL(url).pathname) || '.jpg';
    return { bytes: new Uint8Array(await response.arrayBuffer()), extension };
}

// Two stories whose titles slugify identically would otherwise overwrite each
// other's cover, so the second one onward gets a numeric suffix.
function reserveFilename(slug: string, extension: string, taken: Set<string>): string {
    let candidate = `${slug}${extension}`;
    let counter = 2;
    while (taken.has(candidate)) {
        candidate = `${slug}_${counter}${extension}`;
        counter += 1;
    }
    taken.add(candidate);
    return candidate;
}

async function syncLibraryJson(renames: Map<string, string>): Promise<void> {
    const libraryPath = path.join(ASSETS_DIR, 'library.json');

    let stories: { title: string; coverImage: string }[];
    try {
        stories = JSON.parse(await fs.readFile(libraryPath, 'utf-8'));
    } catch {
        console.log('\nNo library.json in the assets repo - skipping.');
        return;
    }

    let updated = 0;
    for (const story of stories) {
        const filename = renames.get(story.title);
        if (filename && story.coverImage !== filename) {
            story.coverImage = filename;
            updated += 1;
        }
    }

    await fs.writeFile(libraryPath, JSON.stringify(stories, null, 2));
    console.log(`\nUpdated ${updated} coverImage values in ${libraryPath}.`);
}

async function run(): Promise<void> {
    const dryRun = process.argv.includes('--dry-run');

    console.log(`Target: ${useEmulators ? 'LOCAL EMULATORS' : 'REAL Firebase project'}`);
    console.log(`Assets: ${IMAGES_DIR}`);
    if (dryRun) console.log('Dry run - nothing will be written.\n');
    else console.log('');

    await signInFromTerminal();
    await fs.mkdir(IMAGES_DIR, { recursive: true });

    const taken = new Set(await fs.readdir(IMAGES_DIR));

    const snapshot = await getDocs(collection(db, 'stories'));
    const stories: StoryMeta[] = [];
    snapshot.forEach((storyDoc) => {
        const data = storyDoc.data() as Partial<StoryMeta>;
        stories.push({
            id: storyDoc.id,
            title: data.title || storyDoc.id,
            coverImage: data.coverImage || '',
        });
    });

    if (!dryRun) {
        await fs.writeFile(
            BACKUP_PATH,
            JSON.stringify({ savedAt: new Date().toISOString(), stories }, null, 2),
        );
        console.log(`Saved previous coverImage values to ${BACKUP_PATH}\n`);
    }

    const renames = new Map<string, string>();
    let rehosted = 0;
    let skipped = 0;
    const failures: { title: string; url: string; reason: string }[] = [];

    for (const story of stories) {
        if (!story.coverImage) {
            console.log(`  -  "${story.title}": no cover set`);
            skipped += 1;
            continue;
        }

        if (!isRemote(story.coverImage)) {
            skipped += 1;
            continue;
        }

        try {
            const { bytes, extension } = await downloadCover(story.coverImage);
            const filename = reserveFilename(slugifyTitle(story.title), extension, taken);

            if (!dryRun) {
                await fs.writeFile(path.join(IMAGES_DIR, filename), bytes);
                await updateDoc(doc(db, 'stories', story.id), { coverImage: filename });
            }

            renames.set(story.title, filename);
            console.log(`  ok "${story.title}" -> ${filename} (${(bytes.length / 1024).toFixed(0)} KB)`);
            rehosted += 1;
        } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            console.log(`  !! "${story.title}": ${reason}`);
            failures.push({ title: story.title, url: story.coverImage, reason });
        }
    }

    // library.json is no longer what the app reads (Firestore is), but it's still
    // the seed for migrateToFirebase.ts and the VITE_LIBRARY_SOURCE=static
    // fallback, and it ships in the same repo as images/. Leaving it pointing at
    // the old third-party URLs would make the assets repo self-inconsistent.
    if (!dryRun && rehosted > 0) {
        await syncLibraryJson(renames);
    }

    console.log(`\nRehosted ${rehosted}, already local ${skipped}, failed ${failures.length}.`);

    if (failures.length > 0) {
        console.log('\nThese still point at a remote URL - replace the cover by hand, then re-run:');
        for (const failure of failures) {
            console.log(`  "${failure.title}" (${failure.reason})\n    ${failure.url}`);
        }
    }

    if (rehosted > 0 && !dryRun) {
        console.log(`\nNow commit and push the new images so the PWA can see them:`);
        console.log(`  cd ${ASSETS_DIR} && git add images && git commit -m "add rehosted covers" && git push`);
    }
}

run()
    .then(() => process.exit(0))
    .catch((err) => {
        console.error(err);
        process.exit(1);
    });
