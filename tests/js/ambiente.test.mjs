// Ambiente (static/js/ambiente.js): los bucles se calculan sin navegador; ninguno satura, cansa ni deja oír la costura.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const ventana = {};
new Function('window', 'document', readFileSync(new URL('../../static/js/ambiente.js', import.meta.url), 'utf8'))(ventana, { addEventListener() {} });
const { Ambiente } = ventana;
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

for (const { id } of Ambiente.LISTA) {
  test(`${id}: volumen parejo, sin saturar, estéreo y sin costura`, () => {
    const { izq, der } = Ambiente.generar(id, 24000);
    assert.equal(izq.length, der.length);
    assert.ok(izq.length >= 10 * 24000);
    for (const x of [izq, der]) {
      assert.ok(x.every(Number.isFinite));
      const r = rms(x);
      assert.ok(r > 0.03 && r < 0.16, `rms ${r}`);
      assert.ok(x.reduce((m, v) => Math.max(m, Math.abs(v)), 0) <= 1);
      // El salto del último al primer valor no es mayor que los que hay dentro del propio sonido
      const saltos = Array.from({ length: 4000 }, (_, i) => Math.abs(x[i * 50 + 1] - x[i * 50])).sort((a, b) => a - b);
      assert.ok(Math.abs(x[0] - x[x.length - 1]) <= saltos[3990] * 1.5 + 0.01);
    }
    assert.ok(izq.some((v, i) => Math.abs(v - der[i]) > 0.01), 'los dos lados son distintos');
  });
}
