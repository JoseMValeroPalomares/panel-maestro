// Motor de las hojas de cálculo (static/js/hoja-motor.js): fórmulas, formatos, entrada y referencias que se mueven.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cargar } from './cargar.mjs';

const { HojaMotor: M } = cargar('static/js/hoja-motor.js', { Intl });
const J = (x) => JSON.parse(JSON.stringify(x));  // los objetos del contexto aislado tienen otro prototipo
const L = (celdas, extra = {}) => M.libro({ celdas, filas: 40, ...extra });
const v = (celdas, r = 'Z1') => L(celdas).valor(r);

test('aritmética, precedencia y porcentajes', () => {
  assert.equal(v({ Z1: '=1+2*3' }), 7);
  assert.equal(v({ Z1: '=(1+2)*3' }), 9);
  assert.equal(v({ Z1: '=-2^2' }), 4);  // como Excel: el menos va antes que la potencia
  assert.equal(v({ Z1: '=2^3^2' }), 64);
  assert.equal(v({ Z1: '=50%*4' }), 2);
  assert.equal(v({ Z1: '=3,5*2' }), 7);  // fuera de una función, coma decimal
  assert.equal(v({ Z1: '="a"&1&VERDADERO' }), 'a1VERDADERO');
  assert.equal(v({ Z1: '=1/0' }).error, '#DIV/0!');
  assert.equal(v({ Z1: '=2>1' }), true);
  assert.equal(v({ Z1: '="Hola"="hola"' }), true);
});

test('referencias, rangos, columnas enteras y ciclos', () => {
  const c = { A1: 2, A2: '3', A3: 'texto', A4: true, B1: '=A1*10', B2: '=SUMA(A1:A4)', B3: '=SUM(A:A)', B4: '=B4+1', C1: '=C2', C2: '=C1' };
  const l = L(c);
  assert.equal(l.valor('B1'), 20);
  assert.equal(l.valor('B2'), 5);  // texto y casillas de un rango no suman
  assert.equal(l.valor('B3'), 5);
  assert.equal(l.valor('B4').error, '#CICLO!');
  assert.equal(l.valor('C1').error, '#CICLO!');
  assert.equal(v({ Z1: '=$A$1+A2', A1: 1, A2: 2 }), 3);
  assert.equal(v({ Z1: '=NOEXISTE(1)' }).error, '#NOMBRE?');
  assert.equal(v({ Z1: '=SUMA(1;2' }).error, '#NOMBRE?');
  assert.ok(L({ Z1: '=SUMA(1;2' }).error('Z1'));
});

test('funciones en español y en inglés, «;» o «,»', () => {
  const c = { A1: 4, A2: 8, A3: 15, A4: 16, A5: 23, A6: 42 };
  assert.equal(v({ ...c, Z1: '=PROMEDIO(A1:A6)' }), 18);
  assert.equal(v({ ...c, Z1: '=AVERAGE(A1:A6)' }), 18);
  assert.equal(v({ ...c, Z1: '=MAX(A1:A6;100)' }), 100);
  assert.equal(v({ ...c, Z1: '=MIN(A1:A6,1)' }), 1);
  assert.equal(v({ ...c, Z1: '=CONTAR(A1:A6)' }), 6);
  assert.equal(v({ ...c, Z1: '=MEDIANA(A1:A6)' }), 15.5);
  assert.equal(v({ Z1: '=SI(1>2;"sí";"no")' }), 'no');
  assert.equal(v({ Z1: '=IF(TRUE,"a")' }), 'a');
  assert.equal(v({ Z1: '=SI.ERROR(1/0;"x")' }), 'x');
  assert.equal(v({ Z1: '=Y(VERDADERO;1>0)' }), true);
  assert.equal(v({ Z1: '=REDONDEAR(1,005;2)' }), 1.01);
  assert.equal(v({ Z1: '=SUMA(1,5)' }), 6);  // con «,» entre argumentos
  assert.equal(v({ Z1: '=SUMA(1,5;2)' }), 3.5);
  assert.equal(v({ Z1: '=REDONDEAR(-2,5;0)' }), -3);
  assert.equal(v({ Z1: '=RESIDUO(-1;3)' }), 2);
  assert.equal(v({ Z1: '=RAIZ(-1)' }).error, '#NUM!');
  assert.equal(v({ Z1: '=MAYUSC("hola")&LARGO("abc")' }), 'HOLA3');
  assert.equal(v({ Z1: '=EXTRAE("Panel maestro";7;7)' }), 'maestro');
  assert.equal(v({ Z1: '=TEXTO(0,256;"0,0%")' }), '25,6 %');
});

test('CONTAR.SI, SUMAR.SI y los .CONJUNTO', () => {
  const c = { A1: 'LED', A2: 'Resistencia', A3: 'LED', A4: 'Condensador', B1: 4, B2: 10, B3: 2, B4: 1, C1: true, C2: false, C3: true, C4: false };
  assert.equal(v({ ...c, Z1: '=CONTAR.SI(A1:A4;"led")' }), 2);
  assert.equal(v({ ...c, Z1: '=CONTAR.SI(B1:B4;">=4")' }), 2);
  assert.equal(v({ ...c, Z1: '=SUMAR.SI(A1:A4;"LED";B1:B4)' }), 6);
  assert.equal(v({ ...c, Z1: '=CONTAR.SI(A1:A4;"C*")' }), 1);
  assert.equal(v({ ...c, Z1: '=CONTAR.SI(C1:C4;VERDADERO)' }), 2);  // casillas marcadas
  assert.equal(v({ ...c, Z1: '=SUMAR.SI.CONJUNTO(B1:B4;A1:A4;"LED";C1:C4;VERDADERO)' }), 6);
  assert.equal(v({ ...c, Z1: '=CONTAR.SI.CONJUNTO(B1:B4;">1";C1:C4;FALSO)' }), 1);
});

test('SUMAPRODUCTO y formato propio de una celda', () => {
  assert.equal(v({ A1: 2, A2: 3, B1: 10, B2: 'x', Z1: '=SUMAPRODUCTO(A1:A2;B1:B2)' }), 20);
  assert.equal(v({ A1: 2, B1: 10, Z1: '=SUMPRODUCT(A1:A2,B1:B3)' }).error, '#VALOR!');
  const l = M.libro({ celdas: { G1: 0.5, G2: 12 }, cols: { G: { tipo: 'porcentaje' } }, estilos: { G2: { tipo: 'moneda' } }, filas: 5 });
  assert.match(l.mostrar('G1'), /^50\s%$/);
  assert.match(l.mostrar('G2'), /^12,00\s€$/);
  assert.equal(l.tipo('G2'), 'moneda');
});

test('BUSCARV exacto por defecto, INDICE y COINCIDIR', () => {
  const c = { A1: 'R1', B1: 220, A2: 'R2', B2: 1000, A3: 'LED', B3: 0.02 };
  assert.equal(v({ ...c, Z1: '=BUSCARV("r2";A1:B3;2)' }), 1000);
  assert.equal(v({ ...c, Z1: '=BUSCARV("R9";A1:B3;2)' }).error, '#N/A');
  assert.equal(v({ ...c, Z1: '=INDICE(A1:B3;3;2)' }), 0.02);
  assert.equal(v({ ...c, Z1: '=COINCIDIR("LED";A1:A3)' }), 3);
});

test('fechas: escritas, HOY, AÑO y diferencias', () => {
  assert.equal(M.entrada('21/12/2026'), '2026-12-21');
  assert.equal(M.entrada('31/02/2026'), '31/02/2026');  // no existe: se queda como texto
  const l = L({ A1: '2026-12-21', A2: '2026-12-25', B1: '=A2-A1', B2: '=AÑO(A1)', B3: '=MES(A1)&"/"&DIA(A1)' });
  assert.equal(l.valor('B1'), 4);
  assert.equal(l.valor('B2'), 2026);
  assert.equal(l.valor('B3'), '12/21');
  assert.equal(l.mostrar('A1'), '21/12/2026');
  assert.equal(l.editar('A1'), '21/12/2026');
  assert.equal(typeof v({ Z1: '=HOY()' }), 'number');
});

test('entrada: números a la española, casillas y tipos', () => {
  assert.equal(M.entrada('3,5'), 3.5);
  assert.equal(M.entrada('1.234,5'), 1234.5);
  assert.equal(M.entrada('1.234'), 1234);
  assert.equal(M.entrada('3.5'), 3.5);
  assert.equal(M.entrada('12 %'), 0.12);
  assert.equal(M.entrada('12,50 €'), 12.5);
  assert.equal(M.entrada('  '), null);
  assert.equal(M.entrada('=A1'), '=A1');
  assert.equal(M.entrada('sí', 'casilla'), true);
  assert.equal(M.entrada('x', 'casilla'), true);
  assert.equal(M.entrada('no', 'casilla'), false);
  assert.equal(M.entrada('007', 'texto'), '007');
  assert.equal(M.entrada('12', 'porcentaje'), 0.12);
  assert.equal(v({ Z1: '007' }), '007');  // con cero delante sigue siendo texto
});

test('formato por tipo de columna', () => {
  const l = L({ A1: 1234.5, B1: 0.256, C1: 3, D1: 2.5, E1: 46012 }, { cols: { A: { tipo: 'moneda' }, B: { tipo: 'porcentaje', dec: 1 }, C: { tipo: 'numero', dec: 2 }, E: { tipo: 'fecha' } } });
  assert.match(l.mostrar('A1'), /^1234,50\s€$|^1\.234,50\s€$/);
  assert.match(l.mostrar('B1'), /^25,6\s%$/);
  assert.equal(l.mostrar('C1'), '3,00');
  assert.equal(l.mostrar('D1'), '2,5');
  assert.equal(l.mostrar('E1'), '21/12/2025');
  assert.equal(l.editar('D1'), '2,5');
});

test('copiar una fórmula mueve lo relativo y respeta «$»', () => {
  assert.equal(M.desplazar('=A1+$B$1+B$2+$C3', 1, 2), '=B3+$B$1+C$2+$C5');
  assert.equal(M.desplazar('=SUMA(A1:A3)', 1, 0), '=SUMA(B1:B3)');
  assert.equal(M.desplazar('=A1', -1, 0), '=#REF!');
  assert.equal(M.desplazar('="A1"&A1', 0, 1), '="A1"&A2');  // lo de dentro de unas comillas no es una referencia
});

test('insertar y quitar filas o columnas mueve las referencias', () => {
  const doc = { celdas: { A1: 1, A2: 2, A3: 3, B1: '=SUMA(A1:A3)', B2: '=A3*2', C1: '=A2' }, cols: { B: { tipo: 'numero' } }, filas: 10, ncols: 5 };
  const ins = M.ajustar(doc, { eje: 'fila', en: 2, n: 1 });
  assert.deepEqual(J(ins.celdas), { A1: 1, A3: 2, A4: 3, B1: '=SUMA(A1:A4)', B3: '=A4*2', C1: '=A3' });
  assert.equal(ins.filas, 11);
  const quita = M.ajustar(doc, { eje: 'fila', en: 2, n: 1, quitar: true });
  assert.deepEqual(J(quita.celdas), { A1: 1, A2: 3, B1: '=SUMA(A1:A2)', C1: '=#REF!' });
  const col = M.ajustar(doc, { eje: 'col', en: 1, n: 1 });
  assert.equal(col.celdas.C1, '=SUMA(B1:B3)');
  assert.deepEqual(J(col.cols), { C: { tipo: 'numero' } });
  const sinA = M.ajustar(doc, { eje: 'col', en: 1, n: 1, quitar: true });
  assert.equal(sinA.celdas.A1, '=SUMA(#REF!)');
  // Y el resultado sigue calculando
  assert.equal(M.libro(ins).valor('B1'), 6);
});

test('refs de una fórmula para resaltarlas', () => {
  assert.deepEqual(J(M.refs('=SUMA(A1:B2)+C3')), [{ c1: 1, r1: 1, c2: 2, r2: 2 }, { c1: 3, r1: 3, c2: 3, r2: 3 }]);
});

test('fórmulas al inglés de Excel (para el .xlsx)', () => {
  assert.equal(M.aIngles('=SUMA(A1:A3;2,5)'), '=SUM(A1:A3,2.5)');
  assert.equal(M.aIngles('=SI(Y(B2>1;VERDADERO);"sí; no";CONTAR.SI(C:C;">5"))'), '=IF(AND(B2>1,TRUE),"sí; no",COUNTIF(C:C,">5"))');
  assert.equal(M.aIngles('=SUM(A1,B1)'), '=SUM(A1,B1)');
  assert.equal(M.aIngles('=$A$1*3,5%'), '=$A$1*3.5%');
  assert.equal(M.aIngles('=AÑO(HOY())'), '=YEAR(TODAY())');
});
