// Puts the phone app together. node mobile/build.mjs: only the window, in mobile/out/www, which any browser can open. With --apk: the app for Android,
// made with the tools of its SDK alone (aapt2, javac, d8, apksigner), found through ANDROID_HOME. ENGINE_LAB_KEYSTORE and ENGINE_LAB_KEYPASS sign it;
// without them it gets a throw-away key, and a phone won't take it as an update. With --debug a computer can look into it, as the test on Android does.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { zipSync, unzipSync } from 'fflate';

const here = import.meta.dirname, at = (...p) => path.join(here, ...p), up = (...p) => path.join(here, '..', ...p), { version, code } = JSON.parse(readFileSync(at('version.json'), 'utf8')), www = at('out/www');
rmSync(at('out'), { recursive: true, force: true }); mkdirSync(www, { recursive: true });
const web = { bundle: true, minify: true, target: 'chrome110', define: { __VERSION__: JSON.stringify(version) }, logLevel: 'warning', legalComments: 'linked' };
await Promise.all([build({ ...web, format: 'esm', entryPoints: { phone: at('src/phone.js') }, outdir: www }), build({ ...web, format: 'iife', entryPoints: { worker: up('src/app/worker.js'), worklet: up('src/audio/worklet.js') }, outdir: www })]);
cpSync(up('src/starters'), path.join(www, 'starters'), { recursive: true }); cpSync(up('src/ui/style.css'), path.join(www, 'style.css')); for (const f of ['index.html', 'phone.css']) cpSync(at('src', f), path.join(www, f));

if (process.argv.includes('--apk')) {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT; if (!sdk) throw new Error('ANDROID_HOME is not set'); const best = (d) => { const l = readdirSync(path.join(sdk, d)).filter((x) => /\d$/.test(x)).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })); if (!l.length) throw new Error('Nothing in ' + d); return path.join(sdk, d, l.at(-1)); };
  const tools = best('build-tools'), jar = path.join(best('platforms'), 'android.jar'), t = (n) => path.join(tools, n), run = (c, a) => execFileSync(c, a, { stdio: ['ignore', 'inherit', 'inherit'] }), o = (...p) => at('out', ...p), files = (d) => readdirSync(d, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
  mkdirSync(o('classes'), { recursive: true });
  run(t('aapt2'), ['compile', '--dir', at('android/res'), '-o', o('res.zip')]);
  run(t('aapt2'), ['link', '-I', jar, '--manifest', at('android/AndroidManifest.xml'), '--min-sdk-version', '29', '--target-sdk-version', '35', '--version-code', String(code), '--version-name', version, ...(process.argv.includes('--debug') ? ['--debug-mode'] : []), '-o', o('base.apk'), o('res.zip')]);
  run('javac', ['--release', '11', '-Xlint:-options', '-classpath', jar, '-d', o('classes'), ...files(at('android/java'))]);
  run(t('d8'), ['--release', '--min-api', '29', '--lib', jar, '--output', o(), ...files(o('classes')).filter((f) => f.endsWith('.class'))]);
  // The list of resources has to lie in the file as it is; everything else may be packed.
  const put = {}; for (const [n, b] of Object.entries(unzipSync(readFileSync(o('base.apk'))))) put[n] = [b, { level: n === 'resources.arsc' || n.endsWith('.png') ? 0 : 6 }]; put['classes.dex'] = readFileSync(o('classes.dex')); for (const f of files(www)) put['assets/www/' + path.relative(www, f).split(path.sep).join('/')] = readFileSync(f);
  writeFileSync(o('raw.apk'), zipSync(put, { level: 9 })); run(t('zipalign'), ['-f', '4', o('raw.apk'), o('flat.apk')]);
  let store = process.env.ENGINE_LAB_KEYSTORE, pass = process.env.ENGINE_LAB_KEYPASS; if (!store) { store = o('test.p12'); pass = 'throw-away'; run('keytool', ['-genkeypair', '-keystore', store, '-storetype', 'PKCS12', '-storepass', pass, '-alias', 'k', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '30', '-dname', 'CN=Test']); }
  const apk = o(`EngineLab-Android-${version}.apk`); execFileSync(t('apksigner'), ['sign', '--ks', store, '--ks-pass', 'env:PASS', '--out', apk, o('flat.apk')], { stdio: ['ignore', 'inherit', 'inherit'], env: { ...process.env, PASS: pass } }); run(t('apksigner'), ['verify', apk]);
  if (!existsSync(apk)) throw new Error('No app came out'); console.log(apk);
}
