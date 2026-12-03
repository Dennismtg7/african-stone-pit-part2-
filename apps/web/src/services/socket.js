import { io } from 'socket.io-client';
import { getToken } from './api.js';

const SOCKET_URL = import.meta.env.VITE_API_URL || undefined;

export async function connectSocket() {
  const token = await getToken();
  if (!token) throw new Error('Start a session before playing online');
  return io(SOCKET_URL, {
    auth: { token },
    reconnectionDelay: 300,
    reconnectionDelayMax: 1500
  });
}
