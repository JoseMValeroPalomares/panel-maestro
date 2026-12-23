/* ==========================================================================
   Notas (Cerebro Digital) — lista, lectura, edición, cifrado, flashcards
   Depende de ui.js (icon, api, toast, openModal, uiConfirm, uiPrompt, openMenu…)
   ========================================================================== */

/* ---------- Estado ---------- */
let allNotes = [];
let activeNoteId = null;
let activeStatus = 'por-escribir';
let statusFilter = 'all';
let currentMode = 'read';
let autoSaveTimer = null;
const SAVE_RETRY_MS = 5000;
let currentPreviewPct = 50;
let lastSavedSnapshot = '';

/* Conflictos entre dispositivos (app/notes.py): cada guardado lleva la versión (hash del .md) con que se cargó la
   nota o que devolvió el guardado anterior. Si otro dispositivo guardó entretanto, 409 y se pregunta (conflict.js).
   Los guardados van en cola: uno detrás de otro, cada uno con la versión del anterior, así una sola pestaña nunca
   ve un 409. null = no se sabe (no se envía); '' = la nota aún no existe. */
let noteVersion = null;
let saveQueue = Promise.resolve();
let conflict = null;        // { id, current } mientras no se resuelve: el autoguardado espera
let overwriteNext = false;  // «Quedarme con lo mío»: el servidor deja antes lo del otro en el historial
let lastSent = null;        // { id, snap, content }: en una cifrada, el reintento reenvía el mismo cifrado

// Cifrado: la contraseña vive solo en memoria durante la sesión
let noteIsEncrypted = false;
let currentPassphrase = null;
let passphraseResolver = null;
let passphraseMode = null;

// Flashcards
let fcQueue = [];
let fcBien = 0;  // sabidas en esta tanda («Bien» o «Fácil»)
let fcIndex = 0;
let fcCurrentCard = null;

const STATUS_LABELS = { 'por-escribir': 'Por escribir', 'en-desarrollo': 'En desarrollo', 'consolidado': 'Consolidado', 'indice': 'Índice' };
const $ = (id) => document.getElementById(id);
const isMobile = () => window.matchMedia('(max-width: 767px)').matches;

marked.setOptions({ breaks: true, gfm: true });

/* ---------- Cifrado cliente (AES-GCM + PBKDF2): el servidor solo ve un blob ---------- */
// V-5: crypto.subtle solo existe en un contexto seguro (HTTPS o localhost). Por http://192.168.x.x no hay cifrado:
// «Cifrar» y abrir una nota cifrada lo explican y enlazan a la guía en vez de fallar con un error interno.
const CRYPTO_OK = !!(window.isSecureContext && window.crypto?.subtle);
const CRYPTO_WHY = 'El navegador solo permite cifrar en una conexión segura: HTTPS, o el panel abierto en este mismo equipo. ' +
  'Ahora llega por HTTP desde la red, así que aquí no se puede cifrar una nota ni abrir una cifrada. En el ordenador del panel sí funciona.';
async function explainNoCrypto() {
  const ok = await uiConfirm('Cifrado no disponible en esta conexión', CRYPTO_WHY, { confirmLabel: 'Cómo activar HTTPS', cancelLabel: 'Cerrar' });
  if (ok) location.href = '/ayuda/https';
}
async function deriveKey(passphrase, saltBytes) {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: 150000, hash: 'SHA-256' },
    keyMaterial, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']
  );
}
function bufToB64(buf) { return btoa(String.fromCharCode(...new Uint8Array(buf))); }
function b64ToBuf(b64) { return Uint8Array.from(atob(b64), c => c.charCodeAt(0)); }
async function encryptContent(plaintext, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(passphrase, salt);
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plaintext));
  return JSON.stringify({ salt: bufToB64(salt), iv: bufToB64(iv), data: bufToB64(cipherBuf) });
}
async function decryptContent(blobStr, passphrase) {
  const blob = JSON.parse(blobStr);
  const key = await deriveKey(passphrase, b64ToBuf(blob.salt));
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBuf(blob.iv) }, key, b64ToBuf(blob.data));
  return new TextDecoder().decode(plainBuf);
}

function askPassphrase(mode, title, msg) {
  return new Promise((resolve) => {
    passphraseMode = mode;
    passphraseResolver = resolve;
    $('passphraseTitle').textContent = title;
    $('passphraseMsg').textContent = msg;
    $('passphraseInput').value = '';
    $('passphraseConfirmInput').value = '';
    $('passphraseConfirmField').hidden = mode !== 'setup';
    $('passphraseError').hidden = true;
    openModal('passphraseModal', { focus: '#passphraseInput' });
  });
}
function confirmPassphrase() {
  const pass = $('passphraseInput').value;
  if (!pass) { $('passphraseInput').focus(); return; }
  if (passphraseMode === 'setup' && pass !== $('passphraseConfirmInput').value) {
    $('passphraseError').textContent = 'Las contraseñas no coinciden.';
    $('passphraseError').hidden = false;
    return;
  }
  const resolver = passphraseResolver;
  passphraseResolver = null;
  closeModal('passphraseModal');
  if (resolver) resolver(pass);
}
function cancelPassphrase() {
  const resolver = passphraseResolver;
  passphraseResolver = null;
  closeModal('passphraseModal');
  if (resolver) resolver(null);
}
$('passphraseInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); confirmPassphrase(); } });
$('passphraseConfirmInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); confirmPassphrase(); } });

async function toggleEncryption() {
  if (!$('currentNoteId').value) return;
  if (!CRYPTO_OK) { explainNoCrypto(); return; }
  if (!noteIsEncrypted) {
    const pass = await askPassphrase('setup', 'Proteger esta nota',
      'Elige una contraseña. Si la olvidas no podrás recuperar el contenido: no se guarda en ningún sitio.');
    if (!pass) return;
    currentPassphrase = pass;
    noteIsEncrypted = true;
  } else {
    const ok = await uiConfirm('Quitar la protección', 'La nota volverá a guardarse como texto legible.', { confirmLabel: 'Quitar protección' });
    if (!ok) return;
    noteIsEncrypted = false;
    currentPassphrase = null;
  }
  updateLockToggleUI();
  scheduleAutoSave();
}
function updateLockToggleUI() {
  const el = $('lockToggle');
  el.innerHTML = icon(noteIsEncrypted ? 'lock' : 'lock-open', 'icon-sm');
  el.setAttribute('aria-pressed', String(noteIsEncrypted));
  el.setAttribute('aria-label', noteIsEncrypted ? 'Nota cifrada: quitar protección' : 'Cifrar nota');
  if (!CRYPTO_OK) {  // sigue activo (pulsarlo explica por qué), pero se ve atenuado y se anuncia como no disponible
    el.classList.add('is-unavailable');
    el.setAttribute('aria-label', 'Cifrar nota: no disponible sin HTTPS');
    el.title = 'Cifrar no está disponible sin HTTPS';
  }
  window.refreshAiButton?.();
}

/* ---------- Árbol de categorías ---------- */
function splitCategoryPath(catRaw) {
  if (!catRaw || !catRaw.trim()) return ['Sin categoría'];
  const parts = catRaw.replace(/->/g, ' - ').split(/\s+-\s+/).map(s => s.trim()).filter(Boolean);
  return parts.length ? parts : ['Sin categoría'];
}
function buildTree(notes) {
  const root = { notes: [], children: {} };
  notes.forEach(n => {
    let node = root;
    splitCategoryPath(n.category).forEach((part, idx, parts) => {
      const key = part.toLowerCase();
      if (!node.children[key]) node.children[key] = { notes: [], children: {}, label: part };
      node = node.children[key];
      if (idx === parts.length - 1) node.notes.push(n);
    });
  });
  return root;
}
function countNotesRecursive(node) {
  return node.notes.length + Object.values(node.children).reduce((acc, c) => acc + countNotesRecursive(c), 0);
}
// Plegado de categorías en el servidor (Prefs, ui.js); localStorage solo es la caché
function getCatState(path) { return !Prefs.get('notes-fold', {})[path]; }
function setCatState(path, open) {
  const folds = { ...Prefs.get('notes-fold', {}) };
  if (open) delete folds[path]; else folds[path] = true;
  Prefs.set('notes-fold', folds);
}
document.addEventListener('prefs:changed', () => { if (allNotes.length) applyFilters($('searchInput').value.trim()); });

let treeSeq = 0, notesPill = null;
function renderTreeNode(node, container, path, depth, highlight, color) {
  const filtered = !!highlight || statusFilter !== 'all';  // con un filtro, todo abierto: lo encontrado se ve sin desplegar
  const isOpen = filtered || getCatState(path);
  const wrapper = document.createElement('div');
  wrapper.className = 'tree-group';
  const header = document.createElement('button');
  header.type = 'button';
  header.className = `tree-row depth-${Math.min(depth, 1)}`;
  header.setAttribute('aria-expanded', String(isOpen));
  header.innerHTML = icon('chevron-down', 'chev') +
    (depth === 0 ? `<span class="cat-dot" style="background:${color}"></span>` : '') +
    `<span class="label">${highlight ? highlightText(node.label, highlight) : escapeHtml(node.label)}</span>` +
    `<span class="count">${countNotesRecursive(node)}</span>`;
  const children = document.createElement('div');
  children.className = 'tree-children';
  children.id = `tree-${++treeSeq}`;
  header.setAttribute('aria-controls', children.id);  // el plegado común de ui.js lo anima (altura, guía y cascada)
  children.hidden = !isOpen;
  header.addEventListener('click', () => {
    const open = header.getAttribute('aria-expanded') !== 'true';
    header.setAttribute('aria-expanded', String(open));
    children.hidden = !open;
    if (!filtered) setCatState(path, open);
    notesPill?.track(450);  // la píldora de la nota abierta sigue a su fila mientras se abre o cierra lo de encima
  });
  // Orden manual (si lo hay) y si no, alfabético
  node.notes.sort((a, b) => ((a.position ?? Infinity) - (b.position ?? Infinity)) || (a.title || '').localeCompare(b.title || '', 'es'))
    .forEach(note => children.appendChild(makeNoteItem(note, highlight)));
  makeNotesSortable(children, path, highlight);
  makeCategoryDropTarget(header, path, highlight);
  Object.values(node.children).sort((a, b) => a.label.localeCompare(b.label, 'es'))
    .forEach(child => renderTreeNode(child, children, path + '/' + child.label, depth + 1, highlight, color));
  wrapper.append(header, children);
  container.appendChild(wrapper);
}

/* Arrastrar notas (componente común sortable.js): dentro de su categoría las ordena; soltarla en otra categoría
   (en su lista abierta o sobre su cabecera, aunque esté plegada) le cambia la categoría en el .md. */
const categoryOf = (path) => path.split('/').join(' - ');
function noteDropCheck(highlight) {
  return highlight ? 'Quita la búsqueda para mover notas' : true;
}
async function moveNoteTo(id, path, beforeId, fromPath) {
  const res = await api(`/api/notes/${encodeURIComponent(id)}/move`, {
    method: 'POST', quiet: true,
    body: { before_id: beforeId ?? null, ...(fromPath.toLowerCase() !== path.toLowerCase() ? { category: categoryOf(path) } : {}) },
  });
  await loadNotes();
  if (fromPath.toLowerCase() === path.toLowerCase()) return;
  toast(`Movida a «${res.category || categoryOf(path)}»`, {
    action: { label: 'Deshacer', onClick: async () => {
      await api(`/api/notes/${encodeURIComponent(id)}/move`, { method: 'POST', body: { category: categoryOf(fromPath) } });
      await loadNotes();
    } },
  });
}
function makeNotesSortable(container, path, highlight) {
  Sortable.create(container, {
    group: 'notas', items: '.note-row', label: path.split('/').pop(),
    id: (el) => el.dataset.id, data: { path },
    accepts: () => noteDropCheck(highlight),
    onDrop: (ctx) => moveNoteTo(ctx.id, ctx.to.data.path, ctx.beforeId, ctx.from.data.path),
  });
}
function makeCategoryDropTarget(header, path, highlight) {
  Sortable.addDropTarget(header, {
    accepts: (ctx) => (ctx.from?.group !== 'notas' ? 'Aquí solo van notas' : noteDropCheck(highlight)),
    onDrop: (ctx) => moveNoteTo(ctx.id, path, null, ctx.from.data.path),
  });
}

function renderNotesList(notes, highlight) {
  const el = $('notesList');
  if (!notes.length) {
    el.innerHTML = allNotes.length
      ? emptyState({ iconName: 'search', title: 'Sin resultados', text: 'Prueba con otra palabra o quita los filtros.', compact: true })
      : emptyState({ iconName: 'notebook-pen', title: 'Aún no hay notas', text: 'Crea la primera y empieza a enlazar ideas.', compact: true });
    return;
  }
  const pintar = () => {
    el.innerHTML = '';
    Object.values(buildTree(notes).children).sort((a, b) => a.label.localeCompare(b.label, 'es'))
      .forEach(cat => renderTreeNode(cat, el, cat.label, 0, highlight, categoryColor(cat.label)));
  };
  // Al filtrar, las notas que siguen viajan a su sitio nuevo y las que vuelven suben (Mov.flipList)
  if (window.Mov) Mov.flipList(el, '.note-row', (r) => r.dataset.id, pintar); else pintar();
  // La nota abierta la marca una píldora que viaja de una fila a otra al cambiar de nota (Mov.glide)
  if (window.Mov && !notesPill) { notesPill = Mov.glide(el, { className: 'glide-pill note-pill' }); el.classList.add('has-glide'); }
  notesPill?.to(el.querySelector('.note-row[aria-current="true"]'));
}

function makeNoteItem(note, highlight) {
  const item = document.createElement('a');
  item.href = '?note=' + encodeURIComponent(note.id);
  item.className = 'note-row';
  item.dataset.id = note.id;
  if (note.id === activeNoteId) item.setAttribute('aria-current', 'true');
  if (justCreated?.id === note.id && performance.now() - justCreated.at < 4000) {
    justCreated = null;
    item.classList.add('is-new');
    item.style.setProperty('--n', String(Math.max(4, Math.min(40, (note.title || note.id).length))));
  }
  const status = note.status || 'por-escribir';
  item.innerHTML = `<span class="status-dot" data-status="${status}" title="${STATUS_LABELS[status] || ''}"></span>` +
    `<span class="note-title">${highlight ? highlightText(note.title || note.id, highlight) : escapeHtml(note.title || note.id)}</span>` +
    (note.encrypted ? icon('lock') : '');
  item.addEventListener('click', (e) => { e.preventDefault(); openNote(note.id); });
  return item;
}

function highlightText(text, q) {
  const safe = escapeHtml(text || '');
  if (!q) return safe;
  const pattern = escapeHtml(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return safe.replace(new RegExp(pattern, 'gi'), m => `<mark>${m}</mark>`);
}

function setStatusFilter(status) {
  statusFilter = status;
  document.querySelectorAll('[data-status-filter]').forEach(c => c.setAttribute('aria-pressed', String(c.dataset.statusFilter === status)));
  applyFilters($('searchInput').value.trim());
}
document.querySelectorAll('[data-status-filter]').forEach(c => c.addEventListener('click', () => setStatusFilter(c.dataset.statusFilter)));

function applyFilters(query) {
  let filtered = allNotes;
  if (statusFilter !== 'all') filtered = filtered.filter(n => (n.status || 'por-escribir') === statusFilter);
  if (query) {
    const scored = filtered.map(n => ({ note: n, ...fuzzyMatch((n.title || '') + ' ' + (n.category || ''), query) }))
      .filter(x => x.match).sort((a, b) => b.score - a.score);
    renderNotesList(scored.map(x => x.note), query);
  } else {
    renderNotesList(filtered);
  }
}

function fuzzyMatch(str, pattern) {
  str = str.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  pattern = pattern.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  if (!pattern) return { match: true, score: 0 };
  let si = 0, pi = 0, score = 0, consecutive = 0;
  while (si < str.length && pi < pattern.length) {
    if (str[si] === pattern[pi]) { score += 1 + consecutive; consecutive++; pi++; } else consecutive = 0;
    si++;
  }
  return { match: pi === pattern.length, score };
}
let searchTimer;
$('searchInput').addEventListener('input', (e) => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => applyFilters(e.target.value.trim()), 100);
});

/* ---------- Migas y autocompletado de categoría ---------- */
function updateBreadcrumbs() {
  const cat = $('noteCategory').value.trim();
  const bc = $('breadcrumbs');
  if (!cat) { bc.innerHTML = ''; return; }
  const parts = splitCategoryPath(cat);
  bc.innerHTML = `<span class="cat-dot" style="background:${categoryColor(parts[0])}"></span>` +
    parts.map(p => `<span class="crumb">${escapeHtml(p)}</span>`).join(`<span class="sep">${icon('chevron-right', 'icon-sm')}</span>`);
}

let categorySuggestionIndex = -1;
function getCategoryNode(prefixParts) {
  let node = buildTree(allNotes);
  for (const p of prefixParts) {
    node = node.children[p.toLowerCase()];
    if (!node) return null;
  }
  return node;
}
function updateCategorySuggestions(inputId = 'noteCategory', boxId = 'categorySuggestions') {
  const input = $(inputId), box = $(boxId);
  const rawParts = splitCategoryPath(input.value);
  const typing = input.value.trim() ? rawParts[rawParts.length - 1] : '';
  const node = getCategoryNode(input.value.trim() ? rawParts.slice(0, -1) : []);
  if (!node) return hideSuggestionBox(box, input);
  const q = typing.toLowerCase();
  const candidates = Object.values(node.children).map(c => c.label)
    .filter(label => label.toLowerCase().includes(q) && label.toLowerCase() !== q);
  if (!candidates.length) return hideSuggestionBox(box, input);
  categorySuggestionIndex = -1;
  box.innerHTML = candidates.slice(0, 8).map((label, i) =>
    `<button type="button" class="menu-item" role="option" id="${boxId}-o${i}" data-label="${escapeHtml(label)}">
       <span class="status-dot" style="background:${categoryColor(label)}"></span>${escapeHtml(label)}</button>`).join('');
  box.querySelectorAll('[data-label]').forEach(el => el.addEventListener('mousedown', (e) => {
    e.preventDefault();
    selectCategorySuggestion(el.dataset.label, inputId, boxId);
  }));
  box.hidden = false;
  placeSuggest(box, input);
  input.setAttribute('aria-expanded', 'true');
}
// Abre la lista hacia donde quepa entera (abajo por defecto, arriba si no hay sitio) y nunca más alta que el hueco
function placeSuggest(box, input) {
  box.classList.remove('suggest-up');
  box.style.maxHeight = box.style.top = box.style.bottom = '';
  const r = input.getBoundingClientRect();
  const vh = window.visualViewport?.height || innerHeight;
  const below = vh - r.bottom - 12, above = r.top - 12;
  const need = box.scrollHeight;
  const up = need > below && above > below;
  box.classList.toggle('suggest-up', up);
  // Pegada al campo aunque debajo haya una ayuda (posiciones relativas a su contenedor)
  if (box.offsetParent === input.offsetParent) {
    if (up) { box.style.top = 'auto'; box.style.bottom = (box.offsetParent.clientHeight - input.offsetTop + 4) + 'px'; }
    else { box.style.bottom = 'auto'; box.style.top = (input.offsetTop + input.offsetHeight + 4) + 'px'; }
  }
  box.style.maxHeight = Math.max(120, Math.min(need, up ? above : below)) + 'px';
}
function hideSuggestionBox(box, input) {
  box.hidden = true;
  input?.setAttribute('aria-expanded', 'false');
  input?.removeAttribute('aria-activedescendant');
}
function selectCategorySuggestion(label, inputId = 'noteCategory', boxId = 'categorySuggestions') {
  const input = $(inputId);
  const rawParts = input.value.trim() ? splitCategoryPath(input.value) : [''];
  rawParts[rawParts.length - 1] = label;
  input.value = rawParts.join(' - ');
  hideSuggestionBox($(boxId), input);
  if (inputId === 'noteCategory') { updateBreadcrumbs(); scheduleAutoSave(); }
  input.focus();
}
function handleCategoryKeydown(e, inputId = 'noteCategory', boxId = 'categorySuggestions') {
  const box = $(boxId), input = $(inputId);
  if (box.hidden) return;
  const items = [...box.querySelectorAll('[data-label]')];
  if (!items.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    categorySuggestionIndex = (categorySuggestionIndex + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    items.forEach((it, i) => it.setAttribute('aria-selected', String(i === categorySuggestionIndex)));
    input.setAttribute('aria-activedescendant', items[categorySuggestionIndex].id);
  } else if ((e.key === 'Enter' || e.key === 'Tab') && categorySuggestionIndex >= 0) {
    e.preventDefault();
    selectCategorySuggestion(items[categorySuggestionIndex].dataset.label, inputId, boxId);
  } else if (e.key === 'Escape') {
    e.stopPropagation();
    hideSuggestionBox(box, input);
  }
}
for (const [inputId, boxId] of [['noteCategory', 'categorySuggestions'], ['newNoteCategoryInput', 'newNoteCategorySuggestions']]) {
  const input = $(inputId);
  input.addEventListener('input', () => updateCategorySuggestions(inputId, boxId));
  input.addEventListener('focus', () => updateCategorySuggestions(inputId, boxId));
  input.addEventListener('keydown', (e) => handleCategoryKeydown(e, inputId, boxId));
  input.addEventListener('blur', () => setTimeout(() => hideSuggestionBox($(boxId), input), 120));
}
$('noteCategory').addEventListener('input', () => { updateBreadcrumbs(); scheduleAutoSave(); });

/* ---------- Cargar / abrir / guardar ---------- */
async function loadNotes() {
  try {
    const data = await api('/api/notes');
    allNotes = data.notes;
  } catch {
    showState($('notesList'), loadFailed('No se pudieron cargar las notas', true), loadNotes);
    return;
  }
  resolveWikiLinks($('readContent'));  // la nota pudo pintarse antes de tener la lista
  resolveWikiLinks($('previewContent'));
  applyFilters($('searchInput').value.trim());
  if (!$('emptyState').hidden) renderNotesHome();
}

function showNotePane(show) {
  $('editorArea').hidden = !show;
  $('emptyState').hidden = show;
  document.body.classList.toggle('note-open', show);
  if (!show) renderNotesHome();
}

/* ---------- Portada (sin nota abierta): cómo van las notas y por dónde seguir ---------- */
// Dos llamadas seguidas (loadNotes y showNotePane al arrancar o al cerrar una nota) comparten la misma petición (V-2)
let notesHomePending = null;
function renderNotesHome() {
  return (notesHomePending ||= paintNotesHome().finally(() => { notesHomePending = null; }));
}
async function paintNotesHome() {
  const box = $('notesHome');
  if (!box) return;
  // En el móvil la lista hace de portada: encima, «Seguir escribiendo» con las tres últimas
  const mobile = matchMedia('(max-width: 767px)').matches;
  let d;
  try { d = await api('/api/notes-home', { quiet: true }); } catch {
    if (mobile) return;
    // sin la portada no se enseña la bienvenida (parecería que no hay notas): se avisa y se puede reintentar
    showState(box, loadFailed('No se pudo cargar la portada de Notas', true), renderNotesHome);
    return;
  }
  if (mobile) { paintRecent(d.recientes || []); return; }
  if (!d.total) { box.replaceChildren($('notesWelcome').content.cloneNode(true)); return; }  // sin notas: la bienvenida
  const orden = ['consolidado', 'en-desarrollo', 'por-escribir', 'indice'];
  const bar = orden.filter((k) => d.estados[k]).map((k) => `<span data-status="${k}" style="flex:${d.estados[k]}" title="${STATUS_LABELS[k]}: ${d.estados[k]}"></span>`).join('');
  const legend = orden.filter((k) => d.estados[k]).map((k) => `<span class="nh-legend-item" data-status="${k}"><span class="status-dot"></span>${STATUS_LABELS[k]} <b class="tabular">${d.estados[k]}</b></span>`).join('');
  const row = (n, extra) => `<li><button type="button" class="nh-row" data-open="${escapeHtml(n.id)}">
      <span class="status-dot" data-status="${n.status}" aria-hidden="true"></span>
      <span class="nh-title">${escapeHtml(n.title)}</span>
      <span class="nh-meta tiny muted">${extra(n)}</span></button></li>`;
  const card = (title, iconName, list, extra, emptyText, more = '') => `<section class="nh-card" aria-label="${title}">
      <h3 class="nh-h">${icon(iconName, 'icon-sm')}${title}${more}</h3>
      ${list.length ? `<ul class="nh-list">${list.map((n) => row(n, extra)).join('')}</ul>` : `<p class="small muted">${emptyText}</p>`}</section>`;
  const cat = (n) => escapeHtml((n.category || '').split(/->| - /)[0].trim());
  const pct = Math.round((d.estados.consolidado || 0) / d.total * 100);
  box.innerHTML = `<div class="nh">
      <header class="nh-head">
        <div><h2 class="nh-title-main">Tus notas</h2>
          <p class="small muted"><b class="tabular">${d.total}</b> notas · <b class="tabular">${pct} %</b> consolidadas</p></div>
        <div class="nh-actions">
          <button type="button" class="btn btn-primary" data-call="createNewNotePrompt">${icon('square-pen', 'icon-sm')}Nueva nota</button>
          ${d.flashcards ? `<button type="button" class="btn btn-tinted" data-call="openFlashcardsModal">${icon('layers', 'icon-sm')}Repasar ${d.flashcards} flashcard${d.flashcards === 1 ? '' : 's'}</button>` : ''}
          <button type="button" class="btn" data-call="quickRecall">${icon('shuffle', 'icon-sm')}Una al azar</button>
        </div>
      </header>
      <div class="nh-bar" role="img" aria-label="${orden.filter((k) => d.estados[k]).map((k) => `${STATUS_LABELS[k]}: ${d.estados[k]}`).join(', ')}">${bar}</div>
      <div class="nh-legend">${legend}</div>
      <div class="nh-grid">
        ${card('Seguir escribiendo', 'history', d.recientes, (n) => (n.last_modified ? timeAgo(n.last_modified) : cat(n)), 'Aún no has editado ninguna.')}
        ${card('Por escribir', 'pencil', d.por_escribir, cat, '¡Nada pendiente de escribir!',
          d.estados['por-escribir'] > d.por_escribir.length ? ` <span class="tiny muted tabular">${d.estados['por-escribir']}</span>` : '')}
        ${card('Hace tiempo que no repasas', 'brain', d.olvidadas, (n) => (n.last_reviewed ? `repasada ${timeAgo(n.last_reviewed)}` : 'sin repasar'), 'Consolida alguna nota y aparecerá aquí.')}
      </div>
    </div>`;
}
function paintRecent(list) {
  const box = $('notesRecent');
  if (!box) return;
  box.hidden = !list.length;
  box.innerHTML = `<h2 class="nr-h">${icon('history', 'icon-sm')}Seguir escribiendo</h2>
    <ul class="nr-list">${list.slice(0, 3).map((n) => `<li><button type="button" class="nr-row" data-open="${escapeHtml(n.id)}">
      <span class="status-dot" data-status="${n.status}" aria-hidden="true"></span><span class="nr-title">${escapeHtml(n.title)}</span>
      <span class="tiny muted">${n.last_modified ? timeAgo(n.last_modified) : ''}</span></button></li>`).join('')}</ul>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('#notesHome [data-open], #notesRecent [data-open]');
  if (b) openNote(b.dataset.open);
});

/* ---------- Volver a la portada: / es la portada y /?note=… una nota ---------- */
// Abrir desde la portada añade una entrada al historial, así Atrás vuelve a ella; de nota a nota se sustituye
function setNoteUrl(id) {
  const url = '?note=' + encodeURIComponent(id);
  if (new URLSearchParams(location.search).has('note')) history.replaceState(history.state, '', url);
  else history.pushState({ fromHome: true }, '', url);
}

// Lo pendiente se guarda antes de cerrar; si no se puede, la nota sigue abierta para no perder lo escrito
async function savePending() {
  if (conflict) { resolveConflict(); return false; }
  if (!autoSaveTimer || snapshot() === lastSavedSnapshot) return true;
  await saveNote(true);
  if (snapshot() === lastSavedSnapshot) return true;
  toast('No se pudo guardar: la nota sigue abierta para no perder lo escrito', { type: 'error' });
  return false;
}

function showHome() {
  clearTimeout(autoSaveTimer);
  autoSaveTimer = null;
  activeNoteId = null;
  syncTabTitle();
  conflict = null;
  noteVersion = null;
  $('currentNoteId').value = '';
  if (noteIsEncrypted) {  // cerrada, una nota cifrada no deja su texto en la página
    currentPassphrase = null;
    $('noteContent').value = '';
    $('readContent').innerHTML = '';
  }
  showNotePane(false);
  applyFilters($('searchInput').value.trim());
}

async function closeNote() {
  if (!(await savePending())) return;
  if (history.state?.fromHome) { history.back(); return; }  // lo cierra popstate
  history.replaceState(null, '', location.pathname);
  showHome();
}

window.addEventListener('popstate', async () => {
  const id = new URLSearchParams(location.search).get('note');
  if (id) { if (id !== activeNoteId) openNote(id); return; }
  if (!activeNoteId) return;
  if (await savePending()) showHome();
  else history.pushState({ fromHome: true }, '', '?note=' + encodeURIComponent(activeNoteId));
});

// `titulo`: cómo se llamaba en el [[enlace]], por si la nota no existe y hay que crearla
async function openNote(id, titulo = '') {
  if (activeNoteId && activeNoteId !== id) {  // lo pendiente de la anterior se guarda antes de cambiar (con su id)
    if (conflict) { resolveConflict(); return; }
    await flushAutoSave();
  }
  let note;
  try {
    note = await api(`/api/notes/${encodeURIComponent(id)}`, { quiet: true });
  } catch (err) {
    if (err.status === 404) {
      const t = titulo || id.replace(/-/g, ' '), title = t.charAt(0).toUpperCase() + t.slice(1);
      const ok = await uiConfirm('Esa nota todavía no existe', `¿Crear «${title}»?`, { confirmLabel: 'Crear nota' });
      if (ok) createNoteDirect(title, $('noteCategory').value.trim() || 'General', id);
    } else toast('No se pudo abrir la nota', { type: 'error' });
    return;
  }

  activeNoteId = id;
  noteVersion = note.version ?? null;
  conflict = null;
  if (new URLSearchParams(location.search).get('note') !== id) setNoteUrl(id);
  activeStatus = note.status || 'por-escribir';
  noteIsEncrypted = !!note.encrypted;
  currentPassphrase = null;
  updateLockToggleUI();

  $('currentNoteId').value = id;
  $('noteTitle').value = note.title || '';
  requestAnimationFrame(autosizeTitle);
  $('noteCategory').value = note.category || '';
  showNotePane(true);
  updateStatusBadge();
  updateBreadcrumbs();
  showSaveIndicator('');

  if (noteIsEncrypted) {
    $('noteContent').value = '';
    startedEmpty = false;
    setMode('read');
  } else {
    $('noteContent').value = note.content || '';
    lastSavedSnapshot = snapshot();
    armAutoStatus();
    updateCharCount();
    if (note.status === 'consolidado' || note.status === 'indice' || isMobile()) setMode('read');
    else setMode('edit');
    api(`/api/notes/${encodeURIComponent(id)}/reviewed`, { method: 'PATCH', quiet: true }).catch(() => {});
  }
  applyFilters($('searchInput').value.trim());
  $('readPane').scrollTop = 0;
  renderNoteLinks();
}

function showLockScreen() {
  if (!CRYPTO_OK) {
    $('readContent').innerHTML = `
    <div class="lock-screen">
      <div class="empty-icon">${icon('lock')}</div>
      <h3>Nota privada</h3>
      <p class="muted">${escapeHtml(CRYPTO_WHY)}</p>
      <a class="btn btn-primary btn-block" href="/ayuda/https">${icon('shield-check', 'icon-sm')}Cómo activar HTTPS</a>
    </div>`;
    return;
  }
  $('readContent').innerHTML = `
    <div class="lock-screen">
      <div class="empty-icon">${icon('lock')}</div>
      <h3>Nota privada</h3>
      <p class="muted">El contenido está cifrado en tu navegador.</p>
      <label class="sr-only" for="unlockInline">Contraseña</label>
      <input type="password" id="unlockInline" class="input" placeholder="Contraseña" autocomplete="off">
      <button type="button" class="btn btn-primary btn-block" id="unlockBtn">Desbloquear</button>
      <p id="unlockError" class="field-error" role="alert" hidden>Contraseña incorrecta.</p>
    </div>`;
  $('unlockInline').addEventListener('keydown', (e) => { if (e.key === 'Enter') unlockCurrentNote(); });
  $('unlockBtn').addEventListener('click', unlockCurrentNote);
  setTimeout(() => $('unlockInline')?.focus(), 50);
}
async function unlockCurrentNote() {
  const pass = $('unlockInline').value;
  if (!pass) return;
  const id = $('currentNoteId').value;
  const note = await api(`/api/notes/${encodeURIComponent(id)}`);
  try {
    const plain = await decryptContent(note.content, pass);
    currentPassphrase = pass;
    $('noteContent').value = plain;
    noteVersion = note.version ?? noteVersion;
    lastSavedSnapshot = snapshot();
    updateCharCount();
    renderReadMode();
    api(`/api/notes/${encodeURIComponent(id)}/reviewed`, { method: 'PATCH', quiet: true }).catch(() => {});
  } catch {
    $('unlockError').hidden = false;
  }
}

// Al guardar a mano: si la nota menciona otras que ya existen y vienen a cuento, se ofrece enlazarlas (una vez por nota
// y visita; nunca se enlaza nada solo). El criterio está en app/autoenlace.py
const linkHinted = new Set();
async function hintLinks(noteId) {
  if (linkHinted.has(noteId)) return;
  const data = await api(`/api/notes/${encodeURIComponent(noteId)}/enlaces-sugeridos`, { quiet: true }).catch(() => null);
  const n = data?.sugerencias.filter((x) => x.recomendada).length;
  if (!n || activeNoteId !== noteId) return;
  linkHinted.add(noteId);
  toast(`Menciona ${plural(n, 'nota')} sin enlazar`, { type: 'info', duration: 7000, action: { label: 'Revisar', onClick: () => suggestLinks() } });
}
// Diálogo de enlaces sugeridos (enlaces-sugeridos.js): de la nota abierta o de todas
async function suggestLinks(todas = false) {
  if (activeNoteId) await flushAutoSave();  // el servidor busca en el .md
  if (conflict) { resolveConflict(); return; }
  EnlacesSugeridos.abrir({
    nota: todas ? null : { id: activeNoteId, title: $('noteTitle').value.trim() },
    hecho: async () => { await loadNotes(); await reloadActiveNote(true); },
  });
}

function snapshot() {
  return JSON.stringify([$('noteTitle').value, $('noteCategory').value, $('noteContent').value, noteIsEncrypted, activeStatus]);
}

function saveNote(silent = false) {
  const run = saveQueue.then(() => doSaveNote(silent));
  saveQueue = run.catch(() => {});
  return run;
}
async function doSaveNote(silent) {
  const id = $('currentNoteId').value;
  if (!id) return;
  clearTimeout(autoSaveTimer);
  autoSaveTimer = null;
  if (conflict) { showSaveIndicator('conflict'); return; }
  const snap = snapshot();
  if (snap === lastSavedSnapshot && noteVersion !== '' && !overwriteNext) {  // nada nuevo (p. ej. dos guardados en cola)
    showSaveIndicator('saved');
    if (!silent) toast('Nota guardada');
    return;
  }
  let contentToSend = $('noteContent').value;
  if (noteIsEncrypted) {
    if (!currentPassphrase) {
      const pass = await askPassphrase('setup', 'Contraseña de esta nota', 'Introduce la contraseña para cifrar y guardar.');
      if (!pass) return;
      currentPassphrase = pass;
    }
    contentToSend = lastSent?.id === id && lastSent.snap === snap ? lastSent.content : await encryptContent(contentToSend, currentPassphrase);
    lastSent = { id, snap, content: contentToSend };
  }
  const payload = {
    title: $('noteTitle').value.trim() || 'Sin título',
    category: $('noteCategory').value,
    content: contentToSend,
    status: activeStatus,
    encrypted: noteIsEncrypted,
  };
  if (noteVersion !== null) payload.base_version = noteVersion;
  if (overwriteNext) payload.overwrite = true;
  showSaveIndicator('saving');
  let res;
  try {
    res = await api(`/api/notes/${encodeURIComponent(id)}`, { method: 'POST', body: payload, quiet: true });
  } catch (err) {
    if (err.status === 409 && err.data?.conflict) {
      if ($('currentNoteId').value === id) { conflict = { id, current: err.data.current }; showSaveIndicator('conflict'); resolveConflict(); }
      return;
    }
    showSaveIndicator('error');
    if (!silent && err.status !== 401) toast(err.message || 'No se pudo guardar la nota', { type: 'error' });
    // Sigue pendiente: se reintenta, y cerrar la nota o salir de la página lo saben
    if (!autoSaveTimer) autoSaveTimer = setTimeout(() => {
      autoSaveTimer = null;
      if ($('currentNoteId').value === id) saveNote(true);
    }, SAVE_RETRY_MS);
    return;
  }
  overwriteNext = false;
  if ($('currentNoteId').value !== id) return;  // se cambió de nota mientras guardaba
  if (res?.version) noteVersion = res.version;
  lastSavedSnapshot = snap;
  if (!autoSaveTimer) showSaveIndicator(snapshot() === snap ? 'saved' : 'pending');
  if (!silent) toast('Nota guardada');
  if (currentMode === 'read' && !noteIsEncrypted) renderReadMode();
  await loadNotes();
  loadFlashcardStats();
  if (!silent && !noteIsEncrypted) hintLinks(id);
}

/* ---------- Conflicto: otro dispositivo guardó esta nota después de que la abrieras ---------- */
let conflictAsking = false;
async function resolveConflict() {
  if (!conflict || conflictAsking) return;
  conflictAsking = true;
  const { id, current } = conflict;
  const gone = !current;
  // Lo del otro, en claro si se puede (una cifrada se intenta abrir con la contraseña de esta sesión)
  const theirsText = async () => {
    if (!current.encrypted) return current.content;
    if (!currentPassphrase) throw new Error('cifrada');
    return decryptContent(current.content, currentPassphrase);
  };
  const choice = await Conflict.ask({
    title: gone ? 'Esta nota se eliminó en otro dispositivo' : 'Esta nota cambió en otro dispositivo',
    message: gone ? 'Lo que has escrito aquí sigue en el editor. Puedes volver a guardarla o cerrarla (tu texto queda en el historial de versiones).'
      : 'Se guardó en otro sitio después de que la abrieras. Lo que has escrito aquí sigue en el editor; la versión que no elijas queda en el historial de versiones.',
    mineLabel: gone ? 'Guardarla otra vez' : 'Quedarme con lo mío',
    theirsLabel: gone ? 'Cerrarla' : 'Recargar la otra',
    diff: gone ? null : async () => {
      let theirs;
      try { theirs = await theirsText(); } catch {
        return '<p class="muted">La otra versión está cifrada con una contraseña distinta: no se puede comparar aquí. Elijas lo que elijas, las dos quedan guardadas.</p>';
      }
      const meta = [];
      if ((current.title || '') !== $('noteTitle').value.trim()) meta.push(`título «${escapeHtml(current.title || '')}»`);
      if ((current.category || '') !== $('noteCategory').value) meta.push(`categoría «${escapeHtml(current.category || '')}»`);
      return (meta.length ? `<p class="tiny conflict-meta">En el otro: ${meta.join(', ')}.</p>` : '')
        + Conflict.renderDiff(Conflict.lineDiff($('noteContent').value, theirs));
    },
    note: noteIsEncrypted ? 'Nota cifrada: tu versión se guarda cifrada también en el historial.' : '',
  });
  conflictAsking = false;
  if (!conflict || conflict.id !== id || $('currentNoteId').value !== id) return;
  if (choice === 'mine') {
    noteVersion = gone ? '' : current.version;
    conflict = null;
    overwriteNext = !gone;
    await saveNote(true);
    if (!conflict && snapshot() === lastSavedSnapshot) toast(gone ? 'Nota guardada de nuevo' : 'Guardada tu versión; la otra queda en el historial');
  } else if (choice === 'theirs') {
    await keepMineInHistory(id);
  } else {
    showSaveIndicator('conflict');  // pendiente: el indicador lo vuelve a abrir
  }
}
async function keepMineInHistory(id) {
  const { current } = conflict;
  let content = $('noteContent').value;
  try {
    if (noteIsEncrypted) content = await encryptContent(content, currentPassphrase);
    await api(`/api/notes/${encodeURIComponent(id)}/versions`, { method: 'POST', body: {
      title: $('noteTitle').value.trim() || 'Sin título', category: $('noteCategory').value, content, status: activeStatus,
      encrypted: noteIsEncrypted,
    } });
  } catch {
    toast('No se pudo guardar tu versión en el historial: sigue en el editor', { type: 'error' });
    return;
  }
  conflict = null;
  clearTimeout(autoSaveTimer);
  autoSaveTimer = null;
  if (!current) {  // borrada en el otro: se cierra (lo escrito está en el historial)
    toast('Tu texto queda en el historial de versiones');
    history.replaceState(null, '', location.pathname);
    showHome();
    await loadNotes();
    return;
  }
  await applyServerNote(current);
  toast('Cargada la otra versión; la tuya está en el historial', { action: { label: 'Ver historial', onClick: openVersions }, duration: 7000 });
}
// Pone en el editor la nota tal como está en el servidor (tras un conflicto)
async function applyServerNote(n) {
  $('noteTitle').value = n.title || '';
  requestAnimationFrame(autosizeTitle);
  $('noteCategory').value = n.category || '';
  activeStatus = n.status || activeStatus;
  noteVersion = n.version;
  if (n.encrypted) {
    let plain = null;
    if (currentPassphrase) { try { plain = await decryptContent(n.content, currentPassphrase); } catch { plain = null; } }
    noteIsEncrypted = true;
    if (plain === null) { currentPassphrase = null; $('noteContent').value = ''; updateLockToggleUI(); lastSavedSnapshot = snapshot(); setMode('read'); return; }
    $('noteContent').value = plain;
  } else {
    noteIsEncrypted = false;
    currentPassphrase = null;
    $('noteContent').value = n.content || '';
  }
  updateLockToggleUI();
  updateStatusBadge();
  updateBreadcrumbs();
  updateCharCount();
  lastSavedSnapshot = snapshot();
  showSaveIndicator('saved');
  if (currentMode === 'read') renderReadMode(); else updatePreview();
  await loadNotes();
}

// PATCH de estado o de título/categoría: la versión nueva vale solo si el archivo era el que esta página tenía
function adoptVersion(r) {
  if (r?.version && r.previous_version && r.previous_version === noteVersion) noteVersion = r.version;
}

function scheduleAutoSave() {
  if (!$('currentNoteId').value) return;
  clearTimeout(autoSaveTimer);
  showSaveIndicator('pending');
  autoSaveTimer = setTimeout(() => saveNote(true), 1000);
}
function flushAutoSave() {
  return autoSaveTimer && snapshot() !== lastSavedSnapshot ? saveNote(true) : saveQueue;
}
window.addEventListener('beforeunload', (e) => {
  if (conflict) { e.preventDefault(); return; }
  if (autoSaveTimer && snapshot() !== lastSavedSnapshot) { saveNote(true); e.preventDefault(); }
});

function showSaveIndicator(state) {
  const el = $('saveIndicator');
  el.className = 'save-indicator ' + state;
  // Con un conflicto pendiente, el indicador lleva el botón que vuelve a abrir el diálogo
  if (state === 'conflict') {
    el.innerHTML = '<button type="button" class="save-conflict-btn" title="Elegir qué versión conservar">'
      + '<span class="scb-long">Cambió en otro dispositivo</span><span class="scb-short" aria-hidden="true">Conflicto</span></button>';
    return;
  }
  el.textContent = { pending: 'Cambios sin guardar', saving: 'Guardando…', saved: 'Guardado', error: 'No se pudo guardar' }[state] || '';
}
$('saveIndicator').addEventListener('click', (e) => { if (conflict && e.target.closest('.save-conflict-btn')) resolveConflict(); });

async function deleteCurrentNote() {
  const id = $('currentNoteId').value;
  if (!id) return;
  const title = $('noteTitle').value || 'esta nota';
  const ok = await uiConfirm(`¿Eliminar «${title}»?`, 'Irá a la papelera: podrás restaurarla durante 30 días.', { confirmLabel: 'Eliminar', danger: true });
  if (!ok) return;
  const res = await api(`/api/notes/${encodeURIComponent(id)}`, { method: 'DELETE' });
  showHome();
  history.replaceState(null, '', location.pathname);
  toast('Nota en la papelera', { action: res.undo_token ? { label: 'Deshacer', onClick: async () => {
    await api(`/api/trash/brain/${res.undo_token}/restore`, { method: 'POST' });
    await loadNotes();
    openNote(id);
  } } : null });
  await loadNotes();
}

function updateStatusBadge() {
  const badge = $('statusBadge');
  badge.dataset.status = activeStatus;
  $('statusBadgeLabel').textContent = STATUS_LABELS[activeStatus] || activeStatus;
}
function toggleStatusMenu(anchor) {
  openMenu(anchor, Object.entries(STATUS_LABELS).map(([value, label]) => ({
    label, checked: value === activeStatus,
    onClick: () => setNoteStatus(value),
  })), { align: 'start' });
}
async function setNoteStatus(status) {
  activeStatus = status;
  updateStatusBadge();
  const id = $('currentNoteId').value;
  if (!id) return;
  if (autoSaveTimer || snapshot() !== lastSavedSnapshot) await saveNote(true);  // lo pendiente, primero
  if (conflict) return;
  const pending = snapshot() !== lastSavedSnapshot;
  showSaveIndicator('saving');
  const r = await api(`/api/notes/${encodeURIComponent(id)}/status`, { method: 'PATCH', body: { status } });
  adoptVersion(r);
  if (!pending) lastSavedSnapshot = snapshot();
  showSaveIndicator(pending ? 'pending' : 'saved');
  await loadNotes();
}

/* Barra del editor: «Insertar» y «Marcar» agrupan lo que antes eran botones sueltos (mismas acciones) */
function openInsertMenu(anchor) {
  openMenu(anchor, [
    { label: 'Enlace externo', icon: 'external-link', onClick: () => wrapSelection('[', '](url)') },
    { label: 'Enlazar una tarea o idea', icon: 'link-2', onClick: linkItemToNote },
    { separator: true },
    { label: 'Tabla', icon: 'table', onClick: insertTableTemplate },
    { label: 'Fórmula LaTeX', icon: 'sigma', onClick: insertFormula },
    { label: 'Bloque de código', icon: 'code', onClick: () => wrapSelection('```\n', '\n```') },
    { label: 'Separador', icon: 'minus', onClick: () => insertLine('---') },
    { separator: true },
    { label: 'Calendario incrustado', icon: 'calendar', onClick: () => insertBlock('```calendario\nvista: agenda\ndías: 7\n```\n') },
    { label: 'Flashcard (pregunta >> respuesta)', icon: 'layers', onClick: insertFlashcardTemplate },
    { label: 'Simulación interactiva', icon: 'play', onClick: insertSimulationTemplate },
  ], { align: 'start' });
}
function openMarkMenu(anchor) {
  openMenu(anchor, [
    { label: 'Para resumir', icon: 'list-collapse', onClick: () => markBlock('resumir') },
    { label: 'Para entender mejor', icon: 'circle-help', onClick: () => markBlock('entender') },
    { label: 'Está mal', icon: 'triangle-alert', onClick: () => markBlock('mal') },
    { label: 'Duda para el profe', icon: 'circle-help', onClick: () => markBlock('duda') },
    { label: 'Entra en examen', icon: 'flag', onClick: () => markBlock('examen') },
    { label: 'Importante', icon: 'star', onClick: () => markBlock('importante') },
  ], { align: 'start' });
}

function openNoteMenu(anchor) {
  openMenu(anchor, [
    { label: 'Guardar ahora', icon: 'save', onClick: () => saveNote(false) },
    { label: 'Dar formato', icon: 'wand-sparkles', onClick: darFormato },
    ...(noteIsEncrypted ? [] : [{ label: 'Recordar sin mirar (recuerdo activo)', icon: 'brain', onClick: () => recordarNota() }]),
    { label: 'Mover selección a nota nueva', icon: 'scissors', onClick: splitSelectionToNewNote },
    { label: 'Copiar enlace a la nota', icon: 'link', onClick: copyNoteLink },
    { label: 'Enlazar tarea o idea…', icon: 'square-check', onClick: linkItemToNote },
    ...(noteIsEncrypted ? [] : [{ label: 'Sugerir enlaces a otras notas', icon: 'waypoints', onClick: () => suggestLinks() }]),
    { label: 'Historial de versiones', icon: 'history', onClick: openVersions },
    { label: 'Proponer flashcards con IA', icon: 'layers', onClick: () => openAiFlashcards() },
    { separator: true },
    { label: 'Eliminar nota', icon: 'trash-2', danger: true, onClick: deleteCurrentNote },
  ]);
}
function copyNoteLink() {
  const title = $('noteTitle').value;
  copyText(`[[${title}]]`).then((ok) => ok ? toast('Enlace copiado: [[' + title + ']]') : toast('No se pudo copiar', { type: 'error' }));
}

/* ---------- Nueva nota ---------- */
function slugify(text) {
  return text.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}
function createNewNotePrompt() {
  $('newNoteTitleInput').value = '';
  $('newNoteCategoryInput').value = activeNoteId ? $('noteCategory').value.trim() : '';
  $('newNoteError').hidden = true;
  openModal('newNoteModal', { focus: '#newNoteTitleInput' });
}
$('newNoteTitleInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); confirmNewNote(); } });
function confirmNewNote() {
  const title = $('newNoteTitleInput').value.trim();
  const err = $('newNoteError');
  if (!title) { $('newNoteTitleInput').focus(); return; }
  const id = slugify(title);
  if (!id) { err.textContent = 'El título necesita al menos una letra o número.'; err.hidden = false; return; }
  if (allNotes.some(n => n.id === id)) { err.textContent = 'Ya existe una nota con ese título.'; err.hidden = false; return; }
  closeModal('newNoteModal');
  createNoteDirect(title, $('newNoteCategoryInput').value.trim() || 'General', id);
}
let justCreated = null;  // la nota recién creada aparece en la lista escribiéndose (makeNoteItem)
function createNoteDirect(title, category, id = slugify(title)) {
  justCreated = { id, at: performance.now() };
  activeNoteId = id;
  activeStatus = 'por-escribir';
  noteIsEncrypted = false;
  currentPassphrase = null;
  updateLockToggleUI();
  $('currentNoteId').value = id;
  $('noteTitle').value = title;
  $('noteCategory').value = category;
  $('noteContent').value = '# ' + title + '\n\n';
  lastSavedSnapshot = '';
  noteVersion = '';  // nueva: si ya existiera (creada en otro dispositivo), 409 en vez de pisarla
  conflict = null;
  armAutoStatus();
  showNotePane(true);
  updateStatusBadge();
  updateBreadcrumbs();
  updateCharCount();
  setMode('edit');
  setNoteUrl(id);
  $('noteLinks').hidden = true;
  saveNote(true);
}

/* ---------- Modo lectura / edición ---------- */
function setMode(mode) {
  currentMode = mode;
  const isEdit = mode === 'edit';
  if (isEdit && noteIsEncrypted && !currentPassphrase) { showLockScreen(); return; }
  $('editorArea').classList.toggle('is-reading', !isEdit);
  $('modeBtnRead').setAttribute('aria-pressed', String(!isEdit));
  $('modeBtnEdit').setAttribute('aria-pressed', String(isEdit));
  $('toolbar').hidden = !isEdit;
  $('readPane').hidden = isEdit;
  $('editPane').hidden = !isEdit;
  if (isEdit) {
    updatePreview();
    if (!isMobile()) setTimeout(() => $('noteContent').focus({ preventScroll: true }), 30);
  } else if (!noteIsEncrypted || currentPassphrase) renderReadMode();
  else showLockScreen();
}

function renderReadMode() {
  const raw = $('noteContent').value;
  const container = $('readContent');
  if (!raw.trim()) {
    container.innerHTML = emptyState({ iconName: 'pencil', title: 'Esta nota está vacía', text: 'Pulsa E o el botón Edición para empezar a escribir.', compact: true });
    return;
  }
  Simulacion.pintar(container, renderMarkdownWithWikiLinks(raw), { auto: true });
  // Si la nota empieza con «# Su título», ese H1 repetiría el título de arriba: se oculta solo al leer (el .md no cambia)
  const first = container.firstElementChild;
  const plain = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  if (first?.tagName === 'H1' && plain(first.textContent) === plain($('noteTitle').value)) first.classList.add('title-echo');
  paintItemLinks(container);
  window.Calendar?.mountEmbeds(container);  // bloques ```calendario
  enhanceRendered(container);
  wireTaskCheckboxes(container, raw);
  renderRelatedNotes();
}

/* Casillas «- [ ]» marcables en modo lectura: cada una es un elemento de la lista
   única de tareas (items.js), así que se marca con la misma acción que en el Inbox
   o en Tareas; el servidor cambia solo esa línea del .md. */
const TASK_LINE_RE = /^(\s*[-*+] \[)([ xX])(\] .+)$/;
function taskLines(raw) {
  const out = [];
  let fence = false;
  raw.split('\n').forEach((line, i) => {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    else if (!fence && TASK_LINE_RE.test(line)) out.push(i);
  });
  return out;
}
function wireTaskCheckboxes(container, raw) {
  const boxes = [...container.querySelectorAll('li > input[type="checkbox"]')];
  const lines = taskLines(raw);
  if (!boxes.length || boxes.length !== lines.length || noteIsEncrypted) return; // si no cuadran, mejor no tocar nada
  boxes.forEach((box, k) => {
    box.disabled = false;
    box.setAttribute('aria-label', box.checked ? 'Desmarcar tarea' : 'Marcar tarea como hecha');
    box.addEventListener('change', async () => {
      const id = activeNoteId;
      const done = box.checked;
      box.disabled = true;
      try {
        if (autoSaveTimer || snapshot() !== lastSavedSnapshot) await saveNote(true); // lo pendiente de guardar, primero
        if (conflict || snapshot() !== lastSavedSnapshot) throw new Error(conflict ? 'Antes elige qué versión de la nota conservar' : 'No se pudo guardar la nota');
        await Items.load();
        const it = Items.state.items.find((i) => i.origin === 'nota' && i.note_id === id && i.note_index === k);
        if (!it) throw new Error('La nota ha cambiado: recárgala');
        await Items.setDone(it.id, done);
        await reloadActiveNote(true);
      } catch (err) {
        box.checked = !done;
        box.disabled = false;
        toast(err.message || 'No se pudo marcar la tarea', { type: 'error' });
      }
    });
  });
}

/* KaTeX (≈ 280 KB) y highlight.js (≈ 120 KB) se piden la primera vez que una nota los necesita */
const lazyLibs = {};
function loadScript(url) {
  return (lazyLibs[url] ||= new Promise((ok, ko) => {
    const s = document.createElement('script');
    s.src = url;
    s.onload = ok;
    s.onerror = () => { delete lazyLibs[url]; ko(new Error(`No se pudo cargar ${url}`)); };
    document.head.appendChild(s);
  }));
}
const libUrl = (k) => $('notesLayout').dataset[k];
const renderMath = (el) => renderMathInElement(el, {
  delimiters: [{ left: '$$', right: '$$', display: true }, { left: '$', right: '$', display: false }],
  throwOnError: false,
});
const highlightCode = (el) => el.querySelectorAll('pre code:not([data-highlighted])').forEach((block) => hljs.highlightElement(block));

function enhanceRendered(container) {
  if (container.textContent.includes('$')) {
    if (window.renderMathInElement) renderMath(container);
    else loadScript(libUrl('katex')).then(() => loadScript(libUrl('autoRender')))
      .then(() => { if (container.isConnected) renderMath(container); }).catch(() => {});
  }
  if (container.querySelector('pre code')) {
    window.NotaLectura?.codeCopy(container);  // botón «Copiar» en cada bloque (N-5)
    if (window.hljs) highlightCode(container);
    else loadScript(libUrl('hljs')).then(() => { if (container.isConnected) highlightCode(container); }).catch(() => {});
  }
  resolveWikiLinks(container);
}

/* A qué nota lleva cada [[enlace]] (enlaces.js, la misma regla que el servidor). Con la lista de notas delante se
   corrigen los que se pintaron antes de tenerla */
let wikiFor = null, wikiFind = null;
function wikiId(text) {
  if (wikiFor !== allNotes) { wikiFor = allNotes; wikiFind = Enlaces.resolutor(allNotes); }
  return wikiFind(text);
}
function resolveWikiLinks(container) {
  if (!allNotes.length) return;
  container.querySelectorAll('.wiki-link[data-wiki]').forEach((a) => {
    const id = wikiId(a.dataset.wiki);
    a.dataset.noteId = id || slugify(a.dataset.wiki);
    a.href = `?note=${encodeURIComponent(a.dataset.noteId)}`;
    a.classList.toggle('missing', !id);
    if (id) a.removeAttribute('title'); else a.title = 'Nota inexistente: pulsa para crearla';
  });
}

/* ---------- Cambios hechos en otra pestaña (Tareas, Inbox, Gestión…) ----------
   Se recarga la lista y, si la nota abierta no tiene cambios sin guardar, también
   su contenido (p. ej. una casilla marcada desde /tareas). */
async function refreshFromOtherTab() {
  await loadNotes();
  await reloadActiveNote();
  renderNoteLinks();
}
// Vuelve a leer la nota abierta si no tiene cambios sin guardar (force: tras marcar una casilla aquí)
async function reloadActiveNote(force = false) {
  const id = activeNoteId;
  const dirty = () => autoSaveTimer || snapshot() !== lastSavedSnapshot;
  if (!id || noteIsEncrypted || conflict || (!force && dirty())) return;
  await saveQueue;  // con un guardado en curso, su versión es la buena
  let note;
  try { note = await api(`/api/notes/${encodeURIComponent(id)}`, { quiet: true }); } catch { return; }
  if (id !== activeNoteId || conflict || dirty()) return;  // se escribió mientras llegaba: lo decide el próximo guardado
  noteVersion = note.version ?? noteVersion;
  if ((note.content || '') === $('noteContent').value) return;
  $('noteContent').value = note.content || '';
  lastSavedSnapshot = snapshot();
  if (currentMode === 'read') renderReadMode(); else updatePreview();
}
onDataChange(/^\/api\/(notes|items|inbox|bulk\/notes)/, refreshFromOtherTab);

/* ---------- Tareas, ideas y rutinas enlazadas ([[tarea:N]]) ---------- */
const ITEM_ICONS = { tarea: 'square-check', idea: 'lightbulb', rutina: 'repeat' };
async function paintItemLinks(container) {
  const links = [...container.querySelectorAll('.item-link[data-item-id]')];
  if (!links.length) return;
  try { await Items.ready(); } catch { return; }
  links.forEach((a) => {
    const it = Items.get(Number(a.dataset.itemId));
    a.classList.toggle('missing', !it);
    a.classList.toggle('is-done', !!it?.done);
    a.innerHTML = it ? `${icon(it.done ? 'circle-check' : ITEM_ICONS[it.type] || 'square-check', 'icon-sm')}<span>${escapeHtml(it.text.split('\n')[0].slice(0, 80))}</span>`
      : `${icon('unlink', 'icon-sm')}<span>Elemento borrado</span>`;
    a.title = it ? `Abrir en Tareas (${it.type})` : 'Ya no existe';
  });
}
// Barra de la cabecera con las tareas e ideas enlazadas (en lectura y en edición): un clic lleva a ellas
async function renderNoteLinks() {
  const id = activeNoteId, bar = $('noteLinks');
  if (!id || noteIsEncrypted) { bar.hidden = true; return; }
  const { items } = await api(`/api/notes/${encodeURIComponent(id)}/links`, { quiet: true }).catch(() => ({ items: [] }));
  if (id !== activeNoteId) return;
  bar.hidden = !items.length;
  bar.innerHTML = items.length ? `<span class="note-links-label">${icon('link', 'icon-sm')}<span class="sr-only">Enlazadas:</span></span>`
    + items.map((it) => `<a href="/tareas?item=${it.id}" class="item-link${it.done ? ' is-done' : ''}" data-item-id="${it.id}" title="Abrir en Tareas">${icon(it.done ? 'circle-check' : ITEM_ICONS[it.type] || 'square-check', 'icon-sm')}<span>${escapeHtml(it.text.split('\n')[0].slice(0, 60))}</span></a>`).join('')
    + `<button type="button" class="btn btn-ghost btn-icon btn-sm" data-call="linkItemToNote" aria-label="Enlazar otra tarea o idea" title="Enlazar otra tarea o idea">${icon('plus', 'icon-sm')}</button>` : '';
}
async function linkItemToNote() {
  const id = activeNoteId;
  if (!id) return;
  if (noteIsEncrypted) { toast('Una nota privada no admite enlaces', { type: 'info' }); return; }
  const picked = await uiPick({
    title: 'Enlazar una tarea o idea', placeholder: 'Busca una tarea, idea o rutina',
    load: async () => {
      await Items.ready();
      const linked = new Set((await api(`/api/notes/${encodeURIComponent(id)}/links`, { quiet: true })).items.map((x) => x.id));
      return Items.state.items.filter((it) => !it.parent_id && !linked.has(it.id) && !(it.origin === 'nota' && it.note_id === id))
        .sort((a, b) => a.done - b.done)
        .map((it) => ({ id: it.id, label: it.text.split('\n')[0].slice(0, 120), sub: `${it.type}${it.done ? ' · hecha' : ''}${it.category ? ' · ' + it.category : ''}`, icon: ITEM_ICONS[it.type] }));
    },
  });
  if (!picked) return;
  if (autoSaveTimer || snapshot() !== lastSavedSnapshot) await saveNote(true);
  if (conflict || snapshot() !== lastSavedSnapshot) { if (!conflict) toast('No se pudo guardar la nota', { type: 'error' }); return; }
  await api(`/api/items/${picked.id}/links`, { method: 'POST', body: { note_id: id } });
  await reloadActiveNote(true);
  await Items.load();
  if (currentMode === 'read') renderReadMode();
  renderNoteLinks();
  toast('Enlazada', { action: { label: 'Ver', onClick: () => { location.href = `/tareas?item=${picked.id}`; } } });
}

/* ---------- Notas relacionadas y enlaces entrantes ---------- */
async function renderRelatedNotes() {
  const id = $('currentNoteId').value;
  if (!id) return;
  const enc = encodeURIComponent(id);
  const [related, back, sug] = await Promise.all([
    api(`/api/notes/${enc}/related`, { quiet: true }).catch(() => ({})),
    api(`/api/notes/${enc}/backlinks`, { quiet: true }).catch(() => ({})),
    noteIsEncrypted ? {} : api(`/api/notes/${enc}/enlaces-sugeridos`, { quiet: true }).catch(() => ({})),
  ]);
  if ($('currentNoteId').value !== id) return; // se cambió de nota mientras cargaba
  const container = $('readContent');
  container.querySelectorAll('.related-notes').forEach((el) => el.remove());
  if (back.backlinks?.length) {
    const box = document.createElement('section');
    box.className = 'related-notes backlinks';
    box.innerHTML = `<h2>Enlazan aquí <span class="badge">${back.backlinks.length}</span></h2><ul class="list">` +
      back.backlinks.map((b) => `<li><a class="list-row" href="?note=${encodeURIComponent(b.id)}" data-open-note="${escapeHtml(b.id)}">
        <span class="row-main"><span class="row-title">${escapeHtml(b.title)}</span>
        <span class="row-sub">${escapeHtml(b.context[0]).replace(/\[\[([^[\]\n]+?)\]\]/g, (_, x) => `<mark>${Enlaces.visible(x)}</mark>`)}</span></span>
        ${icon('chevron-right', 'icon-sm subtle')}</a></li>`).join('') + '</ul>';
    container.appendChild(box);
  }
  if (related.related?.length) {
    const box = document.createElement('section');
    box.className = 'related-notes';
    box.innerHTML = `<h2>Notas relacionadas</h2><div class="chips">` +
      related.related.map(n => `<a href="?note=${encodeURIComponent(n.id)}" class="wiki-link" data-note-id="${escapeHtml(n.id)}">${escapeHtml(n.title)}</a>`).join('') + '</div>';
    container.appendChild(box);
  }
  const sin = [...(sug.sugerencias || []), ...(sug.entrantes || [])].filter((x) => x.recomendada).length;
  if (sin) {
    const box = document.createElement('section');
    box.className = 'related-notes es-hint';
    box.innerHTML = `<button type="button" class="btn btn-tinted btn-sm">${icon('waypoints', 'icon-sm')}Revisar ${plural(sin, 'enlace sugerido', 'enlaces sugeridos')}</button>`;
    box.firstElementChild.addEventListener('click', () => suggestLinks());
    container.appendChild(box);
  }
}

/* ---------- Historial de versiones ---------- */
let versionsDialog = null;
async function openVersions() {
  const id = $('currentNoteId').value;
  if (!id) return;
  await flushAutoSave();
  if (!versionsDialog) {
    versionsDialog = document.createElement('dialog');
    versionsDialog.className = 'modal modal-lg versions-modal';
    versionsDialog.innerHTML = `
      <div class="modal-header"><div><h2>Historial de versiones</h2><p class="modal-sub">Se guarda el estado anterior cada vez que vuelves a editar tras un rato.</p></div>
        <button type="button" class="btn btn-ghost btn-icon modal-close" data-close aria-label="Cerrar">${icon('x')}</button></div>
      <div class="modal-body versions-body"><ul class="list versions-list" role="listbox" aria-label="Versiones"></ul>
        <div class="versions-preview prose" aria-live="polite"></div></div>
      <div class="modal-footer"><span class="tiny subtle versions-info"></span><span class="spacer"></span>
        <button type="button" class="btn" data-close>Cerrar</button>
        <button type="button" class="btn btn-primary" data-restore-version disabled>Restaurar esta versión</button></div>`;
    document.body.appendChild(versionsDialog);
    wireAllDialogs();
  }
  const dlg = versionsDialog;
  const list = dlg.querySelector('.versions-list');
  const preview = dlg.querySelector('.versions-preview');
  const restoreBtn = dlg.querySelector('[data-restore-version]');
  const fmt = new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' });
  list.innerHTML = skeletonRows(4);
  preview.innerHTML = '';
  restoreBtn.disabled = true;
  openModal(dlg);
  const { versions } = await api(`/api/notes/${encodeURIComponent(id)}/versions`);
  if (!versions.length) {
    list.innerHTML = '';
    preview.innerHTML = emptyState({ iconName: 'history', title: 'Aún no hay versiones anteriores', text: 'Aparecerán aquí cuando vuelvas a editar esta nota.', compact: true });
    return;
  }
  list.innerHTML = versions.map((v, i) => `<li><button type="button" class="list-row" role="option" aria-selected="false" data-version="${v.id}">
    <span class="row-main"><span class="row-title">${fmt.format(new Date(v.saved_at * 1000))}</span>
    <span class="row-sub">${timeAgo(v.saved_at)} · ${v.encrypted ? 'cifrada' : `${v.words} palabras`}${i === 0 ? ' · la más reciente' : ''}</span></span></button></li>`).join('');
  let selected = null;
  list.onclick = async (e) => {
    const b = e.target.closest('[data-version]');
    if (!b) return;
    list.querySelectorAll('[data-version]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
    selected = b.dataset.version;
    const v = await api(`/api/notes/${encodeURIComponent(id)}/versions/${selected}`);
    preview.innerHTML = v.encrypted ? emptyState({ iconName: 'lock', title: 'Versión cifrada', text: 'Se puede restaurar; para leerla necesitarás la contraseña.', compact: true })
      : renderMarkdownWithWikiLinks(v.content);
    restoreBtn.disabled = false;
  };
  restoreBtn.onclick = async () => {
    const ok = await uiConfirm('¿Restaurar esta versión?', 'El contenido actual se guarda antes en el historial, así que puedes volver a él.', { confirmLabel: 'Restaurar' });
    if (!ok) return;
    await api(`/api/notes/${encodeURIComponent(id)}/versions/${selected}/restore`, { method: 'POST' });
    closeModal(dlg);
    toast('Versión restaurada');
    await loadNotes();
    openNote(id);
  };
  list.querySelector('[data-version]')?.click();
}

async function splitSelectionToNewNote() {
  if (currentMode !== 'edit') setMode('edit');
  const ta = $('noteContent');
  const s = ta.selectionStart, e = ta.selectionEnd;
  const selectedText = ta.value.substring(s, e).trim();
  if (!selectedText) { toast('Selecciona primero el texto que quieres mover', { type: 'info' }); return; }
  const title = (await uiPrompt('Nueva nota con la selección', { label: 'Título', confirmLabel: 'Crear y enlazar' }))?.trim();
  if (!title) return;
  const newId = slugify(title);
  if (!newId || allNotes.some(n => n.id === newId)) { toast('Ya existe una nota con ese título', { type: 'error' }); return; }
  await api(`/api/notes/${newId}`, { method: 'POST', body: {
    title, category: $('noteCategory').value || 'General', content: selectedText, status: 'por-escribir', encrypted: false,
    base_version: '',  // nunca encima de una que ya exista
  } });
  ta.setRangeText(`[[${title}]]`, s, e, 'end');
  ta.focus();
  scheduleAutoSave();
  updatePreview();
  await loadNotes();
  toast(`Nota «${title}» creada y enlazada`);
}

/* ---------- Repaso ---------- */
// «Repasar» elige una nota y la repasa con recuerdo activo: primero se recuerda sin mirar, luego se abre
async function quickRecall() {
  let data;
  try {
    data = await api('/api/notes/recall', { quiet: true });
  } catch {
    toast('Todavía no hay notas con contenido que repasar', { type: 'info' });
    return;
  }
  if (data.note_id) recordarNota(data.note_id, { abrirDespues: true });
}

/* Recuerdo activo (reto de 30 días): escribir lo que se recuerda de una nota sin verla, compararlo con la nota y
   puntuar cuánto se recordaba. Lo escrito no se guarda; el repaso sí (/api/notes/{id}/recuerdo → actividad_log). */
async function recordarNota(id = activeNoteId, { abrirDespues = false } = {}) {
  if (!id) return;
  let titulo, contenido;
  if (id === activeNoteId) {
    if (noteIsEncrypted) { toast('Las notas privadas no se repasan aquí', { type: 'info' }); return; }
    titulo = $('noteTitle').value; contenido = $('noteContent').value;
  } else {
    try {
      const n = await api(`/api/notes/${encodeURIComponent(id)}`, { quiet: true });
      if (n.encrypted) { openNote(id); return; }
      titulo = n.title; contenido = n.content || '';
    } catch { toast('No se pudo abrir la nota', { type: 'error' }); return; }
  }
  const apartados = [...contenido.matchAll(/^#{1,4}\s+(.+)$/gm)].map((m) => m[1].trim()).filter((t) => t && t !== titulo).slice(0, 30);
  const dlg = crearModalFormulario(`Recordar: ${titulo}`, `
    <div class="rc-paso" data-paso="1">
      <p class="small muted">Sin mirar la nota, escribe todo lo que recuerdes: ideas clave, definiciones, ejemplos, relaciones. Lo que escribas no se guarda.</p>
      <label class="sr-only" for="rcTexto">Lo que recuerdas</label>
      <textarea class="input rc-texto" id="rcTexto" rows="9" placeholder="Lo que recuerdo…"></textarea>
      ${apartados.length ? `<details class="rc-pistas"><summary class="small">Ver solo los títulos de sus apartados</summary><ul class="small">${apartados.map((a) => `<li>${escapeHtml(a)}</li>`).join('')}</ul></details>` : ''}
    </div>
    <div class="rc-paso rc-comparar" data-paso="2" hidden>
      <div class="rc-col"><h3 class="rc-h">Lo que recordaste</h3><div class="rc-mio small" id="rcMio"></div></div>
      <div class="rc-col"><h3 class="rc-h">La nota</h3><div class="prose rc-nota" id="rcNota"></div></div>
      <fieldset class="rc-nivel"><legend class="small">¿Cuánto recordabas?</legend>
        <div class="rc-nivel-btns">
          <button type="button" class="btn" data-rc-calidad="1">Casi nada</button>
          <button type="button" class="btn" data-rc-calidad="2">Una parte</button>
          <button type="button" class="btn btn-primary" data-rc-calidad="3">Casi todo</button>
        </div></fieldset>
    </div>`, { clase: 'modal-lg rc-dialog', guardar: 'Comprobar', claseFormulario: 'rc-form' });
  const form = dlg.querySelector('form');
  const submit = dlg.querySelector('[type=submit]');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const mio = $('rcTexto').value.trim();
    $('rcMio').innerHTML = mio ? escapeHtml(mio).replace(/\n/g, '<br>') : '<span class="muted">No escribiste nada: compara de memoria.</span>';
    const nota = $('rcNota');
    nota.innerHTML = renderMarkdownWithWikiLinks(contenido);
    const h1 = nota.firstElementChild;  // «# Título» repetiría el título del diálogo
    if (h1?.tagName === 'H1' && h1.textContent.trim().toLowerCase() === String(titulo).trim().toLowerCase()) h1.remove();
    enhanceRendered(nota);
    dlg.querySelector('[data-paso="1"]').hidden = true;
    dlg.querySelector('[data-paso="2"]').hidden = false;
    submit.hidden = true;
    dlg.querySelector('[data-rc-calidad="2"]').focus();
  });
  dlg.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-rc-calidad]');
    if (!b) return;
    try {
      await api(`/api/notes/${encodeURIComponent(id)}/recuerdo`, { method: 'POST', body: { calidad: Number(b.dataset.rcCalidad) }, quiet: true });
    } catch { toast('No se pudo apuntar el repaso', { type: 'error' }); return; }
    toast('Repaso apuntado');
    closeModal(dlg);
    if (abrirDespues && id !== activeNoteId) openNote(id);
  });
  // Tiempo automático: recordar y comparar cuenta para «Releer notas»
  ['input', 'scroll', 'pointerdown', 'keydown'].forEach((ev) => dlg.addEventListener(ev, () => window.TiempoAuto?.toque('recuerdo'), { passive: true, capture: true }));
  window.TiempoAuto?.toque('recuerdo');
  openModal(dlg, { focus: '#rcTexto', onClose: () => dlg.remove() });
}

/* ---------- Anotaciones ---------- */
const ANNOT_LABELS = { resumir: 'Resumir', entender: 'Entender mejor', mal: 'Está mal', duda: 'Duda para el profe', examen: 'Entra en examen', importante: 'Importante' };
async function openAnnotationsModal() {
  $('healthModalTitle').textContent = 'Anotaciones pendientes';
  $('healthContent').innerHTML = skeletonRows(5);
  openModal('healthModal');
  const data = await api('/api/annotations');
  if (!data.annotations.length) {
    $('healthContent').innerHTML = emptyState({ iconName: 'pin', title: 'Nada pendiente', text: 'Marca bloques al editar: R (resumir), E (entender), error, duda para el profe, entra en examen o importante.', compact: true });
    return;
  }
  $('healthContent').innerHTML = `<ul class="list">${data.annotations.map(a => `
    <li><a class="list-row" href="?note=${encodeURIComponent(a.note_id)}" data-open-note="${escapeHtml(a.note_id)}">
      <span class="annotation-block" data-tag="${a.tag}"><span class="annot-label">${ANNOT_LABELS[a.tag] || a.tag}</span></span>
      <span class="row-main"><span class="row-title">${escapeHtml(a.text)}</span><span class="row-sub">${escapeHtml(a.note_title)}</span></span>
      ${icon('chevron-right', 'icon-sm subtle')}</a></li>`).join('')}</ul>`;
}

/* ---------- Render Markdown: wikilinks + fórmulas + simulaciones + anotaciones ---------- */
function renderMarkdownWithWikiLinks(raw) {
  const mathStore = [], simStore = [], annotStore = [], wikiStore = [], codeStore = [];
  // Lo de dentro de un bloque de código o de `código` no se interpreta: allí [[1, 2]] es una matriz y $x una variable
  let processed = raw.replace(/```sim[ \t]*\r?\n([\s\S]*?)```/g, (_, code) => { simStore.push(code); return `@@SIM${simStore.length - 1}@@`; });
  processed = processed.replace(/^[ \t]*(```|~~~)[\s\S]*?^[ \t]*\1[ \t]*$|`[^`\n]+`/gm, (code) => { codeStore.push(code); return `@@CODIGO${codeStore.length - 1}@@`; });
  processed = processed.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => { mathStore.push({ expr, display: true }); return `@@MATH${mathStore.length - 1}@@`; });
  processed = processed.replace(/\$([^\$\n]+?)\$/g, (_, expr) => { mathStore.push({ expr, display: false }); return `@@MATH${mathStore.length - 1}@@`; });
  processed = processed.replace(/\[\[(?:tarea|idea|rutina|item):(\d+)\]\]/g, (_, id) => `@@ITEMLINK@@${id}@@`);
  // Por índice y no con el texto dentro: «[[Título|texto]]» en una tabla partiría la celda por la barra
  processed = processed.replace(/\[\[([^[\]\n]+?)\]\]/g, (_, link) => { wikiStore.push(link); return `@@WIKI${wikiStore.length - 1}@@`; });
  processed = processed.replace(/\{\{(resumir|entender|mal|duda|examen|importante):([\s\S]+?)\}\}/g, (_, tag, text) => { annotStore.push({ tag, text: text.trim() }); return `@@ANNOT${annotStore.length - 1}@@`; });
  const conCodigo = (t) => t.replace(/@@CODIGO(\d+)@@/g, (m, i) => codeStore[i] ?? m);

  // El HTML de marked se sanea ANTES de reinsertar nuestros marcadores (todo escapado).
  let html = renderMarkdown(conCodigo(processed));
  html = html.replace(/@@ANNOT(\d+)@@/g, (m, idx) => {
    const a = annotStore[idx];
    if (!a) return m;
    return `<mark class="annotation-block" data-tag="${a.tag}"><span class="annot-label">${ANNOT_LABELS[a.tag]}</span>${renderMarkdown(conCodigo(a.text), { inline: true })}</mark>`;
  });
  html = html.replace(/@@WIKI(\d+)@@/g, (m, idx) => {
    if (wikiStore[idx] === undefined) return m;
    const to = Enlaces.destino(wikiStore[idx]), id = (allNotes.length && wikiId(to)) || slugify(to);
    return `<a href="?note=${encodeURIComponent(id)}" class="wiki-link" data-note-id="${escapeHtml(id)}" data-wiki="${escapeHtml(to)}">${escapeHtml(Enlaces.visible(wikiStore[idx]))}</a>`;
  });
  // Enlace a una tarea, idea o rutina ([[tarea:N]], app/links.py): ficha con su texto actual
  html = html.replace(/@@ITEMLINK@@(\d+)@@/g, (_, id) =>
    `<a href="/tareas?item=${id}" class="item-link" data-item-id="${id}">${icon('square-check', 'icon-sm')}<span>Elemento ${id}</span></a>`);
  html = html.replace(/@@MATH(\d+)@@/g, (_, idx) => {
    const m = mathStore[parseInt(idx, 10)];
    if (!m) return _;
    const delim = m.display ? '$$' : '$';
    return `<span class="katex-source">${delim}${escapeHtml(m.expr)}${delim}</span>`;
  });
  return html.replace(/<p>@@SIM(\d+)@@<\/p>|@@SIM(\d+)@@/g, (m, i1, i2) => (simStore[i1 ?? i2] === undefined ? m : Simulacion.html(simStore[i1 ?? i2])));
}

// Delegación: wikilinks y notas en listas, sin onclick inline (las simulaciones, en simulacion.js)
document.addEventListener('click', (e) => {
  const link = e.target.closest('.wiki-link[data-note-id], [data-open-note]');
  if (link) {
    e.preventDefault();
    const id = link.dataset.noteId || link.dataset.openNote;
    if (link.closest('dialog')) closeModal(link.closest('dialog'));
    openNote(id, link.dataset.wiki);
  }
});

function markBlock(tag) {
  const ta = $('noteContent');
  const s = ta.selectionStart, e = ta.selectionEnd;
  const sel = ta.value.substring(s, e);
  if (!sel.trim()) { toast('Selecciona primero el bloque que quieres marcar', { type: 'info' }); return; }
  ta.setRangeText(`{{${tag}:${sel}}}`, s, e, 'end');
  ta.focus();
  scheduleAutoSave();
  updatePreview();
}

/* ---------- Atajos ---------- */
document.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = tag === 'input' || tag === 'textarea';
  if (document.querySelector('dialog[open]')) return;
  if (e.key.toLowerCase() === 'e' && !typing && !e.ctrlKey && !e.metaKey && activeNoteId && currentMode === 'read') { e.preventDefault(); setMode('edit'); }
  if (e.key === 'Escape' && currentMode === 'edit' && activeNoteId && !$('previewPane').classList.contains('mobile-open')) setMode('read');
  if (e.key === 'Escape' && $('previewPane').classList.contains('mobile-open')) closeMobilePreview();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && activeNoteId) { e.preventDefault(); saveNote(false); }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f' && activeNoteId) { e.preventDefault(); darFormato(); }
  if (e.key === '/' && !typing) { e.preventDefault(); $('searchInput').focus(); }
});

/* ---------- Barra de formato ---------- */
function afterEdit() { $('noteContent').focus(); updateCharCount(); scheduleAutoSave(); updatePreview(); }
function wrapSelection(before, after) {
  const ta = $('noteContent');
  const s = ta.selectionStart, e = ta.selectionEnd;
  const sel = ta.value.substring(s, e);
  ta.setRangeText(sel ? before + sel + after : before + 'texto' + after, s, e, 'end');
  if (!sel) { ta.selectionStart = s + before.length; ta.selectionEnd = s + before.length + 5; }
  afterEdit();
}
function insertHeading(level) {
  const ta = $('noteContent');
  const s = ta.selectionStart, e = ta.selectionEnd;
  const lineStart = ta.value.lastIndexOf('\n', s - 1) + 1;
  const sel = ta.value.substring(s, e).trim();
  if (!sel) {
    const lineEnd = ta.value.indexOf('\n', s) === -1 ? ta.value.length : ta.value.indexOf('\n', s);
    const line = ta.value.slice(lineStart, lineEnd).replace(/^#{1,6}\s+/, '');
    ta.setRangeText('#'.repeat(level) + ' ' + (line || 'Título'), lineStart, lineEnd, 'end');
  } else ta.setRangeText('#'.repeat(level) + ' ' + sel, s, e, 'end');
  afterEdit();
}
// Sin nada seleccionado abre las sugerencias (wiki-autocompletar.js); con una selección, la enlaza si ya es el nombre de
// una nota y, si no, deja elegir a cuál: [[Nota|lo seleccionado]]
function insertWikiLink() {
  const ta = $('noteContent');
  const s = ta.selectionStart, e = ta.selectionEnd;
  const sel = ta.value.substring(s, e).trim().replace(/[[\]|\n]+/g, ' ');
  if (sel && wikiId(sel)) { ta.setRangeText(`[[${sel}]]`, s, e, 'end'); afterEdit(); return; }
  ta.setRangeText(sel ? `[[|${sel}]]` : '[[', s, e, 'start');
  ta.selectionStart = ta.selectionEnd = s + 2;
  ta.focus();
  updateCharCount(); scheduleAutoSave(); updatePreview();
  WikiAuto.abrir();
}
function insertLine(prefix) {
  const ta = $('noteContent');
  const pos = ta.value.lastIndexOf('\n', ta.selectionStart - 1) + 1;
  ta.setRangeText(prefix, pos, pos, 'end');
  afterEdit();
}
function insertTask() { insertLine('- [ ] '); }
function insertList(ordered) {
  const ta = $('noteContent');
  const s = ta.selectionStart, e = ta.selectionEnd;
  const blockStart = ta.value.lastIndexOf('\n', s - 1) + 1;
  let blockEnd = ta.value.indexOf('\n', e);
  if (blockEnd === -1) blockEnd = ta.value.length;
  const lines = ta.value.slice(blockStart, blockEnd).split('\n');
  const already = lines.every(l => l.trim() === '' || (ordered ? /^\s*\d+\.\s/.test(l) : /^\s*[-*]\s/.test(l)));
  let counter = 1;
  const newLines = lines.map(line => {
    if (line.trim() === '') return line;
    const indent = (line.match(/^(\s*)/) || ['', ''])[1];
    const content = line.replace(/^(\s*)([-*]|\d+\.)\s+/, '').trimStart();
    if (already) return indent + content;
    return ordered ? `${indent}${counter++}. ${content}` : `${indent}- ${content}`;
  });
  ta.setRangeText(newLines.join('\n'), blockStart, blockEnd, 'end');
  afterEdit();
}
function handleListEnter(e) {
  const ta = e.target;
  const pos = ta.selectionStart;
  const lineStart = ta.value.lastIndexOf('\n', pos - 1) + 1;
  const currentLine = ta.value.slice(lineStart, pos);
  const taskM = currentLine.match(/^(\s*)([-*]) \[[ xX]\]\s(.*)$/);
  const bulletM = currentLine.match(/^(\s*)([-*])\s(.*)$/);
  const numberM = currentLine.match(/^(\s*)(\d+)\.\s(.*)$/);
  const match = taskM || bulletM || numberM;
  if (!match) return;
  const [, indent, marker, content] = match;
  e.preventDefault();
  if (content.trim() === '') { ta.setRangeText('', lineStart, pos, 'end'); afterEdit(); return; }
  const next = taskM ? `${indent}${marker} [ ] ` : bulletM ? `${indent}${marker} ` : `${indent}${parseInt(marker, 10) + 1}. `;
  ta.setRangeText(`\n${next}`, pos, pos, 'end');
  afterEdit();
}
function insertBlock(text) {
  const ta = $('noteContent');
  const s = ta.selectionStart;
  const before = ta.value.slice(0, s);
  const prefix = before.length && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : '';
  ta.setRangeText(prefix + text, s, s, 'end');
  afterEdit();
}
function insertTableTemplate() {
  insertBlock('| Columna 1 | Columna 2 | Columna 3 |\n| --- | --- | --- |\n| dato | dato | dato |\n| dato | dato | dato |\n\n');
}
function insertFormula() {
  const ta = $('noteContent');
  const s = ta.selectionStart, e = ta.selectionEnd;
  const sel = ta.value.substring(s, e);
  const text = sel ? `$${sel}$` : '$f = m \\cdot a$';
  ta.setRangeText(text, s, e, 'end');
  if (!sel) { ta.selectionStart = s + 1; ta.selectionEnd = s + text.length - 1; }
  afterEdit();
}
// Punto de partida para una simulación: un péndulo con un control. Lo que aporta SIM está en core/sim.html
const SIM_PLANTILLA = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><title>Péndulo simple</title></head><body>
<canvas id="c"></canvas>
<label>Longitud <input id="l" type="range" min="0.2" max="2" step="0.1" value="1"> <output id="lv"></output></label>
<p id="txt"></p>
<script>
const l = document.getElementById('l');
SIM.lienzo(document.getElementById('c'), 240, (ctx, ancho, alto, t) => {
  const L = +l.value, w = Math.sqrt(9.81 / L), a = 0.5 * Math.cos(w * t);
  const x0 = ancho / 2, y0 = 20, px = L * (alto - 60) / 2, x = x0 + px * Math.sin(a), y = y0 + px * Math.cos(a);
  ctx.strokeStyle = SIM.color('linea'); ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x, y); ctx.stroke();
  ctx.fillStyle = SIM.color('acento'); ctx.beginPath(); ctx.arc(x, y, 12, 0, 7); ctx.fill();
  document.getElementById('lv').textContent = L.toFixed(1).replace('.', ',') + ' m';
  document.getElementById('txt').textContent = 'Periodo: ' + (2 * Math.PI / w).toFixed(2).replace('.', ',') + ' s';
});
<\/script></body></html>`;
function insertSimulationTemplate() { insertBlock(`\`\`\`sim\n${SIM_PLANTILLA}\n\`\`\`\n`); }
function insertFlashcardTemplate() { insertBlock('¿Pregunta de repaso? >> Respuesta breve\n'); }

$('noteContent').addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey) {
    const k = e.key.toLowerCase();
    if (k === 'b') { e.preventDefault(); wrapSelection('**', '**'); }
    if (k === 'i') { e.preventDefault(); wrapSelection('*', '*'); }
    if (k === 'k') { e.preventDefault(); insertWikiLink(); }
  } else if (e.key === 'Enter' && !e.shiftKey) handleListEnter(e);
});

WikiAuto.mount($('noteContent'), { notas: () => allNotes, actual: () => activeNoteId, cambiar: () => afterEdit() });

/* ---------- Dar formato (formato.js decide, dar-formato.js lo enseña): vale leyendo y editando ---------- */
function darFormato() {
  if (!activeNoteId) return;
  if (noteIsEncrypted && !currentPassphrase) { showLockScreen(); return; }
  const id = activeNoteId, ta = $('noteContent'), antes = ta.value;
  if (!antes.trim()) { toast('La nota está vacía: no hay nada que decorar', { type: 'info' }); return; }
  const poner = (texto) => {
    const arriba = ta.scrollTop, cursor = Math.min(ta.selectionStart, texto.length);
    ta.value = texto;
    ta.setSelectionRange(cursor, cursor);
    ta.scrollTop = arriba;
    updateCharCount();
    updatePreview();
    if (currentMode === 'read') renderReadMode();
    saveNote(true);
  };
  DarFormato.abrir({
    texto: antes,
    titulo: $('noteTitle').value,
    ia: noteIsEncrypted ? null : () => openAiCorrect(),
    pintar: (caja, md) => { Simulacion.pintar(caja, renderMarkdownWithWikiLinks(md)); paintItemLinks(caja); enhanceRendered(caja); },
    aplicar: (texto, n) => {
      if (activeNoteId !== id || ta.value !== antes) { toast('La nota ha cambiado mientras tanto: vuelve a pulsar «Dar formato»', { type: 'info' }); return; }
      poner(texto);
      toast(`Formato aplicado: ${plural(n, 'cambio')}`, { duration: 9000, action: { label: 'Deshacer', onClick: () => {
        if (activeNoteId !== id || ta.value !== texto) { toast('Has seguido escribiendo: recupera la de antes en ⋯ → Historial de versiones', { type: 'info' }); return; }
        poner(antes);
        toast('Formato deshecho', { type: 'info' });
      } } });
    },
  });
}

/* Pegar imágenes directamente en el editor */
$('noteContent').addEventListener('paste', async (e) => {
  const items = Array.from(e.clipboardData?.items || []).filter(i => i.type.startsWith('image/'));
  if (!items.length) return;
  e.preventDefault();
  const formData = new FormData();
  formData.append('image', items[0].getAsFile());
  showSaveIndicator('saving');
  try {
    const data = await api('/api/upload-image', { method: 'POST', body: formData });
    const ta = $('noteContent');
    ta.setRangeText(`![](${data.url})`, ta.selectionStart, ta.selectionStart, 'end');
    afterEdit();
  } catch { showSaveIndicator('error'); }
});

/* ---------- Previsualización ---------- */
function setPreview(pct) {
  currentPreviewPct = pct;
  try { localStorage.setItem('previewPct', String(pct)); } catch {}
  document.querySelectorAll('[data-pv]').forEach(b => b.setAttribute('aria-pressed', String(parseInt(b.dataset.pv, 10) === pct)));
  $('previewPane').classList.toggle('is-hidden', pct === 0);
  updatePreview();
}
function openMobilePreview() {
  updatePreview(true);
  $('previewPane').classList.add('mobile-open');
  $('previewPane').querySelector('button')?.focus();
}
function closeMobilePreview() {
  $('previewPane').classList.remove('mobile-open');
  $('noteContent').focus({ preventScroll: true });
}
let previewTimer;
function updatePreview(force = false) {
  const pane = $('previewPane');
  const visible = force || pane.classList.contains('mobile-open') || (!pane.classList.contains('is-hidden') && pane.offsetParent !== null);
  if (!visible) return;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    const container = $('previewContent');
    Simulacion.pintar(container, renderMarkdownWithWikiLinks($('noteContent').value));
    paintItemLinks(container);
    window.Calendar?.mountEmbeds(container);
    enhanceRendered(container);
  }, force ? 0 : 120);
}

function updateCharCount() {
  const content = $('noteContent').value.trim();
  const words = content ? content.split(/\s+/).length : 0;
  $('charCount').textContent = `${words} palabra${words === 1 ? '' : 's'}`;
}
$('noteContent').addEventListener('input', () => { autoStartWriting(); updateCharCount(); updatePreview(); scheduleAutoSave(); window.TiempoAuto?.toque('notas'); });

/* Una nota vacía en «por escribir» pasa sola a «en desarrollo» al empezar a escribir.
   Solo esa transición: si luego se vuelve a poner «por escribir» a mano, se respeta. */
let startedEmpty = false;
function isBodyEmpty(raw) {
  return !String(raw || '').replace(/^\s*#\s+[^\n]*\n?/, '').trim();
}
function armAutoStatus() {
  startedEmpty = activeStatus === 'por-escribir' && !noteIsEncrypted && isBodyEmpty($('noteContent').value);
}
function autoStartWriting() {
  if (!startedEmpty || activeStatus !== 'por-escribir' || isBodyEmpty($('noteContent').value)) return;
  startedEmpty = false;
  activeStatus = 'en-desarrollo';
  updateStatusBadge();
  toast('La nota pasa a «En desarrollo»', { type: 'info', duration: 2200 });
}
// La pestaña del navegador lleva el título de la nota abierta (y «Notas» en la portada)
function syncTabTitle() {
  const t = activeNoteId ? $('noteTitle').value.trim() : '';
  document.title = `${t || 'Notas'} · Panel`;
}
function autosizeTitle() {
  const t = $('noteTitle');
  syncTabTitle();
  if (CSS.supports('field-sizing', 'content')) return;
  t.style.height = 'auto';
  t.style.height = t.scrollHeight + 'px';
}
$('noteTitle').addEventListener('input', () => { autosizeTitle(); scheduleAutoSave(); });
$('noteTitle').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); setMode('edit'); $('noteContent').focus(); } });

/* ---------- Flashcards (SM-2) ---------- */
async function loadFlashcardStats() {
  try {
    const data = await api('/api/flashcards/stats', { quiet: true });
    const badge = $('fcDueBadge');
    badge.textContent = data.due;
    badge.hidden = !data.due;
  } catch {}
}
async function openFlashcardsModal() {
  $('fcCardArea').innerHTML = '<span class="skeleton skeleton-title"></span><span class="skeleton skeleton-line" style="width:60%"></span>';
  $('fcGradeButtons').hidden = true;
  $('fcRevealBtn').hidden = true;
  openModal('flashcardsModal', { onClose: loadFlashcardStats, focus: '#fcRevealBtn' });
  const data = await api('/api/flashcards/due?limit=30');
  fcQueue = data.cards;
  fcIndex = 0;
  fcBien = 0;
  showNextFlashcard();
}
function showNextFlashcard() {
  const area = $('fcCardArea');
  $('fcProgress').textContent = fcQueue.length && fcIndex < fcQueue.length ? `${fcIndex + 1} de ${fcQueue.length}` : '';
  if (!fcQueue.length || fcIndex >= fcQueue.length) {
    area.innerHTML = emptyState({ iconName: 'circle-check', title: fcQueue.length ? '¡Repaso terminado!' : 'Nada que repasar', text: (fcQueue.length ? `${fcBien} de ${fcQueue.length} bien o fácil. ` : '') + 'No quedan tarjetas pendientes por ahora. Crea más con «pregunta >> respuesta».', compact: true });
    $('fcGradeButtons').hidden = true;
    $('fcRevealBtn').hidden = true;
    if (fcQueue.length) window.Fx?.logro(area.querySelector('.icon') || area);
    return;
  }
  fcCurrentCard = fcQueue[fcIndex];
  area.innerHTML = `<div class="fc-question">${escapeHtml(fcCurrentCard.question)}</div>
    <a class="fc-source" href="?note=${encodeURIComponent(fcCurrentCard.note_id)}" data-open-note="${escapeHtml(fcCurrentCard.note_id)}">${escapeHtml(fcCurrentCard.note_title || '')}</a>`;
  $('fcGradeButtons').hidden = true;
  $('fcRevealBtn').hidden = false;
  $('fcRevealBtn').focus();
}
// La cara que se va queda un momento encima (una copia, fuera del foco y del lector de pantalla) y sale sola
function fcCopia(keyframes, opts) {
  if (!window.Mov || Mov.reduce()) return false;
  const area = $('fcCardArea'), copia = area.cloneNode(true);
  copia.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
  copia.removeAttribute('id');
  copia.setAttribute('aria-hidden', 'true');
  copia.inert = true;
  copia.classList.add('fc-copia');
  Object.assign(copia.style, { left: `${area.offsetLeft}px`, top: `${area.offsetTop}px`, width: `${area.offsetWidth}px`, height: `${area.offsetHeight}px` });
  area.after(copia);
  copia.animate(keyframes, { fill: 'forwards', ...opts }).finished.catch(() => {}).then(() => copia.remove());
  return true;
}
function revealFlashcardAnswer() {
  window.TiempoAuto?.toque('flashcards');
  window.Sonido?.play('voltear');
  // Media vuelta: la pregunta gira hasta quedar de canto y la respuesta llega desde el otro lado
  if (fcCopia([{ transform: 'perspective(1100px) rotateY(0)' }, { transform: 'perspective(1100px) rotateY(-90deg)' }], { duration: 150, easing: 'ease-in' })) {
    $('fcCardArea').animate([{ transform: 'perspective(1100px) rotateY(90deg)' }, { transform: 'none' }], { duration: 340, delay: 150, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' });
  }
  $('fcCardArea').insertAdjacentHTML('beforeend', `<div class="fc-answer">${escapeHtml(fcCurrentCard.answer)}</div>`);
  $('fcRevealBtn').hidden = true;
  $('fcGradeButtons').hidden = false;
  $('fcGradeButtons').querySelector('[data-q="4"]').focus();
}
async function gradeFlashcard(quality) {
  window.TiempoAuto?.toque('flashcards');
  const r = await api(`/api/flashcards/${fcCurrentCard.id}/review`, { method: 'POST', body: { quality } });
  const bien = quality >= 4;
  if (bien) fcBien++;
  window.Sonido?.play(bien ? 'acierto' : 'fallo');
  // Sale hacia la derecha si se sabía y hacia la izquierda si no; la siguiente sube desde detrás
  const lado = bien ? 1 : -1;
  if (fcCopia([{ transform: 'none', opacity: 1 }, { transform: `translateX(${lado * 70}%) rotate(${lado * 7}deg)`, opacity: 0 }], { duration: 300, easing: 'cubic-bezier(0.4, 0, 0.7, 0.4)' })) {
    $('fcCardArea').animate([{ transform: 'scale(0.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], { duration: 340, delay: 60, easing: 'cubic-bezier(0.16, 1, 0.3, 1)', fill: 'backwards' });
  }
  if (r?.completado) toast(`«${r.completado.titulo}» hecho: no quedan flashcards pendientes`, { type: 'success', duration: 6000 });
  fcIndex++;
  showNextFlashcard();
}
document.addEventListener('keydown', (e) => {
  if (!$('flashcardsModal').open) return;
  if (e.key === ' ' && !$('fcRevealBtn').hidden) { e.preventDefault(); revealFlashcardAnswer(); }
  const map = { '1': 0, '2': 2, '3': 4, '4': 5 };
  if (map[e.key] !== undefined && !$('fcGradeButtons').hidden) gradeFlashcard(map[e.key]);
});

/* ---------- Racha ---------- */
async function loadStreak() {
  try {
    const data = await api('/api/streak', { quiet: true });
    $('streakBadge').querySelector('span').textContent = data.streak;
    $('streakBadge').title = `${data.streak} día${data.streak === 1 ? '' : 's'} seguidos estudiando`;
  } catch {}
}

/* ---------- Salud del cerebro ---------- */
function noteLinkRow(n, trail = '') {
  return `<li><a class="list-row" href="?note=${encodeURIComponent(n.id)}" data-open-note="${escapeHtml(n.id)}">
    <span class="row-main row-title">${escapeHtml(n.title || n.id)}</span>${trail}${icon('chevron-right', 'icon-sm subtle')}</a></li>`;
}
async function openHealthModal() {
  $('healthModalTitle').textContent = 'Salud del cerebro';
  $('healthContent').innerHTML = skeletonRows(6);
  openModal('healthModal');
  const data = await api('/api/brain-health');
  const section = (title, count, body) => `<section class="health-section"><h3>${title}<span class="badge">${count}</span></h3>${body}</section>`;
  $('healthContent').innerHTML =
    section('Notas sin enlaces', data.orphans.length, data.orphans.length
      ? `<ul class="list">${data.orphans.map(n => noteLinkRow(n)).join('')}</ul>`
      : '<p class="muted small">Todas las notas están conectadas.</p>') +
    section('Sin tocar en más de 2 meses', data.stale.length, data.stale.length
      ? `<ul class="list">${data.stale.map(n => noteLinkRow(n, `<span class="row-trail">${timeAgo(n.last_modified)}</span>`)).join('')}</ul>`
      : '<p class="muted small">Nada desactualizado.</p>') +
    section('Por escribir, por categoría', data.pending_by_category.reduce((a, c) => a + c.n, 0), data.pending_by_category.length
      ? `<ul class="list">${data.pending_by_category.map(c => `<li class="list-row"><span class="row-main row-title">${escapeHtml(c.category)}</span><span class="badge">${c.n}</span></li>`).join('')}</ul>`
      : '<p class="muted small">Sin pendientes.</p>') +
    `<p class="tiny subtle" style="margin-top:var(--sp-4)">${plural(data.total_notes, 'nota')} en total</p>`;
}

/* ---------- Gestor rápido de título / categoría ---------- */
function openManagerModal() {
  $('managerSearch').value = '';
  renderManagerTable();
  openModal('managerModal', { focus: '#managerSearch' });
}
$('managerSearch').addEventListener('input', renderManagerTable);
function managerFiltered() {
  const query = ($('managerSearch').value || '').toLowerCase();
  return allNotes.filter(n => (n.title || '').toLowerCase().includes(query) || (n.category || '').toLowerCase().includes(query))
    .sort((a, b) => (a.category || '').localeCompare(b.category || '', 'es') || (a.title || '').localeCompare(b.title || '', 'es'));
}
function renderManagerTable() {
  const sorted = managerFiltered();
  $('managerTableWrap').innerHTML = sorted.length ? `
    <div class="table-wrap" style="max-height:min(60vh,560px)"><table class="table manager-table">
      <thead><tr><th style="width:38%">Título</th><th>Categoría</th><th style="width:140px">Estado</th></tr></thead>
      <tbody>${sorted.map(n => `<tr>
        <td><input type="text" value="${escapeHtml(n.title || '')}" data-note="${escapeHtml(n.id)}" data-field="title" aria-label="Título de ${escapeHtml(n.title || n.id)}"></td>
        <td><input type="text" value="${escapeHtml(n.category || '')}" data-note="${escapeHtml(n.id)}" data-field="category" aria-label="Categoría de ${escapeHtml(n.title || n.id)}"></td>
        <td><span class="status" data-status="${n.status || 'por-escribir'}"><span class="status-dot"></span>${STATUS_LABELS[n.status || 'por-escribir']}</span></td>
      </tr>`).join('')}</tbody></table></div>
    <p class="tiny subtle" style="margin-top:var(--sp-2)">${sorted.length} nota${sorted.length !== 1 ? 's' : ''}. Los cambios se guardan al salir del campo.</p>`
    : emptyState({ iconName: 'search', title: 'Sin resultados', compact: true });
  $('managerTableWrap').querySelectorAll('input[data-note]').forEach(inp => inp.addEventListener('change', () =>
    updateNoteMetaField(inp.dataset.note, inp.dataset.field, inp.value)));
}
async function updateNoteMetaField(noteId, field, value) {
  const r = await api(`/api/notes/${encodeURIComponent(noteId)}/meta`, { method: 'PATCH', body: { [field]: value } });
  if (noteId === activeNoteId) adoptVersion(r);
  toast('Guardado');
  await loadNotes();
  if (noteId === activeNoteId) {
    if (field === 'title') $('noteTitle').value = value;
    if (field === 'category') { $('noteCategory').value = value; updateBreadcrumbs(); }
    lastSavedSnapshot = snapshot();
  }
}
function copyManagerListForAI() {
  const grouped = {};
  managerFiltered().forEach(n => { (grouped[n.category || 'Sin categoría'] ||= []).push(n.title || '(sin título)'); });
  let text = 'Esta es la lista de mis notas por categoría en mi segundo cerebro digital. Ayúdame a evaluar si la organización tiene sentido, si hay categorías redundantes o mal nombradas, notas que deberían fusionarse o categorías que deberían dividirse:\n\n';
  Object.keys(grouped).sort().forEach(cat => { text += `## ${cat}\n${grouped[cat].map(t => `- ${t}`).join('\n')}\n\n`; });
  copyText(text).then((ok) => ok ? toast('Lista copiada al portapapeles') : uiAlert('No se pudo copiar', text.slice(0, 400) + '…'));
}


/* ---------- Arranque ---------- */
// /?nueva=1 (paleta de comandos, «G N»): abre el diálogo de nota nueva
if (new URLSearchParams(location.search).get('nueva')) {
  history.replaceState(null, '', location.pathname);
  setTimeout(() => createNewNotePrompt(), 300);
}

(async function boot() {
  try { const pv = parseInt(localStorage.getItem('previewPct') || '50', 10); setPreview(pv === 0 ? 0 : 50); } catch { setPreview(50); }
  loadStreak();
  loadFlashcardStats();
  await loadNotes();
  const urlNote = new URLSearchParams(location.search).get('note');
  if (urlNote) openNote(urlNote);
  else showNotePane(false);
  if (new URLSearchParams(location.search).has('flashcards')) openFlashcardsModal(); // desde /repaso
})();

/* ---------- Resaltado de código claro u oscuro según el tema ---------- */
function syncCodeTheme() {
  const dark = getComputedStyle(document.documentElement).colorScheme.trim() !== 'light';
  $('hljsLight').disabled = dark;
  $('hljsDark').disabled = !dark;
}
document.addEventListener('themechange', syncCodeTheme);
syncCodeTheme();

/* Tiempo automático: leer una nota (moverse por ella en modo lectura) cuenta para «Releer notas» */
(() => {
  const pane = $('readPane');
  if (!pane) return;
  let ultimo = 0;
  const leer = () => {
    if (!activeNoteId || noteIsEncrypted || pane.hidden || Date.now() - ultimo < 15000) return;
    ultimo = Date.now();
    window.TiempoAuto?.toque('lectura_nota');
  };
  ['scroll', 'wheel', 'pointerdown', 'keydown'].forEach((ev) => pane.addEventListener(ev, leer, { passive: true, capture: true }));
})();
