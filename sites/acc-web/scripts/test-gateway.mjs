import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGateway } from '../worker/gateway.mjs';

const env = { ACC_BACKEND_ORIGIN: 'https://acc-backend.example', ACC_BACKEND_TOKEN: 'x'.repeat(48), ACC_OWNER_ID: 'owner-1' };
function request(path = '/api/memory', options = {}) {
  return new Request('https://acc.example' + path, { ...options, headers: {
    'oai-authenticated-user-id': 'owner-1', ...options.headers
  } });
}

test('requires identity and the pinned owner, including after audience changes', async () => {
  const app = createGateway();
  assert.equal((await app.fetch(new Request('https://acc.example/api/memory'), env)).status, 401);
  assert.equal((await app.fetch(request('/api/memory', { headers: { 'oai-authenticated-user-id': 'other' } }), env)).status, 403);
  assert.equal((await app.fetch(request(), {})).status, 503);
  const status = await app.fetch(request('/api/hosting-status'), {});
  assert.equal((await status.json()).backend_configured, false);
});

test('serves original static UI without interpreting arbitrary paths as files', async () => {
  const app = createGateway({ '/index.html': { text: '<title>Action Creates Clarity</title>', type: 'text/html' } });
  assert.equal((await app.fetch(new Request('https://acc.example/'))).status, 200);
  for (const path of ['/.env', '/data/x.sqlite3', '/api/export', '/api/project-context/codex/event']) {
    assert.ok((await app.fetch(request(path), env)).status >= 400);
  }
});

test('only allows existing record/review operations; connection and execution routes stay closed', async () => {
  let calls = 0;
  const app = createGateway({}, async () => { calls++; return Response.json({ ok: true }); });
  for (const path of ['/api/build/projects', '/api/brain-dump/threads/a/ai/send', '/api/brain-dump/ai/subscription',
    '/api/brain-dump/threads/a/development-handoffs', '/api/project-context/notion', '/api/project-context/history/refresh', '/api/writing-generation']) {
    const response = await app.fetch(request(path, { method: 'POST', headers: { Origin: 'https://acc.example' }, body: '{}' }), env);
    assert.equal(response.status, 403, path);
  }
  assert.equal(calls, 0);
});

test('requires same-origin JSON writes and bounds streamed bodies', async () => {
  const app = createGateway({}, async () => Response.json({}));
  const path = '/api/brain-dump/threads';
  assert.equal((await app.fetch(request(path, { method: 'POST', body: '{}' }), env)).status, 403);
  assert.equal((await app.fetch(request(path, { method: 'POST', headers: { Origin: 'https://evil.example' }, body: '{}' }), env)).status, 403);
  assert.equal((await app.fetch(request(path, { method: 'POST', headers: { Origin: 'https://acc.example' }, body: '{}' }), env)).status, 415);
  assert.equal((await app.fetch(request(path, { method: 'POST', headers: { Origin: 'https://acc.example', 'Content-Type': 'application/json' }, body: 'x'.repeat(600001) }), env)).status, 413);
});

test('forwards owner/digest but strips browser credentials, cookies and spoofed service identity', async () => {
  let sent;
  const app = createGateway({}, async (url, options) => {
    sent = { url, options };
    return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json', 'Set-Cookie': 'secret=yes',
      'X-ACC-Storage-Owner': 'sample-native', 'Access-Control-Allow-Origin': '*' } });
  });
  const response = await app.fetch(request('/api/memory?limit=2', { headers: {
    Authorization: 'Bearer browser', Cookie: 'private=1', 'X-ACC-Sites-User': 'spoof',
    'X-ACC-Storage-Owner': 'sample-native', 'X-ACC-Ownership-Manifest': 'digest'
  } }), env);
  assert.equal(response.status, 200);
  assert.equal(sent.url, 'https://acc-backend.example/api/memory?limit=2');
  assert.equal(sent.options.headers.get('Authorization'), 'Bearer ' + env.ACC_BACKEND_TOKEN);
  assert.equal(sent.options.headers.get('X-ACC-Sites-User'), 'owner-1');
  assert.equal(sent.options.headers.get('X-ACC-Storage-Owner'), 'sample-native');
  assert.equal(sent.options.headers.get('X-ACC-Ownership-Manifest'), 'digest');
  assert.equal(sent.options.headers.get('Cookie'), null);
  assert.equal(response.headers.get('Set-Cookie'), null);
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(response.headers.get('X-ACC-Storage-Owner'), 'sample-native');
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
});

test('does not follow redirects, retry mutations, or leak backend errors', async () => {
  let count = 0;
  const app = createGateway({}, async () => { count++; throw new Error('secret-token-backend-url'); });
  const response = await app.fetch(request('/api/brain-dump/threads', { method: 'POST',
    headers: { Origin: 'https://acc.example', 'Content-Type': 'application/json' }, body: '{}' }), env);
  assert.equal(response.status, 502);
  assert.equal(count, 1);
  assert.match(await response.text(), /may have been saved/);
  const redirect = createGateway({}, async () => new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example' } }));
  assert.equal((await redirect.fetch(request(), env)).status, 502);
});

test('rejects loopback, tunnels, credentials and path-based backend configuration', async () => {
  for (const value of ['http://acc.example', 'https://127.0.0.1', 'https://localhost', 'https://acc.local',
    'https://foo.trycloudflare.com', 'https://foo.ngrok-free.app', 'https://u:p@acc.example', 'https://acc.example/path']) {
    assert.equal((await createGateway().fetch(request(), { ...env, ACC_BACKEND_ORIGIN: value })).status, 503, value);
  }
});
