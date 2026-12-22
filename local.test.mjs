import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { request } from 'node:http';
import test from 'node:test';

const pages = 'http://localhost:8080';
const worker = 'http://localhost:8787';

for (const [path, title] of Object.entries({ '/': 'Peer to Peer Apps', '/files/': 'Fileshare', '/screen/': 'Screenshare', '/draw/': 'Draw' })) {
  test(`${title} serves HTML, JavaScript and its favicon`, async () => {
    const page = await fetch(`${pages}${path}`);
    assert.equal(page.status, 200);
    assert.ok((await page.text()).includes(`<title>${title}</title>`));
    for (const [file, type] of [['main.js', 'text/javascript'], ['favicon.svg', 'image/svg+xml']]) {
      const asset = await fetch(`${pages}${path}${file}`);
      assert.equal(asset.status, 200);
      assert.ok(asset.headers.get('content-type').startsWith(type));
      await asset.arrayBuffer();
    }
  });
}

test('Worker serves the shared browser module with CORS', async () => {
  const asset = await fetch(`${worker}/peer.js`, { headers: { Origin: pages } });
  assert.equal(asset.status, 200);
  assert.equal(asset.headers.get('access-control-allow-origin'), '*');
  assert.match(await asset.text(), /export function connect/);
});

function upgrade(origin) {
  return new Promise((resolve, reject) => {
    const client = request(`${worker}/connect/files/global`, { headers: {
      Origin: origin,
      Connection: 'Upgrade',
      Upgrade: 'websocket',
      'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': randomBytes(16).toString('base64')
    } });
    client.on('upgrade', (response, socket) => {
      socket.destroy();
      resolve(response.statusCode);
    });
    client.on('response', response => {
      response.resume();
      resolve(response.statusCode);
    });
    client.on('error', reject);
    client.setTimeout(3000, () => client.destroy(new Error('WebSocket upgrade timed out')));
    client.end();
  });
}

test('the local browser origin can join but an unrelated origin cannot', async () => {
  assert.equal(await upgrade(pages), 101);
  assert.equal(await upgrade('https://example.com'), 403);
});