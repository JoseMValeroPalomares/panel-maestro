"""Las tres vistas comparten notas y acciones y recuerdan sus cámaras por separado."""

import os
from pathlib import Path

import pytest

from app.graph_layout import disenar
from tests.e2e.test_tema import CONTRAST


def _modo(page, modo):
    page.locator(f'[data-modo-grafo="{modo}"]').click()
    page.locator("#loadingOverlay").wait_for(state="hidden")
    page.locator(".vis-network" if modo == "normal" else ".graph-3d").wait_for()


def _mapa(page, server, cantidad=12):
    grupos = ["Astronomía", "Física", "Matemáticas", "Biología", "Historia", "Literatura"]
    nodos, aristas = [], []
    for i, grupo in enumerate(grupos):
        nodos.append({"id": f"cat:{i}", "label": grupo, "group": grupo, "type": "category", "depth": 0})
    for i in range(cantidad):
        g = i % len(grupos)
        estado = ["indice", "en-desarrollo", "por-escribir", "consolidado"][i % 4]
        nodos.append({"id": f"n{i}", "label": f"Tema {i}", "group": grupos[g], "type": "note", "status": estado})
        aristas.append({"id": f"c{i}", "from": f"cat:{g}", "to": f"n{i}", "type": "category"})
        if i % 3 == 0:
            aristas.append({"id": f"e{i}", "from": f"n{i}", "to": f"n{(i + 1) % cantidad}", "type": "auto"})
    posiciones = disenar(nodos, aristas)
    for n in nodos:
        n["x"], n["y"] = posiciones[n["id"]]
    page.route("**/api/graph", lambda r: r.fulfill(json={"nodes": nodos, "edges": aristas}))
    page.route("**/api/prefs/*", lambda r: r.fulfill(json={"ok": True}))
    page.goto(server + "/graph")
    page.locator("#loadingOverlay").wait_for(state="hidden")


@pytest.mark.parametrize("ancho,tema", [(1280, "mocha"), (768, "light"), (375, "latte")])
def test_grafo_camaras_y_lista(page, server, ancho, tema):
    page.set_viewport_size({"width": ancho, "height": 812})
    page.add_init_script(f"localStorage.setItem('theme', '{tema}')")
    page.emulate_media(reduced_motion="reduce")
    _mapa(page, server, 192)
    page.evaluate("network.moveNode('n0', 93, -38)")
    page.locator(".graph-fit").click()
    for modo in ("normal", "galaxia", "cerebro"):
        _modo(page, modo)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not page.evaluate(CONTRAST)["bad"]
        assert page.locator("#btnSave").is_visible() == (modo == "normal")
        if carpeta := os.environ.get("BOARD_SHOTS"):
            page.wait_for_timeout(250)
            page.screenshot(path=Path(carpeta) / f"{modo}-{ancho}.png")
        if modo == "normal":
            continue
        canvas = page.locator(".graph-3d")
        canvas.press("ArrowRight")
        canvas.press("+")
        clave = "grafo-vista" + ("-movil" if ancho < 768 else "") + "-" + modo
        assert page.evaluate("k => Prefs.get(k).zoom", clave) == 1.2
        page.locator("#btnList").click()
        page.locator("#node-list-q").fill("Tema 0")
        boton = page.locator(".node-list-item")
        boton.press("Enter")
        assert page.locator("#panel-title").inner_text() == "Tema 0"
        assert page.locator("#panel-link").get_attribute("href") == "/?note=n0"
        page.locator(".panel-link-btn").press("Enter")
        assert page.locator("#panel-title").inner_text() == "Tema 1"
        page.keyboard.press("Escape")
        assert page.evaluate("document.activeElement.dataset.node") == "n0"
        page.keyboard.press("Escape")
        page.locator(".graph-fit").click()
        assert page.evaluate("k => Prefs.get(k).zoom", clave) == 1
        page.locator(".chip[data-status=indice]").click()
        assert page.evaluate("nodesDS.get('n1') === null && !!nodesDS.get('n0')")
        page.locator(".chip[data-status=all]").click()
    _modo(page, "normal")
    assert page.evaluate("network.getPosition('n0')") == {"x": 93, "y": -38}


def test_grafo_resalta_y_conserva_posiciones(page, server):
    _mapa(page, server)
    page.evaluate("network.focus('n0', {scale: 1, animation: false})")
    lienzo = page.locator("#graph-container canvas")
    lienzo.hover()
    page.wait_for_function("haloActivo?.fuerza === 1 && haloActivo.vecinos.includes('n1')")
    assert "Tema 0" in page.locator("#tt-title").inner_text()
    lienzo.click()
    assert page.locator("#panel-title").inner_text() == "Tema 0"
    assert page.evaluate("network.getSelectedEdges().includes('e0')")
    antes = page.evaluate("network.getPosition('n0')")
    page.evaluate("toggleCategoryCollapse('cat:0')")
    page.wait_for_function("!nodesDS.get('n0')")
    assert page.locator("#node-panel").is_hidden()
    page.evaluate("toggleCategoryCollapse('cat:0')")
    _modo(page, "galaxia")
    _modo(page, "normal")
    assert page.evaluate("network.getPosition('n0')") == antes


def test_grafo_giro_y_zoom(page, server):
    _mapa(page, server)
    _modo(page, "galaxia")
    canvas = page.locator(".graph-3d")
    canvas.hover()
    page.mouse.down()
    page.mouse.move(900, 410, steps=6)
    page.mouse.up()
    page.mouse.wheel(0, -180)
    page.wait_for_function("Prefs.get('grafo-vista-galaxia')?.zoom > 1")
    antes = page.evaluate("Prefs.get('grafo-vista-galaxia')")
    assert antes["giro"] != 0
    assert page.locator("#node-panel").is_hidden()
    _modo(page, "cerebro")
    canvas.press("Home")
    page.wait_for_function("Prefs.get('grafo-vista-cerebro')?.zoom === 1")
    _modo(page, "galaxia")
    canvas.press("ArrowDown")
    despues = page.evaluate("Prefs.get('grafo-vista-galaxia')")
    assert (despues["zoom"], despues["giro"]) == (antes["zoom"], antes["giro"])


def test_editar_desde_la_lista_y_volver_al_plano(page, api, server):
    for nid in ["origen", "destino"]:
        r = api.post(f"/api/notes/{nid}", json={"title": nid, "category": "Mapa", "content": "Ejemplo"})
        assert r.is_success
    page.emulate_media(reduced_motion="reduce")
    page.goto(server + "/graph")
    page.locator("#loadingOverlay").wait_for(state="hidden")
    _modo(page, "galaxia")
    page.locator("#btnEdit").click()
    page.locator("#btnList").click()
    page.locator(".node-list-item[data-node=origen]").press("Enter")
    page.locator("#panel-connect-btn").click()
    with page.expect_response("**/api/graph/edges") as respuesta:
        page.locator(".node-list-item[data-node=destino]").press("Enter")
    assert respuesta.value.ok
    _modo(page, "cerebro")
    page.locator(".node-list-item[data-node=destino]").press("Enter")
    assert "manual" in page.locator(".panel-link-btn[data-node=origen]").inner_text()
    _modo(page, "normal")
    with page.expect_response("**/api/graph/fijar") as respuesta:
        page.locator("#panel-pin-btn").click()
    assert respuesta.value.ok
    with page.expect_response("**/api/graph/layout") as respuesta:
        page.locator("#btnSave").click()
    assert respuesta.value.ok
    page.locator("#btnAuto").click()
    page.locator("#autoGo").click()
    page.locator("#btnAutoUndo").wait_for()
    with page.expect_response("**/api/graph/auto/deshacer") as respuesta:
        page.locator("#btnAutoUndo").click()
    assert respuesta.value.ok
    page.wait_for_function("network && !rawData.hay_deshacer")
    notas = api.get("/api/graph").json()["nodes"]
    assert next(n for n in notas if n["id"] == "destino")["fijado"]


def test_pellizco_y_giro_tactil(page, server):
    page.set_viewport_size({"width": 375, "height": 812})
    _mapa(page, server)
    _modo(page, "cerebro")
    sesion = page.context.new_cdp_session(page)
    sesion.send("Emulation.setTouchEmulationEnabled", {"enabled": True, "maxTouchPoints": 2})

    def gesto(tipo, *xs):
        puntos = [{"x": x, "y": 400, "id": i} for i, x in enumerate(xs)]
        sesion.send("Input.dispatchTouchEvent", {"type": tipo, "touchPoints": puntos})

    gesto("touchStart", 170)
    gesto("touchMove", 210)
    gesto("touchEnd")
    page.wait_for_function("!!Prefs.get('grafo-vista-movil-cerebro')")
    giro = page.evaluate("Prefs.get('grafo-vista-movil-cerebro').giro")
    gesto("touchStart", 140, 230)
    gesto("touchMove", 110, 255)
    gesto("touchEnd")
    page.wait_for_function("Prefs.get('grafo-vista-movil-cerebro').zoom > 1")
    assert page.evaluate("Prefs.get('grafo-vista-movil-cerebro').giro") == giro
    assert page.locator("#node-panel").is_hidden()


def test_clic_en_el_volumen(page, server):
    page.emulate_media(reduced_motion="reduce")
    _mapa(page, server)
    for modo in ("galaxia", "cerebro"):
        _modo(page, modo)
        page.locator("#btnList").click()
        page.locator(".node-list-item[data-node=n1]").press("Enter")
        page.keyboard.press("Escape")
        page.keyboard.press("Escape")
        lienzo = page.locator(".graph-3d")
        lienzo.hover()
        page.wait_for_function("sobreNodo === 'n1'")
        lienzo.click()
        assert page.locator("#panel-title").inner_text() == "Tema 1"
        page.locator("#node-panel [aria-label=Cerrar]").click()
