// Compiles the gas sums (src/gas/gas.c) to WebAssembly and packs them into a module, so that the window, its workers, the sound card's thread and the
// tests all load them alike. Needs clang with wasm-ld. The result is kept in the repository, so nobody needs them just to build the app.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const at = (p) => fileURLToPath(new URL('../' + p, import.meta.url)), out = at('src/core/gas.tmp.wasm'), from = readFileSync(at('src/gas/gas.c'), 'utf8').replace(/\r/g, '');
execFileSync('clang', ['--target=wasm32', '-msimd128', '-O3', '-ffast-math', '-fno-finite-math-only', '-fno-math-errno', '-nostdlib', '-ffreestanding', '-fvisibility=hidden', '-Wl,--no-entry,--export-dynamic,--strip-all', '-o', out, at('src/gas/gas.c')], { stdio: 'inherit' });
writeFileSync(at('src/core/gas.wasm.js'), `// Made by tools/gas.mjs from src/gas/gas.c.\nexport const FROM = '${createHash('sha256').update(from).digest('hex')}';\nexport default '${readFileSync(out).toString('base64')}';\n`); rmSync(out);
