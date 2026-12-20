"""Correcciones compactas (2026-12-20): «Recolocar» la cuadrícula, «Seleccionar» en dos pulsaciones y empezar un paso
concreto de una rutina desde su menú."""

import pytest
from playwright.sync_api import expect

from tests.e2e.test_ronda6 import _nuevo
from tests.e2e.test_rutinas_horas import _limpiar


@pytest.fixture()
def celdas(api):
    api.put("/api/prefs/tareas-sitios", json={"value": None})
    ids = [api.post("/api/items", json={"text": f"Hueco {n}", "type": "tarea"}).json()["id"] for n in "ABC"]
    yield ids
    for i in ids:
        api.delete(f"/api/items/{i}")
    api.put("/api/prefs/tareas-view", json={"value": None})
    api.put("/api/prefs/tareas-sitios", json={"value": None})


def _sitio(page, iid):
    return page.evaluate(
        f"""(() => {{ const li = document.querySelector('.il-list > .il-item[data-id="{iid}"]');
        return [li.style.getPropertyValue('--card-x'), li.style.getPropertyValue('--card-y')]; }})()"""
    )


def test_recolocar_rellena_los_huecos(page, server, api, celdas):
    page.set_viewport_size({"width": 1440, "height": 900})
    page.emulate_media(reduced_motion="reduce")
    page.goto(f"{server}/tareas")
    page.fill("#taskSearch", "Hueco")
    page.wait_for_function("document.querySelectorAll('#itemList .il-item').length === 3")
    assert page.locator("#tRecolocar").is_hidden()  # solo con la cuadrícula
    page.click("[data-view=matriz]")
    expect(page.locator("#tRecolocar")).to_be_visible()
    sitios = "[...document.querySelectorAll('.il-list > .il-item')].map(li => li.style.cssText).sort().join('|')"
    antes = page.evaluate(sitios)
    primera = page.locator(".il-list > .il-item").first
    iid = primera.get_attribute("data-id")
    primera.focus()
    for _ in range(6):
        page.keyboard.press("Alt+ArrowDown")  # la baja y deja un hueco arriba
    sel = f'document.querySelector(\'.il-item[data-id="{iid}"]\').style.getPropertyValue("--card-y")'
    page.wait_for_function(f"{sel} > 0")
    page.click("#tRecolocar")
    page.wait_for_function(f"{sel} === '0'")
    # vuelven a llenar la cuadrícula desde arriba, sin huecos (en orden de lectura: la que se bajó va detrás)
    assert page.evaluate(sitios) == antes


def test_seleccionar_dos_veces_elige_todas(page, server, api, celdas):
    page.goto(f"{server}/tareas")
    page.fill("#taskSearch", "Hueco")
    page.wait_for_function("document.querySelectorAll('#itemList .il-item').length === 3")  # el buscador espera un poco
    boton = page.locator("#btnSelect")
    boton.click()
    expect(boton).to_have_attribute("aria-pressed", "true")
    expect(boton).to_contain_text("Seleccionar todo")
    boton.click()
    expect(page.locator(".il-bulkbar")).to_contain_text("3 seleccionados")
    expect(boton).to_contain_text("Dejar de seleccionar")
    boton.click()
    expect(boton).to_have_attribute("aria-pressed", "false")
    expect(page.locator(".il-bulkbar")).to_be_hidden()


def test_empezar_un_paso_concreto(page, server, api):
    _limpiar(api)
    rid = _nuevo(api, "Arranque", "rutina")
    _nuevo(api, "Estirar", parent_id=rid, duration_min=5)
    leer = _nuevo(api, "Leer", parent_id=rid, duration_min=10)
    try:
        page.goto(f"{server}/rutinas?vista=dia")
        menu = page.locator('[data-act="step-menu"][aria-label*="Leer"]')
        menu.click()
        page.get_by_role("menuitem", name="Empezar este paso").click()
        actual = page.locator("dialog.rt-run[open] .rt-run-step.is-current")
        expect(actual).to_contain_text("Leer")  # no el primero sin hacer, sino el pedido
        page.wait_for_function(f"Timer.current?.item_id === {leer}")
    finally:
        page.evaluate("window.Timer?.current && Timer.stop()")
        _limpiar(api)
