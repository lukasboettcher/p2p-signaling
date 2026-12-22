const apps = {
  files: { origin: 'https://files.btchr.de', cap: 12 },
  screen: { origin: 'https://screen.btchr.de', cap: 6 },
  draw: { origin: 'https://draw.btchr.de', cap: 6 }
};
const idPattern = /^[a-f0-9]{32}$/;
const roomPath = /^\/connect\/(files\/global|(?:screen|draw)\/[a-f0-9]{32})$/;
const encoder = new TextEncoder();

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const match = roomPath.exec(url.pathname);
    if (!match || url.search) return new Response('Not found', { status: 404 });
    if (request.method !== 'GET' || request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('WebSocket required', { status: 426 });
    }
    const room = match[1];
    const app = room.split('/')[0];
    const origin = request.headers.get('Origin');
    if (origin !== apps[app].origin && !(env.LOCAL === '1' && origin === 'http://localhost:8080')) {
      return new Response('Forbidden', { status: 403 });
    }
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    if (!(await env.JOINS.limit({ key: ip })).success) {
      return new Response('Try again later', { status: 429 });
    }
    return env.ROOMS.getByName(room).fetch(request);
  }
};

function send(socket, message) {
  if (socket.readyState === 1) {
    try { socket.send(JSON.stringify(message)); } catch { /* The runtime will close the socket. */ }
  }
}

export class Room {
  constructor(state) {
    this.state = state;
  }

  fetch(request) {
    const app = new URL(request.url).pathname.split('/')[2];
    const peers = this.state.getWebSockets().filter(socket => socket.readyState === 1);
    if (peers.length >= apps[app].cap) return new Response('Room full', { status: 409 });
    const ip = request.headers.get('CF-Connecting-IP');
    if (ip && app !== 'screen' && peers.filter(socket => socket.deserializeAttachment().ip === ip).length >= 4) {
      return new Response('Too many connections', { status: 429 });
    }
    const [client, server] = Object.values(new WebSocketPair());
    const id = crypto.randomUUID().replaceAll('-', '');
    this.state.acceptWebSocket(server, [id]);
    server.serializeAttachment({ id, ip, tokens: 24, time: Date.now() });
    send(server, { type: 'welcome', id, peers: peers.map(socket => socket.deserializeAttachment().id) });
    for (const peer of peers) send(peer, { type: 'join', id });
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(socket, raw) {
    const session = socket.deserializeAttachment();
    if (!session || socket.readyState !== 1) return;
    const now = Date.now();
    session.tokens = Math.min(24, session.tokens + (now - session.time) / 500);
    session.time = now;
    if (session.tokens < 1) return socket.close(1008, 'Rate limit');
    session.tokens--;
    socket.serializeAttachment(session);
    if (typeof raw !== 'string' || raw.length > 32768 || encoder.encode(raw).length > 32768) {
      return socket.close(1009, 'Invalid frame size');
    }
    let message;
    try { message = JSON.parse(raw); } catch { return socket.close(1008, 'Invalid JSON'); }
    if (!message || typeof message.to !== 'string' || !idPattern.test(message.to) || message.to === session.id ||
        !['offer', 'answer'].includes(message.type) || typeof message.sdp !== 'string' || !message.sdp.startsWith('v=0')) {
      return socket.close(1008, 'Invalid signal');
    }
    if ((message.type === 'offer') !== (session.id < message.to)) return socket.close(1008, 'Invalid role');
    const [peer] = this.state.getWebSockets(message.to);
    if (!peer || peer.readyState !== 1 || session.signaled?.includes(message.to)) return;
    session.signaled = (session.signaled || []).filter(id => this.state.getWebSockets(id).some(socket => socket.readyState === 1));
    session.signaled.push(message.to);
    socket.serializeAttachment(session);
    send(peer, { type: message.type, from: session.id, sdp: message.sdp });
  }

  webSocketClose(socket, code) {
    const session = socket.deserializeAttachment();
    if (!session) return;
    socket.serializeAttachment(null);
    for (const peer of this.state.getWebSockets()) {
      if (peer !== socket) send(peer, { type: 'leave', id: session.id });
    }
    socket.close(code === 1005 || code === 1006 ? 1000 : code);
  }

  webSocketError(socket) {
    this.webSocketClose(socket, 1011);
  }
}