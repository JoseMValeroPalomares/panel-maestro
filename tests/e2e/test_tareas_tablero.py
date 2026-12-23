"""Tareas en tablero: columnas como las de Proyectos, arrastrar entre ellas, agrupar y detalle."""

import uuid

import pytest
from playwright.sync_api import expect

from tests.e2e.test_board import drag


@pytest.fixture()
def tareas(api):
    marca = f"z{uuid.uuid4().int % 10**6}"  # sin letras: «Tab C» no puede coincidir con la marca de las otras
    ids = [api.post("/api/items", json={"text": f"Tab {n} {marca}", "type": "tarea"}).json()["id"] for n in "ABC"]
    paso = api.post("/api/items", json={"text": "Paso de A", "type": "tarea", "parent_id": ids[0]}).json()["id"]
    api.put("/api/prefs/tareas.tablero-agrupar", json={"value": "estado"})
    yield {"a": ids[0], "b": ids[1], "c": ids[2], "paso": paso, "marca": marca}
    for i in ids:
        api.delete(f"/api/items/{i}")
    api.put("/api/prefs/tareas-view", json={"value": "lista"})


def _item(api, i):
    return next(x for x in api.get("/api/items").json()["items"] if x["id"] == i)


def _abrir(page, server):
    page.set_viewport_size({"width": 1500, "height": 900})
    page.goto(f"{server}/tareas")
    page.locator(".il-item").first.wait_for()
    page.click("[data-view=tablero]")
    page.locator(".t-tablero .pj-kanban").wait_for()


def _a_columna(page, i, col):
    asa = page.locator(f'.pj-task[data-id="{i}"] [data-drag-handle]').bounding_box()
    lista = page.locator(f'.pj-col-list[data-col="{col}"]').bounding_box()
    drag(page, {"x": asa["x"] + 6, "y": asa["y"] + 8}, {"x": lista["x"] + 90, "y": lista["y"] + 24}, steps=14)


def test_columnas_de_estado_arrastrar_y_marcar(page, server, api, tareas):
    _abrir(page, server)
    assert page.locator(".pj-col-title").evaluate_all("els => els.map((e) => e.firstChild.textContent.trim())") == [
        "Por hacer",
        "En curso",
        "Hecho",
    ]
    _a_columna(page, tareas["a"], "doing")
    expect(page.locator(f'[data-col="doing"] .pj-task[data-id="{tareas["a"]}"]')).to_be_visible()
    page.wait_for_timeout(300)
    assert _item(api, tareas["a"])["en_curso"] is True
    page.locator(f'.pj-task[data-id="{tareas["b"]}"] > .pj-task-check').check()
    expect(page.locator(f'[data-col="done"] .pj-task[data-id="{tareas["b"]}"]')).to_be_visible()
    assert _item(api, tareas["b"])["done"] is True
    # los pasos, a la vista y con su casilla
    page.locator(f'[data-hecha="{tareas["paso"]}"]').check()
    expect(page.locator(".pj-sub.is-done", has_text="Paso de A")).to_be_visible()
    # el detalle es el mismo panel lateral
    page.locator(f'[data-abrir="{tareas["c"]}"]').click()
    expect(page.locator("#tDetalle")).to_contain_text(f"Tab C {tareas['marca']}")


def test_por_prioridad_busqueda_y_se_recuerda(page, server, api, tareas):
    _abrir(page, server)
    page.select_option("#tTabAgrupar", "prioridad")
    expect(page.locator(".pj-col")).to_have_count(4)
    _a_columna(page, tareas["b"], "alta")
    expect(page.locator(f'[data-col="alta"] .pj-task[data-id="{tareas["b"]}"]')).to_be_visible()
    page.wait_for_timeout(600)
    assert _item(api, tareas["b"])["priority"] == "alta"
    page.fill("#taskSearch", f"Tab C {tareas['marca']}")
    expect(page.locator(".pj-task")).to_have_count(1)
    page.reload()
    expect(page.locator(".pj-col")).to_have_count(4)
    assert page.get_attribute("[data-view=tablero]", "aria-pressed") == "true"


def test_en_el_movil_se_elige_en_un_menu(page, server, api, tareas):
    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(f"{server}/tareas")
    page.locator(".il-item").first.wait_for()
    page.click("#tVistaMovil")
    page.get_by_role("menuitemradio", name="Tablero").click()
    expect(page.locator(f'.pj-task[data-id="{tareas["a"]}"]')).to_be_visible()
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
