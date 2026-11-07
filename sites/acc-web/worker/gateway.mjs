// Sites owns browser authentication. ACC owns records, owners and review logic.
const MAX_BODY = 600000;
export const routes = {
  GET: [
    '/api/(?:config|storage-owners|capabilities|private-status|sessions|memory|learn|writing|newsletter|project-context|hosting-health)',
    '/api/sessions/[A-Za-z0-9_-]{1,80}(?:/writing|/writing-generations)?',
    '/api/(?:writing|writing-generation|long-posts|newsletter)/[A-Za-z0-9_-]{1,80}',
    '/api/brain-dump/(?:threads|discoveries)(?:/[A-Za-z0-9_-]{1,80})?',
    '/api/posts/(?:brain-dumps(?:/[A-Za-z0-9_-]{1,80}(?:/writing-generations|/long-posts)?)?|voice-preferences)',
    '/api/learn/reading(?:/[A-Za-z0-9_-]{1,80}|/recommendations/[A-Za-z0-9_-]{1,80})?'
  ],
  POST: [
    '/api/brain-dump/threads(?:/[A-Za-z0-9_-]{1,80}/(?:turns|retry|pause|reopen|recover))?',
    '/api/brain-dump/discoveries/[A-Za-z0-9_-]{1,80}/review',
    '/api/brain-dump/threads/[A-Za-z0-9_-]{1,80}/business-actions/[A-Za-z0-9_-]{1,80}/review',
    '/api/project-context/proposals/[A-Za-z0-9_-]{1,80}/review',
    '/api/learn/reading(?:/[A-Za-z0-9_-]{1,80}/events|/sources/[A-Za-z0-9_-]{1,80}/permission)?',
    '/api/posts/(?:voice-preferences|brain-dumps/[A-Za-z0-9_-]{1,80}/permission)',
    '/api/writing/[A-Za-z0-9_-]{1,80}/duplicate'
  ],
  PATCH: ['/api/writing/[A-Za-z0-9_-]{1,80}']
};

export function allowed(method, path) {
  return (routes[method] || []).some(pattern => new RegExp('^' + pattern + '$').test(path));
}

function headers(type = 'application/json; charset=utf-8') {
  return {
    'Content-Type': type, 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'",
    'Permissions-Policy': 'camera=(), geolocation=()'
  };
}

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: headers() });
}

function upstreamOrigin(raw) {
  const url = new URL(raw);
  // A fixed HTTPS service, never a browser-selected URL or a laptop tunnel.
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      url.port || !/^[a-z0-9.-]+$/i.test(url.hostname) || !url.hostname.includes('.') ||
      /(?:^|\.)(?:localhost|local|internal|invalid|test)$/.test(url.hostname) ||
      /^\d+(?:\.\d+){3}$/.test(url.hostname) ||
      /(?:ngrok|trycloudflare|localtunnel|loca\.lt|ts\.net)/i.test(url.hostname)) {
    throw new Error('Invalid hosted backend origin');
  }
  return url.origin;
}

export function createGateway(assets = {}, transport = fetch) {
  return {
    async fetch(request, env = {}) {
      const url = new URL(request.url);
      if (!url.pathname.startsWith('/api/')) {
        const asset = assets[url.pathname === '/' ? '/index.html' : url.pathname];
        if (!asset || !['GET', 'HEAD'].includes(request.method)) return json(404, { error: 'Not found' });
        return new Response(request.method === 'HEAD' ? null : asset.text, { headers: headers(asset.type) });
      }
      const user = request.headers.get('oai-authenticated-user-id');
      if (!user) return json(401, { error: 'Sign in to this private ACC Site.' });
      if (env.ACC_OWNER_ID && user !== env.ACC_OWNER_ID) return json(403, { error: 'This ACC workspace belongs to another owner.' });
      // The signed-in owner can obtain the Sites-scoped ID needed for explicit
      // deployment binding. Never substitute account IDs or email addresses.
      if (url.pathname === '/api/hosting-identity' && request.method === 'GET') {
        return json(200, { site_user_id: user, owner_pinned: !!env.ACC_OWNER_ID });
      }
      let origin;
      try { if (env.ACC_BACKEND_ORIGIN) origin = upstreamOrigin(env.ACC_BACKEND_ORIGIN); }
      catch { return json(503, { code: 'ACC_HOSTING_CONFIGURATION', error: 'Hosted backend configuration is invalid.' }); }
      const ready = !!(origin && env.ACC_BACKEND_TOKEN?.length >= 32 && env.ACC_OWNER_ID);
      if (url.pathname === '/api/hosting-status' && request.method === 'GET') {
        return json(200, { layer: 'existing-acc-ui', backend_configured: ready,
          notice: ready ? 'Hosted backend configured; record availability is determined by ACC.' :
            'Private web preview. The ACC backend is not connected. Your local records have not been copied.',
          providers: false, connected_ingestion: false });
      }
      if (!allowed(request.method, url.pathname)) return json(403, { error: 'This operation remains local or is not enabled for hosted ACC.' });
      if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin) return json(403, { error: 'Same-origin review or edit required.' });
      if (request.headers.get('Sec-Fetch-Site') === 'cross-site') return json(403, { error: 'Cross-site request refused.' });
      if (!ready) return json(503, { code: 'ACC_HOSTING_BACKEND_UNAVAILABLE', error:
        'The hosted ACC backend is not connected. This preview cannot load or save records. Your existing local ACC remains available.' });
      const forwarded = new Headers({ 'Authorization': 'Bearer ' + env.ACC_BACKEND_TOKEN,
        'X-ACC-Sites-User': user, 'Origin': url.origin, 'Accept': 'application/json' });
      for (const name of ['X-ACC-Storage-Owner', 'X-ACC-Ownership-Manifest']) {
        const value = request.headers.get(name);
        if (value) forwarded.set(name, value);
      }
      let body;
      if (request.method !== 'GET') {
        if (request.headers.get('Content-Type')?.split(';')[0] !== 'application/json') return json(415, { error: 'Use application/json.' });
        if (Number(request.headers.get('Content-Length')) > MAX_BODY) return json(413, { error: 'Request exceeds 600 KB.' });
        const reader = request.body?.getReader(), chunks = [];
        let size = 0;
        if (reader) {
          while (true) {
            const next = await reader.read();
            if (next.done) break;
            size += next.value.byteLength;
            if (size > MAX_BODY) { await reader.cancel(); return json(413, { error: 'Request exceeds 600 KB.' }); }
            chunks.push(next.value);
          }
        }
        if (!size) return json(400, { error: 'A JSON body is required.' });
        body = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
        forwarded.set('Content-Type', 'application/json');
      }
      try {
        const response = await transport(origin + url.pathname + url.search, {
          method: request.method, headers: forwarded, body, redirect: 'manual', signal: AbortSignal.timeout(20000)
        });
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel();
          return json(502, { error: 'Backend redirect refused; no retry was made.' });
        }
        const resultHeaders = headers(response.headers.get('Content-Type') || 'application/json');
        const owner = response.headers.get('X-ACC-Storage-Owner');
        if (owner) resultHeaders['X-ACC-Storage-Owner'] = owner;
        return new Response(response.body, { status: response.status, headers: resultHeaders });
      } catch {
        return json(502, { error: 'ACC backend response unavailable. A write may have been saved; inspect the record before retrying.' });
      }
    }
  };
}
