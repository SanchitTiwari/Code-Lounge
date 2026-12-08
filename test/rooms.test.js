const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { test } = require('node:test');
const { io } = require('socket.io-client');
const Y = require('yjs');

test('room clients merge edits and isolate presence, chat, and call signaling', { timeout: 15000 }, async t => {
  const server = spawn(process.execPath, ['src/server.js'], {
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => server.kill());
  const port = await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.once('exit', code => reject(new Error('Server exited with code ' + code)));
    server.stdout.once('data', data => resolve(String(data).trim().split(' ').at(-1)));
  });
  const base = 'http://localhost:' + port;
  const redirect = await fetch(base, { redirect: 'manual' });
  assert.equal(redirect.status, 307);
  assert.match(redirect.headers.get('location'), /^\/[\da-f-]{36}$/);
  assert.match(await (await fetch(base + redirect.headers.get('location'))).text(), /Code Lounge/);

  async function client(id, name) {
    const socket = io(base, { forceNew: true });
    const doc = new Y.Doc();
    t.after(() => { socket.close(); doc.destroy(); });
    await once(socket, 'connect');
    socket.on('document:update', update => Y.applyUpdate(doc, new Uint8Array(update), 'remote'));
    const membership = once(socket, 'members');
    const snapshot = await socket.timeout(2000).emitWithAck('room:join', { id, name });
    Y.applyUpdate(doc, new Uint8Array(snapshot.update), 'remote');
    doc.on('update', (update, origin) => {
      if (origin !== 'remote') socket.emit('document:update', update);
    });
    await membership;
    return { socket, doc, text: doc.getText('source'), snapshot };
  }

  const a = await client('shared', 'Ada');
  const presence = once(a.socket, 'members');
  const b = await client('shared', 'Grace');
  assert.deepEqual((await presence)[0].map(member => member.name), ['Ada', 'Grace']);
  const other = await client('other', 'Linus');

  const aUpdate = once(a.socket, 'document:update');
  const bUpdate = once(b.socket, 'document:update');
  a.text.insert(0, 'Ada ');
  b.text.insert(0, 'Grace ');
  await Promise.all([aUpdate, bUpdate]);
  assert.equal(a.text.toString(), b.text.toString());
  assert.match(a.text.toString(), /Ada/);
  assert.match(a.text.toString(), /Grace/);
  assert.equal(other.text.toString(), '');

  const message = once(b.socket, 'chat:message');
  a.socket.emit('chat:send', 'Hello, Grace!');
  assert.deepEqual((await message)[0].name, 'Ada');
  const late = await client('shared', 'Katherine');
  assert.equal(late.text.toString(), a.text.toString());
  assert.equal(late.snapshot.messages[0].text, 'Hello, Grace!');
  assert.equal((await client('other', 'Margaret')).snapshot.messages.length, 0);

  assert.deepEqual(await a.socket.timeout(2000).emitWithAck('call:join'), []);
  assert.deepEqual(await b.socket.timeout(2000).emitWithAck('call:join'), [a.socket.id]);
  assert.deepEqual(await other.socket.timeout(2000).emitWithAck('call:join'), []);
  const signal = once(a.socket, 'call:signal');
  b.socket.emit('call:signal', { to: a.socket.id, candidate: { candidate: 'candidate' } });
  assert.equal((await signal)[0].from, b.socket.id);
  const left = once(a.socket, 'call:leave');
  const afterLeave = once(a.socket, 'members');
  const departingId = b.socket.id;
  b.socket.disconnect();
  assert.equal((await left)[0], departingId);
  assert.deepEqual((await afterLeave)[0].map(member => member.name), ['Ada', 'Katherine']);
});
