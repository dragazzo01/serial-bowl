import 'dotenv/config';
import fs from 'fs';
import path from 'path';

// Copies the Google desktop OAuth client from `.env` into dist/main/, which is
// gitignored but packaged into the snap - a packaged build gets no `.env`, and
// these values are kept out of git. main/firebaseConfig.ts reads the file.
const clientId = process.env.GOOGLE_DESKTOP_CLIENT_ID;
const clientSecret = process.env.GOOGLE_DESKTOP_CLIENT_SECRET;
const outPath = path.join(__dirname, '..', 'dist', 'main', 'googleClient.json');

if (!clientId || !clientSecret) {
    console.warn('GOOGLE_DESKTOP_CLIENT_ID/SECRET not set in .env - the built app will not be able to sign in with Google.');
    fs.rmSync(outPath, { force: true });
} else {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify({ clientId, clientSecret }));
    console.log(`Wrote Google sign-in client to ${path.relative(process.cwd(), outPath)}`);
}
