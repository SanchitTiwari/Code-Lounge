export function setupCalls(socket, byId, isReady) {
  const button = byId('call');
  const mic = byId('mic');
  const camera = byId('camera');
  const status = byId('call-status');
  const videos = byId('videos');
  const peers = new Map();
  let stream;
  let attempt = 0;
  let membershipVersion = 0;

  function addVideo(media, muted = false) {
    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = muted;
    video.srcObject = media;
    videos.append(video);
    return video;
  }

  function removePeer(id) {
    const peer = peers.get(id);
    if (!peer) return;
    peers.delete(id);
    peer.connection.close();
    peer.video?.remove();
  }

  function leaveCall(notify = true) {
    attempt++;
    if (notify && stream && socket.connected) socket.emit('call:leave');
    for (const id of peers.keys()) removePeer(id);
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
    videos.replaceChildren();
    mic.hidden = camera.hidden = true;
    button.textContent = 'Join call';
    status.textContent = '';
  }

  function getPeer(id) {
    if (peers.has(id)) return peers.get(id);
    const connection = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    const peer = { connection, candidates: [], pending: Promise.resolve(), video: null };
    peers.set(id, peer);

    stream.getTracks().forEach(track => connection.addTrack(track, stream));
    connection.onicecandidate = ({ candidate }) => {
      if (candidate && peers.get(id) === peer) socket.emit('call:signal', { to: id, candidate });
    };
    connection.ontrack = ({ streams }) => {
      if (!peer.video && streams[0] && peers.get(id) === peer) peer.video = addVideo(streams[0]);
    };
    connection.onconnectionstatechange = () => {
      if (connection.connectionState === 'failed' && peers.get(id) === peer) {
        removePeer(id);
        status.textContent = 'A peer connection failed. Rejoin the call to retry.';
      }
    };
    return peer;
  }

  function queue(id, operation) {
    if (!stream) return;
    const peer = getPeer(id);
    peer.pending = peer.pending.then(async () => {
      if (peers.get(id) === peer) await operation(peer.connection, peer.candidates);
    }).catch(() => {
      if (peers.get(id) !== peer) return;
      removePeer(id);
      status.textContent = 'A peer connection failed. Rejoin the call to retry.';
    });
  }

  async function sendDescription(id, connection) {
    await connection.setLocalDescription();
    if (peers.get(id)?.connection === connection) {
      socket.emit('call:signal', { to: id, description: connection.localDescription });
    }
  }

  socket.on('call:signal', ({ from, candidate, description }) => {
    queue(from, async (connection, candidates) => {
      if (description) {
        await connection.setRemoteDescription(description);
        for (const pending of candidates.splice(0)) await connection.addIceCandidate(pending);
        if (description.type === 'offer') await sendDescription(from, connection);
      } else if (candidate) {
        if (connection.remoteDescription) await connection.addIceCandidate(candidate);
        else candidates.push(candidate);
      }
    });
  });
  socket.on('call:leave', removePeer);
  socket.on('members', (members, version) => {
    if (version <= membershipVersion) return;
    membershipVersion = version;
    const present = new Set(members.map(member => member.id));
    for (const id of peers.keys()) {
      if (!present.has(id)) removePeer(id);
    }
  });
  socket.on('disconnect', () => {
    membershipVersion = 0;
    leaveCall(false);
  });
  window.addEventListener('pagehide', () => leaveCall());

  button.addEventListener('click', async () => {
    if (!isReady()) return;
    if (stream || button.textContent === 'Cancel call setup') {
      leaveCall();
      return;
    }
    if (!window.isSecureContext) {
      status.textContent = 'Open this room over trusted HTTPS to call from another device.';
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) {
      status.textContent = 'Camera and microphone calls are unavailable in this browser.';
      return;
    }

    const currentAttempt = ++attempt;
    button.textContent = 'Cancel call setup';
    status.textContent = 'Waiting for camera and microphone access…';
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      if (attempt !== currentAttempt) {
        media.getTracks().forEach(track => track.stop());
        return;
      }
      stream = media;
      const ids = await socket.timeout(5000).emitWithAck('call:join');
      if (attempt !== currentAttempt) return;
      addVideo(stream, true);
      mic.hidden = camera.hidden = false;
      mic.textContent = 'Mute mic';
      camera.textContent = 'Turn camera off';
      button.textContent = 'Leave call';
      status.textContent = '';
      ids.forEach(id => queue(id, connection => sendDescription(id, connection)));
    } catch {
      if (attempt !== currentAttempt) return;
      leaveCall();
      status.textContent = 'Could not join the call. Check camera and microphone access and try again.';
    }
  });

  mic.addEventListener('click', () => {
    const track = stream?.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    mic.textContent = track.enabled ? 'Mute mic' : 'Unmute mic';
  });
  camera.addEventListener('click', () => {
    const track = stream?.getVideoTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    camera.textContent = track.enabled ? 'Turn camera off' : 'Turn camera on';
  });
}
