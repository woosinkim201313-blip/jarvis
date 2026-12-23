import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithPopup,
  setPersistence,
  signInWithPopup,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const SCOPES = [
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
] as const;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

// Keep the user signed in across refreshes and browser restarts.
const persistenceReady = setPersistence(auth, browserLocalPersistence).catch((err) => {
  console.warn('[JARVIS Auth] Failed to set local persistence:', err);
});

function buildProvider(opts?: { loginHint?: string; forceAccountPicker?: boolean }) {
  const provider = new GoogleAuthProvider();
  for (const scope of SCOPES) {
    provider.addScope(scope);
  }
  const params: Record<string, string> = {};
  if (opts?.loginHint) {
    params.login_hint = opts.loginHint;
  }
  if (opts?.forceAccountPicker) {
    params.prompt = 'select_account';
  }
  if (Object.keys(params).length > 0) {
    provider.setCustomParameters(params);
  }
  return provider;
}

let isSigningIn = false;
// Keep OAuth access token strictly in memory (never localStorage/sessionStorage).
let cachedAccessToken: string | null = null;

export function initAuth(
  onAuthSession: (user: User, token: string | null) => void,
  onSignedOut: () => void
) {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      onAuthSession(user, cachedAccessToken);
    } else if (!isSigningIn) {
      cachedAccessToken = null;
      onSignedOut();
    }
  });
}

export async function googleSignIn(): Promise<{ user: User; accessToken: string }> {
  await persistenceReady;
  isSigningIn = true;
  try {
    const provider = buildProvider({ forceAccountPicker: true });
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Google 액세스 토큰을 받지 못했습니다. 다시 시도해 주세요.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

let inFlightRefresh: Promise<string> | null = null;

/**
 * Refreshes the in-memory Google Workspace OAuth access token for an already
 * signed-in user without forcing the full account picker or consent screen again.
 */
export async function refreshWorkspaceToken(email?: string | null): Promise<string> {
  if (inFlightRefresh) return inFlightRefresh;
  inFlightRefresh = (async () => {
    await persistenceReady;
    isSigningIn = true;
    try {
      const provider = buildProvider({ loginHint: email || undefined });
      const result = auth.currentUser
        ? await reauthenticateWithPopup(auth.currentUser, provider)
        : await signInWithPopup(auth, provider);
      const credential = GoogleAuthProvider.credentialFromResult(result);
      if (!credential?.accessToken) {
        throw new Error('Google Workspace 권한 토큰을 받지 못했습니다.');
      }
      cachedAccessToken = credential.accessToken;
      return cachedAccessToken;
    } finally {
      isSigningIn = false;
      inFlightRefresh = null;
    }
  })();
  return inFlightRefresh;
}

export function getAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearAccessToken(): void {
  cachedAccessToken = null;
}

export async function logout(): Promise<void> {
  cachedAccessToken = null;
  await auth.signOut();
}
