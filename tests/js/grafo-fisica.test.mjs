import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cargar } from './cargar.mjs';

const { GrafoFisica: F } = cargar('static/js/grafo-fisica.js');

function mapa() {
  const nodos = [], enlaces = [];
  let k = 0;
  const nodo = (id, grupo, categoria) => { k++; nodos.push({ id, grupo, categoria, x: 900 * Math.cos(k * 2.4), y: 900 * Math.sin(k * 2.4), hw: categoria ? 70 : 60, y0: 16, y1: categoria ? 16 : 46 }); };
  for (const g of ['A', 'B', 'C']) {
    nodo(g, g, true);
    for (let s = 0; s < 3; s++) {
      nodo(`${g}${s}`, g, true); enlaces.push({ from: g, to: `${g}${s}`, type: 'category' });
      for (let n = 0; n < 6; n++) { nodo(`${g}${s}n${n}`, g, false); enlaces.push({ from: `${g}${s}`, to: `${g}${s}n${n}`, type: 'category' }); }
    }
  }
  enlaces.push({ from: 'A0n0', to: 'B0n0', type: 'auto' }, { from: 'A0n1', to: 'A1n1', type: 'auto' });
  return { nodos, enlaces, de: (id) => nodos.find((n) => n.id === id) };
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function pisadas(nodos) {
  let n = 0;
  nodos.forEach((a, i) => nodos.slice(i + 1).forEach((b) => { const s = F.solape(a, b); if (s && Math.abs(s.x + s.y) > 10) n++; }));
  return n;
}

test('simular: cada nota junto a su categoría, sin pisarse, los grupos aparte y siempre igual', () => {
  const m = mapa(), otra = mapa();
  const fijo = m.de('C0'); fijo.fijo = true; otra.de('C0').fijo = true;
  const antes = [fijo.x, fijo.y];
  for (const x of [m, otra]) { const s = F.simular(x.nodos, x.enlaces); let v = 0; while (s.paso() && ++v < 900); assert.ok(v < 900); }
  assert.deepEqual([fijo.x, fijo.y], antes);
  assert.deepEqual(m.nodos.map((n) => [n.x, n.y]), otra.nodos.map((n) => [n.x, n.y]));
  assert.equal(pisadas(m.nodos), 0);
  for (const e of m.enlaces) if (e.type === 'category' && e.from !== 'C0' && !m.de(e.to).categoria) assert.ok(dist(m.de(e.from), m.de(e.to)) < 330, e.to);
  // la nota más cercana a cada una es de su misma categoría raíz casi siempre
  const buenas = m.nodos.filter((n) => m.nodos.filter((o) => o !== n).sort((a, b) => dist(n, a) - dist(n, b))[0].grupo === n.grupo);
  assert.ok(buenas.length >= m.nodos.length * 0.9);
});

test('arrastre: la categoría se lleva lo suyo, la enlazada vuelve y lo que estorba se aparta', () => {
  const m = mapa();
  const s = F.simular(m.nodos, m.enlaces); let v = 0; while (s.paso() && ++v < 900);
  const casa = new Map(m.nodos.map((n) => [n.id, [n.x, n.y]])), a0 = m.de('A0'), destino = m.de('B1');
  const a = F.arrastre(m.nodos, m.enlaces, 'A0');
  assert.ok(a.suyos.has('A0n3') && !a.suyos.has('A1'));
  const fx = destino.x + 20, fy = destino.y;
  for (let i = 1; i <= 20; i++) { a.llevar(casa.get('A0')[0] + (fx - casa.get('A0')[0]) * i / 20, casa.get('A0')[1] + (fy - casa.get('A0')[1]) * i / 20); a.paso(); }
  a.soltar();
  for (v = 0; a.paso() && v < 400; v++);
  a.fin();
  assert.ok(Math.hypot(a0.x - fx, a0.y - fy) < 1e-6);  // lo que se suelta se queda donde se suelta
  const [cx, cy] = casa.get('A0');
  assert.ok(Math.hypot(m.de('A0n3').x - casa.get('A0n3')[0] - (fx - cx), m.de('A0n3').y - casa.get('A0n3')[1] - (fy - cy)) < 220);
  const pisa = F.solape(a0, destino);
  assert.ok(!pisa || Math.abs(pisa.x + pisa.y) < 8);  // 8 = el hueco: se rozan como mucho
  const lejos = m.de('A2n2');
  assert.ok(Math.hypot(lejos.x - casa.get('A2n2')[0], lejos.y - casa.get('A2n2')[1]) < 120);  // el resto del mapa sigue en su sitio
});
