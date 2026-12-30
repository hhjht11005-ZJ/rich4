/**
 * Browser Firebase Auth + Firestore wrapper (bundled via esbuild into firebaseClient.bundle.js).
 * Follows Google Cloud Starter Tier / Firebase Web SDK best practices:
 * - Named Firestore database from firebase-applet-config.json
 * - signInWithPopup only (never signInWithRedirect) with 127.0.0.1 -> localhost guard
 * - Scoped onSnapshot listeners gated on auth.currentUser with structured error reporting
 */
import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut
} from 'firebase/auth';
import {
  doc,
  getFirestore,
  onSnapshot
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const MATCH_ID = 'taiwan-main';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
};

export function handleFirestoreError(error, operationType, path) {
  const u = auth.currentUser;
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path,
    authInfo: {
      userId: u?.uid || null,
      emailVerified: Boolean(u?.emailVerified),
      isAnonymous: Boolean(u?.isAnonymous),
      tenantId: u?.tenantId || null,
      providerIds: (u?.providerData || []).map((p) => p.providerId || null)
    }
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  return errInfo;
}

export function getStandaloneSignInUrl() {
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
  }
  return standaloneUrl.toString();
}

export function isEmbeddedIframe() {
  try {
    return window.self !== window.top;
  } catch (_) {
    return true;
  }
}

export async function signInWithGooglePopup() {
  // Firebase Auth pre-authorizes localhost, not 127.0.0.1.
  const standaloneUrl = new URL(window.location.href);
  if (standaloneUrl.hostname === '127.0.0.1') {
    standaloneUrl.hostname = 'localhost';
    window.location.replace(standaloneUrl.toString());
    return { redirected: true, user: null };
  }

  const embedded = isEmbeddedIframe();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  try {
    const cred = await signInWithPopup(auth, provider);
    return { ok: true, user: cred.user, standaloneUrl: standaloneUrl.toString() };
  } catch (err) {
    const code = err?.code || 'auth/unknown';
    const needsExternal =
      embedded ||
      code === 'auth/popup-blocked' ||
      code === 'auth/popup-closed-by-user' ||
      code === 'auth/cancelled-popup-request' ||
      code === 'auth/unauthorized-domain';
    return {
      ok: false,
      code,
      message: err?.message || String(err),
      needsExternalBrowser: needsExternal,
      standaloneUrl: standaloneUrl.toString()
    };
  }
}

export async function signOutGoogle() {
  await signOut(auth);
}

export function watchAuth(cb) {
  return onAuthStateChanged(auth, (user) => cb(user || null));
}

export async function getCurrentIdToken(forceRefresh = false) {
  if (!auth.currentUser) return null;
  return auth.currentUser.getIdToken(forceRefresh);
}

export function subscribeOnlineDocs({ isCouple = false, onMatch, onPrivate, onError }) {
  if (!auth.currentUser) {
    return () => {};
  }

  const unsubs = [];
  const matchPath = `onlineMatches/${MATCH_ID}`;
  unsubs.push(
    onSnapshot(
      doc(db, 'onlineMatches', MATCH_ID),
      (snap) => {
        if (snap.exists() && onMatch) onMatch(snap.data());
      },
      (err) => {
        const info = handleFirestoreError(err, OperationType.GET, matchPath);
        if (onError) onError(info, matchPath);
      }
    )
  );

  if (isCouple) {
    const privatePath = `onlinePrivate/${MATCH_ID}`;
    unsubs.push(
      onSnapshot(
        doc(db, 'onlinePrivate', MATCH_ID),
        (snap) => {
          if (snap.exists() && onPrivate) onPrivate(snap.data());
        },
        (err) => {
          const info = handleFirestoreError(err, OperationType.GET, privatePath);
          if (onError) onError(info, privatePath);
        }
      )
    );
  }

  return () => {
    for (const u of unsubs) {
      try { u(); } catch (_) { /* ignore */ }
    }
  };
}
