// Excel de ida y vuelta (static/js/hoja-xlsx.js): lo exportado se vuelve a importar igual, y el XML es el de Excel.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { cargar } from './cargar.mjs';

const ctx = cargar('static/js/hoja-motor.js', {
  Intl, Blob, Response, TextEncoder, TextDecoder, CompressionStream, DecompressionStream, Uint8Array, DataView, ArrayBuffer,
});
vm.runInContext(readFileSync(new URL('../../static/js/hoja-xlsx.js', import.meta.url), 'utf8'), ctx);
const X = ctx.HojaXlsx;
const J = (x) => JSON.parse(JSON.stringify(x));

const DOC = {
  celdas: {
    A1: 'Componente', B1: 'Cantidad', C1: 'Precio', D1: 'Listo', E1: 'Desde',
    A2: 'LED <rojo> & "verde"', B2: 8, C2: 0.05, D2: true, E2: '2026-12-21',
    A3: 'Resistencia', B3: 2.5, C3: 1.2, D3: false, E3: '2027-01-02',
    A4: 'Total', B4: '=SUMA(B2:B3;1,5)', C4: '=SUMAPRODUCTO(B2:B3;C2:C3)', D4: '=SI(Y(D2;D3);"todo";"falta")',
    A5: "'=no es fórmula", B5: '=1/0',
  },
  cols: { A: { ancho: 210 }, C: { tipo: 'moneda' }, D: { tipo: 'casilla' } },
  estilos: { A4: { b: 1 }, B4: { tipo: 'porcentaje', dec: 1 } },
  filas: 40, ncols: 8, cabecera: true,
};

test('exportar crea un .xlsx con fórmulas en inglés y valores calculados', async () => {
  const blob = await X.exportar(DOC, 'Piezas: ESP32');
  const archivos = await X.unzip(await blob.arrayBuffer());
  assert.ok(archivos.has('[Content_Types].xml'));
  const hoja = archivos.get('xl/worksheets/sheet1.xml');
  assert.match(hoja, /<c r="B4" s="\d+"><f>SUM\(B2:B3,1\.5\)<\/f><v>12<\/v><\/c>/);
  assert.match(hoja, /<f>IF\(AND\(D2,D3\),&quot;todo&quot;,&quot;falta&quot;\)<\/f><v>falta<\/v>/);
  assert.match(hoja, /LED &lt;rojo&gt; &amp; &quot;verde&quot;/);
  assert.match(hoja, /<c r="B5"[^>]* t="e"><f>1\/0<\/f><v>#DIV\/0!<\/v>/);
  assert.match(archivos.get('xl/workbook.xml'), /name="Piezas  ESP32"/);
  assert.match(archivos.get('xl/styles.xml'), /formatCode="#,##0\.00\\ &quot;€&quot;"/);
});

test('importar lo exportado devuelve la misma hoja', async () => {
  const blob = await X.exportar(DOC, 'Piezas');
  const { doc, avisos } = await X.importar(await blob.arrayBuffer());
  assert.deepEqual(J(avisos), []);
  const c = J(doc.celdas);
  assert.equal(c.A2, 'LED <rojo> & "verde"');
  assert.equal(c.B3, 2.5);
  assert.equal(c.D2, true);
  assert.equal(c.D3, false);
  assert.equal(c.E2, '2026-12-21');  // la fecha vuelve como fecha
  assert.equal(c.B4, '=SUM(B2:B3,1.5)');  // en inglés: el motor lo entiende igual
  assert.equal(c.A5, "'=no es fórmula");
  assert.equal(J(doc.cols).C.tipo, 'moneda');
  assert.equal(J(doc.cols).A.ancho, 210);
  assert.deepEqual(J(doc.estilos).B4, { tipo: 'porcentaje', dec: 1 });
  assert.equal(J(doc.estilos).A4.b, 1);
  const L = ctx.HojaMotor.libro(doc);
  assert.equal(L.valor('B4'), 12);
  assert.equal(L.valor('A5'), '=no es fórmula');
  assert.equal(L.valor('D4'), 'falta');
});

test('lo que no es un .xlsx da un error claro', async () => {
  await assert.rejects(() => X.importar(new TextEncoder().encode('hola').buffer), /No es un archivo .xlsx/);
});
