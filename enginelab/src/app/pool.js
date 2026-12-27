// Shares jobs out to a few workers. A newer job with the same key replaces one that still waits.
export class Pool {
  constructor(url, size) { this.free = []; this.queue = []; this.busy = new Map(); this.id = 0; for (let i = 0; i < size; i++) { const w = new Worker(url); w.onmessage = ({ data }) => this.done(w, data); w.onerror = (e) => { const j = this.busy.get(w); if (j) this.done(w, { id: j.id, error: e.message || 'The calculation stopped' }); }; this.free.push(w); } }
  run(kind, args, key) { return new Promise((ok, no) => { if (key) this.queue = this.queue.filter((j) => { if (j.key !== key) return true; j.no(Object.assign(new Error('Replaced by a newer one'), { replaced: true })); return false; }); this.queue.push({ id: ++this.id, kind, args, key, ok, no }); this.next(); }); }
  next() { while (this.free.length && this.queue.length) { const w = this.free.pop(), j = this.queue.shift(); this.busy.set(w, j); w.postMessage({ id: j.id, kind: j.kind, args: j.args }); } }
  done(w, m) { const j = this.busy.get(w); if (!j || j.id !== m.id) return; this.busy.delete(w); this.free.push(w); if (m.error) j.no(new Error(m.error)); else j.ok(m.value); this.next(); }
}
