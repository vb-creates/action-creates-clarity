// One request through the real Worker transport into a loopback synthetic Python service.
import { createInterface } from 'node:readline';
import { createGateway } from '../sites/acc-web/worker/gateway.mjs';
const lines = createInterface({ input: process.stdin });
const input = JSON.parse(await new Promise(resolve => lines.once('line', resolve)));
lines.close();
const backend = new URL(input.backend);
if (backend.hostname !== '127.0.0.1') throw new Error('Test transport must stay loopback.');
const app = createGateway({}, (url, options) => {
  const path = new URL(url);
  return fetch(backend.origin + path.pathname + path.search, options);
});
const response = await app.fetch(new Request('https://acc-preview.example' + input.path, {
  method: input.method || 'GET', headers: { 'oai-authenticated-user-id': 'synthetic-sites-owner', ...input.headers },
  body: input.data ? JSON.stringify(input.data) : undefined
}), { ACC_BACKEND_ORIGIN: 'https://acc-backend.example', ACC_BACKEND_TOKEN: input.token, ACC_OWNER_ID: 'synthetic-sites-owner' });
console.log(JSON.stringify({ status: response.status, headers: Object.fromEntries(response.headers), body: await response.json() }));
