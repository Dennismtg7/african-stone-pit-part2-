import { useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  GoogleAuthProvider,
  OAuthProvider,
  RecaptchaVerifier,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  updateProfile
} from '@firebase/auth';
import { AVATARS } from '../constants.js';
import { api, createGuestSession } from '../services/api.js';
import { auth, firebaseConfigured } from '../services/firebase.js';
import { firebaseErrorMessage } from '../utils/errors.js';
import { Toast } from './Toast.jsx';

export function AuthScreen({ skin, busy, setBusy, notice, showError, setNotice, pendingProfile, onSignedIn }) {
  const [guestName, setGuestName] = useState('');
  const [guestAvatar, setGuestAvatar] = useState('🦁');
  const [showFirebaseAuth, setShowFirebaseAuth] = useState(false);
  const [registering, setRegistering] = useState(false);
  const [authMethod, setAuthMethod] = useState('email');
  const [form, setForm] = useState({ email: '', password: '', name: '', avatar: '🦁' });
  const [phone, setPhone] = useState('');
  const [phoneCode, setPhoneCode] = useState('');
  const [phoneConfirmation, setPhoneConfirmation] = useState(null);
  const recaptchaVerifier = useRef(null);

  async function enterAsGuest(event) {
    event.preventDefault();
    setBusy(true);
    try {
      const { user } = await createGuestSession({
        name: guestName.trim() || 'Player',
        avatar: guestAvatar
      });
      onSignedIn(user, `Welcome, ${user.name}!`);
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  }

  async function submitFirebase(event) {
    event.preventDefault();
    if (!auth || !firebaseConfigured) {
      showError(new Error('Firebase is not configured. Play immediately with a nickname above.'));
      return;
    }
    if (authMethod === 'phone') {
      await submitPhoneAuth();
      return;
    }
    setBusy(true);
    if (registering) pendingProfile.current = { name: form.name.trim(), avatar: form.avatar };
    try {
      const credential = registering
        ? await createUserWithEmailAndPassword(auth, form.email.trim(), form.password)
        : await signInWithEmailAndPassword(auth, form.email.trim(), form.password);
      if (registering) await updateProfile(credential.user, { displayName: form.name.trim() });
      const { user } = await api('/api/me/sync', {
        method: 'POST',
        body: JSON.stringify({
          name: registering ? form.name.trim() : credential.user.displayName || form.name.trim(),
          avatar: form.avatar
        })
      });
      pendingProfile.current = null;
      onSignedIn(user, `Welcome${registering ? '' : ' back'}, ${user.name}!`);
    } catch (error) {
      pendingProfile.current = null;
      showError(new Error(firebaseErrorMessage(error)));
    } finally {
      setBusy(false);
    }
  }

  async function submitPhoneAuth() {
    if (!phoneConfirmation && !form.name.trim()) {
      showError(new Error('Enter a display name before continuing with phone sign-in.'));
      return;
    }
    setBusy(true);
    try {
      if (!phoneConfirmation) {
        recaptchaVerifier.current?.clear();
        recaptchaVerifier.current = new RecaptchaVerifier(auth, 'recaptcha-container', { size: 'normal' });
        const confirmation = await signInWithPhoneNumber(auth, phone.trim(), recaptchaVerifier.current);
        setPhoneConfirmation(confirmation);
        setNotice('Verification code sent. Check your phone.');
        return;
      }
      pendingProfile.current = { name: form.name.trim(), avatar: form.avatar };
      const credential = await phoneConfirmation.confirm(phoneCode.trim());
      await updateProfile(credential.user, { displayName: form.name.trim() });
      const { user } = await api('/api/me/sync', {
        method: 'POST',
        body: JSON.stringify({ name: form.name.trim(), avatar: form.avatar })
      });
      pendingProfile.current = null;
      onSignedIn(user, `Welcome, ${user.name}!`);
    } catch (error) {
      pendingProfile.current = null;
      showError(new Error(firebaseErrorMessage(error)));
      if (error?.code === 'auth/invalid-verification-code' || error?.code === 'auth/code-expired') {
        setPhoneConfirmation(null);
        setPhoneCode('');
      }
    } finally {
      setBusy(false);
    }
  }

  async function signInWithProvider(provider) {
    if (!auth || !firebaseConfigured) return;
    setBusy(true);
    try {
      const credential = await signInWithPopup(auth, provider);
      const displayName = credential.user.displayName || credential.user.email?.split('@')[0] || '';
      const { user } = await api('/api/me/sync', {
        method: 'POST',
        body: JSON.stringify({ name: displayName || 'Stone Pit Player', avatar: form.avatar })
      });
      onSignedIn(user, `Welcome back, ${user.name}!`);
    } catch (error) {
      showError(new Error(firebaseErrorMessage(error)));
    } finally {
      setBusy(false);
    }
  }

  function signInWithApple() {
    const provider = new OAuthProvider('apple.com');
    provider.addScope('email');
    provider.addScope('name');
    return signInWithProvider(provider);
  }

  async function resetPassword() {
    if (!auth || !firebaseConfigured) return;
    const email = form.email.trim();
    if (!email) {
      showError(new Error('Enter your email address first, then choose Forgot password.'));
      return;
    }
    setBusy(true);
    try {
      await sendPasswordResetEmail(auth, email);
      setNotice('If an account exists for that email, password reset instructions have been sent.');
    } catch (error) {
      showError(new Error(firebaseErrorMessage(error)));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={`auth-page theme-${skin}`}>
      <h1>African <span>🪨</span> Stone Pit</h1>
      <p className="eyebrow">CHAIN CAPTURE GAME 🥳 BY MTG7</p>
      <div className="auth-welcome">🪨 Play Instantly</div>
      <p className="muted auth-copy">Chain your moves. Capture the column. Claim the pit.</p>

      <form className="panel auth-form" onSubmit={enterAsGuest}>
        <label>
          Nickname
          <input
            maxLength="18"
            placeholder="Enter your nickname"
            value={guestName}
            onChange={event => setGuestName(event.target.value)}
          />
        </label>
        <div className="avatar-select" role="group" aria-label="Choose avatar">
          {AVATARS.slice(0, 8).map(avatar => (
            <button
              type="button"
              key={avatar}
              aria-label={`Avatar ${avatar}`}
              aria-pressed={guestAvatar === avatar}
              className={guestAvatar === avatar ? 'selected' : ''}
              onClick={() => setGuestAvatar(avatar)}
            >
              {avatar}
            </button>
          ))}
        </div>
        <button className="primary full" disabled={busy}>
          {busy ? 'Entering…' : '▶ Play Now (Guest / Online)'}
        </button>
        <p className="auth-note">Instant local, AI, and real-time online room play — no sign-up required.</p>
      </form>

      {firebaseConfigured && (
        <>
          <button
            type="button"
            className="guest-button"
            onClick={() => setShowFirebaseAuth(prev => !prev)}
          >
            {showFirebaseAuth ? 'Hide Account Sign-In' : 'Sign in with Firebase Account'}
          </button>

          {showFirebaseAuth && (
            <div style={{ marginTop: 14, width: 'min(100%, 400px)' }}>
              <div className="auth-methods" aria-label="Sign-in method">
                <button type="button" className={authMethod === 'email' ? 'selected' : ''} onClick={() => { setAuthMethod('email'); setPhoneConfirmation(null); }}>Email</button>
                <button type="button" className={authMethod === 'phone' ? 'selected' : ''} onClick={() => { setAuthMethod('phone'); setPhoneConfirmation(null); }}>Phone</button>
              </div>
              <form className="panel auth-form" onSubmit={submitFirebase}>
                {(registering || authMethod === 'phone') && (
                  <>
                    <label>Display name<input maxLength="18" required value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} /></label>
                    <div className="avatar-select">
                      {AVATARS.slice(0, 8).map(avatar => (
                        <button type="button" aria-label={`Avatar ${avatar}`} className={form.avatar === avatar ? 'selected' : ''} key={avatar} onClick={() => setForm({ ...form, avatar })}>
                          {avatar}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {authMethod === 'email' ? (
                  <>
                    <label>Email<input type="email" autoComplete="email" required value={form.email} onChange={event => setForm({ ...form, email: event.target.value })} /></label>
                    <label>Password<input type="password" autoComplete={registering ? 'new-password' : 'current-password'} minLength="8" required value={form.password} onChange={event => setForm({ ...form, password: event.target.value })} /></label>
                    {!registering && <button type="button" className="text-button auth-forgot" disabled={busy} onClick={resetPassword}>Forgot password?</button>}
                    <button className="primary full" disabled={busy}>{busy ? 'Please wait…' : registering ? '▶ Create Account' : '▶ Sign In'}</button>
                  </>
                ) : (
                  <>
                    <label>Phone number<input type="tel" autoComplete="tel" placeholder="+254 7XX XXX XXX" required value={phone} onChange={event => setPhone(event.target.value)} /></label>
                    {phoneConfirmation && <label>SMS verification code<input inputMode="numeric" autoComplete="one-time-code" required value={phoneCode} onChange={event => setPhoneCode(event.target.value)} /></label>}
                    <button className="primary full" disabled={busy}>{busy ? 'Please wait…' : phoneConfirmation ? 'Verify and Sign In' : 'Send SMS code'}</button>
                    <div id="recaptcha-container" />
                  </>
                )}
                {authMethod === 'email' && (
                  <button type="button" className="text-button" onClick={() => setRegistering(!registering)}>
                    {registering ? 'Already have an account? Sign in' : 'New here? Create an account'}
                  </button>
                )}
                <div className="auth-divider"><span>OR CONTINUE WITH</span></div>
                <div className="auth-providers">
                  <button type="button" className="auth-provider" disabled={busy} onClick={() => signInWithProvider(new GoogleAuthProvider())}><b className="google-mark">G</b> Google</button>
                  <button type="button" className="auth-provider" disabled={busy} onClick={signInWithApple}><b></b> Apple</button>
                </div>
              </form>
            </div>
          )}
        </>
      )}

      {notice && <Toast message={notice} />}
    </main>
  );
}
