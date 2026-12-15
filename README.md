# Serial Bowl

A personal tracker for serialized stories (manga, manhwa and web novels). It
keeps each story's chapter list, remembers what's been read, and checks the
source sites for new chapters.

It runs two ways from one React codebase:

- **Desktop app** (Electron, installed as a snap on Linux): the full app,
  including the update checker, which scrapes the source sites from the
  main process.
- **Web app / PWA** (GitHub Pages): for reading and marking chapters from a phone
  or another computer. It can't check for updates, since browsers block the
  cross-site scraping.

Both read and write the same library in Firebase Firestore.

## Layout

```
main/          Electron main process
  main.ts            window, IPC handlers, Firestore reads/writes, app-image:// covers
  tracker.ts         per-site scrapers: fetch a story's chapter list, parse out new chapters
  firebaseConfig.ts  Firebase project config (+ .env overrides), no side effects
  firebaseClient.ts  the main process's Firestore connection (real project or emulator)
  lib.ts             Story/Chapter model used by the main process
  preload.ts         exposes window.electronAPI to the renderer
renderer/      React UI (Vite), shared by Electron and the PWA
  src/api/api.ts           one AppAPI, two implementations: Electron IPC or browser + Firestore
  src/data/library.ts      Library/Story/Chapter model, dirty tracking, granular saves
  src/data/firebaseClient.ts  the browser's Firestore connection
  src/components/          desktop UI (MainView, story grid, detail/edit panels)
  src/pwa-content/         web UI (WebsiteView)
scripts/       one-off maintenance scripts (see below)
public/        icons, shared by both builds
```

Cover images aren't in this repo. They live in the separate
[serial-bowl-assests](https://github.com/dragazzo01/serial-bowl-assests) repo, under
`images/`. Electron reads them from a local checkout of that repo
(`SB_ASSETS_DIR`, defaulting to `~/Documents/SerialBowl/serial-bowl-assests`) and
falls back to its GitHub Pages copy. The PWA always uses the GitHub Pages copy.

## Data model

Firestore holds one `stories/{id}` doc per story (title, cover, summary,
homepage, status, `checkForUpdates`, `additionalInfo`). Its chapters live in a
`chapterChunks` subcollection, 100 chapters per doc, so loading a story costs a
handful of reads rather than one per chapter. A story's `id` is fixed when it's
created, so renaming a story never moves its doc.

Saves are granular. Each chapter and story tracks what changed, and
`Library.saveLibrary()` writes only that: a metadata merge, a patch to the
affected chunks, or a rewrite of one story's chunks when chapters are inserted
or removed mid-list. This keeps usage inside Firestore's free daily quota.

`firestore.rules` only lets one Firebase Auth UID through: the owner's Google
account. The PWA signs in with Firebase's Google popup. Electron can't, because
Google blocks its sign-in page inside embedded app windows. So the main process
opens it in the system browser and catches the redirect on 127.0.0.1
(`main/googleAuth.ts`). It then keeps the Google refresh token, encrypted with
the OS keyring, so later launches sign in silently (`main/authSession.ts`). The
scripts use the same browser flow but don't remember it. Against the emulator,
every client signs in as the owner UID with an unsigned custom token, which only
the emulator accepts.

The owner UID is written in three places that must agree: `firestore.rules`,
`OWNER_UID` in `main/firebaseConfig.ts`, and `OWNER_UID` in
`renderer/src/data/firebaseClient.ts`.

## Setup

```sh
npm install
cd renderer && npm install && cd ..
```

Two env files, both gitignored:

| File | Used by | Key settings |
| --- | --- | --- |
| `.env` | Electron main process, scripts | `SB_USE_FIREBASE_EMULATORS`, optional `FIREBASE_*` overrides, `SB_ASSETS_DIR` |
| `renderer/.env` | Vite (renderer) | `VITE_FIREBASE_*` project config, `VITE_USE_FIREBASE_EMULATORS` |

`renderer/.env.production` is committed. It forces `VITE_USE_FIREBASE_EMULATORS=false`
for every `vite build`, so a built site always talks to the real project, whatever
`renderer/.env` says.

The real project's config is built into `main/firebaseConfig.ts`. A Firebase web
config isn't secret: access is controlled by the rules above. So a packaged
desktop build needs no `.env`, and it always uses the real project.

## Development

Development runs against the local Firebase emulators, not the real project.

```sh
npm run emulators    # Firestore/Auth/Storage emulators + UI at localhost:4000
npm run sync:local   # copy the real library into the emulator (wipes local data first)
npm run dev          # Electron + Vite dev server, hot reload
```

`npm run emulators` loads `.emulator-data/` on start and saves back to it
**only when stopped cleanly with Ctrl+C**.

Opening `http://localhost:5173` in a browser while `npm run dev` is running gives
you the PWA UI against the emulator.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Electron + Vite dev server |
| `npm run emulators` | start the Firebase emulator suite |
| `npm run sync:local` | make the local emulator an exact copy of the real library (read-only on the real project) |
| `npm run serve` | production build of the PWA, served at `localhost:3000` against the **real** project |
| `npm run prod` | build and install the desktop app as a snap (asks for sudo) |
| `cd renderer && npm run deploy` | build the PWA for `/serial-bowl/` and publish it to GitHub Pages |
| `npm run covers` | download any cover that's still a third-party URL into the assets repo and point the story at the local file (`-- --dry-run` to preview) |
| `npm run migrate:firebase` | one-time import of the assets repo's old `library.json` into Firestore |

`npm run serve` is the closest local preview of the deployed site, but it serves
from `/` instead of `/serial-bowl/`, and it reads and writes your real library.

## Supported sites

The update checker (`main/tracker.ts`) knows these sites, matched on the
story's homepage URL:

frieren.online, demonicscans.org, ranobes.net (uses Puppeteer and may need a
captcha solved by hand), lightnovelworld.org, royalroad.com, genesistudio.com,
mangadex.org and chikari.moe.

Some need an extra value in the story's `additionalInfo`: a `chaptersLink` for
ranobes, lightnovelworld and genesis, and a `mangaID` for MangaDex.

To add a site, add a branch in `getStoryUpdateHTML` (how to fetch) and in
`parseStoryUpdateHTML` (how to turn the response into new `Chapter`s, newest
last, stopping at the story's latest known chapter).
