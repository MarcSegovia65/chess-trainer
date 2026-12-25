let w, cur = null; const q = [];
function start() {
  w = new Worker('stockfish-19-lite-single.js');
  w.onmessage = e => {
    const l = typeof e.data === 'string' ? e.data : '';
    if (!cur) return;
    if (l.startsWith('info') && / pv /.test(l) && !/bound/.test(l)) {
      const m = /score (cp|mate) (-?\d+)/.exec(l); if (!m) return;
      const v = m[1] === 'cp' ? +m[2] : (+m[2] > 0 ? 10000 - +m[2] : -10000 - +m[2]);
      cur.r = { cp: cur.fen.split(' ')[1] === 'w' ? v : -v, pv: l.split(' pv ')[1].trim().split(' ') };
    } else if (l.startsWith('bestmove')) { const c = cur; cur = null; const b = l.split(' ')[1]; c.res({ cp: 0, pv: b && b !== '(none)' ? [b] : [], ...(c.r || {}) }); pump(); }
  };
  w.onerror = () => { const all = cur ? [cur, ...q] : [...q]; q.length = 0; cur = null; w = null; all.forEach(c => c.rej(new Error('Stockfish could not start. Close the app and open it again.'))); };
  w.postMessage('uci'); w.postMessage('setoption name Hash value 32');
}
function pump() { if (cur || !q.length) return; if (!w) start(); cur = q.shift(); w.postMessage('position fen ' + cur.fen); w.postMessage('go nodes ' + cur.nodes); }
// cp is always from White's side
export function analyse(fen, nodes = 120000, low) { return new Promise((res, rej) => { const j = { fen, nodes, res, rej, low }; const i = low ? -1 : q.findIndex(x => x.low); i < 0 ? q.push(j) : q.splice(i, 0, j); pump(); }); }
