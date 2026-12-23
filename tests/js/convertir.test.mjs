// Convertidor (static/js/convertir.js): la parte pura — saber qué es un archivo, a qué se puede pasar, y leer y
// escribir CSV, JSON y tablas Markdown. Lo que va al servidor se prueba en tests/test_convertir.py.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cargar } from './cargar.mjs';

const C = cargar('static/js/convertir.js', { TextDecoder, Uint8Array }).Convertir;
const J = (x) => JSON.parse(JSON.stringify(x));
const FIX = new URL('../fixtures/sinrastro/', import.meta.url);
const cabeza = (nombre) => new Uint8Array(readFileSync(new URL(nombre, FIX)).subarray(0, 512));
const txt = (s) => new TextEncoder().encode(s);

test('detecta por la firma, no por el nombre', () => {
  assert.deepEqual(J(C.detectar(cabeza('foto_gps.jpg'), 'foto.png')), { tipo: 'imagen', formato: 'jpg' });
  assert.deepEqual(J(C.detectar(cabeza('audio.mp3'), 'x.mp4')), { tipo: 'audio', formato: 'mp3' });
  assert.deepEqual(J(C.detectar(cabeza('video.mp4'), 'x')), { tipo: 'video', formato: 'mp4' });
  assert.deepEqual(J(C.detectar(cabeza('documento.pdf'), 'x.png')), { tipo: 'pdf', formato: 'pdf' });
  assert.deepEqual(J(C.detectar(cabeza('hoja.xlsx'), 'hoja.xlsx')), { tipo: 'tabla', formato: 'xlsx' });
  assert.equal(C.detectar(cabeza('informe.docx'), 'informe.docx'), null);
  assert.equal(C.detectar(txt('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>'), 'logo').tipo, 'svg');
  assert.deepEqual(J(C.detectar(txt('a;b\n1;2'), 'datos.CSV')), { tipo: 'tabla', formato: 'csv' });
  assert.deepEqual(J(C.detectar(txt('# Hola'), 'nota.md')), { tipo: 'markdown', formato: 'md' });
  assert.equal(C.detectar(txt('hola'), 'nota.txt'), null);
  const heic = new Uint8Array([0, 0, 0, 0x18, ...txt('ftypheic'), ...new Array(16).fill(0)]);
  assert.equal(C.detectar(heic, 'IMG_0001.HEIC').tipo, 'heic');
});

test('destinos según lo que hay en el equipo, nunca el mismo formato', () => {
  const caps = { imagen: ['png', 'jpg', 'webp', 'pdf'], svg: false, heic: false, audio: ['mp3', 'ogg'], video: ['mp4', 'gif', 'mp3'] };
  assert.deepEqual(J(C.destinos('svg', 'svg', caps)), []);
  assert.deepEqual(J(C.destinos('tabla', 'csv', caps)), ['xlsx', 'tsv', 'json', 'md']);
  assert.equal(C.destinoPara('imagen', 'jpg', caps.imagen, null), 'png');
  assert.equal(C.destinoPara('imagen', 'png', caps.imagen, null), 'jpg');
  assert.equal(C.destinoPara('imagen', 'png', caps.imagen, 'webp'), 'webp');
  assert.equal(C.destinoPara('imagen', 'webp', caps.imagen, 'webp'), 'png');  // la WebP puede tener transparencia
  assert.equal(C.destinoPara('imagen', 'gif', caps.imagen, null), 'webp');  // y la GIF, animación
  assert.equal(C.destinoPara('tabla', 'xlsx', C.destinos('tabla', 'xlsx', caps), null), 'csv');
});

test('CSV: comillas, saltos dentro, separador adivinado y vuelta igual', () => {
  const src = 'Nombre;Cantidad;Nota\r\n"Pérez; Ana";3,5;"dice ""hola""\ny adiós"\nLED;8;\n\n';
  const { filas, sep } = C.csvLeer(src);
  assert.equal(sep, ';');
  assert.deepEqual(J(filas), [['Nombre', 'Cantidad', 'Nota'], ['Pérez; Ana', '3,5', 'dice "hola"\ny adiós'], ['LED', '8', '']]);
  assert.deepEqual(J(C.csvLeer(C.csvEscribir(filas, ';'), ';').filas), J(filas));
  assert.deepEqual(J(C.csvLeer(C.csvEscribir(filas, '\t'), '\t').filas), J(filas));
  assert.equal(C.csvLeer('\ufeffa,b\n1,2').sep, ',');
  assert.equal(C.csvLeer('a\tb\n1\t2').sep, '\t');
  assert.equal(C.csvEscribir([[' x', 'a,b', 1]]), '" x","a,b",1\r\n');
});

test('números: la coma decimal solo si el separador no es la coma; «007» sigue siendo texto', () => {
  assert.equal(C.numero('3,5', ';'), 3.5);
  assert.equal(C.numero('3,5', ','), '3,5');
  assert.equal(C.numero('-12.25', ','), -12.25);
  assert.equal(C.numero('007', ';'), '007');
  assert.equal(C.numero('1.000.000', ';'), '1.000.000');
});

test('JSON de ida y vuelta: objetos con cabecera, listas sin ella', () => {
  const filas = [['Componente', 'Cantidad'], ['LED', '8'], ['Resistencia', '2,5']];
  const json = C.filasAJson(filas, ';');
  assert.deepEqual(J(json), [{ Componente: 'LED', Cantidad: 8 }, { Componente: 'Resistencia', Cantidad: 2.5 }]);
  assert.deepEqual(J(C.jsonAFilas(JSON.stringify(json))), [['Componente', 'Cantidad'], ['LED', 8], ['Resistencia', 2.5]]);
  assert.deepEqual(J(C.filasAJson([['1', '2'], ['3', '4']], ',')), [[1, 2], [3, 4]]);
  // Objeto con una lista dentro, claves que faltan y valores anidados
  assert.deepEqual(J(C.jsonAFilas('{"datos":[{"a":1},{"b":{"c":2}}]}')), [['a', 'b'], [1, ''], ['', '{"c":2}']]);
  assert.throws(() => C.jsonAFilas('{roto'), { name: 'SyntaxError' });
});

test('tabla Markdown: escapa barras y saltos, alinea números a la derecha', () => {
  const md = C.filasAMd([['Pieza', 'N'], ['a|b', 3], ['línea\notra']]);
  assert.equal(md, '| Pieza | N |\n| --- | ---: |\n| a\\|b | 3 |\n| línea<br>otra |  |\n');
});

test('documento HTML: título del primer encabezado y escapado', () => {
  assert.equal(C.tituloMd('texto\n# Mi <nota>\n## otra', 'x'), 'Mi <nota>');
  assert.equal(C.tituloMd('sin título', 'archivo'), 'archivo');
  const html = C.documentoHtml('A & <b>', '<p>hola</p>');
  assert.match(html, /<title>A &amp; &lt;b&gt;<\/title>/);
  assert.match(html, /<html lang="es">/);
});
