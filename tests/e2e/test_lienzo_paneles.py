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
    # se recuerdan (en este navegador)
    assert page.evaluate("[localStorage.getItem('board-formas'), localStorage.getItem('board-elementos')]") == [
        "1",
        "1",
    ]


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
