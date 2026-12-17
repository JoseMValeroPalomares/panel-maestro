/* ==========================================================================
   esquema.js — las tareas de un proyecto o de una asignatura como un esquema (Uso real, tandas 4 y 6).
   `Esquema.mount(el, { proyecto_id | asignatura_id, filtro, version, versiones, versionDe, onOpen })` → { repintar, destruir }.

   Con `versiones` (Proyectos) el esquema va por versión, como «Por versión»: cada versión es un bloque con su cabecera
   (el cuándo) y dentro van las secciones (el qué) con sus tareas y, sangradas, sus subtareas. Sin versiones, solo
   secciones. Se escribe como en un esquema y cada línea se guarda sola.
     Intro            línea nueva debajo (en una sección: la primera tarea; vacía y sangrada: sale de la sangría)
     Tab / Mayús+Tab  la tarea pasa a subtarea de la de arriba / la subtarea vuelve a ser tarea (un solo nivel)
     «# Título»       en una línea nueva crea una sección; lo que había debajo en la misma sección va a ella
     Pegar varias     líneas en una línea nueva = el esquema entero: «# …» secciones, sangradas o «- » dentro = subtareas
     Retroceso        en una línea vacía, la borra (con «Deshacer»)
     ↑ ↓              de línea en línea · Alt+↑↓ mueve la tarea (también a otra sección o versión) · Ctrl+Intro hecha
   Cada tarea tiene su menú (⋯): llevarla a otra sección o versión, hacerla subtarea de otra o sacarla. Arrastrar por
   el asa también la cambia de sitio, de sección o de versión.
   Plegadas en Prefs `esquema.plegadas` ({ id: true }) y «Ocultar hechas» en `esquema.ocultar-hechas`.
   ========================================================================== */
window.Esquema = (function () {
  'use strict';
  const esc = (s) => escapeHtml(String(s ?? ''));
  const first = (t) => String(t || '').split('\n')[0];
  const FOLD = 'esquema.plegadas', HIDE = 'esquema.ocultar-hechas';
  const pref = (k, d) => (window.Prefs ? Prefs.get(k, d) ?? d : d);

  function mount(el, opts) {
    const donde = opts.proyecto_id ? { proyecto_id: opts.proyecto_id } : { asignatura_id: opts.asignatura_id };
    const qs = opts.proyecto_id ? `proyecto_id=${opts.proyecto_id}` : `asignatura_id=${opts.asignatura_id}`;
    const porVer = !!opts.versiones;
    let secs = [], draft = null, vivo = true;
    const pending = new Map();  // línea → texto escrito sin guardar: sobrevive a los repintados
    const casa = new Map();     // sección vacía → versión donde se creó (para verla allí hasta que tenga tareas)

    const mias = () => Items.state.items.filter((i) => !i.parent_id && i.type === 'tarea' && !i.archivada
      && (opts.proyecto_id ? i.proyecto_id === opts.proyecto_id : i.asignatura_id === opts.asignatura_id));
    const ocultar = () => !!pref(HIDE, false);
    const visible = (i) => (!ocultar() || !i.done) && (!opts.filtro || opts.filtro(i));
    const known = () => new Set(secs.map((s) => s.id));
    const secOf = (i) => (i.seccion_id && known().has(i.seccion_id) ? i.seccion_id : 0);
    const plegadas = () => { const m = pref(FOLD, {}); return m && typeof m === 'object' ? m : {}; };
    const bloques = () => (porVer ? opts.versiones() : [{ key: '', id: null, titulo: '', abierta: true }]);
    const verDe = (i) => (porVer ? opts.versionDe(i) : '');
    const idVer = (key) => bloques().find((b) => b.key === key)?.id ?? null;

    async function cargarSecs() {
      try { secs = (await api(`/api/secciones?${qs}`, { quiet: true })).secciones; } catch { secs = []; }
    }

    /* ---------- Pintar ---------- */
    function linea(it, sub = false) {
      const key = `t:${it.id}`, val = pending.has(key) ? pending.get(key) : first(it.text);
      const meta = sub ? '' : [
        it.due_date ? `<span class="tag">${icon('calendar', 'icon-sm')}${esc(new Date(it.due_date + 'T00:00').toLocaleDateString('es-ES', { day: 'numeric', month: 'short' }))}</span>` : '',
        !porVer && it.version_id && opts.versionName?.(it.version_id) ? `<span class="tag">${icon('milestone', 'icon-sm')}${esc(opts.versionName(it.version_id))}</span>` : '',
      ].join('');
      const nombre = esc(first(it.text).slice(0, 40));
      return `<div class="esq-row">
        ${sub ? '' : `<button type="button" class="drag-handle esq-handle" data-drag-handle aria-label="Mover «${nombre}»">${icon('grip-vertical', 'icon-sm')}</button>`}
        <input type="checkbox" class="checkbox" data-esq-done="${it.id}" ${it.done ? 'checked' : ''} aria-label="Hecha: ${esc(first(it.text).slice(0, 60))}">
        <input class="esq-input esq-text" data-line="${key}" data-id="${it.id}" value="${esc(val)}" maxlength="2000" aria-label="${sub ? 'Subtarea' : 'Tarea'}" autocomplete="off" spellcheck="true">
        ${meta ? `<span class="esq-meta">${meta}</span>` : ''}
        ${opts.onOpen && !sub ? `<button type="button" class="btn btn-ghost btn-icon btn-sm esq-open" data-esq-open="${it.id}" aria-label="Detalles de «${nombre}»" title="Detalles">${icon('panel-right', 'icon-sm')}</button>` : ''}
        <button type="button" class="btn btn-ghost btn-icon btn-sm esq-more" data-esq-menu="${it.id}" aria-haspopup="menu" aria-label="Colocar «${nombre}»: sección, versión o subtarea" title="Llevar a otra sección${porVer ? ' o versión' : ''}, hacer subtarea…">${icon('ellipsis', 'icon-sm')}</button>
      </div>`;
    }
    function draftHTML(d) {
      return `<li class="esq-task is-draft${d.parent ? ' is-sub' : ''}"><div class="esq-row"><span class="esq-gap" aria-hidden="true"></span>
        <input class="esq-input esq-text" data-line="d" value="${esc(d.text || '')}" maxlength="2000" placeholder="${d.parent ? 'Subtarea…' : 'Tarea… (# Título = sección nueva)'}" aria-label="${d.parent ? 'Subtarea nueva' : 'Tarea nueva'}" autocomplete="off"></div></li>`;
    }
    const enDraft = (ver, sec) => draft && draft.ver === ver && draft.sec === sec;
    function tareaHTML(it) {
      const kids = Items.children(it.id).filter((k) => !ocultar() || !k.done);
      const subDraft = draft && draft.parent === it.id;
      const kidsHtml = kids.map((k) => `<li class="esq-sub${k.done ? ' is-done' : ''}" data-id="${k.id}">${linea(k, true)}</li>`
        + (subDraft && draft.after === k.id ? draftHTML(draft) : '')).join('');
      const draftFirst = subDraft && !draft.after ? draftHTML(draft) : '';
      const after = draft && !draft.parent && draft.after === it.id ? draftHTML(draft) : '';
      return `<li class="esq-task${it.done ? ' is-done' : ''}" data-id="${it.id}">${linea(it)}${kids.length || subDraft ? `<ul class="esq-subs">${draftFirst}${kidsHtml}</ul>` : ''}</li>${after}`;
    }
    function bloque(sec, tareas, ver, haySecs) {
      const id = sec ? sec.id : 0, uid = `${ver || 'x'}-${id}`;
      const open = !sec || !plegadas()[sec.id];
      const todas = tareas.length, hechas = tareas.filter((i) => i.done).length;
      // el orden de todas las vistas: en curso, por hacer y hechas (al final de su sección); dentro, el manual
      const est = (i) => (i.done ? 2 : i.en_curso ? 0 : 1);
      const vis = tareas.filter(visible).map((x, k) => [x, k]).sort((a, b) => est(a[0]) - est(b[0]) || a[1] - b[1]).map(([x]) => x);
      const dFirst = draft && !draft.parent && enDraft(ver, id) && draft.after === 0 ? draftHTML(draft) : '';
      const nk = `n:${ver}:${id}`, nueva = pending.get(nk) || '';
      const sk = `s:${ver}:${id}`;
      return `<section class="esq-sec${sec ? '' : ' is-none'}" data-sec="${id}" ${sec ? `aria-labelledby="esqh-${uid}"` : 'aria-label="Sin sección"'}>
        ${sec ? `<header class="esq-sec-head">
          <button type="button" class="btn btn-ghost btn-icon btn-sm esq-fold" data-esq-fold="${id}" aria-expanded="${open}" aria-controls="esqb-${uid}" aria-label="${open ? 'Plegar' : 'Desplegar'} «${esc(sec.nombre)}»">${icon('chevron-down', 'icon-sm')}</button>
          <span class="esq-sec-mark" aria-hidden="true">${icon('hash', 'icon-sm')}</span>
          <h3 class="esq-sec-h" id="esqh-${uid}"><input class="esq-input esq-sec-name" data-line="${sk}" data-sec-id="${id}" value="${esc(pending.get(sk) ?? sec.nombre)}" maxlength="120" aria-label="Nombre de la sección" autocomplete="off"></h3>
          <span class="tiny muted tabular esq-count">${hechas}/${todas}</span>
          <button type="button" class="btn btn-ghost btn-icon btn-sm" data-esq-secmenu="${id}" aria-label="Más acciones de «${esc(sec.nombre)}»" aria-haspopup="menu">${icon('ellipsis', 'icon-sm')}</button>
        </header>` : (haySecs ? '<header class="esq-sec-head is-none"><h3 class="esq-sec-h esq-none-h">Sin sección</h3></header>' : '')}
        <div class="esq-sec-body" id="esqb-${uid}" ${open ? '' : 'hidden'}>
          <ul class="esq-lines" data-sec="${id}" data-ver="${ver}" aria-label="Tareas de ${sec ? esc(sec.nombre) : 'sin sección'}">${dFirst}${vis.map(tareaHTML).join('')}</ul>
          <div class="esq-row esq-add"><span class="esq-gap" aria-hidden="true"></span>${icon('plus', 'icon-sm esq-plus')}
            <input class="esq-input esq-text" data-line="${nk}" data-new="${id}" value="${esc(nueva)}" maxlength="2000" placeholder="Añadir tarea… (# Título = sección · pega varias líneas = esquema entero)" aria-label="Añadir una tarea${sec ? ` a «${esc(sec.nombre)}»` : ''}" autocomplete="off"></div>
          ${todas && !vis.length ? `<p class="tiny muted esq-hidden">${plural(todas - vis.length, 'tarea oculta', 'tareas ocultas')}</p>` : ''}
        </div></section>`;
    }
    // Lo de una versión: sus secciones con tareas (y las vacías que viven aquí) y, arriba, lo que no tiene sección
    function contenido(ver, tareas, primero) {
      const porSec = new Map([[0, []], ...secs.map((s) => [s.id, []])]);
      tareas.forEach((i) => porSec.get(secOf(i)).push(i));
      const conTareas = new Set(mias().map(secOf));
      const aqui = secs.filter((s) => porSec.get(s.id).length || enDraft(ver, s.id)
        || (!conTareas.has(s.id) && (casa.get(s.id) ?? primero) === ver));
      const sin = porSec.get(0);
      return (sin.length || !aqui.length || enDraft(ver, 0) ? bloque(null, sin, ver, aqui.length > 0) : '')
        + aqui.map((s) => bloque(s, porSec.get(s.id), ver, true)).join('');
    }

    function pintar() {
      if (!vivo || !el.isConnected) return;
      opts.onSecciones?.(secs);
      const act = document.activeElement;
      const foco = el.contains(act) && act.dataset?.line ? { key: act.dataset.line, a: act.selectionStart, b: act.selectionEnd } : null;
      const todas = mias(), bs = bloques(), primero = bs[0]?.key ?? '';
      const cuerpo = porVer ? bs.map((b) => {
        const tareas = todas.filter((i) => verDe(i) === b.key);
        if (!b.siempre && !tareas.length && !(draft && draft.ver === b.key)) return '';
        const hechas = tareas.filter((i) => i.done).length;
        return `<section class="esq-ver${b.cerrada ? ' is-closed' : ''}${b.id ? '' : ' is-none'}" data-ver="${b.key}" aria-labelledby="esqv-${b.key}">
          <header class="esq-ver-head">
            <button type="button" class="esq-ver-toggle" id="esqv-${b.key}" data-esq-ver="${b.key}" aria-expanded="${b.abierta}" aria-controls="esqvb-${b.key}">${icon('chevron-down', 'icon-sm chev')}
              <span class="esq-ver-name">${esc(b.nombre)}</span>${b.titulo ? `<span class="esq-ver-title">${esc(b.titulo)}</span>` : ''}</button>
            ${b.cerrada ? `<span class="tag">${icon('circle-check', 'icon-sm')}Cerrada</span>` : ''}
            <span class="grow"></span>
            <button type="button" class="btn btn-ghost btn-sm esq-ver-sec" data-esq-newsec="${b.key}" title="Sección nueva en ${esc(b.nombre)}">${icon('hash', 'icon-sm')}<span class="hide-mobile">Sección</span><span class="sr-only show-mobile">Sección nueva en ${esc(b.nombre)}</span></button>
            <span class="small tabular muted">${hechas}/${tareas.length}</span>
          </header>
          <div class="esq-ver-body" id="esqvb-${b.key}" ${b.abierta ? '' : 'hidden'}>${contenido(b.key, tareas, primero)}</div></section>`;
      }).join('') : contenido('', todas, '');
      el.innerHTML = `<div class="esq-tools row">
          <label class="switch-row tiny"><input type="checkbox" class="switch" data-esq-hide ${ocultar() ? 'checked' : ''}><span>Ocultar hechas</span></label>
          <span class="grow"></span>
          ${porVer ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-esq-newsec="">${icon('hash', 'icon-sm')}Sección</button>`}
        </div>
        <div class="esq${porVer ? ' is-por-version' : ''}" data-esquema>${cuerpo}</div>
        <p class="tiny muted esq-hint hide-mobile"><kbd>Intro</kbd> línea nueva · <kbd>Tab</kbd>/<kbd>Mayús</kbd>+<kbd>Tab</kbd> subtarea o no · <kbd>#</kbd> al empezar = sección · pegar varias líneas = esquema entero · <kbd>Alt</kbd>+<kbd>↑↓</kbd> mover · <kbd>Ctrl</kbd>+<kbd>Intro</kbd> hecha · ${icon('ellipsis', 'icon-sm')} llevarla a otro sitio</p>`;
      el.querySelectorAll('.esq-lines').forEach((ul) => Sortable.create(ul, {
        group: `esq-${qs}`, items: '.esq-task[data-id]', handle: '[data-drag-handle]', label: ul.getAttribute('aria-label'),
        id: (n) => Number(n.dataset.id), data: { sec: Number(ul.dataset.sec), ver: ul.dataset.ver },
        onDrop: async (ctx) => {
          const id = Number(ctx.id);
          await Items.move(id, { target: 'inbox', parent_id: null, before_id: ctx.beforeId ? Number(ctx.beforeId) : null, seccion_id: ctx.to.data.sec }).catch(() => {});
          if (porVer && ctx.to.data.ver !== ctx.from.data.ver) await cambiarVersion(id, ctx.to.data.ver);
        },
      }));
      if (foco) {
        const n = el.querySelector(`[data-line="${CSS.escape(foco.key)}"]`);
        if (n) { n.focus({ preventScroll: true }); try { n.setSelectionRange(foco.a, foco.b); } catch { /* */ } }
      }
    }
    const cambiarVersion = (id, ver) => Items.update(id, { version_id: idVer(ver) || 0 }).catch(() => {});

    /* ---------- Escribir ---------- */
    const inputs = () => [...el.querySelectorAll('.esq-input')].filter((n) => n.offsetParent);
    function focusLine(key, at = 'end') {
      const n = el.querySelector(`[data-line="${CSS.escape(key)}"]`);
      if (!n) return;
      n.focus();
      const p = at === 'end' ? n.value.length : 0;
      try { n.setSelectionRange(p, p); } catch { /* */ }
    }
    function vecino(n, d) {
      const all = inputs(), i = all.indexOf(n);
      return all[i + d] || null;
    }
    const secDe = (n) => Number(n.closest('[data-sec]')?.dataset.sec || 0);
    const verDeNodo = (n) => (porVer ? n.closest('[data-ver]')?.dataset.ver ?? '' : '');
    // La tarea (de primer nivel) que va después de `li` en su sección, para colocar algo justo antes
    function siguienteTarea(li) {
      let x = li?.nextElementSibling;
      while (x && !(x.matches('.esq-task[data-id]'))) x = x.nextElementSibling;
      return x ? Number(x.dataset.id) : null;
    }

    async function guardarTexto(n) {
      const key = n.dataset.line;
      if (!pending.has(key)) return;
      const v = n.value.trim();
      if (key.startsWith('t:')) {
        const it = Items.get(Number(n.dataset.id));
        if (!v) return;  // vacía: se borra con Retroceso, no al salir
        pending.delete(key);
        if (it && v !== first(it.text)) {
          const rest = it.text.includes('\n') ? it.text.slice(it.text.indexOf('\n')) : '';
          await Items.update(it.id, { text: v + rest }).catch(() => {});
        }
      } else if (key.startsWith('s:')) {
        const id = Number(n.dataset.secId), s = secs.find((x) => x.id === id);
        if (!v || !s) { if (!v && s) n.value = s.nombre; pending.delete(key); return; }
        pending.delete(key);
        if (v !== s.nombre) {
          try { Object.assign(s, await api(`/api/secciones/${id}`, { method: 'PATCH', body: { nombre: v } })); } catch { /* api avisa */ }
          if (el.querySelectorAll(`[data-sec-id="${id}"]`).length > 1) pintar();  // la misma sección en otra versión
        }
      }
    }

    function base(ver) {
      const vid = porVer ? idVer(ver) : (opts.proyecto_id ? opts.version?.() : null);
      return { type: 'tarea', ...donde, ...(vid ? { version_id: vid } : {}) };
    }

    // Crea lo escrito en una línea nueva (borrador o «Añadir tarea»); con «# …», una sección que parte la suya
    async function crearDesde(n) {
      const v = n.value.trim();
      if (!v) return false;
      const esD = n.dataset.line === 'd';
      const sec = esD && draft ? draft.sec : Number(n.dataset.new || 0);
      const ver = esD && draft ? draft.ver : verDeNodo(n);
      const parent = esD ? draft?.parent : null;
      const li = n.closest('li');
      if (/^#+\s*\S/.test(v) && !parent) {  // sección nueva
        const debajo = [];
        if (esD) { let x = li.nextElementSibling; while (x) { if (x.matches('.esq-task[data-id]')) debajo.push(Number(x.dataset.id)); x = x.nextElementSibling; } }
        const s = await nuevaSeccionApi(v.replace(/^#+\s*/, ''), sec, debajo, ver);
        if (!s) return false;
        pending.delete(n.dataset.line);
        draft = { sec: s.id, ver, after: 0, parent: null, text: '' };
        pintar();
        focusLine('d');
        return true;
      }
      const body = { ...base(ver), text: v };
      if (parent) {
        body.parent_id = parent;
        delete body.version_id;
        const nx = li?.nextElementSibling?.matches('.esq-sub[data-id]') ? Number(li.nextElementSibling.dataset.id) : null;
        if (nx) body.before_id = nx;
      } else {
        body.seccion_id = sec;
        const antes = esD ? siguienteTarea(li) : null;
        if (antes) body.before_id = antes; else body.al_final = true;
      }
      pending.delete(n.dataset.line);
      n.value = '';
      if (draft && esD) draft.text = '';
      let id;
      try { id = await Items.create(body); } catch { n.value = v; return false; }
      if (esD) { draft = { sec, ver, parent, after: id || 0, text: '' }; pintar(); focusLine('d'); }
      return true;
    }

    async function nuevaSeccionApi(nombre, despues, mover, ver) {
      let s;
      try { s = await api('/api/secciones', { method: 'POST', body: { nombre, ...donde, despues_de: despues, mover } }); } catch { return null; }
      if (porVer) casa.set(s.id, ver);
      await cargarSecs();
      if (mover?.length) await Items.load();
      return s;
    }

    /* Pegar varias líneas en una línea nueva: el esquema entero de una vez. «# Título» = sección; una línea sangrada
       (espacios, tabulador o «- » bajo una tarea) = subtarea de la de arriba; «- [ ]», «- [x]», «*», «1.» se limpian. */
    function leerEsquema(texto) {
      const out = [];
      texto.replace(/\r/g, '').split('\n').forEach((raw) => {
        if (!raw.trim()) return;
        const sangria = (raw.match(/^[ \t]*/)[0].replace(/\t/g, '    ')).length;
        let t = raw.trim();
        if (/^#+\s*\S/.test(t)) { out.push({ tipo: 'sec', texto: t.replace(/^#+\s*/, '') }); return; }
        const hecha = /^[-*+]\s*\[[xX]\]/.test(t);
        t = t.replace(/^([-*+]|\d+[.)])\s+/, '').replace(/^\[[ xX]\]\s*/, '').trim();
        if (t) out.push({ tipo: sangria >= 2 ? 'sub' : 'tarea', texto: t.slice(0, 2000), hecha });
      });
      return out;
    }
    async function pegarEsquema(n, texto) {
      const lineas = leerEsquema(texto);
      if (!lineas.length) return;
      const esD = n.dataset.line === 'd';
      let sec = esD && draft ? draft.sec : Number(n.dataset.new || 0);
      const ver = esD && draft ? draft.ver : verDeNodo(n);
      let padre = esD && draft?.parent ? draft.parent : null, ultima = padre;
      let n2 = 0;
      for (const l of lineas) {
        if (l.tipo === 'sec') {
          const s = await nuevaSeccionApi(l.texto, sec, [], ver);
          if (s) { sec = s.id; ultima = null; padre = null; }
          continue;
        }
        const body = { ...base(ver), text: l.texto };
        if (l.tipo === 'sub' && ultima) { body.parent_id = ultima; delete body.version_id; } else { body.seccion_id = sec; body.al_final = true; }
        let id;
        try { id = await Items.create(body); } catch { break; }
        n2 += 1;
        if (l.hecha && id) await Items.setDone(id, true).catch(() => {});
        if (!body.parent_id) ultima = id;
      }
      pending.delete(n.dataset.line);
      draft = null;
      pintar();
      toast(`${plural(n2, 'tarea')} del esquema pegado`, { type: 'success', duration: 2200 });
    }

    async function sangrar(n) {
      const li = n.closest('li');
      if (n.dataset.line === 'd' || n.dataset.new != null) {  // línea nueva → subtarea de la de arriba
        if (draft?.parent) return;
        let prev = n.dataset.new != null ? [...n.closest('.esq-sec-body').querySelectorAll('.esq-lines > .esq-task[data-id]')].pop() : li.previousElementSibling;
        while (prev && !prev.matches('.esq-task[data-id]')) prev = prev.previousElementSibling;
        if (!prev) return;
        const kids = Items.children(Number(prev.dataset.id));
        draft = { sec: secDe(n), ver: verDeNodo(n), parent: Number(prev.dataset.id), after: kids.length ? kids[kids.length - 1].id : 0, text: n.value };
        if (n.dataset.new != null) { pending.delete(n.dataset.line); n.value = ''; }
        pintar();
        focusLine('d');
        return;
      }
      if (!li.matches('.esq-task')) return;  // ya es subtarea: hay un solo nivel
      let prev = li.previousElementSibling;
      while (prev && !prev.matches('.esq-task[data-id]')) prev = prev.previousElementSibling;
      if (!prev) { toast('No hay ninguna tarea encima en esta sección', { type: 'info', duration: 1800 }); return; }
      await guardarTexto(n);
      await hacerSubtarea(Number(li.dataset.id), Number(prev.dataset.id));
    }
    async function hacerSubtarea(id, padre) {
      if (Items.children(id).length) { toast('Tiene subtareas: no puede pasar a ser subtarea de otra', { type: 'info' }); return; }
      await Items.move(id, { target: 'inbox', parent_id: padre }).catch(() => {});
      focusLine(`t:${id}`);
    }

    async function desangrar(n) {
      if (n.dataset.line === 'd') {
        if (!draft?.parent) return;
        draft = { sec: draft.sec, ver: draft.ver, parent: null, after: draft.parent, text: n.value };
        pintar();
        focusLine('d');
        return;
      }
      const li = n.closest('li');
      if (!li.matches('.esq-sub')) return;
      await guardarTexto(n);
      await sacar(Number(li.dataset.id));
    }
    // La subtarea vuelve a ser tarea, justo debajo de la que era su padre (misma sección y versión)
    async function sacar(id) {
      const padreLi = el.querySelector(`.esq-sub[data-id="${id}"]`)?.closest('.esq-task[data-id]');
      const padre = Items.get(Items.get(id)?.parent_id);
      const sec = padreLi ? secDe(padreLi) : (padre ? secOf(padre) : 0), antes = padreLi ? siguienteTarea(padreLi) : null;
      await Items.move(id, { target: 'inbox', parent_id: null, before_id: antes, seccion_id: sec }).catch(() => {});
      if (porVer && padre) await Items.update(id, { version_id: padre.version_id || 0 }).catch(() => {});
      focusLine(`t:${id}`);
    }

    // Alt+↑/↓: la tarea sube o baja; en el borde de su sección pasa a la de al lado (también de otra versión)
    async function mover(n, d) {
      const li = n.closest('.esq-task[data-id]');
      if (!li || n.closest('.esq-sub')) return;
      const id = Number(li.dataset.id);
      const ul = li.parentElement;
      const misma = [...ul.querySelectorAll(':scope > .esq-task[data-id]')], j = misma.indexOf(li);
      const sec = Number(ul.dataset.sec);
      await guardarTexto(n);
      if (d < 0 && j > 0) await Items.move(id, { target: 'inbox', parent_id: null, before_id: Number(misma[j - 1].dataset.id), seccion_id: sec });
      else if (d > 0 && j < misma.length - 1) await Items.move(id, { target: 'inbox', parent_id: null, before_id: siguienteTarea(misma[j + 1]), seccion_id: sec });
      else {  // al hueco de al lado (al final si sube, al principio si baja)
        const huecos = [...el.querySelectorAll('.esq-lines')];
        const otro = huecos[huecos.indexOf(ul) + d];
        if (!otro) return;
        const primera = otro.querySelector(':scope > .esq-task[data-id]');
        const s2 = Number(otro.dataset.sec);
        await Items.move(id, { target: 'inbox', parent_id: null, before_id: d > 0 && primera ? Number(primera.dataset.id) : null, seccion_id: s2 });
        if (porVer && otro.dataset.ver !== ul.dataset.ver) await cambiarVersion(id, otro.dataset.ver);
        if (plegadas()[s2]) Prefs.set(FOLD, { ...plegadas(), [s2]: false });
      }
      focusLine(`t:${id}`);
    }

    async function borrarLinea(n) {
      const prev = vecino(n, -1);
      if (n.dataset.line === 'd') { draft = null; pintar(); if (prev) focusLine(prev.dataset.line); return; }
      if (n.dataset.line.startsWith('t:')) {
        const id = Number(n.dataset.id);
        pending.delete(n.dataset.line);
        if (prev) focusLine(prev.dataset.line);
        await Items.remove(id, { label: 'Tarea borrada' }).catch(() => {});
        return;
      }
      if (n.dataset.line.startsWith('s:')) borrarSeccion(Number(n.dataset.secId));
    }

    async function borrarSeccion(id) {
      const s = secs.find((x) => x.id === id);
      if (!s) return;
      let r;
      try { r = await api(`/api/secciones/${id}`, { method: 'DELETE' }); } catch { return; }
      secs = secs.filter((x) => x.id !== id);
      await Items.load();
      pintar();
      toast(`Sección «${s.nombre}» borrada${r.tareas ? `: ${plural(r.tareas, 'tarea')} sin sección` : ''}`, {
        action: { label: 'Deshacer', onClick: async () => { await api(`/api/trash/brain/${r.undo_token}/restore`, { method: 'POST' }); await cargarSecs(); await Items.load(); pintar(); } },
      });
    }

    async function nuevaSeccion(ver) {
      const s = await nuevaSeccionApi('Sección nueva', null, [], ver);
      if (!s) return;
      if (porVer) opts.alPlegar?.(ver, true);
      pintar();
      const n = el.querySelector(`[data-line="${CSS.escape(`s:${ver}:${s.id}`)}"]`);
      n?.scrollIntoView({ block: 'nearest' });
      n?.focus();
      n?.select();
    }

    function menuSeccion(btn, id) {
      const i = secs.findIndex((x) => x.id === id);
      const cambiar = async (d) => {
        const ids = secs.map((x) => x.id);
        [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
        try { secs = (await api('/api/secciones/orden', { method: 'POST', body: { ids } })).secciones; } catch { return; }
        pintar();
      };
      openMenu(btn, [
        { label: 'Subir', icon: 'arrow-up', disabled: i === 0, onClick: () => cambiar(-1) },
        { label: 'Bajar', icon: 'arrow-down', disabled: i === secs.length - 1, onClick: () => cambiar(1) },
        { separator: true },
        { label: 'Borrar la sección (las tareas se quedan)', icon: 'trash-2', danger: true, onClick: () => borrarSeccion(id) },
      ]);
    }

    // ⋯ de una tarea: colocarla sin arrastrar (sección, versión, subtarea de otra o sacarla)
    function menuTarea(btn, id) {
      const it = Items.get(id);
      if (!it) return;
      if (it.parent_id) {
        openMenu(btn, [
          { label: 'Sacarla: que sea una tarea (Mayús+Tab)', icon: 'arrow-left', onClick: () => sacar(id) },
          { label: 'Llevarla a otra tarea…', icon: 'corner-down-right', onClick: () => elegirPadre(btn, id) },
        ]);
        return;
      }
      openMenu(btn, [
        { label: 'Llevar a la sección…', icon: 'hash', onClick: () => elegirSeccion(btn, id) },
        ...(porVer ? [{ label: 'Llevar a la versión…', icon: 'milestone', onClick: () => elegirVersion(btn, id) }] : []),
        { label: 'Hacerla subtarea de…', icon: 'corner-down-right', onClick: () => elegirPadre(btn, id) },
      ]);
    }
    function elegirSeccion(btn, id) {
      const it = Items.get(id), cur = secOf(it);
      openMenu(btn, [{ id: 0, nombre: 'Sin sección' }, ...secs].map((s) => ({ label: s.nombre, checked: s.id === cur,
        onClick: async () => { if (s.id !== cur) { await Items.move(id, { target: 'inbox', parent_id: null, before_id: null, seccion_id: s.id }).catch(() => {}); focusLine(`t:${id}`); } } })));
    }
    function elegirVersion(btn, id) {
      const cur = verDe(Items.get(id));
      openMenu(btn, bloques().map((b) => ({ label: b.titulo ? `${b.nombre} · ${b.titulo}` : b.nombre, checked: b.key === cur,
        onClick: async () => { if (b.key !== cur) { opts.alPlegar?.(b.key, true); await cambiarVersion(id, b.key); focusLine(`t:${id}`); } } })));
    }
    function elegirPadre(btn, id) {
      const it = Items.get(id);
      const ver = verDe(it.parent_id ? Items.get(it.parent_id) : it);
      const cands = mias().filter((x) => x.id !== id && x.id !== it.parent_id && !x.done && verDe(x) === ver);
      if (!cands.length) { toast('No hay otra tarea pendiente en esta versión', { type: 'info' }); return; }
      openMenu(btn, cands.slice(0, 30).map((x) => ({ label: first(x.text).slice(0, 60), icon: 'square',
        onClick: () => (it.parent_id ? Items.move(id, { target: 'inbox', parent_id: x.id }).catch(() => {}) : hacerSubtarea(id, x.id)) })));
    }

    /* ---------- Eventos ---------- */
    el.addEventListener('input', (e) => {
      const n = e.target.closest('.esq-input');
      if (!n) return;
      pending.set(n.dataset.line, n.value);
      if (n.dataset.line === 'd' && draft) draft.text = n.value;
      n.classList.toggle('is-heading', /^#+\s/.test(n.value) && !(n.dataset.line === 'd' && draft?.parent));
    });
    el.addEventListener('paste', (e) => {
      const n = e.target.closest('.esq-input');
      if (!n || !(n.dataset.line === 'd' || n.dataset.line.startsWith('n:'))) return;
      const texto = e.clipboardData?.getData('text/plain') || '';
      if (!texto.trim().includes('\n')) return;  // una sola línea: se pega como siempre
      e.preventDefault();
      pegarEsquema(n, texto);
    });
    el.addEventListener('focusout', (e) => {
      const n = e.target.closest('.esq-input');
      if (!n) return;
      if (n.dataset.line.startsWith('t:') || n.dataset.line.startsWith('s:')) guardarTexto(n);
      // un borrador vacío se va al salir de él (no si el foco va a otra línea que lo necesita)
      if (n.dataset.line === 'd' && !n.value.trim()) setTimeout(() => { if (draft && document.activeElement?.dataset?.line !== 'd' && el.isConnected) { draft = null; pintar(); } }, 120);
    });
    el.addEventListener('keydown', async (e) => {
      const n = e.target.closest('.esq-input');
      if (!n || e.isComposing) return;
      const key = n.dataset.line;
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && key.startsWith('t:')) {
        e.preventDefault();
        const it = Items.get(Number(n.dataset.id));
        if (it) Items.setDone(it.id, !it.done);
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        if (key === 'd' || key.startsWith('n:')) {
          if (!n.value.trim() && key === 'd') { if (draft?.parent) desangrar(n); else { draft = null; pintar(); } return; }
          await crearDesde(n);
          return;
        }
        if (key.startsWith('s:')) { await guardarTexto(n); draft = { sec: Number(n.dataset.secId), ver: verDeNodo(n), after: 0, parent: null, text: '' }; pintar(); focusLine('d'); return; }
        await guardarTexto(n);
        const li = n.closest('li'), sub = li.matches('.esq-sub');
        draft = sub ? { sec: secDe(li), ver: verDeNodo(li), parent: Number(li.closest('.esq-task[data-id]').dataset.id), after: Number(li.dataset.id), text: '' }
          : { sec: secDe(li), ver: verDeNodo(li), parent: null, after: Number(li.dataset.id), text: '' };
        pintar();
        focusLine('d');
        return;
      }
      if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && (key.startsWith('t:') || key === 'd' || key.startsWith('n:'))) {
        if (e.shiftKey ? !(key === 'd' ? draft?.parent : n.closest('.esq-sub')) : (key.startsWith('t:') && n.closest('.esq-sub'))) return;  // sin nada que hacer: el Tab de siempre
        e.preventDefault();
        if (e.shiftKey) desangrar(n); else sangrar(n);
        return;
      }
      if (e.key === 'Backspace' && !n.value && n.selectionStart === 0 && !key.startsWith('n:')) { e.preventDefault(); borrarLinea(n); return; }
      if (e.key === 'Escape' && key === 'd') { e.preventDefault(); e.stopPropagation(); const prev = vecino(n, -1); draft = null; pintar(); if (prev) focusLine(prev.dataset.line); return; }
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && e.altKey) { e.preventDefault(); mover(n, e.key === 'ArrowUp' ? -1 : 1); return; }
      if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
        const v = vecino(n, e.key === 'ArrowUp' ? -1 : 1);
        if (v) { e.preventDefault(); v.focus(); const p = Math.min(n.selectionStart ?? 0, v.value.length); try { v.setSelectionRange(p, p); } catch { /* */ } }
      }
    });
    el.addEventListener('change', (e) => {
      const cb = e.target.closest('[data-esq-done]');
      if (cb) { Items.setDone(Number(cb.dataset.esqDone), cb.checked); return; }
      if (e.target.closest('[data-esq-hide]')) { Prefs.set(HIDE, e.target.checked); pintar(); }
    });
    el.addEventListener('click', (e) => {
      const f = e.target.closest('[data-esq-fold]');
      if (f) {
        const id = Number(f.dataset.esqFold), open = f.getAttribute('aria-expanded') !== 'true';
        Prefs.set(FOLD, { ...plegadas(), [id]: !open });
        el.querySelectorAll(`[data-esq-fold="${id}"]`).forEach((b) => {  // la misma sección en otras versiones, igual
          b.setAttribute('aria-expanded', String(open));
          el.querySelector(`#${CSS.escape(b.getAttribute('aria-controls'))}`).hidden = !open;
        });
        return;
      }
      const v = e.target.closest('[data-esq-ver]');
      if (v) {
        const open = v.getAttribute('aria-expanded') !== 'true';
        opts.alPlegar?.(v.dataset.esqVer, open);
        v.setAttribute('aria-expanded', String(open));
        el.querySelector(`#${CSS.escape(v.getAttribute('aria-controls'))}`).hidden = !open;
        return;
      }
      const ns = e.target.closest('[data-esq-newsec]');
      if (ns) { nuevaSeccion(ns.dataset.esqNewsec); return; }
      const m = e.target.closest('[data-esq-secmenu]');
      if (m) { menuSeccion(m, Number(m.dataset.esqSecmenu)); return; }
      const tm = e.target.closest('[data-esq-menu]');
      if (tm) { menuTarea(tm, Number(tm.dataset.esqMenu)); return; }
      const o = e.target.closest('[data-esq-open]');
      if (o) opts.onOpen?.(Number(o.dataset.esqOpen));
    });

    const alCambiar = () => { if (!el.isConnected) { destruir(); return; } pintar(); };
    document.addEventListener('items:changed', alCambiar);
    function destruir() { vivo = false; document.removeEventListener('items:changed', alCambiar); }

    el.innerHTML = '<p class="small muted">Cargando…</p>';
    Promise.all([cargarSecs(), Items.ready()]).then(pintar).catch(() => {});
    return { repintar: pintar, destruir, secciones: () => secs };
  }

  return { mount };
})();
