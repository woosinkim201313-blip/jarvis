import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithPopup,
  reauthenticateWithRedirect,
  setPersistence,
  signInWithPopup,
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

function isInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const nav = window.navigator as Navigator & { standalone?: boolean };
    return (
      window.matchMedia?.('(display-mode: standalone)').matches === true ||
      nav.standalone === true
    );
  } catch {
    return false;
  }
}

export function getAuthErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return err.code;
  }
  return '';
}

export function formatAuthError(err: unknown): string {
  const code = getAuthErrorCode(err);
  const message = err instanceof Error ? err.message : String(err);
  const host = typeof window !== 'undefined' ? window.location.hostname : '';

  if (code === 'auth/unauthorized-domain' || /unauthorized-domain/i.test(message)) {
    return `현재 도메인(${host || 'unknown'})이 Firebase 승인 도메인에 등록되지 않았습니다. Firebase Console > Authentication > Settings > Authorized domains에 추가하거나 게스트 모드로 시작해 주세요.`;
  }
  if (code === 'auth/popup-blocked' || /popup-blocked/i.test(message)) {
    return '브라우저에서 로그인 팝업이 차단되었습니다. 팝업을 허용하거나 게스트 모드로 시작해 주세요.';
  }
  if (
    code === 'auth/popup-closed-by-user' ||
    code === 'auth/cancelled-popup-request' ||
    /popup-closed-by-user|cancelled/i.test(message)
  ) {
    return 'Google 로그인 창이 닫혔습니다. 다시 시도하거나 게스트 모드로 바로 시작해 주세요.';
  }
  if (code === 'auth/network-request-failed' || /network-request-failed/i.test(message)) {
    return '네트워크 연결 문제로 Google 로그인에 실패했습니다. 잠시 후 다시 시도해 주세요.';
  }
  if (code === 'auth/operation-not-allowed') {
    return 'Firebase 콘솔에서 Google 로그인 제공업체가 비활성화되어 있습니다.';
  }
  if (code === 'auth/web-storage-unsupported') {
    return '브라우저 저장소가 차단되어 로그인을 유지할 수 없습니다. 쿠키/저장소를 허용하거나 게스트 모드를 이용해 주세요.';
  }
  if (code === 'auth/invalid-credential' || code === 'auth/account-exists-with-different-credential') {
    return 'Google 계정 인증 정보를 확인할 수 없습니다. 다른 계정으로 다시 시도해 주세요.';
  }
  const suffix = code ? ` (${code})` : '';
  return `Google 로그인에 실패했습니다${suffix}. 다시 시도하거나 게스트 모드로 바로 시작해 주세요.`;
}

// Keep OAuth access token strictly in memory (never localStorage/sessionStorage).
let cachedAccessToken: string | null = null;
let isSigningIn = false;

// Ensure getRedirectResult runs only once even under React StrictMode double-mounts.
let redirectResultPromise: Promise<{ user: User | null; accessToken: string | null; error: string | null }> | null =
  null;

function resolveRedirectResultOnce() {
  if (!redirectResultPromise) {
    redirectResultPromise = (async () => {
      await persistenceReady;
      const timeoutPromise = new Promise<{ user: User | null; accessToken: string | null; error: string | null }>(
        (resolve) => {
          window.setTimeout(() => {
            resolve({ user: null, accessToken: null, error: null });
          }, 5000);
        }
      );

      const checkPromise = (async () => {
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
          console.warn('[JARVIS Auth] Redirect sign-in error:', err);
          return {
            user: null,
            accessToken: null,
            error: formatAuthError(err),
          };
        }
      })();

      return Promise.race([checkPromise, timeoutPromise]);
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
    } else if (!auth.currentUser && !isSigningIn) {
      cachedAccessToken = null;
      onSignedOut();
    }
  });

  const unsub = onAuthStateChanged(auth, (user: User | null) => {
    if (!active) return;
    if (user) {
      onAuthSession(user, cachedAccessToken);
    } else if (redirectResolved && !isSigningIn) {
      cachedAccessToken = null;
      onSignedOut();
    }
  });

  return () => {
    active = false;
    unsub();
  };
}

export type SignInOutcome =
  | { redirected: true }
  | { redirected: false; user: User; accessToken: string | null };

/**
 * Smart Google sign-in:
 * - Inside an iframe (e.g. AI Studio preview): popup is required because Google blocks framing redirects.
 * - Standalone mobile PWA: redirect avoids home-screen popup blocking.
 * - Regular browser tab: try popup first (avoids third-party cookie partitioning dropping redirect results),
 *   and automatically fall back to same-window redirect if popups are blocked.
 */
export async function googleSignIn(): Promise<SignInOutcome> {
  await persistenceReady;
  const provider = buildProvider({ forceAccountPicker: true });
  const inIframe = isInIframe();
  const standalonePwa = isStandalonePwa();

  if (standalonePwa && !inIframe) {
    await signInWithRedirect(auth, provider);
    return { redirected: true };
  }

  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      cachedAccessToken = credential.accessToken;
    }
    return {
      redirected: false,
      user: result.user,
      accessToken: cachedAccessToken,
    };
  } catch (err) {
    const code = getAuthErrorCode(err);
    const canFallbackToRedirect =
      !inIframe &&
      (code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment');

    if (canFallbackToRedirect) {
      isSigningIn = false;
      await signInWithRedirect(auth, provider);
      return { redirected: true };
    }
    throw err;
  } finally {
    isSigningIn = false;
  }
}

/**
 * Refreshes the in-memory Google Workspace OAuth access token using the same
 * iframe/browser/PWA-safe strategy as googleSignIn.
 */
export async function refreshWorkspaceToken(email?: string | null): Promise<SignInOutcome> {
  await persistenceReady;
  const provider = buildProvider({ loginHint: email || undefined });
  const inIframe = isInIframe();
  const standalonePwa = isStandalonePwa();

  if (standalonePwa && !inIframe) {
    if (auth.currentUser) {
      await reauthenticateWithRedirect(auth.currentUser, provider);
    } else {
      await signInWithRedirect(auth, provider);
    }
    return { redirected: true };
  }

  isSigningIn = true;
  try {
    const result = auth.currentUser
      ? await reauthenticateWithPopup(auth.currentUser, provider)
      : await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (credential?.accessToken) {
      cachedAccessToken = credential.accessToken;
    }
    return {
      redirected: false,
      user: result.user,
      accessToken: cachedAccessToken,
    };
  } catch (err) {
    const code = getAuthErrorCode(err);
    const canFallbackToRedirect =
      !inIframe &&
      (code === 'auth/popup-blocked' ||
        code === 'auth/operation-not-supported-in-this-environment');

    if (canFallbackToRedirect) {
      isSigningIn = false;
      if (auth.currentUser) {
        await reauthenticateWithRedirect(auth.currentUser, provider);
      } else {
        await signInWithRedirect(auth, provider);
      }
      return { redirected: true };
    }
    throw err;
  } finally {
    isSigningIn = false;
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
