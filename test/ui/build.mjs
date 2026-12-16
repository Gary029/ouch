// Builds the UI harness into test/ui/out: the real panel page and the agent activity page, each with a fake @forge/bridge.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const esbuild = createRequire(join(root, 'forge', 'package.json'))('esbuild');
const out = join(here, 'out');
mkdirSync(out, { recursive: true });
await esbuild.build({
  entryPoints: [join(here, 'entry.js')],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outfile: join(out, 'harness.js'),
  alias: { '@forge/bridge': join(here, 'bridge.js') },
  nodePaths: [join(root, 'forge', 'node_modules')],
  logLevel: 'warning',
});
await esbuild.build({
  entryPoints: [join(here, 'activity-entry.js')],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outfile: join(out, 'activity.js'),
  alias: { '@forge/bridge': join(here, 'activity-bridge.js') },
  nodePaths: [join(root, 'forge', 'node_modules')],
  logLevel: 'warning',
});
const activity = readFileSync(join(root, 'forge', 'static', 'activity', 'build', 'index.html'), 'utf8');
if (!activity.includes('<script src="main.js"></script>')) throw new Error('activity index.html no longer loads main.js; update test/ui/build.mjs');
writeFileSync(join(out, 'activity.html'), activity.replace('<script src="main.js"></script>', '<script type="module" src="activity.js"></script>'));
await esbuild.build({
  entryPoints: [join(here, 'admin-entry.js')],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outfile: join(out, 'admin.js'),
  alias: { '@forge/bridge': join(here, 'admin-bridge.js') },
  nodePaths: [join(root, 'forge', 'node_modules')],
  logLevel: 'warning',
});
const admin = readFileSync(join(root, 'forge', 'static', 'admin', 'build', 'index.html'), 'utf8');
if (!admin.includes('<script src="main.js"></script>')) throw new Error('admin index.html no longer loads main.js; update test/ui/build.mjs');
writeFileSync(join(out, 'admin.html'), admin.replace('<script src="main.js"></script>', '<script type="module" src="admin.js"></script>'));
const page = readFileSync(join(root, 'forge', 'static', 'panel', 'build', 'index.html'), 'utf8');
if (!page.includes('<script src="main.js"></script>')) throw new Error('panel index.html no longer loads main.js; update test/ui/build.mjs');
writeFileSync(join(out, 'index.html'), page.replace('<script src="main.js"></script>', '<script type="module" src="harness.js"></script>'));
console.log('harness built: test/ui/out/index.html');
