"""Tareas comparte captura, detalle y pasos con el mapa (origen → tarea → subtareas)."""

import os
from pathlib import Path

import pytest
from playwright.sync_api import expect

from tests.e2e.test_ronda6 import _items, _nuevo
from tests.e2e.test_tema import CONTRAST


def _ver(page, nombre):
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    assert not page.evaluate(CONTRAST)["bad"]
    if fotos := os.environ.get("BOARD_SHOTS"):
        page.screenshot(path=Path(fotos) / f"{nombre}-{page.viewport_size['width']}.png")


@pytest.mark.parametrize("ancho,tema", [(1280, "mocha"), (768, "light"), (375, "latte")])
def test_detalle_y_mapa(page, server, api, ancho, tema):
    page.set_default_timeout(5000)
    page.set_viewport_size({"width": ancho, "height": 900})
    page.add_init_script(f"localStorage.setItem('theme', '{tema}')")
    page.emulate_media(reduced_motion="reduce")
    api.put("/api/prefs/tareas.contexto", json={"value": "puntual"})
    nombre = f"Preparar la exposición {ancho}"
    padre = _nuevo(api, nombre, contexto="puntual", category="Estudio", priority="alta")
    otro = _nuevo(api, "Recoger el material", contexto="universidad")
    _nuevo(api, "Preparar las diapositivas", parent_id=padre)
    page.goto(server + "/tareas")
    page.locator(f'.il-item[data-id="{padre}"] > .il-row .il-text').click()
    detalle = page.locator("#tDetalle")
    expect(detalle.locator("h2")).to_have_text(nombre)
    campo = detalle.locator("[data-paso]")
    campo.fill("Comprobar el audio")
    campo.press("Enter")
    expect(detalle).to_contain_text("0 de 2")
    _ver(page, "detalle")
    detalle.locator("[data-cerrar]").click()
    if ancho < 768:
        page.click("#tVistaMovil")
        page.get_by_role("menuitemradio", name="Mapa").click()
    else:
        page.click("[data-view=mapa]")
    expect(page.locator(".tm")).to_be_visible()
    expect(page.locator(f'#tBuscarNodo option[value="{otro}"]')).to_have_count(1)  # el mapa ve todos los contextos
    # la tarea cuelga de su origen y lleva sus subtareas al lado
    rama = page.locator(".tm-rama", has=page.locator(f'.tm-tarea[data-id="{padre}"]'))
    expect(rama.locator(":scope > .tm-origen")).to_contain_text("Puntual")
    expect(page.locator(f'.tm-tarea[data-id="{padre}"] .tm-paso')).to_have_count(2)
    page.select_option("#tAgrupar", "categoria")
    page.fill("#taskSearch", nombre)
    expect(page.locator("#tBuscarNodo option")).to_have_count(2)
    _ver(page, "mapa")
    page.select_option("#tBuscarNodo", str(padre))
    expect(detalle.locator("h2")).to_have_text(nombre)
    detalle.locator("[data-editar]").click()
    detalle.locator("[name=details]").fill("Adaptador y batería")
    detalle.locator("[type=submit]").click()
    expect(detalle.locator(".md")).to_contain_text("Adaptador")
    with page.expect_response(f"**/api/items/{padre}"):
        detalle.locator(f'[data-marcar="{padre}"]').click()
    assert _items(api)[padre]["done"]
    detalle.locator("[data-cerrar]").click()
    page.reload()
    expect(page.locator(".tm")).to_be_visible()
    page.locator("h1").click()
    page.keyboard.press(
        "Shift+R" if ancho >= 768 else "r"
    )  # escritorio: el anterior es la cuadrícula… y antes la lista
    if ancho >= 768:
        page.keyboard.press("Shift+R")
    expect(page.locator("#itemList")).to_be_visible()
    expect(page.locator("#tareasCtx [data-ctx=puntual]")).to_have_attribute("aria-checked", "true")
    api.delete(f"/api/items/{padre}")
    api.delete(f"/api/items/{otro}")


def test_atajos_de_captura_y_rueda(page, server, api):
    page.goto(server + "/tareas")
    page.wait_for_load_state("networkidle")
    page.keyboard.press("c")
    form = page.locator("#tareasCapture")
    form.locator("[data-capture-text]").fill("Archivar propuesta")
    form.locator("[data-hoy]").click()
    form.locator("[data-alta]").click()
    with page.expect_response(lambda r: "/api/capture" in r.url and not r.request.post_data_json.get("dry_run")):
        form.locator("[type=submit]").click()
    expect(form.locator("[data-capture-text]")).to_have_value("")
    it = next(i for i in _items(api).values() if i["text"] == "Archivar propuesta")
    assert it["priority"] == "alta" and it["due_date"]
    page.locator("[data-view=matriz]").click()
    page.keyboard.press("r")
    expect(page.locator(".t-tablero .pj-kanban")).to_be_visible()
    page.keyboard.press("r")
    expect(page.locator(".tm")).to_be_visible()
    page.keyboard.press("Shift+R")
    page.keyboard.press("Shift+R")
    expect(page.locator("[data-view=matriz]")).to_have_attribute("aria-pressed", "true")
    api.delete(f"/api/items/{it['id']}")


def test_casilla_en_el_mapa(page, server, api):
    nombre = "Anotar la próxima fecha"
    tid = _nuevo(api, nombre)
    paso = _nuevo(api, "Mirar el calendario", parent_id=tid)
    page.goto(server + "/tareas?vista=mapa")
    page.fill("#taskSearch", nombre)
    expect(page.locator("#tBuscarNodo option")).to_have_count(2)
    with page.expect_response(f"**/api/items/{paso}", timeout=5000):
        page.locator(f'.tm-paso[data-id="{paso}"] [data-marcar]').click()
    expect(page.locator(f'.tm-tarea[data-id="{tid}"] .tm-meta')).to_contain_text("1/1")
    with page.expect_response(f"**/api/items/{tid}", timeout=5000):
        page.locator(f'.tm-tarea[data-id="{tid}"] > .tm-nodo [data-marcar]').click()
    assert _items(api)[tid]["done"] and _items(api)[paso]["done"]
    api.delete(f"/api/items/{tid}")
