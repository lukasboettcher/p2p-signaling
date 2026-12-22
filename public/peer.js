const local = location.origin === 'http://localhost:8080';
const signal = local ? 'ws://localhost:8787' : 'wss://signal.btchr.de';
export const randomId = () => crypto.randomUUID().replaceAll('-', '');
export const roomId = () => /^[a-f0-9]{32}$/.test(location.hash.slice(1)) ? location.hash.slice(1) : '';

export function invite(room, button) {
  const url = new URL(location.href);
  url.hash = room;
  navigator.clipboard.writeText(url.href).then(() => {
    button.textContent = 'Copied';
    setTimeout(() => { button.textContent = 'Copy invite'; }, 1500);
  }, () => prompt('Room link', url.href));
}

function gather(peer) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => finish(resolve), 7000);
    function finish(callback) {
      clearTimeout(timeout);
      peer.removeEventListener('icegatheringstatechange', check);
      peer.removeEventListener('signalingstatechange', check);
      callback();
    }
    function check() {
      if (peer.signalingState === 'closed') finish(() => reject(new Error('Peer left')));
      else if (peer.iceGatheringState === 'complete') finish(resolve);
    }
    peer.addEventListener('icegatheringstatechange', check);
    peer.addEventListener('signalingstatechange', check);
    check();
  });
}

export function connect(path, hooks) {
  const peers = new Map();
  const socket = new WebSocket(`${signal}/connect/${path}`);
  let self;
  let closed = false;
  const send = (type, to, sdp) => {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, to, sdp }));
  };
  const remove = id => {
    const entry = peers.get(id);
    if (!entry) return;
    peers.delete(id);
    clearTimeout(entry.timeout);
    entry.peer.close();
    hooks.leave?.(id);
  };
  const fail = id => {
    if (!peers.has(id)) return;
    remove(id);
    hooks.failure?.();
  };
  const stop = () => {
    closed = true;
    socket.close();
    for (const id of peers.keys()) remove(id);
  };

  function add(id) {
    if (peers.has(id)) return;
    const peer = new RTCPeerConnection({ iceServers: local ? [] : [{ urls: 'stun:stun.cloudflare.com:3478' }] });
    const entry = { peer, timeout: setTimeout(() => fail(id), 25000), answered: false };
    peers.set(id, entry);
    peer.onconnectionstatechange = () => {
      hooks.state?.(id, peer.connectionState);
      if (peer.connectionState === 'connected') {
        clearTimeout(entry.timeout);
        hooks.connected?.(id);
      }
      if (peer.connectionState === 'failed') fail(id);
    };
    const channel = data => {
      if (entry.channel || data.label !== 'app' || !data.ordered || data.maxRetransmits !== null || data.maxPacketLifeTime !== null) {
        data.close();
        return;
      }
      entry.channel = data;
      data.binaryType = 'arraybuffer';
      hooks.channel?.(id, data);
    };
    peer.ondatachannel = event => {
      if (!hooks.channel || self < id) event.channel.close();
      else channel(event.channel);
    };
    if (hooks.track) peer.ontrack = event => hooks.track(id, event.track);
    if (self < id) {
      if (hooks.channel) channel(peer.createDataChannel('app'));
      hooks.prepare?.(id, peer);
      (async () => {
        await peer.setLocalDescription(await peer.createOffer());
        await gather(peer);
        send('offer', id, peer.localDescription.sdp);
      })().catch(() => fail(id));
    }
  }

  socket.onmessage = async event => {
    const message = JSON.parse(event.data);
    if (message.type === 'welcome') {
      self = message.id;
      hooks.ready?.(self, message.peers);
      for (const id of message.peers) add(id);
    } else if (message.type === 'join') {
      hooks.member?.(message.id, true);
      add(message.id);
    } else if (message.type === 'leave') {
      hooks.member?.(message.id, false);
      remove(message.id);
    }
    else {
      const entry = peers.get(message.from);
      if (!entry || entry.answered) return;
      entry.answered = true;
      try {
        await entry.peer.setRemoteDescription({ type: message.type, sdp: message.sdp });
        if (message.type === 'offer') {
          hooks.prepare?.(message.from, entry.peer);
          await entry.peer.setLocalDescription(await entry.peer.createAnswer());
          await gather(entry.peer);
          send('answer', message.from, entry.peer.localDescription.sdp);
        }
      } catch { fail(message.from); }
    }
  };
  socket.onclose = event => {
    if (closed) return;
    stop();
    hooks.offline?.(!self ? 'Could not join. The room may be full or unavailable.' :
      event.code === 1008 ? 'Signaling limit reached.' : 'Signaling disconnected.');
  };
  return stop;
}