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
      assert.ok(Math.max(...valores) > 0.05 && Math.min(...valores) < -0.05);
    }
    assert.equal(new Set([...puntos.values()].map(String)).size, nodos.length);
  });
}

test('Cerebro agrupa ideas por hemisferio y aprovecha ambos con una sola categoría', () => {
  const puntos = Grafo3D.distribuir('cerebro', nodos);
  assert.ok(puntos.get('n0')[0] < 0 && puntos.get('n12')[0] < 0 && puntos.get('n1')[0] > 0);
  const juntos = Grafo3D.distribuir('cerebro', nodos.slice(0, 5).map(n => ({...n, group: 'Única'})));
  assert.equal(new Set([...juntos.values()].map(p => Math.sign(p[0]))).size, 2);
});

test('Tareas mantiene cada grupo alrededor de su centro al girar y al reordenar', () => {
  const centros = Array.from({ length: 12 }, (_, i) => ({ id: 'g' + i, group: 'Grupo ' + i, type: 'category' }));
  const todos = [...centros, ...nodos];
  const puntos = Grafo3D.distribuir('tareas', todos);
  assert.deepEqual(puntos, Grafo3D.distribuir('tareas', todos.reverse()));
  assert.equal(new Set([...puntos.values()].map(String)).size, todos.length);
  for (const [i, n] of nodos.entries()) {
    const centro = puntos.get('g' + i % centros.length);
    assert.ok(Math.hypot(...puntos.get(n.id).map((v, j) => v - centro[j])) < 0.65);
  }
});
