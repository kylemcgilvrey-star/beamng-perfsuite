// Surfaces, all computed here: no picture files.
import * as THREE from 'three';

function canvas(w, h, draw) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); return c; }
let seed = 1; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

// A height field to a normal map.
function normals(size, height, strength) {
  const h = new Float32Array(size * size); for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) h[y * size + x] = height(x, y, size);
  const at = (x, y) => h[((y + size) % size) * size + ((x + size) % size)];
  const c = canvas(size, size, (g) => { const d = g.createImageData(size, size); for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const dx = (at(x - 1, y) - at(x + 1, y)) * strength, dy = (at(x, y - 1) - at(x, y + 1)) * strength, l = Math.hypot(dx, dy, 1), i = (y * size + x) * 4; d.data[i] = (dx / l * 0.5 + 0.5) * 255; d.data[i + 1] = (dy / l * 0.5 + 0.5) * 255; d.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; d.data[i + 3] = 255; } g.putImageData(d, 0, 0); });
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
function noise(size, cells) { const g = Array.from({ length: cells * cells }, rnd), s = (t) => t * t * (3 - 2 * t); return (x, y) => { const u = x / size * cells, v = y / size * cells, i = Math.floor(u), j = Math.floor(v), a = s(u - i), b = s(v - j), q = (m, n) => g[((n + cells) % cells) * cells + ((m + cells) % cells)]; return (q(i, j) * (1 - a) + q(i + 1, j) * a) * (1 - b) + (q(i, j + 1) * (1 - a) + q(i + 1, j + 1) * a) * b; }; }

// How the pipes look, by what they are made of: colour, roughness.
const PIPES = { mild: [0x77716a, 0.5], aluminised: [0xaeb1b2, 0.42], s409: [0x9f9990, 0.36], s304: [0xc6c1b9, 0.25], inconel: [0x9b9084, 0.33], titanium: [0x9a9cb8, 0.3], iron: [0x5b5d60, 0.62] };
export function dress(M, X) {
  const put = (m, [color, rough], metal = 1) => { m.color.set(color); m.roughness = rough; m.metalness = metal; };
  if (M.cast) M.cast.color.set(X.headerWrap === 'coat' ? 0x55585d : 0xb9a898); put(M.pipe, PIPES[X.metal]); put(M.muffler, PIPES[X.metal]); if (X.metal === 's304') M.muffler.color.set(0xc9cbce);
  if (X.headerWrap === 'coat') put(M.header, [0x4a4d52, 0.5], 0.5); else if (X.headerWrap === 'wrap') put(M.header, [0xb49a6a, 1], 0); else { const p = PIPES[X.headerMetal]; put(M.header, [X.headerMetal === 's409' ? 0xffffff : new THREE.Color(p[0]).lerp(new THREE.Color(0xffffff), 0.3).getHex(), p[1]]); }
}

export function makeMaterials() {
  seed = 11;
  const n1 = noise(256, 64), n2 = noise(256, 128), n3 = noise(256, 12), n4 = noise(256, 5);
  const cast = normals(256, (x, y) => n1(x, y) * 0.6 + n2(x, y) * 0.7, 1.3), wrinkle = normals(256, (x, y) => Math.abs(Math.sin(n1(x, y) * 9 + n3(x, y) * 14)) , 0.9), brushed = normals(256, (x, y) => n2(x * 0.02 + 3, y) * 0.8, 0.8);
  const links = normals(128, (x, y) => ((x >> 4) + (y >> 5)) & 1 ? 0.6 : 0, 1), weave = normals(128, (x, y) => Math.max(Math.sin((x + y) / 128 * Math.PI * 32), Math.sin((x - y) / 128 * Math.PI * 32)), 0.5);
  const rough = (lo, hi) => { const t = new THREE.CanvasTexture(canvas(256, 256, (g) => { const d = g.createImageData(256, 256); for (let i = 0; i < 65536; i++) { const v = (lo + (hi - lo) * (0.55 * n4(i & 255, i >> 8) + 0.3 * n3(i & 255, i >> 8) + 0.15 * n2(i & 255, i >> 8))) * 255; d.data[i * 4] = 255; d.data[i * 4 + 1] = v; d.data[i * 4 + 2] = 255; d.data[i * 4 + 3] = 255; } g.putImageData(d, 0, 0); })); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  const smudge = rough(0.75, 1.15), S = THREE.MeshStandardMaterial, P = THREE.MeshPhysicalMaterial, v2 = (a) => new THREE.Vector2(a, a);
  const M = {
    alu: new S({ color: 0xb4b7bb, metalness: 0.95, roughness: 0.44, normalMap: cast, normalScale: v2(0.55), roughnessMap: smudge }),
    iron: new S({ color: 0x57595c, metalness: 0.75, roughness: 0.62, normalMap: cast, normalScale: v2(0.8), roughnessMap: smudge }),
    machined: new S({ color: 0xd4d6d9, metalness: 1, roughness: 0.26, normalMap: brushed, normalScale: v2(0.25) }),
    steel: new S({ color: 0xb6b9bd, metalness: 1, roughness: 0.2, roughnessMap: smudge }),
    dark: new S({ color: 0x23262a, metalness: 0.65, roughness: 0.42, roughnessMap: smudge }),
    chrome: new S({ color: 0xf2f3f5, metalness: 1, roughness: 0.055 }),
    paint: new P({ color: 0x9c1a12, metalness: 0.15, roughness: 0.46, normalMap: wrinkle, normalScale: v2(0.55), clearcoat: 0.6, clearcoatRoughness: 0.3 }),
    plastic: new S({ color: 0x121316, metalness: 0, roughness: 0.48, normalMap: cast, normalScale: v2(0.25) }),
    rubber: new S({ color: 0x0e0f10, metalness: 0, roughness: 0.82 }),
    brass: new S({ color: 0xc79a4a, metalness: 1, roughness: 0.3 }), copper: new S({ color: 0xc4744a, metalness: 1, roughness: 0.32 }),
    header: new S({ color: 0xffffff, metalness: 1, roughness: 0.24, roughnessMap: smudge, vertexColors: true, emissive: 0xff4a12, emissiveIntensity: 0 }),
    hot: new S({ color: 0x6b5c52, metalness: 0.8, roughness: 0.55, normalMap: cast, normalScale: v2(0.7), emissive: 0xff4a12, emissiveIntensity: 0 }),
    pipe: new S({ color: 0xc3beb6, metalness: 1, roughness: 0.27, roughnessMap: smudge }),
    muffler: new S({ color: 0xc9cbce, metalness: 1, roughness: 0.3, normalMap: brushed, normalScale: v2(0.35) }),
    piston: new S({ color: 0xcdd0d4, metalness: 0.95, roughness: 0.34 }), ring: new S({ color: 0x3b3d40, metalness: 1, roughness: 0.4 }), hole: new THREE.MeshBasicMaterial({ color: 0x030303 }),
    carbon: new P({ color: 0x101214, metalness: 0.3, roughness: 0.45, clearcoat: 1, clearcoatRoughness: 0.08 }), silicone: new P({ color: 0x1c4f8f, metalness: 0, roughness: 0.42, clearcoat: 0.3 }), belt: new S({ color: 0x141414, roughness: 0.7 }), wire: new S({ color: 0xc23a22, roughness: 0.5 }),
  };
  // What the smaller parts are made of.
  const like = (k, o) => { const m = M[k].clone(); m.setValues(o); return m; };
  Object.assign(M, {
    skirt: new S({ color: 0x2c2e31, metalness: 0.35, roughness: 0.6 }), forged: like('steel', { color: 0x8b8e92, roughness: 0.42, normalMap: cast, normalScale: v2(0.3) }), spring: new S({ color: 0x4a6f9c, metalness: 0.9, roughness: 0.3 }), chain: new S({ color: 0x8a7a58, metalness: 1, roughness: 0.36, normalMap: links, normalScale: v2(1.2) }),
    filter: new P({ color: 0xc8631e, metalness: 0.1, roughness: 0.36, clearcoat: 0.5, clearcoatRoughness: 0.2 }), core: new S({ color: 0x7d7467, metalness: 0.9, roughness: 0.5, normalMap: brushed, normalScale: v2(1.1) }), composite: new S({ color: 0x1d1f22, metalness: 0, roughness: 0.5, normalMap: cast, normalScale: v2(0.4) }), zinc: new S({ color: 0xb59a5e, metalness: 0.9, roughness: 0.4, normalMap: cast, normalScale: v2(0.3) }),
    foam: new S({ color: 0x6a1a12, metalness: 0, roughness: 1, normalMap: wrinkle, normalScale: v2(1.6) }), port: new THREE.MeshBasicMaterial({ color: 0x050505, side: THREE.DoubleSide }), paper: new S({ color: 0xd9cfb4, metalness: 0, roughness: 0.9 }), braid: new S({ color: 0xa7abb0, metalness: 0.9, roughness: 0.38, normalMap: weave, normalScale: v2(1.4) }), loom: new S({ color: 0x141517, metalness: 0, roughness: 0.62 }), tape: new S({ color: 0x2b5fb0, metalness: 0, roughness: 0.6 }), ceramic: new P({ color: 0xf2f0ea, metalness: 0, roughness: 0.18, clearcoat: 1 }),
    blade: new S({ color: 0xd9dde2, metalness: 1, roughness: 0.2, side: THREE.DoubleSide }), anodised: new S({ color: 0x2458b8, metalness: 0.9, roughness: 0.28 }), cast: new S({ color: 0xffffff, metalness: 0.85, roughness: 0.55, normalMap: cast, normalScale: v2(0.7), roughnessMap: smudge, vertexColors: true, emissive: 0xff4a12, emissiveIntensity: 0 }), weld: new S({ color: 0x8d8478, metalness: 1, roughness: 0.42 }),
    pipeAlu: new S({ color: 0xd3d6da, metalness: 1, roughness: 0.17, roughnessMap: smudge }), fin: new S({ color: 0x9aa0a6, metalness: 1, roughness: 0.45 }), redCap: new S({ color: 0x7e1812, metalness: 0, roughness: 0.4 }), yellow: new S({ color: 0xe0a21a, metalness: 0, roughness: 0.45 }), white: new S({ color: 0xffffff, metalness: 0, roughness: 0.6 }),
    liner: new S({ color: 0xbfc2c6, metalness: 1, roughness: 0.3, normalMap: brushed, normalScale: v2(0.5) }), gasket: new S({ color: 0x5f6b74, metalness: 0.7, roughness: 0.45 }), hotwall: new S({ color: 0x6b4b38, metalness: 0.8, roughness: 0.6 }),
  });
  for (const [k, m] of Object.entries(M)) m.name = k;
  // The shell can be cut open. Cut edges get red paint, as on a display engine.
  const planes = [];
  const shell = {};
  for (const k of ['alu', 'iron', 'machined', 'paint', 'plastic', 'dark', 'steel', 'chrome', 'carbon', 'brass', 'liner', 'gasket', 'hotwall', 'rubber']) {
    const m = M[k].clone(); m.name = k + '-shell'; m.side = THREE.DoubleSide; m.clippingPlanes = planes; m.clipShadows = true;
    m.onBeforeCompile = (s) => { s.fragmentShader = s.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n if (!gl_FrontFacing) { diffuseColor.rgb = vec3(0.42, 0.035, 0.02); metalnessFactor = 0.0; roughnessFactor = 0.6; }'); };
    shell[k] = m;
  }
  return { M, shell, planes, normals, noise, canvas, rnd };
}
export { canvas, normals, noise, rnd };
