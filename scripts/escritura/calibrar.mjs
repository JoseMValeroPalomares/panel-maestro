// node calibrar.mjs → CONF de static/js/escritura.js, ajustado con conf_ajuste.json y medido con conf_prueba.json
import { readFileSync } from 'node:fs';
const lee = (n) => JSON.parse(readFileSync(`conf_${n}.json`)), esc = [1, 1, 8, 1, 8];
const A = lee('ajuste').filter((q) => q[1]); let w = [0, 0, 0, 0, 0];
for (let it = 0; it < 40000; it++) { const g = [0, 0, 0, 0, 0]; for (const [y, x] of A) { let z = w[0]; x.forEach((v, i) => (z += w[i + 1] * v / esc[i + 1])); const e = 1 / (1 + Math.exp(-z)) - y; g[0] += e; x.forEach((v, i) => (g[i + 1] += e * v / esc[i + 1])); } w = w.map((v, i) => v - 1.5 * (g[i] / A.length + 1e-4 * v)); }
w = w.map((v, i) => +(v / esc[i]).toFixed(3)); console.log('CONF', JSON.stringify(w));
for (const n of ['ajuste', 'prueba']) { const T = lee(n), E = T.filter((q) => q[2] !== 'g');
  for (const u of [.6, .7, .8, .85, .9, .95]) { const ac = (q) => q[1] && 1 / (1 + Math.exp(-(w[0] + q[1].reduce((a, v, i) => a + v * w[i + 1], 0)))) >= u, r = (k) => { const s = E.filter((q) => !k || q[2] === k), a = s.filter(ac); return `${k || 'todo'}: convierte ${(a.length / s.length * 100).toFixed(0)}% acierta ${(a.reduce((m, q) => m + q[0], 0) / a.length * 100).toFixed(1)}%`; };
    console.log(n, u, r(), '|', r('d'), '|', r('f'), '| garabatos convertidos', T.filter((q) => q[2] === 'g' && ac(q)).length); } }
