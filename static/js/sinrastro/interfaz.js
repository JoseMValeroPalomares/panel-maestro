// SinRastro en el panel (Herramientas → SinRastro): la interfaz del proyecto original (~/Projects/nometadatos,
// src/ui.js + src/view.js) con el diseño del panel. La carga static/js/sinrastro.js con `montar(root)`.
// Imágenes, PDF y Office se limpian aquí, en workers (workers/pool.js); audio y vídeo, en el servidor
// (modules/media.js → app/sinrastro.py). Los datos de los archivos (nombres, metadatos, prompts) nunca pasan por
// innerHTML: todo va con textContent (`h`).

import { detectFormat, ACCEPT } from './core/formats.js';
import { ErrorCode } from './core/errors.js';
import { GROUPS } from './core/metadata.js';
import { formatBytes, formatDelta } from './core/utils.js';
import { AI_KIND_LABEL } from './modules/ai.js';
import { analyzeInWorker, cleanInWorker, zipInWorker } from './workers/pool.js';

const W = window;
const DEFAULTS = {
  imageMethod: 'canvas', quality: 0.95, respectOrientation: true, keepIcc: false,
  removeComments: true, acceptRevisions: false, cleanEmbeddedImages: true, maxSizeMB: 250,
};
const PREF = 'sinrastro.opciones';
const PESTANAS = [['general', 'Limpiador general', 'eraser'], ['ai', 'Metadatos de IA', 'sparkles']];

/* ---------- DOM seguro ---------- */
function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
// Iconos del panel (Lucide, static/icons.svg): el HTML sale de ui.js, nunca lleva datos del archivo
function ic(nombre, cls = 'icon-sm') {
  const t = document.createElement('template');
  t.innerHTML = W.icon(nombre, cls);
  return t.content.firstElementChild || document.createTextNode('');
}
const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/* ---------- Textos ---------- */
const STATUS_LABEL = { analyzing: 'Analizando…', pending: 'Pendiente', processing: 'Limpiando…', clean: 'Limpio', error: 'Error', unsupported: 'No soportado' };
const ERROR_TITLE = {
  UNSUPPORTED: 'Formato no soportado', TOO_LARGE: 'Archivo demasiado grande', CORRUPT: 'Archivo dañado o no válido',
  ENCRYPTED: 'Archivo protegido', DECODE: 'El navegador no puede abrir esta imagen', INTERNAL: 'Error inesperado',
};
const ERROR_HINT = {
  CORRUPT: 'Comprueba que se abre bien en su programa habitual; si es así, vuelve a guardarlo o exportarlo e inténtalo de nuevo.',
  ENCRYPTED: 'Quita la contraseña desde el programa que lo creó (Guardar como… sin protección) y vuelve a añadirlo.',
  INTERNAL: 'Pulsa «Limpiar» para reintentarlo. Si se repite, recarga la página; con archivos muy grandes, cierra otras pestañas.',
};
const ICONO_TIPO = { image: 'image', pdf: 'file-text', office: 'file', media: 'film', unsupported: 'file-x' };
const PREVIEWABLE = new Set(['jpeg', 'png', 'webp', 'gif', 'avif', 'bmp']);

export function montar(root) {
  let options = { ...DEFAULTS, ...(W.Prefs?.get(PREF, {}) || {}) };
  const entries = new Map();
  let seq = 0;
  let activa = location.hash === '#ia' ? 'ai' : 'general';
  const vivos = [];  // quitar al desmontar
  const escucha = (obj, ev, fn, o) => { obj.addEventListener(ev, fn, o); vivos.push(() => obj.removeEventListener(ev, fn, o)); };

  /* ---------- Esqueleto ---------- */
  const anuncio = h('p', { class: 'sr-only', 'aria-live': 'polite' });
  const announce = (msg) => { anuncio.textContent = ''; setTimeout(() => { anuncio.textContent = msg; }, 40); };
  const input = h('input', { type: 'file', multiple: true, hidden: true, accept: ACCEPT });
  const pestanas = h('div', { class: 'segmented sr-tabs', role: 'tablist', 'aria-label': 'Modo de SinRastro' },
    PESTANAS.map(([k, l, i]) => h('button', { type: 'button', role: 'tab', id: `sr-tab-${k}`, 'aria-controls': `sr-panel-${k}`, 'aria-selected': String(k === activa), tabindex: k === activa ? '0' : '-1', 'data-tab': k }, ic(i), h('span', {}, l))));
  const paneles = {};
  for (const [k] of PESTANAS) {
    const ia = k === 'ai';
    paneles[k] = h('section', { class: 'sr-panel', id: `sr-panel-${k}`, role: 'tabpanel', 'aria-labelledby': `sr-tab-${k}`, hidden: k !== activa },
      h('div', { class: 'sr-drop', 'data-drop': k },
        h('span', { class: 'sr-drop-ic', 'aria-hidden': 'true' }, ic(ia ? 'sparkles' : 'upload', 'icon')),
        h('div', { class: 'sr-drop-txt' },
          h('p', { class: 'sr-drop-t' }, ia ? 'Suelta imágenes o documentos hechos con IA' : 'Suelta aquí fotos, PDF, documentos, audio o vídeo'),
          h('p', { class: 'small muted' }, ia
            ? 'Encuentra prompts, flujos de ComfyUI, credenciales C2PA y la marca «creado por IA», te los enseña y los quita.'
            : 'JPG, PNG, WebP, GIF, HEIC*, TIFF* · PDF · DOCX, XLSX, PPTX · MP3, MP4, MOV, M4A, MKV, WebM, FLAC, WAV…')),
        h('button', { type: 'button', class: 'btn btn-primary', 'data-pick': k }, ic('plus'), 'Elegir archivos')),
      h('div', { class: 'sr-barra', 'data-toolbar': k, hidden: true },
        h('p', { class: 'sr-resumen small muted tabular', 'data-summary': k, 'aria-live': 'polite' }),
        h('div', { class: 'sr-barra-acc' },
          h('button', { type: 'button', class: 'btn btn-primary btn-sm', 'data-bulk': 'clean' }, ic(ia ? 'sparkles' : 'eraser'), ia ? 'Quitar todo lo de IA' : 'Limpiar todo'),
          h('button', { type: 'button', class: 'btn btn-sm', 'data-bulk': 'zip' }, ic('download'), 'Descargar todo (ZIP)'),
          ia ? h('button', { type: 'button', class: 'btn btn-sm', 'data-bulk': 'report' }, ic('file-json'), 'Informe') : null,
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'data-bulk': 'clear' }, 'Vaciar'))),
      h('ul', { class: 'sr-lista', 'data-list': k, 'aria-label': ia ? 'Archivos con metadatos de IA' : 'Archivos del limpiador' }));
  }
  const pie = h('p', { class: 'sr-pie small muted' }, ic('shield-check'),
    h('span', {}, 'Imágenes, PDF y Office se limpian en este navegador. Audio y vídeo pasan por el servidor del panel (su ffmpeg) y no se guarda nada. Las marcas de agua invisibles en los píxeles (SynthID y similares) no se detectan ni se quitan.'));
  const opcionesBtn = h('button', { type: 'button', class: 'btn btn-ghost', 'data-opciones': '', 'aria-label': 'Opciones' }, ic('sliders-horizontal'), h('span', { class: 'hide-mobile' }, 'Opciones'));
  const velo = h('div', { class: 'sr-velo', hidden: true, 'aria-hidden': 'true' }, h('p', {}, ic('upload', 'icon'), h('span', {})));
  root.replaceChildren(h('div', { class: 'sr' }, ...Object.values(paneles), pie, input, anuncio), velo);
  W.Herramientas?.barra(pestanas);
  W.Herramientas?.acciones(opcionesBtn);

  /* ---------- Pestañas ---------- */
  function elegir(tab, foco = false) {
    activa = tab;
    for (const b of pestanas.querySelectorAll('[role=tab]')) {
      const on = b.dataset.tab === tab;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && foco) b.focus();
    }
    for (const [k, p] of Object.entries(paneles)) p.hidden = k !== tab;
    try { history.replaceState(history.state, '', tab === 'ai' ? '#ia' : location.pathname); } catch { /* nada */ }
  }
  pestanas.addEventListener('click', (e) => { const b = e.target.closest('[role=tab]'); if (b) elegir(b.dataset.tab); });
  pestanas.addEventListener('keydown', (e) => {
    const i = PESTANAS.findIndex(([k]) => k === activa);
    const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: PESTANAS.length - 1 }[e.key];
    if (n === undefined) return;
    e.preventDefault();
    elegir(PESTANAS[(n + PESTANAS.length) % PESTANAS.length][0], true);
  });

  /* ---------- Opciones ---------- */
  function guardarOpciones() { W.Prefs?.set(PREF, options); }
  function dialogoOpciones() {
    const dlg = h('dialog', { class: 'modal modal-md sr-opciones', 'aria-labelledby': 'srOpcT' });
    const radio = (v, t, d) => h('label', { class: 'sr-radio' }, h('input', { type: 'radio', name: 'imageMethod', value: v, checked: options.imageMethod === v }),
      h('span', {}, h('strong', {}, t), h('span', { class: 'small muted' }, d)));
    const check = (name, t, d) => h('label', { class: 'sr-check' }, h('input', { type: 'checkbox', role: 'switch', class: 'switch', name, checked: !!options[name] }),
      h('span', {}, t, d ? h('span', { class: 'small muted' }, ` ${d}`) : null));
    const calidad = h('output', { class: 'tabular' }, `${Math.round(options.quality * 100)} %`);
    const form = h('form', { method: 'dialog' },
      h('div', { class: 'modal-header' }, h('h2', { id: 'srOpcT' }, 'Opciones de limpieza')),
      h('div', { class: 'modal-body sr-opc' },
        h('fieldset', {}, h('legend', { class: 'field-label' }, 'Imágenes'),
          h('div', { class: 'sr-radios', role: 'radiogroup', 'aria-label': 'Método para las imágenes' },
            radio('canvas', 'Volver a dibujar', 'Una imagen nueva desde los píxeles: la limpieza más completa (recomprime).'),
            radio('lossless', 'Sin pérdida', 'Quita los bloques de metadatos sin recomprimir (JPG, PNG, WebP, GIF).')),
          h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Calidad JPEG/WebP: ', calidad),
            h('input', { type: 'range', name: 'quality', min: '50', max: '100', step: '1', value: String(Math.round(options.quality * 100)) })),
          check('respectOrientation', 'Respetar la orientación EXIF antes de borrarla'),
          check('keepIcc', 'Conservar el perfil de color ICC', '(solo sin pérdida)')),
        h('fieldset', {}, h('legend', { class: 'field-label' }, 'Documentos de Office'),
          check('removeComments', 'Quitar los comentarios', '(en XLSX se anonimiza el autor)'),
          check('acceptRevisions', 'Aceptar los cambios con seguimiento', '(borra el historial de revisiones)'),
          check('cleanEmbeddedImages', 'Limpiar EXIF y GPS de las imágenes incrustadas')),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Tamaño máximo por archivo (MB)'),
          h('input', { class: 'input', type: 'number', name: 'maxSizeMB', min: '1', max: '2000', step: '1', inputmode: 'numeric', value: String(options.maxSizeMB) }),
          h('span', { class: 'field-hint' }, 'Imágenes y documentos se cargan en memoria; audio y vídeo admiten hasta 2 GB.'))),
      h('div', { class: 'modal-footer' }, h('button', { type: 'submit', class: 'btn btn-primary' }, 'Hecho')));
    dlg.append(form);
    const sync = () => {
      const icc = form.elements.keepIcc;
      icc.disabled = options.imageMethod !== 'lossless';
      icc.closest('label').classList.toggle('is-disabled', icc.disabled);
    };
    form.addEventListener('input', (e) => {
      const el = e.target;
      if (el.name === 'imageMethod') options.imageMethod = el.value;
      else if (el.name === 'quality') { options.quality = Number(el.value) / 100; calidad.textContent = `${el.value} %`; }
      else if (el.name === 'maxSizeMB') { const v = Math.round(Number(el.value)); if (v >= 1 && v <= 2000) options.maxSizeMB = v; }
      else if (el.type === 'checkbox') options[el.name] = el.checked;
      guardarOpciones();
      sync();
    });
    sync();
    document.body.append(dlg);
    W.wireAllDialogs?.(document.body);
    W.openModal(dlg, { onClose: () => dlg.remove() });
  }
  opcionesBtn.addEventListener('click', dialogoOpciones);

  /* ---------- Tarjetas ---------- */
  const listFor = (tab) => paneles[tab].querySelector('[data-list]');
  function thumb(entry) {
    const kind = entry.fmt?.kind || 'unsupported';
    if (entry.previewUrl && PREVIEWABLE.has(entry.fmt?.format)) {
      const img = h('img', { src: entry.previewUrl, alt: '', loading: 'lazy', decoding: 'async', width: 52, height: 52 });
      img.addEventListener('error', () => img.replaceWith(ic('image', 'icon')), { once: true });
      return h('div', { class: 'sr-thumb' }, img);
    }
    return h('div', { class: `sr-thumb sr-thumb-${kind}` }, ic(ICONO_TIPO[kind] || 'file', 'icon'));
  }
  function sizeLine(entry) {
    const line = h('p', { class: 'sr-sub small muted tabular' }, `${entry.fmt?.label || 'Archivo'} · ${formatBytes(entry.file.size)}`);
    if (entry.result) {
      const d = formatDelta(entry.file.size, entry.result.blob.size);
      line.append(' → ', h('span', { class: 'sr-despues' }, formatBytes(entry.result.blob.size)), d ? ` (${d})` : '');
    }
    return line;
  }
  const badge = (texto, tipo, i) => h('span', { class: `sr-badge sr-badge-${tipo}` }, i ? ic(i, 'icon-xs') : null, texto);
  function statusPill(entry) {
    const label = entry.status === 'processing' && entry.progress > 0 ? `Limpiando ${Math.round(entry.progress * 100)} %` : entry.statusText || STATUS_LABEL[entry.status];
    return h('span', { class: `sr-estado is-${entry.status}` }, h('span', { class: 'sr-estado-punto', 'aria-hidden': 'true' }), label);
  }
  function errorBox(entry) {
    if (!entry.error) return null;
    const suave = entry.status === 'unsupported';
    return h('div', { class: `sr-aviso ${suave ? 'is-suave' : 'is-mal'}`, role: suave ? null : 'alert' },
      ic(suave ? 'file-x' : 'triangle-alert', 'icon'),
      h('div', {}, h('p', { class: 'sr-aviso-t' }, ERROR_TITLE[entry.error.code] || 'Error'), h('p', {}, entry.error.message),
        ERROR_HINT[entry.error.code] ? h('p', { class: 'muted' }, ERROR_HINT[entry.error.code]) : null));
  }
  function exposicion(a, limpio) {
    if (!a || (!a.flags.gps && !a.flags.personal)) return null;
    const lineas = [];
    if (a.flags.gps) {
      const p = h('p', {}, ic('map-pin', 'icon-xs'), h('strong', {}, 'Ubicación GPS: '));
      if (a.gps) {
        p.append(`${a.gps.lat.toFixed(5)}, ${a.gps.lon.toFixed(5)} `,
          h('a', { href: `https://www.openstreetmap.org/?mlat=${a.gps.lat}&mlon=${a.gps.lon}#map=16/${a.gps.lat}/${a.gps.lon}`, target: '_blank', rel: 'noopener noreferrer' },
            'ver en el mapa', h('span', { class: 'sr-only' }, ' (se abre OpenStreetMap, una web externa)')));
      } else p.append('el archivo dice dónde se creó.');
      lineas.push(p);
    }
    if (a.flags.personal) {
      const labels = [...new Set(a.items.filter((i) => i.sensitive && i.group !== 'ubicacion').map((i) => i.label))];
      lineas.push(h('p', {}, ic('user', 'icon-xs'), h('strong', {}, 'Datos personales: '), labels.slice(0, 8).join(', ') + (labels.length > 8 ? '…' : '')));
    }
    return h('div', { class: `sr-aviso ${limpio ? 'is-bien' : 'is-mal'}`, role: 'note' }, ic(limpio ? 'circle-check' : 'triangle-alert', 'icon'),
      h('div', {}, h('p', { class: 'sr-aviso-t' }, limpio ? 'El original revelaba esto; la copia limpia ya no' : 'Este archivo revela información sensible'), ...lineas));
  }
  function comparativa(entry) {
    const before = entry.before?.items || [];
    const after = entry.after?.items || null;
    if (!before.length && !after?.length) return h('p', { class: 'sr-nada small' }, ic('check', 'icon-xs'), 'No hay metadatos reconocibles.');
    const afterMap = new Map((after || []).map((i) => [i.label, i]));
    const tbody = h('tbody');
    const all = [...before, ...(after || []).filter((a) => !before.some((b) => b.label === a.label))];
    for (const [g, titulo] of Object.entries(GROUPS)) {
      const rows = all.filter((i) => i.group === g);
      if (!rows.length) continue;
      tbody.append(h('tr', { class: 'sr-grupo' }, h('th', { scope: 'rowgroup', colspan: after ? 3 : 2 }, titulo)));
      for (const it of rows) {
        const antes = before.find((b) => b.label === it.label);
        const a = afterMap.get(it.label);
        tbody.append(h('tr', { class: it.sensitive ? 'is-sensible' : null },
          h('th', { scope: 'row' }, it.sensitive ? h('span', { class: 'sr-punto', title: 'Dato sensible' }, h('span', { class: 'sr-only' }, 'Dato sensible: ')) : null, it.label),
          h('td', { class: 'sr-val' }, antes ? antes.value : '—'),
          after ? h('td', { class: a ? 'sr-val is-queda' : 'sr-quitado' }, a ? a.value : h('span', {}, ic('check', 'icon-xs'), 'Quitado')) : null));
      }
    }
    return h('div', { class: 'table-wrap sr-tabla', tabindex: '0', role: 'region', 'aria-label': 'Metadatos antes y después' },
      h('table', { class: 'table' }, h('caption', { class: 'sr-only' }, `Metadatos de ${entry.file.name}`),
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, 'Campo'), h('th', { scope: 'col' }, 'Antes'), after ? h('th', { scope: 'col' }, 'Después') : null)), tbody));
  }
  const bloques = (titulo, bs) => (bs ? h('div', { class: 'sr-bloques' }, h('p', { class: 'field-label' }, titulo),
    bs.length ? h('ul', { class: 'sr-chips' }, bs.map((b) => h('li', { class: 'tag' }, b.name, b.size ? h('span', { class: 'muted' }, ` ${formatBytes(b.size)}`) : null))) : h('p', { class: 'small muted' }, 'Ninguno')) : null);
  const notas = (entry) => (entry.result?.notes?.length ? h('div', { class: 'sr-notas' }, h('p', { class: 'field-label' }, 'Qué se ha hecho'), h('ul', {}, entry.result.notes.map((n) => h('li', {}, n)))) : null);

  function detallesGeneral(entry) {
    const box = h('div', { class: 'sr-detalles', id: `sr-det-${entry.id}` });
    box.append(...[errorBox(entry), exposicion(entry.before, !!entry.after)].filter(Boolean));
    if (entry.before) {
      box.append(h('h3', { class: 'sr-h3' }, entry.after ? 'Antes y después' : 'Metadatos encontrados'), comparativa(entry));
      if (entry.before.blocks?.length || entry.after?.blocks?.length) {
        box.append(h('div', { class: 'sr-bloques-g' }, bloques('Bloques de metadatos (antes)', entry.before.blocks), entry.after ? bloques('Bloques de metadatos (después)', entry.after.blocks) : null));
      }
      if (entry.before.ai?.length) {
        box.append(h('p', { class: 'sr-ia-pista small' }, ic('sparkles', 'icon-xs'), `Tiene ${plural(entry.before.ai.length, 'rastro', 'rastros')} de IA. `,
          h('button', { type: 'button', class: 'btn-link', 'data-action': 'ver-ia' }, 'Verlos en «Metadatos de IA»')));
      }
    }
    const n = notas(entry);
    if (n) box.append(n);
    return box;
  }
  function hallazgo(f, entry, quitado) {
    const abierto = entry.openFindings.has(f.id);
    const cid = `sr-f-${entry.id}-${f.id}`;
    const li = h('li', { class: `sr-hallazgo is-${f.kind}` },
      h('div', { class: 'sr-hallazgo-cab' },
        h('span', { class: 'sr-tipo' }, AI_KIND_LABEL[f.kind] || f.kind),
        h('div', { class: 'sr-hallazgo-txt' }, h('p', { class: 'sr-hallazgo-t' }, f.title),
          h('p', { class: 'small muted' }, h('code', {}, f.where), f.tool ? ` · ${f.tool}` : '')),
        quitado === undefined ? null : quitado ? badge('Quitado', 'bien', 'check') : badge('Sigue', 'mal', 'x'),
        f.content ? h('button', { type: 'button', class: 'btn btn-sm', 'data-action': 'toggle-finding', 'data-finding': f.id, 'aria-expanded': String(abierto), 'aria-controls': cid }, ic('eye'), abierto ? 'Ocultar' : 'Ver') : null));
    if (f.content && abierto) {
      const body = h('div', { class: 'sr-hallazgo-cuerpo', id: cid });
      if (f.fields?.length) body.append(h('dl', { class: 'sr-campos' }, f.fields.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
      body.append(h('div', { class: 'sr-crudo-cab' }, h('p', { class: 'field-label' }, 'Contenido tal cual'),
        h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'data-action': 'copy-finding', 'data-finding': f.id }, ic('copy'), 'Copiar')));
      body.append(h('pre', { class: 'sr-crudo', tabindex: '0' }, f.content));
      li.append(body);
    }
    return li;
  }
  function detallesIA(entry) {
    const box = h('div', { class: 'sr-detalles', id: `sr-det-${entry.id}` });
    const err = errorBox(entry);
    if (err) box.append(err);
    if (!entry.before) return box;
    const fs = entry.before.ai || [];
    if (!fs.length) {
      box.append(h('p', { class: 'sr-nada small' }, ic('check', 'icon-xs'), 'No hay metadatos de IA en este archivo.'));
      if (entry.before.items?.length) box.append(h('p', { class: 'small muted' }, `Tiene ${plural(entry.before.items.length, 'metadato', 'metadatos')} de otro tipo: quítalos en el «Limpiador general».`));
      return box;
    }
    const quedan = new Set((entry.after?.ai || []).map((f) => `${f.kind}|${f.where}`));
    box.append(h('h3', { class: 'sr-h3' }, entry.after ? 'Encontrado y quitado' : 'Metadatos de IA encontrados'));
    box.append(h('ul', { class: 'sr-hallazgos' }, fs.map((f) => hallazgo(f, entry, entry.after ? !quedan.has(`${f.kind}|${f.where}`) : undefined))));
    if (entry.after) {
      const otros = Math.max(0, (entry.before.items?.length || 0) - (entry.after.items?.length || 0));
      if (otros) box.append(h('p', { class: 'small muted' }, `En total se quitaron ${plural(otros, 'campo', 'campos')}: los bloques se borran enteros, también lo que no es de IA.`));
    }
    const n = notas(entry);
    if (n) box.append(n);
    return box;
  }

  function tarjeta(entry) {
    const a = entry.before;
    const ia = entry.tab === 'ai';
    const badges = h('div', { class: 'sr-badges' });
    if (a && !entry.after) {
      if (a.flags.gps) badges.append(badge('GPS', 'mal', 'map-pin'));
      if (a.flags.personal) badges.append(badge('Datos personales', 'mal', 'user'));
      if (a.ai?.length) badges.append(badge(ia ? plural(a.ai.length, 'rastro de IA', 'rastros de IA') : 'IA', 'ia', 'sparkles'));
      if (ia && !a.ai?.length) badges.append(badge('Sin metadatos de IA', 'bien', 'check'));
      if (!ia) badges.append(badge(plural(a.items.length, 'metadato', 'metadatos'), 'neutro'));
    }
    if (entry.after && ia) {
      const left = entry.after.ai.length;
      badges.append(left ? badge(`${plural(left, 'rastro', 'rastros')} de IA siguen`, 'mal', 'triangle-alert')
        : badge(a.ai.length ? `${plural(a.ai.length, 'rastro', 'rastros')} de IA quitados` : 'Sin metadatos de IA', 'bien', 'check'));
    }
    if (entry.after && !ia) {
      badges.append(badge(`${a.items.length} → ${entry.after.items.length} metadatos`, 'neutro'));
      const left = entry.after.items.length;
      const sens = entry.after.items.filter((i) => i.sensitive).length;
      if (!left) badges.append(badge('Sin metadatos', 'bien', 'check'));
      else if (!sens) badges.append(badge('Sin datos sensibles', 'bien', 'check'));
      else badges.append(badge(`${plural(sens, 'dato sensible queda', 'datos sensibles quedan')}`, 'mal', 'triangle-alert'));
    }
    const puede = entry.status === 'pending' || (entry.status === 'error' && entry.before);
    const hayDet = !!(entry.before || entry.error);
    const acc = h('div', { class: 'sr-acc' });
    if (hayDet) {
      acc.append(h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'data-action': 'toggle', 'aria-expanded': String(!!entry.expanded), 'aria-controls': `sr-det-${entry.id}` },
        entry.expanded ? 'Ocultar' : ia ? 'Informe' : 'Detalles', ic(entry.expanded ? 'chevron-up' : 'chevron-down')));
    }
    if (puede) acc.append(h('button', { type: 'button', class: 'btn btn-sm', 'data-action': 'clean' }, ic(ia ? 'sparkles' : 'eraser'), ia ? 'Quitar IA' : 'Limpiar'));
    if (entry.result) acc.append(h('button', { type: 'button', class: 'btn btn-primary btn-sm', 'data-action': 'download', 'aria-label': `Descargar ${entry.result.name}` }, ic('download'), 'Descargar'));
    acc.append(h('button', { type: 'button', class: 'btn btn-ghost btn-icon btn-sm', 'data-action': 'remove', 'aria-label': `Quitar ${entry.file.name} de la lista`, title: 'Quitar de la lista',
      disabled: entry.status === 'processing' || entry.status === 'analyzing' ? true : null }, ic('trash-2')));
    const li = h('li', { class: `sr-card is-${entry.status}`, 'data-id': entry.id },
      h('div', { class: 'sr-card-fila' }, thumb(entry),
        h('div', { class: 'sr-card-info' }, h('p', { class: 'sr-nombre', title: entry.file.name }, entry.result ? entry.result.name : entry.file.name), sizeLine(entry), badges),
        statusPill(entry), acc));
    if (entry.status === 'processing' || entry.status === 'analyzing') {
      const pct = entry.progress > 0 ? Math.round(entry.progress * 100) : null;
      const barra = h('span', { class: 'sr-progreso-barra' });
      if (pct != null) barra.style.transform = `scaleX(${pct / 100})`;
      li.append(h('div', { class: `sr-progreso${pct == null ? ' is-indet' : ''}`, role: 'progressbar', 'aria-label': `Progreso de ${entry.file.name}`, 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': pct ?? null }, barra));
    }
    if (entry.expanded && hayDet) li.append(ia ? detallesIA(entry) : detallesGeneral(entry));
    if (entry.error && !entry.expanded) li.append(h('p', { class: `sr-error-linea small${entry.status === 'unsupported' ? ' muted' : ''}` }, entry.error.message));
    return li;
  }

  function update(entry) {
    const list = listFor(entry.tab);
    const old = list.querySelector(`[data-id="${entry.id}"]`);
    const focused = old && old.contains(document.activeElement) ? document.activeElement : null;
    const key = focused ? `${focused.dataset.action || ''}|${focused.dataset.finding || ''}` : null;
    const card = tarjeta(entry);
    if (old) old.replaceWith(card); else list.append(card);
    if (key) {
      const [action, finding] = key.split('|');
      (card.querySelector(`[data-action="${action}"]${finding ? `[data-finding="${finding}"]` : ''}`) || card.querySelector('[data-action="download"]') || card.querySelector('[data-action="toggle"]'))?.focus();
    }
    barra(entry.tab);
  }
  function barra(tab) {
    const list = [...entries.values()].filter((e) => e.tab === tab);
    const p = paneles[tab];
    p.querySelector('[data-toolbar]').hidden = !list.length;
    p.querySelector('[data-drop]').classList.toggle('is-compacta', list.length > 0);
    const n = (s) => list.filter((e) => e.status === s).length;
    const pend = list.filter((e) => e.status === 'pending' || (e.status === 'error' && e.before)).length;
    const limpios = n('clean'), enCurso = n('processing') + n('analyzing');
    const gps = list.filter((e) => e.before?.flags.gps && e.status !== 'clean').length;
    const conIa = list.filter((e) => e.before?.ai?.length).length;
    const partes = [plural(list.length, 'archivo', 'archivos')];
    if (enCurso) partes.push(`${enCurso} en curso`);
    if (limpios) partes.push(plural(limpios, 'limpio', 'limpios'));
    if (tab === 'general' && gps) partes.push(`${gps} con GPS`);
    if (tab === 'ai' && conIa) partes.push(`${conIa} con rastros de IA`);
    p.querySelector('[data-summary]').textContent = partes.join(' · ');
    p.querySelector('[data-bulk="clean"]').disabled = pend === 0;
    p.querySelector('[data-bulk="zip"]').disabled = limpios === 0;
    const inf = p.querySelector('[data-bulk="report"]');
    if (inf) inf.disabled = !list.some((e) => e.before);
  }

  /* ---------- Flujo de cada archivo ---------- */
  const errorFrom = (err) => ({ code: err.code || ErrorCode.INTERNAL, message: err.message || String(err) });
  function ayudaDecodificar(entry, err) {
    if (err.code !== ErrorCode.DECODE) return err;
    const f = entry.fmt?.format;
    if (f === 'heic' || f === 'tiff') return { code: err.code, message: `Este navegador no sabe abrir ${f.toUpperCase()} (Safari sí). Prueba con «Sin pérdida» en Opciones o conviértelo antes a JPG o PNG con el Convertidor.` };
    return err;
  }
  let mediaMod = null;
  const media = async () => (mediaMod ??= await import('./modules/media.js'));

  async function analizar(entry) {
    entry.status = 'analyzing';
    update(entry);
    try {
      const head = new Uint8Array(await entry.file.slice(0, 64).arrayBuffer());
      entry.fmt = detectFormat(head, entry.file.name);
      if (entry.fmt.kind === 'image') entry.previewUrl = URL.createObjectURL(entry.file);
      if (entry.fmt.kind === 'unsupported') {
        const pista = entry.fmt.format === 'ole' ? ' Ábrelo y guárdalo como .docx, .xlsx o .pptx para poder limpiarlo.' : '';
        throw Object.assign(new Error(`Este formato (${entry.fmt.label}) no está soportado.${pista}`), { code: ErrorCode.UNSUPPORTED });
      }
      const limite = (entry.fmt.kind === 'media' ? 2000 : options.maxSizeMB) * 1024 * 1024;
      if (entry.file.size > limite) {
        throw Object.assign(new Error(`Ocupa ${formatBytes(entry.file.size)} y el límite es ${entry.fmt.kind === 'media' ? 2000 : options.maxSizeMB} MB${entry.fmt.kind === 'media' ? '' : ' (se cambia en Opciones)'}.`), { code: ErrorCode.TOO_LARGE });
      }
      if (entry.fmt.kind === 'media') {
        entry.statusText = 'Leyendo con ffmpeg…';
        update(entry);
        entry.before = await (await media()).analyzeMedia(entry.file, entry.fmt);
        entry.statusText = null;
      } else {
        entry.before = (await analyzeInWorker(entry.file, options)).analysis;
      }
      entry.status = 'pending';
      if (entry.before.flags.gps || (entry.tab === 'ai' && entry.before.ai.length)) entry.expanded = true;
    } catch (err) {
      entry.statusText = null;
      entry.error = errorFrom(err);
      entry.status = entry.error.code === ErrorCode.UNSUPPORTED ? 'unsupported' : 'error';
    }
    if (entries.has(entry.id)) update(entry);
  }
  async function limpiar(entry) {
    if (entry.status === 'processing') return;
    entry.status = 'processing';
    entry.error = null;
    entry.progress = 0;
    update(entry);
    try {
      let res;
      if (entry.fmt.kind === 'media') {
        let ult = 0;
        res = await (await media()).cleanMedia(entry.file, entry.fmt, (p) => { entry.progress = p; if (p - ult > 0.05 || p === 1) { ult = p; update(entry); } });
      } else {
        res = await cleanInWorker(entry.file, options, entry.tab, entry.before);
      }
      entry.result = { blob: new Blob([res.bytes], { type: res.mime }), name: res.name, notes: res.notes, method: res.method };
      entry.after = res.after;
      entry.status = 'clean';
      announce(`${entry.file.name}: limpio, listo para descargar.`);
    } catch (err) {
      entry.error = ayudaDecodificar(entry, errorFrom(err));
      entry.status = 'error';
      entry.expanded = true;
      announce(`${entry.file.name}: error. ${entry.error.message}`);
    }
    entry.progress = 0;
    if (entries.has(entry.id)) update(entry);
  }
  function anadir(fileList, tab) {
    const files = [...fileList].filter((f) => !(f.type === '' && f.size === 0 && !/\.\w+$/.test(f.name)));
    if (!files.length) return;
    if (tab !== activa) elegir(tab);
    const nuevos = files.map((file) => {
      const entry = { id: `f${++seq}`, tab, file, status: 'analyzing', fmt: null, before: null, after: null, result: null, error: null, expanded: false, progress: 0, openFindings: new Set() };
      entries.set(entry.id, entry);
      update(entry);
      return entry;
    });
    announce(`${plural(nuevos.length, 'archivo añadido', 'archivos añadidos')}. Analizando…`);
    nuevos.forEach(analizar);
  }
  function quitar(entry) {
    if (entry.previewUrl) URL.revokeObjectURL(entry.previewUrl);
    entries.delete(entry.id);
    listFor(entry.tab).querySelector(`[data-id="${entry.id}"]`)?.remove();
    barra(entry.tab);
  }

  /* ---------- Descargas ---------- */
  function descargar(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  }
  function nombresUnicos(list) {
    const usados = new Map();
    return list.map((e) => {
      let name = e.result.name;
      const n = usados.get(name) || 0;
      usados.set(name, n + 1);
      if (n) name = name.replace(/(\.[^.]*)?$/, ` (${n + 1})$1`);
      return { name, blob: e.result.blob };
    });
  }
  async function zip(tab, boton) {
    const hechos = [...entries.values()].filter((e) => e.tab === tab && e.result);
    if (!hechos.length) return;
    boton.disabled = true;
    try {
      descargar(await zipInWorker(nombresUnicos(hechos)), tab === 'ai' ? 'sin_metadatos_ia.zip' : 'archivos_limpios.zip');
      announce(`ZIP con ${plural(hechos.length, 'archivo', 'archivos')}.`);
    } catch (err) {
      W.toast(`No se pudo hacer el ZIP: ${err.message}`, { type: 'error' });
    } finally { barra(tab); }
  }
  function informe() {
    const list = [...entries.values()].filter((e) => e.tab === 'ai' && e.before);
    const rep = {
      generado: new Date().toISOString(),
      herramienta: 'SinRastro (Panel) — informe de metadatos de IA',
      aviso: 'Solo se analizan y quitan metadatos. Las marcas de agua invisibles en los píxeles (SynthID u otras) no se detectan ni se quitan.',
      archivos: list.map((e) => {
        const quedan = new Set((e.after?.ai || []).map((f) => `${f.kind}|${f.where}`));
        return {
          archivo: e.file.name, tipo: e.fmt?.label, estado: e.status,
          hallazgos: e.before.ai.map((f) => ({ tipo: f.kind, titulo: f.title, ubicacion: f.where, herramienta: f.tool, contenido: f.content, quitado: e.after ? !quedan.has(`${f.kind}|${f.where}`) : null })),
        };
      }),
    };
    descargar(new Blob([JSON.stringify(rep, null, 2)], { type: 'application/json' }), 'informe_metadatos_ia.json');
  }

  /* ---------- Eventos ---------- */
  let destinoElegir = 'general';
  input.addEventListener('change', () => { anadir(input.files, destinoElegir); input.value = ''; });
  root.addEventListener('click', async (ev) => {
    const pick = ev.target.closest('[data-pick]');
    if (pick) { destinoElegir = pick.dataset.pick; input.click(); return; }
    const bulk = ev.target.closest('[data-bulk]');
    if (bulk) {
      const tab = activa;
      const list = [...entries.values()].filter((e) => e.tab === tab);
      if (bulk.dataset.bulk === 'clean') list.filter((e) => e.status === 'pending' || (e.status === 'error' && e.before)).forEach(limpiar);
      else if (bulk.dataset.bulk === 'zip') zip(tab, bulk);
      else if (bulk.dataset.bulk === 'report') informe();
      else if (bulk.dataset.bulk === 'clear') {
        const sinBajar = list.filter((e) => e.result).length;
        if (sinBajar && !(await W.uiConfirm('¿Vaciar la lista?', `Hay ${plural(sinBajar, 'archivo limpio', 'archivos limpios')} en ella. Si no los has descargado, tendrás que limpiarlos de nuevo.`, { confirmLabel: 'Vaciar' }))) return;
        list.filter((e) => e.status !== 'processing' && e.status !== 'analyzing').forEach(quitar);
        paneles[tab].querySelector('[data-pick]').focus();
        announce('Lista vaciada.');
      }
      return;
    }
    const btn = ev.target.closest('button[data-action]');
    if (!btn) return;
    const card = btn.closest('[data-id]');
    const entry = entries.get(card?.dataset.id);
    if (!entry) return;
    switch (btn.dataset.action) {
      case 'toggle': entry.expanded = !entry.expanded; update(entry); break;
      case 'clean': limpiar(entry); break;
      case 'download': descargar(entry.result.blob, entry.result.name); break;
      case 'remove': {
        const sig = card.nextElementSibling || card.previousElementSibling;
        quitar(entry);
        (sig?.querySelector('[data-action="toggle"], [data-action="remove"]') || paneles[entry.tab].querySelector('[data-pick]')).focus();
        announce(`${entry.file.name} quitado de la lista.`);
        break;
      }
      case 'ver-ia': anadir([entry.file], 'ai'); break;
      case 'toggle-finding': {
        const id = btn.dataset.finding;
        if (entry.openFindings.has(id)) entry.openFindings.delete(id); else entry.openFindings.add(id);
        update(entry);
        break;
      }
      case 'copy-finding': {
        const f = entry.before.ai.find((x) => x.id === btn.dataset.finding);
        navigator.clipboard?.writeText(f.content).then(() => W.toast('Copiado'), () => W.toast('No se pudo copiar', { type: 'error' }));
        break;
      }
      default:
    }
  });

  // Soltar archivos en cualquier parte de la página: van a la pestaña que se ve
  let prof = 0;
  const conArchivos = (ev) => [...(ev.dataTransfer?.types || [])].includes('Files');
  const ocultarVelo = () => { prof = 0; velo.hidden = true; };
  escucha(window, 'dragenter', (ev) => {
    if (!conArchivos(ev)) return;
    ev.preventDefault();
    prof++;
    velo.hidden = false;
    velo.querySelector('span:last-child').textContent = `Suelta para añadirlos a «${activa === 'ai' ? 'Metadatos de IA' : 'Limpiador general'}»`;
  });
  escucha(window, 'dragover', (ev) => { if (conArchivos(ev)) ev.preventDefault(); });
  escucha(window, 'dragleave', () => { prof = Math.max(0, prof - 1); if (!prof) ocultarVelo(); });
  escucha(window, 'drop', (ev) => { if (!conArchivos(ev)) return; ev.preventDefault(); ocultarVelo(); anadir(ev.dataTransfer.files, activa); });
  escucha(window, 'beforeunload', (ev) => { if ([...entries.values()].some((e) => e.status === 'processing')) ev.preventDefault(); });

  return {
    destruir() {
      vivos.forEach((f) => f());
      for (const e of entries.values()) if (e.previewUrl) URL.revokeObjectURL(e.previewUrl);
      velo.remove();
    },
  };
}
