/* ==========================================================================
   grafo-3d.js — vistas «Galaxia» y «Cerebro» del grafo (window.Grafo3D)

   · distribuir(modo, nodos, enlaces) → Map(id → [x, y, z]). Puro y siempre igual para las mismas notas. Primero se
     reparten tantos SITIOS como notas por la figura: en Cerebro, toda la corteza de los dos hemisferios (por encima, por
     los lados y por debajo); en Galaxia, un disco ancho y disperso, algo más denso en los brazos y el centro. Después se
     corta la figura en trozos seguidos del tamaño de cada categoría y, dentro, de cada subcategoría: en Cerebro, por
     donde van los lóbulos (frontal, temporal, parietal y occipital); en Galaxia, siguiendo el giro de la espiral.
   · montar(caja, opciones) → la escena. Se mueve como la vista normal: arrastrar el fondo desplaza, arrastrar una nota
     la mueve (con lo que cuelga de ella), la rueda acerca. Girar: Mayús + arrastrar, botón derecho, dos dedos o el
     botón «Girar» (`girarAlArrastrar`).
   Rendimiento: el fondo, las luces y las líneas van a una capa aparte que solo se rehace al girar; al desplazar o
   acercar se reutiliza movida o escalada. Las luces y los rótulos son imágenes ya pintadas (nada de degradados ni de
   texto por fotograma) y nada se pinta si no cambia.
   Ejes: x a la derecha, y hacia abajo, z hacia quien mira (la nuca del cerebro; la frente es z negativa).
   ========================================================================== */
window.Grafo3D = (() => {
  const tau = Math.PI * 2, AUREO = 0.6180339887;
  const limitar = (x, min, max) => Math.max(min, Math.min(max, x));

  // Secuencia reproducible para que la figura no salte al filtrar o cambiar de tema
  function secuencia(semilla) {
    return () => {
      semilla = (Math.imul(1664525, semilla) + 1013904223) >>> 0;
      return semilla / 4294967296;
    };
  }

  /* ---------- Las categorías como árbol, y su reparto en partes parecidas ---------- */
  // Pieza: { grupo, n, ids } (una categoría con sus notas directas) o { grupo, n, partes } (con subcategorías)
  function piezasDe(nodos, enlaces) {
    const porId = new Map(nodos.map((n) => [n.id, n])), hijos = new Map(), conPadre = new Set();
    for (const e of enlaces) {
      if (e.type !== 'category' || !porId.has(e.from) || !porId.has(e.to) || conPadre.has(e.to)) continue;
      conPadre.add(e.to);
      if (!hijos.has(e.from)) hijos.set(e.from, []);
      hijos.get(e.from).push(e.to);
    }
    const orden = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
    const juntar = (grupo, ids, partes) => {
      if (ids.length) partes.push({ grupo, n: ids.length, ids });
      partes.sort((a, b) => b.n - a.n || orden(a.ids?.[0] || '', b.ids?.[0] || ''));
      return partes.length === 1 ? partes[0] : { grupo, n: partes.reduce((s, p) => s + p.n, 0), partes };
    };
    const deCategoria = (id, grupo) => {
      const suyos = (hijos.get(id) || []).sort(orden);
      return juntar(grupo, [id, ...suyos.filter((h) => !hijos.has(h) && porId.get(h).type !== 'category')],
        suyos.filter((h) => hijos.has(h) || porId.get(h).type === 'category').map((h) => deCategoria(h, grupo)));
    };
    const grupos = new Map();
    for (const n of nodos) if (!conPadre.has(n.id)) {
      if (!grupos.has(n.group)) grupos.set(n.group, []);
      grupos.get(n.group).push(n.id);
    }
    return [...grupos.keys()].sort(orden).map((g) => {
      const suyos = grupos.get(g).sort(orden);
      return juntar(g, suyos.filter((id) => !hijos.has(id)), suyos.filter((id) => hijos.has(id)).map((id) => deCategoria(id, g)));
    }).sort((a, b) => b.n - a.n);
  }
  // Lóbulo de cada nota: su categoría y, en las grandes, cuál de sus subcategorías de primer nivel (0 = la categoría)
  function lobulosDe(nodos, enlaces) {
    const padre = new Map(), porId = new Map(nodos.map((n) => [n.id, n])), cuantos = new Map(), ramas = new Map(), salida = new Map();
    for (const e of enlaces) if (e.type === 'category' && !padre.has(e.to)) padre.set(e.to, e.from);
    for (const n of nodos) cuantos.set(n.group, (cuantos.get(n.group) || 0) + 1);
    for (const n of [...nodos].sort((a, b) => (a.id < b.id ? -1 : 1))) {
      let rama = null;
      for (let id = n.id, v = 0; v < 20 && padre.has(id); v++) { if (porId.get(id)?.type === 'category') rama = id; id = padre.get(id); }
      if (!rama || cuantos.get(n.group) < 24) { salida.set(n.id, { grupo: n.group, tono: 0 }); continue; }
      if (!ramas.has(n.group)) ramas.set(n.group, new Map());
      const suyas = ramas.get(n.group);
      if (!suyas.has(rama)) suyas.set(rama, suyas.size + 1);
      salida.set(n.id, { grupo: n.group, tono: suyas.get(rama) });
    }
    return salida;
  }
  // El color de la categoría, con un matiz distinto por subcategoría
  function matizar(color, tono) {
    const m = tono && /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
    if (!m) return color;
    const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16) / 255), max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    const l = (max + min) / 2, s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
    let h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = (h * 60 + [0, -9, 9, -5, 14, 4, -13][tono % 7] + 360) % 360;
    const luz = limitar(l + [0, -0.1, 0.02, -0.18, -0.03, 0.07, -0.06][tono % 7], 0.2, 0.85), a = s * Math.min(luz, 1 - luz);
    const canal = (n) => { const k = (n + h / 30) % 12; return Math.round(255 * (luz - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
    return '#' + canal(0) + canal(8) + canal(4);
  }
  // Reparte las piezas en k partes parecidas; la que no cabe en una se abre por sus subcategorías (o por la mitad)
  function equilibrar(piezas, k) {
    const total = piezas.reduce((s, p) => s + p.n, 0), tope = Math.max(1, (total / k) * 1.12);
    const cola = [...piezas];
    for (let i = 0; i < cola.length; i++) {
      const p = cola[i];
      if (p.n <= tope) continue;
      const m = Math.ceil(p.n / 2);
      cola.splice(i--, 1, ...(p.partes || [{ ...p, n: m, ids: p.ids.slice(0, m) }, { ...p, n: p.n - m, ids: p.ids.slice(m) }]));
    }
    cola.sort((a, b) => b.n - a.n);
    const partes = Array.from({ length: k }, () => ({ n: 0, piezas: [] }));
    for (const p of cola) {
      // Mejor junto a los suyos, si caben; si no, donde haya menos
      const menos = partes.reduce((a, b) => (b.n < a.n ? b : a));
      const suya = partes.find((q) => q.n + p.n <= tope && q.piezas.some((x) => x.grupo === p.grupo)) || menos;
      suya.piezas.push(p); suya.n += p.n;
    }
    return partes;
  }

  /* ---------- Figuras: cada sitio es { c: dónde cae para cortar, xyz } ---------- */
  // Un hemisferio: esfera deformada, con la cara interna más plana y pliegues en las tres coordenadas
  function hemisferio(lado, angulo, altura, fondo = 1) {
    const r = Math.sqrt(Math.max(0, 1 - altura * altura)), x = r * Math.cos(angulo), z = r * Math.sin(angulo);
    const surco = Math.sin(14 * z + 4 * Math.sin(6 * altura) + 3 * x) ** 8;
    const pliegue = (1 - 0.075 * surco * (0.6 + 0.4 * Math.cos(9 * x))) * fondo;
    return { surco, xyz: [
      lado * (0.017 + 0.76 * ((1 + x * pliegue) / 2) ** 1.55),
      altura * 0.65 * pliegue - 0.09 - 0.09 * z,
      z * 0.99 * pliegue,
    ] };
  }
  // n sitios repartidos por igual por toda la corteza. La figura aprieta la cara interna, así que se sacan candidatos de
  // más y se queda cada vez el más alejado de los ya puestos
  function sitiosHemisferio(lado, n) {
    if (!n) return [];
    const muchos = Math.max(160, Math.min(n * 7, 2600)) + (n > 1300 ? n : 0);
    const nube = Array.from({ length: muchos }, (_, i) => {
      const { xyz } = hemisferio(lado, i * tau * AUREO, 1 - 2 * (i + 0.5) / muchos, 0.97);
      return { c: xyz, xyz, d: Infinity };
    });
    const sitios = [];
    let ultimo = nube.reduce((a, b) => (Math.abs(b.xyz[0]) > Math.abs(a.xyz[0]) ? b : a));
    while (sitios.length < n) {
      sitios.push(ultimo); ultimo.d = -1;
      let mejor = null;
      for (const s of nube) {
        if (s.d < 0) continue;
        s.d = Math.min(s.d, (s.xyz[0] - ultimo.xyz[0]) ** 2 + (s.xyz[1] - ultimo.xyz[1]) ** 2 + (s.xyz[2] - ultimo.xyz[2]) ** 2);
        if (!mejor || s.d > mejor.d) mejor = s;
      }
      ultimo = mejor;
    }
    return sitios;
  }

  // Galaxia: brazos anchos y difusos que se abren con el radio, sobre un disco con estrellas por todas partes
  const BRAZOS = 3, GIRO = 1.75, R0 = 0.12;
  const campana = (azar) => (azar() + azar() + azar() + azar() - 2) * 0.87;  // −1,7…1,7, casi siempre cerca de 0
  const vuelta = (r) => GIRO * Math.log((r + 0.06) / R0);
  function estrella(azar, r, k, suelta) {
    const a = suelta ? azar() * tau : k * tau / BRAZOS + campana(azar) * (0.4 + 0.3 * (1 - r));
    const ang = a + vuelta(r), grosor = 0.05 + 0.2 * Math.exp(-r * r * 9);
    return [r * Math.cos(ang), campana(azar) * grosor, r * Math.sin(ang)];
  }
  function sitiosGalaxia(n) {
    const azar = secuencia(357), sitios = [];
    for (let i = 0; i < n; i++) sitios.push(estrella(azar, 0.1 + 0.9 * ((i + 0.5) / n) ** 0.6, i % BRAZOS, i % 7 < 3));
    // Las que caen encima de otra se apartan lo justo: siguen al azar, pero ninguna tapa a su vecina
    const minimo = 1.3 * Math.sqrt(1 / Math.max(6, n)), celda = minimo;
    for (let v = 0; v < 24; v++) {
      const rejilla = new Map();
      sitios.forEach((s, i) => { const k = Math.floor(s[0] / celda) + 4096 * Math.floor(s[2] / celda); if (!rejilla.has(k)) rejilla.set(k, []); rejilla.get(k).push(i); });
      sitios.forEach((s, i) => {
        const cx = Math.floor(s[0] / celda), cz = Math.floor(s[2] / celda);
        for (let a = cx - 1; a <= cx + 1; a++) for (let b = cz - 1; b <= cz + 1; b++) for (const j of rejilla.get(a + 4096 * b) || []) {
          if (j <= i) continue;
          const o = sitios[j], dx = o[0] - s[0] || 1e-4, dz = o[2] - s[2], d = Math.hypot(dx, dz);
          if (d >= minimo) continue;
          const f = (minimo - d) / d * 0.45;
          s[0] -= dx * f; s[2] -= dz * f; o[0] += dx * f; o[2] += dz * f;
        }
      });
    }
    // Para cortar se deshace el giro: así cada trozo se curva con la galaxia
    return sitios.map((xyz) => { const r = Math.hypot(xyz[0], xyz[2]), a = Math.atan2(xyz[2], xyz[0]) - vuelta(r); return { c: [r * Math.cos(a), 0, r * Math.sin(a)], xyz }; });
  }

  /* ---------- Cortar la figura en trozos seguidos ---------- */
  const partir = (sitios, eje, n) => {
    const fila = sitios.map((s, i) => [s.c[0] * eje[0] + s.c[1] * eje[1] + s.c[2] * eje[2], i, s]).sort((x, y) => x[0] - y[0] || x[1] - y[1]).map((x) => x[2]);
    return [fila.slice(0, n), fila.slice(n)];
  };
  // Hacia dónde es más largo un trozo (el eje principal, por iteración)
  function ejeLargo(sitios) {
    const m = [0, 1, 2].map((k) => sitios.reduce((s, x) => s + x.c[k], 0) / sitios.length), C = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
    for (const { c } of sitios) for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) C[i][j] += (c[i] - m[i]) * (c[j] - m[j]);
    let v = [0.31, 0.52, 0.79];
    for (let k = 0; k < 40; k++) {
      const w = C.map((f) => f[0] * v[0] + f[1] * v[1] + f[2] * v[2]), l = Math.hypot(...w);
      if (!l) break;
      v = w.map((x) => x / l);
    }
    return v;
  }
  function cortar(piezas, sitios, poner) {
    if (!piezas.length) return;
    if (piezas.length === 1) {
      const p = piezas[0];
      return p.partes ? cortar(p.partes, sitios, poner) : poner(p, sitios);
    }
    const a = { n: 0, piezas: [] }, b = { n: 0, piezas: [] };
    for (const p of piezas) { const m = a.n <= b.n ? a : b; m.piezas.push(p); m.n += p.n; }
    // El corte va de través al lado más largo del trozo: salen partes redondeadas y no tiras
    const [uno, otro] = partir(sitios, ejeLargo(sitios), a.n);
    cortar(a.piezas, uno, poner);
    cortar(b.piezas, otro, poner);
  }
  // Los lóbulos de un hemisferio, por sus surcos de verdad: el central separa el frontal; la cisura de Silvio, el temporal;
  // y el parietooccipital, el parietal del occipital. Cada uno mide lo que ocupen las categorías que le tocan
  const LOBULOS = [
    { parte: 0.38, eje: [0, 0.35, 1] },    // frontal: delante, con el corte inclinado hacia atrás por arriba
    { parte: 0.35, eje: [0, -1, 0.25] },   // temporal: lo de abajo
    { parte: 0.6, eje: [0, 0.2, 1] },      // parietal: lo de arriba, por delante del occipital
  ];
  function porLobulos(piezas, sitios, poner, k = 0) {
    const abiertas = [...piezas];
    while (abiertas.length < 4 - k && abiertas.some((p) => p.partes)) {  // una categoría enorme se reparte en varios
      const i = abiertas.reduce((m, p, j) => (p.partes && (m < 0 || p.n > abiertas[m].n) ? j : m), -1);
      abiertas.splice(i, 1, ...abiertas[i].partes);
    }
    if (k === LOBULOS.length || abiertas.length < 2) return cortar(abiertas, sitios, poner);
    abiertas.sort((a, b) => b.n - a.n);
    const quiere = LOBULOS[k].parte * sitios.length, aqui = [], resto = [];
    let n = 0;
    for (const p of abiertas) if (!n || n + p.n <= quiere * 1.15) { aqui.push(p); n += p.n; } else resto.push(p);
    if (!resto.length) { resto.push(aqui.pop()); n -= resto[0].n; }
    const [suyos, demas] = partir(sitios, LOBULOS[k].eje, n);
    cortar(aqui, suyos, poner);
    porLobulos(resto, demas, poner, k + 1);
  }

  let ultima = null;  // { clave, … }: filtrar o cambiar de tema no la vuelve a calcular
  function componer(modo, nodos, enlaces = []) {
    const clave = modo + JSON.stringify([nodos.map((n) => [n.id, n.group]).sort(), enlaces.map((e) => e.from + '\u0000' + e.to).sort()]);
    if (ultima?.clave === clave) return ultima;
    const piezas = piezasDe(nodos, enlaces), lobulos = lobulosDe(nodos, enlaces), posiciones = new Map(), sitios = [];
    const vecinos = new Map();
    for (const e of enlaces) if (e.type !== 'category') {
      for (const [a, b] of [[e.from, e.to], [e.to, e.from]]) { if (!vecinos.has(a)) vecinos.set(a, []); vecinos.get(a).push(b); }
    }
    const tipo = new Map(nodos.map((n) => [n.id, n.type])), racimos = [];
    const poner = (pieza, suyos) => {
      // La categoría, en medio de su trozo; las notas, alrededor
      const m = [0, 1, 2].map((k) => suyos.reduce((s, x) => s + x.c[k], 0) / suyos.length), lejos = ({ c }) => Math.hypot(c[0] - m[0], c[1] - m[1], c[2] - m[2]);
      const orden = [...suyos].sort((a, b) => lejos(a) - lejos(b));
      pieza.ids.forEach((id, i) => { posiciones.set(id, orden[i].xyz); orden[i].lobulo = lobulos.get(id); sitios.push(orden[i]); });
      racimos.push(pieza.ids.filter((id) => tipo.get(id) !== 'category'));
    };
    if (modo === 'cerebro') {
      equilibrar(piezas, 2).forEach((parte, k) => { if (parte.n) porLobulos(parte.piezas, sitiosHemisferio(k ? 1 : -1, parte.n), poner); });
    } else cortar(piezas, sitiosGalaxia(nodos.length), poner);
    // Dentro de cada racimo, las notas se cambian el sitio si así sus conexiones quedan más cortas
    const cuanto = (id, p, otro) => (vecinos.get(id) || []).reduce((s, v) => {
      const q = v === otro ? null : posiciones.get(v);
      return q ? s + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) : s;
    }, 0);
    for (let v = 0; v < 3; v++) for (const ids of racimos) {
      if (ids.length > 220 || !ids.some((id) => vecinos.has(id))) continue;
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        const a = ids[i], b = ids[j], pa = posiciones.get(a), pb = posiciones.get(b);
        if (cuanto(a, pb, b) + cuanto(b, pa, a) < cuanto(a, pa, b) + cuanto(b, pb, a) - 1e-6) { posiciones.set(a, pb); posiciones.set(b, pa); }
      }
    }
    ultima = { clave, posiciones, sitios, lobulos };
    return ultima;
  }
  const distribuir = (modo, nodos, enlaces) => new Map(componer(modo, nodos, enlaces).posiciones);

  /* ---------- Fondo: puntos del color de la categoría que tienen debajo ---------- */
  // → [{ xyz, lobulo (null = neutro), t: tamaño, a: cuánto se ve, fuera: no cuenta para encuadrar }]
  function fondoDe(modo, { sitios }) {
    const azar = secuencia(81), puntos = [];
    const cerca = ([x, y, z]) => {
      let lejos = Infinity, lobulo = null, otro = Infinity;
      for (const s of sitios) {
        const d = (s.xyz[0] - x) ** 2 + (s.xyz[2] - z) ** 2 + (modo === 'cerebro' ? 1 : 0.15) * (s.xyz[1] - y) ** 2;
        if (d < lejos) { if (s.lobulo !== lobulo) otro = lejos; lejos = d; lobulo = s.lobulo; } else if (d < otro && s.lobulo !== lobulo) otro = d;
      }
      return { lobulo, lejos: Math.sqrt(lejos) };
    };
    if (modo === 'cerebro') {
      for (let i = 0; i < 17000; i++) {
        const lado = i % 2 ? 1 : -1, { surco, xyz } = hemisferio(lado, azar() * tau, 2 * azar() - 1);
        if (i < 1000) { puntos.push({ xyz: [xyz[0] * 0.64, xyz[1] * 0.4 + 0.43, xyz[2] * 0.4 + 0.32], lobulo: null, t: 1.2, a: 0.45 }); continue; }  // el cerebelo
        const hondo = surco > 0.62;  // los surcos se dibujan a puntos; entre ellos, la corteza queda más limpia
        if (!hondo && i % 3) continue;
        puntos.push({ xyz, lobulo: cerca(xyz).lobulo, t: hondo ? 1.7 : 1.3, a: hondo ? 0.8 : 0.4 });
      }
      return puntos;
    }
    for (let i = 0; i < 6500; i++) {
      const xyz = estrella(azar, 0.04 + 1.12 * azar() ** 0.72, i % BRAZOS, i % 13 < 4), c = cerca(xyz);
      puntos.push({ xyz, lobulo: c.lejos < 0.12 ? c.lobulo : null, t: i % 11 ? 1.4 : 2.3, a: 0.72, fuera: Math.hypot(xyz[0], xyz[2]) > 1 });
    }
    for (let i = 0; i < 900; i++) {  // el núcleo
      const r = 0.26 * azar() ** 0.8, a = azar() * tau;
      puntos.push({ xyz: [r * Math.cos(a), campana(azar) * 0.13 * Math.exp(-r * 4), r * Math.sin(a)], lobulo: null, t: 1.4, a: 0.7 });
    }
    for (let i = 0; i < 900; i++) {  // estrellas lejanas, más allá del disco
      const r = 1 + 1.9 * azar(), a = azar() * tau;
      puntos.push({ xyz: [r * Math.cos(a), campana(azar) * 0.5, r * Math.sin(a)], lobulo: null, t: i % 13 ? 1 : 1.8, a: 0.3, fuera: true });
    }
    return puntos;
  }

  /* ---------- La escena ---------- */
  const movidos = { galaxia: new Map(), cerebro: new Map() };  // lo arrastrado a mano en esta visita
  const CAMARA = { galaxia: { giro: 0.5, inclinacion: 0.66 }, cerebro: { giro: -0.22, inclinacion: -0.84 } };
  const VERSION = 3;  // las cámaras guardadas de la figura anterior no valen para esta
  const LEJOS = 3.8;

  function montar(contenedor, { modo, clave, paleta, todos, nodos, enlaces, enlacesTodos = enlaces, colorGrupo, pulsar, borrar, sobre }) {
    const galaxia = modo === 'galaxia';
    const canvas = document.createElement('canvas');
    canvas.className = 'graph-3d';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', (galaxia ? 'Galaxia' : 'Cerebro') +
      '. Arrastra o usa las flechas para desplazarte y Mayús para girar. Pellizca o usa + y − para acercar o alejar. ' +
      'Inicio para encuadrar. Usa Lista para recorrer los nodos.');
    contenedor.replaceChildren(canvas);
    const ctx = canvas.getContext('2d');
    const fuente = getComputedStyle(contenedor).fontFamily;
    const inicial = { ...CAMARA[modo], zoom: 1, x: 0, y: 0 };
    if (galaxia && contenedor.clientHeight > contenedor.clientWidth) inicial.inclinacion = 1.2;  // en vertical, vista más de frente
    const camara = { ...inicial }, guardada = Prefs.get(clave);
    if (guardada?.v === VERSION && Object.keys(camara).every((k) => Number.isFinite(guardada[k]))) {
      for (const k of Object.keys(camara)) camara[k] = guardada[k];
      camara.zoom = limitar(camara.zoom, 0.35, 10);
    }
    const figura = componer(modo, todos, enlacesTodos);
    const separacion = Math.sqrt((galaxia ? 3.2 : 3.4) / Math.max(12, todos.length));  // entre notas, en la escena
    const tinte = (l) => (l ? matizar(colorGrupo(l.grupo), l.tono) : paleta.text);
    const porColor = (a, b) => (a.color < b.color ? -1 : a.color > b.color ? 1 : 0);
    const fondo = fondoDe(modo, figura).map((p) => ({ ...p, color: tinte(p.lobulo) })).sort(porColor);
    const puntos = nodos.map((n) => ({ ...n, xyz: movidos[modo].get(n.id) || figura.posiciones.get(n.id), radio: n.type === 'category' ? (n.depth ? 6 : 8.5) : 4.6, tinte: tinte(figura.lobulos.get(n.id)) }));
    const porId = new Map(puntos.map((p) => [p.id, p]));
    const lineas = enlaces.map((e) => ({ ...e, a: porId.get(e.from), b: porId.get(e.to) })).filter((e) => e.a && e.b);
    const deNodo = new Map(puntos.map((p) => [p.id, []]));
    for (const e of lineas) { deNodo.get(e.a.id).push(e); deNodo.get(e.b.id).push(e); }

    let ancho = 1, alto = 1, unidad = 1, cx = 0, cy = 0, densidad = 1;
    let elegido, cursor, pendiente = null, animacion, girarAlArrastrar = false;
    let ocultas = [], pareja = null;  // conexiones propuestas (grafo-descubrir.js) y la que se está mirando
    let foco = null;  // lo que destaca «Explorar» (graph.js:enfocar)
    const cajas = [];

    /* Proyección: `base` no depende del desplazamiento ni del zoom, así que solo se recalcula al girar */
    let cg = 1, sg = 0, ci = 1, si = 0, girado = null;
    function base(p, xyz = p.xyz) {
      const x = xyz[0] * cg + xyz[2] * sg, z1 = xyz[2] * cg - xyz[0] * sg;
      const z = xyz[1] * si + z1 * ci, e = LEJOS / (LEJOS - z);
      p.bx = x * e; p.by = (xyz[1] * ci - z1 * si) * e; p.z = z; p.e = e;
    }
    function orientar(c = camara) { cg = Math.cos(c.giro); sg = Math.sin(c.giro); ci = Math.cos(c.inclinacion); si = Math.sin(c.inclinacion); }
    function proyectarTodo() {
      const k = camara.giro + '/' + camara.inclinacion;
      if (k === girado) return;
      girado = k;
      orientar();
      for (const p of fondo) base(p);
      for (const p of puntos) base(p);
      puntos.sort((a, b) => a.z - b.z);
      capa.sucia = capa.justa = true;
    }
    const enX = (b) => cx + unidad * (camara.x + b * camara.zoom);
    const enY = (b) => cy + unidad * (camara.y + b * camara.zoom);

    // El cerebro no es de cristal: lo del lado de atrás se ve, pero apagado. En la galaxia, plana, todo está a la vista
    const delante = (p) => (galaxia ? 1 : limitar(0.62 + p.z * 1.5, 0.24, 1));

    /* Imágenes ya pintadas: una luz por color y un rótulo por texto */
    const luces = new Map(), rotulos = new Map();
    function luz(color) {
      if (!luces.has(color)) {
        const c = document.createElement('canvas');
        c.width = c.height = 96;
        const g = c.getContext('2d'), halo = g.createRadialGradient(48, 48, 0, 48, 48, 48);
        const sinColor = /^#[0-9a-f]{6}$/i.test(color) ? color + '00' : 'transparent';
        halo.addColorStop(0, color); halo.addColorStop(1, sinColor);
        g.fillStyle = halo; g.fillRect(0, 0, 96, 96);
        luces.set(color, c);
      }
      return luces.get(color);
    }
    function brillo(g, color, x, y, r, alfa) { g.globalAlpha = alfa; g.drawImage(luz(color), x - r, y - r, 2 * r, 2 * r); }
    function rotulo(texto, grande) {
      const k = (grande ? 'G' : 'n') + texto;
      if (!rotulos.has(k)) {
        const letra = `${grande ? '700 14px' : '600 12px'} ${fuente}`;
        ctx.font = letra;
        const w = Math.ceil(ctx.measureText(texto).width) + 10, h = grande ? 24 : 21;
        const c = document.createElement('canvas');
        c.width = Math.ceil(w * densidad); c.height = Math.ceil(h * densidad);
        const g = c.getContext('2d');
        g.scale(densidad, densidad);
        g.font = letra; g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.lineWidth = 4;
        g.strokeStyle = paleta.bg; g.fillStyle = paleta.text;
        g.strokeText(texto, w / 2, h / 2); g.fillText(texto, w / 2, h / 2);
        rotulos.set(k, { c, w, h });
      }
      return rotulos.get(k);
    }

    /* Líneas: arcos que se recogen hacia el centro de la figura, como los haces de un cerebro */
    const recoger = galaxia ? 0.1 : 0.2;
    const control = (a, b) => [(a.bx + b.bx) / 2 * (1 - recoger), (a.by + b.by) / 2 * (1 - recoger)];
    function trazar(g, a, b, X = enX, Y = enY) {
      const [mx, my] = control(a, b);
      g.moveTo(X(a.bx), Y(a.by));
      g.quadraticCurveTo(X(mx), Y(my), X(b.bx), Y(b.by));
    }

    /* ---------- La capa de detrás (fondo, luces y líneas en reposo) ---------- */
    const capa = { canvas: document.createElement('canvas'), sucia: true, giro: 0, zoom: 1, x: 0, y: 0, mx: 0, my: 0, justa: false, sinMargen: false }, margen = { x: 0, y: 0 };
    const cap = capa.canvas.getContext('2d'), tenue = document.createElement('canvas'), ten = tenue.getContext('2d');
    let reposo = null;
    function pintarCapa() {
      // Al girar se rehace en cada fotograma: solo lo que se ve. Parada, con margen para desplazarse sin rehacerla
      Object.assign(capa, { sucia: false, zoom: camara.zoom, x: camara.x, y: camara.y, mx: capa.justa ? 0 : margen.x, my: capa.justa ? 0 : margen.y });
      capa.sinMargen = capa.justa; capa.justa = false;
      const { mx, my } = capa, w = ancho + 2 * mx, h = alto + 2 * my, z = camara.zoom;
      const X = (b) => mx + enX(b), Y = (b) => my + enY(b);
      cap.setTransform(densidad, 0, 0, densidad, 0, 0);
      cap.clearRect(0, 0, w, h);
      // Los lóbulos: la luz de cada nota se funde con las de su categoría. Son manchas suaves, así que se pintan a un
      // sexto del tamaño y se amplían de una vez (36 veces menos puntos que mezclar)
      const q = 1 / 6;
      tenue.width = Math.ceil(w * q); tenue.height = Math.ceil(h * q);
      ten.setTransform(q, 0, 0, q, 0, 0);
      const r = separacion * unidad * z * (galaxia ? 1.35 : 1.6);
      for (const p of puntos) {
        const x = X(p.bx), y = Y(p.by), s = r * p.e;
        if (x < -s || y < -s || x > w + s || y > h + s) continue;
        brillo(ten, p.tinte, x, y, s, galaxia ? 0.13 : 0.12 * delante(p));
      }
      if (galaxia) {
        const nucleo = { bx: 0, by: 0 };
        brillo(ten, paleta.text, X(nucleo.bx), Y(nucleo.by), unidad * z * 0.34, 0.3);
        brillo(ten, paleta.accent, X(nucleo.bx), Y(nucleo.by), unidad * z * 0.75, 0.16);
      }
      cap.globalAlpha = 1;
      cap.drawImage(tenue, 0, 0, tenue.width / q, tenue.height / q);
      const grano = limitar(Math.sqrt(z) * limitar(unidad / 330, 0.7, 1.25), 0.6, 2.2);
      let color = null;
      for (const p of fondo) {
        const x = X(p.bx), y = Y(p.by);
        if (x < 0 || y < 0 || x > w || y > h) continue;
        if (p.color !== color) cap.fillStyle = color = p.color;
        cap.globalAlpha = limitar(p.a + p.z * (galaxia ? 0.2 : 0.55), 0.06, 0.95);
        const t = p.t * p.e * grano;
        cap.fillRect(x, y, t, t);
      }
      // Un solo trazo por estilo: cientos de líneas cuestan lo que unas pocas
      const estilos = new Map();
      for (const e of lineas) {
        const k = e.type === 'manual' ? paleta.warning : e.type === 'category' ? e.a.grupoColor : paleta.accent;
        const id = e.type + k;
        if (!estilos.has(id)) estilos.set(id, { color: k, alfa: e.type === 'manual' ? 0.8 : e.type === 'category' ? 0.3 : 0.2, ancho: e.type === 'manual' ? 1.8 : 1, lineas: [] });
        estilos.get(id).lineas.push(e);
      }
      for (const s of estilos.values()) {
        cap.strokeStyle = s.color; cap.globalAlpha = s.alfa; cap.lineWidth = s.ancho;
        for (let i = 0; i < s.lineas.length; i += 60) {  // por tandas: un trazo enorme es más lento que varios medianos
          cap.beginPath();
          for (const e of s.lineas.slice(i, i + 60)) trazar(cap, e.a, e.b, X, Y);
          cap.stroke();
        }
      }
    }
    // ¿Sirve la capa que hay, movida o escalada? Si al moverla deja al aire algo de la figura, se rehace
    function sitioCapa() {
      const t = camara.zoom / capa.zoom;
      const x = cx + unidad * camara.x - (capa.mx + cx + unidad * capa.x) * t, y = cy + unidad * camara.y - (capa.my + cy + unidad * capa.y) * t;
      const w = (ancho + 2 * capa.mx) * t, h = (alto + 2 * capa.my) * t;
      return { t, x, y, w, h, vale: !capa.sucia && t > 0.6 && t < 1.7 && x <= 0 && y <= 0 && x + w >= ancho && y + h >= alto };
    }

    function pintar() {
      pendiente = null;
      proyectarTodo();
      let s = sitioCapa();
      if (!s.vale) { pintarCapa(); s = sitioCapa(); }
      clearTimeout(reposo);
      if (s.t !== 1 || capa.sinMargen) reposo = setTimeout(() => { capa.sucia = true; redibujar(); }, 140);  // nítida al parar

      const activo = cursor || elegido, vecinos = new Set(pareja ? [pareja.a, pareja.b] : []);
      const atenuar = activo || pareja;
      if (foco?.tramos.length) for (const id of foco.colores.keys()) vecinos.add(id);
      const suyas = activo ? deNodo.get(activo) || [] : [];
      for (const e of suyas) vecinos.add(e.a.id === activo ? e.b.id : e.a.id);

      ctx.setTransform(densidad, 0, 0, densidad, 0, 0);
      ctx.clearRect(0, 0, ancho, alto);
      ctx.globalAlpha = foco ? 0.3 : atenuar ? 0.5 : 1;
      ctx.drawImage(capa.canvas, 0, 0, (ancho + 2 * capa.mx) * densidad, (alto + 2 * capa.my) * densidad, s.x, s.y, s.w, s.h);

      const tam = limitar(unidad / 300, 0.72, 1.15) * Math.sqrt(camara.zoom);
      for (const p of puntos) {
        p.x = enX(p.bx); p.y = enY(p.by);
        p.r = limitar(p.e * tam * p.radio * (0.6 + 0.4 * delante(p)), 2.4, 17) * (p.id === foco?.actual ? 1.7 : 1);
      }
      if (foco && !foco.tramos.length) {
        ctx.globalAlpha = 0.5; ctx.lineWidth = 1;
        for (const e of lineas) {
          const tema = foco.colores.get(e.a.id);
          if (!tema || tema !== foco.colores.get(e.b.id)) continue;
          ctx.strokeStyle = tema;
          ctx.beginPath(); trazar(ctx, e.a, e.b); ctx.stroke();
        }
      }
      ctx.lineWidth = 2; ctx.globalAlpha = foco ? 0.4 : 0.95;
      for (const e of suyas) {
        ctx.strokeStyle = e.type === 'manual' ? paleta.warning : e.type === 'category' ? e.a.grupoColor : paleta.accent;
        ctx.setLineDash(e.type === 'auto' || e.type === 'folded' ? [5, 4] : []);
        ctx.beginPath(); trazar(ctx, e.a, e.b); ctx.stroke();
      }
      ctx.setLineDash([]);
      if (foco) {
        ctx.strokeStyle = paleta.accent; ctx.globalAlpha = 1; ctx.lineWidth = 4;
        for (const t of foco.tramos) {
          const a = porId.get(t.a), b = porId.get(t.b);
          if (a && b) { ctx.beginPath(); trazar(ctx, a, b); ctx.stroke(); }
        }
      }
      ctx.strokeStyle = paleta.oculta;
      ctx.setLineDash([2, 5]);
      for (const o of ocultas) {
        const a = porId.get(o.a), b = porId.get(o.b);
        if (!a || !b) continue;
        const suya = o === pareja, cerca = suya || a.id === activo || b.id === activo;
        ctx.globalAlpha = cerca ? 1 : atenuar ? 0.12 : 0.55;
        ctx.lineWidth = suya ? 3 : 1.5;
        ctx.beginPath(); trazar(ctx, a, b); ctx.stroke();
      }
      ctx.setLineDash([]);

      const etiquetas = [];
      for (const p of puntos) {
        const { x, y, r } = p;
        if (x < -r || x > ancho + r || y < -r || y > alto + r) continue;
        const suyo = foco?.colores.get(p.id);
        if (foco && !suyo) {
          ctx.globalAlpha = 0.12; ctx.fillStyle = p.color;
          ctx.beginPath(); ctx.arc(x, y, r, 0, tau); ctx.fill();
          continue;
        }
        const destacado = p.id === activo || p.id === elegido || p.id === foco?.actual;
        const cerca = destacado || vecinos.has(p.id), categoria = p.type === 'category';
        if (cerca || categoria) brillo(ctx, suyo || p.grupoColor, x, y, r * (cerca ? 5 : 3.2), cerca ? 0.7 : (atenuar ? 0.2 : 0.42) * delante(p));
        ctx.globalAlpha = cerca ? 1 : (galaxia ? limitar(0.88 + p.z * 0.2, 0.6, 1) : delante(p)) * (atenuar ? 0.45 : 1);
        ctx.fillStyle = p.id === foco?.actual ? paleta.accent : suyo || p.color;
        ctx.strokeStyle = paleta.bg; ctx.lineWidth = 1.5;
        ctx.beginPath();
        if (p.status === 'indice') {
          ctx.moveTo(x, y - r * 1.3); ctx.lineTo(x + r * 1.3, y); ctx.lineTo(x, y + r * 1.3); ctx.lineTo(x - r * 1.3, y);
          ctx.closePath();
        } else ctx.arc(x, y, r, 0, tau);
        ctx.fill(); ctx.stroke();
        if (cerca) {
          ctx.lineWidth = 1.5; ctx.strokeStyle = destacado ? paleta.text : paleta.accent;
          ctx.beginPath(); ctx.arc(x, y, r + 3, 0, tau); ctx.stroke();
        }
        if (cerca || (categoria && delante(p) > 0.5) || (camara.zoom > 2 && delante(p) > 0.5) || puntos.length <= 14) {
          etiquetas.push({ p, prioridad: destacado ? 4 : cerca ? 3 : categoria ? (p.depth ? 1 : 2) : 0 });
        }
      }
      cajas.length = 0;
      for (const { p, prioridad } of etiquetas.sort((a, b) => b.prioridad - a.prioridad || b.p.z - a.p.z)) {
        const texto = p.label.length > 32 ? p.label.slice(0, 30) + '…' : p.label;
        const { c, w: anchoTexto, h } = rotulo(texto, p.type === 'category' && !p.depth);
        const w = anchoTexto / 2, x = limitar(p.x, w, Math.max(w, ancho - w)), y = p.y < 32 ? p.y + p.r + 14 : p.y - p.r - 11;
        if (prioridad < 4 && cajas.some((o) => Math.abs(o.x - x) < o.w + w && Math.abs(o.y - y) < 18)) continue;
        cajas.push({ x, y, w, id: p.id });
        ctx.globalAlpha = atenuar && prioridad < 3 ? 0.55 : 1;
        ctx.drawImage(c, x - w, y - h / 2, anchoTexto, h);
        if (cajas.length >= 40) break;
      }
      ctx.globalAlpha = 1;
    }
    function redibujar() { pendiente ??= requestAnimationFrame(pintar); }
    function ajustar() {
      ancho = Math.max(1, canvas.clientWidth); alto = Math.max(1, canvas.clientHeight);
      // Con zoom 1 y sin girar, la figura entera llena el hueco
      orientar(inicial);
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      const p = {};
      for (const f of fondo) {
        if (f.fuera) continue;
        base(p, f.xyz);
        x0 = Math.min(x0, p.bx); x1 = Math.max(x1, p.bx); y0 = Math.min(y0, p.by); y1 = Math.max(y1, p.by);
      }
      unidad = Math.max(1, Math.min((ancho - 32) / (x1 - x0), (alto - 48) / (y1 - y0)));
      cx = ancho / 2 - unidad * (x0 + x1) / 2; cy = alto / 2 - unidad * (y0 + y1) / 2;
      const antes = densidad;
      densidad = Math.min(2, devicePixelRatio || 1);
      if (antes !== densidad) rotulos.clear();
      canvas.width = Math.round(ancho * densidad); canvas.height = Math.round(alto * densidad);
      margen.x = Math.round(ancho * 0.18); margen.y = Math.round(alto * 0.18);
      capa.canvas.width = Math.round((ancho + 2 * margen.x) * densidad); capa.canvas.height = Math.round((alto + 2 * margen.y) * densidad);
      girado = null;
      redibujar();
    }
    const observador = new ResizeObserver(ajustar);
    observador.observe(canvas);
    ajustar();

    /* ---------- Cámara ---------- */
    let guardando = null;
    function guardar() { clearTimeout(guardando); guardando = null; Prefs.set(clave, { ...camara, v: VERSION }); }
    function guardarLuego() { clearTimeout(guardando); guardando = setTimeout(guardar, 250); }
    function viajar(destino) {
      animacion?.(); resaltar(null);
      const origen = { ...camara };
      let t = 0;
      const paso = (dt) => {
        t = Mov.reduce() ? 1 : Math.min(1, t + dt / 0.42);
        for (const k of Object.keys(destino)) camara[k] = destino[k] + (origen[k] - destino[k]) * (1 - t) ** 3;
        redibujar();
        if (t === 1) guardar();
        return t < 1;
      };
      if (Mov.reduce()) paso(0); else animacion = Mov.loop(paso);
    }
    function alDia() { if (girado === null || pendiente !== null) { cancelAnimationFrame(pendiente); pintar(); } }
    function centrar(id) {
      const p = porId.get(id);
      if (!p) return;
      alDia();
      const zoom = Math.max(1.7, camara.zoom);
      viajar({ zoom, x: (ancho / 2 - cx) / unidad - p.bx * zoom, y: (alto / 2 - cy) / unidad - p.by * zoom });
    }
    function encuadrarNodos(ids, hueco) {
      alDia();
      const suyos = ids.map((id) => porId.get(id)).filter(Boolean);
      if (!suyos.length) return;
      const xs = suyos.map((p) => p.bx), ys = suyos.map((p) => p.by);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      const zoom = limitar(Math.min((hueco.w - 120) / (unidad * (x1 - x0) + 1), (hueco.h - 100) / (unidad * (y1 - y0) + 1)), 0.6, 3);
      viajar({ zoom, x: (hueco.x + hueco.w / 2 - cx) / unidad - (x0 + x1) / 2 * zoom, y: (hueco.y + hueco.h / 2 - cy) / unidad - (y0 + y1) / 2 * zoom });
    }
    function girar(dx, dy) {
      camara.giro += dx;
      camara.inclinacion = limitar(camara.inclinacion + dy, -1.55, 1.55);
    }
    function desplazar(dx, dy) { camara.x += dx / unidad; camara.y += dy / unidad; }
    function acercar(factor, x = ancho / 2, y = alto / 2) {
      const zoom = limitar(camara.zoom * factor, 0.35, 10);
      camara.x += ((x - cx) / unidad - camara.x) * (1 - zoom / camara.zoom);
      camara.y += ((y - cy) / unidad - camara.y) * (1 - zoom / camara.zoom);
      camara.zoom = zoom;
    }

    /* ---------- Qué hay debajo ---------- */
    function localizar({ x, y }, tactil = false) {
      const etiqueta = cajas.find((c) => Math.abs(x - c.x) < c.w && Math.abs(y - c.y) < 9);
      if (etiqueta) return etiqueta.id;
      let distancia = tactil ? 22 : 10, id = null;
      for (const p of puntos) {
        const d = Math.hypot(p.x - x, p.y - y);
        if (d <= Math.max(distancia, p.r) && (!id || d <= distancia)) { distancia = d; id = p.id; }
      }
      return id;
    }
    function enlaceEn({ x, y }) {
      let distancia = 7, id;
      for (const { a, b, type, id: suyo } of lineas) {
        if (type !== 'auto' && type !== 'manual') continue;
        const [mx, my] = control(a, b), X = enX(mx), Y = enY(my);
        let px = a.x, py = a.y;
        for (let i = 1; i <= 12; i++) {  // el arco, a tramos rectos
          const t = i / 12, u = 1 - t, qx = u * u * a.x + 2 * u * t * X + t * t * b.x, qy = u * u * a.y + 2 * u * t * Y + t * t * b.y;
          const dx = qx - px, dy = qy - py, k = limitar(((x - px) * dx + (y - py) * dy) / (dx * dx + dy * dy || 1), 0, 1);
          const d = Math.hypot(x - px - k * dx, y - py - k * dy);
          if (d < distancia) { id = suyo; distancia = d; }
          px = qx; py = qy;
        }
      }
      return id;
    }
    function resaltar(id) {
      if (cursor === id) return;
      cursor = id;
      canvas.style.cursor = id ? 'pointer' : '';
      sobre(id, porId.get(id));
      redibujar();
    }

    /* ---------- Arrastrar una nota (y lo que cuelga de ella) ---------- */
    const cuelgan = new Map();
    for (const e of enlacesTodos) if (e.type === 'category') { if (!cuelgan.has(e.from)) cuelgan.set(e.from, []); cuelgan.get(e.from).push(e.to); }
    function conLoSuyo(id, vistos = new Set()) {
      if (!vistos.has(id)) { vistos.add(id); for (const h of cuelgan.get(id) || []) conLoSuyo(h, vistos); }
      return vistos;
    }
    function mover(ids, dx, dy) {
      const k = 1 / (unidad * camara.zoom), x1 = dx * k, y2 = dy * k;
      const y = y2 * ci, z1 = -y2 * si;  // la vuelta de `base`: el desplazamiento va en el plano de la pantalla
      const d = [x1 * cg - z1 * sg, y, x1 * sg + z1 * cg];
      for (const id of ids) {
        const p = porId.get(id), de = p?.xyz || movidos[modo].get(id) || figura.posiciones.get(id);
        if (!de) continue;
        const a = [de[0] + d[0] / (p?.e || 1), de[1] + d[1] / (p?.e || 1), de[2] + d[2] / (p?.e || 1)];
        movidos[modo].set(id, a);
        if (p) { p.xyz = a; base(p); }
      }
      capa.sucia = capa.justa = true;
    }

    /* ---------- Ratón, dedos y teclado ---------- */
    const dedos = new Map();
    let inicio, arrastre, gesto = null, boton = 0;
    const posicion = (e) => ({ x: e.offsetX, y: e.offsetY });
    function pinza() {
      const [a, b] = dedos.values();
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y), ang: Math.atan2(b.y - a.y, b.x - a.x) };
    }
    canvas.onpointerdown = (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      animacion?.();
      alDia();
      canvas.setPointerCapture(e.pointerId);
      const p = posicion(e);
      dedos.set(e.pointerId, p);
      inicio = p; boton = e.button;
      arrastre = dedos.size > 1;
      const id = boton === 0 && dedos.size === 1 && !e.shiftKey && !girarAlArrastrar && localizar(p, e.pointerType !== 'mouse');
      gesto = id ? { mover: [...conLoSuyo(id)] } : { girar: boton === 2 || e.shiftKey || girarAlArrastrar };
    };
    canvas.onpointermove = (e) => {
      const p = posicion(e), previo = dedos.get(e.pointerId);
      if (!previo) {
        if (!dedos.size && e.pointerType === 'mouse') resaltar(localizar(p));
        return;
      }
      if (!arrastre && Math.hypot(inicio.x - p.x, inicio.y - p.y) < 5) return;
      arrastre = true;
      if (!gesto.mover) resaltar(null);
      const antes = dedos.size >= 2 ? pinza() : null;
      dedos.set(e.pointerId, p);
      const dx = p.x - previo.x, dy = p.y - previo.y;
      if (antes) {
        const ahora = pinza();
        acercar(ahora.d / (antes.d || 1), antes.x, antes.y);
        desplazar(ahora.x - antes.x, ahora.y - antes.y);
        const giro = Math.atan2(Math.sin(ahora.ang - antes.ang), Math.cos(ahora.ang - antes.ang));
        gesto.torcido = (gesto.torcido || 0) + giro;
        if (Math.abs(gesto.torcido) > 0.2) girar(-giro, 0);  // torcer los dedos gira; al pellizcar sin querer, no
      } else if (gesto.mover) { mover(gesto.mover, dx, dy); canvas.style.cursor = 'grabbing'; } else if (gesto.girar) girar(dx * 0.008, -dy * 0.008);
      else { desplazar(dx, dy); canvas.style.cursor = 'grabbing'; }
      redibujar();
    };
    canvas.onpointerup = (e) => {
      if (!dedos.delete(e.pointerId)) return;
      canvas.style.cursor = cursor ? 'pointer' : '';
      if (arrastre) guardar();
      else if (boton === 2) borrar(enlaceEn(posicion(e)));
      else pulsar(localizar(posicion(e), e.pointerType !== 'mouse'));
    };
    canvas.onpointercancel = canvas.onlostpointercapture = (e) => { if (dedos.delete(e.pointerId)) canvas.style.cursor = ''; };
    canvas.onpointerleave = () => { if (!dedos.size) resaltar(null); };
    canvas.oncontextmenu = (e) => e.preventDefault();  // el botón derecho gira; sin arrastrar, borra una conexión
    canvas.onwheel = (e) => {
      e.preventDefault();
      animacion?.(); resaltar(null);
      acercar(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), e.offsetX, e.offsetY);
      redibujar(); guardarLuego();
    };
    canvas.onkeydown = (e) => {
      const g = e.shiftKey, teclas = {
        ArrowRight: () => (g ? girar(0.15, 0) : desplazar(-48, 0)), ArrowLeft: () => (g ? girar(-0.15, 0) : desplazar(48, 0)),
        ArrowUp: () => (g ? girar(0, 0.12) : desplazar(0, 48)), ArrowDown: () => (g ? girar(0, -0.12) : desplazar(0, -48)),
        '+': () => acercar(1.2), '=': () => acercar(1.2), '-': () => acercar(1 / 1.2) };
      if (e.ctrlKey || e.metaKey || e.altKey || !(Object.hasOwn(teclas, e.key) || e.key === 'Home')) return;
      e.preventDefault(); resaltar(null);
      if (e.key === 'Home') return viajar(inicial);
      animacion?.(); teclas[e.key](); redibujar(); guardar();
    };
    return {
      centrar, encuadrarNodos, encuadrar: () => viajar(inicial),
      proponer(lista, activa) { ocultas = lista; pareja = activa; redibujar(); },
      enfocar(f) { foco = f; redibujar(); },
      seleccionar(id) { elegido = id; redibujar(); },
      girarAlArrastrar(si) { girarAlArrastrar = si; },
      destruir() { if (guardando) guardar(); clearTimeout(reposo); observador.disconnect(); animacion?.(); cancelAnimationFrame(pendiente); canvas.remove(); },
    };
  }
  return { montar, distribuir };
})();
