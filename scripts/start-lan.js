const { execFileSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } = require('node:fs');
const { isIPv4 } = require('node:net');
const path = require('node:path');

const ip = process.argv[2];
if (!isIPv4(ip)) {
  console.error('Usage: npm run start:lan -- <Mac Wi-Fi IPv4 address>');
  process.exit(1);
}

const directory = path.resolve('.local-tls');
const caKey = path.join(directory, 'ca-key.pem');
const caCert = path.join(directory, 'code-lounge-ca.cer');
const key = path.join(directory, 'server-key.pem');
const cert = path.join(directory, 'server-cert.pem');

function openssl(...args) {
  return execFileSync('openssl', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

function generateCertificates() {
  process.umask(0o077);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temp = mkdtempSync(path.join(directory, 'tmp-'));
  try {
    if (!existsSync(caCert) || !existsSync(caKey)) {
      const newKey = path.join(temp, 'ca-key.pem');
      const newCert = path.join(temp, 'ca.pem');
      const publicCert = path.join(temp, 'ca.cer');
      openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '365',
        '-subj', '/CN=Code Lounge Local CA', '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0',
        '-addext', 'keyUsage=critical,keyCertSign,cRLSign', '-keyout', newKey, '-out', newCert);
      openssl('x509', '-in', newCert, '-outform', 'DER', '-out', publicCert);
      renameSync(newKey, caKey);
      renameSync(publicCert, caCert);
    }

    const rootPem = path.join(temp, 'ca.pem');
    const request = path.join(temp, 'server.csr');
    const newKey = path.join(temp, 'server-key.pem');
    const newCert = path.join(temp, 'server-cert.pem');
    const extensions = path.join(temp, 'server.ext');
    openssl('x509', '-inform', 'DER', '-in', caCert, '-out', rootPem);
    openssl('x509', '-in', rootPem, '-checkend', '0', '-noout');
    writeFileSync(extensions, [
      'basicConstraints=critical,CA:FALSE',
      'keyUsage=critical,digitalSignature,keyEncipherment',
      'extendedKeyUsage=serverAuth',
      'subjectAltName=DNS:localhost,IP:127.0.0.1,IP:' + ip,
    ].join('\n') + '\n');
    openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=Code Lounge',
      '-keyout', newKey, '-out', request);
    openssl('x509', '-req', '-in', request, '-CA', rootPem, '-CAkey', caKey,
      '-sha256', '-days', '30', '-extfile', extensions, '-out', newCert);
    renameSync(newKey, key);
    renameSync(newCert, cert);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

try {
  generateCertificates();
} catch (error) {
  console.error('Could not prepare local HTTPS. ' + (error.stderr?.trim() || error.message));
  process.exit(1);
}

process.env.TLS_CERT_FILE = cert;
process.env.TLS_KEY_FILE = key;
process.env.LAN_ADDRESS = ip;
require('../src/server');
