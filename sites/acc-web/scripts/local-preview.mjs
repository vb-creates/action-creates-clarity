// Loopback QA only. Injected identity/transport cannot be enabled by hosted env values.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { createGateway } from '../worker/gateway.mjs';
const lines = createInterface({ input: process.stdin });
const config = JSON.parse(await new Promise(resolve => lines.once('line', resolve)));
const backend = new URL(config.backend);
if (backend.hostname !== '127.0.0.1' || backend.protocol !== 'http:') throw new Error('Loopback fixture required.');
const assets = JSON.parse(readFileSync(new URL('../assets.json', import.meta.url), 'utf8'));
const gateway = createGateway(assets, (url, options) => {
  const target = new URL(url);
  return fetch(backend.origin + target.pathname + target.search, options);
});
const server = http.createServer(async (incoming, outgoing) => {
  try {
    const host = '127.0.0.1:' + server.address().port;
    if (incoming.headers.host !== host) { outgoing.writeHead(403); outgoing.end(); return; }
    if (incoming.headers.origin && incoming.headers.origin !== 'http://' + host) {
      outgoing.writeHead(403); outgoing.end(); return;
    }
    const buffers = [];
    let size = 0;
    for await (const chunk of incoming) {
      size += chunk.length;
      if (size > 600000) { outgoing.writeHead(413); outgoing.end(); return; }
      buffers.push(chunk);
    }
    const requestHeaders = new Headers();
    for (const name of ['content-type', 'x-acc-storage-owner', 'x-acc-ownership-manifest']) {
      if (incoming.headers[name]) requestHeaders.set(name, incoming.headers[name]);
    }
    requestHeaders.set('oai-authenticated-user-id', 'synthetic-sites-owner');
    if (!['GET', 'HEAD'].includes(incoming.method)) requestHeaders.set('Origin', 'https://acc-preview.example');
    const request = new Request('https://acc-preview.example' + incoming.url, {
      method: incoming.method, headers: requestHeaders,
      body: buffers.length ? Buffer.concat(buffers) : undefined
    });
    const result = await gateway.fetch(request, {
      ACC_BACKEND_ORIGIN: 'https://acc-backend.example', ACC_BACKEND_TOKEN: config.token,
      ACC_OWNER_ID: 'synthetic-sites-owner'
    });
    outgoing.writeHead(result.status, Object.fromEntries(result.headers));
    outgoing.end(Buffer.from(await result.arrayBuffer()));
  } catch { outgoing.writeHead(500); outgoing.end('Synthetic preview failed.'); }
});
server.listen(0, '127.0.0.1', () => console.log('Local: http://127.0.0.1:' + server.address().port));
process.stdin.on('end', () => server.close());
