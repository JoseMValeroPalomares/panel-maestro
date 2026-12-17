// Lápiz perfecto · figuras (static/js/trazos.js): lo dibujado con pulso se reconoce y lo que no es nada se deja en paz.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { azar, densa, elipse, poligono, pulso } from './apoyo/mano.mjs';
import { cargarRapido } from './cargar.mjs';

const { Trazos: T } = cargarRapido('static/js/trazos.js');
const CUANTOS = 120;
// Dibuja lo mismo muchas veces, cada una con su pulso, y cuenta qué sale
function contar(dibujar, opts) {
  const c = {};
  for (let i = 0; i < CUANTOS; i++) {
    const r = azar(i * 97 + 5);
    r.s = r.u() < 0.5;                                        // en un sentido o en el otro
    const f = T.figura(dibujar(r), opts), k = !f ? 'nada' : f.tipo !== 'linea' ? f.tipo : `${f.recta ? 'recta' : 'curva'}${f.ini ? '<' : ''}${f.fin ? '>' : ''}`;
    c[k] = (c[k] || 0) + 1;
  }
  return c;
}
const parte = (c, k) => (c[k] || 0) / CUANTOS;
const reg = (n, salto = 1) => Array.from({ length: n }, (_, i) => [100 * Math.sin((i * salto * 2 * Math.PI) / n), -100 * Math.cos((i * salto * 2 * Math.PI) / n)]);
const caja = (w, h) => [[0, 0], [w, 0], [w, h], [0, h]];
const punta = (r, e, a, s, k) => [e[0] - Math.cos(a + s * r.entre(0.4, 0.8)) * k, e[1] - Math.sin(a + s * r.entre(0.4, 0.8)) * k];

const SI = {
  ellipse: [(r) => { const s = r.entre(20, 150); return [pulso(elipse(0, 0, s, s * r.entre(0.4, 1.1), r), r)]; }, 0.92],
  rect: [(r) => [pulso(poligono(caja(r.entre(60, 300), r.entre(50, 200)), r), r)], 0.95],
  diamond: [(r) => { const w = r.entre(60, 250), h = w * r.entre(0.5, 1.3); return [pulso(poligono([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]], r), r)]; }, 0.95],
  triangle: [(r) => { const w = r.entre(60, 250); return [pulso(poligono(T.puntosTriangulo(w, w * r.entre(0.6, 1.2), r.de(['n', 's', 'e', 'w']), r.de([0.5, 0.5, 0, 1])), r), r)]; }, 0.9],
  recta: [(r) => { const a = r.entre(0, 6.28), L = r.entre(40, 400); return [pulso(densa([[0, 0], [Math.cos(a) * L, Math.sin(a) * L]]), r, { amp: 0.012 })]; }, 0.97],
};
for (const [tipo, [dibujar, min]] of Object.entries(SI)) test(`${tipo}: se reconoce con cualquier pulso`, () => { const c = contar(dibujar); assert.ok(parte(c, tipo) >= min, JSON.stringify(c)); });

test('rectángulo dibujado en cuatro trazos', () => {
  const c = contar((r) => { const v = caja(r.entre(60, 300), r.entre(50, 200)); return v.map((a, i) => { const b = v[(i + 1) % 4], j = () => r.n(5); return pulso(densa([[a[0] + j(), a[1] + j()], [b[0] + j(), b[1] + j()]]), r, { giro: 1 }); }); });
  assert.ok(parte(c, 'rect') >= 0.93, JSON.stringify(c));
});

test('flechas de uno, dos y tres trazos', () => {
  const eje = (r) => { const a = r.entre(0, 6.28), L = r.entre(90, 400); return { a, e: [Math.cos(a) * L, Math.sin(a) * L], k: r.entre(14, 34) }; };
  const uno = contar((r) => { const { a, e, k } = eje(r), b = (s) => punta(r, e, a, s, k); return [pulso(densa(r.u() < 0.5 ? [[0, 0], e, b(1), e, b(-1)] : [[0, 0], e, b(1), b(-1)]), r, { amp: 0.008 })]; });
  const dos = contar((r) => { const { a, e, k } = eje(r); return [pulso(densa([[0, 0], e]), r, { amp: 0.01 }), pulso(densa([punta(r, e, a, 1, k), [e[0] + r.n(4), e[1] + r.n(4)], punta(r, e, a, -1, k)]), r)]; });
  const tres = contar((r) => { const { a, e, k } = eje(r), m = () => [e[0] + r.n(3), e[1] + r.n(3)]; return [pulso(densa([[0, 0], e]), r, { amp: 0.01 }), pulso(densa([punta(r, e, a, 1, k), m()]), r), pulso(densa([punta(r, e, a, -1, k), m()]), r)]; });
  for (const c of [uno, dos, tres]) assert.ok(parte(c, 'recta>') >= 0.88, JSON.stringify([uno, dos, tres]));
});

const NO = {
  estrella: () => reg(5, 2), pentágono: () => reg(5), 'rectángulo muy girado': () => caja(200, 90).map(([x, y]) => [x * 0.8 - y * 0.6, x * 0.6 + y * 0.8]),
};
for (const [nombre, v] of Object.entries(NO)) test(`${nombre}: se deja como está`, () => { const c = contar((r) => [pulso(poligono(v(), r), r)]); assert.ok(parte(c, 'nada') >= 0.9, JSON.stringify(c)); });

test('las letras no pasan por figuras', () => {
  const L = {
    A: [[[0, 100], [35, 0], [70, 100]], [[14, 62], [58, 60]]], T: [[[0, 0], [70, 0]], [[35, 0], [35, 100]]], Y: [[[0, 0], [30, 45], [60, 0]], [[30, 45], [30, 100]]],
    X: [[[0, 0], [70, 90]], [[70, 0], [0, 90]]], H: [[[0, 0], [0, 90]], [[60, 0], [60, 90]], [[0, 45], [60, 45]]], E: [[[50, 0], [0, 0], [0, 90], [50, 90]], [[0, 45], [40, 45]]],
  };
  for (const [l, t] of Object.entries(L)) { const c = contar((r) => t.map((q) => pulso(densa(q), r))); assert.ok(parte(c, 'nada') >= 0.97, `${l}: ${JSON.stringify(c)}`); }
});

test('medidas: el círculo queda redondo, el triángulo apunta a su lado y la línea casi recta se endereza', () => {
  const r = azar(3), c = T.figura([pulso(elipse(200, 150, 80, 76, r), r)]);
  assert.equal(c.w, c.h);
  assert.ok(Math.abs(c.x + c.w / 2 - 200) < 8 && Math.abs(c.w - 156) < 14, JSON.stringify(c));
  for (const dir of ['n', 'e', 's', 'w']) assert.equal(T.figura([pulso(poligono(T.puntosTriangulo(160, 150, dir), r), r)]).dir, dir);
  const [a, b] = T.enderezar([0, 0], [200, 9]);
  assert.equal(a[1], b[1]);
  assert.deepEqual(T.enderezar([0, 0], [200, 80]), [[0, 0], [200, 80]], 'una inclinada a propósito se respeta');
});

test('el zoom no cambia lo que se reconoce', () => {
  const dibujar = (k) => { const r = azar(11); return pulso(elipse(0, 0, 80, 60, r), r).map(([x, y]) => [x * k, y * k]); };
  for (const k of [0.1, 1, 10]) assert.equal(T.figura([dibujar(k)], { px: 1 / k }).tipo, 'ellipse');
  assert.equal(T.figura([dibujar(0.05)], { px: 1 }), null, 'demasiado pequeño en pantalla');
});
