"""Descubrir (grafo-descubrir.js): parejas parecidas sin enlazar, en las tres vistas; enlazar, descartar y deshacer."""

import os
from pathlib import Path

import pytest

from tests.e2e.test_tema import CONTRAST

OLAS = "La marejada levanta crestas y valles; el oleaje rompe en la escollera y la espuma cubre el malecón."
BARCO = "El patrón mira la marejada y el oleaje desde el malecón: las crestas golpean la escollera con espuma."
OCULTAS = "edgesDS.getIds().filter((i) => String(i).startsWith('oculta:'))"


@pytest.fixture
def notas(api):
    for nid, title, cat, content in (
        ("gd-olas", "Olas gd", "GD Mar", OLAS),
        ("gd-barco", "Barcos gd", "GD Viajes", BARCO),
        ("gd-otra", "Suelta gd", "GD Mar", "Nada en común con nadie."),
    ):
        r = api.post(f"/api/notes/{nid}", json={"title": title, "category": cat, "content": content})
        assert r.status_code == 200, r.text
    yield
    api.post("/api/graph/ocultas/descartar", json={"a": "gd-olas", "b": "gd-barco", "quitar": True})
    for nid in ("gd-olas", "gd-barco", "gd-otra"):
        api.delete(f"/api/notes/{nid}")


def _abrir(page, server):
    page.emulate_media(reduced_motion="reduce")
    page.goto(f"{server}/graph")
    page.locator("#loadingOverlay").wait_for(state="hidden", timeout=30_000)
    page.locator("#btnDescubrir").focus()
    page.keyboard.press("Enter")
    fila = page.locator(".gd-fila", has_text="Olas gd")
    fila.wait_for()
    return fila


def test_enlazar_descartar_y_deshacer_con_teclado(page, api, server, notas):
    fila = _abrir(page, server)
    assert page.evaluate("document.activeElement.id") == "descubrir-title"
    assert "Parecido alto" in fila.inner_text() and "Comparten: " in fila.inner_text()
    conexiones = page.locator("#stats").inner_text()
    assert page.evaluate(OCULTAS)  # se ven en el lienzo y no cuentan como conexiones
    assert page.locator("#legend-oculta").is_visible()

    page.locator("[data-gd-filtro=areas]").click()
    assert fila.count() == 1

    # Descartar, deshacer desde el aviso y volver a descartar y recuperar desde la lista
    fila.locator("[data-gd-hacer=descartar]").press("Enter")
    fila.wait_for(state="detached")
    page.locator(".toast", has_text="Descartada").get_by_role("button", name="Deshacer").click()
    fila.wait_for()
    fila.locator("[data-gd-hacer=descartar]").press("Enter")
    fila.wait_for(state="detached")
    page.locator(".gd-quitadas summary").click()
    page.locator(".gd-quitada", has_text="Olas gd").get_by_role("button").click()
    fila.wait_for()

    # Enlazar escribe en la nota, la pareja pasa a ser un enlace de verdad y se puede deshacer
    fila.locator("[data-gd-hacer=enlazar]").press("Enter")
    fila.wait_for(state="detached")
    assert page.evaluate("document.querySelector('#descubrir').contains(document.activeElement)")
    textos = [api.get(f"/api/notes/{n}").json()["content"] for n in ("gd-olas", "gd-barco")]
    assert sum("## Ver también" in t and "[[" in t for t in textos) == 1
    assert page.locator("#stats").inner_text() != conexiones
    page.locator(".toast", has_text="Enlazadas en").get_by_role("button", name="Deshacer").click()
    fila.wait_for()
    assert page.locator("#stats").inner_text() == conexiones

    fila.locator("[data-gd-hacer=ver]").focus()
    page.keyboard.press("Escape")
    assert page.locator("#descubrir").is_hidden()
    assert page.evaluate("document.activeElement.id") == "btnDescubrir"
    assert page.evaluate(OCULTAS) == []


@pytest.mark.parametrize("ancho,tema", [(1280, "mocha"), (375, "light")])
def test_ver_en_las_tres_vistas(page, server, notas, ancho, tema):
    page.set_viewport_size({"width": ancho, "height": 812})
    page.add_init_script(f"localStorage.setItem('theme', '{tema}')")
    fila = _abrir(page, server)
    for modo in ("normal", "galaxia", "cerebro"):
        page.locator(f'[data-modo-grafo="{modo}"]').click()
        page.locator(".vis-network" if modo == "normal" else ".graph-3d").wait_for()
        fila.locator("[data-gd-hacer=ver]").click()
        assert fila.locator("[data-gd-hacer=ver]").get_attribute("aria-pressed") == "true"
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert not page.evaluate(CONTRAST)["bad"]
        if carpeta := os.environ.get("BOARD_SHOTS"):
            page.wait_for_timeout(250)
            page.screenshot(path=Path(carpeta) / f"descubrir-{modo}-{ancho}.png")
        if modo != "normal":
            continue
        # Las dos caen en el hueco que deja libre el panel
        page.wait_for_timeout(150)
        r = page.evaluate("""() => { const c = document.querySelector('.graph-stage').getBoundingClientRect(),
            p = document.querySelector('#descubrir').getBoundingClientRect(), q = network.getPositions(['gd-olas', 'gd-barco']);
            return Object.values(q).map((x) => network.canvasToDOM(x)).map(({ x, y }) => x > 0 && y > 0 && x < c.width
              && y < c.height && (x + c.left > p.right || y + c.top < p.top)); }""")
        assert r == [True, True]


def test_ver_despliega_la_categoria_y_la_ficha_lo_propone(page, server, notas):
    fila = _abrir(page, server)
    page.evaluate("toggleCategoryCollapse('cat:gd mar')")
    page.wait_for_function("!nodesDS.get('gd-olas')")
    fila.locator("[data-gd-hacer=ver]").click()
    page.wait_for_function("!!nodesDS.get('gd-olas')")

    page.evaluate("goToNode('gd-barco')")
    propuesta = page.locator("#panel-ocultas-list li")
    assert "Olas gd" in propuesta.inner_text()
    page.locator("#btnList").click()  # la lista y Descubrir ocupan el mismo sitio
    assert page.locator("#descubrir").is_hidden() and page.locator("#node-list").is_visible()
    propuesta.locator("[data-gd-hacer=enlazar]").click()
    page.locator("#panel-links-list", has_text="Olas gd").wait_for()
    assert page.locator("#panel-ocultas").is_hidden()


def test_en_el_movil_la_ficha_no_aplasta_sus_listas(page, api, server, notas):
    r = api.post("/api/notes/gd-otra", json={"title": "Suelta gd", "category": "GD Mar", "content": "[[Barcos gd]]"})
    assert r.status_code == 200
    page.set_viewport_size({"width": 375, "height": 667})
    _abrir(page, server)
    page.evaluate("goToNode('gd-barco')")
    for lista in ("#panel-links", "#panel-ocultas"):
        assert page.locator(f"{lista} li").count() == 1
        assert (
            page.evaluate(
                "(s) => { const e = document.querySelector(s); return e.scrollHeight - e.clientHeight; }", lista
            )
            <= 1
        )
