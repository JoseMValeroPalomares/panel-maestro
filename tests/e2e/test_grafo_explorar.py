"""Explorar (grafo-explorar.js): viaje entre dos notas, estadísticas que se ven en el grafo y qué escribir ahora."""

import pytest

from tests.e2e.test_tema import CONTRAST

FOCO = "foco && {n: foco.colores.size, tramos: foco.tramos.length, actual: foco.actual}"
TRAMOS = "edgesDS.getIds().filter((i) => String(i).startsWith('camino:')).length"
APAGADAS = "nodesDS.get().filter((n) => n.opacity < 0.5).length"


@pytest.fixture
def notas(api):
    for nid, title, content, status in (
        ("gx-uno", "Uno gx", "Empieza en [[Dos gx]] y sigue.", "consolidado"),
        ("gx-dos", "Dos gx", "De aquí a [[Tres gx]].", "consolidado"),
        ("gx-tres", "Tres gx", "", "por-escribir"),
        ("gx-sola", "Sola gx", "Sin nadie.", "consolidado"),
    ):
        r = api.post(f"/api/notes/{nid}", json={"title": title, "category": "GX", "content": content, "status": status})
        assert r.status_code == 200, r.text
    yield
    for nid in ("gx-uno", "gx-dos", "gx-tres", "gx-sola"):
        api.delete(f"/api/notes/{nid}")


def _abrir(page, server, reduce=True):
    page.emulate_media(reduced_motion="reduce" if reduce else "no-preference")
    page.goto(f"{server}/graph")
    page.locator("#loadingOverlay").wait_for(state="hidden", timeout=30_000)
    page.locator("#btnExplorar").focus()
    page.keyboard.press("Enter")
    page.locator("#explorar [data-gx=azar]").wait_for()
    assert page.evaluate("document.activeElement.id") == "explorar-title"


def _elegir(page, punta, titulo):
    page.locator(f"[data-gx={punta}]").click()
    page.locator(".pick-search input").fill(titulo)
    page.locator(".pick-row", has_text=titulo).first.wait_for()
    page.keyboard.press("Enter")
    page.locator(".pick-search").wait_for(state="detached")


def test_viaje_en_las_tres_vistas(page, server, notas):
    _abrir(page, server)
    _elegir(page, "a", "Uno gx")
    _elegir(page, "b", "Tres gx")
    page.locator(".gx-paso").nth(2).wait_for()
    assert page.locator(".gx-frase").first.inner_text() == "Empieza en Dos gx y sigue."
    # Con movimiento reducido no arranca solo: se ve el camino entero
    assert page.evaluate(FOCO) == {"n": 3, "tramos": 2, "actual": None}
    assert page.evaluate(TRAMOS) == 2 and page.evaluate(APAGADAS) > 0

    page.locator(".gx-paso").nth(1).press("Enter")
    assert page.evaluate(FOCO) == {"n": 3, "tramos": 1, "actual": "gx-dos"}
    assert page.locator(".gx-paso[aria-current=step]").inner_text() == "Dos gx"
    assert "Nota 2 de 3" in page.locator("#explorar-dice").inner_text()
    for modo in ("galaxia", "cerebro", "normal"):  # lo destacado sigue al cambiar de vista
        page.locator(f"[data-modo-grafo={modo}]").click()
        page.locator("#loadingOverlay").wait_for(state="hidden")
        assert page.evaluate(FOCO)["actual"] == "gx-dos"
        page.locator("[data-gx=luego]").click()
        assert page.locator("[data-gx=luego]").is_disabled()
        page.locator("[data-gx=antes]").click()
    page.wait_for_function(f"{TRAMOS} === 1")

    page.locator("#explorar-title").focus()
    page.keyboard.press("Escape")
    page.locator("#explorar").wait_for(state="hidden")
    assert page.evaluate("document.activeElement.id") == "btnExplorar"
    assert page.evaluate("foco") is None
    assert page.evaluate(TRAMOS) == 0 and page.evaluate(APAGADAS) == 0


def test_viaje_se_recorre_solo_y_se_para(page, server, notas):
    _abrir(page, server, reduce=False)
    _elegir(page, "a", "Uno gx")
    _elegir(page, "b", "Dos gx")
    page.locator("[data-gx=andar]", has_text="Pausa").wait_for()
    page.wait_for_function("foco?.actual === 'gx-dos'", timeout=8000)
    page.locator("[data-gx=andar]").click()
    assert page.locator("[data-gx=andar]").inner_text().strip() == "Recorrer"


def test_sin_camino_y_desde_la_ficha(page, server, notas):
    _abrir(page, server)
    page.evaluate("GrafoExplorar.alternar(); openPanel(rawData.nodes.find((n) => n.id === 'gx-uno'))")
    page.locator("#panel-viaje-btn").click()
    page.locator(".pick-search input").fill("Sola gx")
    page.locator(".pick-row", has_text="Sola gx").first.wait_for()
    page.keyboard.press("Enter")
    page.locator("#explorar", has_text="No hay camino entre ellas").wait_for()
    assert page.locator("[data-gx=a]").inner_text().endswith("Uno gx")
    assert page.evaluate("foco") is None


def test_estadisticas_y_por_escribir(page, server, notas):
    _abrir(page, server)
    page.locator("[data-gx-vista=datos]").click()
    dato = page.locator('[data-gx-dato^="central:"]').first
    dato.press("Enter")
    assert dato.get_attribute("aria-pressed") == "true"
    f = page.evaluate(FOCO)
    assert f["n"] == f["tramos"] + 1 and f["actual"]
    assert page.evaluate(TRAMOS) == f["tramos"]
    dato.press("Enter")  # otra vez lo quita
    assert page.evaluate("foco") is None and page.evaluate(APAGADAS) == 0

    page.locator("[data-gx-vista=escribir]").click()
    fila = page.locator(".gx-dato", has_text="Tres gx")
    assert "La cita 1 nota" in fila.inner_text()
    assert fila.get_by_role("link", name="Escribir Tres gx").get_attribute("href") == "/?note=gx-tres"
    # Lista, Descubrir y Explorar comparten sitio
    page.locator("#btnDescubrir").click()
    assert page.locator("#explorar").is_hidden() and page.locator("#descubrir").is_visible()
    page.locator("#btnExplorar").click()
    assert page.locator("#descubrir").is_hidden()
    page.locator("#btnList").click()
    assert page.locator("#explorar").is_hidden() and page.locator("#node-list").is_visible()


@pytest.mark.parametrize("tema", ["light", "mocha"])
def test_movil_cabe_y_contrasta(page, server, notas, tema):
    page.set_viewport_size({"width": 375, "height": 812})
    page.add_init_script(f"localStorage.setItem('theme', '{tema}')")
    _abrir(page, server)
    for vista in ("datos", "escribir", "viaje"):
        page.locator(f"[data-gx-vista={vista}]").click()
        page.locator("#explorar-body > *").first.wait_for()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        assert page.evaluate(
            "document.getElementById('explorar-body').scrollWidth <= document.getElementById('explorar-body').clientWidth + 1"
        )
        assert not page.evaluate(CONTRAST)["bad"]
