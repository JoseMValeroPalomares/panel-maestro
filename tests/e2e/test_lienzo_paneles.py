"""Paneles del lienzo del Inbox: «Formas» (B), «Elementos» (I) con su buscador, tarjetas enlazadas y esquema escrito (W)."""

import uuid

from tests.e2e.test_board import _board, _open, doc, drag


def test_paneles_con_teclas_y_tarjeta_de_un_proyecto(page, server, api):
    nombre = f"Lienzo E2E {uuid.uuid4().hex[:5]}"
    api.post("/api/proyectos", json={"nombre": nombre})
    bid = _board(api, {"nodes": []})
    _open(page, server, bid)
    assert not page.locator("#boardFormas").is_visible() and not page.locator("#boardDock").is_visible()
    page.locator(".board-svg").focus()
    page.keyboard.press("b")
    page.locator("#boardFormas").wait_for()
    assert page.locator("#btnFormas").get_attribute("aria-pressed") == "true"
    page.keyboard.press("i")
    page.locator("#boardDock").wait_for()
    # el buscador de todo el panel: filtro «Proyectos» y arrastrar la tarjeta al lienzo
    page.locator(".dock-tipos label", has_text="Proyectos").click()
    page.locator("#dockQ").fill(nombre)
    tarjeta = page.locator("#dockRes .dock-card", has_text=nombre)
    tarjeta.wait_for()
    a = tarjeta.bounding_box()
    w = page.locator("#boardWrap").bounding_box()
    drag(page, {"x": a["x"] + 30, "y": a["y"] + 20}, {"x": w["x"] + w["width"] / 2, "y": w["y"] + 120}, steps=16)
    n = next(n for n in doc(page)["nodes"] if n["kind"] == "enlace")
    assert n["tipo"] == "proyecto" and n["text"] == nombre and n["url"].startswith("/proyectos/")
    assert page.locator(".node-enlace", has_text=nombre).is_visible()
    # se entra como se dejó, también desde otro navegador: abiertos los dos…
    page.wait_for_function(
        "async () => { const p = (await (await fetch('/api/prefs')).json()).prefs;"
        " return p['tablero.panel-formas'] === true && p['tablero.panel-elementos'] === true; }"
    )
    page.reload()
    page.locator("#boardDock").wait_for()
    assert page.locator("#boardFormas").is_visible()


def _otra_visita(browser, server, viewport):
    ctx = browser.new_context(viewport=viewport, service_workers="block")
    pg = ctx.new_page()
    pg.goto(server + "/inbox")
    pg.wait_for_load_state("networkidle")
    pg.wait_for_function("window.__board && __board.state.boardId")
    pg.wait_for_timeout(400)
    return ctx, pg


def test_los_paneles_se_quedan_como_se_dejaron(page, browser, server, api):
    bid = _board(api, {"nodes": []})
    _open(page, server, bid, elementos=True)
    page.locator("#boardDock").wait_for()
    page.locator(".board-svg").focus()
    page.keyboard.press("i")  # quitado…
    page.keyboard.press("m")
    page.wait_for_function(
        "async () => { const p = (await (await fetch('/api/prefs')).json()).prefs;"
        " return p['tablero.panel-elementos'] === false && p['tablero.minimapa'] === false; }"
    )
    ctx, otra = _otra_visita(browser, server, {"width": 1500, "height": 900})  # …y no vuelve, ni en otro navegador
    try:
        assert not otra.locator("#boardDock").is_visible() and not otra.locator(".board-minimap").is_visible()
    finally:
        ctx.close()
    api.put("/api/prefs/tablero.minimapa", json={"value": True})
    # con la ventana estrecha se recuerda aparte: cerrada ahí, tampoco vuelve
    ctx, otra = _otra_visita(browser, server, {"width": 390, "height": 844})
    try:
        otra.locator("#btnElementos").click() if not otra.locator("#boardDock").is_visible() else None
        otra.locator("#boardDock").wait_for()
        otra.mouse.click(10, 100)
        otra.wait_for_timeout(900)
        otra.reload()
        otra.wait_for_load_state("networkidle")
        otra.wait_for_timeout(400)
        assert not otra.locator("#boardDock").is_visible()
    finally:
        ctx.close()


def test_esquema_escrito(page, server, api):
    bid = _board(api, {"nodes": []})
    _open(page, server, bid)
    page.locator(".board-svg").focus()
    page.keyboard.press("w")
    page.locator("#esquemaTxt").fill("Browser → CDN → Next.js app → API → Postgres and Redis and Queue -> Worker")
    assert page.locator(".esquema-pop [data-cuenta]").inner_text() == "8 cajas · 7 flechas"
    page.keyboard.press("Enter")
    page.locator(".esquema-pop").wait_for(state="detached")
    d = doc(page)
    por = {n["text"]: n for n in d["nodes"]}
    assert set(por) == {"Browser", "CDN", "Next.js app", "API", "Postgres", "Redis", "Queue", "Worker"}
    pares = {
        (
            next(n["text"] for n in d["nodes"] if n["id"] == e["from"]),
            next(n["text"] for n in d["nodes"] if n["id"] == e["to"]),
        )
        for e in d["edges"]
    }
    assert pares == {
        ("Browser", "CDN"),
        ("CDN", "Next.js app"),
        ("Next.js app", "API"),
        ("API", "Postgres"),
        ("API", "Redis"),
        ("API", "Queue"),
        ("Queue", "Worker"),
    }
    cy = lambda t: por[t]["y"] + por[t]["h"] / 2  # noqa: E731
    cx = lambda t: por[t]["x"] + por[t]["w"] / 2  # noqa: E731
    # la cadena va a la derecha; las tres ramas, debajo de API y en fila; Worker bajo Queue
    assert cy("Browser") == cy("CDN") == cy("API") and cx("Browser") < cx("CDN") < cx("API")
    assert cy("Postgres") == cy("Redis") == cy("Queue") > cy("API")
    assert cx("Postgres") < cx("Redis") < cx("Queue")
    assert abs(cx("Worker") - cx("Queue")) < 1 and cy("Worker") > cy("Queue")
    # un Ctrl+Z lo quita entero
    page.keyboard.press("Control+z")
    assert not doc(page)["nodes"]
