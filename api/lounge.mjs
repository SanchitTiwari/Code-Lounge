import { createServer } from 'node:http';
import { Server } from 'socket.io';
import rooms from '../src/room-events.js';
import stores from '../src/room-store.js';

if (!process.env.REDIS_URL) throw new Error('Set REDIS_URL for the Code Lounge WebSocket function.');

const server = createServer((request, response) => {
  response.writeHead(404).end();
});
const io = new Server(server, {
  path: '/api/lounge',
  addTrailingSlash: false,
  transports: ['websocket'],
  serveClient: false,
  maxHttpBufferSize: 2 * 1024 * 1024,
});
rooms.registerRooms(io, stores.redisStore(io, process.env.REDIS_URL));

export default server;
