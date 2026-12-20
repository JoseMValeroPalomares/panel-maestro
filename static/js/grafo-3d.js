/* Cámara orbital y dibujo en perspectiva. Las coordenadas de la escena no dependen
   de las del plano. El lienzo solo se repinta cuando cambia la escena o la cámara. */
window.Grafo3D = (() => {
  const tau = Math.PI * 2;
  const limitar = (x, min, max) => Math.max(min, Math.min(max, x));

  // Secuencia reproducible para que la nube no salte al filtrar o cambiar de tema.
  function secuencia(semilla) {
    return () => {
      semilla = (Math.imul(1664525, semilla) + 1013904223) >>> 0;
      return semilla / 4294967296;
    };
  }

  function espiral(brazo, radio, azar, dispersion) {
    const angulo = brazo * tau / 4 + radio * 4.7 + (azar() - 0.5) * dispersion;
    const r = radio * (1 + (azar() - 0.5) * 0.1);
    return [r * Math.cos(angulo), (azar() - 0.5) * (0.18 - r * 0.12), r * Math.sin(angulo)];
  }

  // Dos hemisferios separados por la cisura longitudinal. La cara interna es más
  // plana y el relieve varía en las tres coordenadas para seguir visible al girar.
  function hemisferio(lado, angulo, altura, fondo = 1) {
    const r = Math.sqrt(1 - altura * altura);
    const x = r * Math.cos(angulo), z = r * Math.sin(angulo);
    const surco = Math.sin(14 * z + 4 * Math.sin(6 * altura) + 3 * x);
    const pliegue = (1 - 0.075 * Math.pow(surco, 8) * (0.6 + 0.4 * Math.cos(9 * x))) * fondo;
    return [
      lado * (0.017 + 0.76 * Math.pow((1 + x * pliegue) / 2, 1.55)),
      altura * 0.65 * pliegue - 0.09 - 0.09 * z,
      z * 0.99 * pliegue,
    ];
  }

  function distribuir(modo, nodos) {
    const grupos = new Map(), posiciones = new Map(), azar = secuencia(357);
    for (const n of nodos) {
      if (!grupos.has(n.group)) grupos.set(n.group, []);
      grupos.get(n.group).push(n);
    }
    const orden = [...grupos.keys()].sort();
    orden.forEach((grupo, i) => {
      const miembros = grupos.get(grupo).sort((a, b) => a.id.localeCompare(b.id));
      if (modo === 'tareas') {
        // Un centro por grupo. Sus tareas quedan en órbitas sucesivas a distintas profundidades.
        const a = i * tau / orden.length - Math.PI / 2;
        const radio = orden.length === 1 ? 0 : 0.53;
        const centro = [radio * Math.cos(a), radio * Math.sin(a), 0.18 * Math.sin(2 * a)];
        const tareas = miembros.filter(n => n.type !== 'category');
        const distancia = orden.length === 1 ? 0.85 : 0.39;
        let j = 0;
        for (const n of miembros) {
          if (n.type === 'category') { posiciones.set(n.id, centro); continue; }
          const angulo = a + j * tau / Math.min(9, tareas.length) + Math.floor(j / 9) * 2.4;
          const r = distancia * (1 - 0.7 * Math.floor(j / 9) / Math.ceil(tareas.length / 9));
          posiciones.set(n.id, [centro[0] + r * Math.cos(angulo), centro[1] + r * Math.sin(angulo),
            centro[2] + 0.5 * Math.sin(j * 2.4 + a)]);
          j++;
        }
        return;
      }
      const sector = Math.floor(i / 2), sectores = Math.ceil(orden.length / 2);
      miembros.forEach((n, j) => {
        // Colocar la etiqueta principal cerca del centro de su región, sin acumularlas en los polos.
        const mitad = Math.floor(miembros.length / 2);
        const ordenLocal = j === 0 ? mitad : j <= mitad ? j - 1 : j;
        const u = (ordenLocal + 0.5) / miembros.length;
        let punto;
        if (modo === 'galaxia') {
          const tramo = Math.floor(i / 4), tramos = Math.ceil((orden.length - i % 4) / 4);
          punto = espiral((i + (orden.length === 1 ? j : 0)) % 4,
            0.09 + 0.88 * Math.sqrt((tramo + u) / tramos), azar, 0.62);
        } else {
          const lado = (orden.length === 1 ? j : i) % 2 ? 1 : -1;
          punto = hemisferio(lado, tau * (sector + (j * 0.618034 + 0.25) % 1) / sectores,
            1.94 * (u - 0.5), 0.79 + azar() * 0.21);
        }
        posiciones.set(n.id, punto);
      });
    });
    return posiciones;
  }

  function fondoEscena(modo) {
    if (modo === 'tareas') return [];
    const azar = secuencia(81), puntos = [];
    for (let i = 0; i < 4200; i++) {
      if (modo === 'galaxia') {
        puntos.push(espiral(i % 4, azar(), azar, i % 3 ? 0.5 : 2.8));
      } else {
        const a = azar() * tau, h = 2 * azar() - 1;
        const p = hemisferio(i % 2 ? 1 : -1, a, h);
        if (i < 500) puntos.push([p[0] * 0.64, p[1] * 0.4 + 0.43, p[2] * 0.4 + 0.32]);
        else puntos.push(p);
      }
    }
    return puntos;
  }

  function montar(contenedor, { modo, clave, paleta, todos, nodos, enlaces, pulsar, borrar, sobre, marcar }) {
    const tareas = modo === 'tareas';
    const { mat4, vec3 } = window.glMatrix;
    const canvas = document.createElement('canvas');
    canvas.className = 'graph-3d';
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'application');
    canvas.setAttribute('aria-label', (tareas ? 'Tareas' : modo === 'galaxia' ? 'Galaxia' : 'Cerebro') +
      '. Arrastra o usa las flechas para girar. Pellizca o usa + y − para acercar o alejar. Inicio para encuadrar. ' +
      (tareas ? 'Usa el selector para abrir una tarea o paso.' : 'Usa Lista para recorrer los nodos.'));
    contenedor.replaceChildren(canvas);
    const ctx = canvas.getContext('2d');
    const fuente = getComputedStyle(contenedor).fontFamily;
    const inicial = tareas ? { giro: 0, inclinacion: -0.15, zoom: 1, x: 0, y: 0 } : { giro: modo === 'galaxia' ? 0 : -0.22, inclinacion: modo === 'galaxia' ? 0.78 : -0.84, zoom: 1, x: 0, y: 0 };
    const camara = { ...inicial }, guardada = Prefs.get(clave);
    if (guardada && Object.keys(camara).every(k => Number.isFinite(guardada[k]))) {
      for (const k of Object.keys(camara)) camara[k] = guardada[k];
      camara.zoom = limitar(camara.zoom, 0.35, 10);
    }
    const posiciones = distribuir(modo, todos);
    const estrellas = fondoEscena(modo);
    const puntos = nodos.map(n => ({ ...n, xyz: posiciones.get(n.id) }));
    const porId = new Map(puntos.map(p => [p.id, p]));
    const lineas = enlaces.map(e => ({ ...e, a: porId.get(e.from), b: porId.get(e.to) }));
    let ancho, alto, unidad, aspecto, elegido, cursor, pendiente, animacion;
    const cajas = [];
    const matriz = mat4.create(), v = vec3.create();
    function proyectar(p) {
      vec3.transformMat4(v, p, matriz);
      const escala = 3.8 / (3.8 - v[2]);
      v[0] = ancho / 2 + unidad * (camara.x + v[0] * aspecto * escala * camara.zoom);
      v[1] = alto / 2 + unidad * (camara.y + v[1] * escala * camara.zoom);
      return escala;
    }
    function luz(x, y, radio, color, intensidad) {
      const halo = ctx.createRadialGradient(x, y, 0, x, y, radio);
      halo.addColorStop(0, color);
      halo.addColorStop(1, /^#[0-9a-f]{6}$/i.test(color) ? color + '00' : 'transparent');
      ctx.globalAlpha = intensidad;
      ctx.fillStyle = halo;
      ctx.fillRect(x - radio, y - radio, 2 * radio, 2 * radio);
    }
    function pintar() {
      pendiente = null;
      ctx.clearRect(0, 0, ancho, alto);
      mat4.fromXRotation(matriz, camara.inclinacion);
      mat4.rotateY(matriz, matriz, camara.giro);
      const galaxia = modo === 'galaxia';
      ctx.fillStyle = paleta.text;
      for (let i = 0; i < estrellas.length; i++) {
        const escala = proyectar(estrellas[i]);
        if (v[0] < 0 || v[0] > ancho || v[1] < 0 || v[1] > alto) continue;
        const r = escala * (i % 9 ? 1 : 1.7);
        ctx.globalAlpha = limitar((galaxia ? 0.32 : 0.42) + v[2] * 0.32, 0.07, 0.85);
        ctx.fillRect(v[0], v[1], r, r);
      }
      if (galaxia) {
        for (let i = 0; i < estrellas.length; i += 83) {
          proyectar(estrellas[i]);
          luz(v[0], v[1], unidad * 0.23 * Math.min(2, camara.zoom), paleta.accent, 0.065);
        }
        proyectar([0, 0, 0]);
        luz(v[0], v[1], unidad * 0.26, paleta.text, 0.28);
      }
      const activo = cursor || elegido, vecinos = new Set();
      for (const p of puntos) {
        const escala = proyectar(p.xyz) * limitar(unidad / 225, 0.72, 1);
        p.x = v[0]; p.y = v[1]; p.z = v[2];
        p.r = limitar(escala * Math.sqrt(camara.zoom) * (p.type === 'category' ? 7 : 4.5), 2.5, 14);
      }
      for (const e of lineas) {
        const { a, b } = e;
        const cerca = a.id === activo || b.id === activo;
        if (cerca) vecinos.add(a.id === activo ? b.id : a.id);
        ctx.strokeStyle = e.type === 'manual' ? paleta.warning : e.type === 'category' ? a.grupoColor : paleta.accent;
        ctx.globalAlpha = cerca ? 0.96 : activo ? 0.07 : e.type === 'category' ? 0.17 : 0.38;
        ctx.lineWidth = cerca ? 2 : 1;
        if (e.type === 'auto' || e.type === 'folded') ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      puntos.sort((a, b) => a.z - b.z);
      const etiquetas = [];
      for (const p of puntos) {
        const { x, y, r } = p;
        if (x < -r || x > ancho + r || y < -r || y > alto + r) continue;
        const destacado = p.id === activo || p.id === elegido;
        const cerca = destacado || vecinos.has(p.id);
        const categoria = p.type === 'category';
        if (cerca || categoria || puntos.length < 400) luz(x, y, r * (cerca ? 6 : 4), p.grupoColor, cerca ? 0.7 : categoria ? 0.38 : 0.19);
        ctx.globalAlpha = cerca ? 1 : limitar(0.82 + p.z * 0.32, 0.45, 1) * (activo ? 0.52 : 1);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        if (p.status === 'indice') {
          ctx.moveTo(x, y - r * 1.3); ctx.lineTo(x + r * 1.3, y);
          ctx.lineTo(x, y + r * 1.3); ctx.lineTo(x - r * 1.3, y);
          ctx.closePath();
        } else ctx.arc(x, y, r, 0, tau);
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = paleta.bg;
        ctx.stroke();
        if (cerca) {
          ctx.strokeStyle = destacado ? paleta.text : paleta.accent;
          ctx.beginPath(); ctx.arc(x, y, r + 3, 0, tau); ctx.stroke();
        }
        if (tareas || cerca || categoria || camara.zoom > 2 || puntos.length <= 14) {
          etiquetas.push({ p, prioridad: destacado ? 3 : cerca ? 2 : categoria ? 1 : 0 });
        }
      }
      ctx.globalAlpha = 1;
      ctx.textAlign = 'center';
      ctx.font = '600 12px ' + fuente;
      ctx.lineJoin = 'round';
      ctx.lineWidth = 4;
      ctx.strokeStyle = paleta.bg;
      ctx.fillStyle = paleta.text;
      cajas.length = 0;
      for (const { p, prioridad } of etiquetas.sort((a, b) => b.prioridad - a.prioridad || b.p.z - a.p.z)) {
        if (tareas && p.type !== 'category') {
          const texto = p.label.length > 23 ? p.label.slice(0, 21) + '…' : p.label;
          const w = Math.max(105, ctx.measureText(texto).width + 41) / 2;
          const x = limitar(p.x, w + 3, ancho - w - 3), y = limitar(p.y, 26, alto - 26);
          if (prioridad < 3 && cajas.some(c => Math.abs(c.x - x) < c.w + w && Math.abs(c.y - y) < 52)) continue;
          cajas.push({ x, y, w, id: p.id, tarjeta: true });
          ctx.save();
          ctx.fillStyle = paleta.panel;
          ctx.strokeStyle = prioridad === 3 ? paleta.accent : p.color;
          ctx.lineWidth = prioridad === 3 ? 2 : 1;
          ctx.beginPath(); ctx.roundRect(x - w, y - 22, w * 2, 44, 8); ctx.fill(); ctx.stroke();
          ctx.fillStyle = p.color;
          ctx.beginPath(); ctx.roundRect(x - w + 8, y - 8, 15, 15, 4); ctx.stroke();
          if (p.hecha) {
            ctx.lineWidth = 2;
            ctx.beginPath(); ctx.moveTo(x - w + 11, y); ctx.lineTo(x - w + 14, y + 3);
            ctx.lineTo(x - w + 20, y - 4); ctx.stroke();
          }
          ctx.textAlign = 'left'; ctx.fillStyle = paleta.text;
          ctx.fillText(texto, x - w + 30, y - 2);
          ctx.font = '12px ' + fuente; ctx.fillStyle = paleta.secundario;
          ctx.fillText(p.resumen, x - w + 30, y + 13, w * 2 - 36);
          ctx.restore();
          if (cajas.length >= 40) break;
          continue;
        }
        const texto = p.label.length > 32 ? p.label.slice(0, 30) + '…' : p.label;
        const w = ctx.measureText(texto).width / 2 + 5;
        const x = limitar(p.x, w, ancho - w), y = p.y < 28 ? p.y + p.r + 18 : p.y - p.r - 7;
        if (prioridad < 3 && cajas.some(c => Math.abs(c.x - x) < c.w + w && Math.abs(c.y - y) < 18)) continue;
        cajas.push({ x, y, w, id: p.id });
        ctx.strokeText(texto, x, y);
        ctx.fillText(texto, x, y);
        if (cajas.length >= 40) break;
      }
    }
    function redibujar() { pendiente ??= requestAnimationFrame(pintar); }
    function ajustar() {
      ancho = canvas.clientWidth; alto = canvas.clientHeight;
      unidad = Math.max(1, Math.min(ancho, alto * (modo === 'galaxia' ? 1.08 : 1.2)) * 0.43);
      // Separar las tarjetas en lienzos apaisados sin cambiar su tamaño ni la posición de la cámara.
      aspecto = tareas ? limitar(ancho * 0.43 / unidad, 1, 2) : 1;
      const densidad = Math.min(2, devicePixelRatio);
      canvas.width = ancho * densidad; canvas.height = alto * densidad;
      ctx.setTransform(densidad, 0, 0, densidad, 0, 0);
      redibujar();
    }
    const observador = new ResizeObserver(ajustar);
    observador.observe(canvas);
    ajustar();

    function guardar() { Prefs.set(clave, { ...camara }); }
    function viajar(destino) {
      animacion?.(); resaltar(null);
      const origen = { ...camara };
      let t = 0;
      const paso = dt => {
        t = Mov.reduce() ? 1 : Math.min(1, t + dt / 0.36);
        for (const k of Object.keys(destino)) camara[k] = destino[k] + (origen[k] - destino[k]) * (1 - t) ** 3;
        redibujar();
        if (t === 1) guardar();
        return t < 1;
      };
      if (Mov.reduce()) paso(0); else animacion = Mov.loop(paso);
    }
    function centrar(id) {
      const p = porId.get(id);
      if (!p) return;
      if (p.x === undefined) { cancelAnimationFrame(pendiente); pintar(); }
      const zoom = Math.max(1.7, camara.zoom);
      proyectar(p.xyz);
      viajar({ zoom, x: (camara.x - (v[0] - ancho / 2) / unidad) * zoom / camara.zoom,
        y: (camara.y - (v[1] - alto / 2) / unidad) * zoom / camara.zoom });
    }
    function localizar({ x, y }, tactil = false) {
      const etiqueta = cajas.find(c => Math.abs(x - c.x) < c.w && (c.tarjeta ? Math.abs(y - c.y) < 22 : y > c.y - 12 && y < c.y + 3));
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
      for (const { a, b, type, id: clave } of lineas) {
        if (type !== 'auto' && type !== 'manual') continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const t = limitar(((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1), 0, 1);
        const d = Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
        if (d < distancia) { id = clave; distancia = d; }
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
    function girar(dx, dy) {
      camara.giro += dx;
      camara.inclinacion = limitar(camara.inclinacion - dy, -1.55, 1.55);
    }
    function acercar(factor, x = ancho / 2, y = alto / 2) {
      const zoom = limitar(camara.zoom * factor, 0.35, 10);
      camara.x += ((x - ancho / 2) / unidad - camara.x) * (1 - zoom / camara.zoom);
      camara.y += ((y - alto / 2) / unidad - camara.y) * (1 - zoom / camara.zoom);
      camara.zoom = zoom;
    }
    const dedos = new Map();
    let inicio, arrastre;
    const posicion = e => ({ x: e.offsetX, y: e.offsetY });
    function pinza() {
      const [a, b] = dedos.values();
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
    }
    canvas.onpointerdown = e => {
      if (e.button !== 0) return;
      animacion?.();
      canvas.setPointerCapture(e.pointerId);
      dedos.set(e.pointerId, posicion(e));
      inicio = posicion(e);
      arrastre = dedos.size > 1;
    };
    canvas.onpointermove = e => {
      const p = posicion(e), previo = dedos.get(e.pointerId);
      if (!previo) {
        if (!dedos.size && e.pointerType === 'mouse') resaltar(localizar(p));
        return;
      }
      if (!arrastre && Math.hypot(inicio.x - p.x, inicio.y - p.y) < 5) return;
      arrastre = true;
      resaltar(null);
      const antes = dedos.size >= 2 ? pinza() : null;
      dedos.set(e.pointerId, p);
      if (antes) {
        const ahora = pinza();
        acercar(ahora.d / (antes.d || 1), antes.x, antes.y);
        camara.x += (ahora.x - antes.x) / unidad;
        camara.y += (ahora.y - antes.y) / unidad;
      } else if (e.shiftKey) {
        camara.x += (p.x - previo.x) / unidad;
        camara.y += (p.y - previo.y) / unidad;
      } else girar((p.x - previo.x) * 0.009, (p.y - previo.y) * 0.009);
      redibujar();
    };
    canvas.onpointerup = e => {
      if (!dedos.delete(e.pointerId)) return;
      if (arrastre) guardar();
      else {
        const p = posicion(e), id = localizar(p, e.pointerType !== 'mouse');
        const caja = marcar && cajas.find(c => c.tarjeta && c.id === id);
        if (caja && Math.abs(p.x - (caja.x - caja.w + 15)) < 15 && Math.abs(p.y - caja.y) < 22) marcar(id);
        else pulsar(id);
      }
    };
    canvas.onpointercancel = canvas.onlostpointercapture = e => dedos.delete(e.pointerId);
    canvas.onpointerleave = () => resaltar(null);
    canvas.oncontextmenu = e => { e.preventDefault(); borrar(enlaceEn(posicion(e))); };
    canvas.onwheel = e => {
      e.preventDefault();
      animacion?.(); resaltar(null);
      acercar(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), e.offsetX, e.offsetY);
      redibujar(); guardar();
    };
    canvas.onkeydown = e => {
      const teclas = { ArrowRight: () => girar(0.15, 0), ArrowLeft: () => girar(-0.15, 0),
        ArrowUp: () => girar(0, -0.15), ArrowDown: () => girar(0, 0.15),
        '+': () => acercar(1.2), '=': () => acercar(1.2), '-': () => acercar(1 / 1.2) };
      if (e.ctrlKey || e.metaKey || e.altKey || !(Object.hasOwn(teclas, e.key) || e.key === 'Home')) return;
      e.preventDefault(); resaltar(null);
      if (e.key === 'Home') return viajar(inicial);
      animacion?.(); teclas[e.key](); redibujar(); guardar();
    };
    return {
      centrar, encuadrar: () => viajar(inicial),
      seleccionar(id) { elegido = id; redibujar(); },
      destruir() { observador.disconnect(); animacion?.(); cancelAnimationFrame(pendiente); canvas.remove(); },
    };
  }
  return { montar, distribuir };
})();
