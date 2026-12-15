import http from 'http';
import crypto from 'crypto';
import { AddressInfo } from 'net';

// Google's OAuth flow for installed apps: open the sign-in page in the system
// browser, catch the redirect on a one-off 127.0.0.1 server, swap the code for
// tokens. Plain Node (no Electron), so the scripts in ../scripts can use it too.
// https://developers.google.com/identity/protocols/oauth2/native-app

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
// Identity only. Requesting nothing beyond these also keeps Google from expiring
// the refresh token after 7 days while the consent screen is in "Testing".
const SCOPES = 'openid email profile';
const SIGN_IN_TIMEOUT_MS = 5 * 60 * 1000;

export interface GoogleClient {
    clientId: string;
    clientSecret: string;
}

export interface GoogleTokens {
    idToken: string;
    // Only present on the interactive sign-in, and only if Google issued one.
    refreshToken?: string;
}

function base64url(buffer: Buffer): string {
    return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function assertConfigured(client: GoogleClient): void {
    if (!client.clientId || !client.clientSecret) {
        throw new Error(
            'Google sign-in is not configured: set GOOGLE_DESKTOP_CLIENT_ID and GOOGLE_DESKTOP_CLIENT_SECRET (see main/firebaseConfig.ts).',
        );
    }
}

async function requestTokens(params: Record<string, string>): Promise<{ id_token?: string; refresh_token?: string }> {
    const response = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(params).toString(),
    });
    const body = await response.json();
    if (!response.ok) {
        const error = new Error(`Google token request failed: ${body.error ?? response.status} ${body.error_description ?? ''}`.trim());
        (error as Error & { code?: string }).code = body.error;
        throw error;
    }
    return body;
}

const RESULT_PAGE = (message: string) =>
    `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Serial Bowl</title></head>` +
    `<body style="font-family:sans-serif;text-align:center;padding-top:4em">${message}</body></html>`;

// Interactive sign-in. `openUrl` shows the Google page to the user (Electron's
// shell.openExternal, or printing it from a script).
export async function signInInteractively(
    client: GoogleClient,
    openUrl: (url: string) => void | Promise<void>,
): Promise<GoogleTokens> {
    assertConfigured(client);

    const verifier = base64url(crypto.randomBytes(32));
    const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
    const state = base64url(crypto.randomBytes(16));

    const server = http.createServer();
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    const redirectUri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    try {
        const codePromise = new Promise<string>((resolve, reject) => {
            const timer = setTimeout(() => reject(new Error('Google sign-in timed out.')), SIGN_IN_TIMEOUT_MS);
            server.on('request', (req, res) => {
                const url = new URL(req.url ?? '/', redirectUri);
                // Browsers also ask for /favicon.ico and the like - ignore anything
                // that isn't the OAuth redirect itself.
                if (url.pathname !== '/' || !url.searchParams.has('state')) {
                    res.writeHead(404).end();
                    return;
                }
                const code = url.searchParams.get('code');
                const error = url.searchParams.get('error');
                const ok = !error && code && url.searchParams.get('state') === state;
                res.writeHead(ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
                res.end(RESULT_PAGE(ok
                    ? 'Signed in to Serial Bowl. You can close this tab.'
                    : 'Sign-in failed. Close this tab and try again from Serial Bowl.'));
                clearTimeout(timer);
                if (ok) resolve(code!);
                else reject(new Error(`Google sign-in failed: ${error ?? 'state mismatch'}`));
            });
        });

        const authUrl = new URL(AUTH_URL);
        authUrl.search = new URLSearchParams({
            client_id: client.clientId,
            redirect_uri: redirectUri,
            response_type: 'code',
            scope: SCOPES,
            code_challenge: challenge,
            code_challenge_method: 'S256',
            state,
            // offline + consent: Google only hands out a refresh token on a
            // consented offline request, and that's what lets Electron stay signed in.
            access_type: 'offline',
            prompt: 'consent select_account',
        }).toString();
        await openUrl(authUrl.toString());

        const code = await codePromise;
        const tokens = await requestTokens({
            code,
            client_id: client.clientId,
            client_secret: client.clientSecret,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
            code_verifier: verifier,
        });
        if (!tokens.id_token) throw new Error('Google returned no ID token.');
        return { idToken: tokens.id_token, refreshToken: tokens.refresh_token };
    } finally {
        server.close();
    }
}

// Silent sign-in from a stored refresh token. Throws with code 'invalid_grant'
// when the token was revoked or expired, meaning the user has to sign in again.
export async function refreshIdToken(client: GoogleClient, refreshToken: string): Promise<string> {
    assertConfigured(client);
    const tokens = await requestTokens({
        refresh_token: refreshToken,
        client_id: client.clientId,
        client_secret: client.clientSecret,
        grant_type: 'refresh_token',
    });
    if (!tokens.id_token) throw new Error('Google returned no ID token.');
    return tokens.id_token;
}
