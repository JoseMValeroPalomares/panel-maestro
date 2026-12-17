// A qué nota lleva un [[enlace]]: los mismos casos que prueba tests/test_enlaces.py contra app/enlaces.py.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cargar } from './cargar.mjs';

const { Enlaces } = cargar('static/js/enlaces.js');
const { notas, casos } = JSON.parse(readFileSync(new URL('../fixtures/enlaces.json', import.meta.url), 'utf8'));

test('resuelve igual que el servidor (tests/fixtures/enlaces.json)', () => {
  const busca = Enlaces.resolutor(notas.map(([id, title]) => ({ id, title })));
  casos.forEach(([texto, esperado]) => assert.equal(busca(texto), esperado, `[[${texto}]]`));
});

test('texto que se ve: el propio si lo lleva, y si no el título', () => {
  assert.equal(Enlaces.visible('Neurotransmisores|neurotransmisor'), 'neurotransmisor');
  assert.equal(Enlaces.visible('Neurotransmisores|'), 'Neurotransmisores');
  assert.equal(Enlaces.visible('Dopamina'), 'Dopamina');
  assert.equal(Enlaces.destino('Neurotransmisores|neurotransmisor'), 'Neurotransmisores');
});
