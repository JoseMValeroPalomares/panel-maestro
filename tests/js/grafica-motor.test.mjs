// Motor de las gráficas (static/js/grafica-motor.js): escritura natural, tipos de línea, deslizadores, muestreo.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cargarRapido } from './cargar.mjs';

const { GraficaMotor: G } = cargarRapido('static/js/grafica-motor.js');
const cerca = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) < tol, `${a} ≉ ${b}`);
const uno = (texto, extra = []) => G.programa([texto, ...extra]).entradas[0];
const y = (texto, x, extra) => { const e = uno(texto, extra); assert.ok(e.f, `${texto}: ${e.error || e.tipo}`); return e.f(x); };

test('escritura natural: implícita, funciones sin paréntesis, potencias, raíces, valor absoluto', () => {
  cerca(y('y = 2x^2 - 3', 2), 5);
  cerca(y('2x(x+1)', 3), 24);
  cerca(y('(x+1)(x-1)', 3), 8);
  cerca(y('sen x', Math.PI / 2), 1);
  cerca(y('sin 2x', Math.PI / 4), 1);  // sin(2x), no sin(2)·x
  cerca(y('sin x cos x', 1), Math.sin(1) * Math.cos(1));  // sin(x)·cos(x)
  cerca(y('sin^2 x + cos^2 x', 0.7), 1);
  cerca(y('√x', 9), 3);
  cerca(y('√(x+7)', 9), 4);
  cerca(y('|x - 3|', 1), 2);
  cerca(y('x²', 4), 16);
  cerca(y('2πx', 1), 2 * Math.PI);
  cerca(y('e^x', 1), Math.E);
  cerca(y('e^{2x}', 1), Math.E ** 2);
  cerca(y('2^-x', 1), 0.5);
  cerca(y('-x^2', 3), -9);
  cerca(y('xsin x', Math.PI / 2), Math.PI / 2);
  cerca(y('raiz(x)', 16), 4);
  cerca(y('log_2 x', 8), 3);
  cerca(y('ln x', Math.E), 1);
  cerca(y('x!', 5), 120);
  cerca(y('x^(1/3)', -8), -2);  // raíz impar de un negativo
  cerca(y('2,5x', 2), 5);  // coma decimal fuera de paréntesis
});

test('tipos de línea', () => {
  const tipos = (ts) => G.programa(ts).entradas.map((e) => e.tipo);
  assert.deepEqual(
    tipos(['y = x', 'x = y^2', 'x^2 + y^2 = 4', 'y > x^2', 'x <= 2', 'x^2 + y^2 < 9', 'r = 2θ', '(cos t, sin t)', '(1, 2)',
      '[(1, 2), (3, 4)]', 'a = 3', 'f(x) = x^2', '2^10', 'sin x', '']),
    ['explicita', 'xdey', 'implicita', 'region-y', 'region-x', 'region', 'polar', 'parametrica', 'punto', 'puntos', 'param',
      'funcion', 'valor', 'explicita', 'vacia'],
  );
  assert.equal(uno('2^10').valor, 1024);
  assert.deepEqual([...uno('(1, 2)').puntos[0]], [1, 2]);
  assert.equal(uno('(1,5)').tipo, 'punto');  // dentro de un paréntesis la coma separa
});

test('errores claros y nada de eval', () => {
  assert.match(uno('y = (x + 1').error, /cerrar/);
  assert.match(uno('x^2 + y^2').error, /=/);
  assert.match(uno('y = 2 +').error, /Falta/);
  assert.match(uno('y = g(x)').error || '', /^$|g/);  // g sin definir: g·x (letra libre), no una llamada
  assert.deepEqual([...uno('y = g(x)').libres], ['g']);
  assert.match(uno('y = $x').error, /No entiendo/);
});

test('deslizadores: letras libres, valores, dependencias y recálculo', () => {
  const p = G.programa(['y = a x^2 + b', 'b = 2a', 'a = 3', 'y = k x']);
  const [curva, b, a, libre] = p.entradas;
  assert.equal(a.valor, 3);
  assert.equal(b.valor, 6);
  cerca(curva.f(1), 9);
  assert.deepEqual([...libre.libres], ['k']);
  assert.deepEqual([...curva.libres], []);
  p.poner('a', 1);
  assert.equal(b.valor, 2);
  cerca(curva.f(1), 3);
  // Valores guardados de los deslizadores
  const q = G.programa(['a = 3', 'y = a'], { a: 7 });
  cerca(q.entradas[1].f(0), 7);
  assert.match(G.programa(['a = b', 'b = a']).entradas[0].error, /círculo|sí misma/);
  assert.match(G.programa(['a = 1', 'a = 2']).entradas[1].error, /ya está/);
});

test('funciones con nombre, derivadas y dominio', () => {
  const p = G.programa(['f(x) = x^3', 'y = f(x) + 1', "y = f'(x)", "y = f''(x)", 'g(a, b) = a b', 'y = g(x, 2)', 'y = f(x) {x > 0}']);
  const [, uno1, d1, d2, , g, dom] = p.entradas;
  cerca(uno1.f(2), 9);
  cerca(d1.f(2), 12, 1e-4);
  cerca(d2.f(2), 12, 1e-2);
  cerca(g.f(3), 6);
  assert.ok(Number.isNaN(dom.f(-1)));
  cerca(dom.f(2), 8);
  cerca(y('y = x {-1 < x < 3}', 2), 2);
  assert.ok(Number.isNaN(y('y = x {-1 < x < 3}', 4)));
  assert.match(G.programa(["y = h'(x)"]).entradas[0].error, /función definida/);
});

test('muestreo: asíntotas cortadas, raíces, extremos, cortes e implícitas', () => {
  const tan = G.tramos(Math.tan, -3, 3, 600, 50);
  assert.ok(tan.length >= 2, 'tan x se corta en ±π/2');
  const sq = G.tramos(Math.sqrt, -2, 2, 40);
  assert.ok(sq.every((t) => t.every(([x]) => x >= 0)));
  assert.deepEqual(G.raices((x) => x * x - 4, -5, 5).map((r) => Math.round(r * 1e6) / 1e6), [-2, 2]);
  assert.deepEqual(G.raices(Math.tan, 1, 2), []);  // el polo de π/2 no es una raíz
  const ex = G.extremos((x) => x ** 3 - 3 * x, -3, 3);
  assert.deepEqual(ex.map((e) => e.tipo), ['max', 'min']);
  cerca(ex[0].x, -1, 1e-6);
  const c = G.cortes((x) => x, (x) => x * x, -1, 2);
  assert.deepEqual(c.map((p) => Math.round(p.x * 1e6) / 1e6), [0, 1]);
  const circ = G.contorno((x, yy) => x * x + yy * yy - 4, -3, 3, -3, 3, 60, 60);
  assert.ok(circ.length > 40);
  assert.ok(circ.every((s) => s.every(([x, yy]) => Math.abs(Math.hypot(x, yy) - 2) < 0.1)));
  const hip = G.contorno((x, yy) => 1 / x - yy, -3, 3, -3, 3, 60, 60);
  assert.ok(hip.every((s) => s.every(([x]) => Math.abs(x) > 0.05)), '1/x = y no dibuja el polo');
});

test('LaTeX y números', () => {
  assert.equal(G.aLatex('y = x^2/2'), 'y = \\frac{{x}^{2}}{2}');
  assert.equal(G.aLatex('√x'), '\\sqrt{x}');
  assert.equal(G.aLatex('f(x) = sen x'), 'f\\left(x\\right) = \\sin\\left(x\\right)');
  assert.equal(G.aLatex('y = (x'), null);
  assert.equal(G.fmt(1.5), '1,5');
  assert.equal(G.fmt(-2), '−2');
  assert.equal(G.fmt(NaN), 'no existe');
  assert.equal(G.paso(10), 1);
  assert.equal(G.paso(23), 2);
  assert.equal(G.paso(0.05), 0.005);
});
