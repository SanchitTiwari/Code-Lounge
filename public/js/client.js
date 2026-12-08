import CodeMirror from 'codemirror';
import 'codemirror/lib/codemirror.css';
import 'codemirror/theme/dracula.css';
import 'codemirror/mode/javascript/javascript';
import 'codemirror/mode/python/python';
import 'codemirror/mode/clike/clike';
import 'codemirror/addon/edit/matchbrackets';
import * as Y from 'yjs';
import { io } from 'socket.io-client';
import { setupCalls } from './calls.js';

const byId = id => document.getElementById(id);
const onVercel = typeof CODE_LOUNGE_VERCEL !== 'undefined' && CODE_LOUNGE_VERCEL;
if (onVercel && location.pathname === '/') {
  history.replaceState(null, '', '/' + crypto.randomUUID());
}
const roomId = decodeURIComponent(location.pathname.split('/')[1]);
const socket = io(onVercel ? { path: '/api/lounge', transports: ['websocket'], addTrailingSlash: false } : {});
const doc = new Y.Doc();
const source = doc.getText('source');
const settings = doc.getMap('settings');
const editorOrigin = Symbol('editor');
const remoteOrigin = Symbol('remote');
const undo = new Y.UndoManager(source, { trackedOrigins: new Set([editorOrigin]) });
const languages = new Map([
  ['javascript', ['javascript', 'js']],
  ['python', ['python', 'py']],
  ['java', ['text/x-java', 'java']],
  ['c', ['text/x-csrc', 'c']],
  ['text', ['text/plain', 'txt']],
]);
let name = '';
let joined = false;
let ready = false;
let applying = false;
let noticeTimer;
let membershipVersion = 0;
let joiningMessages = [];
const messageIds = new Set();

const editor = CodeMirror.fromTextArea(byId('source'), {
  lineNumbers: true,
  matchBrackets: true,
  theme: 'dracula',
  readOnly: true,
  extraKeys: {
    'Ctrl-Z': () => ready && undo.undo(),
    'Cmd-Z': () => ready && undo.undo(),
    'Ctrl-Y': () => ready && undo.redo(),
    'Ctrl-Shift-Z': () => ready && undo.redo(),
    'Cmd-Shift-Z': () => ready && undo.redo(),
  },
});
editor.getInputField().setAttribute('aria-label', 'Shared code');

function setReady(value) {
  ready = value;
  const connection = byId('connection');
  connection.textContent = value ? 'Live' : socket.connected ? 'Connected' : 'Reconnecting';
  connection.dataset.online = String(value);
  editor.setOption('readOnly', !value);
  byId('language').disabled = !value;
  byId('message').disabled = !value;
  byId('chat').querySelector('button').disabled = !value;
  byId('call').disabled = !value;
}

function filename() {
  const language = settings.get('language');
  return 'scratch.' + (languages.get(language) || languages.get('javascript'))[1];
}

function renderLanguage() {
  const language = languages.has(settings.get('language')) ? settings.get('language') : 'javascript';
  byId('language').value = language;
  byId('filename').textContent = filename();
  editor.setOption('mode', languages.get(language)[0]);
}

function joinRoom() {
  byId('join-status').textContent = 'Joining room…';
  joiningMessages = [];
  socket.timeout(5000).emit('room:join', { id: roomId, name }, (error, response) => {
    if (!socket.connected) return;
    if (error || response?.error) {
      byId('join-status').textContent = response?.error || 'Could not join. Reconnecting…';
      if (error) socket.disconnect().connect();
      return;
    }
    Y.applyUpdate(doc, new Uint8Array(response.update), remoteOrigin);
    if (joined) socket.emit('document:update', Y.encodeStateAsUpdate(doc));
    byId('messages').replaceChildren();
    messageIds.clear();
    [...response.messages, ...joiningMessages].forEach(appendMessage);
    joiningMessages = [];
    joined = true;
    setReady(true);
    byId('welcome').hidden = true;
    byId('workspace').hidden = false;
    editor.refresh();
    byId('join-status').textContent = '';
  });
}

socket.on('connect', () => {
  membershipVersion = 0;
  setReady(false);
  if (name) joinRoom();
});
socket.on('disconnect', () => {
  setReady(false);
  if (!joined && name) byId('join-status').textContent = 'Waiting for the connection…';
});
socket.on('document:update', update => Y.applyUpdate(doc, new Uint8Array(update), remoteOrigin));
socket.on('members', (members, version) => {
  if (version <= membershipVersion) return;
  membershipVersion = version;
  byId('member-count').textContent = members.length;
  byId('members').replaceChildren(...members.map(member => {
    const item = document.createElement('li');
    item.textContent = member.name + (member.id === socket.id ? ' (you)' : '');
    return item;
  }));
});
socket.on('chat:message', message => {
  if (ready) appendMessage(message);
  else if (joiningMessages.length < 100) joiningMessages.push(message);
});

function appendMessage(message) {
  if (messageIds.has(message.id)) return;
  messageIds.add(message.id);
  const article = document.createElement('article');
  article.dataset.messageId = message.id;
  const author = document.createElement('strong');
  const body = document.createElement('p');
  author.textContent = message.name;
  body.textContent = message.text;
  article.append(author, body);
  const messages = byId('messages');
  messages.append(article);
  if (messages.children.length > 100) {
    messageIds.delete(messages.firstElementChild.dataset.messageId);
    messages.firstElementChild.remove();
  }
  messages.scrollTop = messages.scrollHeight;
}

byId('join').addEventListener('submit', event => {
  event.preventDefault();
  const handle = byId('handle').value.trim();
  if (!handle) {
    byId('join-status').textContent = 'Enter a display name.';
    return;
  }
  if (name && socket.connected && byId('join-status').textContent === 'Joining room…') return;
  name = handle;
  if (socket.connected) joinRoom();
  else byId('join-status').textContent = 'Waiting for the connection…';
});

source.observe((event, transaction) => {
  if (transaction.origin === editorOrigin) return;
  applying = true;
  try {
    editor.operation(() => {
      let offset = 0;
      for (const part of event.delta) {
        if (part.retain) offset += part.retain;
        if (part.delete) editor.replaceRange('', editor.posFromIndex(offset), editor.posFromIndex(offset + part.delete));
        if (typeof part.insert === 'string') {
          editor.replaceRange(part.insert, editor.posFromIndex(offset));
          offset += part.insert.length;
        }
      }
    });
  } finally {
    applying = false;
  }
});

editor.on('changes', (instance, changes) => {
  if (applying || !ready) return;
  doc.transact(() => {
    for (const change of changes) {
      const before = source.toString().split('\n');
      let offset = change.from.ch;
      for (let line = 0; line < change.from.line; line++) offset += before[line].length + 1;
      const removed = change.removed.join('\n').length;
      if (removed) source.delete(offset, removed);
      const inserted = change.text.join('\n');
      if (inserted) source.insert(offset, inserted);
    }
  }, editorOrigin);
});

doc.on('update', (update, origin) => {
  if (origin !== remoteOrigin && ready) socket.emit('document:update', update);
});
settings.observe(renderLanguage);
renderLanguage();

byId('language').addEventListener('change', event => settings.set('language', event.target.value));
byId('chat').addEventListener('submit', event => {
  event.preventDefault();
  const message = byId('message');
  if (!ready || !message.value.trim()) return;
  socket.emit('chat:send', message.value.trim());
  message.value = '';
});
byId('download').addEventListener('click', () => {
  const href = URL.createObjectURL(new Blob([editor.getValue()], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = href;
  link.download = filename();
  link.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
});

byId('invite').addEventListener('click', async () => {
  const notice = byId('notice');
  const url = new URL(location.pathname, location.origin).href;
  clearTimeout(noticeTimer);
  try {
    await navigator.clipboard.writeText(url);
    notice.textContent = 'Invite link copied.';
    noticeTimer = setTimeout(() => notice.replaceChildren(), 3500);
  } catch {
    const input = document.createElement('input');
    input.value = url;
    input.readOnly = true;
    input.setAttribute('aria-label', 'Room invite link');
    notice.replaceChildren('Copy this invite link', input);
    input.select();
    input.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        notice.replaceChildren();
        byId('invite').focus();
      }
    });
  }
});

setupCalls(socket, byId, () => ready);
