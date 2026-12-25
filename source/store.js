export const fresh = () => ({ v: 1, user: '', mins: 30, check: true, level: 'harder', games: {}, items: {}, srs: {}, log: [], days: {}, lines: [], pz: [], backup: 0 });
export let S = fresh();
let db;
const open = () => new Promise((r, j) => { const q = indexedDB.open('chess-trainer', 1); q.onupgradeneeded = () => q.result.createObjectStore('kv'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
export async function load() { db = await open(); const v = await new Promise((r, j) => { const q = db.transaction('kv').objectStore('kv').get('s'); q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); }); if (v) S = { ...fresh(), ...v }; if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {}); }
export function save() { return new Promise((r, j) => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(S, 's'); t.oncomplete = r; t.onerror = t.onabort = () => j(t.error); }); }
// Combine a backup with what is already here, keeping the newer progress for each position
export function merge(b) {
  if (!b || b.v !== 1 || !b.games || !b.items) throw new Error('This is not a Chess Trainer backup file.');
  b = { ...fresh(), ...b };
  if (!S.user) { S.user = b.user; }
  if (!Object.keys(S.games).length) { S.mins = b.mins; S.check = b.check; S.level = b.level; }
  let n = 0;
  for (const [k, g] of Object.entries(b.games)) { const o = S.games[k]; if (!o) n++; if (!o || (g.st && !o.st) || (g.rev && !o.rev)) S.games[k] = g; }
  for (const [k, i] of Object.entries(b.items)) if (!S.items[k]) S.items[k] = i;
  for (const [k, r] of Object.entries(b.srs)) if (!S.srs[k] || r.t > S.srs[k].t) S.srs[k] = r;
  const seen = new Set(S.log.map(l => l.t + l.k)); S.log.push(...b.log.filter(l => !seen.has(l.t + l.k))); S.log.sort((x, y) => x.t - y.t);
  for (const [d, x] of Object.entries(b.days)) { const o = S.days[d] || (S.days[d] = { b: {} }); o.game = o.game || x.game; o.done = o.done || x.done; o.mins = o.mins || x.mins; for (const k in x.b) o.b[k] = Math.max(o.b[k] || 0, x.b[k]); }
  const ln = new Set(S.lines.map(l => l.id)); S.lines.push(...b.lines.filter(l => !ln.has(l.id)));
  return n;
}
