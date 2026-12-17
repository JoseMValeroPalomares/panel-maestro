// node medir.mjs escritura.bin ajuste.json [PESO] → aciertos dentro y fuera del diccionario, y conf_<conjunto>.json para calibrar.mjs
import { readFileSync, writeFileSync } from 'node:fs';
const d = `${process.cwd()}/`, [,, bin, set, peso] = process.argv;
let src = readFileSync(new URL('../../static/js/escritura.js', import.meta.url), 'utf8'); if (peso) src = src.replace(/const PESO = [0-9.]+;/, `const PESO = ${peso};`);
const w = {}; new Function('window', 'self', 'document', src)(w);
const b = readFileSync(d + bin), M = w.EscrituraMotor.montar(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), readFileSync(d + 'palabras.txt', 'utf8'));
const F = [], c = { d: [0, 0], f: [0, 0], g: [0, 0] }, mal = [];
for (const [t, s, fuera] of JSON.parse(readFileSync(d + set, 'utf8'))) {
  const r = M.linea(s), noEs = !r || r.noEs > -2, x = r && [Math.max(r.v / r.n, -4), Math.min(r.margen, 8), r.conocidas, Math.max(r.v, -15)];
  const k = !t ? 'g' : fuera ? 'f' : 'd', ok = !t ? noEs : !!r && !noEs && r.texto.toLowerCase() === t.toLowerCase();
  c[k][0]++; c[k][1] += ok; if (t && !ok) mal.push(`${t} → ${r?.texto}`);
  F.push([t ? +ok : 0, noEs ? null : x, k]);
}
const pc = (v) => (v[1] / v[0] * 100).toFixed(1) + '%';
console.log(`PESO ${peso || 'actual'} · en diccionario ${pc(c.d)} · fuera ${pc(c.f)} · garabatos rechazados ${pc(c.g)}`);
writeFileSync(d + `conf_${set.replace('.json', '')}.json`, JSON.stringify(F)); if (process.env.MAL) console.log(mal.slice(0, 40).join('\n'));
