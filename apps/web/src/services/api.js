import { auth } from './firebase.js';

const API_URL = import.meta.env.VITE_API_URL || '';
const GUEST_TOKEN_KEY = 'stonepit_guest_token';

export function getGuestToken() {
  return localStorage.getItem(GUEST_TOKEN_KEY);
}

export function setGuestToken(token) {
  if (token) localStorage.setItem(GUEST_TOKEN_KEY, token);
  else localStorage.removeItem(GUEST_TOKEN_KEY);
}

export async function getToken() {
  if (auth?.currentUser) {
    return auth.currentUser.getIdToken();
  }
  return getGuestToken();
}

export async function api(path, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set('Content-Type', 'application/json');
  const token = await getToken();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const response = await fetch(`${API_URL}${path}`, { ...options, headers });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}

export async function createGuestSession({ name, avatar }) {
  const result = await api('/api/guest', {
    method: 'POST',
    body: JSON.stringify({ name, avatar })
  });
  setGuestToken(result.token);
  return result;
}
