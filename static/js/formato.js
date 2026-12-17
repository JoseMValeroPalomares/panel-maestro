/* ==========================================================================
   formato.js — decora el Markdown de una nota sin IA (window.Formato)

     Formato.dar(texto, { titulo, sin: ['negritas'] }) → texto decorado
     Formato.REGLAS → [{ id, nombre, ayuda }]           lo que se puede quitar una a una
     Formato.partes(antes, despues) → [{ antes, despues, tipo }]   cambio a cambio (tipo null = igual)
     Formato.unir(partes, (parte) => bool)              el texto solo con los cambios aceptados

   Solo forma: las palabras y las cifras no cambian nunca (tests/js/formato.test.mjs lo comprueba), como mucho una
   mayúscula pillada de más («SIn» → «Sin»). Ante la duda no toca nada. Aplicarlo dos veces da lo mismo que una.
   No entra en: código, ```sim y ```calendario, $fórmulas$, [[enlaces]], {{anotaciones}}, casillas, flashcards,
   comentarios <!-- --> ni el bloque AUTO de los índices.
   Sin DOM. Depende de enlaces.js (Enlaces.clave: «neurotransmisor» = «Neurotransmisores»).
   ========================================================================== */
(function () {
  'use strict';
  const REGLAS = [
    { id: 'titulos', nombre: 'Títulos', ayuda: 'Líneas sueltas que encabezan un apartado, y niveles sin saltos' },
    { id: 'listas', nombre: 'Listas', ayuda: 'Enumeraciones escritas a mano y apartados «Nombre: explicación»' },
    { id: 'negritas', nombre: 'Negritas', ayuda: 'El término principal y los que se presentan («se llama…»), solo la primera vez' },
    { id: 'formulas', nombre: 'Fórmulas', ayuda: 'Ecuaciones y potencias escritas a pelo' },
    { id: 'bloques', nombre: 'Código, tablas y avisos', ayuda: 'Código pegado, tablas sin cabecera, «Importante:», «Ejemplo:»' },
    { id: 'parrafos', nombre: 'Párrafos', ayuda: 'Separa los muy largos y los que iban pegados' },
    { id: 'limpieza', nombre: 'Limpieza', ayuda: 'Espacios, comas, líneas en blanco y mayúsculas de más' },
  ];
  const BLOQUE = /^\uE000\d+\uE001$/;
  const MAYUS = 'A-ZÁÉÍÓÚÜÑ', MINUS = 'a-záéíóúüñ';
  const palabras = (t) => t.match(/[\p{L}\p{N}]+/gu) || [];
  const plana = (t) => t.toLowerCase().normalize('NFD').replace(/\p{Mn}/gu, '');
  const vacia = (l) => l === undefined || !l.trim();
  const esTitulo = (l) => /^#{1,6}\s/.test(l);
  const esTarea = (l) => /^\s*[-*+] \[[ xX]\] /.test(l);
  const esPunto = (l) => /^\s*(?:[-*+]|\d+[.)])\s+\S/.test(l);
  // Texto normal: ni título, lista, cita, tabla, bloque, HTML, imagen, anotación ni flashcard
  const esProsa = (l) => !vacia(l) && !/^\s*(?:#{1,6}\s|>|[-*+]\s|\d+[.)]\s|\||```|~~~|<|[-*_]{3,}\s*$|!\[|\{\{|\uE000)/.test(l) && !l.includes('>>');

  /* ---------- Lo que no se toca ---------- */
  function apartar(texto) {
    const guardado = [];
    const guarda = (m) => { guardado.push(m); return `\uE000${guardado.length - 1}\uE001`; };
    const t = texto
      .replace(/^<!-- AUTO:START[\s\S]*?AUTO:END -->[ \t]*$/gm, guarda)
      .replace(/^[ \t]*(```+|~~~+)[^\n]*\n(?:[\s\S]*?\n)?[ \t]*\1[ \t]*$/gm, guarda)
      .replace(/^[ \t]*<!--[\s\S]*?-->[ \t]*$/gm, guarda)
      .replace(/^[ \t]*\$\$[\s\S]+?\$\$[ \t]*$/gm, guarda)
      .replace(/^[ \t]*\\\[[\s\S]+?\\\][ \t]*$/gm, guarda)
      .replace(/^[ \t]*\{\{\w+:[\s\S]+?\}\}[ \t]*$/gm, guarda);
    return { t, guarda, volver: (s) => { let a; do { a = s; s = s.replace(/\uE000(\d+)\uE001/g, (_, i) => guardado[i]); } while (a !== s); return s; } };
  }
  const INTOCABLE = /`[^`\n]+`|\$[^$\n]+\$|\\\(.+?\\\)|\\\[.+?\\\]|\{\{.*?\}\}|<!--.*?-->|!?\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)|<[^>\n]+>|https?:\/\/\S+|\uE000\d+\uE001/g;
  // Aplica fn a la línea con lo intocable tapado (una marca por trozo) y lo destapa después
  function aparte(linea, fn, extra) {
    const partes = [];
    const tapa = (m) => { partes.push(m); return `\uE002${partes.length - 1}\uE003`; };
    let s = linea.replace(INTOCABLE, tapa);
    if (extra) s = s.replace(extra, tapa);
    s = fn(s);
    let a;
    do { a = s; s = s.replace(/\uE002(\d+)\uE003/g, (_, i) => partes[i]); } while (a !== s);
    return s;
  }

  /* ---------- Código pegado y párrafos que salían como código por llevar 4 espacios delante ---------- */
  const CODIGO = /^\s*(?:def \w+\(.*:|class \w+.*[:{]$|import [\w.]+(?: as \w+)?;?$|from [\w.]+ import |(?:for|while|if|elif|with) .+:$|(?:for|while|if) ?\(.*\)|else:|try:|except\b.*:|return\b.*|print\(.*\)|#include|(?:const|let|var|int|float|double|char|void) \w+.*[;{)]$|function \w*\(|[\w.[\], ]+ ?[-+*/]?= ?[^=].*[()[\];].*|[\w.]+\(.*\);?$|[{}]\s*;?$|\/\/ |SELECT .+ FROM )/;
  const LENGUAJES = { python: 'python', py: 'python', javascript: 'javascript', js: 'javascript', java: 'java', c: 'c', 'c++': 'cpp', cpp: 'cpp', bash: 'bash', sql: 'sql', html: 'html', css: 'css', matlab: 'matlab' };
  function codigo(lineas, guarda) {
    const out = [];
    for (let i = 0; i < lineas.length; i++) {
      let fin = i, n = 0;
      if (CODIGO.test(lineas[i]) && !/^ {4}/.test(lineas[i])) {
        for (let j = i; j < lineas.length; j++) {
          if (CODIGO.test(lineas[j])) { fin = j; n++; } else if (!vacia(lineas[j])) break;
        }
      }
      if (n < 3) { out.push(lineas[i]); continue; }
      const trozo = lineas.slice(i, fin + 1), todo = trozo.join('\n');
      let k = out.length - 1;
      while (k >= 0 && vacia(out[k])) k--;
      let leng = LENGUAJES[(out[k] || '').trim().toLowerCase()];
      if (leng) out.length = k;  // el nombre del lenguaje que se pega suelto encima pasa a la valla
      else leng = /^\s*(?:def |import |from \w+ import|elif |print\()/m.test(todo) ? 'python' : /#include/.test(todo) ? 'c' : /\b(?:const|let|function)\b|console\./.test(todo) ? 'javascript' : '';
      if (out.length && !vacia(out.at(-1))) out.push('');
      out.push(guarda(`\`\`\`${leng}\n${todo}\n\`\`\``));
      if (!vacia(lineas[fin + 1])) out.push('');
      i = fin;
    }
    return out;
  }
  function sangrados(lineas, guarda, arreglar) {
    let enLista = false;
    const out = [];
    for (let i = 0; i < lineas.length; i++) {
      const l = lineas[i];
      if (vacia(l)) { out.push(l); continue; }
      const sangria = /^(?: {4}|\t)/.test(l);
      if (!sangria) { enLista = esPunto(l); out.push(l); continue; }
      if (enLista || !vacia(lineas[i - 1])) { out.push(l); continue; }
      let fin = i;
      while (fin + 1 < lineas.length && /^(?: {4}|\t)\s*\S/.test(lineas[fin + 1])) fin++;
      const trozo = lineas.slice(i, fin + 1);
      const prosa = trozo.every((x) => palabras(x).length >= 5 && !CODIGO.test(x) && /\p{L}{4,}/u.test(x) && /[.,:;!?)»"]\s*$/.test(x));
      if (prosa && arreglar) out.push(...trozo.map((x) => x.trimStart()));
      else out.push(guarda(trozo.join('\n')));
      i = fin;
    }
    return out;
  }

  /* ---------- Títulos ---------- */
  const NO_TITULO = /^(?:est[oaes]+|es[oa]s?|se|si|no|pero|porque|adem[aá]s|y|o|e|es|son|hay|aunque|donde|tambi[eé]n|sin|con|en|de|seg[uú]n|as[ií]|entonces|luego|cuando|mientras|por tanto|por eso|por ejemplo|por lo|ejemplo|ejemplos|nota|importante|ojo|recuerda|atenci[oó]n|cuidado|truco|es decir|o sea|total|basicamente|básicamente|relacionado|fuente|fuentes)(?=[\s:,]|$)/i;
  const VERBOS = new Set('es son fue era eran está esta están estan hay tiene tienen hace hacen puede pueden da dan va van sabe debe deben existe existen ocurre pasa dice llama llaman llega sale queda sirve usa usan depende permite produce consiste aparece cambia significa surge funciona necesita vale muere crece se no me te nos'.split(' '));
  const NO_VERBO = /^(?:origen|imagen|volumen|orden|examen|r[eé]gimen|resumen|margen|joven|abdomen|germen|virgen|polen|gluten|tambien|bien|gran|pan|plan|tan|titan|volcan|iman|huracan|en|un|cien|quien|almacen|sarten|eden|aun|ocean|desorden|crimen|islam|aleman|dictamen|certamen|an|den)$/i;
  const conVerbo = (ps) => ps.some((p) => VERBOS.has(p.toLowerCase()) || (p.length >= 4 && /(?:an|en|aba|aban|ando|iendo|aron|ieron|ará|erá|irá|ió)$/.test(p) && !NO_VERBO.test(p)));
  const PREGUNTA = /^¿?(?:qué|cómo|por qué|cuándo|cuál(?:es)?|dónde|para qué|quién(?:es)?|cuánt[oa]s?)\s/i;
  const PREGUNTA_SIN_TILDE = /^(?:que (?:es|son|hace|hay|pasa|implica|significa|ocurre)|como (?:se|funciona|es|son|actua|afecta|calcular|hacer|medir)|por que|para que|cuando (?:se|usar)|donde (?:se|esta))\s/i;

  function cabeza(lineas, i) {
    const t = lineas[i].trim();
    if (!esProsa(lineas[i]) || t.length > 80 || /^\s{2,}/.test(lineas[i]) || /[*`$[\]{}=]/.test(t)) return null;
    if (!new RegExp(`^[¿¡"«]?[${MAYUS}\\d]`).test(t) && !PREGUNTA_SIN_TILDE.test(t)) return null;
    let j = i + 1;
    while (j < lineas.length && vacia(lineas[j])) j++;
    const sig = lineas[j];
    if (sig === undefined || esTitulo(sig)) return null;
    const ps = palabras(t), antes = lineas[i - 1];
    const suelta = vacia(antes) || esTitulo(antes) || BLOQUE.test(antes) || /[.!?:»)…]\s*$/.test(antes);
    const sigTexto = esProsa(sig) && palabras(sig).length >= 6;
    const pegada = j === i + 1;  // el texto va justo debajo
    if (!suelta) return null;
    // «1 Ley: Ley de la inercia», «Fase 2: …»
    if (/^(?:\d+[.ªº]*\s+\p{L}+|(?:ley|paso|fase|etapa|parte|tipo|caso|tema|cap[ií]tulo|nivel)\s+\d+)\s*:\s*\S/iu.test(t) && ps.length <= 10 && !/[.,;]$/.test(t) && sigTexto) return t;
    if (NO_TITULO.test(t) && !PREGUNTA.test(t)) return null;
    // «Función cerebral:» con su explicación debajo
    if (/:$/.test(t)) {
      const s = t.slice(0, -1).trim();
      return sigTexto && ps.length <= 5 && !/[,;.:]/.test(s) && (!conVerbo(ps) || PREGUNTA.test(t)) ? s : null;
    }
    if (/\?$/.test(t)) return ps.length <= 12 && (vacia(antes) || PREGUNTA.test(t)) && (sigTexto || esPunto(sig)) ? t : null;
    if (/[.,;!…)\]]$/.test(t) || /[,;:]/.test(t) || pegada || !(sigTexto || BLOQUE.test(sig) || (esPunto(sig) && !esTarea(sig)))) return null;
    if (PREGUNTA.test(t) || PREGUNTA_SIN_TILDE.test(t)) return ps.length >= 3 && ps.length <= 12 ? t : null;
    if (ps.length > 1 && t.length > 6 && t === t.toUpperCase() && /\p{L}{4}/u.test(t)) return ps.length <= 8 ? t : null;
    return ps.length <= 6 && ps.some((p) => p.length >= 4) && !/^\d/.test(t) && !conVerbo(ps) ? t : null;
  }

  function titulos(lineas) {
    let out = [], previo = 0;
    for (let i = 0; i < lineas.length; i++) {
      let l = lineas[i];
      if (/^#{1,6}[^#\s\d]/.test(l) && (/^##/.test(l) || (new RegExp(`^#[¿¡]?[${MAYUS}]`).test(l) && /\s/.test(l.trim())))) l = l.replace(/^(#+)/, '$1 ');
      if (esTitulo(l)) { previo = /^#+/.exec(l)[0].length; out.push(l.replace(/^(#+)\s+/, '$1 ').replace(/([^:])\s*:\s*$/, '$1')); continue; }
      const c = cabeza(lineas, i);
      if (!c) { out.push(l); continue; }
      if (!vacia(out.at(-1)) && out.length) out.push('');
      out.push(`${previo >= 2 ? '###' : '##'} ${c}`);
      if (!vacia(lineas[i + 1])) out.push('');
    }
    // Un solo título de nivel 1 (el de la nota) y sin saltos de nivel: de # a ###, no
    const niveles = out.map((l) => (esTitulo(l) ? /^#+/.exec(l)[0].length : 0));
    const primera = out.findIndex((l) => !vacia(l));
    const unos = niveles.filter((n) => n === 1).length;
    const bajar = unos > 1 || (unos === 1 && niveles[primera] !== 1);
    const pila = [];
    out = out.map((l, i) => {
      if (!niveles[i]) return l;
      const esNota = i === primera && niveles[i] === 1;
      const n = Math.min(6, niveles[i] + (bajar && !esNota ? 1 : 0));
      while (pila.length && pila.at(-1).n >= n) pila.pop();
      const nuevo = esNota ? 1 : Math.min(n, pila.length ? pila.at(-1).nuevo + 1 : 2);
      pila.push({ n, nuevo });
      return l.replace(/^#+/, '#'.repeat(nuevo));
    });
    return out;
  }

  /* ---------- Listas ---------- */
  const ETIQUETA = new RegExp(`^([${MAYUS}¿][^:.,;*\`$\\[\\]{}=|\\uE002]{1,60}?)\\s*:\\s+(\\S.*)$`);
  // «El efecto del puntero láser: Si apuntas…» → [etiqueta, texto]
  function etiqueta(l) {
    if (!esProsa(l)) return null;
    const m = ETIQUETA.exec(l.trim());
    if (!m || NO_TITULO.test(m[1])) return null;
    const n = palabras(m[1]).length, mayus = new RegExp(`^["«¿¡]?[${MAYUS}]`).test(m[2]);
    if (palabras(m[2]).length < 4 || n > 8 || (!mayus && (n > 4 || conVerbo(palabras(m[1]))))) return null;
    return [m[1].trim(), m[2]];
  }
  function enumeracionEnLinea(l) {
    if (!esProsa(l) && !/^\s*1[.)]\s/.test(l)) return null;
    const m = [...l.matchAll(/(^|[\s:;,.])(\d{1,2})([.)])\s+(?=\S)/g)];
    const serie = [];
    m.forEach((x) => { if (+x[2] === serie.length + 1 && (!serie.length || x[3] === serie[0][3])) serie.push(x); });
    if (serie.length < (serie[0]?.[3] === ')' ? 2 : 3)) return null;
    const ini = serie.map((x) => x.index + x[1].length);
    const intro = l.slice(0, ini[0]).trim();
    if (intro && !/[:.]$/.test(intro)) return null;
    const puntos = serie.map((x, k) => `${k + 1}. ${l.slice(ini[k] + x[2].length + 1, ini[k + 1]).trim()}`);
    if (puntos.some((p) => palabras(p).length < 2)) return null;
    return [...(intro ? [intro, ''] : []), ...puntos];
  }
  function listas(lineas) {
    let l = lineas.slice();
    const vecina = (i, re) => re.test(l[i - 1] || '') || re.test(l[i + 1] || '');
    const pegado = /^\s*-\p{L}/u, pegadoNum = /^\s*\d{1,2}[.)]\p{L}/u, raya = /^\s*[–—]\s+\S/;
    l = l.map((x, i) => {
      if (vacia(x) || BLOQUE.test(x) || x.includes('>>')) return x;
      if (/^\s*[•·▪◦●○‣∙]\s*\S/.test(x)) return x.replace(/^(\s*)[•·▪◦●○‣∙]\s*/, '$1- ');
      if (raya.test(x) && vecina(i, raya)) return x.replace(/^(\s*)[–—]\s+/, '$1- ');
      if (pegado.test(x) && vecina(i, pegado)) return x.replace(/^(\s*)-/, '$1- ');
      if (pegadoNum.test(x) && vecina(i, pegadoNum)) return x.replace(/^(\s*\d+)[.)]/, '$1. ');
      return x.replace(/^(\s*\d{1,2})\)\s+/, '$1. ');
    }).flatMap((x) => enumeracionEnLinea(x) || [x]);

    const out = [];
    for (let i = 0; i < l.length; i++) {
      // Dos o más «Nombre: explicación» seguidos (con o sin línea en blanco entre medias)
      const grupo = [];
      let j = i, fin = i;
      for (; j < l.length; j++) {
        if (vacia(l[j])) continue;
        const e = etiqueta(l[j]);
        if (!e) break;
        grupo.push(e);
        fin = j;
      }
      if (grupo.length >= 2) {
        if (out.length && !vacia(out.at(-1))) out.push('');
        grupo.forEach(([a, b]) => out.push(`- **${a}**: ${b}`));
        if (!vacia(l[fin + 1])) out.push('');
        i = fin;
        continue;
      }
      out.push(l[i]);
      // Tras «…:», varias líneas cortas seguidas son sus puntos
      if (/:\s*$/.test(l[i]) && esProsa(l[i])) {
        let a = i + 1;
        if (vacia(l[a]) && !vacia(l[a + 1])) a++;
        let b = a;
        while (b < l.length && esProsa(l[b]) && !/:\s*$/.test(l[b])) b++;
        const run = l.slice(a, b);
        const corta = run.every((x) => palabras(x).length <= 14 && palabras(x).length >= 1 && !x.includes('=') && /\p{L}{3}/u.test(x) && !CODIGO.test(x));
        if (corta && run.length >= (run.some((x) => /\.\s*$/.test(x)) ? 3 : 2) && vacia(l[b])) {
          for (let k = i + 1; k < a; k++) out.push(l[k]);
          run.forEach((x) => out.push(`- ${x.trim()}`));
          i = b - 1;
        }
      }
    }
    // Un párrafo pegado al último punto se pinta DENTRO de él: una línea en blanco lo saca
    return out.flatMap((x, i) => (esProsa(x) && new RegExp(`^["«¿¡]?[${MAYUS}]`).test(x) && i && esPunto(out[i - 1]) ? ['', x] : [x]));
  }

  /* ---------- Tablas y avisos ---------- */
  function tablas(lineas) {
    const out = [];
    const celdas = (x) => (x.includes('\t') ? x.trim().split(/\t+/) : x.trim().replace(/^\||\|$/g, '').split('|')).map((c) => c.trim());
    const esFila = (x) => !vacia(x) && !BLOQUE.test(x) && !x.includes('>>') && !x.includes('[[') && !x.includes('$') && !/^\s*(?:[-*+]|\d+[.)]|#{1,6}|>)\s/.test(x) && (/\S\t+\S/.test(x) || /\S\s*\|\s*\S/.test(x));
    for (let i = 0; i < lineas.length; i++) {
      let j = i;
      while (j < lineas.length && esFila(lineas[j])) j++;
      const run = lineas.slice(i, j), filas = run.map(celdas), n = filas[0]?.length;
      const separada = run.some((x) => /^\s*\|?\s*:?-{2,}/.test(x));
      if (run.length < 2 || n < 2 || separada || filas.some((f) => f.length !== n)) { out.push(...(run.length ? run : [lineas[i]])); i = Math.max(i, j - 1); continue; }
      if (out.length && !vacia(out.at(-1))) out.push('');
      const fila = (f) => `| ${f.join(' | ')} |`;
      out.push(fila(filas[0]), fila(filas[0].map(() => '---')), ...filas.slice(1).map(fila));
      if (!vacia(lineas[j])) out.push('');
      i = j - 1;
    }
    return out;
  }
  const AVISO = /^(importante|ojo|nota|recuerda|atenci[oó]n|cuidado|ejemplo|truco)\s*:\s*(\S.*)$/i;
  function avisos(lineas) {
    return lineas.flatMap((l, i) => {
      const m = esProsa(l) && AVISO.exec(l.trim());
      if (!m || palabras(m[2]).length < 3) return [l];
      return [...(i && !vacia(lineas[i - 1]) ? [''] : []), `> **${m[1][0].toUpperCase()}${m[1].slice(1)}:** ${m[2]}`, ...(vacia(lineas[i + 1]) ? [] : [''])];
    });
  }

  /* ---------- Fórmulas ---------- */
  const NO_VAR = new Set('de la el en es se no si un al lo su me te mi tu ya ha he va yo le os ni'.split(' '));
  const VAR = '[A-Za-zΑ-Ωα-ω]{1,2}', NUM = '\\d+(?:[.,]\\d+)?';
  const TERM = `(?:${NUM}|${VAR})`, OP = '\\s?[*/·⋅×^+−-]\\s?';
  const IGUALDAD = new RegExp(`(?<![\\p{L}\\p{N}_.])(?<![/*=(+^−]\\s?)(?<!\\S ?[−-] ?)(${VAR}) ?= ?(${TERM}(?:${OP}${TERM})+)(?![\\p{L}\\p{N}_^(=*/]|\\s?[*/^=+]|[.,]\\d|\\s?[A-Za-z]{1,2}\\s?[*/^=])`, 'gu');
  const POTENCIA = new RegExp(`(?<![\\p{L}\\p{N}_.,^/*]|[*/^=+−-]\\s)((?:${NUM}\\s?[x×·*]\\s?)?${NUM}) ?\\^ ?([-−]?\\d+)(?![\\p{L}\\p{N}_^]|[.,]\\d|\\s?[*/^=+])`, 'gu');
  function latex(x) {
    return x.trim().replace(/−/g, '-').replace(/\s?\^\s?\(?(-?[\p{L}\p{N}]+)\)?/gu, (_, e) => (e.length > 1 ? `^{${e}}` : `^${e}`))
      .replace(/(\d),(\d)/g, '$1{,}$2').replace(/(\d)\s?[x×]\s?(?=\d)/g, '$1 \\times ').replace(/\s*[*·⋅]\s*/g, ' \\cdot ').replace(/<=|≤/g, '\\le ').replace(/>=|≥/g, '\\ge ')
      .replace(/\bsqrt\(([^()]+)\)/g, '\\sqrt{$1}').replace(/\b(sin|cos|tan|log|ln|exp)\b/g, '\\$1').replace(/\s*=\s*/g, ' = ').replace(/ {2,}/g, ' ').trim();
  }
  // La línea entera es una ecuación (y no una copiada de una web, que llega repetida y sin sus exponentes)
  function ecuacion(l) {
    const t = l.trim().replace(/[.,;]$/, '');
    if (!/[=≈<>≤≥∝]/.test(t) || t.length > 90 || !/^[\p{L}\p{N}(]/u.test(t) || /[=+*/^≈<>(-]$/.test(t) || /[\\$%#&_{}"':;?!|√\u200b[\]]|\/\s*\^|\^\s*[*/^]|->|=>|==/.test(t)) return false;
    if (/\p{L}\d/u.test(t) || !/\p{L}/u.test(t)) return false;
    if ((t.match(/\(/g) || []).length !== (t.match(/\)/g) || []).length) return false;
    const ps = t.match(/\p{L}+/gu);
    return ps.every((p) => p.length <= 2 ? !NO_VAR.has(p.toLowerCase()) || /^[A-Z]/.test(p) : /^(?:sin|cos|tan|log|exp|sqrt|max|min)$/.test(p)) && /[=≈<>≤≥∝]\s*[\p{L}\p{N}(-]/u.test(t);
  }
  const apretada = (l) => (l || '').replace(/[\s\u200b\u2009\u200a]/g, '');
  function formulas(lineas, guarda) {
    const out = [];
    lineas.forEach((l, i) => {
      if (vacia(l) || BLOQUE.test(l) || esTitulo(l) || esTarea(l) || /^\s*[|<]|>>/.test(l)) { out.push(l); return; }
      const repetida = [lineas[i - 1], lineas[i + 1]].some((x) => apretada(x) === apretada(l));
      if (esProsa(l) && ecuacion(l) && !repetida) {
        if (out.length && !vacia(out.at(-1))) out.push('');
        out.push(guarda(`$$${latex(l.trim().replace(/[.,;]$/, ''))}$$`));
        if (!vacia(lineas[i + 1])) out.push('');
        return;
      }
      if (repetida) { out.push(l); return; }
      out.push(aparte(l, (s) => s
        .replace(IGUALDAD, (m, v, e) => ([v, ...(e.match(/\p{L}+/gu) || [])].some((x) => NO_VAR.has(x)) ? m : `$${latex(`${v} = ${e}`)}$`))
        .replace(/\$[^$]+\$|[^$]+/g, (z) => (z[0] === '$' ? z : z.replace(POTENCIA, (_, b, e) => `$${latex(`${b}^${e}`)}$`)))));
    });
    return out;
  }

  /* ---------- Negritas ---------- */
  const CORTE = /^(?:que|y|e|o|u|en|con|para|por|cuando|donde|es|son|esta|está|como|porque|pero|si|se|a|lo|le|fue|era|ya|hace|tiene|sin|desde|entre|hasta|aunque|ni|no|esto|este|cual|cuyo|cuya|debido|lo)$/i;
  const PRESENTA = /(?:\bse (?:les? )?(?:llaman?|denominan?|conocen? como)|\b(?:llamad|denominad|conocid)[oa]s?(?: como)?)\s+(?:(?:el|la|los|las|un|una|lo)\s+)?/giu;
  function negritas(lineas, titulo) {
    const clave = (t) => window.Enlaces.clave(t);
    const hechas = new Set((lineas.join('\n').match(/\*\*[^*\n]+\*\*/g) || []).map((b) => clave(b)));
    const total = palabras(lineas.join(' ')).length;
    let quedan = 1 + Math.floor(total / 80) - Math.floor(hechas.size / 2);
    const corto = String(titulo || '').split(/[:(¿?]/)[0].trim().replace(/^(?:el|la|los|las|un|una|unos|unas)\s+(?=\S)/i, ''), kt = clave(corto), n = palabras(corto).length;
    let intentos = kt && n <= 5 && ![...hechas].some((h) => h === kt || h.includes(kt)) ? 3 : 0;
    return lineas.map((l) => {
      const e = quedan > 0 && !l.includes('**') && etiqueta(l);  // una sola «Nombre: Explicación»
      if (e && new RegExp(`^["«¿¡]?[${MAYUS}]`).test(e[1]) && palabras(e[0]).length <= 8) { quedan--; return `**${e[0]}**: ${e[1]}`; }
      if (!esProsa(l) && !(esPunto(l) && !esTarea(l) && !l.includes('>>'))) return l;
      let puesta = false;
      const marca = (s, ini, fin) => { puesta = true; return `${s.slice(0, ini)}**${s.slice(ini, fin)}**${s.slice(fin)}`; };
      return aparte(l, (s) => {
        // El término de la nota, en uno de los tres primeros párrafos
        if (intentos > 0 && esProsa(l)) {
          intentos--;
          const ws = [...s.matchAll(/[\p{L}\p{N}]+/gu)];
          for (let i = 0; i + n <= ws.length; i++) {
            const ini = ws[i].index, fin = ws[i + n - 1].index + ws[i + n - 1][0].length;
            if (/[\uE002*]/.test(s.slice(Math.max(0, ini - 1), fin + 1)) || clave(s.slice(ini, fin)) !== kt) continue;
            const antes = s.slice(0, ini), sigue = s.slice(fin);
            // «la Relatividad Especial» no es «Relatividad»; y en otro número («una montaña de…») solo si abre la frase
            if (/^ \p{Lu}/u.test(sigue) && /\p{L}/u.test(antes) && /^\p{Lu}/u.test(s[ini])) continue;
            if (n === 1 && plana(ws[i][0]) !== plana(corto) && palabras(antes).length > 2) continue;
            intentos = 0;
            hechas.add(kt);
            return marca(s, ini, fin);
          }
        }
        // Un término que se presenta: «esto se llama Generación del segundo armónico»
        for (const m of quedan > 0 && !s.includes('**') ? s.matchAll(PRESENTA) : []) {
          const ini = m.index + m[0].length, resto = s.slice(ini);
          const ws = [];
          let fin = 0, cerrado = false;
          for (const w of resto.matchAll(/([\p{L}\p{N}-]+)([^\p{L}\p{N}-]*)/gu)) {
            if (w.index !== fin && ws.length === 0) break;
            if (CORTE.test(w[1])) { cerrado = ws.length > 0; break; }
            ws.push(w);
            fin = w.index + w[0].length;
            if (/[^\s]/.test(w[2]) || fin >= resto.length) { cerrado = true; break; }
            if (ws.length > 5) break;
          }
          while (ws.length && /^(?:de|del|al|la|el|los|las|un|una|asi|así|tambien|también|muy|mas|más)$/i.test(ws.at(-1)[1])) ws.pop();
          if (!cerrado || !ws.length || ws.length > 5 || /^(?:asi|así|tambien|también|muy|de|a|comunmente|comúnmente)$/i.test(ws[0][1])) continue;
          const ult = ws.at(-1), hasta = ini + ult.index + ult[1].length, k = clave(s.slice(ini, hasta));
          if (hechas.has(k) || k.length < 3 || s.slice(ini, hasta).includes('\uE002')) continue;
          hechas.add(k);
          quedan--;
          return marca(s, ini, hasta);
        }
        return s;
      }, puesta ? null : /\*\*[^*]+\*\*|\*[^*\s][^*]*\*/g);
    });
  }

  /* ---------- Párrafos ---------- */
  const CONECTOR = /^(?:por ejemplo|en cambio|sin embargo|adem[aá]s|por otro lado|por otra parte|por eso|por tanto|por lo tanto|entonces|despu[eé]s|luego|tambi[eé]n|aunque|pero|esto|al final|ahora bien|la raz[oó]n|el problema|en resumen|si )/i;
  function partir(l) {
    if (palabras(l).length < 110) return [l];
    const frases = [];
    aparte(l, (s) => {
      let a = 0;
      for (const m of s.matchAll(new RegExp(`(?:\\p{Ll}{3,}|\\d|[)»"\\uE003*])[.!?…]+["»)]?(\\s+)(?=["«¿¡*]{0,3}[${MAYUS}\\uE002])`, 'gu'))) {
        const b = m.index + m[0].length;
        frases.push(s.slice(a, b - m[1].length));
        a = b;
      }
      frases.push(s.slice(a));
      return s;
    });
    // Con trozos tapados no se puede cortar por índices: se corta por el texto ya destapado, frase a frase
    const marcas = l.match(INTOCABLE) || [];
    let k = 0;
    const reales = frases.map((f) => f.replace(/\uE002\d+\uE003/g, () => marcas[k++]));
    const out = [];
    let acc = [];
    const largo = (fs) => fs.reduce((t, f) => t + palabras(f).length, 0);
    reales.forEach((f, i) => {
      acc.push(f);
      const va = largo(acc), queda = largo(reales.slice(i + 1));
      if (queda >= 30 && va >= 45 && (CONECTOR.test(reales[i + 1]) || va >= 75)) { out.push(acc.join(' ')); acc = []; }
    });
    if (acc.length) out.push(acc.join(' '));
    return out;
  }
  function parrafos(lineas) {
    const out = [];
    lineas.forEach((l) => {
      const largo = esProsa(l) && !/^\s{2,}/.test(l);
      const ant = out.at(-1);
      if (largo && !vacia(ant) && esProsa(ant) && palabras(ant).length >= 15 && palabras(l).length >= 15 && /[.!?…»)]\s*$/.test(ant) && new RegExp(`^["«¿¡]?[${MAYUS}]`).test(l)) out.push('');
      (largo ? partir(l) : [l]).forEach((p, i) => { if (i) out.push(''); out.push(p); });
    });
    return out;
  }

  /* ---------- Limpieza ---------- */
  const COMUNES = 'si|el|la|en|un|no|lo|es|de|al|su|los|las|una|uno|por|con|del|que|sin|para|pero|esto|este|esta|como|cuando|todo|tras|según|segun|aunque|también|tambien|cada|entre|desde|hay|son|porque|además|ademas';
  const DOBLE = new RegExp(`(^|[.!?:,;]\\s+|^(?:#{1,6}|[-*+>]|\\d+\\.)\\s+)([${MAYUS}]{2}[${MINUS}]*)(?=\\s+[${MINUS}])`, 'g');
  const esComun = new RegExp(`^(?:${COMUNES})$`, 'i');
  function limpiar(l) {
    if (BLOQUE.test(l) || esTarea(l) || l.includes('>>') || /^\s*\|/.test(l)) return l;
    if (/^\s*(?:[-*+]|\d+\.)\s*$/.test(l)) return l;  // un punto aún sin escribir: sin su espacio deja de ser lista
    const sangria = /^\s*/.exec(l)[0];
    return sangria + aparte(l.trim(), (s) => s
      .replace(/\u200b/g, '')
      .replace(/[ \u00a0]{2,}/g, ' ')
      .replace(/ +([,;])(?=\s|$|\p{L})/gu, '$1')
      .replace(/(\p{L}|\)) +([.:])(?=\s|$)/gu, '$1$2')
      .replace(/(\p{Ll}{3}[)"»]?)([,;])(?=\p{L}{2})/gu, '$1$2 ')
      .replace(new RegExp(`([${MINUS}]{3})\\.(?=[${MAYUS}][${MINUS}]{2,}\\s)`, 'g'), '$1. ')
      .replace(/\(\s+(?=\S)/g, '(').replace(/([^\s(])\s+\)/g, '$1)')
      .replace(/(^|\s)(?:-+>|=>)(?=\s|$)/g, '$1→')
      .replace(DOBLE, (m, a, w) => {
        if (!esComun.test(w) && !/^LL[a-záéíóú]{3,}$/.test(w)) return m;
        const b = w.toLowerCase();
        return a + (/^[,;]/.test(a) ? b : b[0].toUpperCase() + b.slice(1));
      }));
  }
  function blancos(lineas) {
    const out = [];
    lineas.forEach((l) => {
      const ant = out.at(-1);
      if (vacia(l)) { if (out.length && !vacia(ant)) out.push(''); return; }
      if (out.length && !vacia(ant) && (esTitulo(l) || esTitulo(ant))) out.push('');
      out.push(l);
    });
    while (out.length && vacia(out.at(-1))) out.pop();
    return out;
  }

  /* ---------- Todo junto ---------- */
  function pasada(texto, titulo, va) {
    const { t, guarda, volver } = apartar(texto);
    let l = t.split('\n');
    if (va('bloques')) l = codigo(l, guarda);
    l = sangrados(l, guarda, va('parrafos'));
    if (va('bloques')) l = avisos(tablas(l));
    if (va('listas')) l = listas(l);
    if (va('titulos')) l = titulos(l);
    if (va('formulas')) l = formulas(l, guarda);
    if (va('negritas')) l = negritas(l, titulo);
    if (va('parrafos')) l = parrafos(l);
    if (va('limpieza')) l = blancos(l.map(limpiar));
    return volver(l.join('\n'));
  }
  function dar(texto, { titulo = '', sin = [] } = {}) {
    const va = (r) => !sin.includes(r);
    let t = String(texto || '').replace(/\r\n?/g, '\n');
    const final = /\n*$/.exec(t)[0];
    // Una regla abre la puerta a otra (quitar espacios deja ver un título): se repite hasta que no cambia nada
    for (let k = 0; k < 5; k++) { const n = pasada(t, titulo, va); if (n === t) break; t = n; }
    return t.replace(/\n*$/, '') + (t.trim() ? final.slice(0, va('limpieza') ? 1 : undefined) : final);
  }

  /* ---------- Cambio a cambio ----------
     Las palabras son las mismas antes y después, así que las líneas se emparejan por lo que dicen: cada parte es el
     menor grupo de líneas que dice lo mismo a los dos lados. */
  const dice = (l) => (l || '').replace(/\\[a-z]+/gi, '').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();
  const VALLA = /^\s*```/;
  function tipo(a, b) {
    const nueva = (re) => b.filter((l) => re.test(l)).length !== a.filter((l) => re.test(l)).length;
    const cuenta = (ls, t) => ls.join('\n').split(t).length;
    if (nueva(VALLA)) return 'codigo';
    if (b.some((l) => esTitulo(l) && !a.includes(l) && !a.some((x) => esTitulo(x) && limpiar(x) === l))) return 'titulo';
    if (nueva(/^\s*\|/) || nueva(/^\| --- /)) return 'tabla';
    if (nueva(/^> /)) return 'aviso';
    if (nueva(/^\s*(?:[-*+]|\d+\.)\s/)) return 'lista';
    if (cuenta(a, '$') !== cuenta(b, '$')) return 'formula';
    if (cuenta(a, '**') !== cuenta(b, '**')) return 'negrita';
    if (b.filter((l) => !vacia(l)).length > a.filter((l) => !vacia(l)).length || a.some((l) => /^(?: {4}|\t)/.test(l))) return 'parrafo';
    return 'limpieza';
  }
  function partes(antes, despues) {
    const A = antes.split('\n'), B = despues.split('\n'), segs = [];
    let i = 0, j = 0;
    while (i < A.length || j < B.length) {
      const a = [], b = [];
      // El cierre de una valla nueva o la raya de una tabla no tienen pareja al otro lado
      if (j < B.length && B[j] !== A[i] && /^\s*(?:```\s*$|\| ---)/.test(B[j])) b.push(B[j++]);
      else if ((i < A.length && vacia(A[i])) || (j < B.length && vacia(B[j]))) {
        while (i < A.length && vacia(A[i])) a.push(A[i++]);
        while (j < B.length && vacia(B[j])) b.push(B[j++]);
      } else if (A[i] === B[j]) { a.push(A[i++]); b.push(B[j++]); } else {
        let da = '', db = '';
        const masA = () => { da += dice(A[i]); a.push(A[i++]); };
        const masB = () => {
          const leng = VALLA.test(B[j]) && !VALLA.test(A[i] || '') && !a.some((x) => dice(x) === dice(B[j])) && dice(A[i]) !== dice(B[j]);
          if (!leng) db += dice(B[j]);  // el lenguaje que se pone en la valla no estaba en el texto
          b.push(B[j++]);
        };
        if (j < B.length) masB();
        if (i < A.length) masA();
        while (da !== db && (i < A.length || j < B.length)) { if ((da.length > db.length && j < B.length) || i >= A.length) masB(); else masA(); }
        // Lo que no dice nada (cierre de la valla, rayas de una tabla) va con lo de encima
        while (j < B.length && !vacia(B[j]) && !dice(B[j]) && B[j] !== A[i]) b.push(B[j++]);
      }
      segs.push({ a, b });
    }
    const igual = (s) => s.a.join('\n') === s.b.join('\n') && s.a.length === s.b.length;
    const blanca = (s) => [...s.a, ...s.b].every(vacia);
    // Juntos lo que no se entiende por separado: el bloque de código entero, las filas de una tabla, los puntos de una
    // lista, y las líneas en blanco con el cambio que las pide
    const out = [];
    const suma = (x, y) => { x.a.push(...y.a); x.b.push(...y.b); };
    const abierta = (s) => (s.b.filter((l) => VALLA.test(l)).length - s.a.filter((l) => VALLA.test(l)).length) % 2 !== 0;
    const clase = (s) => (igual(s) || blanca(s) ? '' : tipo(s.a, s.b));
    segs.forEach((s, k) => {
      const u = out.at(-1);
      if (u && abierta(u)) { suma(u, s); return; }
      const c = clase(s), cu = u && clase(u);
      if (u && ((c && (c === 'lista' || c === 'tabla') && c === cu) || (u.une && !igual(s)))) { suma(u, s); u.une = false; return; }
      if (blanca(s) && !igual(s)) {
        const sig = segs[k + 1], cs = sig && clase(sig);
        if (u && cs && cs === cu && (cs === 'lista' || cs === 'tabla')) { suma(u, s); return; }
        if (cs && cs !== 'limpieza' && cs !== 'negrita') { out.push({ a: [...s.a], b: [...s.b], une: true }); return; }
        if (cu && cu !== 'limpieza' && cu !== 'negrita') { suma(u, s); return; }
      }
      out.push({ a: [...s.a], b: [...s.b] });
    });
    return out.map((s) => ({ antes: s.a, despues: s.b, tipo: igual(s) ? null : blanca(s) ? 'limpieza' : tipo(s.a, s.b) }));
  }
  const unir = (ps, va) => ps.flatMap((p) => (p.tipo && va(p) ? p.despues : p.antes)).join('\n');

  window.Formato = { dar, partes, unir, REGLAS };
})();
