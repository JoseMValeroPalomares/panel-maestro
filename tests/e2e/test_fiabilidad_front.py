"""Fiabilidad del front (2026-12-22): service worker de verdad, recarga del almacén tras escribir, cola de capturas
entre pestañas y listas que no se acumulan."""

import json

COLA = "panel.capturas-pendientes"


def test_service_worker_se_instala_y_hoy_abre_sin_conexion(browser, server):
    """Con un solo 404 en la precarga no se instalaba y sin conexión no abría nada (pasó del 16 al 22 de diciembre)."""
    ctx = browser.new_context()
    page = ctx.new_page()
    page.goto(f"{server}/hoy")
    # evaluate y no wait_for_function: la CSP del panel no deja que Playwright evalúe cadenas en bucle
    assert page.evaluate(
        """async () => { for (let i = 0; i < 80 && !navigator.serviceWorker.controller; i++) await new Promise((r) => setTimeout(r, 100));
          return !!navigator.serviceWorker.controller; }"""
    )
    page.goto(f"{server}/hoy")
    page.wait_for_load_state("networkidle")
    ctx.set_offline(True)
    page.goto(f"{server}/hoy")
    assert "Hoy" in page.title() and page.evaluate("typeof window.toast") == "function"
    page.goto(f"{server}/papelera")  # nunca visitada: la página de aviso, con su estilo
    assert "Sin conexión" in page.title()
    assert page.evaluate("getComputedStyle(document.querySelector('.btn')).borderRadius") != "0px"
    ctx.close()


def test_recargar_con_una_lectura_en_vuelo_trae_lo_ultimo(page, server):
    """La lectura en vuelo puede ser anterior al cambio: load() tras escribir no puede conformarse con ella."""
    page.goto(f"{server}/tareas")
    page.wait_for_function("Items.state.loaded")
    page.wait_for_load_state("networkidle")
    visto = page.evaluate(
        """async () => {
          const real = window.fetch;
          let primera = true, soltar;
          const puerta = new Promise((r) => { soltar = r; });
          window.fetch = async (...a) => {
            const res = await real(...a);
            if (String(a[0].url || a[0]).endsWith('/api/items') && (a[1]?.method || 'GET') === 'GET' && primera) { primera = false; await puerta; }
            return res;
          };
          const vieja = Items.load();
          await new Promise((r) => setTimeout(r, 300));  // el servidor ya ha contestado a la primera
          const r = await real('/api/items', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'Creada con una lectura en vuelo' }) });
          if (!r.ok) throw new Error(await r.text());
          const nueva = Items.load();
          soltar();
          await vieja; await nueva;
          window.fetch = real;
          return Items.state.items.some((i) => i.text === 'Creada con una lectura en vuelo');
        }"""
    )
    assert visto


def test_dos_pestanas_no_mandan_dos_veces_la_misma_captura(browser, server):
    ctx = browser.new_context(service_workers="block")
    a, b = ctx.new_page(), ctx.new_page()
    envios = []
    for p in (a, b):
        p.goto(f"{server}/hoy")
        p.wait_for_function("window.Items?.flushQueue")
        p.wait_for_timeout(1800)  # el vaciado de al abrir la página ya ha pasado
        p.route("**/api/capture", lambda r: (envios.append(1), r.continue_()))
        # que cada envío tarde: es cuando la otra pestaña podía leer la misma cola
        p.evaluate(
            "() => { const f = window.fetch; window.fetch = async (...a) => { const r = await f(...a);"
            " if (String(a[0].url || a[0]).includes('/api/capture')) await new Promise((k) => setTimeout(k, 600)); return r; }; }"
        )
    cola = [{"url": "/api/capture", "body": {"text": "t: Capturada sin conexión una vez", "dry_run": False}, "at": 1}]
    a.evaluate("([k, v]) => localStorage.setItem(k, v)", [COLA, json.dumps(cola)])
    a.evaluate("() => { Items.flushQueue(); }")
    b.evaluate("() => { Items.flushQueue(); }")
    a.wait_for_timeout(1500)
    assert a.evaluate("(k) => localStorage.getItem(k)", COLA) == "[]"
    n = a.evaluate(
        "fetch('/api/items').then((r) => r.json()).then((d) => d.items.filter((i) => i.text === 'Capturada sin conexión una vez').length)"
    )
    assert n == 1 and len(envios) == 1
    ctx.close()


def test_repintar_las_ideas_no_acumula_listas(page, server):
    page.set_default_timeout(8000)
    page.goto(f"{server}/proyectos")
    slug = page.evaluate(
        "fetch('/api/proyectos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nombre: 'Sin fugas' }) }).then((r) => r.json()).then((d) => d.slug || d.proyecto.slug)"
    )
    page.goto(f"{server}/proyectos/{slug}?pestana=ideas")
    page.wait_for_selector("#pjIdeas", state="attached")
    pintados = """() => {
      let n = 0; const Lista = Object.getPrototypeOf(ItemList.mount(document.createElement('div'), {})).constructor;
      const render = Lista.prototype.render; Lista.prototype.render = function (...a) { n++; return render.apply(this, a); };
      document.dispatchEvent(new CustomEvent('timer:changed')); Lista.prototype.render = render; return n; }"""
    antes = page.evaluate(pintados)
    for _ in range(4):
        page.click('[data-tab="tareas"]')
        page.click('[data-tab="ideas"]')
        page.wait_for_selector("#pjIdeas", state="attached")
    # la lista de prueba suelta de cada medida se queda (una más); las de la pestaña, no
    assert page.evaluate(pintados) == antes + 1
