const Redis = require('ioredis');
const { createAdapter } = require('@socket.io/redis-adapter');

const idleSeconds = 24 * 60 * 60;
const emptyRoom = () => ({ update: null, messages: [], members: {}, membershipVersion: 0 });

function memoryStore() {
  const rooms = new Map();
  return {
    async change(id, mutate) {
      const entry = rooms.get(id);
      const room = entry?.room ?? emptyRoom();
      const result = mutate(room);
      clearTimeout(entry?.timer);
      const timer = setTimeout(() => rooms.delete(id), idleSeconds * 1000);
      timer.unref();
      rooms.set(id, { room, timer });
      return result;
    },
  };
}

function redisStore(io, url) {
  const redis = new Redis(url, { maxRetriesPerRequest: 2 });
  const subscriber = redis.duplicate();
  io.adapter(createAdapter(redis, subscriber));
  // Wait for the adapter's subscriptions before accepting an initial room join.
  io.use((socket, next) => {
    subscriber.ping().then(() => next(), () => socket.conn.close());
  });
  subscriber.on('close', () => {
    for (const socket of io.sockets.sockets.values()) socket.conn.close();
  });
  redis.defineCommand('saveLoungeRoom', {
    numberOfKeys: 1,
    lua: `
      local current = redis.call('GET', KEYS[1]) or ''
      if current ~= ARGV[1] then return 0 end
      redis.call('SET', KEYS[1], ARGV[2], 'EX', ARGV[3])
      return 1
    `,
  });

  return {
    async change(id, mutate) {
      const key = 'code-lounge:room:' + id;
      for (let attempt = 0; attempt < 32; attempt++) {
        const previous = await redis.get(key);
        const room = previous ? JSON.parse(previous) : emptyRoom();
        const result = mutate(room);
        const next = JSON.stringify(room);
        if (next === previous) return result;
        if (await redis.saveLoungeRoom(key, previous ?? '', next, idleSeconds)) return result;
      }
      throw new Error('Room state is busy. Try again.');
    },
  };
}

module.exports = { memoryStore, redisStore };
