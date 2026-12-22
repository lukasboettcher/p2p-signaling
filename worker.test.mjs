import assert from 'node:assert/strict';
import test from 'node:test';
import worker, { Room } from './worker.mjs';

const first = '1'.repeat(32);
const second = '2'.repeat(32);
const third = '3'.repeat(32);

function socket(id) {
  let session = { id, tokens: 24, time: Date.now() };
  return {
    readyState: 1,
    received: [],
    deserializeAttachment: () => session,
    serializeAttachment: value => { session = value; },
    send(raw) { this.received.push(JSON.parse(raw)); },
    close(code) { this.code = code; this.readyState = 3; }
  };
}

test('routes only valid room and origin pairs before allocating a room', async () => {
  const rooms = [];
  const env = {
    JOINS: { limit: () => ({ success: true }) },
    ROOMS: { getByName(name) { rooms.push(name); return { fetch: () => new Response() }; } }
  };
  const connect = (path, origin) => worker.fetch(new Request(`https://signal.btchr.de${path}`, {
    headers: { Origin: origin, Upgrade: 'websocket' }
  }), env);
  assert.equal((await connect('/connect/files/global', 'https://draw.btchr.de')).status, 403);
  assert.equal((await connect('/connect/screen/short', 'https://screen.btchr.de')).status, 404);
  assert.equal((await connect('/connect/files/global', 'https://files.btchr.de')).status, 200);
  assert.deepEqual(rooms, ['files/global']);
});

test('only forwards to peers in the same room and never trusts a supplied sender', () => {
  const sender = socket(first);
  const receiver = socket(second);
  const room = new Room({ getWebSockets: id => id === second ? [receiver] : [] });
  room.webSocketMessage(sender, JSON.stringify({ to: third, type: 'offer', sdp: 'v=0' }));
  assert.deepEqual(receiver.received, []);
  room.webSocketMessage(sender, JSON.stringify({ to: second, from: third, type: 'offer', sdp: 'v=0' }));
  room.webSocketMessage(sender, JSON.stringify({ to: second, type: 'offer', sdp: 'v=0' }));
  assert.deepEqual(receiver.received, [{ from: first, type: 'offer', sdp: 'v=0' }]);
});

test('closes oversized, malformed, and over-rate sockets', () => {
  const room = new Room({ getWebSockets: () => [] });
  const oversized = socket(first);
  room.webSocketMessage(oversized, 'x'.repeat(32769));
  assert.equal(oversized.code, 1009);
  const malformed = socket(first);
  room.webSocketMessage(malformed, 'null');
  assert.equal(malformed.code, 1008);
  const spam = socket(first);
  const frame = JSON.stringify({ to: second, type: 'offer', sdp: 'v=0' });
  for (let count = 0; count < 25; count++) room.webSocketMessage(spam, frame);
  assert.equal(spam.code, 1008);
});