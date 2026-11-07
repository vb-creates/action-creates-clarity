import { writeFileSync } from 'node:fs';
import { routes } from '../worker/gateway.mjs';
writeFileSync(new URL('../route-policy.json', import.meta.url), JSON.stringify(routes, null, 2) + '\n');
