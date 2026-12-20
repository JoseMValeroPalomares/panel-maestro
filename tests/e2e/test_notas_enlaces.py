"""Sugerencias al escribir [[, enlaces sugeridos, filtro de estado y vista Mes con «Dónde va»."""

import re

import pytest
from playwright.sync_api import expect

TEMA = "El axón libera moléculas en la sinapsis y el receptor responde con una corriente de iones. "


@pytest.fixture()
def notas(api):
    for nid, titulo, texto in (
        ("ne-moleculas", "Moléculas señal", TEMA * 3),
        ("ne-origen", "Origen neuronal", TEMA * 3 + "\n\nUna molécula señal cruza el hueco.\n\n"),
    ):
        api.post(f"/api/notes/{nid}", json={"title": titulo, "category": "Neuro E2E - Sinapsis", "content": texto})
    yield
    for nid in ("ne-moleculas", "ne-origen"):
        api.delete(f"/api/notes/{nid}")


def _editar(page, server, nid):
    page.goto(f"{server}/?note={nid}")
    page.locator("#noteTitle").wait_for()
    page.locator("[data-call=setMode][data-args*=edit]").click()
    ta = page.locator("#noteContent")
    ta.press("Control+End")
    return ta


def test_sugerencias_al_escribir_un_enlace(page, server, notas):
    ta = _editar(page, server, "ne-origen")
    lista = page.locator("#wikiAuto")
    page.keyboard.type("La [[mol")
    expect(lista.get_by_role("option").first).to_contain_text("Moléculas señal")
    page.keyboard.press("Enter")
    assert ta.input_value().endswith("La [[moléculas señal]]")  # con la minúscula que se escribió
    page.keyboard.type(" y [[molécula señal")  # en singular ya enlaza: la primera opción lo deja así
    page.keyboard.press("Tab")
    assert ta.input_value().endswith(" y [[molécula señal]]")
    page.keyboard.type(" [[mol")
    page.keyboard.press("Escape")  # cierra la lista, no el editor
    expect(lista).to_be_hidden()
    expect(page.locator("#editPane")).to_be_visible()
    page.keyboard.type("]]\n\nmensajero")
    for _ in range(9):
        page.keyboard.press("Shift+ArrowLeft")
    page.keyboard.press("Control+k")  # con algo seleccionado, ese texto se queda
    page.keyboard.type("mol")
    page.keyboard.press("Enter")
    assert ta.input_value().endswith("[[Moléculas señal|mensajero]]")
    enlaces = page.locator("#previewContent .wiki-link:not(.missing)[data-note-id=ne-moleculas]")
    expect(enlaces).to_have_text(["moléculas señal", "molécula señal", "mensajero"])


def test_enlaces_sugeridos_se_aplican_y_se_deshacen(page, server, api, notas):
    page.goto(f"{server}/?note=ne-origen")
    page.locator("#noteMenuBtn").click()
    page.get_by_role("menuitem", name="Sugerir enlaces a otras notas").click()
    dlg = page.locator(".es-modal")
    expect(dlg.locator(".es-row input:checked")).to_have_count(1)
    dlg.get_by_role("button", name="Enlazar 1").click()
    expect(page.locator(".toast").last).to_contain_text("1 enlace en 1 nota")
    assert "Una [[molécula señal]] cruza" in api.get("/api/notes/ne-origen").json()["content"]
    page.get_by_role("button", name="Deshacer").click()
    expect(page.locator(".toast", has_text="Enlaces deshechos")).to_be_visible()
    assert "[[" not in api.get("/api/notes/ne-origen").json()["content"]


def test_filtro_consolidado_a_la_vista(page, server, api, notas):
    api.patch("/api/notes/ne-moleculas/status", json={"status": "consolidado"})
    page.goto(server + "/")
    chip = page.locator('[data-status-filter="consolidado"]')
    caja, panel = chip.bounding_box(), page.locator("#sidebar").bounding_box()
    assert caja["x"] + caja["width"] <= panel["x"] + panel["width"]
    chip.click()
    expect(page.locator('.note-row[data-id="ne-moleculas"]')).to_be_visible()  # su categoría se abre sola
    expect(page.locator('.note-row[data-id="ne-origen"]')).to_have_count(0)


def test_mes_sin_desbordes_y_donde_va(page, server, api):
    proyecto = api.post("/api/proyectos", json={"nombre": "Proyecto del mes"}).json()
    pid = proyecto.get("id") or proyecto["proyecto"]["id"]
    item = api.post("/api/items", json={"text": "Entrega de medianoche con título largo", "type": "tarea"}).json()
    iid = item.get("id") or item["item"]["id"]
    page.goto(server + "/calendario")
    page.locator("[data-cal-view=month]").click()
    dia = page.locator(".cal-mcell:not(.is-out)").nth(9).get_attribute("data-day")
    api.patch(f"/api/items/{iid}", json={"due_date": dia, "due_time": "23:59"})
    page.reload()
    page.locator("[data-cal-view=month]").click()
    piezas = page.locator(".cal-chip", has_text="Entrega de medianoche")
    expect(piezas).to_have_count(1)  # solo en su día, aunque «acabe» a las 00:59
    dentro = """(c) => c.querySelector('.cal-title').getBoundingClientRect().right
        <= c.closest('.cal-mcell').getBoundingClientRect().right"""
    assert piezas.evaluate(dentro)
    assert piezas.evaluate("(c) => c.closest('.cal-mcell').dataset.day") == dia
    vacia = page.locator(".cal-mcell:not(.is-out):not(:has(.cal-chip))").first
    vacia.click(position={"x": 12, "y": 60})
    page.locator("[data-cd-nuevo]").click()
    page.locator("#calEdTitle").fill("Reunión del proyecto 12:00")
    expect(page.locator("dialog.cal-form [data-hint]")).to_contain_text("12:00")
    donde = page.locator("#calEdWhere")
    expect(donde.locator(f'option[value="p:{pid}"]')).to_have_text("Proyecto del mes")
    donde.select_option(f"p:{pid}")
    page.get_by_role("button", name="Guardar evento", exact=True).click()
    expect(page.locator("dialog.cal-form")).to_have_count(0)
    page.keyboard.press("Escape")  # el formulario se abre encima de la ventana del día: se cierra también
    expect(page.locator("dialog.cal-dia")).to_have_count(0)
    page.locator(".cal-chip", has_text=re.compile("Reunión")).click()
    expect(page.locator("#calEdWhere")).to_have_value(f"p:{pid}")
    api.delete(f"/api/items/{iid}")
    api.delete(f"/api/proyectos/{pid}")
