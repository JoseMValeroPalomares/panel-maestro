import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cargar } from './cargar.mjs';

const { Grafo3D } = cargar('static/js/grafo-3d.js');
const nodos = Array.from({ length: 1500 }, (_, i) => ({ id: 'n' + i, group: 'Grupo ' + i % 12 }));

for (const modo of ['galaxia', 'cerebro']) {
  test(modo + ' conserva el volumen y cada posición aunque cambie el orden de entrada', () => {
    const puntos = Grafo3D.distribuir(modo, nodos);
    const inverso = Grafo3D.distribuir(modo, [...nodos].reverse());
    assert.equal(puntos.size, nodos.length);
    assert.deepEqual(puntos, inverso);
    for (const eje of [0, 1, 2]) {
      const valores = [...puntos.values()].map(p => p[eje]);
      assert.ok(Math.max(...valores) - Math.min(...valores) > 0.15);
    }
    assert.equal(new Set([...puntos.values()].map(String)).size, nodos.length);
  });
}

// Un mapa como el de verdad: una categoría que ocupa medio grafo, con subcategorías, y otras pequeñas
function mapa() {
  const nodos = [], enlaces = [];
  const cuantas = { Física: [6, 18], Biología: [4, 9], Química: [1, 8], Arte: [1, 5], Historia: [1, 5] };
  for (const [g, [subs, notas]] of Object.entries(cuantas)) {
    nodos.push({ id: 'cat:' + g, group: g, type: 'category', depth: 0 });
    for (let s = 0; s < subs; s++) {
      nodos.push({ id: `cat:${g}/${s}`, group: g, type: 'category', depth: 1 });
      enlaces.push({ from: 'cat:' + g, to: `cat:${g}/${s}`, type: 'category' });
      for (let n = 0; n < notas; n++) {
        nodos.push({ id: `${g}-${s}-${n}`, group: g, type: 'note' });
        enlaces.push({ from: `cat:${g}/${s}`, to: `${g}-${s}-${n}`, type: 'category' });
      }
    }
  }
  return { nodos, enlaces };
}
const lejos = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

for (const modo of ['galaxia', 'cerebro']) {
  test(modo + ': notas repartidas por igual y cada categoría en su trozo', () => {
    const { nodos: todos, enlaces } = mapa();
    const p = Grafo3D.distribuir(modo, todos, enlaces);
    assert.equal(p.size, todos.length);
    const cercana = todos.map((n) => todos.filter((o) => o !== n && (modo === 'galaxia' || p.get(o.id)[0] * p.get(n.id)[0] > 0)).map((o) => ({ o, d: lejos(p.get(n.id), p.get(o.id)) })).sort((a, b) => a.d - b.d)[0]);
    const d = cercana.map((c) => c.d).sort((a, b) => a - b);
    assert.ok(d[0] > 0.25 * d[d.length >> 1], 'ninguna amontonada');
    assert.ok(d.at(-1) < 3 * d[d.length >> 1], 'ninguna aislada');
    const suyas = todos.filter((n, i) => cercana[i].o.group === n.group).length;
    assert.ok(suyas > todos.length * 0.85, `${suyas} de ${todos.length} junto a las de su categoría`);
  });
}

test('Cerebro llena los dos hemisferios, también con una sola categoría', () => {
  const lados = (p) => [-1, 1].map((l) => [...p.values()].filter((x) => Math.sign(x[0]) === l).length);
  const { nodos: todos, enlaces } = mapa();
  for (const p of [Grafo3D.distribuir('cerebro', todos, enlaces), Grafo3D.distribuir('cerebro', nodos),
    Grafo3D.distribuir('cerebro', nodos.slice(0, 40).map((n) => ({ ...n, group: 'Única' })))]) {
    const [a, b] = lados(p);
    assert.ok(Math.min(a, b) > 0.38 * (a + b), `${a} y ${b}`);
  }
});

test('Con muy pocas notas también hay figura', () => {
  for (const modo of ['galaxia', 'cerebro']) for (const n of [1, 2, 3, 5]) {
    const p = Grafo3D.distribuir(modo, nodos.slice(0, n));
    assert.equal(p.size, n);
    assert.ok([...p.values()].flat().every(Number.isFinite));
  }
});
