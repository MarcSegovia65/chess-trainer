import { Chess } from 'chess.js';
const V = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const clampCp = c => Math.max(-1500, Math.min(1500, c));
export const wp = c => 100 / (1 + Math.exp(-0.00368208 * clampCp(c)));
export const uci = m => m.from + m.to + (m.promotion || '');
export const toMove = u => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
export function material(fen, side) { let s = 0; for (const c of fen.split(' ')[0]) { const v = V[c.toLowerCase()]; if (v) s += v * ((c === c.toUpperCase()) === (side === 'w') ? 1 : -1); } return s; }
export function pieces(fen) { let s = 0; for (const c of fen.split(' ')[0]) { const l = c.toLowerCase(); if (V[l] && l !== 'p') s += V[l]; } return s; }
export function sanLine(fen, pv, n = 6) {
  const c = new Chess(fen), out = [];
  for (const u of (pv || []).slice(0, n)) {
    const no = c.fen().split(' ')[5], t = c.turn();
    let m; try { m = c.move(toMove(u)); } catch { break; }
    out.push((t === 'w' ? no + '. ' : out.length ? '' : no + '... ') + m.san);
  }
  return out.join(' ');
}
export function sanOf(fen, u) { try { return new Chess(fen).move(toMove(u)).san; } catch { return u; } }
const quiet = m => !m.captured && !m.promotion && !/[+#]/.test(m.san);
export function speedOf(h) {
  const e = (h.Event || '').toLowerCase();
  for (const s of ['bullet', 'blitz', 'rapid', 'classical', 'correspondence']) if (e.includes(s)) return s === 'correspondence' ? 'classical' : s;
  const m = /^(\d+)(?:\+(\d+))?$/.exec(h.TimeControl || '');
  if (!m) return 'classical';
  const t = +m[1] + 40 * (+m[2] || 0);
  return t < 180 ? 'bullet' : t < 480 ? 'blitz' : t < 1500 ? 'rapid' : 'classical';
}
export const splitPgn = t => t.replace(/\r/g, '').split(/\n(?=\[Event )/).map(s => s.trim()).filter(Boolean);
function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }
// Returns a game, or {skip:reason}, or {needSide:true}
export function parseGame(pgn, user, sideHint) {
  const h = {}; pgn.replace(/^\[(\w+) "(.*)"\]\s*$/gm, (_, k, v) => { h[k] = v; });
  if (h.FEN || (h.Variant && h.Variant !== 'Standard')) return { skip: 'not a normal starting position' };
  const c = new Chess();
  try { c.loadPgn(pgn); } catch (e) { return { skip: 'the moves could not be read' }; }
  const mv = c.history();
  if (mv.length < 10) return { skip: 'fewer than 5 moves' };
  const u = (user || '').toLowerCase();
  let side = u && (h.White || '').toLowerCase() === u ? 'w' : u && (h.Black || '').toLowerCase() === u ? 'b' : sideHint;
  if (!side) return { needSide: true, white: h.White, black: h.Black };
  const clk = [...pgn.matchAll(/\[%clk (\d+):(\d+):(\d+)/g)].map(m => +m[1] * 3600 + +m[2] * 60 + +m[3]);
  const id = h.GameId || (/lichess\.org\/(?:game\/)?(\w{8})/.exec(h.Site || '') || [])[1] || 'g' + hash(mv.join(' ') + h.Date + h.White);
  const date = (h.UTCDate || h.Date || '').replace(/\./g, '-');
  return { id, side, white: h.White || '?', black: h.Black || '?', res: h.Result || '*', date: /^\d{4}-\d\d-\d\d$/.test(date) ? date : '', time: h.UTCTime || '', speed: speedOf(h), tc: h.TimeControl || '', term: h.Termination || '', mv: mv.join(' '), clk: clk.length >= mv.length - 1 ? clk : undefined };
}
export function points(g) { return g.res.includes('/') ? 0.5 : (g.res === '1-0') === (g.side === 'w') && g.res !== '*' ? 1 : g.res === '*' ? null : 0; }
export function fens(g) { const c = new Chess(), out = [c.fen()], ms = []; for (const s of g.mv.split(' ')) { const m = c.move(s); ms.push(m); out.push(c.fen()); } return { fens: out, ms }; }
export const serious = s => s === 'rapid' || s === 'classical';
const phaseOf = (fen, i) => pieces(fen) <= 26 ? 'endgame' : i < 24 ? 'opening' : 'middlegame';
const mat5 = (fen, pv, n, side) => { const c = new Chess(fen); for (const u of (pv || []).slice(0, n)) { try { c.move(toMove(u)); } catch { break; } } return material(c.fen(), side); };

// an: [{cp (White's view), pv:[uci]}] for every position of the game, including the last
export function extract(g, an) {
  const { fens: F, ms } = fens(g), s = g.side === 'w' ? 1 : -1, cps = an.map(a => s * a.cp), n = ms.length, pt = points(g);
  const items = [], ser = serious(g.speed), src = { g: g.id, sp: g.speed, d: g.date };
  const add = (k, i, x) => items.push({ id: `${g.id}-${k}-${i}`, k, ply: i, fen: F[i], side: g.side, ...src, ...x });
  const st = { n: 0, big: 0, ph: {}, max: -9999, eg: null, m12: cps[Math.min(24, n)] };
  let egAt = -1; const swings = [];
  for (let i = 0; i < n; i++) {
    st.max = Math.max(st.max, Math.min(cps[i], cps[i + 1]));
    const ph = phaseOf(F[i], i), mine = F[i].split(' ')[1] === g.side;
    if (ph === 'endgame' && egAt < 0) { egAt = i; st.eg = cps[i] >= 150 ? 'win' : cps[i] <= -150 ? 'lose' : 'level'; }
    const drop = (mine ? 1 : -1) * (wp(cps[i]) - wp(cps[i + 1])), best = an[i].pv && an[i].pv[0], u = uci(ms[i]);
    if (drop >= 12) swings.push({ ply: i, drop: Math.round(drop), mine, san: ms[i].san, best: best ? sanOf(F[i], best) : '' });
    if (!mine) {
      const b = an[i + 1].pv && an[i + 1].pv[0], j = i + 1;
      if (drop >= 25 && cps[j] >= 150 && j < n && b && mat5(F[j], an[j].pv, 5, g.side) - material(F[j], g.side) >= 2 && new Chess(F[j]).moves().length > 1)
        add('tac', j, { best: b, pv: an[j].pv.slice(0, 7), cp: cps[j], w: drop, last: u });
      continue;
    }
    st.n++;
    if (drop >= 19.5) { st.big++; st.ph[ph] = (st.ph[ph] || 0) + 1; }
    if (!best || best === u || cps[i] < -600 || cps[i + 1] > 500) continue;
    const early = i < 24;
    if (drop >= (early ? 10 : ser ? 15 : 20)) {
      const rp = an[i + 1].pv || [], r0 = rp[0] ? sanOf(F[i + 1], rp[0]) : '';
      const lost = material(F[i], g.side) - mat5(F[i + 1], rp, 5, g.side);
      const why = cps[i + 1] <= -9000 ? 'It allowed a forced mate.' : cps[i] >= 9000 ? 'You had a forced mate.' : lost >= 2 ? 'It lost material.' : mat5(F[i], an[i].pv, 6, g.side) - material(F[i], g.side) >= 2 ? 'You could have won material.' : 'It gave away your position without losing material at once.';
      add(early && drop < 25 ? 'open' : 'mis', i, { played: u, best, pv: an[i].pv.slice(0, 7), rp: rp.slice(0, 5), cp: cps[i], aft: cps[i + 1], w: drop, ph, why, last: i ? uci(ms[i - 1]) : '', left: g.clk && g.clk[i], spent: g.clk && i > 1 && g.clk[i - 2] != null ? Math.max(0, g.clk[i - 2] - g.clk[i] + (+(g.tc.split('+')[1] || 0))) : undefined });
    }
  }
  // Quiet positions for evaluation: one level, one not
  const cand = [];
  for (let i = 16; i < n - 1; i++) {
    if (F[i].split(' ')[1] !== g.side || Math.abs(cps[i]) > 600 || !an[i].pv || !an[i].pv[0] || !quiet(ms[i - 1])) continue;
    const c = new Chess(F[i]); if (c.inCheck()) continue;
    if (quiet(c.move(toMove(an[i].pv[0])))) cand.push(i);
  }
  const lev = cand.filter(i => Math.abs(cps[i]) < 80), non = cand.filter(i => Math.abs(cps[i]) >= 80), odd = parseInt(hash(g.id), 36) % 2;
  const pick = a => a.length && add('eval', a[parseInt(hash(g.id + a.length), 36) % a.length], {});
  if (ser) { pick(lev); pick(non); } else pick(odd ? (non.length ? non : lev) : (lev.length ? lev : non));
  for (const it of items) if (it.k === 'eval') { it.cp = cps[it.ply]; it.last = uci(ms[it.ply - 1]); it.w = 0; }
  if (egAt >= 0 && pt !== 1 && pt !== null) {
    const i = F[egAt].split(' ')[1] === g.side ? egAt : egAt + 1;
    if (i < n && Math.abs(cps[i]) < 150) add('play', i, { goal: 'draw', cp: cps[i], w: 100, last: uci(ms[i - 1]) });
  }
  if (pt !== 1 && pt !== null) for (let i = n - 1; i > 0; i--) if (cps[i] >= 300 && F[i].split(' ')[1] === g.side) { add('play', i, { goal: 'win', cp: cps[i], w: 50, last: uci(ms[i - 1]) }); break; }
  swings.sort((a, b) => b.drop - a.drop);
  return { items, st, swings: swings.slice(0, 4) };
}
