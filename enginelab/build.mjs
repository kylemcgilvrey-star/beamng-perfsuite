// Puts the app together in out/. The window is plain web code, so it also opens in a browser for tests.
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
const v = JSON.parse(readFileSync(new URL('package.json', import.meta.url))).version, at = (p) => new URL(p, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
rmSync(at('out'), { recursive: true, force: true }); mkdirSync(at('out/ui'), { recursive: true });
const web = { bundle: true, minify: true, format: 'esm', target: 'chrome140', define: { __VERSION__: JSON.stringify(v) }, logLevel: 'warning', legalComments: 'linked' };
await Promise.all([
  build({ ...web, entryPoints: { main: at('src/ui/main.js') }, outdir: at('out/ui') }), build({ ...web, format: 'iife', entryPoints: { worker: at('src/app/worker.js'), worklet: at('src/audio/worklet.js') }, outdir: at('out/ui') }),
  ...(existsSync(at('electron/main.js')) ? [build({ entryPoints: { main: at('electron/main.js'), preload: at('electron/preload.js'), mcp: at('electron/mcp.js'), carworker: at('electron/carworker.js') }, outdir: at('out'), outExtension: { '.js': '.cjs' }, bundle: true, platform: 'node', format: 'cjs', target: 'node22', external: ['electron'], define: { __VERSION__: JSON.stringify(v) }, logLevel: 'warning' })] : []),
]);
cpSync(at('src/starters'), at('out/ui/starters'), { recursive: true });
for (const f of ['index.html', 'style.css']) cpSync(at('src/ui/' + f), at('out/ui/' + f));
