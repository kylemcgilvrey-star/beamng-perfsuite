// The drawings along the bottom. One measure for each chart, never two scales in one.
export const INK = { text: '#ece7dd', soft: '#a39e93', grid: 'rgba(236,231,221,.09)', axis: 'rgba(236,231,221,.22)', power: '#c4820f', torque: '#4b8fd6', was: '#8d887e', live: '#c4820f', second: '#4b8fd6' };
const FONT = '"Bahnschrift","DIN Alternate","Roboto Condensed","Arial Narrow",system-ui,sans-serif';

export class Plot {
  constructor(box, title) { this.box = box; this.cv = document.createElement('canvas'); this.head = document.createElement('div'); this.head.className = 'plot-head'; this.head.textContent = title; box.append(this.head, this.cv); this.mouse = null; this.cv.addEventListener('mousemove', (e) => { const r = this.cv.getBoundingClientRect(); this.mouse = [e.clientX - r.left, e.clientY - r.top]; this.dirty = true; this.redraw?.(); }); this.cv.addEventListener('mouseleave', () => { this.mouse = null; this.redraw?.(); }); }
  start() { const r = Math.min(2, window.devicePixelRatio || 1), w = this.cv.clientWidth, h = this.cv.clientHeight; if (!w || !h) return null; if (this.cv.width !== Math.round(w * r) || this.cv.height !== Math.round(h * r)) { this.cv.width = Math.round(w * r); this.cv.height = Math.round(h * r); } const g = this.cv.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); g.font = '11px ' + FONT; g.lineJoin = 'round'; this.w = w; this.h = h; return this.g = g; }
}
export const nice = (max, n = 3) => { const s = max / n, p = 10 ** Math.floor(Math.log10(s || 1)), k = [1, 2, 2.5, 5, 10].find((k) => k * p >= s) * p; return Array.from({ length: Math.floor(max / k + 1e-6) + 1 }, (_, i) => i * k); };

// One line over engine speed, with the run before behind it.
export function curve(plot, { x, y, was, color, unit, digits = 0, xName = 'rpm', limit, live }) {
  const g = plot.start(); if (!g) return; const L = 38, R = 10, T = 8, B = 18, W = plot.w - L - R, H = plot.h - T - B, lo = x[0], hi = x[x.length - 1], top = Math.max(...y, ...(was?.y || []), limit || 0, 1e-6) * 1.08, X = (v) => L + (v - lo) / (hi - lo) * W, Y = (v) => T + H - Math.max(0, v) / top * H;
  g.lineWidth = 1; g.fillStyle = INK.soft; g.textAlign = 'right'; g.textBaseline = 'middle'; for (const t of nice(top)) { g.strokeStyle = t ? INK.grid : INK.axis; g.beginPath(); g.moveTo(L, Y(t)); g.lineTo(L + W, Y(t)); g.stroke(); g.fillText(t.toLocaleString('en-US', { maximumFractionDigits: 2 }), L - 6, Y(t)); }
  g.textBaseline = 'alphabetic'; g.textAlign = 'center'; const st = hi - lo > 6000 ? 2000 : 1000; for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) g.fillText(v, Math.min(X(v), L + W - 12), plot.h - 4);
  const line = (a, b, c, w, dash) => { g.strokeStyle = c; g.lineWidth = w; g.setLineDash(dash || []); g.beginPath(); a.forEach((v, i) => (i ? g.lineTo(X(v), Y(b[i])) : g.moveTo(X(v), Y(b[i])))); g.stroke(); g.setLineDash([]); };
  if (was) line(was.x.filter((v) => v <= hi && v >= lo), was.y.filter((_, i) => was.x[i] <= hi && was.x[i] >= lo), INK.was, 1.5, [4, 4]); line(x, y, color, 2);
  if (live >= lo && live <= hi) { g.strokeStyle = 'rgba(236,231,221,.35)'; g.lineWidth = 1; g.beginPath(); g.moveTo(X(live), T); g.lineTo(X(live), T + H); g.stroke(); }
  if (plot.mouse && plot.mouse[0] > L - 4) {
    const v = lo + (plot.mouse[0] - L) / W * (hi - lo); let i = 0; x.forEach((q, k) => { if (Math.abs(q - v) < Math.abs(x[i] - v)) i = k; }); const px = X(x[i]), py = Y(y[i]); g.strokeStyle = INK.axis; g.lineWidth = 1; g.beginPath(); g.moveTo(px, T); g.lineTo(px, T + H); g.stroke(); g.fillStyle = '#101214'; g.beginPath(); g.arc(px, py, 6, 0, 7); g.fill(); g.fillStyle = color; g.beginPath(); g.arc(px, py, 4, 0, 7); g.fill();
    const wi = was ? was.x.reduce((b, q, k) => (Math.abs(q - x[i]) < Math.abs(was.x[b] - x[i]) ? k : b), 0) : -1; tip(g, plot, px, py, [`${x[i]} ${xName}`, `${y[i].toFixed(digits)} ${unit}`, ...(was ? [`before ${was.y[wi].toFixed(digits)} ${unit}`] : [])]);
  }
}
function tip(g, plot, x, y, rows) { g.textAlign = 'left'; g.textBaseline = 'middle'; const w = Math.max(...rows.map((r) => g.measureText(r).width)) + 16, h = rows.length * 15 + 8; let a = x + 10, b = Math.max(2, y - h - 6); if (a + w > plot.w) a = x - w - 10; g.fillStyle = 'rgba(12,13,15,.94)'; g.strokeStyle = INK.axis; g.lineWidth = 1; g.beginPath(); g.roundRect(a, b, w, h, 4); g.fill(); g.stroke(); rows.forEach((r, i) => { g.fillStyle = i === 1 ? INK.text : INK.soft; g.fillText(r, a + 8, b + 11 + i * 15); }); }

// Pressure over volume: the work of one cylinder is the area inside.
export function loop(plot, trace, top) {
  const g = plot.start(); if (!g || !trace) return; const L = 38, R = 10, T = 8, B = 18, W = plot.w - L - R, H = plot.h - T - B, mv = Math.max(...trace.v), max = Math.log10(Math.max(top, 2e6) * 1.2), min = Math.log10(3e4), X = (v) => L + v / mv * W, Y = (p) => T + H - (Math.log10(Math.max(p, 3e4)) - min) / (max - min) * H;
  g.fillStyle = INK.soft; g.textAlign = 'right'; g.textBaseline = 'middle'; g.lineWidth = 1; for (const b of [1, 10, 100]) if (Y(b * 1e5) > T) { g.strokeStyle = INK.grid; g.beginPath(); g.moveTo(L, Y(b * 1e5)); g.lineTo(L + W, Y(b * 1e5)); g.stroke(); g.fillText(b + ' bar', L - 4, Y(b * 1e5)); } g.textBaseline = 'alphabetic'; g.textAlign = 'center'; g.fillText('volume, up to ' + Math.round(mv * 1e6) + ' cm³', L + W / 2, plot.h - 4);
  g.strokeStyle = INK.live; g.lineWidth = 2; g.beginPath(); trace.p.forEach((p, i) => (i ? g.lineTo(X(trace.v[i]), Y(p)) : g.moveTo(X(trace.v[i]), Y(p)))); g.closePath(); g.stroke(); g.fillStyle = 'rgba(196,130,15,.10)'; g.fill();
}
// Something over one engine cycle of 720 degrees.
export function wave(plot, y, { color = INK.live, unit = 'kPa', scale = 1e-3, floor = 20 } = {}) {
  const g = plot.start(); if (!g || !y) return; const L = 38, R = 10, T = 8, B = 18, W = plot.w - L - R, H = plot.h - T - B; let m = floor; for (const v of y) m = Math.max(m, Math.abs(v * scale)); plot.max = Math.max(m, (plot.max || m) * 0.97); m = plot.max * 1.1; const Y = (v) => T + H / 2 - v / m * H / 2; const s = nice(m, 2).at(-1);
  g.fillStyle = INK.soft; g.lineWidth = 1; g.textAlign = 'right'; g.textBaseline = 'middle'; for (const v of [s, 0, -s]) { g.strokeStyle = v ? INK.grid : INK.axis; g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(L + W, Y(v)); g.stroke(); g.fillText(v > 0 ? '+' + v : v, L - 6, Y(v)); } g.textBaseline = 'alphabetic'; g.textAlign = 'center'; for (const d of [0, 180, 360, 540, 720]) g.fillText(d + '°', Math.max(L + 6, Math.min(L + W - 10, L + d / 720 * W)), plot.h - 4); void unit;
  g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); y.forEach((v, i) => { const x = L + i / (y.length - 1) * W; i ? g.lineTo(x, Y(v * scale)) : g.moveTo(x, Y(v * scale)); }); g.stroke();
}
// Loudness over pitch, with the firing rate marked.
export function spectrum(plot, an, rate, fire) {
  const g = plot.start(); if (!g || !an) return; const d = plot.buf ||= new Float32Array(an.frequencyBinCount); an.getFloatFrequencyData(d); const L = 10, R = 10, T = 8, B = 18, W = plot.w - L - R, H = plot.h - T - B, lo = Math.log(25), hi = Math.log(12000), X = (f) => L + (Math.log(f) - lo) / (hi - lo) * W, Y = (db) => T + H - Math.max(0, Math.min(1, (db + 105) / 85)) * H;
  g.fillStyle = INK.soft; g.textAlign = 'center'; g.lineWidth = 1; for (const [f, t] of [[50, '50'], [100, '100'], [200, '200'], [500, '500'], [1000, '1k'], [2000, '2k'], [5000, '5k'], [10000, '10k Hz']]) { g.strokeStyle = INK.grid; g.beginPath(); g.moveTo(X(f), T); g.lineTo(X(f), T + H); g.stroke(); g.fillText(t, Math.min(X(f), L + W - 14), plot.h - 4); }
  if (fire > 28) { g.strokeStyle = 'rgba(75,143,214,.8)'; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(X(fire), T); g.lineTo(X(fire), T + H); g.stroke(); g.setLineDash([]); g.textAlign = 'left'; g.fillStyle = INK.soft; g.fillText('firing rate ' + Math.round(fire) + ' Hz', X(fire) + 5, T + 9); }
  g.beginPath(); const hz = rate / 2 / d.length; for (let x = 0; x <= W; x += 1.5) { const f0 = Math.exp(lo + x / W * (hi - lo)), f1 = Math.exp(lo + (x + 1.5) / W * (hi - lo)), a = f0 / hz; let m; if (f1 - f0 < hz) { const i = Math.floor(a), w = a - i; m = d[i] * (1 - w) + d[i + 1] * w; } else { m = -200; for (let i = Math.floor(a); i <= f1 / hz; i++) m = Math.max(m, d[i]); } const y = Y(Number.isFinite(m) ? m : -200); x ? g.lineTo(L + x, y) : g.moveTo(L + x, y); } g.strokeStyle = INK.live; g.lineWidth = 1.8; g.stroke(); g.lineTo(L + W, T + H); g.lineTo(L, T + H); g.closePath(); g.fillStyle = 'rgba(196,130,15,.12)'; g.fill();
}

// The rev counter.
export class Gauge {
  constructor(cv) { this.cv = cv; this.shown = 0; }
  draw(t, red, dt, { units, spec }) {
    const cv = this.cv, r = Math.min(2, window.devicePixelRatio || 1), s = cv.clientWidth; if (!s) return; const px = Math.round(s * r), c = s / 2, R = s * 0.47, top = Math.ceil(red * 1.08 / 1000) * 1000, A0 = Math.PI * 0.78, A1 = Math.PI * 2.22, A = (v) => A0 + Math.min(1, v / top) * (A1 - A0); this.shown += ((t?.rpm || 0) - this.shown) * Math.min(1, dt * 22); if (!t?.rpm && this.shown < 5) this.shown = 0; const v = this.shown;
    const under = t?.mode === 'drive' ? `gear ${t.gear}, ${Math.round(t.v * (units === 'us' ? 2.23694 : 3.6))} ${units === 'us' ? 'mph' : 'km/h'}` : spec.boost.type !== 'none' ? `boost ${Math.max(0, t?.boost || 0).toFixed(1)} psi` : 'rpm';
    // Drawn only when it would look different, and the dial behind the needle only once.
    const dial = [px, red, top].join(), looks = [dial, Math.round(A(v) * 700), Math.round(v / 10), !!t?.cut, under].join(); if (looks === this.looks) return; this.looks = looks; if (cv.width !== px || cv.height !== px) cv.width = cv.height = px;
    if (this.dial !== dial) { this.dial = dial; this.back ||= document.createElement('canvas'); this.back.width = this.back.height = px; this.plate(this.back.getContext('2d'), r, s, c, R, red, top, A); }
    const g = cv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, px, px); g.drawImage(this.back, 0, 0); g.setTransform(r, 0, 0, r, 0, 0);
    const a = A(v), hot = t?.cut; g.strokeStyle = hot ? '#ff5b45' : '#ffae1f'; g.lineWidth = s * 0.018; g.lineCap = 'round'; g.shadowColor = g.strokeStyle; g.shadowBlur = 8; g.beginPath(); g.moveTo(c - Math.cos(a) * R * 0.14, c - Math.sin(a) * R * 0.14); g.lineTo(c + Math.cos(a) * R * 0.86, c + Math.sin(a) * R * 0.86); g.stroke(); g.shadowBlur = 0; g.lineCap = 'butt'; g.fillStyle = '#26292d'; g.beginPath(); g.arc(c, c, R * 0.1, 0, 7); g.fill();
    g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.fillStyle = '#ece7dd'; g.font = `600 ${s * 0.125}px ${FONT}`; g.fillText(Math.round(v / 10) * 10, c, c + R * 0.52); g.fillStyle = '#a39e93'; g.font = `${s * 0.062}px ${FONT}`;
    g.fillText(under, c, c + R * 0.72);
  }
  plate(g, r, s, c, R, red, top, A) {
    g.setTransform(r, 0, 0, r, 0, 0); const face = g.createRadialGradient(c, c, 0, c, c, R); face.addColorStop(0, '#16181b'); face.addColorStop(0.8, '#0d0e10'); face.addColorStop(1, '#1c1f22'); g.fillStyle = face; g.beginPath(); g.arc(c, c, R, 0, 7); g.fill(); g.strokeStyle = 'rgba(236,231,221,.22)'; g.lineWidth = 1.2; g.stroke();
    g.lineWidth = s * 0.028; g.strokeStyle = '#c9301f'; g.beginPath(); g.arc(c, c, R * 0.91, A(red * 0.97), A(top)); g.stroke(); const step = top > 12000 ? 2000 : 1000;
    for (let k = 0; k <= top; k += step / 4) { const big = k % step === 0, a = A(k), q = big ? 0.8 : 0.86; g.strokeStyle = k >= red * 0.97 ? '#ff5b45' : big ? '#ece7dd' : 'rgba(236,231,221,.45)'; g.lineWidth = big ? 2 : 1; g.beginPath(); g.moveTo(c + Math.cos(a) * R * q, c + Math.sin(a) * R * q); g.lineTo(c + Math.cos(a) * R * 0.95, c + Math.sin(a) * R * 0.95); g.stroke(); if (big) { g.fillStyle = k >= red * 0.97 ? '#ff7a66' : '#ece7dd'; g.font = `600 ${s * 0.08}px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(k / 1000, c + Math.cos(a) * R * 0.67, c + Math.sin(a) * R * 0.67); } }
  }
}
