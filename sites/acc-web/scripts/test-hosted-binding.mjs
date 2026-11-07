import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGateway } from '../worker/gateway.mjs';

const request = (path, user = 'synthetic-owner') => new Request('https://acc.example' + path,
  { headers: { 'oai-authenticated-user-id': user } });

test('deployment identity is Sites-scoped and requires authentication and the existing owner pin', async () => {
  const app = createGateway();
  assert.equal((await app.fetch(new Request('https://acc.example/api/hosting-identity'))).status, 401);
  const response = await app.fetch(request('/api/hosting-identity'));
  assert.deepEqual(await response.json(), { site_user_id: 'synthetic-owner', owner_pinned: false });
  assert.equal((await app.fetch(request('/api/hosting-identity', 'other'), { ACC_OWNER_ID: 'synthetic-owner' })).status, 403);
});

test('backend readiness is distinct from configured status and cannot become a public health bypass', async () => {
  let calls = 0;
  const app = createGateway({}, async (url, options) => {
    calls++;
    assert.equal(url, 'https://backend.example/api/hosting-health');
    assert.equal(options.headers.get('X-ACC-Sites-User'), 'synthetic-owner');
    return Response.json({ status: 'ready', storage: 'ready' });
  });
  const env = { ACC_BACKEND_ORIGIN: 'https://backend.example', ACC_BACKEND_TOKEN: 'x'.repeat(48), ACC_OWNER_ID: 'synthetic-owner' };
  assert.equal((await app.fetch(request('/api/hosting-health'), {})).status, 503);
  assert.equal(calls, 0);
  const configured = await app.fetch(request('/api/hosting-status'), env);
  assert.equal((await configured.json()).backend_configured, true);
  assert.equal(calls, 0);
  const live = await app.fetch(request('/api/hosting-health'), env);
  assert.equal((await live.json()).status, 'ready');
  assert.equal(calls, 1);
  assert.equal((await app.fetch(request('/api/hosting-health', 'other'), env)).status, 403);
});
