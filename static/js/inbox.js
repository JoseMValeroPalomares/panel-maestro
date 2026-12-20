/* =====================================================================
   INBOX: lista de tareas e ideas (el componente común de
   item-list.js, el mismo de la pestaña Tareas) junto al tablero (board.js).
   ===================================================================== */
(function () {
  'use strict';
  if (!document.getElementById('itemList')) return;  // /ruta/<id>: solo el lienzo
  const view = ItemList.mount(document.getElementById('itemList'), { variant: 'sidebar' });
  window.InboxVista = view;  // el buscador de «Elementos» (lienzo-paneles.js) filtra esta lista
  ItemList.wireStatus(view, document.querySelector('.sidebar-tabs'));
  // «C» y «Nuevo» de «Elementos» abren la captura común en su ventana (ui.js: openCapture)
  // Tipo (Por procesar, Todo, Tareas, Ideas, Rutinas): se recuerda; sin elección, «Por procesar» (solo el Inbox)
  const typeBox = document.querySelector('.type-chips');
  const setType = (t) => {
    const r = typeBox.querySelector(`input[value="${t}"]`) || typeBox.querySelector('input[value="inbox"]');
    r.checked = true;
    view.setFilters({ type: r.value });
  };
  typeBox.addEventListener('change', (e) => { setType(e.target.value); Prefs.set('inbox-type', e.target.value); });
  Prefs.ready.then(() => setType(Prefs.get('inbox-type', 'inbox')));
})();
