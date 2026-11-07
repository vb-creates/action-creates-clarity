import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { routes } from '../worker/gateway.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(root, '.openai/hosting.json'), 'utf8'));
if (!manifest.project_id) throw new Error('Register the private Site before packaging.');
const assets = JSON.parse(readFileSync(path.join(root, 'assets.json'), 'utf8'));
const gateway = readFileSync(path.join(root, 'worker/gateway.mjs'), 'utf8');
if (JSON.stringify(JSON.parse(readFileSync(path.join(root, 'route-policy.json'), 'utf8'))) !== JSON.stringify(routes)) {
  throw new Error('Backend route policy differs from Worker; run scripts/export-policy.mjs.');
}
mkdirSync(path.join(root, 'dist/server'), { recursive: true });
mkdirSync(path.join(root, 'dist/.openai'), { recursive: true });
writeFileSync(path.join(root, 'dist/server/index.js'), gateway + '\nexport default createGateway(' + JSON.stringify(assets) + ');\n');
writeFileSync(path.join(root, 'dist/.openai/hosting.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('Built ACC Worker with existing static UI; no backend records or credentials included.');
