const express = require('express');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const { Server } = require('socket.io');
const { registerRooms, validRoom } = require('./room-events');
const { memoryStore, redisStore } = require('./room-store');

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
registerRooms(io, process.env.REDIS_URL ? redisStore(io, process.env.REDIS_URL) : memoryStore());

app.use('/public', express.static(path.join(root, 'public')));
app.get('/', (req, res) => res.redirect(307, '/' + randomUUID()));
app.get('/:id', (req, res) => {
  if (!validRoom(req.params.id)) return res.sendStatus(404);
  res.sendFile(path.join(root, 'index.html'));
});

server.listen(Number(process.env.PORT ?? 3000), () => {
  const port = server.address().port;
  console.log('Code Lounge is listening on port ' + port);
  if (lanAddress && certFile) {
    console.log('Open https://' + lanAddress + ':' + port + ' after trusting the local certificate.');
    console.log('Certificate to install: .local-tls/code-lounge-ca.cer');
  }
});
