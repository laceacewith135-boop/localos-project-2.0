import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  signInWithPopup,
  signOut,
  type AuthError,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

function mapFirebaseAuthError(err: unknown): Error {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as AuthError).code)
      : '';
  const message =
    err && typeof err === 'object' && 'message' in err
      ? String((err as { message?: string }).message)
      : '';

  if (
    code === 'auth/unauthorized-domain' ||
    /unauthorized domain/i.test(message) ||
    /auth\/unauthorized-domain/i.test(message)
  ) {
    return new Error(
      'Google sign-in is not available on this domain. For local use, sign in with email/password instead (or add this host under Firebase Console → Authentication → Settings → Authorized domains).',
    );
  }
  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return new Error('Google sign-in was cancelled.');
  }
  if (code === 'auth/popup-blocked') {
    return new Error('Pop-up was blocked by the browser. Allow pop-ups for this site and try again.');
  }
  if (message) {
    return new Error(message);
  }
  return new Error('Google sign-in failed. Use email/password instead.');
}

export const signInWithGoogle = async () => {
  try {
    return await signInWithPopup(auth, googleAuthProvider);
  } catch (err) {
    throw mapFirebaseAuthError(err);
  }
};

export const logOutFirebase = () => signOut(auth);
