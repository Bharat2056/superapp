import { io, type Socket } from 'socket.io-client';
import { API_URL } from './config';

let socket: Socket | null = null;

export function connectChatSocket(token: string): Socket {
  if (socket) {
    socket.disconnect();
  }

  socket = io(`${API_URL}/chat`, {
    transports: ['websocket'],
    auth: { token },
  });

  return socket;
}

export function getChatSocket(): Socket | null {
  return socket;
}

export function disconnectChatSocket() {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}