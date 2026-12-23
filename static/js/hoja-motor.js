/* ==========================================================================
   hoja-motor.js — el motor de las hojas de cálculo (window.HojaMotor), puro: sin DOM ni red.
   Lo usan la rejilla (hoja.js), las tarjetas de las tareas vinculadas y los tests (tests/js/hoja-motor.test.mjs).

     const L = HojaMotor.libro(doc)        doc = { celdas: { A1: 'x', B2: 4, C2: true, D2: '=B2*2' }, cols, filas, … }
     L.valor('D2')     → 8                 número, texto, booleano o error ({ error: '#DIV/0!' })
     L.mostrar('D2')   → '8'               con el formato de su columna (moneda, %, fecha, casilla…)
     L.editar('D2')    → '=B2*2'           lo que se ve al editar (números con coma decimal, fechas dd/mm/aaaa)
     HojaMotor.entrada('3,5', tipo)        → 3.5   lo que se guarda de lo que se escribe
     HojaMotor.ajustar(doc, { eje: 'fila'|'col', en, n, quitar })  → doc nuevo con las referencias movidas
     HojaMotor.desplazar('=A1+$B$1', dc, df)  → fórmula copiada dc columnas y df filas más allá (respeta «$»)
     HojaMotor.refs('=SUMA(A1:B2)+C3')     → [{ c1, r1, c2, r2 }]  rangos que usa (para resaltarlos)

   Fórmulas: «=» y luego operadores + - * / ^ & % = <> < > <= >=, referencias A1, $A$1, rangos A1:B5 y columnas
   enteras A:A. Los argumentos se separan con «;» o «,»; «3,5» es tres coma cinco fuera de una función y dentro de
   una que separa con «;» (SUMA(1,5;2) = 3,5; SUMA(1,5) = 6). Funciones en
   español y en inglés (SUMA o SUM). BUSCARV y COINCIDIR buscan por defecto el valor exacto (más fácil que Excel).
   Errores: #REF! #DIV/0! #NOMBRE? #VALOR! #CICLO! #N/A #NUM!
   ========================================================================== */
(function () {
  'use strict';

  /* ---------- Valores ---------- */
  const E = { REF: '#REF!', DIV: '#DIV/0!', NOMBRE: '#NOMBRE?', VALOR: '#VALOR!', CICLO: '#CICLO!', NA: '#N/A', NUM: '#NUM!' };
  const ERRORES = new Set(Object.values(E));
  const err = (e) => ({ error: e });
  const esErr = (v) => v !== null && typeof v === 'object' && 'error' in v;
  class Rango { constructor(c1, r1, c2, r2) { Object.assign(this, { c1, r1, c2, r2 }); } }

  /* ---------- Referencias ---------- */
  const colNum = (l) => [...l.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
  function colLetras(n) {
    let s = '';
    while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = Math.floor((n - 1) / 26); }
    return s;
  }
  const ref = (c, r) => `${colLetras(c)}${r}`;
  function parseRef(s) {
    const m = /^\$?([A-Za-z]{1,2})\$?(\d+)$/.exec(String(s).trim());
    return m ? { c: colNum(m[1]), r: Number(m[2]) } : null;
  }

  /* ---------- Fechas: número de serie como Excel (días desde el 30/12/1899) ---------- */
  const BASE = Date.UTC(1899, 11, 30);
  const DIA = 86400000;
  const serie = (y, m, d) => Math.round((Date.UTC(y, m - 1, d) - BASE) / DIA);
  function deSerie(n) {
    const d = new Date(BASE + Math.floor(n) * DIA);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
  }
  const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  function hoy() { const d = new Date(); return serie(d.getFullYear(), d.getMonth() + 1, d.getDate()); }
  const pad = (n) => String(n).padStart(2, '0');
  const fechaTexto = (n) => { const f = deSerie(n); return `${pad(f.d)}/${pad(f.m)}/${f.y}`; };

  /* ---------- Números escritos a la española ---------- */
  function numeroDe(texto) {
    let s = String(texto).trim().replace(/\u00a0/g, ' ');
    if (!s) return null;
    let pct = false;
    if (/%$/.test(s)) { pct = true; s = s.slice(0, -1).trim(); }
    s = s.replace(/^€\s*|\s*€$/g, '').replace(/\s/g, '');
    if (!/^[+-]?(\d[\d.,]*|[.,]\d+)([eE][+-]?\d+)?$/.test(s)) return null;
    if (s.includes('.') && s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    else if (s.includes(',')) { if ((s.match(/,/g) || []).length > 1) return null; s = s.replace(',', '.'); }
    else if (/^[+-]?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    const n = Number(s);
    if (!Number.isFinite(n)) return null;
    return pct ? n / 100 : n;
  }
  function fechaDe(texto) {
    const s = String(texto).trim();
    let m = ISO_RE.exec(s);
    if (m) return valida(+m[1], +m[2], +m[3]);
    m = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?$/.exec(s);
    if (!m) return null;
    let y = m[3] ? +m[3] : new Date().getFullYear();
    if (y < 100) y += 2000;
    return valida(y, +m[2], +m[1]);
  }
  function valida(y, m, d) {
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const f = new Date(Date.UTC(y, m - 1, d));
    return f.getUTCMonth() === m - 1 ? `${y}-${pad(m)}-${pad(d)}` : null;
  }
  const SI_TXT = new Set(['si', 'sí', 'x', 'v', 'verdadero', 'true', '1', 'hecho', 'ok']);
  const NO_TXT = new Set(['no', 'falso', 'false', '0']);

  /** Lo que se guarda de lo que se escribe en una celda (según el tipo de su columna). null = vaciarla. */
  function entrada(texto, tipo = 'auto') {
    if (texto === null || texto === undefined) return null;
    if (typeof texto !== 'string') return texto;
    const s = texto.trim();
    if (!s) return null;
    if (s.startsWith('=') && s.length > 1) return s;
    const low = s.toLowerCase();
    if (tipo === 'casilla') {
      if (SI_TXT.has(low)) return true;
      if (NO_TXT.has(low)) return false;
    }
    if (low === 'verdadero' || low === 'true') return true;
    if (low === 'falso' || low === 'false') return false;
    if (tipo === 'texto') return texto;
    if (tipo === 'fecha' || tipo === 'auto') { const f = fechaDe(s); if (f) return f; }
    const n = numeroDe(s);
    if (n !== null) return tipo === 'porcentaje' && !/%$/.test(s) && Math.abs(n) > 1 ? n / 100 : n;
    return texto;
  }

  /* ---------- Fórmulas: tokens ---------- */
  const ID_RE = /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ_][A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9_.]*/y;
  const REF_RE = /(\$?)([A-Za-z]{1,2})(\$?)(\d+)(?![A-Za-z0-9_(])/y;
  const COLS_RE = /(\$?)([A-Za-z]{1,2}):(\$?)([A-Za-z]{1,2})(?![A-Za-z0-9_(])/y;
  const NUM_RE = /(\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
  const NUM_COMA_RE = /\d+,\d+(?![\d,])/y;
  const ERR_RE = /#(REF!|DIV\/0!|NOMBRE\?|NAME\?|VALOR!|VALUE!|CICLO!|N\/A|NUM!)/y;

  function tokens(src) {
    const out = [];
    // Por cada «(»: { fn, pc }: si es de una función y si esa llamada usa «;» (entonces su coma es decimal: SUMA(1,5;2))
    const pila = [];
    const usaPuntoYComa = (desde) => {  // ¿hay un «;» en este nivel de paréntesis, antes de cerrarlo?
      let nivel = 0, comillas = false;
      for (let k = desde; k < src.length; k++) {
        const c = src[k];
        if (c === '"') comillas = !comillas;
        else if (comillas) continue;
        else if (c === '(') nivel++;
        else if (c === ')') { if (nivel === 0) return false; nivel--; }
        else if (c === ';' && nivel === 0) return true;
      }
      return false;
    };
    const comaDecimal = () => { const f = [...pila].reverse().find((e) => e.fn); return !f || f.pc; };
    let i = 0;
    const at = (re) => { re.lastIndex = i; return re.exec(src); };
    while (i < src.length) {
      const ch = src[i];
      if (/\s/.test(ch)) { i++; continue; }
      const ini = i;
      let m;
      if (ch === '"') {
        let s = '';
        i++;
        while (i < src.length) {
          if (src[i] === '"') { if (src[i + 1] === '"') { s += '"'; i += 2; continue; } break; }
          s += src[i++];
        }
        if (src[i] !== '"') throw new SyntaxError('Falta cerrar las comillas');
        i++;
        out.push({ t: 'str', v: s, ini, fin: i });
        continue;
      }
      if ((m = at(ERR_RE))) { i += m[0].length; out.push({ t: 'err', v: normErr(m[0]), ini, fin: i }); continue; }
      if (/\d/.test(ch) || (ch === '.' && /\d/.test(src[i + 1] || ''))) {
        if (comaDecimal() && (m = at(NUM_COMA_RE))) {  // fuera de una función (o en una con «;»), «3,5» es un decimal
          i += m[0].length; out.push({ t: 'num', v: Number(m[0].replace(',', '.')), ini, fin: i }); continue;
        }
        m = at(NUM_RE); i += m[0].length; out.push({ t: 'num', v: Number(m[0]), ini, fin: i }); continue;
      }
      if (ch === '$' || /[A-Za-z]/.test(ch)) {
        if ((m = at(COLS_RE))) {
          i += m[0].length;
          out.push({ t: 'cols', a: { c: colNum(m[2]), ac: !!m[1] }, b: { c: colNum(m[4]), ac: !!m[3] }, ini, fin: i });
          continue;
        }
        if ((m = at(REF_RE))) {
          i += m[0].length;
          out.push({ t: 'ref', c: colNum(m[2]), r: Number(m[4]), ac: !!m[1], ar: !!m[3], ini, fin: i });
          continue;
        }
      }
      if ((m = at(ID_RE))) {
        i += m[0].length;
        const nombre = m[0].toUpperCase();
        if (src[i] === '(' || /^\s*\(/.test(src.slice(i))) { out.push({ t: 'fn', v: nombre, ini, fin: i }); continue; }
        if (nombre === 'VERDADERO' || nombre === 'TRUE') { out.push({ t: 'bool', v: true, ini, fin: i }); continue; }
        if (nombre === 'FALSO' || nombre === 'FALSE') { out.push({ t: 'bool', v: false, ini, fin: i }); continue; }
        out.push({ t: 'nombre', v: nombre, ini, fin: i });
        continue;
      }
      const dos = src.slice(i, i + 2);
      if (dos === '<=' || dos === '>=' || dos === '<>') { i += 2; out.push({ t: 'op', v: dos, ini, fin: i }); continue; }
      if ('+-*/^&=<>%'.includes(ch)) { i++; out.push({ t: 'op', v: ch, ini, fin: i }); continue; }
      if (ch === '(') { const fn = out.at(-1)?.t === 'fn'; pila.push({ fn, pc: fn && usaPuntoYComa(i + 1) }); i++; out.push({ t: '(', ini, fin: i }); continue; }
      if (ch === ')') { pila.pop(); i++; out.push({ t: ')', ini, fin: i }); continue; }
      if (ch === ';' || ch === ',') { i++; out.push({ t: 'sep', ini, fin: i }); continue; }
      if (ch === ':') { i++; out.push({ t: ':', ini, fin: i }); continue; }
      throw new SyntaxError(`No entiendo «${ch}»`);
    }
    return out;
  }
  function normErr(s) {
    return { '#NAME?': E.NOMBRE, '#VALUE!': E.VALOR }[s] || s;
  }

  /* ---------- Fórmulas: árbol (Pratt) ---------- */
  const BIN = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 };
  function parse(src) {
    const ts = tokens(src);
    let p = 0;
    const ver = () => ts[p];
    const toma = () => ts[p++];
    function expr(min) {
      let izq = prefijo();
      for (;;) {
        const t = ver();
        if (!t) break;
        if (t.t === 'op' && t.v === '%') { toma(); izq = { k: 'pct', a: izq }; continue; }
        if (t.t !== 'op' || !(t.v in BIN) || BIN[t.v] < min) break;
        toma();
        izq = { k: 'bin', op: t.v, a: izq, b: expr(BIN[t.v] + 1) };
      }
      return izq;
    }
    function prefijo() {
      const t = toma();
      if (!t) throw new SyntaxError('La fórmula acaba antes de tiempo');
      if (t.t === 'op' && (t.v === '-' || t.v === '+')) { const a = expr(6); return t.v === '-' ? { k: 'neg', a } : a; }
      if (t.t === 'num') return { k: 'num', v: t.v };
      if (t.t === 'str') return { k: 'str', v: t.v };
      if (t.t === 'bool') return { k: 'bool', v: t.v };
      if (t.t === 'err') return { k: 'err', v: t.v };
      if (t.t === 'cols') return { k: 'rng', c1: t.a.c, r1: 1, c2: t.b.c, r2: Infinity };
      if (t.t === 'ref') {
        if (ver()?.t === ':' && ts[p + 1]?.t === 'ref') {
          toma();
          const b = toma();
          return { k: 'rng', c1: Math.min(t.c, b.c), r1: Math.min(t.r, b.r), c2: Math.max(t.c, b.c), r2: Math.max(t.r, b.r) };
        }
        return { k: 'ref', c: t.c, r: t.r };
      }
      if (t.t === 'fn') {
        if (toma()?.t !== '(') throw new SyntaxError('Falta «(»');
        const args = [];
        if (ver()?.t === ')') { toma(); return { k: 'fn', v: t.v, args }; }
        for (;;) {
          if (ver()?.t === 'sep' || ver()?.t === ')') args.push({ k: 'vacio' });  // SI(A1;;2)
          else args.push(expr(1));
          const s = toma();
          if (s?.t === ')') break;
          if (s?.t !== 'sep') throw new SyntaxError('Falta «)»');
        }
        return { k: 'fn', v: t.v, args };
      }
      if (t.t === '(') {
        const e = expr(1);
        if (toma()?.t !== ')') throw new SyntaxError('Falta «)»');
        return e;
      }
      if (t.t === 'nombre') return { k: 'err', v: E.NOMBRE };
      throw new SyntaxError('Fórmula incompleta');
    }
    const arbol = expr(1);
    if (p < ts.length) throw new SyntaxError('Sobra algo al final');
    return arbol;
  }

  /* ---------- Coerciones ---------- */
  function num(v) {
    if (esErr(v)) return v;
    if (typeof v === 'number') return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'string') {
      if (ISO_RE.test(v)) { const m = ISO_RE.exec(v); return serie(+m[1], +m[2], +m[3]); }
      const n = numeroDe(v);
      return n === null ? err(E.VALOR) : n;
    }
    return err(E.VALOR);
  }
  function txt(v) {
    if (esErr(v)) return v;
    if (v === null || v === undefined) return '';
    if (typeof v === 'boolean') return v ? 'VERDADERO' : 'FALSO';
    if (typeof v === 'number') return formatoGeneral(v);
    return String(v);
  }
  function bool(v) {
    if (esErr(v)) return v;
    if (typeof v === 'boolean') return v;
    if (typeof v === 'number') return v !== 0;
    if (v === null || v === '') return false;
    const s = String(v).toLowerCase();
    if (s === 'verdadero' || s === 'true') return true;
    if (s === 'falso' || s === 'false') return false;
    return err(E.VALOR);
  }
  function formatoGeneral(n) {
    if (!Number.isFinite(n)) return E.NUM;
    if (Number.isInteger(n)) return String(n);
    return String(Number(n.toPrecision(12))).replace('.', ',');
  }

  /* ---------- Libro: evaluación con caché y detección de ciclos ---------- */
  function libro(doc) {
    const celdas = doc.celdas || {};
    const cols = doc.cols || {};
    const estilos = doc.estilos || {};
    const filas = Math.max(1, doc.filas || 40);
    const cache = new Map();
    const enCurso = new Set();
    const arboles = new Map();

    function arbol(src) {
      if (!arboles.has(src)) {
        try { arboles.set(src, parse(src.slice(1))); } catch (e) { arboles.set(src, { k: 'err', v: E.NOMBRE, sintaxis: e.message }); }
      }
      return arboles.get(src);
    }
    function literal(raw) {
      if (raw === undefined || raw === null) return null;
      if (typeof raw !== 'string') return raw;
      if (raw.startsWith("'")) return raw.slice(1);  // como en Excel: «'=hola» o «'007» son texto tal cual
      if (ISO_RE.test(raw)) return num(raw);
      const n = numeroDe(raw);
      return n !== null && !/^[+-]?0\d/.test(raw.trim()) ? n : raw;  // «007» sigue siendo texto
    }
    function valor(r) {
      r = String(r).toUpperCase().replace(/\$/g, '');
      if (cache.has(r)) return cache.get(r);
      const raw = celdas[r];
      if (typeof raw !== 'string' || !raw.startsWith('=') || raw.length < 2) {
        const v = literal(raw);
        cache.set(r, v);
        return v;
      }
      if (enCurso.has(r)) return err(E.CICLO);
      enCurso.add(r);
      let v;
      try { v = escalar(ev(arbol(raw))); } catch (e) { v = err(e instanceof RangeError ? E.CICLO : E.VALOR); }
      enCurso.delete(r);
      if (typeof v === 'number' && !Number.isFinite(v)) v = err(E.NUM);
      cache.set(r, v);
      return v;
    }
    const celda = (c, r) => valor(ref(c, r));
    function escalar(v) {
      if (!(v instanceof Rango)) return v;
      if (v.c1 === v.c2 && v.r1 === v.r2) return celda(v.c1, v.r1);
      return err(E.VALOR);
    }
    // Las celdas de un rango, por filas (A:A = hasta la última fila de la hoja)
    function* recorrer(g) {
      const r2 = Math.min(g.r2, filas);
      for (let r = g.r1; r <= r2; r++) for (let c = g.c1; c <= g.c2; c++) yield celda(c, r);
    }
    function matriz(g) {
      const out = [];
      const r2 = Math.min(g.r2, filas);
      for (let r = g.r1; r <= r2; r++) { const fila = []; for (let c = g.c1; c <= g.c2; c++) fila.push(celda(c, r)); out.push(fila); }
      return out;
    }

    function ev(n) {
      switch (n.k) {
        case 'num': case 'str': case 'bool': return n.v;
        case 'vacio': return null;
        case 'err': return err(n.v);
        case 'ref': return celda(n.c, n.r);
        case 'rng': return new Rango(n.c1, n.r1, n.c2, n.r2);
        case 'neg': { const a = num(escalar(ev(n.a))); return esErr(a) ? a : -a; }
        case 'pct': { const a = num(escalar(ev(n.a))); return esErr(a) ? a : a / 100; }
        case 'bin': return binario(n.op, escalar(ev(n.a)), escalar(ev(n.b)));
        case 'fn': return llamar(n.v, n.args);
        default: return err(E.VALOR);
      }
    }
    function binario(op, a, b) {
      if (esErr(a)) return a;
      if (esErr(b)) return b;
      if (op === '&') return txt(a) + txt(b);
      if (BIN[op] === 1) {
        const c = comparar(a, b);
        return { '=': c === 0, '<>': c !== 0, '<': c < 0, '>': c > 0, '<=': c <= 0, '>=': c >= 0 }[op];
      }
      const x = num(a), y = num(b);
      if (esErr(x)) return x;
      if (esErr(y)) return y;
      switch (op) {
        case '+': return x + y;
        case '-': return x - y;
        case '*': return x * y;
        case '/': return y === 0 ? err(E.DIV) : x / y;
        case '^': { const r = Math.pow(x, y); return Number.isFinite(r) ? r : err(E.NUM); }
      }
      return err(E.VALOR);
    }

    /* Argumentos: valores de un rango (sin vacíos) o el valor suelto */
    const val = (a) => escalar(ev(a));
    function planos(args) {
      const out = [];
      for (const a of args) {
        const v = ev(a);
        if (v instanceof Rango) for (const x of recorrer(v)) out.push({ v: x, deRango: true });
        else out.push({ v, deRango: false });
      }
      return out;
    }
    // Números de los argumentos: en un rango solo cuentan los números (texto y casillas no); sueltos se convierten
    function numeros(args) {
      const out = [];
      for (const { v, deRango } of planos(args)) {
        if (esErr(v)) return v;
        if (deRango) { if (typeof v === 'number') out.push(v); continue; }
        if (v === null) continue;
        const n = num(v);
        if (esErr(n)) return n;
        out.push(n);
      }
      return out;
    }
    const conNumeros = (args, f) => { const ns = numeros(args); return esErr(ns) ? ns : f(ns); };
    function n1(args, i, def) {
      if (args[i] === undefined || args[i].k === 'vacio') return def === undefined ? err(E.VALOR) : def;
      return num(val(args[i]));
    }
    function nums(args, ...defs) {
      const out = [];
      for (let i = 0; i < defs.length; i++) {
        const v = n1(args, i, defs[i]);
        if (esErr(v)) return v;
        out.push(v);
      }
      return out;
    }
    function t1(args, i, def = '') { return args[i] === undefined ? def : txt(val(args[i])); }
    function rangoDe(a) { const v = ev(a); return v instanceof Rango ? v : null; }

    function criterio(c) {
      if (esErr(c)) return () => false;
      if (typeof c === 'number' || typeof c === 'boolean') return (v) => comparar(v, c) === 0;
      const m = /^(<=|>=|<>|<|>|=)?(.*)$/.exec(String(c ?? ''));
      const op = m[1] || '=', resto = m[2];
      const n = numeroDe(resto);
      const objetivo = n !== null ? n : (/^(verdadero|true)$/i.test(resto) ? true : (/^(falso|false)$/i.test(resto) ? false : resto));
      if (typeof objetivo === 'string' && (op === '=' || op === '<>') && /[*?]/.test(objetivo)) {
        const re = new RegExp(`^${objetivo.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
        return (v) => (op === '=') === re.test(txt(v ?? ''));
      }
      return (v) => {
        if (typeof objetivo === 'number' && typeof v !== 'number' && op !== '<>' && op !== '=') return false;
        if (objetivo === '' && op === '=') return v === null || v === '';
        const k = comparar(v ?? (typeof objetivo === 'number' ? null : ''), objetivo);
        return { '=': k === 0, '<>': k !== 0, '<': k < 0, '>': k > 0, '<=': k <= 0, '>=': k >= 0 }[op];
      };
    }
    function celdasDe(a) { const g = rangoDe(a); return g ? [...recorrer(g)] : [val(a)]; }
    function siConjunto(args, desde) {
      // [(rango, criterio)…] → índices que cumplen todos
      let ok = null;
      for (let i = desde; i + 1 < args.length; i += 2) {
        const vs = celdasDe(args[i]);
        const pred = criterio(val(args[i + 1]));
        const este = vs.map((v) => pred(v));
        ok = ok ? ok.map((x, k) => x && este[k]) : este;
      }
      return ok || [];
    }

    const F = {
      SUMA: (a) => conNumeros(a, (ns) => ns.reduce((s, x) => s + x, 0)),
      PROMEDIO: (a) => conNumeros(a, (ns) => (ns.length ? ns.reduce((s, x) => s + x, 0) / ns.length : err(E.DIV))),
      MIN: (a) => conNumeros(a, (ns) => (ns.length ? Math.min(...ns) : 0)),
      MAX: (a) => conNumeros(a, (ns) => (ns.length ? Math.max(...ns) : 0)),
      SUMAPRODUCTO: (a) => {
        const ms = a.map((x) => { const g = rangoDe(x); return g ? [...recorrer(g)] : [val(x)]; });
        if (ms.some((m) => m.length !== ms[0].length)) return err(E.VALOR);
        let t = 0;
        for (let i = 0; i < ms[0].length; i++) {
          let p = 1;
          for (const m of ms) { const v = m[i]; if (esErr(v)) return v; p *= typeof v === 'number' ? v : 0; }
          t += p;
        }
        return t;
      },
      PRODUCTO: (a) => conNumeros(a, (ns) => ns.reduce((s, x) => s * x, 1)),
      MEDIANA: (a) => conNumeros(a, (ns) => {
        if (!ns.length) return err(E.NUM);
        const o = [...ns].sort((x, y) => x - y), m = o.length >> 1;
        return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2;
      }),
      VAR: (a) => conNumeros(a, (ns) => {
        if (ns.length < 2) return err(E.DIV);
        const m = ns.reduce((s, x) => s + x, 0) / ns.length;
        return ns.reduce((s, x) => s + (x - m) ** 2, 0) / (ns.length - 1);
      }),
      DESVEST: (a) => { const v = F.VAR(a); return esErr(v) ? v : Math.sqrt(v); },
      CONTAR: (a) => planos(a).filter(({ v, deRango }) => typeof v === 'number' || (!deRango && !esErr(v) && v !== null && !esErr(num(v)))).length,
      CONTARA: (a) => planos(a).filter(({ v }) => v !== null && v !== '').length,
      'CONTAR.BLANCO': (a) => planos(a).filter(({ v }) => v === null || v === '').length,
      'CONTAR.SI': (a) => { const p = criterio(val(a[1])); return celdasDe(a[0]).filter(p).length; },
      'SUMAR.SI': (a) => {
        const vs = celdasDe(a[0]), p = criterio(val(a[1])), ss = a[2] ? celdasDe(a[2]) : vs;
        return vs.reduce((s, v, i) => (p(v) && typeof ss[i] === 'number' ? s + ss[i] : s), 0);
      },
      'PROMEDIO.SI': (a) => {
        const vs = celdasDe(a[0]), p = criterio(val(a[1])), ss = a[2] ? celdasDe(a[2]) : vs;
        const ok = vs.map((v, i) => (p(v) && typeof ss[i] === 'number' ? ss[i] : null)).filter((x) => x !== null);
        return ok.length ? ok.reduce((s, x) => s + x, 0) / ok.length : err(E.DIV);
      },
      'CONTAR.SI.CONJUNTO': (a) => siConjunto(a, 0).filter(Boolean).length,
      'SUMAR.SI.CONJUNTO': (a) => {
        const ss = celdasDe(a[0]);
        return siConjunto(a, 1).reduce((s, ok, i) => (ok && typeof ss[i] === 'number' ? s + ss[i] : s), 0);
      },
      SI: (a) => {
        const c = bool(val(a[0]));
        if (esErr(c)) return c;
        if (c) return a[1] ? val(a[1]) : true;
        return a[2] ? val(a[2]) : false;
      },
      'SI.ERROR': (a) => { const v = val(a[0]); return esErr(v) ? (a[1] ? val(a[1]) : '') : v; },
      'SI.ND': (a) => { const v = val(a[0]); return esErr(v) && v.error === E.NA ? val(a[1]) : v; },
      Y: (a) => {
        let r = true;
        for (const { v } of planos(a)) { if (v === null) continue; const b = bool(v); if (esErr(b)) return b; r = r && b; }
        return r;
      },
      O: (a) => {
        let r = false;
        for (const { v } of planos(a)) { if (v === null) continue; const b = bool(v); if (esErr(b)) return b; r = r || b; }
        return r;
      },
      NO: (a) => { const b = bool(val(a[0])); return esErr(b) ? b : !b; },
      VERDADERO: () => true,
      FALSO: () => false,
      ABS: (a) => una(a, Math.abs),
      RAIZ: (a) => una(a, (x) => (x < 0 ? err(E.NUM) : Math.sqrt(x))),
      POTENCIA: (a) => { const v = nums(a, undefined, undefined); return esErr(v) ? v : Math.pow(v[0], v[1]); },
      RESIDUO: (a) => { const v = nums(a, undefined, undefined); if (esErr(v)) return v; if (v[1] === 0) return err(E.DIV); return v[0] - v[1] * Math.floor(v[0] / v[1]); },
      ENTERO: (a) => una(a, Math.floor),
      REDONDEAR: (a) => redondeo(a, Math.round),
      'REDONDEAR.MAS': (a) => redondeo(a, Math.ceil),
      'REDONDEAR.MENOS': (a) => redondeo(a, Math.floor),
      TRUNCAR: (a) => redondeo(a, Math.floor),
      PI: () => Math.PI,
      EXP: (a) => una(a, Math.exp),
      LN: (a) => una(a, (x) => (x <= 0 ? err(E.NUM) : Math.log(x))),
      LOG: (a) => { const v = nums(a, undefined, 10); return esErr(v) ? v : (v[0] <= 0 ? err(E.NUM) : Math.log(v[0]) / Math.log(v[1])); },
      LOG10: (a) => una(a, (x) => (x <= 0 ? err(E.NUM) : Math.log10(x))),
      SENO: (a) => una(a, Math.sin),
      COS: (a) => una(a, Math.cos),
      TAN: (a) => una(a, Math.tan),
      ASENO: (a) => una(a, Math.asin),
      ACOS: (a) => una(a, Math.acos),
      ATAN: (a) => una(a, Math.atan),
      GRADOS: (a) => una(a, (x) => (x * 180) / Math.PI),
      RADIANES: (a) => una(a, (x) => (x * Math.PI) / 180),
      SIGNO: (a) => una(a, Math.sign),
      ALEATORIO: () => Math.random(),
      'ALEATORIO.ENTRE': (a) => { const v = nums(a, undefined, undefined); return esErr(v) ? v : Math.floor(Math.random() * (v[1] - v[0] + 1)) + v[0]; },
      CONCATENAR: (a) => {
        let s = '';
        for (const { v } of planos(a)) { if (esErr(v)) return v; s += txt(v); }
        return s;
      },
      LARGO: (a) => { const s = t1(a, 0); return esErr(s) ? s : s.length; },
      MAYUSC: (a) => { const s = t1(a, 0); return esErr(s) ? s : s.toUpperCase(); },
      MINUSC: (a) => { const s = t1(a, 0); return esErr(s) ? s : s.toLowerCase(); },
      'NOMPROPIO': (a) => { const s = t1(a, 0); return esErr(s) ? s : s.toLowerCase().replace(/(^|\s)\p{L}/gu, (x) => x.toUpperCase()); },
      IZQUIERDA: (a) => { const s = t1(a, 0), n = n1(a, 1, 1); return esErr(s) ? s : esErr(n) ? n : s.slice(0, n); },
      DERECHA: (a) => { const s = t1(a, 0), n = n1(a, 1, 1); return esErr(s) ? s : esErr(n) ? n : (n ? s.slice(-n) : ''); },
      EXTRAE: (a) => { const s = t1(a, 0), v = nums(a.slice(1), undefined, undefined); return esErr(s) ? s : esErr(v) ? v : s.substr(v[0] - 1, v[1]); },
      ESPACIOS: (a) => { const s = t1(a, 0); return esErr(s) ? s : s.trim().replace(/\s+/g, ' '); },
      SUSTITUIR: (a) => { const s = t1(a, 0), v = t1(a, 1), n = t1(a, 2); return [s, v, n].find(esErr) || (v ? s.split(v).join(n) : s); },
      ENCONTRAR: (a) => { const b = t1(a, 0), s = t1(a, 1); const i = esErr(s) ? -1 : s.indexOf(b); return i < 0 ? err(E.VALOR) : i + 1; },
      VALOR: (a) => num(val(a[0])),
      TEXTO: (a) => {
        const v = val(a[0]), f = t1(a, 1);
        if (esErr(v)) return v;
        const n = num(v);
        if (esErr(n)) return txt(v);
        if (/^0[.,]?(0*)%$/.test(f)) { const d = (f.match(/0/g) || []).length - 1; return `${(n * 100).toFixed(d).replace('.', ',')} %`; }
        if (/^0([.,](0+))?$/.test(f)) { const d = (f.split(/[.,]/)[1] || '').length; return n.toFixed(d).replace('.', ','); }
        if (/^dd\/mm\/(aa){1,2}$/i.test(f)) return fechaTexto(n);
        return txt(v);
      },
      HOY: () => hoy(),
      AHORA: () => { const d = new Date(); return hoy() + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400; },
      FECHA: (a) => { const v = nums(a, undefined, undefined, undefined); return esErr(v) ? v : Math.round((Date.UTC(v[0], v[1] - 1, v[2]) - BASE) / DIA); },
      'AÑO': (a) => una(a, (x) => deSerie(x).y),
      MES: (a) => una(a, (x) => deSerie(x).m),
      DIA: (a) => una(a, (x) => deSerie(x).d),
      DIAS: (a) => { const v = nums(a, undefined, undefined); return esErr(v) ? v : Math.floor(v[0]) - Math.floor(v[1]); },
      DIASEM: (a) => una(a, (x) => ((Math.floor(x) + 6) % 7) + 1),  // 1 = domingo, como Excel
      ESBLANCO: (a) => { const v = val(a[0]); return v === null || v === ''; },
      ESNUMERO: (a) => typeof val(a[0]) === 'number',
      ESTEXTO: (a) => typeof val(a[0]) === 'string',
      ESERROR: (a) => esErr(val(a[0])),
      ESLOGICO: (a) => typeof val(a[0]) === 'boolean',
      'BUSCARV': (a) => {
        const buscado = val(a[0]), g = rangoDe(a[1]), col = n1(a, 2);
        if (esErr(buscado)) return buscado;
        if (!g || esErr(col)) return err(E.REF);
        if (col < 1 || col > g.c2 - g.c1 + 1) return err(E.REF);
        const aprox = a[3] ? bool(val(a[3])) === true : false;
        const m = matriz(g);
        let fila = -1;
        for (let i = 0; i < m.length; i++) {
          const k = comparar(m[i][0], buscado);
          if (k === 0) { fila = i; break; }
          if (aprox && k < 0 && m[i][0] !== null) fila = i;
        }
        return fila < 0 ? err(E.NA) : m[fila][col - 1];
      },
      INDICE: (a) => {
        const g = rangoDe(a[0]);
        if (!g) return err(E.REF);
        const m = matriz(g);
        let f = n1(a, 1, 1), c = n1(a, 2, 1);
        if (esErr(f)) return f;
        if (esErr(c)) return c;
        if (m.length === 1 && a[2] === undefined) { c = f; f = 1; }  // fila: INDICE(A1:E1; 3)
        return m[f - 1]?.[c - 1] !== undefined ? m[f - 1][c - 1] : err(E.REF);
      },
      COINCIDIR: (a) => {
        const buscado = val(a[0]), vs = celdasDe(a[1]), tipo = n1(a, 2, 0);
        if (esErr(buscado)) return buscado;
        if (tipo === 0) { const i = vs.findIndex((v) => comparar(v, buscado) === 0); return i < 0 ? err(E.NA) : i + 1; }
        let k = -1;
        vs.forEach((v, i) => { if (v !== null && (tipo > 0 ? comparar(v, buscado) <= 0 : comparar(v, buscado) >= 0)) k = i; });
        return k < 0 ? err(E.NA) : k + 1;
      },
      FILA: (a) => { const g = a[0] && rangoDe(a[0]); return g ? g.r1 : (a[0]?.k === 'ref' ? a[0].r : err(E.VALOR)); },
      COLUMNA: (a) => { const g = a[0] && rangoDe(a[0]); return g ? g.c1 : (a[0]?.k === 'ref' ? a[0].c : err(E.VALOR)); },
    };
    function una(a, f) { const x = n1(a, 0); return esErr(x) ? x : f(x); }
    // Redondeos de Excel: sobre el valor absoluto (−2,5 → −3) y sin el error de coma flotante (1,005 → 1,01)
    function redondeo(a, f) {
      const v = nums(a, undefined, 0);
      if (esErr(v)) return v;
      const k = 10 ** Math.trunc(v[1]);
      return (Math.sign(v[0]) * f(Number((Math.abs(v[0]) * k).toPrecision(15)))) / k;
    }
    function llamar(nombre, args) {
      const f = F[ALIAS[nombre] || nombre];
      if (!f) return err(E.NOMBRE);
      return f(args);
    }

    // Formato de una celda: el de su columna, y encima el suyo propio si lo tiene (estilos[ref].tipo / .dec)
    function formatoDe(r) {
      const e = estilos[r] || {};
      const f = { ...(cols[r.replace(/\d+/g, '')] || {}) };
      if (e.tipo) f.tipo = e.tipo;
      if (Number.isInteger(e.dec)) f.dec = e.dec;
      return f;
    }
    function tipoCol(r) { return formatoDe(r).tipo || 'auto'; }
    function mostrar(r) {
      r = String(r).toUpperCase();
      const v = valor(r);
      return formatear(v, formatoDe(r), celdas[r]);
    }
    function editar(r) {
      r = String(r).toUpperCase();
      const raw = celdas[r];
      if (raw === undefined || raw === null) return '';
      if (typeof raw === 'boolean') return raw ? 'VERDADERO' : 'FALSO';
      if (typeof raw === 'number') {
        if (tipoCol(r) === 'fecha') return fechaTexto(raw);
        if (tipoCol(r) === 'porcentaje') return `${formatoGeneral(raw * 100)} %`;
        return formatoGeneral(raw);
      }
      if (ISO_RE.test(raw)) { const m = ISO_RE.exec(raw); return `${m[3]}/${m[2]}/${m[1]}`; }
      return raw;
    }
    function error(r) {
      const raw = celdas[String(r).toUpperCase()];
      if (typeof raw === 'string' && raw.startsWith('=')) return arbol(raw).sintaxis || null;
      return null;
    }
    return { valor, mostrar, editar, error, tipo: tipoCol, celda, filas };
  }

  // Inglés → español (lo que se guarda es lo que se escribió; esto solo encuentra la función)
  const ALIAS = {
    SUM: 'SUMA', SUMPRODUCT: 'SUMAPRODUCTO', AVERAGE: 'PROMEDIO', PRODUCT: 'PRODUCTO', MEDIAN: 'MEDIANA', STDEV: 'DESVEST', 'STDEV.S': 'DESVEST',
    'VAR.S': 'VAR', COUNT: 'CONTAR', COUNTA: 'CONTARA', COUNTBLANK: 'CONTAR.BLANCO', COUNTIF: 'CONTAR.SI', SUMIF: 'SUMAR.SI',
    AVERAGEIF: 'PROMEDIO.SI', COUNTIFS: 'CONTAR.SI.CONJUNTO', SUMIFS: 'SUMAR.SI.CONJUNTO', IF: 'SI', IFERROR: 'SI.ERROR',
    IFNA: 'SI.ND', AND: 'Y', OR: 'O', NOT: 'NO', TRUE: 'VERDADERO', FALSE: 'FALSO', SQRT: 'RAIZ', POWER: 'POTENCIA',
    MOD: 'RESIDUO', INT: 'ENTERO', ROUND: 'REDONDEAR', ROUNDUP: 'REDONDEAR.MAS', ROUNDDOWN: 'REDONDEAR.MENOS', TRUNC: 'TRUNCAR',
    SIN: 'SENO', ASIN: 'ASENO', DEGREES: 'GRADOS', RADIANS: 'RADIANES', SIGN: 'SIGNO', RAND: 'ALEATORIO',
    RANDBETWEEN: 'ALEATORIO.ENTRE', CONCAT: 'CONCATENAR', CONCATENATE: 'CONCATENAR', LEN: 'LARGO', UPPER: 'MAYUSC',
    LOWER: 'MINUSC', PROPER: 'NOMPROPIO', LEFT: 'IZQUIERDA', RIGHT: 'DERECHA', MID: 'EXTRAE', TRIM: 'ESPACIOS',
    SUBSTITUTE: 'SUSTITUIR', FIND: 'ENCONTRAR', VALUE: 'VALOR', TEXT: 'TEXTO', TODAY: 'HOY', NOW: 'AHORA', DATE: 'FECHA',
    YEAR: 'AÑO', ANO: 'AÑO', MONTH: 'MES', DAY: 'DIA', 'DÍA': 'DIA', DAYS: 'DIAS', 'DÍAS': 'DIAS', WEEKDAY: 'DIASEM',
    ISBLANK: 'ESBLANCO', ISNUMBER: 'ESNUMERO', ISTEXT: 'ESTEXTO', ISERROR: 'ESERROR', ISLOGICAL: 'ESLOGICO',
    VLOOKUP: 'BUSCARV', INDEX: 'INDICE', 'ÍNDICE': 'INDICE', MATCH: 'COINCIDIR', ROW: 'FILA', COLUMN: 'COLUMNA',
    'RAÍZ': 'RAIZ', 'MAYÚSC': 'MAYUSC', 'MINÚSC': 'MINUSC',
  };

  // Orden de Excel entre tipos: números < texto < booleanos; el texto sin distinguir mayúsculas ni tildes
  const plano = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  function comparar(a, b) {
    if (a === null || a === undefined) a = typeof b === 'number' ? 0 : typeof b === 'boolean' ? false : '';
    if (b === null || b === undefined) b = typeof a === 'number' ? 0 : typeof a === 'boolean' ? false : '';
    const rango = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);
    if (rango(a) !== rango(b)) return rango(a) - rango(b);
    if (typeof a === 'string') { const x = plano(a), y = plano(b); return x < y ? -1 : x > y ? 1 : 0; }
    return a < b ? -1 : a > b ? 1 : 0;
  }

  /* ---------- Formato para ver ---------- */
  const NF = new Map();
  const nf = (opts) => { const k = JSON.stringify(opts); if (!NF.has(k)) NF.set(k, new Intl.NumberFormat('es-ES', opts)); return NF.get(k); };
  function formatear(v, col = {}, raw) {
    if (esErr(v)) return v.error;
    if (v === null || v === undefined) return '';
    const tipo = col.tipo || 'auto';
    if (typeof v === 'boolean') return v ? 'VERDADERO' : 'FALSO';
    if (typeof v === 'number') {
      const dec = Number.isInteger(col.dec) ? col.dec : null;
      if (tipo === 'moneda') return nf({ style: 'currency', currency: 'EUR', minimumFractionDigits: dec ?? 2, maximumFractionDigits: dec ?? 2 }).format(v);
      if (tipo === 'porcentaje') return nf({ style: 'percent', minimumFractionDigits: dec ?? 0, maximumFractionDigits: dec ?? 2 }).format(v);
      if (tipo === 'fecha' || (typeof raw === 'string' && ISO_RE.test(raw))) return fechaTexto(v);
      if (dec !== null) return nf({ minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: true }).format(v);
      if (tipo === 'numero') return nf({ maximumFractionDigits: 10, useGrouping: true }).format(v);
      return Math.abs(v) >= 1e15 || (Math.abs(v) < 1e-9 && v !== 0) ? v.toExponential(4).replace('.', ',') : nf({ maximumFractionDigits: 10, useGrouping: false }).format(v);
    }
    return String(v);
  }

  /* ---------- Referencias en el texto de una fórmula (mover, copiar, resaltar) ---------- */
  const ponRef = (c, r, ac, ar) => `${ac ? '$' : ''}${colLetras(c)}${ar ? '$' : ''}${r}`;
  function reescribir(formula, f) {
    if (typeof formula !== 'string' || !formula.startsWith('=')) return formula;
    let ts;
    try { ts = tokens(formula.slice(1)); } catch { return formula; }
    let out = '', ultimo = 0;
    const src = formula.slice(1);
    for (let i = 0; i < ts.length; i++) {
      const t = ts[i];
      let nuevo = null, fin = t.fin;
      if (t.t === 'ref' && ts[i + 1]?.t === ':' && ts[i + 2]?.t === 'ref') {
        const b = ts[i + 2];
        nuevo = f({ rango: true, a: t, b });
        fin = b.fin;
        i += 2;
      } else if (t.t === 'ref') nuevo = f({ rango: false, a: t });
      else if (t.t === 'cols') nuevo = f({ cols: true, a: t.a, b: t.b });
      if (nuevo === null || nuevo === undefined) continue;
      out += src.slice(ultimo, t.ini) + nuevo;
      ultimo = fin;
    }
    return '=' + out + src.slice(ultimo);
  }

  /** Copiar una fórmula dc columnas y df filas más allá: las referencias sin «$» se mueven con ella. */
  function desplazar(formula, dc, df) {
    const mueve = (x, abs, d) => (abs ? x : x + d);
    return reescribir(formula, ({ rango, cols, a, b }) => {
      if (cols) {
        const c1 = mueve(a.c, a.ac, dc), c2 = mueve(b.c, b.ac, dc);
        return c1 < 1 || c2 < 1 ? E.REF : `${a.ac ? '$' : ''}${colLetras(c1)}:${b.ac ? '$' : ''}${colLetras(c2)}`;
      }
      const una = (t) => {
        const c = mueve(t.c, t.ac, dc), r = mueve(t.r, t.ar, df);
        return c < 1 || r < 1 ? null : ponRef(c, r, t.ac, t.ar);
      };
      const x = una(a), y = rango ? una(b) : '';
      if (x === null || y === null) return E.REF;
      return rango ? `${x}:${y}` : x;
    });
  }

  /** Insertar (o quitar) n filas o columnas a partir de la posición `en` (1 = A o la fila 1). Mueve celdas, estilos,
      tipos de columna y las referencias de todas las fórmulas; lo que apuntaba a lo quitado pasa a #REF!. */
  function ajustar(doc, { eje, en, n = 1, quitar = false }) {
    const esCol = eje === 'col';
    const fin = en + n - 1;
    const pos = (x) => {  // nueva posición de un índice suelto, o null si se quitó
      if (x < en) return x;
      if (quitar) return x > fin ? x - n : null;
      return x + n;
    };
    const extremo = (x, inicio) => {  // un extremo de un rango: lo quitado encoge el rango
      if (x < en) return x;
      if (!quitar) return x + n;
      if (x > fin) return x - n;
      return inicio ? en : en - 1;
    };
    const celdaNueva = (k) => {
      const p = parseRef(k);
      const c = esCol ? pos(p.c) : p.c, r = esCol ? p.r : pos(p.r);
      return c === null || r === null ? null : ref(c, r);
    };
    const fx = (v) => reescribir(v, ({ rango, cols, a, b }) => {
      if (cols) {
        if (!esCol) return undefined;
        const c1 = extremo(a.c, true), c2 = extremo(b.c, false);
        return c2 < c1 ? E.REF : `${a.ac ? '$' : ''}${colLetras(c1)}:${b.ac ? '$' : ''}${colLetras(c2)}`;
      }
      if (!rango) {
        const c = esCol ? pos(a.c) : a.c, r = esCol ? a.r : pos(a.r);
        return c === null || r === null ? E.REF : ponRef(c, r, a.ac, a.ar);
      }
      let c1 = a.c, c2 = b.c, r1 = a.r, r2 = b.r;
      if (esCol) { c1 = extremo(Math.min(a.c, b.c), true); c2 = extremo(Math.max(a.c, b.c), false); }
      else { r1 = extremo(Math.min(a.r, b.r), true); r2 = extremo(Math.max(a.r, b.r), false); }
      if (c2 < c1 || r2 < r1) return E.REF;
      return `${ponRef(c1, r1, a.ac, a.ar)}:${ponRef(c2, r2, b.ac, b.ar)}`;
    });
    const mover = (obj, valorDe = (v) => v) => {
      const out = {};
      for (const [k, v] of Object.entries(obj || {})) { const k2 = celdaNueva(k); if (k2) out[k2] = valorDe(v); }
      return out;
    };
    const cols = {};
    for (const [k, v] of Object.entries(doc.cols || {})) {
      const c = esCol ? pos(colNum(k)) : colNum(k);
      if (c !== null) cols[colLetras(c)] = v;
    }
    const total = esCol ? 'ncols' : 'filas';
    return {
      ...doc,
      celdas: mover(doc.celdas, fx),
      estilos: mover(doc.estilos),
      cols,
      [total]: Math.max(1, (doc[total] || 1) + (quitar ? -n : n)),
    };
  }

  /** Rangos que usa una fórmula, para pintarlos al editarla. */
  function refs(formula) {
    const out = [];
    reescribir(formula, ({ rango, cols, a, b }) => {
      if (cols) out.push({ c1: Math.min(a.c, b.c), r1: 1, c2: Math.max(a.c, b.c), r2: Infinity });
      else if (rango) out.push({ c1: Math.min(a.c, b.c), r1: Math.min(a.r, b.r), c2: Math.max(a.c, b.c), r2: Math.max(a.r, b.r) });
      else out.push({ c1: a.c, r1: a.r, c2: a.c, r2: a.r });
      return undefined;
    });
    return out;
  }

  const FUNCIONES = [...new Set(['SUMA', 'PROMEDIO', 'MIN', 'MAX', 'CONTAR', 'CONTARA', 'SI', 'Y', 'O', 'NO', 'SI.ERROR', 'REDONDEAR',
    'CONTAR.SI', 'SUMAR.SI', 'CONTAR.SI.CONJUNTO', 'SUMAR.SI.CONJUNTO', 'PROMEDIO.SI', 'BUSCARV', 'INDICE', 'COINCIDIR',
    'CONCATENAR', 'HOY', 'AHORA', 'FECHA', 'AÑO', 'MES', 'DIA', 'DIAS', 'DIASEM', 'TEXTO', 'VALOR', 'LARGO', 'MAYUSC', 'MINUSC',
    'NOMPROPIO', 'IZQUIERDA', 'DERECHA', 'EXTRAE', 'ESPACIOS', 'SUSTITUIR', 'ENCONTRAR', 'ABS', 'RAIZ', 'POTENCIA', 'RESIDUO',
    'ENTERO', 'SUMAPRODUCTO', 'REDONDEAR.MAS', 'REDONDEAR.MENOS', 'TRUNCAR', 'PRODUCTO', 'MEDIANA', 'DESVEST', 'VAR', 'PI', 'EXP', 'LN', 'LOG',
    'LOG10', 'SENO', 'COS', 'TAN', 'GRADOS', 'RADIANES', 'SIGNO', 'ALEATORIO', 'ALEATORIO.ENTRE', 'ESBLANCO', 'ESNUMERO',
    'ESTEXTO', 'ESERROR', 'CONTAR.BLANCO', 'FILA', 'COLUMNA'])];

  /** Fórmula al idioma de Excel en inglés (lo que se guarda dentro de un .xlsx): funciones en inglés, «,» entre
      argumentos, punto decimal, TRUE/FALSE. Lo que no se entiende se deja tal cual. */
  const A_INGLES = {};
  for (const [en, es] of Object.entries(ALIAS)) if (!(es in A_INGLES) && /^[A-Z.]+$/.test(en) && en !== 'ANO') A_INGLES[es] = en;
  Object.assign(A_INGLES, { CONCATENAR: 'CONCATENATE', 'DESVEST': 'STDEV', VAR: 'VAR', LOG10: 'LOG10', DIASEM: 'WEEKDAY' });
  const ERR_INGLES = { [E.NOMBRE]: '#NAME?', [E.VALOR]: '#VALUE!', [E.CICLO]: '#REF!' };
  function aIngles(formula) {
    if (typeof formula !== 'string' || !formula.startsWith('=')) return formula;
    const src = formula.slice(1);
    let ts;
    try { ts = tokens(src); } catch { return formula; }
    let out = '';
    ts.forEach((t, i) => {
      if (i > 0 && ts[i - 1].fin < t.ini) out += ' ';
      if (t.t === 'fn') out += A_INGLES[ALIAS[t.v] || t.v] || ALIAS[t.v] || t.v;
      else if (t.t === 'sep') out += ',';
      else if (t.t === 'num') out += String(t.v);
      else if (t.t === 'str') out += `"${t.v.replace(/"/g, '""')}"`;
      else if (t.t === 'bool') out += t.v ? 'TRUE' : 'FALSE';
      else if (t.t === 'err') out += ERR_INGLES[t.v] || t.v;
      else out += src.slice(t.ini, t.fin);
    });
    return '=' + out;
  }

  window.HojaMotor = {
    libro, entrada, ajustar, desplazar, refs, formatear, comparar, numeroDe, fechaDe, esErr,
    colNum, colLetras, ref, parseRef, serie, fechaTexto, deSerie, aIngles, ERRORES, FUNCIONES, ALIAS,
  };
})();
