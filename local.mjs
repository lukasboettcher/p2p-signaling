import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';

const sites = { '/': '../p2p-homepage/public/', '/files/': '../p2p-fileshare/public/',
  '/screen/': '../p2p-screenshare/public/', '/draw/': '../p2p-whiteboard/public/' };
const types = { html: 'text/html; charset=utf-8', css: 'text/css', js: 'text/javascript', png: 'image/png', svg: 'image/svg+xml' };
const files = /^(index\.html|style\.css|main\.js|favicon\.(png|svg))$/;

createServer(async (request, response) => {
  const path = new URL(request.url, 'http://localhost:8080').pathname;
  if (request.method !== 'GET' || request.headers.host !== 'localhost:8080') {
    response.writeHead(403).end();
    return;
  }
  if (Object.hasOwn(sites, `${path}/`)) {
    response.writeHead(302, { Location: `${path}/` }).end();
    return;
  }
  const prefix = path.slice(0, path.lastIndexOf('/') + 1);
  const file = path.slice(prefix.length) || 'index.html';
  if (!Object.hasOwn(sites, prefix) || !files.test(file)) {
    response.writeHead(404).end();
    return;
  }
  try {
    const body = await readFile(new URL(`${sites[prefix]}${file}`, import.meta.url));
    response.writeHead(200, { 'Content-Type': types[file.split('.').at(-1)], 'Cache-Control': 'no-store' }).end(body);
  } catch { response.writeHead(404).end(); }
}).listen(8080, () => console.log('http://localhost:8080/'));