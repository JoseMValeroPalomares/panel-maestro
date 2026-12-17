// Lápiz perfecto · escritura (static/js/escritura.js): lee letra de personas que la red no vio, con tildes, eñes, cifras y signos.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { azar } from './apoyo/mano.mjs';
import { cargarRapido } from './cargar.mjs';

const RAIZ = new URL('../../', import.meta.url).pathname;
const { EscrituraMotor } = cargarRapido('static/js/escritura.js');
const b = readFileSync(`${RAIZ}static/modelos/escritura.bin`);
const motor = EscrituraMotor.montar(b.buffer.slice(b.byteOffset, b.byteOffset + b.length), readFileSync(`${RAIZ}static/modelos/palabras.txt`, 'utf8'));
const { frases, separadas } = JSON.parse(readFileSync(`${RAIZ}tests/fixtures/tinta.json`, 'utf8'));

for (const [frase, trazos] of Object.entries({ ...frases, ...separadas })) test(`lee «${frase}»`, () => {
  const r = motor.leer(trazos);
  assert.equal(r.texto, frase);
  assert.ok(r.conf >= 0.9, `confianza ${r.conf}`);
});

test('dos líneas salen como dos líneas', () => {
  const abajo = frases['mañana'].map((t) => t.map(([x, y]) => [x, y + 80]));
  assert.equal(motor.leer([...frases.Hola, ...abajo]).texto, 'Hola\nmañana');
});

test('un garabato no es texto seguro', () => {
  let convertidos = 0;
  for (let i = 0; i < 30; i++) {
    const r = azar(i + 1), t = [];
    let x = 0, y = 0;
    for (let k = 0; k < 60; k++) { x += r.entre(-14, 16); y += r.entre(-15, 15); t.push([x, y]); }
    if (motor.leer([t])?.conf >= 0.9) convertidos++;
  }
  assert.ok(convertidos <= 1, `${convertidos} de 30`);
});

test('el dibujo no cambia al leerlo y lo vacío no rompe nada', () => {
  const copia = JSON.stringify(frases.Hola);
  motor.leer(frases.Hola);
  assert.equal(JSON.stringify(frases.Hola), copia);
  assert.equal(motor.leer([]), null);
  assert.doesNotThrow(() => motor.leer([[[0, 0], [0.1, 0.1]]]));
});
