// «Dar formato» (static/js/formato.js): decora sin cambiar las palabras, y solo cuando está claro.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { cargar } from './cargar.mjs';

const ctx = cargar('static/js/enlaces.js');
vm.runInContext(readFileSync(new URL('../../static/js/formato.js', import.meta.url), 'utf8'), ctx);
const { Formato } = ctx;
const dar = (t, titulo = 'Otra cosa', sin = []) => Formato.dar(t, { titulo, sin });
const LARGA = 'Ayuda a regular la temperatura y el apetito, y también el estado de ánimo.';

const CASOS = {
  'título con dos puntos': [`Función cerebral:\n${LARGA}`, `## Función cerebral\n\n${LARGA}`],
  'título suelto pegado al párrafo de arriba': [`${LARGA}\nQué es un LCG\n\n${LARGA}`, `${LARGA}\n\n## Qué es un LCG\n\n${LARGA}`],
  'ley numerada': [`1 Ley: Ley de la inercia\n${LARGA}`, `## 1 Ley: Ley de la inercia\n\n${LARGA}`],
  'dentro de un apartado baja un nivel': [`## Uno\n\n${LARGA}\n\nFunción renal:\n${LARGA}`, `## Uno\n\n${LARGA}\n\n### Función renal\n\n${LARGA}`],
  'sin saltos de nivel': ['# Nota\n\n### Parte\n\nHola.', '# Nota\n\n## Parte\n\nHola.'],
  'un solo título principal': ['# A\n\nHola.\n\n# B\n\n## C\n\nHola.', '# A\n\nHola.\n\n## B\n\n### C\n\nHola.'],
  'almohadilla pegada': ['##Título\n\nHola.', '## Título\n\nHola.'],
  'viñetas raras': ['• uno\n• dos', '- uno\n- dos'],
  'números con paréntesis': ['1) uno\n2) dos', '1. uno\n2. dos'],
  'enumeración en la misma línea': ['Hay dos fases: 1) la primera fase 2) la segunda fase', 'Hay dos fases:\n\n1. la primera fase\n2. la segunda fase'],
  'líneas cortas tras dos puntos': ['El ciclo tiene estas fases:\nProfase\nMetafase\nAnafase', 'El ciclo tiene estas fases:\n- Profase\n- Metafase\n- Anafase'],
  'apartados «Nombre: explicación»': ['El jet: Viaja muy cerca de la luz.\n\nEl láser: El punto cruza la pared entera.', '- **El jet**: Viaja muy cerca de la luz.\n- **El láser**: El punto cruza la pared entera.'],
  'párrafo pegado a una lista': ['- uno\n- dos\nCuando acaba la lista sigo.', '- uno\n- dos\n\nCuando acaba la lista sigo.'],
  'término presentado': ['Esto se llama contracción de Lorentz, y acorta las distancias.', 'Esto se llama **contracción de Lorentz**, y acorta las distancias.'],
  'ecuación en su línea': ['Queda así\nF = m*a', 'Queda así\n\n$$F = m \\cdot a$$'],
  'ecuación y potencia en línea': ['La masa es m = E/c ^2 y tarda 10^-9 segundos.', 'La masa es $m = E/c^2$ y tarda $10^{-9}$ segundos.'],
  'tabla sin raya': ['Metal | Punto\nHierro | 1538\nCobre | 1085', '| Metal | Punto |\n| --- | --- |\n| Hierro | 1538 |\n| Cobre | 1085 |'],
  'aviso': ['Importante: esto entra en el examen.', '> **Importante:** esto entra en el examen.'],
  'código pegado': ['Con Python:\n\npython\nimport math\ndef f(x):\n    return math.sin(x)\nprint(f(2))', 'Con Python:\n\n```python\nimport math\ndef f(x):\n    return math.sin(x)\nprint(f(2))\n```'],
  'texto con sangría que salía como código': [`Hola.\n\n    ${LARGA}`, `Hola.\n\n${LARGA}`],
  limpieza: ['SI tocas el sueño , la fisica,quimica  y LLenando -> fin.\n\n\n\nEL fin.', 'Si tocas el sueño, la fisica, quimica y LLenando → fin.\n\nEl fin.'],
};
for (const [nombre, [antes, despues]] of Object.entries(CASOS)) {
  test(nombre, () => {
    assert.equal(dar(antes), despues);
    assert.equal(dar(despues), despues, 'aplicarlo otra vez no cambia nada');
  });
}

test('negrita al término de la nota, una vez y sin el artículo', () => {
  assert.equal(dar('Un diodo no es más que una unión. El diodo conduce.', 'El diodo'), 'Un **diodo** no es más que una unión. El diodo conduce.');
  assert.equal(dar('El **diodo** conduce. Un diodo.', 'El diodo'), 'El **diodo** conduce. Un diodo.');
  assert.equal(dar('La Teoría de la Relatividad Especial es de 1905.', 'Relatividad'), 'La Teoría de la Relatividad Especial es de 1905.');
});

test('parte los párrafos muy largos por una frase', () => {
  const frase = `${'palabra '.repeat(24)}final.`;
  const r = dar([frase, `Sin embargo ${frase}`, frase, frase, frase].map((f) => f[0].toUpperCase() + f.slice(1)).join(' '));
  assert.ok(r.split('\n\n').length >= 2);
});

const INTOCABLE = [
  '```sim\n<!DOCTYPE html>\n<p>Hola ,  mundo</p>\n```', '```python\nx = 2  *  3\n```', '$a  ,  b$ y `x  ,y`', '$$\nF = m*a\n$$', '- [ ] SI  compro  pan',
  '¿Qué es ADN? >> SI ,  una molécula', '{{duda: SI  esto , no}}', '<!-- SI  esto , no -->', '<!-- AUTO:START -->\n- [[Uno]]\n\n\n\n- [[Dos]]\n<!-- AUTO:END -->',
  '[[Función cerebral: parte  2]] y https://a.es/x,y', 'Qué bien\nse ve', 'El SI es un sistema.', 'Dura 3,5 s y (A,B,M).', 'Donde:', '- ', 'xn+1=(a xn+c) mod m\nxn+1=(axn+c)modm', 'Vale a = b y ya.',
];
test('no toca lo que no debe', () => INTOCABLE.forEach((t) => assert.equal(dar(t), t)));

const TODO = Object.values(CASOS).map(([a]) => a).concat(INTOCABLE).join('\n\n');
const dice = (t) => t.replace(/\\cdot/g, '').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
test('las palabras son las mismas y una segunda pasada no cambia nada', () => {
  const r = dar(TODO, 'Apetito');
  assert.equal(dice(r), dice(TODO));
  assert.equal(dar(r, 'Apetito'), r);
});

test('cada regla se apaga', () => {
  assert.equal(dar(TODO, 'Apetito', Formato.REGLAS.map((x) => x.id)), TODO);
  assert.ok(!dar('Función cerebral:\n' + LARGA, 'x', ['titulos']).includes('##'));
});

test('cambio a cambio: todos = el resultado; ninguno = lo de antes; uno solo = solo ese', () => {
  const r = dar(TODO, 'Apetito'), ps = Formato.partes(TODO, r);
  assert.equal(Formato.unir(ps, () => true), r);
  assert.equal(Formato.unir(ps, () => false), TODO);
  const antes = `Función cerebral:\n${LARGA}\n\nF = m*a`;
  const qs = Formato.partes(antes, dar(antes));
  assert.deepEqual([...qs].map((p) => p.tipo).filter(Boolean), ['titulo', 'formula']);
  assert.equal(Formato.unir(qs, (p) => p.tipo === 'formula'), `Función cerebral:\n${LARGA}\n\n$$F = m \\cdot a$$`);
});

test('el código y las tablas van enteros en un solo cambio', () => {
  for (const c of ['código pegado', 'tabla sin raya']) {
    const ps = Formato.partes(CASOS[c][0], dar(CASOS[c][0])).filter((p) => p.tipo);
    assert.equal(ps.length, 1, c);
  }
});
