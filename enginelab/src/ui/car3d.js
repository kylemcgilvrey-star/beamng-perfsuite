// The car around the engine, made from what electron/car.js read out of the person's game.
import * as THREE from 'three';
import { DDSLoader } from 'three/examples/jsm/loaders/DDSLoader.js';

const LOOK = { body: [0x8a8d91, 0.35, 0.5], inside: [0x26272a, 0, 0.9], wheel: [0x3a3b3d, 0.2, 0.7], gearbox: [0x8f9194, 0.8, 0.5], lid: [0x8a8d91, 0.35, 0.5] };
const RUBBER = /tire|tyre|rubber/;

export async function picture(bytes, r, color) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength); let t = null;
  if (v.getUint32(0, true) === 0x20534444) {
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), d = new DDSLoader().parse(buf, true); if (!d.format || !d.mipmaps.length) return null;
    const need = [THREE.RGBA_BPTC_Format, THREE.RGB_BPTC_SIGNED_Format, THREE.RGB_BPTC_UNSIGNED_Format].includes(d.format) ? 'EXT_texture_compression_bptc' : 'WEBGL_compressed_texture_s3tc'; if (d.format !== THREE.RGBAFormat && !r.extensions.has(need)) return null;
    // A chain that stops early makes the card see black from afar.
    let w = d.width, h = d.height, full = 1; while (w > 1 || h > 1) { w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); full++; } t = new THREE.CompressedTexture(d.mipmaps, d.width, d.height, d.format); t.minFilter = d.mipmaps.length >= full ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter; t.magFilter = THREE.LinearFilter;
  } else { const b = await createImageBitmap(new Blob([bytes])).catch(() => null); if (!b) return null; t = new THREE.Texture(b); t.flipY = false; t.generateMipmaps = true; }
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (color) t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true; return t;
}

export async function buildCar(car, r) {
  const group = new THREE.Group(), pics = new Map(), get = async (p, color) => { if (!p || !car.pics[p]) return null; const k = p + color; if (!pics.has(k)) pics.set(k, await picture(car.pics[p], r, color).catch(() => null)); return pics.get(k); };
  const paint = new THREE.Color(); if (car.paint) paint.setRGB(...car.paint.slice(0, 3).map((v) => Math.min(1, Math.max(0, v))), THREE.SRGBColorSpace); else paint.set(0x5b6b7a); const all = [];
  // What opens hangs on its hinge.
  const hinge = new Map(); for (const h of car.hinges || []) { const outer = new THREE.Group(), inner = new THREE.Group(); outer.position.set(...h.at); inner.position.set(...h.at).negate(); outer.add(inner); group.add(outer); hinge.set(h.id, { ...h, outer, inner, now: 0, to: 0 }); }
  const swing = (dt) => { let moved = false; for (const h of hinge.values()) { if (h.now === h.to) continue; const d = h.to - h.now, step = dt * 1.4; h.now = Math.abs(d) <= step ? h.to : h.now + Math.sign(d) * step; const e = h.now * h.now * (3 - 2 * h.now); h.outer.rotation[h.axis] = h.angle * Math.PI / 180 * e; moved = true; } return moved; };
  // what: the name of one part, hood, trunk, doors or all.
  const open = (what, on = true) => { const l = [...hinge.values()].filter((h) => what === 'all' || h.id === what || h.what === what || what === 'doors' && h.what === 'door'); for (const h of l) h.to = on ? 1 : 0; return l.length; };
  for (const m of car.meshes) {
    const l = car.looks[m.material.toLowerCase()], [color, metal, rough] = LOOK[m.kind] || LOOK.body, map = await get(l?.map, true), palette = await get(l?.palette, false), name = m.material.toLowerCase(), painted = !!l?.painted, clear = l?.clear && !map || l?.clear && /glass|window|windshield/.test(name) || !l && /glass|window/.test(name);
    const mat = new THREE.MeshPhysicalMaterial({ map: clear ? null : map, metalness: clear ? 0 : l?.metal ?? (painted ? 0.25 : metal), roughness: clear ? 0.05 : RUBBER.test(name) ? 0.92 : l?.rough ?? (painted ? 0.32 : rough), side: THREE.DoubleSide, ...(painted && !clear ? { clearcoat: 1, clearcoatRoughness: 0.06 } : {}), ...(l?.cut ? { alphaTest: 0.4 } : {}) });
    if (clear) { mat.color.set(0x9fb0b8); mat.transparent = true; mat.opacity = 0.22; mat.depthWrite = false; } else if (painted && !palette) mat.color.copy(paint); else if (map) { if (Array.isArray(l.color)) mat.color.setRGB(...l.color.slice(0, 3)); } else if (Array.isArray(l?.color)) mat.color.setRGB(...l.color.slice(0, 3)); else mat.color.set(RUBBER.test(name) ? 0x141415 : /chrome/.test(name) ? 0xd8dadc : color); if (/chrome|mirror/.test(name) && !map) { mat.metalness = 1; mat.roughness = 0.12; }
    // Where the palette is red, green or blue the game puts one of the car's colours.
    if (palette && painted && !clear) mat.onBeforeCompile = (s) => { s.uniforms.pMap = { value: palette }; s.uniforms.pCol = { value: paint }; s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D pMap; uniform vec3 pCol;').replace('#include <map_fragment>', `#include <map_fragment>\n${map ? 'vec3 pal = texture2D(pMap, vMapUv).rgb; float pk = clamp(pal.r + pal.g + pal.b, 0.0, 1.0); diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * pCol, pk);' : 'diffuseColor.rgb = pCol;'}`); };
    if (palette && painted) mat.customProgramCacheKey = () => 'paint' + !!map;
    const geo = new THREE.BufferGeometry(), uv = new Float32Array(m.uv); for (let i = 1; i < uv.length; i += 2) uv[i] = 1 - uv[i]; geo.setAttribute('position', new THREE.BufferAttribute(m.pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(m.nor, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const o = new THREE.Mesh(geo, mat); o.castShadow = !clear; o.receiveShadow = true; o.userData = { kind: m.kind, clear, plain: { transparent: mat.transparent, opacity: mat.opacity, depthWrite: mat.depthWrite } }; (hinge.get(m.move)?.inner || group).add(o); all.push(o); o.userData.move = m.move;
  }
  // open: no hood, whole, glass: one sees through the body, none: only what it stands on.
  const show = (how) => { for (const o of all) { const u = o.userData, ghost = how === 'glass' && u.kind !== 'wheel'; o.visible = u.kind === 'wheel' || how !== 'none' && !(how === 'open' && u.kind === 'lid') && !(ghost && u.clear); Object.assign(o.material, u.plain, ghost ? { transparent: true, opacity: u.kind === 'inside' ? 0.03 : 0.09, depthWrite: false } : {}); o.castShadow = !u.clear && !ghost; o.material.needsUpdate = true; } };
  return { group, show, open, swing, hinges: hinge, free() { for (const o of all) { o.geometry.dispose(); o.material.dispose(); } for (const t of pics.values()) t?.dispose(); } };
}
