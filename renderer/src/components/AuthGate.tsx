// renderer/src/components/AuthGate.tsx
import React, { useEffect, useState } from 'react';
import api, { AuthState } from '../api/api';
import './AuthGate.css';

// Renders its children only once the owner's Google account is signed in.
// firestore.rules enforce the same thing server-side - this just shows a
// sign-in screen instead of an app full of permission errors.
const AuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [state, setState] = useState<AuthState | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        api.getAuthState().then(setState, (error) => {
            setState({ signedIn: false, error: error instanceof Error ? error.message : String(error) });
        });
    }, []);

    const run = async (action: () => Promise<AuthState>) => {
        setBusy(true);
        try {
            setState(await action());
        } finally {
            setBusy(false);
        }
    };

    if (!state) {
        return <div className="auth-gate">Checking sign-in...</div>;
    }

    if (state.signedIn && state.isOwner) {
        return <>{children}</>;
    }

    return (
        <div className="auth-gate">
            <h1>Serial Bowl</h1>
            {state.signedIn ? (
                <>
                    <p>{state.email ?? 'This account'} doesn't have access to this library.</p>
                    <p className="auth-gate-detail">Account UID: <code>{state.uid}</code></p>
                    <button disabled={busy} onClick={() => run(api.signOut)}>
                        Sign out
                    </button>
                </>
            ) : (
                <>
                    <button disabled={busy} onClick={() => run(api.signIn)}>
                        {busy ? 'Waiting for Google...' : 'Sign in with Google'}
                    </button>
                    {busy && api.isElectron && (
                        <p className="auth-gate-detail">Finish signing in in your browser.</p>
                    )}
                    {state.error && <p className="auth-gate-error">{state.error}</p>}
                </>
            )}
        </div>
    );
};

export default AuthGate;
