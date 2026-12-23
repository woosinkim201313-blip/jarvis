import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithRedirect,
  setPersistence,
  signInWithRedirect,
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

// Keep the user signed in across refreshes and mobile home-screen launches.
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

// Keep OAuth access token strictly in memory (never localStorage/sessionStorage).
let cachedAccessToken: string | null = null;

// Ensure getRedirectResult runs only once even under React StrictMode double-mounts.
let redirectResultPromise: Promise<{ user: User | null; accessToken: string | null; error: string | null }> | null =
  null;

function resolveRedirectResultOnce() {
  if (!redirectResultPromise) {
    redirectResultPromise = (async () => {
      await persistenceReady;
      try {
        const result = await getRedirectResult(auth);
        if (result) {
          const credential = GoogleAuthProvider.credentialFromResult(result);
          if (credential?.accessToken) {
            cachedAccessToken = credential.accessToken;
          }
          return { user: result.user, accessToken: cachedAccessToken, error: null };
        }
        return { user: null, accessToken: null, error: null };
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.warn('[JARVIS Auth] Redirect sign-in error:', message);
        if (/unauthorized-domain/i.test(message)) {
          return {
            user: null,
            accessToken: null,
            error:
              '현재 도메인이 Firebase 승인 도메인에 등록되어 있지 않습니다. 게스트 모드로 바로 사용하거나 관리자에게 도메인 등록을 요청해 주세요.',
          };
        }
        if (/cancelled|canceled|closed/i.test(message)) {
          return {
            user: null,
            accessToken: null,
            error: 'Google 로그인이 취소되었습니다. 다시 시도하거나 게스트 모드로 시작해 주세요.',
          };
        }
        return {
          user: null,
          accessToken: null,
          error: 'Google 로그인 리디렉션 처리에 실패했습니다. 다시 시도하거나 게스트 모드로 시작해 주세요.',
        };
      }
    })();
  }
  return redirectResultPromise;
}

export function initAuth(
  onAuthSession: (user: User, token: string | null) => void,
  onSignedOut: () => void,
  onAuthError?: (message: string) => void
) {
  let active = true;
  let redirectResolved = false;

  void resolveRedirectResultOnce().then((res) => {
    if (!active) return;
    redirectResolved = true;
    if (res.error) {
      onAuthError?.(res.error);
    }
    if (res.user) {
      onAuthSession(res.user, res.accessToken);
    } else if (!auth.currentUser) {
      cachedAccessToken = null;
      onSignedOut();
    }
  });

  const unsub = onAuthStateChanged(auth, (user: User | null) => {
    if (!active) return;
    if (user) {
      onAuthSession(user, cachedAccessToken);
    } else if (redirectResolved) {
      cachedAccessToken = null;
      onSignedOut();
    }
  });

  return () => {
    active = false;
    unsub();
  };
}

export async function googleSignIn(): Promise<void> {
  await persistenceReady;
  const provider = buildProvider({ forceAccountPicker: true });
  await signInWithRedirect(auth, provider);
}

/**
 * Refreshes the in-memory Google Workspace OAuth access token via same-window redirect.
 */
export async function refreshWorkspaceToken(email?: string | null): Promise<void> {
  await persistenceReady;
  const provider = buildProvider({ loginHint: email || undefined });
  if (auth.currentUser) {
    await reauthenticateWithRedirect(auth.currentUser, provider);
  } else {
    await signInWithRedirect(auth, provider);
  }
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
