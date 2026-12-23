/* ==========================================================================
   cuaderno.js — el cuaderno de un proyecto o de una asignatura (window.Cuaderno), Uso real · tanda 4

   Un .md suyo (app/cuadernos.py), fuera de Notas, del grafo y del repaso: apuntes, decisiones, lo que se aprende.
   Mismo Markdown que las notas y las mismas piezas del editor (sugerencias de [[ con wiki-autocompletar.js, «Dar
   formato» con dar-formato.js), pero más simple: Leer | Escribir, una barra corta y guardado solo.

     const c = Cuaderno.mount(caja, { tipo: 'proyecto' | 'asignatura', id, titulo })
     c.el            el nodo (se puede volver a poner en otra caja: no se pierde lo escrito)
     c.guardar()     guarda ya lo pendiente (promesa)
     c.destruir()    guarda y suelta los oyentes

   Sitio de verdad (tanda 6): escribiendo, el texto ocupa todo el ancho y el alto de la pantalla; «Al lado» pone la vista
   previa a su derecha (Prefs `cuaderno.al-lado`, desde 1100 px) y «Pantalla completa» (Ctrl+Mayús+F; Esc sale) lo
   deja solo, centrado y a buen tamaño, como un editor de texto.

   [[Nota]] enlaza a una nota y [[tarea:N]] a una tarea. Las casillas «- [ ]» se marcan leyendo, pero NO son tareas
   del panel (las de verdad van en Tareas). Guardar lleva la versión leída: si otro dispositivo guardó antes, se
   pregunta (Conflict.ask) y no se pisa nada sin elegir.
   ========================================================================== */
(function () {
  'use strict';
  const MODO = 'cuaderno.modo';  // { 'proyecto-3': 'leer' | 'escribir' }
  const AL_LADO = 'cuaderno.al-lado';
  const ESPERA = 900;
  const TAREA_RE = /^(\s*[-*+] \[)([ xX])(\])/;
  let notasReq = null;
  const notas = () => (notasReq ||= api('/api/notes', { quiet: true }).then((r) => r.notes || []).catch(() => { notasReq = null; return []; }));
  let resolver = null;

  function mount(caja, { tipo, id, titulo = '' }) {
    const clave = `${tipo}-${id}`;
    const el = document.createElement('section');
    el.className = 'cuad';
    el.setAttribute('aria-label', `Cuaderno${titulo ? ` de ${titulo}` : ''}`);
    el.innerHTML = `
      <div class="cuad-bar">
        <div class="segmented cuad-modo" role="group" aria-label="Modo del cuaderno">
          <button type="button" data-modo="leer" aria-pressed="true">${icon('book-open-text', 'icon-sm')}Leer</button>
          <button type="button" data-modo="escribir" aria-pressed="false">${icon('pencil', 'icon-sm')}Escribir</button>
        </div>
        <div class="cuad-tools" role="toolbar" aria-label="Formato" hidden>
          <button type="button" class="tb-btn" data-md="negrita" title="Negrita (Ctrl+B)" aria-label="Negrita">${icon('bold')}</button>
          <button type="button" class="tb-btn" data-md="cursiva" title="Cursiva (Ctrl+I)" aria-label="Cursiva">${icon('italic')}</button>
          <button type="button" class="tb-btn" data-md="titulo" title="Título" aria-label="Título">${icon('heading-2')}</button>
          <button type="button" class="tb-btn" data-md="lista" title="Lista" aria-label="Lista">${icon('list')}</button>
          <button type="button" class="tb-btn" data-md="casilla" title="Casilla (- [ ])" aria-label="Casilla">${icon('square-check')}</button>
          <button type="button" class="tb-btn" data-md="codigo" title="Código" aria-label="Código">${icon('code')}</button>
          <button type="button" class="tb-btn" data-md="enlace" title="Enlace a una nota ([[)" aria-label="Enlace a una nota">${icon('link')}</button>
        </div>
        <span class="grow"></span>
        <span class="cuad-titulo small">${icon('notebook-text', 'icon-sm')}${escapeHtml(titulo || 'Cuaderno')}</span>
        <span class="cuad-estado tiny subtle" role="status" aria-live="polite"></span>
        <button type="button" class="btn btn-ghost btn-sm" data-formato title="Dar formato (sin IA)">${icon('wand-sparkles', 'icon-sm')}<span class="hide-mobile">Dar formato</span><span class="sr-only show-mobile">Dar formato</span></button>
        <button type="button" class="btn btn-ghost btn-icon btn-sm cuad-al-lado" data-al-lado aria-pressed="false" title="Vista previa al lado" aria-label="Vista previa al lado">${icon('columns-2', 'icon-sm')}</button>
        <button type="button" class="btn btn-ghost btn-icon btn-sm" data-completo aria-pressed="false" title="Pantalla completa (Ctrl+Mayús+F)" aria-label="Pantalla completa" aria-keyshortcuts="Control+Shift+F">${icon('maximize-2', 'icon-sm')}</button>
      </div>
      <div class="cuad-aviso" hidden></div>
      <div class="cuad-cuerpo">
        <label class="sr-only" for="cuad-${clave}">Cuaderno en Markdown</label>
        <textarea id="cuad-${clave}" class="cuad-texto" spellcheck="true" hidden placeholder="Apuntes, decisiones, lo que vas aprendiendo… en Markdown.

## Un título
- [ ] algo pendiente (no es una tarea del panel)
[[Otra nota]] enlaza una nota y [[tarea:12]] una tarea"></textarea>
        <article class="prose cuad-lectura" tabindex="0" aria-label="Cuaderno"></article>
      </div>`;
    caja.replaceChildren(el);
    const ta = el.querySelector('.cuad-texto'), lectura = el.querySelector('.cuad-lectura'), estado = el.querySelector('.cuad-estado');
    let version = null, guardado = '', modo = 'leer', timer = null, cola = Promise.resolve(), conflicto = false, vivo = true, cargado = false;
    let wiki = null;  // notas para las sugerencias de [[ (se piden al empezar a escribir)

    const pendiente = () => cargado && ta.value !== guardado;
    function pintarEstado(t) { estado.textContent = t; }
    function guardadoHace(ts) { pintarEstado(ts ? `Guardado ${timeAgo(ts)}` : ''); }

    /* ---------- Leer ---------- */
    async function pintar() {
      const md = ta.value;
      if (!md.trim() && modo === 'escribir') { lectura.innerHTML = '<p class="small subtle">Aquí se ve cómo queda.</p>'; return; }
      if (!md.trim()) {
        lectura.innerHTML = emptyState({ iconName: 'notebook-text', title: 'Cuaderno vacío', text: `Lo que quieras apuntar de ${titulo || 'aquí'}: no sale en Notas ni en el repaso, sí al buscar (Ctrl+K).`, actionLabel: 'Empezar a escribir', action: 'escribir', compact: true });
        lectura.querySelector('[data-empty-action=escribir]')?.addEventListener('click', () => setModo('escribir'));
        return;
      }
      if (md.includes('[[') && !resolver && window.Enlaces) resolver = Enlaces.resolutor(await notas());
      if (md.includes('[[tarea:')) await window.Items?.ready?.();
      const conEnlaces = md.replace(/\[\[tarea:(\d+)\]\]/g, (_, n) => {
        const it = window.Items?.get?.(Number(n));
        return `[${(it?.text || `tarea ${n}`).replace(/[[\]]/g, '')}](/tareas?item=${n})`;
      }).replace(/\[\[([^[\]\n]+?)\]\]/g, (m, dentro) => {
        const [destino, texto] = dentro.split('|');
        const nid = resolver?.(dentro);
        const vis = (texto || destino).trim().replace(/[[\]]/g, '');
        return nid ? `[${vis}](/?note=${encodeURIComponent(nid)})` : `<span class="cuad-roto" title="No hay ninguna nota «${escapeHtml(destino.trim())}»">${escapeHtml(vis)}</span>`;
      });
      lectura.innerHTML = renderMarkdown(conEnlaces);
      // Las casillas se marcan leyendo: la n-ésima casilla es la n-ésima línea «- [ ]» fuera de bloques de código
      const lineas = casillas(ta.value);
      lectura.querySelectorAll('input[type=checkbox]').forEach((cb, i) => {
        if (lineas[i] === undefined) return;
        cb.disabled = false;
        cb.setAttribute('aria-label', 'Marcar');
        cb.addEventListener('change', () => {
          const ls = ta.value.split('\n');
          ls[lineas[i]] = ls[lineas[i]].replace(TAREA_RE, (_, a, __, c) => `${a}${cb.checked ? 'x' : ' '}${c}`);
          ta.value = ls.join('\n');
          programar(0);
        });
      });
    }
    function casillas(md) {
      const out = [];
      let codigo = false;
      md.split('\n').forEach((l, i) => {
        if (/^\s*(```|~~~)/.test(l)) codigo = !codigo;
        else if (!codigo && TAREA_RE.test(l)) out.push(i);
      });
      return out;
    }

    /* ---------- Escribir ---------- */
    function setModo(m, { foco = true } = {}) {
      modo = m;
      el.querySelectorAll('[data-modo]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.modo === m)));
      el.classList.toggle('is-escribir', m === 'escribir');
      ta.hidden = m !== 'escribir';
      el.querySelector('.cuad-tools').hidden = m !== 'escribir';
      Prefs.set(MODO, { ...(Prefs.get(MODO, {}) || {}), [clave]: m });
      if (m === 'escribir') {
        if (!wiki && window.WikiAuto) {
          wiki = [];
          WikiAuto.mount(ta, { notas: () => wiki, actual: () => null, cambiar: () => editado() });
          notas().then((n) => { wiki = n; });
        }
        autoAlto();
        if (foco) ta.focus();
      } else {
        guardar();
        if (foco) lectura.focus();
      }
      pintar();
    }
    // Lo que se desplaza: la página o, a pantalla completa, el propio cuaderno
    const marco = () => (el.classList.contains('is-completo') ? el : el.closest('.page-body'));
    // Como poco, hasta abajo de la pantalla: se escribe en una hoja, no en un recuadro. Escribir no mueve la página:
    // al medir, la caja de fuera conserva su alto (si encogiese con el texto, el navegador recortaría el
    // desplazamiento) y el hueco se cuenta desde arriba del todo, no desde donde se esté.
    function autoAlto() {
      if (ta.hidden || !ta.isConnected) return;
      const cuerpo = ta.parentElement;
      const hueco = Math.max(360, window.innerHeight - Math.max(0, ta.getBoundingClientRect().top + (marco()?.scrollTop || 0)) - 32);
      cuerpo.style.minHeight = `${cuerpo.offsetHeight}px`;
      ta.style.height = 'auto';
      ta.style.height = `${Math.max(ta.scrollHeight + 2, hueco)}px`;
      cuerpo.style.minHeight = '';
    }
    // Tras una línea puesta por código (el navegador solo sigue al cursor cuando se teclea): baja lo que falte para
    // verla y, si ya se ve, nada
    function asomarCursor() {
      const m = marco(), p = window.WikiAuto?.posicion(ta, ta.selectionStart);
      if (!m || !p) return;
      const vv = window.visualViewport, borde = m.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(m).scrollPaddingBottom) || 0);
      const falta = p.y + p.h - Math.min(borde, vv ? vv.offsetTop + vv.height : borde);
      if (falta > 0) m.scrollTop += falta;
    }
    /* ---------- Sitio: al lado y pantalla completa ---------- */
    function setAlLado(on) {
      Prefs.set(AL_LADO, on);
      el.classList.toggle('is-al-lado', on);
      el.querySelector('[data-al-lado]').setAttribute('aria-pressed', String(on));
      if (on) pintar();
    }
    let volverFoco = null;
    function setCompleto(on) {
      if (on === el.classList.contains('is-completo')) return;
      const enTexto = document.activeElement === ta, a = ta.selectionStart, b = ta.selectionEnd;
      if (on) volverFoco = document.activeElement;
      el.classList.toggle('is-completo', on);
      document.documentElement.classList.toggle('cuad-completo-abierto', on);
      const btn = el.querySelector('[data-completo]');
      btn.setAttribute('aria-pressed', String(on));
      btn.setAttribute('aria-label', on ? 'Salir de pantalla completa' : 'Pantalla completa');
      btn.title = on ? 'Salir de pantalla completa (Esc)' : 'Pantalla completa (Ctrl+Mayús+F)';
      btn.innerHTML = icon(on ? 'minimize-2' : 'maximize-2', 'icon-sm');
      if (window.Mov && !Mov.reduce()) el.animate([{ opacity: 0.6, transform: on ? 'scale(0.985)' : 'scale(1.01)' }, { opacity: 1, transform: 'none' }], { duration: 180, easing: 'ease-out' });
      requestAnimationFrame(autoAlto);
      if (enTexto) { ta.focus(); ta.setSelectionRange(a, b); } else if (!on && volverFoco?.isConnected) volverFoco.focus();
    }
    const alTeclaGlobal = (e) => {
      if (!el.isConnected) return;
      if (e.key === 'Escape' && el.classList.contains('is-completo') && !e.defaultPrevented && !document.querySelector('dialog[open], .menu:not([hidden])')) { e.preventDefault(); setCompleto(false); }
    };
    document.addEventListener('keydown', alTeclaGlobal);
    function envolver(a, b = a) {
      const s = ta.selectionStart, e = ta.selectionEnd, sel = ta.value.slice(s, e) || 'texto';
      ta.setRangeText(`${a}${sel}${b}`, s, e, 'select');
      ta.setSelectionRange(s + a.length, s + a.length + sel.length);
      editado();
    }
    function prefijo(p) {
      const s = ta.selectionStart, ini = ta.value.lastIndexOf('\n', s - 1) + 1;
      ta.setRangeText(p, ini, ini, 'end');
      editado();
    }
    const ACCIONES = {
      negrita: () => envolver('**'), cursiva: () => envolver('*'), titulo: () => prefijo('## '), lista: () => prefijo('- '),
      casilla: () => prefijo('- [ ] '), codigo: () => envolver('`'),
      enlace: () => { const s = ta.selectionStart; ta.setRangeText('[[]]', s, ta.selectionEnd, 'end'); ta.setSelectionRange(s + 2, s + 2); window.WikiAuto?.abrir(); editado(); },
    };
    function listaIntro(e) {
      const pos = ta.selectionStart, ini = ta.value.lastIndexOf('\n', pos - 1) + 1, linea = ta.value.slice(ini, pos);
      const m = linea.match(/^(\s*)([-*+]) \[[ xX]\]\s(.*)$/) || linea.match(/^(\s*)([-*+])\s(.*)$/) || linea.match(/^(\s*)(\d+)\.\s(.*)$/);
      if (!m) return;
      e.preventDefault();
      const [, sangria, marca, resto] = m;
      if (!resto.trim()) { ta.setRangeText('', ini, pos, 'end'); editado(); return; }
      const sig = /\[[ xX]\]/.test(linea) ? `${sangria}${marca} [ ] ` : /\d/.test(marca) ? `${sangria}${Number(marca) + 1}. ` : `${sangria}${marca} `;
      ta.setRangeText(`\n${sig}`, pos, pos, 'end');
      editado();
      asomarCursor();
    }
    let previa = null;  // la vista previa de al lado (pantalla ancha) sigue lo que se escribe, sin repintar en cada tecla
    function editado() {
      autoAlto();
      programar();
      clearTimeout(previa);
      if (modo === 'escribir' && el.classList.contains('is-al-lado') && matchMedia('(min-width: 1100px)').matches) previa = setTimeout(pintar, 200);
    }

    /* ---------- Guardar (en cola; con la versión leída) ---------- */
    function programar(ms = ESPERA) {
      if (conflicto) return;
      clearTimeout(timer);
      if (pendiente()) pintarEstado('Sin guardar…');
      timer = setTimeout(guardar, ms);
      if (modo === 'leer') pintar();
    }
    function guardar() {
      clearTimeout(timer);
      cola = cola.then(async () => {
        if (!pendiente() || conflicto) return;
        const texto = ta.value;
        pintarEstado('Guardando…');
        try {
          const r = await api(`/api/cuadernos/${tipo}/${id}`, { method: 'PUT', body: { contenido: texto, base_version: version }, quiet: true });
          version = r.version;
          guardado = texto;
          guardadoHace(r.actualizado || Date.now() / 1000);
        } catch (err) {
          if (err.status === 409 && err.data?.conflict) return resolverConflicto(texto, err.data);
          pintarEstado('No se pudo guardar: se reintenta');
          timer = setTimeout(guardar, 5000);
        }
      });
      return cola;
    }
    async function resolverConflicto(mio, data) {
      conflicto = true;
      pintarEstado('Cambió en otro dispositivo');
      const eleccion = await Conflict.ask({
        title: 'El cuaderno cambió en otro dispositivo',
        message: 'Se guardó desde otro sitio mientras escribías aquí. ¿Con cuál te quedas?',
        diff: () => Conflict.renderDiff(Conflict.lineDiff(mio, data.current)),
        note: 'Lo que no elijas se pierde: si dudas, copia antes lo que quieras conservar.',
      });
      conflicto = false;
      if (eleccion === 'theirs') {
        ta.value = data.current; guardado = data.current; version = data.version;
        autoAlto(); pintar(); guardadoHace(Date.now() / 1000);
      } else if (eleccion === 'mine') {
        version = data.version;
        guardar();
      } else {
        pintarEstado('Cambió en otro dispositivo: guarda para elegir');
        conflicto = false;
      }
    }

    /* ---------- Bitácora antigua (una nota) → cuaderno ---------- */
    function avisoBitacora(nid) {
      const av = el.querySelector('.cuad-aviso');
      if (!nid || Prefs.get(`cuaderno.bitacora-vista.${clave}`, false)) { av.hidden = true; return; }
      av.hidden = false;
      av.innerHTML = `<p class="small">${icon('info', 'icon-sm')}Este proyecto tenía su bitácora como nota. Puedes traer su texto al cuaderno (la nota se queda en Notas).</p>
        <div class="row"><button type="button" class="btn btn-tinted btn-sm" data-traer>${icon('download', 'icon-sm')}Traer la bitácora</button>
        <a class="btn btn-ghost btn-sm" href="/?note=${encodeURIComponent(nid)}">Abrir la nota</a>
        <button type="button" class="btn btn-ghost btn-sm" data-ocultar>No, gracias</button></div>`;
      av.querySelector('[data-ocultar]').addEventListener('click', () => { Prefs.set(`cuaderno.bitacora-vista.${clave}`, true); av.hidden = true; });
      av.querySelector('[data-traer]').addEventListener('click', async (e) => {
        const boton = e.currentTarget;
        boton.disabled = true;
        try {
          await guardar();
          if (!vivo || pendiente() || conflicto) return;
          // La respuesta incluye el cuaderno entero. Evita que una edición se pierda mientras llega.
          el.inert = true;
          const r = await api(`/api/cuadernos/${tipo}/${id}/bitacora`, { method: 'POST' });
          ta.value = r.contenido; guardado = r.contenido; version = r.version;
          Prefs.set(`cuaderno.bitacora-vista.${clave}`, true);
          av.hidden = true;
          autoAlto(); pintar();
          toast('Bitácora traída al cuaderno', { type: 'success' });
        } catch { /* api muestra el error y se puede reintentar */ }
        finally {
          el.inert = false;
          boton.disabled = false;
        }
      });
    }

    /* ---------- Oyentes ---------- */
    el.querySelectorAll('[data-modo]').forEach((b) => b.addEventListener('click', () => setModo(b.dataset.modo)));
    el.querySelector('[data-al-lado]').addEventListener('click', () => setAlLado(!el.classList.contains('is-al-lado')));
    el.querySelector('[data-completo]').addEventListener('click', () => setCompleto(!el.classList.contains('is-completo')));
    el.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); setCompleto(!el.classList.contains('is-completo')); }
    });
    setAlLado(!!Prefs.get(AL_LADO, false));
    el.querySelector('.cuad-tools').addEventListener('click', (e) => { const b = e.target.closest('[data-md]'); if (b) { ACCIONES[b.dataset.md](); ta.focus({ preventScroll: true }); } });
    ta.addEventListener('input', editado);
    ta.addEventListener('keydown', (e) => {
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); guardar(); }
      else if (mod && e.key.toLowerCase() === 'b') { e.preventDefault(); ACCIONES.negrita(); }
      else if (mod && e.key.toLowerCase() === 'i') { e.preventDefault(); ACCIONES.cursiva(); }
      else if (e.key === 'Enter' && !e.shiftKey && !mod && !e.defaultPrevented) listaIntro(e);
      else if (e.key === 'Escape' && !e.defaultPrevented && !el.classList.contains('is-completo')) { e.preventDefault(); setModo('leer'); }
    });
    lectura.addEventListener('dblclick', (e) => { if (!e.target.closest('a, input, button')) setModo('escribir'); });
    el.querySelector('[data-formato]').addEventListener('click', () => {
      if (!ta.value.trim()) { toast('El cuaderno está vacío: no hay nada que decorar', { type: 'info' }); return; }
      DarFormato.abrir({
        texto: ta.value, titulo, ia: null,
        pintar: (c, md) => { c.innerHTML = `<div class="prose">${renderMarkdown(md)}</div>`; },
        aplicar: (md) => { ta.value = md; autoAlto(); pintar(); guardar(); },
      });
    });
    const alSalir = () => { if (pendiente() && !conflicto) fetch(`/api/cuadernos/${tipo}/${id}`, { method: 'PUT', keepalive: true, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ contenido: ta.value, base_version: version }) }); };
    const alOcultar = () => { if (document.visibilityState === 'hidden') guardar(); };
    window.addEventListener('pagehide', alSalir);
    document.addEventListener('visibilitychange', alOcultar);

    /* ---------- Cargar ---------- */
    pintarEstado('Cargando…');
    api(`/api/cuadernos/${tipo}/${id}`, { quiet: true }).then((r) => {
      if (!vivo) return;
      ta.value = r.contenido; guardado = r.contenido; version = r.version; cargado = true;
      guardadoHace(r.actualizado);
      avisoBitacora(r.bitacora && !r.contenido.trim() ? r.bitacora : null);
      const m = (Prefs.get(MODO, {}) || {})[clave] || (r.contenido.trim() ? 'leer' : 'escribir');
      setModo(m, { foco: false });
    }).catch(() => { pintarEstado(''); lectura.innerHTML = '<p class="muted">No se pudo abrir el cuaderno.</p>'; });

    return {
      el, tipo, id,
      guardar,
      poner(otra) {  // volver a ponerlo en otra caja sin perder el foco ni el cursor
        const activo = document.activeElement === ta, a = ta.selectionStart, b = ta.selectionEnd;
        otra.replaceChildren(el);
        if (activo) { ta.focus({ preventScroll: true }); ta.setSelectionRange(a, b); }
      },
      destruir() {
        vivo = false;
        setCompleto(false);
        document.removeEventListener('keydown', alTeclaGlobal);
        guardar();
        window.removeEventListener('pagehide', alSalir);
        document.removeEventListener('visibilitychange', alOcultar);
      },
    };
  }

  window.Cuaderno = { mount };
})();
