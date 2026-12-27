// From the engine to the ears: every part of it sounds from where it is in the room, and the room answers.
export const ROOMS = {
  dyno: { name: 'Dyno cell', size: [9, 7, 4], rt: 0.45, bright: 0.45, wet: 0.35, early: 0.5 },
  garage: { name: 'Workshop', size: [18, 14, 6], rt: 1.3, bright: 0.6, wet: 0.45, early: 0.55 },
  tunnel: { name: 'Tunnel', size: [160, 9, 6], rt: 3.4, bright: 0.55, wet: 0.8, early: 0.8 },
  track: { name: 'Open air', size: [220, 160, 0], rt: 0.9, bright: 0.25, wet: 0.12, early: 0.25 },
  studio: { name: 'Dead quiet', size: [8, 8, 4], rt: 0.05, bright: 0.2, wet: 0, early: 0 },
};
export const MICS = { camera: 'Where the camera is', tail: 'Behind the tailpipe', bay: 'Over the engine', cabin: 'In the cabin', pass: 'Trackside, 15 m' };

function impulse(ctx, r) {
  const fs = ctx.sampleRate, n = Math.max(256, Math.floor(fs * Math.min(4, r.rt * 1.3))), buf = ctx.createBuffer(2, n, fs);
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
  for (let c = 0; c < 2; c++) {
    const x = buf.getChannelData(c); let lp = 0;
    // The first echoes come from the walls themselves: mirror images of the engine.
    const [L, W, H] = r.size;
    for (let i = -3; i <= 3; i++) for (let j = -2; j <= 2; j++) for (let k = 0; k <= (H ? 2 : 0); k++) {
      const order = Math.abs(i) + Math.abs(j) + k; if (!order || order > 5) continue;
      const d = Math.hypot(i * L + (c ? 0.3 : -0.3), j * W + 1.7, k * H + 1), at = Math.floor(d / 343 * fs); if (at < n) x[at] += r.early * (0.82 ** order) * (order & 1 ? 1 : -1) * 2.2 / d;
    }
    for (let i = 0; i < n; i++) {
      const t = i / fs, a = Math.exp(-6.9 * t / r.rt), cut = 0.08 + r.bright * Math.exp(-3.2 * t / r.rt); lp += cut * (rnd() - lp);
      x[i] += lp * a * 0.09 * Math.min(1, t / 0.012);
    }
  }
  return buf;
}

export class Sound {
  constructor(workletUrl) { this.url = workletUrl; this.places = { exhaustL: [0, 0.3, 3], exhaustR: [0, 0.3, 3], intake: [0, 1.2, 0], mech: [0, 0.9, 0], boost: [0.4, 0.8, 0] }; this.room = 'dyno'; this.mic = 'camera'; this.volume = 0.8; this.ears = null; }
  async start(spec, on) {
    const ctx = this.ctx = new AudioContext({ sampleRate: 48000, latencyHint: 0.04 });
    await ctx.audioWorklet.addModule(this.url);
    this.node = new AudioWorkletNode(ctx, 'engine', { numberOfInputs: 0, numberOfOutputs: 5, outputChannelCount: [1, 1, 1, 1, 1] });
    this.node.port.onmessage = (e) => on(e.data);
    this.bus = ctx.createGain(); this.dry = ctx.createGain(); this.wet = ctx.createGain(); this.rev = ctx.createConvolver(); this.rev.normalize = false; this.cabin = ctx.createBiquadFilter(); this.cabin.type = 'lowpass'; this.cabin.frequency.value = 20000; this.boom = ctx.createBiquadFilter(); this.boom.type = 'peaking'; this.boom.frequency.value = 78; this.boom.Q.value = 0.8; this.boom.gain.value = 0;
    this.master = ctx.createGain(); this.limit = ctx.createDynamicsCompressor(); this.limit.threshold.value = -5; this.limit.ratio.value = 12; this.limit.attack.value = 0.002; this.limit.release.value = 0.12; this.limit.knee.value = 4;
    this.scope = ctx.createAnalyser(); this.scope.fftSize = 8192; this.scope.smoothingTimeConstant = 0.6;
    this.pan = Object.keys(this.places).map((k, i) => { const p = ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse'; p.refDistance = 1.6; p.rolloffFactor = 1; const send = ctx.createGain(); send.gain.value = 1; this.node.connect(p, i); this.node.connect(send, i); p.connect(this.dry); send.connect(this.rev); p.name = k; return p; });
    this.dry.connect(this.bus); this.rev.connect(this.wet); this.wet.connect(this.bus); this.bus.connect(this.cabin); this.cabin.connect(this.boom); this.boom.connect(this.limit); this.limit.connect(this.scope); this.scope.connect(this.master); this.master.connect(ctx.destination);
    this.master.gain.value = this.volume; this.send({ spec, physics: true, fresh: true }); this.setRoom(this.room); this.place(); if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 400))]);
    return this;
  }
  send(m) { this.node?.port.postMessage(m); }
  setRoom(id) { if (!ROOMS[id]) throw new Error('There is no room called ' + id); this.room = id; if (!this.ctx) return; const r = ROOMS[id]; this.rev.buffer = impulse(this.ctx, r); this.wet.gain.setTargetAtTime(r.wet * (this.mic === 'cabin' ? 0.4 : 1), this.ctx.currentTime, 0.05); }
  setMic(id) { if (!MICS[id]) throw new Error('There is no microphone called ' + id); this.mic = id; if (!this.ctx) return; const t = this.ctx.currentTime, inside = id === 'cabin'; this.cabin.frequency.setTargetAtTime(inside ? 900 : 20000, t, 0.05); this.boom.gain.setTargetAtTime(inside ? 6 : 0, t, 0.05); this.setRoom(this.room); this.listen(this.eye); }
  setVolume(v) { this.volume = v; this.master?.gain.setTargetAtTime(v, this.ctx.currentTime, 0.03); }
  place(places) { if (places) Object.assign(this.places, places); this.pan?.forEach((p) => { const [x, y, z] = this.places[p.name]; p.positionX.value = x; p.positionY.value = y; p.positionZ.value = z; }); this.listen(this.eye); }
  // eye: where the camera is and looks. The other microphones stand still.
  listen(eye) {
    this.eye = eye; if (!this.ctx) return; const L = this.ctx.listener, t = this.places.exhaustL, u = this.places.exhaustR, m = [(t[0] + u[0]) / 2, (t[1] + u[1]) / 2, (t[2] + u[2]) / 2];
    let p = eye?.at || [3, 1.6, 2], f = eye?.dir || [-0.8, -0.2, -0.5];
    if (this.mic === 'tail') { p = [m[0] + 0.4, m[1] + 0.5, m[2] + 1.6]; f = [-0.2, -0.2, -1]; } else if (this.mic === 'bay') { p = [0, 1.9, 0.2]; f = [0, -0.6, -1]; } else if (this.mic === 'cabin') { p = [0.35, 1.2, 1.6]; f = [0, 0, -1]; } else if (this.mic === 'pass') { p = [15, 1.5, m[2]]; f = [-1, 0, 0]; }
    const set = (a, v) => (a.setTargetAtTime ? a.setTargetAtTime(v, this.ctx.currentTime, 0.03) : (a.value = v));
    if (L.positionX) { set(L.positionX, p[0]); set(L.positionY, p[1]); set(L.positionZ, p[2]); set(L.forwardX, f[0]); set(L.forwardY, f[1]); set(L.forwardZ, f[2]); }
  }
}
