import { Chess } from 'chess.js';
import P from './pieces.json';
export const pieceSvg = c => `<svg viewBox="0 0 45 45" aria-hidden="true">${P[c]}</svg>`;
const FN = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export class Board {
  constructor(el, flip) { this.el = el; el.className = 'board'; this.flip = flip; this.arr = []; this.on = null; this.sel = null; this.bind(); }
  set(fen, o = {}) { this.fen = fen; this.last = o.last; this.arr = o.arrows || []; this.sel = null; this.on = null; this.draw(); }
  arrows(a) { this.arr = a; this.draw(); }
  // resolves with {from,to,promotion,san,uci,fen}
  ask() { return new Promise(r => { this.on = r; this.draw(); }); }
  name(i) { const f = i % 8, r = i >> 3; return this.flip ? 'hgfedcba'[f] + (r + 1) : 'abcdefgh'[f] + (8 - r); }
  draw() {
    const c = this.c = new Chess(this.fen), t = c.turn(), mv = this.sel ? c.moves({ square: this.sel, verbose: true }) : [];
    let s = '';
    for (let i = 0; i < 64; i++) {
      const n = this.name(i), p = c.get(n), f = i % 8, r = i >> 3, cl = ['sq'];
      if ((f + r) % 2) cl.push('d');
      if (this.last && (this.last.slice(0, 2) === n || this.last.slice(2, 4) === n)) cl.push('last');
      if (this.sel === n) cl.push('sel');
      if (p && p.type === 'k' && p.color === t && c.inCheck()) cl.push('chk');
      const m = mv.find(x => x.to === n); if (m) cl.push('to', m.captured ? 'cap' : '');
      s += `<div class="${cl.join(' ')}" data-s="${n}"${p ? ` aria-label="${n} ${p.color === 'w' ? 'white' : 'black'} ${FN[p.type]}"` : ''}>${f ? '' : `<small class="r">${n[1]}</small>`}${r === 7 ? `<small class="f">${n[0]}</small>` : ''}${p ? pieceSvg(p.color === 'w' ? p.type.toUpperCase() : p.type) : ''}</div>`;
    }
    const xy = q => { let x = q.charCodeAt(0) - 97, y = 8 - +q[1]; if (this.flip) { x = 7 - x; y = 7 - y; } return [x + .5, y + .5]; };
    if (this.arr.length) s += `<svg class="arrows" viewBox="0 0 8 8">${this.arr.map(([u, col]) => { const [x, y] = xy(u.slice(0, 2)), [a, b] = xy(u.slice(2, 4)), L = Math.hypot(a - x, b - y), dx = (a - x) / L, dy = (b - y) / L, ex = a - dx * .38, ey = b - dy * .38; return `<g fill="${col}" stroke="${col}" opacity=".85"><line x1="${x}" y1="${y}" x2="${ex}" y2="${ey}" stroke-width=".16"/><path stroke="none" d="M${a - dx * .05} ${b - dy * .05}L${ex - dy * .24} ${ey + dx * .24}L${ex + dy * .24} ${ey - dx * .24}Z"/></g>`; }).join('')}</svg>`;
    this.el.innerHTML = s;
  }
  at(e) { const r = this.el.getBoundingClientRect(), f = Math.floor((e.clientX - r.left) / r.width * 8), k = Math.floor((e.clientY - r.top) / r.height * 8); return f < 0 || f > 7 || k < 0 || k > 7 ? null : this.name(k * 8 + f); }
  bind() {
    let d = null;
    this.el.addEventListener('pointerdown', e => {
      if (!this.on || e.target.closest('.promo')) return; e.preventDefault();
      const q = this.at(e); if (!q) return;
      if (this.sel && this.sel !== q && this.c.moves({ square: this.sel, verbose: true }).some(m => m.to === q)) { this.try(this.sel, q); return; }
      const p = this.c.get(q), was = this.sel;
      if (p && p.color === this.c.turn()) { this.sel = q; this.draw(); d = { q, x: e.clientX, y: e.clientY, was, node: this.el.querySelector(`[data-s=${q}] > svg`) }; try { this.el.setPointerCapture(e.pointerId); } catch {} }
      else { this.sel = null; this.draw(); }
    });
    this.el.addEventListener('pointermove', e => { if (!d) return; const x = e.clientX - d.x, y = e.clientY - d.y; if (!d.m && Math.hypot(x, y) < 8) return; d.m = 1; d.node.classList.add('drag'); d.node.parentNode.style.zIndex = 4; d.node.style.transform = `translate(${x}px,${y}px) scale(1.25)`; });
    const up = e => { if (!d) return; const o = d; d = null; const q = e.type === 'pointercancel' ? null : this.at(e); if (o.m && q && q !== o.q && this.c.moves({ square: o.q, verbose: true }).some(m => m.to === q)) return this.try(o.q, q); if (!o.m && o.was === o.q) this.sel = null; this.draw(); };
    this.el.addEventListener('pointerup', up); this.el.addEventListener('pointercancel', up);
  }
  async try(from, to) {
    const p = this.c.get(from); let promotion;
    if (p.type === 'p' && /[18]/.test(to[1])) promotion = await this.promo(p.color);
    const c = new Chess(this.fen), m = c.move({ from, to, promotion }), f = this.on;
    this.set(c.fen(), { last: from + to }); f && f({ san: m.san, uci: from + to + (promotion || ''), fen: c.fen(), captured: m.captured });
  }
  promo(col) { return new Promise(r => { const e = document.createElement('div'); e.className = 'promo'; e.innerHTML = '<div>' + ['q', 'r', 'b', 'n'].map(x => `<button data-p="${x}" aria-label="${FN[x]}">${pieceSvg(col === 'w' ? x.toUpperCase() : x)}</button>`).join('') + '</div>'; this.el.append(e); e.onclick = v => { const b = v.target.closest('button'); if (b) r(b.dataset.p); }; }); }
}
