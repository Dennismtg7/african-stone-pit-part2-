export function firebaseErrorMessage(error) {
  const messages = {
    'auth/email-already-in-use': 'An account already exists for this email.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/invalid-credential': 'Email or password is incorrect.',
    'auth/user-disabled': 'This account has been disabled.',
    'auth/weak-password': 'Choose a password with at least 6 characters.',
    'auth/network-request-failed': 'Could not reach Firebase. Check your connection.',
    'auth/popup-closed-by-user': 'The sign-in window was closed before completing sign-in.',
    'auth/popup-blocked': 'Your browser blocked the sign-in window. Allow popups and try again.',
    'auth/unauthorized-domain': 'Add this site to Firebase Authentication authorized domains.',
    'auth/operation-not-allowed': 'This sign-in provider is not enabled in Firebase Authentication.',
    'auth/account-exists-with-different-credential': 'An account with this email already uses another sign-in method.',
    'auth/user-not-found': 'If an account exists for that email, password reset instructions have been sent.',
    'auth/invalid-phone-number': 'Enter a phone number in international format, such as +254712345678.',
    'auth/missing-phone-number': 'Enter your phone number, including the country code.',
    'auth/invalid-verification-code': 'That SMS code is incorrect. Check it and try again.',
    'auth/code-expired': 'That SMS code has expired. Request a new code.',
    'auth/captcha-check-failed': 'Phone verification failed. Complete the reCAPTCHA check and try again.',
    'auth/too-many-requests': 'Too many attempts. Wait a little while before trying again.'
  };
  return messages[error?.code] || error?.message || 'Firebase authentication failed.';
}
