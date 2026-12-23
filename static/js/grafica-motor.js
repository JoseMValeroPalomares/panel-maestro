/* ==========================================================================
   grafica-motor.js — el motor de las gráficas (window.GraficaMotor), puro: sin DOM ni red. Lo usan grafica.js
   (el lienzo de Herramientas → Gráficas) y tests/js/grafica-motor.test.mjs.

     const p = GraficaMotor.programa(['y = a x^2', 'a = 2', 'f(x) = sen x', '(cos t, sin t)', 'x^2 + y^2 = 4'])
     p.entradas[i] → { tipo, error, libres, f/g/r/p/F, puntos, valor, op, estricta, dominio, latex }
     p.vars        → { a: 2 }   (los deslizadores cambian p.vars.a y todo se recalcula sin volver a compilar)

   Escritura natural, como en un cuaderno: multiplicación implícita (2x, 3(x+1), (x+1)(x-1), ab = a·b), «sen x» y
   «sin 2x» sin paréntesis, sin^2 x, √x, ∛x, |x|, x², π, e, τ, θ, n!, «2,5» con coma decimal (fuera de paréntesis),
   funciones en español (sen, tg, raiz, arcsen…). Tipos:
     y = f(x) · x = f(y) · r = f(θ) · (x(t), y(t)) · F(x,y) = G(x,y) · desigualdades (y > x², x² + y² < 4)
     (1, 2) · [(1, 2), (3, 4)] · a = 3 (deslizador) · f(x) = … (función con nombre) · 2^10 (calculadora)
     … {x > 0} o {-1 < x < 3}: dominio
   Sin `eval` (la CSP no lo permite): el árbol se convierte en funciones de JavaScript encadenadas.
   ========================================================================== */
(function () {
  'use strict';

  /* ---------- Vocabulario ---------- */
  const FUNCIONES = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan,
    sec: (x) => 1 / Math.cos(x), csc: (x) => 1 / Math.sin(x), cot: (x) => 1 / Math.tan(x),
    asin: Math.asin, acos: Math.acos, atan: Math.atan,
    sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, asinh: Math.asinh, acosh: Math.acosh, atanh: Math.atanh,
    sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, exp: Math.exp, ln: Math.log, log: Math.log10, log2: Math.log2,
    floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign,
    min: Math.min, max: Math.max, mod: (a, b) => a - b * Math.floor(a / b), atan2: Math.atan2,
  };
  const ALIAS = {
    sen: 'sin', seno: 'sin', tg: 'tan', arcsin: 'asin', arcsen: 'asin', asen: 'asin', arccos: 'acos', arctan: 'atan',
    arctg: 'atan', atg: 'atan', senh: 'sinh', raiz: 'sqrt', 'raíz': 'sqrt', sgn: 'sign', signo: 'sign', cosec: 'csc',
    cotg: 'cot', ent: 'floor', suelo: 'floor', techo: 'ceil', redondear: 'round', resto: 'mod',
  };
  const CONSTANTES = { pi: Math.PI, 'π': Math.PI, tau: 2 * Math.PI, 'τ': 2 * Math.PI, e: Math.E };
  const GRIEGAS = { theta: 'θ', phi: 'φ', alpha: 'α', beta: 'β', gamma: 'γ', lambda: 'λ', mu: 'μ', omega: 'ω' };
  const COORDS = new Set(['x', 'y', 't', 'θ']);
  // Palabras que se reconocen dentro de otras («xsin» = x·sin): de más larga a más corta
  const PALABRAS = [...new Set([...Object.keys(FUNCIONES), ...Object.keys(ALIAS), 'pi', 'tau', ...Object.keys(GRIEGAS)])]
    .sort((a, b) => b.length - a.length);
  const nombreFn = (n) => (n in FUNCIONES ? n : ALIAS[n] || null);

  class ErrorGrafica extends Error {}
  const fallo = (m) => { throw new ErrorGrafica(m); };

  /* ---------- Tokens ---------- */
  function tokens(src, definidas = new Set()) {
    const out = [];
    let i = 0, prof = 0;
    src = src.replace(/−/g, '-').replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/≠/g, '!=');
    while (i < src.length) {
      const c = src[i];
      if (/\s/.test(c)) { i++; continue; }
      // Número; «2,5» con coma decimal solo fuera de paréntesis (dentro, la coma separa: (1,5) es un punto)
      const num = /^(\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+(?![a-zA-Z]))?/.exec(src.slice(i));
      if (num) {
        let t = num[0], largo = t.length;
        const coma = prof === 0 && !/[.eE]/.test(t) ? /^,(\d+)/.exec(src.slice(i + largo)) : null;
        if (coma) { t += '.' + coma[1]; largo += coma[0].length; }
        out.push({ t: 'num', v: Number(t), ini: i });
        i += largo;
        continue;
      }
      const pal = /^[A-Za-zÁÉÍÓÚáéíóúñÑ\u0370-\u03ff]+/.exec(src.slice(i));
      if (pal) {
        let w = pal[0];
        let j = 0;
        const ini = i;
        i += w.length;
        // Subíndice: a_1, a_{12}, log_2
        let sub = '';
        const s = /^_(?:\{([A-Za-z0-9]+)\}|([A-Za-z0-9]+))/.exec(src.slice(i));
        if (s) { sub = s[1] || s[2]; i += s[0].length; }
        const lower = w.toLowerCase();
        // Palabra entera conocida (función, constante, griega o función definida por el usuario)
        const entera = nombreFn(lower) || lower in CONSTANTES || lower in GRIEGAS || definidas.has(w + (sub ? '_' + sub : ''));
        if (entera || w.length === 1) { out.push(palabra(w, sub, ini)); continue; }
        // Si no: se trocea en lo conocido más largo o letras sueltas («ab» = a·b, «xsin» = x·sin)
        while (j < w.length) {
          const resto = w.slice(j).toLowerCase();
          const k = PALABRAS.find((p) => resto.startsWith(p));
          const trozo = k ? w.slice(j, j + k.length) : w[j];
          j += trozo.length;
          out.push(palabra(trozo, j >= w.length ? sub : '', ini + j - trozo.length));
        }
        continue;
      }
      const dos = src.slice(i, i + 2);
      if (['<=', '>=', '!='].includes(dos)) { out.push({ t: 'op', v: dos, ini: i }); i += 2; continue; }
      if ('+-*/^!=<>'.includes(c)) { out.push({ t: 'op', v: c, ini: i }); i++; continue; }
      if (c === '²' || c === '³') { out.push({ t: 'op', v: '^' }, { t: 'num', v: c === '²' ? 2 : 3 }); i++; continue; }
      if (c === '√' || c === '∛') { out.push({ t: 'fn', v: c === '√' ? 'sqrt' : 'cbrt', ini: i }); i++; continue; }
      if ('([{'.includes(c)) { prof++; out.push({ t: c, ini: i }); i++; continue; }
      if (')]}'.includes(c)) { prof = Math.max(0, prof - 1); out.push({ t: c, ini: i }); i++; continue; }
      if (c === ',' || c === ';') { out.push({ t: ',', ini: i }); i++; continue; }
      if (c === '|') { out.push({ t: '|', ini: i }); i++; continue; }
      if (c === "'" || c === '′') { out.push({ t: 'prima', ini: i }); i++; continue; }
      fallo(`No entiendo «${c}»`);
    }
    return out;
  }
  function palabra(w, sub, ini) {
    const lower = w.toLowerCase();
    if (lower === 'log' && sub && /^\d+$/.test(sub)) return { t: 'fn', v: 'log', base: Number(sub), ini };
    const f = nombreFn(lower);
    if (f && !sub) return { t: 'fn', v: f, ini };
    if (lower in GRIEGAS) return { t: 'id', v: GRIEGAS[lower] + (sub ? '_' + sub : ''), ini };
    if ((lower === 'pi' || lower === 'tau') && !sub) return { t: 'id', v: lower === 'pi' ? 'π' : 'τ', ini };
    return { t: 'id', v: w + (sub ? '_' + sub : ''), ini };
  }

  /* ---------- Árbol ---------- */
  function parse(src, definidas = new Set()) {
    const ts = tokens(src, definidas);
    let p = 0, enAbs = 0;
    const ver = (k = 0) => ts[p + k];
    const toma = () => ts[p++];
    const es = (t, v) => ver() && ver().t === t && (v === undefined || ver().v === v);
    const espera = (t, msg) => { if (!es(t)) fallo(msg); return toma(); };

    function relacion() {
      const terms = [suma()], ops = [];
      while (es('op') && ['=', '<', '>', '<=', '>=', '!='].includes(ver().v)) { ops.push(toma().v); terms.push(suma()); }
      return ops.length ? { k: 'rel', ops, terms } : terms[0];
    }
    function suma() {
      let a = producto();
      while (es('op', '+') || es('op', '-')) { const op = toma().v; a = { k: 'bin', op, a, b: producto() }; }
      return a;
    }
    // ¿Empieza aquí un factor (para multiplicar sin «*»)?
    function empiezaFactor() {
      const t = ver();
      if (!t) return false;
      if (t.t === '|') return enAbs === 0;  // dentro de |…|, la barra cierra
      return t.t === 'num' || t.t === 'id' || t.t === 'fn' || t.t === '(' || t.t === '[';
    }
    function producto(sinFunciones = false) {
      let a = unario();
      for (;;) {
        if (es('op', '*') || es('op', '/')) { const op = toma().v; a = { k: 'bin', op, a, b: unario() }; continue; }
        if (empiezaFactor() && !(sinFunciones && ver().t === 'fn')) { a = { k: 'bin', op: '*', a, b: potencia(), impl: true }; continue; }
        break;
      }
      return a;
    }
    function unario() {
      if (es('op', '-')) { toma(); return { k: 'neg', a: unario() }; }
      if (es('op', '+')) { toma(); return unario(); }
      return potencia();
    }
    function potencia() {
      const base = postfijo();
      if (es('op', '^')) { toma(); return { k: 'bin', op: '^', a: base, b: exponente() }; }
      return base;
    }
    // El exponente: un número, una letra o lo de entre paréntesis (x^2y = x²·y, como en papel); con signo
    function exponente() {
      if (es('op', '-')) { toma(); return { k: 'neg', a: exponente() }; }
      if (es('op', '+')) { toma(); return exponente(); }
      const b = postfijo();
      if (es('op', '^')) { toma(); return { k: 'bin', op: '^', a: b, b: exponente() }; }
      return b;
    }
    function postfijo() {
      let a = primario();
      while (es('op', '!')) { toma(); a = { k: 'fact', a }; }
      return a;
    }
    function primario() {
      const t = toma();
      if (!t) fallo('Falta algo al final');
      if (t.t === 'num') return { k: 'num', v: t.v };
      if (t.t === 'id') {
        let primas = 0;
        while (es('prima')) { toma(); primas++; }
        if (definidas.has(t.v) && es('(')) return { k: 'ucall', n: t.v, args: argumentos(), primas };
        if (primas) fallo(`${t.v}′ solo vale con una función definida: f(x) = …`);
        return { k: 'var', n: t.v };
      }
      if (t.t === 'fn') {
        // sin^2 x = (sin x)²; sin(x); sin x (sin paréntesis: hasta el siguiente + o −, sin cruzar otra función)
        let pot = null;
        if (es('op', '^')) { toma(); pot = exponente(); }
        let args;
        if (es('(')) {
          args = argumentos();
          // sin(x)y: el paréntesis ya cerró el argumento
        } else {
          if (!empiezaFactor() && !es('op', '-')) fallo(`Falta a qué se aplica ${t.v === 'sqrt' ? '√' : t.v}`);
          args = [t.v === 'sqrt' || t.v === 'cbrt' ? postfijoSinSigno() : producto(true)];
        }
        let n = { k: 'call', f: t.v, args, base: t.base };
        if (pot) n = { k: 'bin', op: '^', a: n, b: pot };
        return n;
      }
      if (t.t === '(') {
        const items = [relacion()];
        while (es(',')) { toma(); items.push(relacion()); }
        espera(')', 'Falta cerrar «)»');
        return items.length === 1 ? items[0] : { k: 'tupla', items };
      }
      if (t.t === '{') {  // e^{2x}: llaves como paréntesis dentro de una operación
        const a = suma();
        espera('}', 'Falta cerrar «}»');
        return a;
      }
      if (t.t === '[') {
        const items = [];
        if (!es(']')) { items.push(relacion()); while (es(',')) { toma(); items.push(relacion()); } }
        espera(']', 'Falta cerrar «]»');
        return { k: 'lista', items };
      }
      if (t.t === '|') {
        enAbs++;
        const a = suma();
        enAbs--;
        espera('|', 'Falta cerrar «|»');
        return { k: 'call', f: 'abs', args: [a] };
      }
      if (t.t === 'op' && t.v === '-') return { k: 'neg', a: unario() };
      fallo(t.t === ')' ? 'Sobra «)»' : 'Falta algo antes');
    }
    function postfijoSinSigno() { if (es('op', '-')) { toma(); return { k: 'neg', a: postfijo() }; } return potencia(); }
    function argumentos() {
      espera('(', 'Falta «(»');
      const args = [];
      if (!es(')')) { args.push(suma()); while (es(',')) { toma(); args.push(suma()); } }
      espera(')', 'Falta cerrar «)»');
      return args;
    }
    // Enunciado: lo principal y, al final, uno o varios {condición} de dominio
    const principal = relacion();
    const dominio = [];
    while (es('{')) {
      toma();
      dominio.push(relacion());
      espera('}', 'Falta cerrar «}»');
    }
    if (p < ts.length) fallo(ts[p].t === ')' ? 'Sobra «)»' : 'Sobra algo al final');
    return { principal, dominio };
  }

  /* ---------- Qué variables usa ---------- */
  function usadas(n, out = new Set()) {
    if (!n) return out;
    if (n.k === 'var') out.add(n.n);
    for (const k of ['a', 'b']) if (n[k]) usadas(n[k], out);
    for (const k of ['args', 'items', 'terms']) if (n[k]) n[k].forEach((x) => usadas(x, out));
    return out;
  }
  const llamadas = (n, out = new Set()) => {
    if (!n) return out;
    if (n.k === 'ucall') out.add(n.n);
    for (const k of ['a', 'b']) if (n[k]) llamadas(n[k], out);
    for (const k of ['args', 'items', 'terms']) if (n[k]) n[k].forEach((x) => llamadas(x, out));
    return out;
  };

  /* ---------- Árbol → funciones ---------- */
  const factorial = (n) => {
    if (n < 0 || !Number.isFinite(n)) return NaN;
    if (Number.isInteger(n)) { if (n > 170) return Infinity; let r = 1; for (let i = 2; i <= n; i++) r *= i; return r; }
    return gamma(n + 1);
  };
  function gamma(z) {  // Lanczos
    if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
    const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
      12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    z -= 1;
    let x = c[0];
    for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
    const t = z + g + 0.5;
    return Math.sqrt(2 * Math.PI) * t ** (z + 0.5) * Math.exp(-t) * x;
  }
  function potenciaReal(a, b) {
    // Raíces impares de negativos: (-8)^(1/3) = -2, como esperaría cualquiera
    if (a < 0 && !Number.isInteger(b)) {
      const inv = 1 / b, k = Math.round(inv);
      if (Math.abs(inv - k) < 1e-9 && k % 2 !== 0) return -Math.pow(-a, b);
    }
    return Math.pow(a, b);
  }

  // Compila un nodo a (s) => número; `s` lleva x, y, t, θ; `env` las variables y funciones del programa
  function compilar(n, env, locales = null) {
    switch (n.k) {
      case 'num': { const v = n.v; return () => v; }
      case 'var': {
        const nombre = n.n;
        if (locales && locales.includes(nombre)) return (s) => s[nombre];
        if (COORDS.has(nombre) || nombre === 'r') return (s) => s[nombre];
        if (nombre in CONSTANTES && !(nombre in env.vars)) { const v = CONSTANTES[nombre]; return () => v; }
        return () => { const v = env.vars[nombre]; return v === undefined ? NaN : v; };
      }
      case 'neg': { const a = compilar(n.a, env, locales); return (s) => -a(s); }
      case 'fact': { const a = compilar(n.a, env, locales); return (s) => factorial(a(s)); }
      case 'bin': {
        const a = compilar(n.a, env, locales), b = compilar(n.b, env, locales);
        switch (n.op) {
          case '+': return (s) => a(s) + b(s);
          case '-': return (s) => a(s) - b(s);
          case '*': return (s) => a(s) * b(s);
          case '/': return (s) => a(s) / b(s);
          case '^': return (s) => potenciaReal(a(s), b(s));
        }
        break;
      }
      case 'call': {
        const f = FUNCIONES[n.f];
        const args = n.args.map((x) => compilar(x, env, locales));
        if (n.f === 'log' && n.base) { const lb = Math.log(n.base), a = args[0]; return (s) => Math.log(a(s)) / lb; }
        if (n.f === 'log' && args.length === 2) { const [a, b] = args; return (s) => Math.log(b(s)) / Math.log(a(s)); }
        if (args.length === 1) { const a = args[0]; return (s) => f(a(s)); }
        if (args.length === 2) { const [a, b] = args; return (s) => f(a(s), b(s)); }
        return (s) => f(...args.map((g) => g(s)));
      }
      case 'ucall': {
        const args = n.args.map((x) => compilar(x, env, locales));
        const nombre = n.n;
        const llamar = (s, dx = 0) => {
          const def = env.funciones[nombre];
          if (!def || env.prof > 60) return NaN;
          const local = { x: s.x, y: s.y, t: s.t, 'θ': s['θ'] };
          def.params.forEach((pn, i) => { local[pn] = args[i] ? args[i](s) : NaN; });
          if (dx) local[def.params[0]] += dx;
          env.prof++;
          try { return def.f(local); } finally { env.prof--; }
        };
        if (!n.primas) return llamar;
        // f′ y f″ numéricas (diferencias centradas) respecto a la primera variable
        const x0 = args[0] || (() => NaN);
        if (n.primas === 1) return (s) => { const h = 1e-5 * (1 + Math.abs(x0(s))); return (llamar(s, h) - llamar(s, -h)) / (2 * h); };
        if (n.primas === 2) return (s) => { const h = 1e-3 * (1 + Math.abs(x0(s))); return (llamar(s, h) - 2 * llamar(s) + llamar(s, -h)) / (h * h); };
        fallo('Hasta la segunda derivada: f″(x)');
      }
      case 'tupla': fallo('Un punto no va dentro de una operación');
      case 'lista': fallo('Una lista no va dentro de una operación');
      case 'rel': fallo('Una comparación no va dentro de una operación');
    }
    fallo('Expresión rara');
  }
  function predicado(cond, env) {
    if (cond.k !== 'rel') fallo('Entre llaves va una condición: {x > 0}');
    const fs = cond.terms.map((t) => compilar(t, env));
    const ops = cond.ops;
    return (s) => {
      for (let i = 0; i < ops.length; i++) {
        const a = fs[i](s), b = fs[i + 1](s);
        const ok = { '<': a < b, '>': a > b, '<=': a <= b, '>=': a >= b, '=': Math.abs(a - b) < 1e-9, '!=': a !== b }[ops[i]];
        if (!ok) return false;
      }
      return true;
    };
  }
  const conDominio = (f, dom) => (dom ? (s) => (dom(s) ? f(s) : NaN) : f);

  /* ---------- Clasificar cada línea ---------- */
  const DEF_FN = /^\s*([A-Za-z](?:_\{?[A-Za-z0-9]+\}?)?)\s*\(\s*([A-Za-zθ](?:\s*,\s*[A-Za-zθ])*)\s*\)\s*=/;
  const RESERVADAS = new Set(['x', 'y', 't', 'θ', 'r', 'e', 'π', 'τ']);
  const esVar = (n, nombre) => n && n.k === 'var' && n.n === nombre;

  function analizar(texto, env, definidas) {
    const src = String(texto ?? '').trim();
    if (!src) return { tipo: 'vacia' };
    // Función con nombre: f(x) = …, g(a, b) = …
    const def = DEF_FN.exec(src);
    if (def && !['x', 'y', 'r'].includes(def[1]) && !nombreFn(def[1].toLowerCase())) {
      const nombre = def[1].replace(/[{}]/g, '');
      const params = def[2].split(',').map((x) => x.trim().replace(/^theta$/, 'θ'));
      const { principal, dominio } = parse(src.slice(def[0].length), definidas);
      return { tipo: 'funcion', nombre, params, cuerpo: principal, dominio, usa: usadas(principal), llama: llamadas(principal) };
    }
    const { principal, dominio } = parse(src, definidas);
    const usa = usadas(principal);
    dominio.forEach((d) => usadas(d, usa));
    const llama = llamadas(principal);
    const base = { usa, llama, dominio, ast: principal };
    if (principal.k === 'rel') {
      if (principal.ops.length > 1) fallo('Usa una sola comparación (las dobles van entre llaves: {0 < x < 3})');
      const [l, r] = principal.terms, op = principal.ops[0];
      const ul = usadas(l), ur = usadas(r);
      if (op === '!=') fallo('«≠» solo vale dentro de unas llaves');
      if (op === '=') {
        // Deslizador o constante: a = 3, b = 2a
        if (l.k === 'var' && !RESERVADAS.has(l.n) && ![...ur].some((v) => COORDS.has(v))) {
          return { ...base, usa: ur, tipo: 'param', nombre: l.n, expr: r, literal: r.k === 'num' || (r.k === 'neg' && r.a.k === 'num') };
        }
        if (esVar(l, 'y') && !ur.has('y')) return { ...base, tipo: 'explicita', expr: r };
        if (esVar(r, 'y') && !ul.has('y')) return { ...base, tipo: 'explicita', expr: l };
        if (esVar(l, 'x') && !ur.has('x')) return { ...base, tipo: 'xdey', expr: r };
        if (esVar(r, 'x') && !ul.has('x')) return { ...base, tipo: 'xdey', expr: l };
        if (esVar(l, 'r') && !ur.has('r') && !ur.has('x') && !ur.has('y')) return { ...base, tipo: 'polar', expr: r };
        return { ...base, tipo: 'implicita', expr: { k: 'bin', op: '-', a: l, b: r } };
      }
      const estricta = op === '<' || op === '>';
      const mayor = op === '>' || op === '>=';
      if (esVar(l, 'y') && !ur.has('y')) return { ...base, tipo: 'region-y', expr: r, arriba: mayor, estricta };
      if (esVar(r, 'y') && !ul.has('y')) return { ...base, tipo: 'region-y', expr: l, arriba: !mayor, estricta };
      if (esVar(l, 'x') && !ur.has('x')) return { ...base, tipo: 'region-x', expr: r, derecha: mayor, estricta };
      if (esVar(r, 'x') && !ul.has('x')) return { ...base, tipo: 'region-x', expr: l, derecha: !mayor, estricta };
      // F(x,y) op 0 con F = l − r: la región es donde F < 0 (o > 0)
      return { ...base, tipo: 'region', expr: { k: 'bin', op: '-', a: l, b: r }, positiva: mayor, estricta };
    }
    if (principal.k === 'tupla') {
      if (principal.items.length !== 2) fallo('Un punto tiene dos coordenadas: (x, y)');
      if (usa.has('t')) return { ...base, tipo: 'parametrica', items: principal.items };
      if (usa.has('x') || usa.has('y')) fallo('Un punto no usa x ni y (para una curva con parámetro, usa t)');
      return { ...base, tipo: 'punto', items: principal.items };
    }
    if (principal.k === 'lista') {
      if (principal.items.every((i) => i.k === 'tupla' && i.items.length === 2)) return { ...base, tipo: 'puntos', items: principal.items };
      return { ...base, tipo: 'valor-lista', items: principal.items };
    }
    if (usa.has('y') && usa.has('x')) fallo('Le falta el «=» (p. ej. x² + y² = 4)');
    if (usa.has('y')) fallo('Escribe x = … para una curva que depende de y');
    if (usa.has('θ')) return { ...base, tipo: 'polar', expr: principal };
    if (usa.has('x')) return { ...base, tipo: 'explicita', expr: principal };
    if (usa.has('t')) fallo('Con t, escribe un punto que se mueve: (cos t, sin t)');
    return { ...base, tipo: 'valor', expr: principal };
  }

  /* ---------- Programa: todas las líneas juntas ---------- */
  function programa(textos, valores = {}) {
    const env = { vars: {}, funciones: {}, prof: 0 };
    const lista = textos.map((t) => (typeof t === 'string' ? { texto: t } : t));
    // 1) Nombres de funciones definidas (para leer «f(x)» como llamada y no como f·x)
    const definidas = new Set();
    for (const e of lista) { const m = DEF_FN.exec(String(e.texto ?? '')); if (m && !['x', 'y', 'r'].includes(m[1]) && !nombreFn(m[1].toLowerCase())) definidas.add(m[1].replace(/[{}]/g, '')); }
    // 2) Analizar cada línea
    const entradas = lista.map((e) => {
      try { return { ...analizar(e.texto, env, definidas) }; } catch (err) {
        if (err instanceof ErrorGrafica) return { tipo: 'error', error: err.message };
        return { tipo: 'error', error: 'No se entiende' };
      }
    });
    // 3) Parámetros: primero los literales (deslizadores), luego los que dependen de otros, en orden de dependencias
    const params = entradas.filter((e) => e.tipo === 'param');
    const vistos = new Map();
    for (const e of params) {
      if (vistos.has(e.nombre)) { e.tipo = 'error'; e.error = `«${e.nombre}» ya está definida más arriba`; continue; }
      vistos.set(e.nombre, e);
    }
    for (const e of entradas.filter((x) => x.tipo === 'funcion')) {
      if (env.funciones[e.nombre]) { e.tipo = 'error'; e.error = `La función ${e.nombre} ya existe`; continue; }
      try {
        const dom = e.dominio.length ? e.dominio.map((d) => predicado(d, env)) : null;
        const cuerpo = compilar(e.cuerpo, env, e.params);
        env.funciones[e.nombre] = { params: e.params, f: dom ? (s) => (dom.every((p) => p(s)) ? cuerpo(s) : NaN) : cuerpo };
        // f(x) = … también se dibuja, como y = f(x)
        if (e.params.length === 1 && e.params[0] === 'x') { const def = env.funciones[e.nombre]; const s = { x: 0, y: 0, t: 0, 'θ': 0 }; e.f = (x) => { s.x = x; return def.f(s); }; }
      } catch (err) { e.tipo = 'error'; e.error = err.message; }
    }
    const pendientes = params.filter((e) => e.tipo === 'param');
    const orden = [];  // en el orden en que se pueden calcular (b = 2a va después de a)
    for (let vuelta = 0; vuelta < pendientes.length + 1; vuelta++) {
      for (const e of pendientes) {
        if (e.valor !== undefined || e.tipo !== 'param') continue;
        const deps = [...e.usa].filter((v) => vistos.has(v) && v !== e.nombre);
        if (deps.some((d) => env.vars[d] === undefined)) continue;
        if (e.usa.has(e.nombre)) { e.tipo = 'error'; e.error = `«${e.nombre}» depende de sí misma`; continue; }
        try {
          const f = compilar(e.expr, env);
          e.valor = e.literal && e.nombre in valores ? valores[e.nombre] : f({});
          env.vars[e.nombre] = e.valor;
          e.calcular = f;
          orden.push(e);
        } catch (err) { e.tipo = 'error'; e.error = err.message; }
      }
    }
    for (const e of pendientes) if (e.tipo === 'param' && e.valor === undefined) { e.tipo = 'error'; e.error = 'Depende de algo que no existe o en círculo'; }
    // 4) Compilar lo que se dibuja
    const definidasVars = new Set([...vistos.keys()].filter((k) => vistos.get(k).tipo === 'param'));
    for (const e of entradas) {
      if (['vacia', 'error', 'param', 'funcion'].includes(e.tipo)) continue;
      try {
        const dom = e.dominio?.length ? (() => { const ps = e.dominio.map((d) => predicado(d, env)); return (s) => ps.every((p) => p(s)); })() : null;
        e.tieneDominio = !!dom;
        switch (e.tipo) {
          case 'explicita': { const f = conDominio(compilar(e.expr, env), dom); const s = { x: 0, y: 0, t: 0, 'θ': 0 }; e.f = (x) => { s.x = x; return f(s); }; break; }
          case 'region-y': { const f = conDominio(compilar(e.expr, env), dom); const s = { x: 0, y: 0, t: 0, 'θ': 0 }; e.f = (x) => { s.x = x; return f(s); }; break; }
          case 'xdey': case 'region-x': { const f = conDominio(compilar(e.expr, env), dom); const s = { x: 0, y: 0, t: 0, 'θ': 0 }; e.g = (y) => { s.y = y; return f(s); }; break; }
          case 'polar': { const f = conDominio(compilar(e.expr, env), dom); const s = { x: 0, y: 0, t: 0, 'θ': 0 }; e.r = (th) => { s['θ'] = th; return f(s); }; break; }
          case 'parametrica': {
            const [fx, fy] = e.items.map((i) => compilar(i, env));
            const s = { x: 0, y: 0, t: 0, 'θ': 0 };
            e.p = (t) => { s.t = t; if (dom && !dom(s)) return [NaN, NaN]; return [fx(s), fy(s)]; };
            break;
          }
          case 'implicita': case 'region': { const f = conDominio(compilar(e.expr, env), dom); const s = { x: 0, y: 0, t: 0, 'θ': 0 }; e.F = (x, y) => { s.x = x; s.y = y; return f(s); }; break; }
          case 'punto': { const fs = e.items.map((i) => compilar(i, env)); e.calcPuntos = () => [fs.map((f) => f({}))]; break; }
          case 'puntos': { const fs = e.items.map((tu) => tu.items.map((i) => compilar(i, env))); e.calcPuntos = () => fs.map((par) => par.map((f) => f({}))); break; }
          case 'valor': { const f = compilar(e.expr, env); e.calcValor = () => f({ x: 0, y: 0, t: 0, 'θ': 0 }); break; }
          case 'valor-lista': { const fs = e.items.map((i) => compilar(i, env)); e.calcValor = () => fs.map((f) => f({})); break; }
        }
        if (e.calcPuntos) e.puntos = e.calcPuntos();
        if (e.calcValor) e.valor = e.calcValor();
      } catch (err) { e.tipo = 'error'; e.error = err.message; }
    }
    // 5) Letras sin definir → deslizadores que propone la página
    const todas = new Set(Object.keys(env.funciones));
    for (const e of entradas) {
      if (e.tipo === 'error' || e.tipo === 'vacia') { e.libres = []; continue; }
      const locales = new Set(e.tipo === 'funcion' ? e.params : []);
      e.libres = [...(e.usa || [])].filter((v) => !COORDS.has(v) && v !== 'r' && !(v in CONSTANTES) && !definidasVars.has(v)
        && !locales.has(v) && !todas.has(v));
      const sinDef = [...(e.llama || [])].filter((f) => !env.funciones[f]);
      if (sinDef.length && e.tipo !== 'error') { e.tipo = 'error'; e.error = `La función ${sinDef[0]} no está definida`; }
    }
    // Recalcular con otros valores de los deslizadores (sin volver a compilar)
    const recalcular = () => {
      for (const e of orden) if (!e.literal) { e.valor = e.calcular({}); env.vars[e.nombre] = e.valor; }
      for (const e of entradas) {
        if (e.calcPuntos && e.tipo !== 'error') e.puntos = e.calcPuntos();
        if (e.calcValor && e.tipo !== 'error') e.valor = e.calcValor();
      }
    };
    return {
      entradas, vars: env.vars, funciones: env.funciones,
      poner(nombre, valor) { env.vars[nombre] = valor; const e = vistos.get(nombre); if (e) e.valor = valor; recalcular(); },
    };
  }

  /* ---------- Muestrear y analizar ---------- */
  // y = f(x) entre x0 y x1 con n muestras: tramos sin saltos (asíntotas, huecos del dominio) de [x, y]
  function tramos(f, x0, x1, n, saltoMax = Infinity) {
    const out = [];
    let tramo = [];
    let prev = null;
    const dx = (x1 - x0) / n;
    for (let i = 0; i <= n; i++) {
      const x = x0 + i * dx;
      const y = f(x);
      if (!Number.isFinite(y)) { if (tramo.length) out.push(tramo); tramo = []; prev = null; continue; }
      if (prev && Math.abs(y - prev[1]) > saltoMax) {
        // ¿Salto de verdad (asíntota) o solo muy empinada? Se mira en medio
        const ym = f(x - dx / 2);
        const continua = Number.isFinite(ym) && (ym - prev[1]) * (y - ym) >= 0 && Math.abs(ym - prev[1]) < Math.abs(y - prev[1]);
        if (!continua) { if (tramo.length > 1) out.push(tramo); tramo = []; }
      }
      tramo.push([x, y]);
      prev = [x, y];
    }
    if (tramo.length) out.push(tramo);
    return out;
  }
  // Curva de un parámetro (polar o paramétrica): puntos con cortes donde no existe
  function curva(p, t0, t1, n, saltoMax = Infinity) {
    const out = [];
    let tramo = [], prev = null;
    for (let i = 0; i <= n; i++) {
      const t = t0 + ((t1 - t0) * i) / n;
      const [x, y] = p(t);
      if (!Number.isFinite(x) || !Number.isFinite(y)) { if (tramo.length) out.push(tramo); tramo = []; prev = null; continue; }
      if (prev && Math.hypot(x - prev[0], y - prev[1]) > saltoMax) { if (tramo.length) out.push(tramo); tramo = []; }
      tramo.push([x, y]);
      prev = [x, y];
    }
    if (tramo.length) out.push(tramo);
    return out;
  }
  // F(x, y) = 0 por cuadrados (marching squares) en una rejilla de nx × ny celdas: segmentos [[x, y], [x, y]]
  function contorno(F, x0, x1, y0, y1, nx, ny) {
    const dx = (x1 - x0) / nx, dy = (y1 - y0) / ny;
    const v = new Float64Array((nx + 1) * (ny + 1));
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) v[j * (nx + 1) + i] = F(x0 + i * dx, y0 + j * dy);
    const segs = [];
    const lerp = (a, b, va, vb) => a + ((b - a) * va) / (va - vb);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const a = v[j * (nx + 1) + i], b = v[j * (nx + 1) + i + 1], c = v[(j + 1) * (nx + 1) + i + 1], d = v[(j + 1) * (nx + 1) + i];
        if (![a, b, c, d].every(Number.isFinite)) continue;
        const xa = x0 + i * dx, ya = y0 + j * dy;
        const pts = [];
        // Bordes: abajo (a-b), derecha (b-c), arriba (d-c), izquierda (a-d)
        if ((a < 0) !== (b < 0)) pts.push([lerp(xa, xa + dx, a, b), ya]);
        if ((b < 0) !== (c < 0)) pts.push([xa + dx, lerp(ya, ya + dy, b, c)]);
        if ((d < 0) !== (c < 0)) pts.push([lerp(xa, xa + dx, d, c), ya + dy]);
        if ((a < 0) !== (d < 0)) pts.push([xa, lerp(ya, ya + dy, a, d)]);
        // Un cambio de signo por un polo (1/x = y) no es un cero: en medio del corte el valor sale enorme
        if (pts.length >= 2) {
          const m = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(d));
          const medio = F((pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2);
          if (!(Math.abs(medio) <= m)) continue;
        }
        if (pts.length === 2) segs.push(pts);
        else if (pts.length === 4) {
          const centro = F(xa + dx / 2, ya + dy / 2);
          if ((centro < 0) === (a < 0)) segs.push([pts[0], pts[1]], [pts[2], pts[3]]);
          else segs.push([pts[0], pts[3]], [pts[1], pts[2]]);
        }
      }
    }
    return segs;
  }
  // Ceros de f en [a, b]: cambios de signo con bisección (y tangentes: mínimos de |f| que llegan a 0)
  function raices(f, a, b, n = 400) {
    const out = [];
    let x0 = a, y0 = f(a);
    for (let i = 1; i <= n; i++) {
      const x1 = a + ((b - a) * i) / n, y1 = f(x1);
      if (Number.isFinite(y0) && Number.isFinite(y1)) {
        if (y0 === 0) out.push(x0);
        else if (y0 * y1 < 0) {
          const r = biseccion(f, x0, x1);
          // Que no sea una asíntota (tan x): el valor en la raíz tiene que ser pequeño
          if (r !== null && Math.abs(f(r)) < 1e-6 * (1 + Math.abs(y0) + Math.abs(y1))) out.push(r);
        }
      }
      x0 = x1; y0 = y1;
    }
    if (Number.isFinite(y0) && y0 === 0) out.push(x0);
    return unicos(out, (b - a) / n / 2);
  }
  function biseccion(f, a, b) {
    let fa = f(a);
    for (let k = 0; k < 80; k++) {
      const m = (a + b) / 2, fm = f(m);
      if (!Number.isFinite(fm)) return null;
      if (fm === 0 || (b - a) / 2 < 1e-12) return m;
      if (fa * fm < 0) b = m; else { a = m; fa = fm; }
    }
    return (a + b) / 2;
  }
  // Máximos y mínimos locales de f en [a, b]: { x, y, tipo: 'max'|'min' }
  function extremos(f, a, b, n = 400) {
    const out = [];
    const h = (b - a) / n;
    const ys = Array.from({ length: n + 1 }, (_, i) => f(a + i * h));
    for (let i = 1; i < n; i++) {
      const [y0, y1, y2] = [ys[i - 1], ys[i], ys[i + 1]];
      if (![y0, y1, y2].every(Number.isFinite)) continue;
      const max = y1 >= y0 && y1 > y2, min = y1 <= y0 && y1 < y2;
      if (!max && !min) continue;
      if (Math.abs(y1 - y0) + Math.abs(y2 - y1) > 1e6) continue;  // un polo, no un extremo
      // Afinar con sección áurea en [x-h, x+h]
      let lo = a + (i - 1) * h, hi = a + (i + 1) * h;
      const g = (x) => (max ? -f(x) : f(x));
      const fi = (Math.sqrt(5) - 1) / 2;
      for (let k = 0; k < 60; k++) {
        const c = hi - fi * (hi - lo), d = lo + fi * (hi - lo);
        if (g(c) < g(d)) hi = d; else lo = c;
      }
      const x = (lo + hi) / 2, y = f(x);
      if (Number.isFinite(y) && Math.abs(y) < 1e12) out.push({ x, y, tipo: max ? 'max' : 'min' });
    }
    return out;
  }
  const cortes = (f, g, a, b, n = 400) => raices((x) => f(x) - g(x), a, b, n).map((x) => ({ x, y: f(x) }));
  function unicos(xs, tol) {
    const out = [];
    for (const x of xs.sort((p, q) => p - q)) if (!out.length || Math.abs(x - out[out.length - 1]) > tol) out.push(x);
    return out;
  }

  /* ---------- Números y LaTeX ---------- */
  function fmt(n, dec = 4) {
    if (typeof n !== 'number') return String(n);
    if (Number.isNaN(n)) return 'no existe';
    if (!Number.isFinite(n)) return n > 0 ? '∞' : '−∞';
    if (Math.abs(n) < 1e-12) return '0';
    if (Math.abs(n) >= 1e9 || Math.abs(n) < 1e-4) return n.toExponential(3).replace('.', ',').replace('e', '·10^').replace('+', '');
    return Number(n.toFixed(dec)).toLocaleString('es-ES', { maximumFractionDigits: dec, useGrouping: false }).replace('-', '−');
  }
  const LTX_FN = { sin: '\\sin', cos: '\\cos', tan: '\\tan', asin: '\\arcsin', acos: '\\arccos', atan: '\\arctan', sinh: '\\sinh',
    cosh: '\\cosh', tanh: '\\tanh', ln: '\\ln', log: '\\log', exp: '\\exp', sec: '\\sec', csc: '\\csc', cot: '\\cot', min: '\\min', max: '\\max' };
  const LTX_VAR = { 'θ': '\\theta', 'π': '\\pi', 'τ': '\\tau', 'φ': '\\varphi', 'α': '\\alpha', 'β': '\\beta', 'γ': '\\gamma', 'λ': '\\lambda', 'μ': '\\mu', 'ω': '\\omega' };
  function latex(n, padre = 0) {
    const env = (s, p) => (p < padre ? `\\left(${s}\\right)` : s);
    switch (n.k) {
      case 'num': return fmt(n.v, 10).replace('−', '-').replace(',', '{,}');
      case 'var': { const [b, sub] = n.n.split('_'); return (LTX_VAR[b] || b) + (sub ? `_{${sub}}` : ''); }
      case 'neg': return env(`-${latex(n.a, 3)}`, 3);
      case 'fact': return `${latex(n.a, 5)}!`;
      case 'bin':
        if (n.op === '/') return env(`\\frac{${latex(n.a)}}{${latex(n.b)}}`, 2);
        if (n.op === '^') return env(`{${latex(n.a, 5)}}^{${latex(n.b)}}`, 4);
        if (n.op === '*') {
          const numNum = n.b.k === 'num' || (n.a.k !== 'num' && n.b.k === 'neg');
          return env(`${latex(n.a, 2)}${numNum || !n.impl ? ' \\cdot ' : ' '}${latex(n.b, 2.5)}`, 2);
        }
        return env(`${latex(n.a, 1)} ${n.op} ${latex(n.b, 1.5)}`, 1);
      case 'call':
        if (n.f === 'sqrt') return `\\sqrt{${latex(n.args[0])}}`;
        if (n.f === 'cbrt') return `\\sqrt[3]{${latex(n.args[0])}}`;
        if (n.f === 'abs') return `\\left|${latex(n.args[0])}\\right|`;
        if (n.f === 'log' && n.base) return `\\log_{${n.base}}\\left(${latex(n.args[0])}\\right)`;
        return `${LTX_FN[n.f] || `\\operatorname{${n.f}}`}\\left(${n.args.map((a) => latex(a)).join(', ')}\\right)`;
      case 'ucall': return `${n.n}${"'".repeat(n.primas || 0)}\\left(${n.args.map((a) => latex(a)).join(', ')}\\right)`;
      case 'tupla': return `\\left(${n.items.map((a) => latex(a)).join(', ')}\\right)`;
      case 'lista': return `\\left[${n.items.map((a) => latex(a)).join(', ')}\\right]`;
      case 'rel': return n.terms.map((t, i) => (i ? ` ${{ '<=': '\\le', '>=': '\\ge', '!=': '\\ne' }[n.ops[i - 1]] || n.ops[i - 1]} ` : '') + latex(t)).join('');
    }
    return '';
  }
  /** LaTeX de una línea tal como se escribió (o null si no se entiende). */
  function aLatex(texto, definidas = new Set()) {
    try {
      const src = String(texto ?? '').trim();
      if (!src) return '';
      const def = DEF_FN.exec(src);
      if (def && !['x', 'y', 'r'].includes(def[1]) && !nombreFn(def[1].toLowerCase())) {
        const { principal, dominio } = parse(src.slice(def[0].length), new Set([...definidas, def[1]]));
        const params = def[2].split(',').map((x) => latex({ k: 'var', n: x.trim().replace(/^theta$/, 'θ') }));
        return `${def[1].replace(/_(\w+)/, '_{$1}')}\\left(${params.join(', ')}\\right) = ${latex(principal)}${dominio.map((d) => ` \\left\\{${latex(d)}\\right\\}`).join('')}`;
      }
      const { principal, dominio } = parse(src, definidas);
      return latex(principal) + dominio.map((d) => ` \\left\\{${latex(d)}\\right\\}`).join('');
    } catch { return null; }
  }

  /* ---------- Rejilla: pasos «bonitos» (1, 2, 5 × 10ⁿ) ---------- */
  function paso(rango, divisiones = 8) {
    const bruto = rango / divisiones;
    const p10 = 10 ** Math.floor(Math.log10(bruto));
    const m = bruto / p10;
    return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p10;
  }

  window.GraficaMotor = {
    programa, analizar: (t) => analizar(t, { vars: {}, funciones: {} }, new Set()), parse, tokens, aLatex, latex,
    tramos, curva, contorno, raices, extremos, cortes, fmt, paso, FUNCIONES, ALIAS,
  };
})();
