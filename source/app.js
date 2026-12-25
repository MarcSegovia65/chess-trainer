import { Chess } from 'chess.js';
import { Board, pieceSvg } from './board.js';
import { analyse } from './engine.js';
import { S, load, save, merge } from './store.js';
import * as K from './core.js';
import LINES from './lines.json';

const $ = (s, r = document) => r.querySelector(s), app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ymd = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAY = 864e5, mmss = s => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.max(0, Math.floor(s)) % 60).padStart(2, '0')}`;
const addDays = n => { const d = new Date(); d.setDate(d.getDate() + n); return ymd(d); };
const monday = () => { const d = new Date(); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return ymd(d); };
let tt; const toast = m => { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(tt); tt = setTimeout(() => { t.hidden = true; }, 3500); };
const persist = () => save().catch(() => toast('Progress could not be saved on this device. Save a backup in Settings.'));
const score = (cp) => Math.abs(cp) >= 9000 ? (cp > 0 ? 'mate for you' : 'mate for your opponent') : (cp > 0 ? '+' : cp < 0 ? '−' : '') + (Math.abs(cp) / 100).toFixed(1);
const G = '#33694a', R = '#b4322a', B = '#1f4f8f';

const BLOCKS = [['mis', 'Your own mistakes', 10, 15], ['eval', 'Evaluation', 5, 10], ['puz', 'New puzzles', 5, 15], ['play', 'Endgame play-out', 5, 10], ['open', 'Opening repair', 5, 10]];
const NAME = Object.fromEntries(BLOCKS.map(b => [b[0], b[1]]));
const STEPS = [1, 3, 7, 21, 60];

/* ---------- choosing positions ---------- */
const allLines = () => [...LINES, ...S.lines];
function pool(k) {
  const t = ymd(), a = k === 'open' ? [...allLines().map(l => ({ ...l, k: 'line', w: 60 })), ...Object.values(S.items).filter(i => i.k === 'open')] : Object.values(S.items).filter(i => i.k === k);
  const due = a.filter(i => S.srs[i.id] && S.srs[i.id].due <= t).sort((x, y) => S.srs[x.id].due < S.srs[y.id].due ? -1 : 1);
  const rank = i => (K.serious(i.sp) ? 1000 : i.k === 'line' ? 1500 : i.sp === 'blitz' ? 100 : 0) + (i.goal === 'draw' ? 5000 : 0) + (i.w || 0) + (k === 'eval' ? +(i.d || '').replace(/-/g, '') % 97 : 0);
  return { due, fresh: a.filter(i => !S.srs[i.id]).sort((x, y) => rank(y) - rank(x)) };
}
function pick(k) {
  const { due, fresh } = pool(k);
  if (k === 'open' && !due.length) { // alternate prepared lines with positions from games
    const ln = fresh.filter(i => i.k === 'line'), gm = fresh.filter(i => i.k !== 'line'), n = S.log.filter(l => l.k === 'open').length;
    return (n % 3 === 2 ? gm[0] || ln[0] : ln[0] || gm[0]);
  }
  return due[0] || fresh[0];
}
function grade(k, id, ok, extra) {
  if (id) { const o = S.srs[id] || { box: 0 }, box = ok ? Math.min(STEPS.length, o.box + 1) : 0; S.srs[id] = { box, due: addDays(ok ? STEPS[box - 1] : 1), t: Date.now() }; }
  S.log.push({ t: Date.now(), k, ok: ok ? 1 : 0, id: id || '', ...extra }); persist();
}

/* ---------- training stage ---------- */
let run = 0, tick;
function stage(flip) {
  app.innerHTML = `<div class="bar"><button id="quit">Stop</button><b id="bn"></b><span class="t" id="tm"></span></div><div class="ask" id="ask" aria-live="polite"></div><div id="bd"></div><div class="acts" id="acts"></div><div class="panel" id="pan"></div>`;
  $('#quit').onclick = () => quitFn(); paintBar(); scrollTo(0, 0);
  const s = { bd: new Board($('#bd'), flip), ask: (b, t = '') => { $('#ask').innerHTML = `<b>${esc(b)}</b><span class="soft">${esc(t)}</span>`; }, pan: h => { $('#pan').innerHTML = h; },
    acts: (...a) => { const e = $('#acts'); if (!e) return; e.innerHTML = ''; for (const [t, f, c] of a) { const b = document.createElement('button'); b.textContent = t; b.className = c || ''; b.onclick = f; e.append(b); } },
    choose: (...a) => new Promise(r => s.acts(...a.map(([t, v, c]) => [t, () => { s.acts(); r(v); }, c]))) };
  return s;
}
let barName = '', barTime = () => '', quitFn = () => {};
function paintBar() { const n = $('#bn'); if (!n) return; n.textContent = barName; const t = barTime(); $('#tm').textContent = t === '' ? '' : mmss(t); $('#tm').classList.toggle('over', t !== '' && t <= 0); }

const from = i => { const g = S.games[i.g]; return g ? `${g.speed[0].toUpperCase() + g.speed.slice(1)} against ${g.side === 'w' ? g.black : g.white}, ${g.date || 'undated'}` : ''; };
const who = f => f.split(' ')[1] === 'w' ? 'White' : 'Black';

async function trainMistake(i, k) {
  const st = stage(i.side === 'b'), no = Math.floor(i.ply / 2) + 1; let first = null, tries = 0;
  for (;;) {
    st.pan(''); st.bd.set(i.fen, { last: i.last }); st.ask(`${who(i.fen)} to move. Find a better move than you played.`, `${from(i)}, move ${no}${i.left != null ? `. You had ${mmss(i.left)} left${i.spent != null ? ` and used ${mmss(i.spent)}` : ''}` : ''}.`);
    const p = [st.bd.ask()]; if (tries) p.push(st.choose(['Show the answer', 'show'])); else st.acts();
    const m = await Promise.race(p); let reply = null;
    st.acts();
    if (m === 'show') { if (first === null) first = false; return answer(null, null, null); }
    if (S.check && !new Chess(m.fen).isGameOver()) {
      st.ask('Before you play it: what is their best reply?', 'Look at checks, captures and threats, then play the reply on the board.');
      const r = await Promise.race([st.bd.ask(), st.choose(['Nothing dangerous', 'none'], ['Take my move back', 'back'])]);
      if (r === 'back') continue; reply = r === 'none' ? 'none' : r.uci;
    }
    st.ask('Checking your move…'); st.acts();
    const c = new Chess(m.fen), over = c.isGameOver(), a = over ? { cp: c.isCheckmate() ? (i.side === 'w' ? 9999 : -9999) : 0, pv: [] } : await analyse(m.fen, 250000);
    const cp = (i.side === 'w' ? 1 : -1) * a.cp, ok = m.uci === i.best || K.wp(i.cp) - K.wp(cp) < 6;
    if (first === null) first = ok; tries++;
    if (ok) return answer(m, a, reply, cp);
    st.bd.set(m.fen, { last: m.uci, arrows: a.pv[0] ? [[a.pv[0], R]] : [] });
    st.ask(`${m.san} is not good enough.`, m.uci === i.played ? 'This is the move you played in the game.' : '');
    st.pan(`<p>It runs into <span class="line">${esc(K.sanLine(m.fen, a.pv, 5))}</span>. ${cp <= -9000 ? 'That is a forced mate for your opponent.' : i.cp >= 9000 ? `You had a forced mate, and now you are at ${score(cp)}.` : `You go from ${score(i.cp)} to ${score(cp)}.`}</p>`);
    if (await st.choose(['Try again', 1, 'go'], ['Show the answer', 0]) === 0) return answer(null, null, null);
  }
  async function answer(m, a, reply, cp) {
    const best = K.sanOf(i.fen, i.best);
    if (!m) st.bd.set(i.fen, { last: i.last, arrows: [[i.best, G], [i.played, R]] });
    else st.bd.set(m.fen, { last: m.uci, arrows: a.pv[0] ? [[a.pv[0], B]] : [] });
    st.ask(m ? (first ? `Correct: ${m.san}` : `Yes, ${m.san} works.`) : `The best move was ${best}.`, m && m.uci !== i.best ? `Stockfish's first choice is ${best}. Yours is good too.` : '');
    let h = '';
    if (m && reply && a.pv[0]) { const e = K.sanOf(m.fen, a.pv[0]); h += reply === 'none' ? `<p>Their best reply is ${esc(e)}. ${/[x+#]/.test(e) ? '<span class="bad">It is a check or capture, so it belonged in your check.</span>' : 'You were right that nothing was forcing.'}</p>` : reply === a.pv[0] ? `<p class="ok">You also found their best reply, ${esc(e)}.</p>` : `<p>You expected ${esc(K.sanOf(m.fen, reply))}. Stockfish prefers ${esc(e)}.</p>`; }
    h += `<p>Best line: <span class="line">${esc(K.sanLine(i.fen, i.pv, 7))}</span></p><p>In the game you played <b>${esc(K.sanOf(i.fen, i.played))}</b>. ${esc(i.why)}${i.rp && i.rp[0] ? ` The answer was <span class="line">${esc(K.sanLine(new ChessAfter(i.fen, i.played).fen, i.rp, 5))}</span>` : ''}</p>`;
    st.pan(h); grade(k, i.id, first); await st.choose(['Next', 1, 'go']); return first;
  }
}
function ChessAfter(fen, u) { const c = new Chess(fen); c.move(K.toMove(u)); this.fen = c.fen(); }

const BANDS = ['Losing', 'Worse', 'Equal', 'Better', 'Winning'], band = c => c >= 250 ? 4 : c >= 80 ? 3 : c > -80 ? 2 : c > -250 ? 1 : 0;
async function trainEval(i) {
  const st = stage(i.side === 'b'); st.bd.set(i.fen, { last: i.last });
  st.ask(`You are ${i.side === 'w' ? 'White' : 'Black'}, to move. How do you stand?`, 'No engine yet. Decide first, then compare.');
  let v = null, why = null;
  st.pan(`<div class="seg" id="v">${BANDS.map((b, n) => `<button data-n="${n}" aria-pressed="false">${b}</button>`).join('')}</div><label>Main reason</label><div class="seg" id="w">${['King safety', 'Activity', 'Pawns', 'Material'].map(b => `<button data-n="${b}" aria-pressed="false">${b}</button>`).join('')}</div><label for="pl">Your plan and candidate moves</label><textarea id="pl" rows="2"></textarea>`);
  const plan = await new Promise(r => { const chk = () => { $('#acts button').disabled = v === null || !why; }; st.acts(['Compare with Stockfish', () => r($('#pl').value.trim()), 'go']); chk();
    for (const id of ['v', 'w']) $('#' + id).onclick = e => { const b = e.target.closest('button'); if (!b) return; $('#' + id).querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); if (id === 'v') v = +b.dataset.n; else why = b.dataset.n; chk(); }; });
  st.acts(); st.ask('Stockfish is thinking…');
  const a = await analyse(i.fen, 700000), cp = (i.side === 'w' ? 1 : -1) * a.cp, real = band(cp), d = Math.abs(real - v), m = K.material(i.fen, i.side);
  st.bd.arrows(a.pv[0] ? [[a.pv[0], G]] : []);
  st.ask(d === 0 ? `Right: ${BANDS[real].toLowerCase()}, ${score(cp)}.` : `Stockfish says ${BANDS[real].toLowerCase()}, ${score(cp)}.`, d === 0 ? '' : `You said ${BANDS[v].toLowerCase()}, ${d === 1 ? 'one step away' : d + ' steps away'}.`);
  st.pan(`<p>Its plan: <span class="line">${esc(K.sanLine(i.fen, a.pv, 8))}</span></p>${plan ? `<p>Yours: ${esc(plan)}</p>` : ''}<p>Material is ${m === 0 ? 'level' : m > 0 ? `${m} up for you` : `${-m} down for you`}. You chose ${why.toLowerCase()} as the main reason. Does Stockfish's line support that?</p><p class="soft small">${esc(from(i))}, move ${Math.floor(i.ply / 2) + 1}</p>`);
  grade('eval', i.id, d === 0, { d }); await st.choose(['Next', 1, 'go']); return d === 0;
}

/* puzzles */
async function fetchPuzzle() {
  const r = await fetch('https://lichess.org/api/puzzle/next?difficulty=' + S.level, { headers: { Accept: 'application/json' } }); if (!r.ok) throw new Error('Lichess answered ' + r.status);
  const j = await r.json(), c = new Chess(); let last = '';
  for (const s of j.game.pgn.trim().split(/\s+/)) { const m = c.move(s); last = m.from + m.to; }
  return { id: j.puzzle.id, fen: c.fen(), last, sol: j.puzzle.solution, rating: j.puzzle.rating, themes: j.puzzle.themes };
}
let filling = null;
function fillPuzzles(n = 5) { return filling || (filling = (async () => { try { while (S.pz.length < n) { const p = await fetchPuzzle(); if (S.pz.some(x => x.id === p.id) || S.log.some(l => l.id === 'z' + p.id)) { await new Promise(r => setTimeout(r, 1500)); continue; } S.pz.push(p); persist(); await new Promise(r => setTimeout(r, 800)); } } catch {} finally { filling = null; } })()); }
async function trainPuzzle() {
  if (!S.pz.length) { try { S.pz.push(await fetchPuzzle()); } catch {} }
  const p = S.pz.shift(); fillPuzzles();
  if (!p) { const t = pick('tac'); return t ? trainTactic(t) : null; }
  const side = p.fen.split(' ')[1], st = stage(side === 'b'); st.bd.set(p.fen, { last: p.last });
  const t0 = await think(st, p.fen);
  let fen = p.fen, ok = true;
  for (let n = 0; n < p.sol.length; n += 2) {
    st.ask('Play your line.', n ? 'Good. Keep going.' : ''); const m = await st.bd.ask();
    if (m.uci !== p.sol[n] && !new Chess(m.fen).isCheckmate()) { ok = false; st.bd.set(fen, { arrows: [[p.sol[n], G], [m.uci, R]] }); break; }
    fen = m.fen; if (m.uci !== p.sol[n]) break;
    if (p.sol[n + 1]) { await new Promise(r => setTimeout(r, 350)); const c = new Chess(fen); c.move(K.toMove(p.sol[n + 1])); fen = c.fen(); st.bd.set(fen, { last: p.sol[n + 1] }); }
  }
  st.ask(ok ? `Solved in ${mmss(t0)} of thinking.` : 'Not this time.', `Puzzle rating ${p.rating}`);
  st.pan(`<p>Solution: <span class="line">${esc(K.sanLine(p.fen, p.sol, 20))}</span></p><p class="soft small">Lichess puzzle ${esc(p.id)}</p>`);
  grade('puz', '', ok, { id: 'z' + p.id, r: p.rating, s: Math.round(t0) }); await st.choose(['Next', 1, 'go']); return ok;
}
async function think(st, fen) { st.ask(`${who(fen)} to play and win.`, 'Work out the whole line before you touch a piece.'); const t = Date.now(); await st.choose(['I have my line', 1, 'go']); return (Date.now() - t) / 1000; }
async function trainTactic(i) {
  const st = stage(i.side === 'b'); st.bd.set(i.fen, { last: i.last }); const s = await think(st, i.fen);
  st.ask('Play your first move.'); const m = await st.bd.ask(); st.ask('Checking your move…');
  const a = new Chess(m.fen).isCheckmate() ? { cp: i.side === 'w' ? 9999 : -9999 } : await analyse(m.fen, 250000), ok = m.uci === i.best || K.wp(i.cp) - K.wp((i.side === 'w' ? 1 : -1) * a.cp) < 6;
  st.bd.set(i.fen, { last: i.last, arrows: ok ? [[m.uci, G]] : [[i.best, G], [m.uci, R]] });
  st.ask(ok ? `Correct: ${m.san}` : `${m.san} misses it.`, 'A chance your opponent gave you in a game.');
  st.pan(`<p>Best line: <span class="line">${esc(K.sanLine(i.fen, i.pv, 7))}</span></p><p class="soft small">${esc(from(i))}. New puzzles need an internet connection.</p>`);
  grade('puz', i.id, ok, { s: Math.round(s) }); await st.choose(['Next', 1, 'go']); return ok;
}

/* play-out */
async function trainPlay(i) {
  const st = stage(i.side === 'b'), s = i.side === 'w' ? 1 : -1, win = i.goal === 'win'; let fen = i.fen, last = i.last, prev = s * i.cp * s, pv = null, n = 0, up = 0, down = 0, worst = null, end = null, stop = false;
  st.ask(win ? 'You were winning here. Win it.' : 'This endgame is level. Hold it, or win it.', from(i) + `, move ${Math.floor(i.ply / 2) + 1}`);
  st.bd.set(fen, { last });
  for (;;) {
    st.acts(['Finish here', () => { stop = true; fin(null); }]); let fin; const f = new Promise(r => { fin = r; });
    const m = await Promise.race([st.bd.ask(), f]); if (stop || !m) break;
    n++; const c = new Chess(m.fen);
    if (c.isGameOver()) { end = c.isCheckmate() ? 1 : 0; fen = m.fen; break; }
    st.ask('Stockfish is thinking…'); st.acts();
    const a = await analyse(m.fen, 220000), now = s * a.cp, drop = K.wp(prev) - K.wp(now);
    if (drop > 8 && (!worst || drop > worst.drop)) worst = { drop, fen, uci: m.uci, san: m.san, better: pv && pv[1], cp: now, was: prev };
    prev = now; pv = a.pv; c.move(K.toMove(a.pv[0])); fen = c.fen(); last = a.pv[0]; st.bd.set(fen, { last });
    st.ask(`Stockfish played ${K.sanOf(m.fen, a.pv[0])}.`, win ? 'Win it.' : `Hold it, or win it. Move ${n} of 30.`);
    if (c.isGameOver()) { end = c.isCheckmate() ? -1 : 0; break; }
    up = now >= 900 ? up + 1 : 0; down = now <= -500 ? down + 1 : 0;
    if (up >= 3) { end = 1; break; } if (down >= 2) { end = -1; break; } if (!win && n >= 30 && now > -150) { end = 0; break; }
  }
  if (end === null) { if (!n) { return 'skip'; } end = prev >= 300 ? (win ? .5 : 1) : prev > -150 ? 0 : -1; }
  const ok = win ? end === 1 : end >= 0;
  st.ask(end === 1 ? 'Won. That is the point you were missing.' : end === .5 ? 'Still winning, but not finished.' : end === 0 ? (win ? 'It slipped to a draw.' : 'Held.') : 'This one got away.', worst ? `The turning point was ${worst.san}.` : 'You made no serious mistakes.');
  if (worst) { st.bd.set(worst.fen, { arrows: [...(worst.better ? [[worst.better, G]] : []), [worst.uci, R]] }); st.pan(`<p>${esc(worst.san)} took you from ${score(worst.was)} to ${score(worst.cp)}.${worst.better ? ` Stockfish expected ${esc(K.sanOf(worst.fen, worst.better))}.` : ''}</p>`); }
  else st.pan('');
  grade('play', i.id, ok); await st.choose(['Next', 1, 'go']); return ok;
}

/* opening lines */
async function trainLine(l) {
  const mv = l.moves.split(' '), st = stage(l.side === 'b'), isNew = !S.srs[l.id]; let miss = 0;
  for (const guided of isNew ? [true, false] : [false]) {
    const c = new Chess(); let last;
    for (let n = 0; n < mv.length; n++) {
      if (c.turn() !== l.side) { await new Promise(r => setTimeout(r, n ? 380 : 100)); const m = c.move(mv[n]); last = m.from + m.to; st.bd.set(c.fen(), { last }); continue; }
      const want = new Chess(c.fen()).move(mv[n]), fen = c.fen(), num = Math.floor(n / 2) + 1; let bad = false;
      st.ask(guided ? `Play ${num}${l.side === 'b' ? '...' : '. '}${want.san}` : 'What do you play here?', l.name + (guided ? '. First time through, follow the arrow.' : '.'));
      for (;;) {
        st.bd.set(fen, { last, arrows: guided || bad ? [[K.uci(want), G]] : [] }); const m = await st.bd.ask();
        if (m.uci === K.uci(want)) break;
        if (!guided && !bad) miss++; bad = true; st.ask(`The move here is ${want.san}.`, `You played ${m.san}. Play ${want.san} to go on.`);
      }
      c.move(mv[n]); last = K.uci(want); st.bd.set(c.fen(), { last });
    }
    if (guided) { st.ask('Now the same line from memory.'); await st.choose(['Start', 1, 'go']); }
  }
  st.ask(miss ? `${miss} ${miss === 1 ? 'move' : 'moves'} to remember.` : 'You know this line.', l.name);
  st.pan(`<p class="line">${esc(K.sanLine(new Chess().fen(), sanToUci(mv), 60))}</p>`);
  grade('open', l.id, !miss); await st.choose(['Next', 1, 'go']); return !miss;
}
const sanToUci = mv => { const c = new Chess(); return mv.map(s => K.uci(c.move(s))); };

async function one(k) {
  if (k === 'puz') return trainPuzzle();
  const i = pick(k); if (!i) return null;
  if (k === 'mis') return trainMistake(i, 'mis'); if (k === 'eval') return trainEval(i); if (k === 'play') return trainPlay(i);
  return i.k === 'line' ? trainLine(i) : trainMistake(i, 'open');
}
function fail(e) { const p = $('#pan'); if (p) p.innerHTML = `<p class="bad">${esc(e.message || e)}</p>`; else toast(e.message || String(e)); }
function enter(name) { app.classList.add('train'); $('#nav').hidden = true; barName = name; }
function leave(to) { run++; clearInterval(tick); app.classList.remove('train'); $('#nav').hidden = false; barTime = () => ''; persist(); go(to); }

async function practise(k) {
  const me = ++run; enter(NAME[k]); barTime = () => ''; quitFn = () => leave('practise');
  try { for (;;) { const r = await one(k); if (me !== run) return; if (r === null) { leave('practise'); toast('Nothing left here today.'); return; } if (r === 'skip') return leave('practise'); } } catch (e) { fail(e); }
}
const today = () => { const d = ymd(); return S.days[d] || (S.days[d] = { mins: S.mins, b: {} }); };
const goal = (b, day) => (day.mins === 60 ? b[3] : b[2]) * 60;
async function session() {
  const me = ++run, day = today(); day.mins = S.mins; fillPuzzles();
  quitFn = () => leave('today'); let kk = null; clearInterval(tick);
  tick = setInterval(() => { if (document.visibilityState !== 'visible' || !kk) return; day.b[kk] = (day.b[kk] || 0) + 1; if (day.b[kk] % 15 === 0) persist(); paintBar(); }, 1000);
  try {
    for (const b of BLOCKS) {
      const g = goal(b, day); if ((day.b[b[0]] || 0) >= g) continue;
      kk = b[0]; enter(b[1]); barTime = () => g - (day.b[b[0]] || 0);
      while ((day.b[b[0]] || 0) < g) { const r = await one(b[0]); if (me !== run) return; if (r === null || r === 'skip') { day.b[b[0]] = g; if (r === null) toast(`${b[1]}: nothing left today.`); } }
    }
    day.done = true; leave('today'); toast('Session complete.');
  } catch (e) { clearInterval(tick); fail(e); }
}

/* ---------- weekly game review ---------- */
let busy = null;
async function analyseGame(g, onP) {
  const { fens: F } = K.fens(g), an = [];
  for (let i = 0; i < F.length; i++) { const c = new Chess(F[i]); an.push(c.isGameOver() ? { cp: c.isCheckmate() ? (c.turn() === 'w' ? -10000 : 10000) : 0, pv: [] } : await analyse(F[i], 120000, true)); onP && onP((i + 1) / F.length); }
  const x = K.extract(g, an); g.st = x.st; g.sw = x.swings; for (const i of x.items) S.items[i.id] = i; await persist(); return x;
}
async function analyseMany(list) {
  if (busy) return; busy = { n: 0, of: list.length, p: 0 }; let lock; try { lock = await navigator.wakeLock.request('screen'); } catch {}
  try { for (const g of list) { if (busy.stop) break; await analyseGame(g, p => { busy.p = p; const e = $('#an'); if (e) { e.style.width = (busy.n + p) / busy.of * 100 + '%'; $('#ant').textContent = `Analysing game ${busy.n + 1} of ${busy.of}. Keep the app open.`; } }); busy.n++; } toast('Analysis finished.'); } catch (e) { toast(e.message); }
  if (lock) lock.release().catch(() => {}); busy = null; if (cur === 'games') go('games');
}
async function review(g) {
  const me = ++run; enter('Your analysis'); barTime = () => ''; quitFn = () => leave('games');
  const { fens: F, ms } = K.fens(g), st = stage(g.side === 'b'), marks = g.marks || []; let i = 0;
  const show = () => { st.bd.set(F[i], { last: i ? K.uci(ms[i - 1]) : '' }); st.ask(i ? `${Math.ceil(i / 2)}${i % 2 ? '. ' : '... '}${ms[i - 1].san}` : 'Play through the game. Where did it turn?', i ? (marks.some(m => m.ply === i - 1) ? 'You marked this move.' : 'Mark any move where the game changed.') : `${g.white} against ${g.black}, ${g.res}`);
    st.acts(['Back', () => { i = Math.max(0, i - 1); show(); }], ['Forward', () => { i = Math.min(ms.length, i + 1); show(); }, 'go'], ['Mark this move', () => { if (i && !marks.some(m => m.ply === i - 1)) { marks.push({ ply: i - 1, why: $('#wy').value.trim() }); $('#wy').value = ''; g.marks = marks; persist(); list(); show(); } }], ['Check with Stockfish', check]); };
  const list = () => { const e = $('#mk'); e.innerHTML = marks.length ? marks.map((m, n) => `<li><div><b>${Math.floor(m.ply / 2) + 1}${m.ply % 2 ? '... ' : '. '}${esc(ms[m.ply].san)}</b> ${esc(m.why)}</div><button class="link" data-n="${n}">Remove</button></li>`).join('') : '<li class="soft">No moves marked yet.</li>'; e.onclick = v => { const b = v.target.closest('button'); if (b) { marks.splice(+b.dataset.n, 1); g.marks = marks; persist(); list(); show(); } }; };
  st.pan('<label for="wy">Why did it turn here?</label><input type="text" id="wy" placeholder="I missed the rook lift"><ul class="list" id="mk"></ul>'); list(); show();
  async function check() {
    if (!marks.length) { toast('Mark at least one move first.'); return; }
    st.acts(); st.ask('Stockfish is checking the game…', 'Keep the app open.'); st.pan('<div class="prog"><i id="rp" style="width:0"></i></div>');
    try {
      if (!g.sw) await analyseGame(g, p => { const e = $('#rp'); if (e) e.style.width = p * 100 + '%'; }); if (me !== run) return;
      g.rev = g.rev || ymd(); const hit = w => marks.some(m => Math.abs(m.ply - w.ply) <= 1), found = g.sw.filter(hit).length; g.hit = found; persist();
      const add = Object.values(S.items).filter(x => x.g === g.id).length;
      st.ask(g.sw.length ? `You found ${found} of ${g.sw.length} turning points.` : 'Stockfish found no big turning points.', `${add} positions from this game are now in your training.`);
      st.pan(`<ul class="list">${g.sw.map((w, n) => `<li><div><b>${Math.floor(w.ply / 2) + 1}${w.ply % 2 ? '... ' : '. '}${esc(w.san)}</b> ${w.mine ? 'was your mistake' : 'was their mistake'}. Better: ${esc(w.best)}.<br><span class="${hit(w) ? 'ok' : 'bad'}">${hit(w) ? 'You marked it' : 'You missed it'}</span></div><button data-n="${n}">Show</button></li>`).join('')}</ul>`);
      $('#pan').onclick = e => { const b = e.target.closest('button'); if (!b) return; const w = g.sw[+b.dataset.n], c = new Chess(F[w.ply]); let u = []; try { u = [[K.uci(c.move(w.best)), G]]; } catch {} st.bd.set(F[w.ply], { arrows: [...u, [K.uci(ms[w.ply]), R]] }); scrollTo({ top: 0 }); };
      st.acts(['Done', () => leave('today'), 'go']);
    } catch (e) { fail(e); }
  }
}

/* ---------- screens ---------- */
let cur = 'today';
const TABS = [['today', 'Today'], ['games', 'Games'], ['practise', 'Practise'], ['progress', 'Progress'], ['settings', 'Settings']];
function go(t) { cur = t; $('#nav').innerHTML = '<div>' + TABS.map(([k, n]) => `<button data-t="${k}"${k === t ? ' aria-current="page"' : ''}>${n}</button>`).join('') + '</div>'; SCREENS[t](); scrollTo(0, 0); }
$('#nav').onclick = e => { const b = e.target.closest('button'); if (b) go(b.dataset.t); };
const reviewed = () => Object.values(S.games).filter(g => g.rev && g.rev >= monday()).sort((a, b) => a.rev < b.rev ? -1 : 1);

const SCREENS = {
  today() {
    const has = Object.keys(S.games).length, day = S.days[ymd()] || { b: {} }, m = S.mins, trained = Object.values(S.days).filter(d => d.done || d.game).length, sq = trained % 8, w = reviewed(), started = Object.keys(day.b).length;
    const fin = day.done && BLOCKS.every(b => (day.b[b[0]] || 0) >= (m === 60 ? b[3] : b[2]) * 60);
    app.innerHTML = `<h1>${new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}</h1>
    <div class="march" role="img" aria-label="${trained} training days">${[...Array(8)].map((_, i) => `<i>${i === sq ? pieceSvg('P') : i === 7 ? '<span style="opacity:.28">' + pieceSvg('Q') + '</span>' : ''}</i>`).join('')}</div>
    <p class="soft small">${trained >= 8 ? `${Math.floor(trained / 8)} ${trained < 16 ? 'queen' : 'queens'} so far. ` : ''}Each training day moves the pawn one square. ${8 - sq} to go.</p>
    ${has ? '' : '<div class="note"><b>Start with your games.</b><p>Restore a backup in Settings, or import from Lichess in Games.</p><button id="toG">Import games</button></div>'}
    <h2>Daily session</h2><div class="seg" id="mins"><button data-m="30" aria-pressed="${m === 30}">30 minutes</button><button data-m="60" aria-pressed="${m === 60}">60 minutes</button></div>
    <table class="sheet" style="margin:12px 0"><tr><th>Block</th><th class="n">Positions</th><th class="n">Minutes</th></tr>${BLOCKS.map(b => { const g = m === 60 ? b[3] : b[2], d = Math.floor((day.b[b[0]] || 0) / 60), ok = (day.b[b[0]] || 0) >= g * 60; return `<tr class="${ok ? 'done' : ''}"><td>${b[1]}</td><td class="n">${b[0] !== 'puz' && pool(b[0]).due.length ? pool(b[0]).due.length + ' due' : 'new'}</td><td class="n">${ok ? 'done' : `${d ? d + ' of ' : ''}${g}`}</td></tr>`; }).join('')}</table>
    <button class="go wide" id="st" ${fin ? 'disabled' : ''}>${fin ? 'Done for today' : started ? 'Continue session' : 'Start session'}</button>
    ${day.game ? '<p class="ok">Today counts as a rapid game day.</p>' : '<button class="link" id="gm">I am playing a 15+10 game today instead</button>'}
    <h2>Rapid games this week</h2><div class="boxes" role="img" aria-label="${w.length} of 2 reviewed">${[0, 1].map(i => `<span class="${w[i] ? 'on' : ''}">${w[i] ? { 1: '1', 0: '0', .5: '½' }[K.points(w[i])] ?? '•' : ''}</span>`).join('')}</div>
    ${w.length >= 2 ? `<p>Both reviewed. You found ${w.reduce((a, g) => a + (g.hit || 0), 0)} of ${w.reduce((a, g) => a + (g.sw || []).length, 0)} turning points and made ${w.reduce((a, g) => a + (g.st ? g.st.big : 0), 0)} big mistakes.</p>` : `<p>${w.length} of 2 reviewed. Play a game, analyse it yourself, then check it.</p>`}<button id="rv">Review a rapid game</button>`;
    $('#mins').onclick = e => { const b = e.target.closest('button'); if (b) { S.mins = +b.dataset.m; persist(); go('today'); } };
    $('#st').onclick = session; $('#rv').onclick = () => go('games'); if ($('#toG')) $('#toG').onclick = () => go('games');
    if ($('#gm')) $('#gm').onclick = () => { today().game = true; persist(); go('games'); toast('Play your game, then import it here.'); };
  },
  games() {
    const all = Object.values(S.games).sort((a, b) => (a.date + a.time) < (b.date + b.time) ? 1 : -1), rapid = all.filter(g => K.serious(g.speed) && !g.rev), wait = all.filter(g => !g.st && !K.serious(g.speed)), nr = rapid.filter(g => !g.st);
    app.innerHTML = `<h1>Games</h1><label for="u">Lichess username</label><input type="text" id="u" value="${esc(S.user)}" autocapitalize="off" autocorrect="off" spellcheck="false">
    <label for="sp">Which games</label><select id="sp"><option value="rapid,classical">Rapid and classical</option><option value="blitz">Blitz</option><option value="bullet">Bullet</option><option value="rapid,classical,blitz,bullet">All speeds</option></select>
    <button class="go wide" id="im" style="margin-top:12px">Import latest games</button>
    <details style="margin-top:8px"><summary style="padding:10px 0;font-weight:600">Add a PGN, such as a FIDE game</summary><input type="file" id="pf" accept=".pgn,.txt,application/x-chess-pgn,text/plain"><label for="pt">Or paste it</label><textarea id="pt" rows="4"></textarea><label for="ps">If your username is not in it, you played</label><select id="ps"><option value="w">White</option><option value="b">Black</option></select><button id="pa" style="margin-top:12px">Add games</button></details>
    ${busy ? `<div class="note"><p id="ant">Analysing…</p><div class="prog"><i id="an" style="width:${(busy.n + busy.p) / busy.of * 100}%"></i></div><button class="link" id="sa">Stop after this game</button></div>` : wait.length ? `<div class="note"><b>${wait.length} blitz or bullet ${wait.length === 1 ? 'game is' : 'games are'} waiting for Stockfish.</b><p>Keep the app open while it works.</p><button id="ga">Analyse them</button></div>` : ''}
    <h2>Review a rapid game</h2><p>Mark where you think it turned. Then compare with Stockfish.</p>
    ${rapid.length ? `<ul class="list">${[...nr, ...rapid.filter(g => g.st)].slice(0, 12).map(li).join('')}</ul>${nr.length > 2 && !busy ? '<button class="link" id="sk">Analyse all new rapid games without my notes</button>' : ''}` : '<p class="soft">No rapid games waiting. Import your latest one above.</p>'}
    <p class="soft small">${all.length} games stored, ${all.filter(g => g.st).length} analysed.</p>`;
    function li(g) { return `<li><div><b>${esc(g.side === 'w' ? g.black : g.white)}</b><br><span class="soft small">${{ 1: 'Won', 0: 'Lost', .5: 'Drew' }[K.points(g)] ?? 'Unfinished'} as ${g.side === 'w' ? 'White' : 'Black'}, ${esc(g.date || 'undated')}${g.st ? '' : ', new'}</span></div><button data-g="${esc(g.id)}">Review</button></li>`; }
    app.querySelectorAll('[data-g]').forEach(b => { b.onclick = () => { if (busy) return toast('Wait until the analysis finishes.'); review(S.games[b.dataset.g]); }; });
    if ($('#ga')) $('#ga').onclick = () => { analyseMany(wait); go('games'); }; if ($('#sk')) $('#sk').onclick = () => { analyseMany(nr); go('games'); }; if ($('#sa')) $('#sa').onclick = () => { busy.stop = true; toast('Stopping after this game.'); };
    $('#im').onclick = async () => {
      const u = $('#u').value.trim(); if (!u) return toast('Enter your Lichess username.'); S.user = u; const b = $('#im'), sp = $('#sp').value; b.disabled = true; b.textContent = 'Importing…';
      try {
        const last = all.filter(g => g.site && sp.split(',').includes(g.speed)).map(g => Date.parse(`${g.date}T${g.time || '00:00:00'}Z`)).filter(Boolean).sort((a, b) => b - a)[0];
        const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(u)}?max=${last ? 100 : 30}${last ? '&since=' + (last + 1000) : ''}&perfType=${encodeURIComponent(sp)}&clocks=true&evals=false&opening=false`, { headers: { Accept: 'application/x-chess-pgn' } });
        if (r.status === 404) throw new Error(`Lichess has no player called ${u}.`); if (r.status === 429) throw new Error('Lichess is busy. Wait a minute and try again.'); if (!r.ok) throw new Error('Lichess could not send the games. Try again later.');
        addPgn(await r.text(), null, true);
      } catch (e) { toast(e instanceof TypeError ? 'No connection to Lichess. Check your internet and try again.' : e.message); go('games'); }
    };
    $('#pa').onclick = async () => { const f = $('#pf').files[0], t = f ? await f.text() : $('#pt').value; if (!t.trim()) return toast('Choose a file or paste a PGN.'); addPgn(t, $('#ps').value); };
  },
  practise() {
    app.innerHTML = `<h1>Practise</h1><p>Train one skill for as long as you like.</p><ul class="list">${BLOCKS.map(([k, n]) => { const p = pool(k); return `<li><div><b>${n}</b><br><span class="soft small">${k === 'puz' ? 'From Lichess, at your level' : `${p.due.length} due, ${p.fresh.length} new`}</span></div><button data-k="${k}">Practise</button></li>`; }).join('')}</ul>
    <h2>Your opening lines</h2><p>${LINES.filter(l => l.side === 'b').length} lines for Black against 1.d4, 1.c4 and 1.Nf3, all with ...d5, ...e6 and ...Nf6. ${LINES.filter(l => l.side === 'w').length} Scotch lines for White.</p>
    <details><summary style="padding:10px 0;font-weight:600">Add your own line</summary><label for="ln">Name</label><input type="text" id="ln"><label for="lm">Moves from move 1</label><textarea id="lm" rows="3" placeholder="1. e4 e6 2. d4 d5 3. Nc3 Nf6"></textarea><label for="ls">You play</label><select id="ls"><option value="w">White</option><option value="b">Black</option></select><button id="la" style="margin-top:12px">Add line</button></details>
    ${S.lines.length ? `<ul class="list">${S.lines.map((l, n) => `<li><div>${esc(l.name)}</div><button class="link" data-l="${n}">Remove</button></li>`).join('')}</ul>` : ''}`;
    app.querySelectorAll('[data-k]').forEach(b => { b.onclick = () => practise(b.dataset.k); }); app.querySelectorAll('[data-l]').forEach(b => { b.onclick = () => { S.lines.splice(+b.dataset.l, 1); persist(); go('practise'); }; });
    $('#la').onclick = () => { try { const c = new Chess(); c.loadPgn($('#lm').value); const m = c.history(); if (m.length < 4) throw 0; S.lines.push({ id: 'U' + Date.now(), side: $('#ls').value, name: $('#ln').value.trim() || 'My line', moves: m.join(' ') }); persist(); go('practise'); toast('Line added.'); } catch { toast('The moves could not be read. Check them from move 1.'); } };
  },
  progress() {
    const f = SCREENS.f || 'rapid', gs = Object.values(S.games).filter(g => g.st && g.date && (f === 'rapid' ? K.serious(g.speed) : g.speed === f)), by = {}; for (const g of gs) (by[g.date.slice(0, 7)] ||= []).push(g);
    const row = (n, a) => { const p = a.map(K.points).filter(x => x !== null), mv = a.reduce((s, g) => s + g.st.n, 0), up = a.filter(g => g.st.max >= 300), lv = a.filter(g => g.st.eg === 'level'); return `<tr><td>${n}</td><td class="n">${a.length}</td><td class="n">${p.length ? Math.round(100 * p.reduce((x, y) => x + y, 0) / p.length) + '%' : ''}</td><td class="n">${mv ? (100 * a.reduce((s, g) => s + g.st.big, 0) / mv).toFixed(1) : ''}</td><td class="n">${up.length ? `${up.filter(g => K.points(g) === 1).length}/${up.length}` : ''}</td><td class="n">${lv.length ? `${lv.reduce((s, g) => s + (K.points(g) || 0), 0)}/${lv.length}` : ''}</td></tr>`; };
    const since = Date.now() - 30 * DAY, lg = S.log.filter(l => l.t > since);
    app.innerHTML = `<h1>Progress</h1><p>Rapid is the measure that counts.</p><div class="seg" id="f">${[['rapid', 'Rapid'], ['blitz', 'Blitz'], ['bullet', 'Bullet']].map(([k, n]) => `<button data-k="${k}" aria-pressed="${k === f}">${n}</button>`).join('')}</div>
    ${gs.length ? `<div class="scroll"><table class="sheet tight" style="margin-top:14px"><tr><th>Month</th><th class="n">Games</th><th class="n">Score</th><th class="n">Big<br>mistakes</th><th class="n">Wins<br>from +3</th><th class="n">Level<br>endgames</th></tr>${Object.keys(by).sort().reverse().slice(0, 12).map(m => row(new Date(m + '-15').toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }), by[m])).join('')}${row('<b>All</b>', gs)}</table></div><p class="soft small">Big mistakes are per 100 of your moves, so lower is better. Level endgames shows points scored out of games.</p>` : '<p class="soft">No analysed games at this speed yet.</p>'}
    <h2>Training, last 30 days</h2>${lg.length ? `<table class="sheet"><tr><th>Skill</th><th class="n">Done</th><th class="n">Right first time</th></tr>${BLOCKS.map(([k, n]) => { const a = lg.filter(l => l.k === k); return a.length ? `<tr><td>${n}</td><td class="n">${a.length}</td><td class="n">${Math.round(100 * a.reduce((s, l) => s + l.ok, 0) / a.length)}%</td></tr>` : ''; }).join('')}</table>` : '<p class="soft">Finish a training position to see results here.</p>'}`;
    $('#f').onclick = e => { const b = e.target.closest('button'); if (b) { SCREENS.f = b.dataset.k; go('progress'); } };
  },
  settings() {
    app.innerHTML = `<h1>Settings</h1><label>Ask for the opponent's reply before each move</label><div class="seg" id="ck"><button data-v="1" aria-pressed="${S.check}">On</button><button data-v="" aria-pressed="${!S.check}">Off</button></div>
    <label for="lv">Puzzle level</label><select id="lv">${[['normal', 'Around 1500'], ['harder', 'Around 1800'], ['hardest', 'Around 2100']].map(([k, n]) => `<option value="${k}"${S.level === k ? ' selected' : ''}>${n}</option>`).join('')}</select>
    <h2>Backup</h2><p>Your training is stored only on this device. Save a backup every week, and use it to move progress to another device.</p><p class="soft small">${S.backup ? 'Last saved ' + new Date(S.backup).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) : 'No backup saved from this device yet'}.</p><button class="go wide" id="bk">Save backup</button>
    <label for="rs">Restore a backup</label><input type="file" id="rs" accept=".json,application/json"><p class="soft small">Restoring adds to what is here. It does not delete anything.</p>
    <h2>About</h2><p class="small">Analysis by Stockfish 19 (lite), running on this device. Games and puzzles come from Lichess. This app is free software under the GNU GPL v3; see LICENSE.txt and README.md in its files.</p>`;
    $('#ck').onclick = e => { const b = e.target.closest('button'); if (b) { S.check = !!b.dataset.v; persist(); go('settings'); } }; $('#lv').onchange = e => { S.level = e.target.value; S.pz = []; persist(); };
    $('#bk').onclick = async () => { const f = new File([JSON.stringify({ ...S, pz: [] })], `chess-trainer-backup-${ymd()}.json`, { type: 'application/json' }); try { if (navigator.canShare && navigator.canShare({ files: [f] }) && matchMedia('(pointer:coarse)').matches) await navigator.share({ files: [f] }); else { const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = f.name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); } S.backup = Date.now(); persist(); go('settings'); toast('Backup saved.'); } catch (e) { if (e.name !== 'AbortError') toast('The backup could not be saved. Try again.'); } };
    $('#rs').onchange = async e => { const f = e.target.files[0]; if (!f) return; try { const n = merge(JSON.parse(await f.text())); await persist(); go('today'); toast(`Backup restored. ${n} games added.`); } catch (x) { toast(x instanceof SyntaxError ? 'This is not a Chess Trainer backup file.' : x.message); } };
  },
};
function addPgn(t, hint, site) {
  let n = 0, dup = 0, bad = 0; for (const p of K.splitPgn(t)) { const g = K.parseGame(p, S.user, hint); if (g.skip || g.needSide) { bad++; continue; } if (S.games[g.id]) { dup++; continue; } if (site || /lichess/.test(p)) g.site = 1; S.games[g.id] = g; n++; }
  persist(); go('games'); toast(n ? `${n} ${n === 1 ? 'game' : 'games'} added.${bad ? ` ${bad} skipped.` : ''}` : dup ? 'You already have these games.' : bad ? 'These games could not be used. They need the normal starting position and at least 5 moves.' : 'No new games found.');
}

(async () => {
  try { await load(); } catch { toast('This browser is not saving data. Turn off private browsing.'); }
  go('today'); if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
