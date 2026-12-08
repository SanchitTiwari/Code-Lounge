const { randomUUID } = require('node:crypto');
const Y = require('yjs');

const leaseMs = 75_000;
const heartbeatMs = 25_000;
const emptyUpdate = Uint8Array.of(0, 0);
const validRoom = id => typeof id === 'string' && /^[\w-]{1,80}$/.test(id);

function activeMembers(room) {
  const now = Date.now();
  return Object.values(room.members).filter(member => member.expiresAt > now);
}

function membershipChange(room, members = activeMembers(room)) {
  return { members, version: ++room.membershipVersion };
}

function publishMembers(io, channel, { members, version }) {
  io.to(channel).emit('members', members.map(({ id, name, inCall }) => ({ id, name, inCall })), version);
}

function registerRooms(io, store) {
  io.on('connection', socket => {
    let roomId;
    let channel;
    let heartbeat;
    let pending = Promise.resolve();
    const memberOf = room => Object.hasOwn(room.members, socket.id) ? room.members[socket.id] : undefined;

    function run(operation, onError = () => socket.conn.close()) {
      pending = pending.then(operation).catch(error => {
        console.error('Room operation failed:', error.message);
        onError();
      });
    }

    socket.on('room:join', (data, reply) => {
      if (typeof reply !== 'function') return;
      run(async () => {
        const { id, name } = data || {};
        if (roomId || !validRoom(id) || typeof name !== 'string' || !name.trim() || name.length > 32) {
          return reply({ error: 'Enter a display name to join this room.' });
        }

        roomId = id;
        channel = 'room:' + id;
        await socket.join(channel);
        const { update, messages, membership } = await store.change(id, room => {
          room.members[socket.id] = { id: socket.id, name: name.trim(), inCall: false, expiresAt: Date.now() + leaseMs };
          return { update: room.update, messages: room.messages.slice(), membership: membershipChange(room) };
        });
        if (!socket.connected) return;
        reply({ update: update ? Buffer.from(update, 'base64') : Buffer.from(emptyUpdate), messages });
        publishMembers(io, channel, membership);
        heartbeat = setInterval(() => run(async () => {
          const refreshed = await store.change(id, room => {
            const member = memberOf(room);
            if (!member) return null;
            member.expiresAt = Date.now() + leaseMs;
            const members = activeMembers(room);
            if (members.length === Object.keys(room.members).length) return null;
            room.members = Object.fromEntries(members.map(peer => [peer.id, peer]));
            return membershipChange(room, members);
          });
          if (refreshed) publishMembers(io, channel, refreshed);
        }), heartbeatMs);
        heartbeat.unref();
      }, () => socket.conn.close());
    });

    socket.on('document:update', update => run(async () => {
      if (!roomId || !Buffer.isBuffer(update)) return;
      try {
        Y.decodeUpdate(update);
      } catch {
        return;
      }
      const saved = await store.change(roomId, room => {
        if (!memberOf(room)) return false;
        const previous = room.update ? Buffer.from(room.update, 'base64') : emptyUpdate;
        room.update = Buffer.from(Y.mergeUpdates([previous, update])).toString('base64');
        return true;
      });
      if (saved) socket.to(channel).emit('document:update', update);
    }));

    socket.on('chat:send', text => run(async () => {
      if (!roomId || typeof text !== 'string' || !text.trim() || text.length > 1000) return;
      const id = randomUUID();
      const message = await store.change(roomId, room => {
        const member = memberOf(room);
        if (!member) return null;
        const entry = { id, name: member.name, text: text.trim(), sentAt: Date.now() };
        room.messages.push(entry);
        if (room.messages.length > 100) room.messages.shift();
        return entry;
      });
      if (message) io.to(channel).emit('chat:message', message);
    }));

    socket.on('call:join', reply => run(async () => {
      if (!roomId || typeof reply !== 'function') return;
      const peers = await store.change(roomId, room => {
        const member = memberOf(room);
        if (!member || member.inCall) return null;
        const peers = activeMembers(room).filter(peer => peer.inCall).map(peer => peer.id);
        member.inCall = true;
        return peers;
      });
      if (peers) reply(peers);
    }));

    socket.on('call:leave', () => run(async () => {
      if (!roomId) return;
      const left = await store.change(roomId, room => {
        const member = memberOf(room);
        if (!member?.inCall) return false;
        member.inCall = false;
        return true;
      });
      if (left) socket.to(channel).emit('call:leave', socket.id);
    }));

    socket.on('call:signal', signal => run(async () => {
      const { to, description, candidate } = signal || {};
      if (!roomId || typeof to !== 'string' || to === socket.id) return;
      const allowed = await store.change(roomId, room => {
        const members = activeMembers(room);
        return members.some(peer => peer.id === socket.id && peer.inCall) &&
          members.some(peer => peer.id === to && peer.inCall);
      });
      if (allowed) io.to(to).emit('call:signal', { from: socket.id, description, candidate });
    }));

    socket.on('disconnect', () => {
      clearInterval(heartbeat);
      run(async () => {
        if (!roomId) return;
        const { inCall, membership } = await store.change(roomId, room => {
          const inCall = memberOf(room)?.inCall;
          delete room.members[socket.id];
          return { inCall, membership: membershipChange(room) };
        });
        if (inCall) socket.to(channel).emit('call:leave', socket.id);
        publishMembers(io, channel, membership);
      }, () => {});
    });
  });
}

module.exports = { registerRooms, validRoom };
