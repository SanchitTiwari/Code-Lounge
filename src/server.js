const express = require('express');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const { Server } = require('socket.io');
const Y = require('yjs');

const app = express();
const { TLS_CERT_FILE: certFile, TLS_KEY_FILE: keyFile, LAN_ADDRESS: lanAddress } = process.env;
if (Boolean(certFile) !== Boolean(keyFile)) {
  throw new Error('Set both TLS_CERT_FILE and TLS_KEY_FILE to enable HTTPS.');
}
const server = certFile
  ? https.createServer({ cert: readFileSync(certFile), key: readFileSync(keyFile) }, app)
  : http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 2 * 1024 * 1024 });
const root = path.join(__dirname, '..');
const rooms = new Map();
const idleTime = 24 * 60 * 60 * 1000;

app.use('/public', express.static(path.join(root, 'public')));
app.get('/', (req, res) => res.redirect(307, '/' + randomUUID()));
app.get('/:id', (req, res) => {
  if (!validRoom(req.params.id)) return res.sendStatus(404);
  res.sendFile(path.join(root, 'index.html'));
});

function validRoom(id) {
  return typeof id === 'string' && /^[\w-]{1,80}$/.test(id);
}

function publishMembers(id, room) {
  io.to('room:' + id).emit('members', [...room.members.values()]);
}

function leaveCall(socket, room) {
  const member = room.members.get(socket.id);
  if (!member?.inCall) return;
  member.inCall = false;
  socket.to('room:' + socket.data.roomId).emit('call:leave', socket.id);
}

io.on('connection', socket => {
  socket.on('room:join', (data, reply) => {
    if (typeof reply !== 'function') return;
    const { id, name } = data || {};
    if (socket.data.roomId || !validRoom(id) || typeof name !== 'string' ||
        !name.trim() || name.length > 32) {
      return reply({ error: 'Enter a display name to join this room.' });
    }

    let room = rooms.get(id);
    if (!room) {
      room = { doc: new Y.Doc(), members: new Map(), messages: [], expiry: null };
      rooms.set(id, room);
    }
    clearTimeout(room.expiry);
    socket.data.roomId = id;
    room.members.set(socket.id, { id: socket.id, name: name.trim(), inCall: false });
    socket.join('room:' + id);
    reply({ update: Y.encodeStateAsUpdate(room.doc), messages: room.messages });
    publishMembers(id, room);
  });

  socket.on('document:update', update => {
    const id = socket.data.roomId;
    const room = rooms.get(id);
    if (!room || !Buffer.isBuffer(update)) return;
    try {
      Y.applyUpdate(room.doc, update);
    } catch {
      return;
    }
    socket.to('room:' + id).emit('document:update', update);
  });

  socket.on('chat:send', text => {
    const id = socket.data.roomId;
    const room = rooms.get(id);
    if (!room || typeof text !== 'string' || !text.trim() || text.length > 1000) return;
    const member = room.members.get(socket.id);
    const message = { name: member.name, text: text.trim(), sentAt: Date.now() };
    room.messages.push(message);
    if (room.messages.length > 100) room.messages.shift();
    io.to('room:' + id).emit('chat:message', message);
  });

  socket.on('call:join', reply => {
    const id = socket.data.roomId;
    const room = rooms.get(id);
    const member = room?.members.get(socket.id);
    if (!member || member.inCall || typeof reply !== 'function') return;
    const peers = [...room.members.values()].filter(peer => peer.inCall).map(peer => peer.id);
    member.inCall = true;
    reply(peers);
  });

  socket.on('call:leave', () => {
    const room = rooms.get(socket.data.roomId);
    if (room) leaveCall(socket, room);
  });

  socket.on('call:signal', signal => {
    const room = rooms.get(socket.data.roomId);
    const { to, description, candidate } = signal || {};
    if (to === socket.id || !room?.members.get(socket.id)?.inCall || !room.members.get(to)?.inCall) return;
    io.to(to).emit('call:signal', { from: socket.id, description, candidate });
  });

  socket.on('disconnect', () => {
    const id = socket.data.roomId;
    const room = rooms.get(id);
    if (!room) return;
    leaveCall(socket, room);
    room.members.delete(socket.id);
    if (room.members.size) {
      publishMembers(id, room);
      return;
    }
    room.expiry = setTimeout(() => {
      room.doc.destroy();
      rooms.delete(id);
    }, idleTime);
    room.expiry.unref();
  });
});

server.listen(Number(process.env.PORT ?? 3000), () => {
  const port = server.address().port;
  console.log('Code Lounge is listening on port ' + port);
  if (lanAddress && certFile) {
    console.log('Open https://' + lanAddress + ':' + port + ' after trusting the local certificate.');
    console.log('Certificate to install: .local-tls/code-lounge-ca.cer');
  }
});
