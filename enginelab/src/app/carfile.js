// A car as a file, to take it from the computer that has the game to a phone: what electron/car.js read, with pictures a phone can show.
import { gzipSync, gunzipSync } from 'fflate';
import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { picture } from '../ui/car3d.js';

const MARK = 'ENGINECAR1', TYPES = { f32: Float32Array, u8: Uint8Array };
// Text with the big arrays taken out, then the arrays one after another.
export function pack(car) {
  const bits = []; let at = 0; const text = JSON.stringify(car, (_, v) => { const t = Object.keys(TYPES).find((k) => v instanceof TYPES[k]); if (!t) return v; const b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength), o = { $: t, at, n: v.length }; bits.push([at, b]); at += Math.ceil(b.length / 4) * 4; return o; });
  const head = new TextEncoder().encode(MARK + text), start = Math.ceil((head.length + 4) / 4) * 4, out = new Uint8Array(start + at); new DataView(out.buffer).setUint32(0, head.length, true); out.set(head, 4); for (const [k, b] of bits) out.set(b, start + k); return gzipSync(out, { level: 6 });
}
export function unpack(bytes) {
  const no = () => new Error('This is not a car from Engine Lab.'); let b; try { b = gunzipSync(bytes); } catch { throw no(); } if (b.length < 20) throw no();
  const n = new DataView(b.buffer, b.byteOffset).getUint32(0, true), text = n < b.length ? new TextDecoder().decode(b.subarray(4, 4 + n)) : ''; if (!text.startsWith(MARK)) throw no(); const start = Math.ceil((n + 4) / 4) * 4;
  const car = JSON.parse(text.slice(MARK.length), (_, v) => { const T = v && Object.hasOwn(v, '$') && TYPES[v.$]; if (!T) return v; const long = v.n * T.BYTES_PER_ELEMENT, from = b.byteOffset + start + v.at; if (!(v.n >= 0) || start + v.at + long > b.length) throw no(); return new T(b.buffer.slice(from, from + long)); });
  if (typeof car.id !== 'string' || !Array.isArray(car.meshes) || !car.box || !car.bay) throw no(); return car;
}

// The game keeps its pictures in a form that most phones can't show. The graphics card here unpacks them, smaller.
async function plain(bytes, r, most) {
  const t = await picture(bytes, r, false).catch(() => null); if (!t) return null; const W = t.image?.width || t.mipmaps?.[0]?.width || 0, H = t.image?.height || t.mipmaps?.[0]?.height || 0; if (!W || !H) return null;
  const k = Math.min(1, most / Math.max(W, H)), w = Math.max(1, Math.round(W * k)), h = Math.max(1, Math.round(H * k)), to = new THREE.WebGLRenderTarget(w, h, { depthBuffer: false }), q = new FullScreenQuad(new THREE.ShaderMaterial({ uniforms: { t: { value: t } }, vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: 'uniform sampler2D t; varying vec2 v; void main(){ gl_FragColor = texture2D(t, v); }', depthTest: false, depthWrite: false, blending: THREE.NoBlending })), px = new Uint8Array(w * h * 4), was = r.getRenderTarget();
  try { r.setRenderTarget(to); q.render(r); r.readRenderTargetPixels(to, 0, 0, w, h, px); } finally { r.setRenderTarget(was); to.dispose(); q.material.dispose(); q.dispose(); t.dispose(); }
  const c = new OffscreenCanvas(w, h); c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.buffer), w, h), 0, 0); return new Uint8Array(await (await c.convertToBlob({ type: 'image/webp', quality: 0.86 })).arrayBuffer());
}
export async function packCar(car, name, r, most = 512) { const pics = {}; for (const [k, b] of Object.entries(car.pics)) { const p = b && await plain(b, r, most); if (p) pics[k] = p; } return pack({ ...car, name, pics }); }
