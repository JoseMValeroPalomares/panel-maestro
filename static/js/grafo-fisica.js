/* ==========================================================================
   grafo-fisica.js — la física de la vista normal del grafo (window.GrafoFisica). Pura: sin DOM ni vis-network.

   Cada nodo: { id, x, y, grupo, categoria (bool), fijo (bool), hw, y0, y1 } — media anchura y lo que baja/sube su caja con la
   etiqueta desde el centro. Los pasos cambian x/y en el propio nodo y devuelven si algo sigue moviéndose.

   · simular(nodos, enlaces) → { paso() }: recoloca todo. Cada categoría con sus notas directas es un racimo redondo; los
     enlaces acercan racimos y notas, los de una misma raíz van juntos, los racimos no se pisan (empiezan encogidos para
     poder cruzarse) y ninguna etiqueta pisa a otra. Se enfría sola (~250 pasos). Los fijos no se mueven.
   · arrastre(nodos, enlaces, id) → { llevar(x, y), soltar(), paso() }: lo que cuelga de una categoría va con ella, las
     notas enlazadas acompañan un poco como con una goma y lo que estorba se aparta. Al soltar, las enlazadas vuelven.
   ========================================================================== */
window.GrafoFisica = (() => {
  const CELDA = 220, HUECO = 8;

  // Parejas cercanas, por rejilla: ni con mil nodos se comparan todos con todos
  function parejas(nodos, celda, f) {
    const rejilla = new Map(), clave = (i, j) => i * 100003 + j;
    nodos.forEach((n, i) => {
      const k = clave(Math.floor(n.x / celda), Math.floor(n.y / celda));
      if (!rejilla.has(k)) rejilla.set(k, []);
      rejilla.get(k).push(i);
    });
    nodos.forEach((n, i) => {
      const cx = Math.floor(n.x / celda), cy = Math.floor(n.y / celda);
      for (let a = cx - 1; a <= cx + 1; a++) for (let b = cy - 1; b <= cy + 1; b++) {
        for (const j of rejilla.get(clave(a, b)) || []) if (j > i) f(n, nodos[j]);
      }
    });
  }
  // Cuánto se pisan dos cajas (null = nada) y hacia dónde se separan antes
  function solape(a, b) {
    const x = a.hw + b.hw + HUECO - Math.abs(a.x - b.x);
    if (x <= 0) return null;
    const y = a.y < b.y ? a.y + a.y1 - (b.y - b.y0) + HUECO : b.y + b.y1 - (a.y - a.y0) + HUECO;
    if (y <= 0) return null;
    return x < y ? { x: (a.x < b.x ? -1 : 1) * x, y: 0 } : { x: 0, y: (a.y < b.y ? -1 : 1) * y };
  }
  function separar(nodos, fuerza, vale = () => true) {
    let cuanto = 0;
    parejas(nodos, CELDA, (a, b) => {
      if ((a.fijo && b.fijo) || !vale(a, b)) return;
      const s = solape(a, b);
      if (!s) return;
      cuanto = Math.max(cuanto, Math.abs(s.x + s.y));
      const pa = a.fijo ? 0 : b.fijo ? 1 : 0.5;
      a.choca = b.choca = true;
      a.x += s.x * pa * fuerza; a.y += s.y * pa * fuerza;
      b.x -= s.x * (1 - pa) * fuerza; b.y -= s.y * (1 - pa) * fuerza;
    });
    return cuanto;
  }

  function simular(nodos, enlaces, { calor = 1 } = {}) {
    const porId = new Map(nodos.map((n) => [n.id, n])), grado = new Map();
    const muelles = enlaces.filter((e) => porId.has(e.from) && porId.has(e.to) && e.from !== e.to).map((e) => ({ a: porId.get(e.from), b: porId.get(e.to), cat: e.type === 'category' }));
    for (const m of muelles) if (!m.cat) for (const n of [m.a, m.b]) grado.set(n, (grado.get(n) || 0) + 1);
    const hijos = new Map();
    for (const m of muelles) if (m.cat) hijos.set(m.a, (hijos.get(m.a) || 0) + 1);
    const madre = new Map();  // el racimo de una nota es el de su categoría
    for (const m of muelles) if (m.cat && !m.b.categoria && !madre.has(m.b)) madre.set(m.b, m.a);
    const racimos = new Map(), raices = new Map();
    nodos.forEach((n, i) => {
      n.vx = n.vy = 0;
      if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) { n.x = 60 * Math.sqrt(i) * Math.cos(i * 2.4); n.y = 60 * Math.sqrt(i) * Math.sin(i * 2.4); }
      const suyo = madre.get(n) || n;
      if (!racimos.has(suyo)) racimos.set(suyo, { nodos: [], area: 0, x: 0, y: 0, grupo: n.grupo });
      const g = racimos.get(suyo);
      g.nodos.push(n); g.area += (2 * n.hw + HUECO) * (n.y0 + n.y1 + HUECO);
    });
    const G = [...racimos.values()];
    for (const g of G) {
      g.r = Math.sqrt(g.area / Math.PI * 2.5) + 26;
      if (!raices.has(g.grupo)) raices.set(g.grupo, { racimos: [], area: 0, x: 0, y: 0 });
      const r = raices.get(g.grupo);
      r.racimos.push(g); r.area += g.area;
    }
    const inicio = calor;

    function paso() {
      const talla = inicio < 1 ? 1 : Math.min(1, 0.3 + 1.1 * (1 - calor));
      for (const m of muelles) {
        const dx = m.b.x - m.a.x, dy = m.b.y - m.a.y, d = Math.hypot(dx, dy) || 1;
        // Entre categorías, el muelle deja sitio a las notas de cada una
        const largo = m.cat ? 80 + (m.b.categoria ? 40 + 30 * Math.sqrt((hijos.get(m.a) || 0) + (hijos.get(m.b) || 0)) : 5 * Math.sqrt(hijos.get(m.a) || 0)) : 170;
        const k = m.cat ? (m.b.categoria ? 0.16 : 0.34) : (m.a.grupo === m.b.grupo ? 0.12 : 0.05) / Math.max(grado.get(m.a), grado.get(m.b));
        if (!m.cat && d < largo) continue;
        const f = (d - largo) / d * k * calor, pb = m.cat ? 0.75 : 0.5;  // la nota va a su categoría más que al revés
        m.a.vx += dx * f * (1 - pb); m.a.vy += dy * f * (1 - pb);
        m.b.vx -= dx * f * pb; m.b.vy -= dy * f * pb;
      }
      parejas(nodos, 300, (a, b) => {
        const dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy + 100;
        if (d2 > 90000) return;
        const f = 2600 * (a.categoria && b.categoria ? 5 : 1) / d2 * calor / Math.sqrt(d2);
        a.vx -= dx * f; a.vy -= dy * f; b.vx += dx * f; b.vy += dy * f;
      });
      for (const g of G) {
        g.x = g.y = 0;
        for (const n of g.nodos) { g.x += n.x; g.y += n.y; }
        g.x /= g.nodos.length; g.y /= g.nodos.length;
      }
      for (const r of raices.values()) {
        r.x = r.y = 0;
        for (const g of r.racimos) { r.x += g.x * g.area / r.area; r.y += g.y * g.area / r.area; }
        // Los racimos de una raíz, juntos; y todo hacia el centro, algo más a lo alto (la pantalla es apaisada)
        for (const g of r.racimos) { g.dx = ((r.x - g.x) * 0.02 - r.x * 0.012) * calor; g.dy = ((r.y - g.y) * 0.02 - r.y * 0.018) * calor; }
      }
      for (let i = 0; i < G.length; i++) for (let j = i + 1; j < G.length; j++) {
        const a = G[i], b = G[j], dx = b.x - a.x || 1, dy = b.y - a.y, d = Math.hypot(dx, dy), falta = talla * (a.r + b.r + (a.grupo === b.grupo ? 10 : 90)) - d;
        if (falta <= 0) continue;
        const f = falta / d * 0.3 * Math.max(calor, 0.15), pa = b.area / (a.area + b.area);
        a.dx -= dx * f * pa; a.dy -= dy * f * pa; b.dx += dx * f * (1 - pa); b.dy += dy * f * (1 - pa);
      }
      for (const g of G) for (const n of g.nodos) {
        const x = n.x - g.x, y = n.y - g.y, d = Math.hypot(x, y);
        n.vx += g.dx; n.vy += g.dy;
        if (d > g.r) { const f = (d - g.r) / d * 0.12 * calor; n.vx -= x * f; n.vy -= y * f; }  // nadie se aleja de los suyos
      }
      let mueve = 0;
      for (const n of nodos) {
        n.vx *= 0.62; n.vy *= 0.62;
        const v = Math.hypot(n.vx, n.vy);
        if (v > 90) { n.vx *= 90 / v; n.vy *= 90 / v; }
        if (n.fijo) continue;
        n.x += n.vx; n.y += n.vy;
        mueve = Math.max(mueve, v);
      }
      const pisan = separar(nodos, calor > 0.35 ? 0.35 : 0.7);
      calor *= 0.984;
      return calor > 0.02 || (pisan > 1 && calor > 0.0005);
    }
    return { paso };
  }

  function arrastre(nodos, enlaces, id) {
    const porId = new Map(nodos.map((n) => [n.id, n])), mio = porId.get(id), hijos = new Map();
    for (const e of enlaces) if (e.type === 'category') { if (!hijos.has(e.from)) hijos.set(e.from, []); hijos.get(e.from).push(e.to); }
    const suyos = new Set(), cola = [id];
    while (cola.length) { const i = cola.pop(); if (!suyos.has(i)) { suyos.add(i); cola.push(...(hijos.get(i) || [])); } }
    const enlazados = new Set(enlaces.filter((e) => e.type !== 'category' && (e.from === id || e.to === id)).map((e) => (e.from === id ? e.to : e.from)));
    for (const n of nodos) { n.casaX = n.x; n.casaY = n.y; n.sigue = suyos.has(n.id) ? 1 : enlazados.has(n.id) && !n.fijo ? 0.16 : 0; n.vx = n.vy = 0; }
    const clave = (a, b) => (a.id < b.id ? a.id + '\u0000' + b.id : b.id + '\u0000' + a.id), deAntes = new Set();
    parejas(nodos, CELDA, (a, b) => { if (solape(a, b)) deAntes.add(clave(a, b)); });  // lo que ya se pisaba no se toca
    // Lo que cuelga va con su categoría aunque estuviera fijado
    const fijos = nodos.filter((n) => n.fijo);
    for (const n of fijos) if (suyos.has(n.id)) n.fijo = false;
    mio.fijo = true;
    let dx = 0, dy = 0, suelto = false;
    function paso() {
      let mueve = 0;
      for (const n of nodos) {
        if (n === mio || n.fijo) continue;
        // Suelta ya la nota, lo que ha tenido que apartarse se queda donde ha cabido
        if (suelto && n.choca) { n.casaX += (n.x - n.casaX) * 0.25; n.casaY += (n.y - n.casaY) * 0.25; }
        n.choca = false;
        const x = n.casaX + dx * n.sigue - n.x, y = n.casaY + dy * n.sigue - n.y;
        const k = n.sigue === 1 ? 0.2 : 0.07;
        n.vx = n.vx * 0.66 + x * k; n.vy = n.vy * 0.66 + y * k;
        n.x += n.vx; n.y += n.vy;
        mueve = Math.max(mueve, Math.abs(n.vx) + Math.abs(n.vy));
      }
      // Lo que va con la nota arrastrada no se aparta entre sí: conserva su forma
      const pisan = separar(nodos, 0.4, (a, b) => !(a.sigue === 1 && b.sigue === 1) && !deAntes.has(clave(a, b)));
      return mueve > 0.12 || (suelto && pisan > 1);
    }
    return {
      paso, suyos,
      llevar(x, y) { dx = x - mio.casaX; dy = y - mio.casaY; mio.x = x; mio.y = y; },
      // Lo arrastrado se queda donde está; lo demás, donde haya cabido
      soltar() {
        suelto = true;
        for (const n of nodos) {
          if (n.sigue === 1) { n.casaX += dx; n.casaY += dy; }
          n.sigue = 0;
        }
        dx = dy = 0;
        mio.casaX = mio.x; mio.casaY = mio.y;
      },
      fin() { mio.fijo = false; for (const n of fijos) n.fijo = true; },
    };
  }

  return { simular, arrastre, solape };
})();
