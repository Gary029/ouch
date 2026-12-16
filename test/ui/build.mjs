// Builds the panel UI harness into test/ui/out: the real panel page and main.js, with a fake @forge/bridge.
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
const page = readFileSync(join(root, 'forge', 'static', 'panel', 'build', 'index.html'), 'utf8');
if (!page.includes('<script src="main.js"></script>')) throw new Error('panel index.html no longer loads main.js; update test/ui/build.mjs');
writeFileSync(join(out, 'index.html'), page.replace('<script src="main.js"></script>', '<script type="module" src="harness.js"></script>'));
console.log('harness built: test/ui/out/index.html');
