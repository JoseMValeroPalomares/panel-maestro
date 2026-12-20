"""Horario de rutinas con una casilla por fecha y un único calendario por página."""

import os
from pathlib import Path

import pytest
from playwright.sync_api import expect

from tests.e2e.test_ronda6 import _nuevo
from tests.e2e.test_rutinas_horas import _limpiar
from tests.e2e.test_tema import CONTRAST


@pytest.mark.parametrize("ancho,tema", [(1280, "mocha"), (768, "light"), (375, "latte")])
def test_semana_dia_y_casillas(page, server, api, ancho, tema):
    _limpiar(api)
    dia = "2026-11-16"
    rid = _nuevo(api, "Mañana", "rutina")
    desayuno = _nuevo(api, "Desayunar 20 min", parent_id=rid, due_time="08:00")
    _nuevo(api, "Ejercicio 45 min", parent_id=rid, due_time="09:00")
    _nuevo(api, "Lectura", "rutina")
    page.set_viewport_size({"width": ancho, "height": 812})
    page.add_init_script(f"localStorage.setItem('theme', '{tema}')")
    page.emulate_media(reduced_motion="reduce")
    page.goto(f"{server}/rutinas?vista=semana&dia={dia}")
    expect(page.locator(".cal-col")).to_have_count(7)
    expect(page.locator(".rt-recuento").first).to_have_text("0/3 · 0 %")
    expect(page.locator("#rtSub")).to_contain_text("0 de 21")
    assert page.locator(".rt-libre").first.inner_text() == "Libre 40 min"
    assert page.locator(".cal-ev:not([data-kind=routine])").count() == 0
    check = page.locator(f'[data-cal-check="r{desayuno}@{dia}"]')
    with page.expect_response(f"**/routines/{desayuno}/check") as respuesta:
        check.click()
    assert respuesta.value.ok
    expect(check).to_have_attribute("aria-checked", "true")
    expect(page.locator("#rtSub")).to_contain_text("1 de 21")
    expect(page.locator(".rt-recuento").nth(1)).to_have_text("0/3 · 0 %")
    assert not page.evaluate(CONTRAST)["bad"]
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    expect(check.locator(".is-drawing")).to_have_count(0)
    page.click("#rtNew")
    hora = page.locator(".cal-ev:not(.is-short) .cal-time").first
    expect(hora).to_have_text("09:00 · 45′")
    assert hora.evaluate("e => e.scrollWidth <= e.clientWidth")
    if carpeta := os.environ.get("BOARD_SHOTS"):
        page.screenshot(path=Path(carpeta) / f"semana-{ancho}.png")
    page.keyboard.press("Escape")
    page.locator(".cal-dayhead").first.click()
    # el día: «Tu día» a la izquierda (sin rejilla de horas) y las tarjetas
    expect(page.locator("#rtHorario")).to_be_hidden()
    if ancho >= 768:
        expect(page.locator("#rtMapa .rt-mapa-fila", has_text="Mañana")).to_contain_text("1/2")
    expect(page.locator("#rtSub")).to_contain_text("1 de 3")
    expect(page.locator(f'[data-step="{desayuno}"] [data-act="check"]')).to_have_attribute("aria-checked", "true")
    page.reload()
    expect(page.locator(f'[data-step="{desayuno}"] [data-act="check"]')).to_have_attribute("aria-checked", "true")
    if carpeta:
        page.screenshot(path=Path(carpeta) / f"dia-{ancho}.png")
    with page.expect_response(f"**/api/items/{desayuno}") as respuesta:
        page.locator(f'[data-step="{desayuno}"] [data-act="check"]').click()
    assert respuesta.value.ok
    expect(page.locator("#rtSub")).to_contain_text("0 de 3")
    expect(page.locator(f'[data-step="{desayuno}"] [data-act="check"]')).to_have_attribute("aria-checked", "false")
    page.click("[data-semana]")
    expect(page.locator("#rtSub")).to_contain_text("0 de 21")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")


def test_pasos_cortos_foco_y_cambio_de_semana(page, server, api):
    _limpiar(api)
    rid = _nuevo(api, "Salida", "rutina")
    agua = _nuevo(api, "Agua 5 min", parent_id=rid, due_time="08:00")
    _nuevo(api, "Mochila 5 min", parent_id=rid, due_time="08:05")
    page.emulate_media(reduced_motion="no-preference")
    page.goto(f"{server}/rutinas?vista=semana&dia=2026-11-16")
    bloques = page.locator('.cal-col[data-day="2026-11-16"] .cal-ev')
    expect(bloques).to_have_count(2)
    # los pasos seguidos se apilan (opción pila del calendario): uno debajo del otro, a todo el ancho
    assert bloques.evaluate_all(
        "([a,b]) => a.offsetTop + a.offsetHeight <= b.offsetTop && a.offsetWidth === b.offsetWidth"
    )
    boton = page.locator(f'button[data-key="r{agua}@2026-11-16"]')
    page.evaluate("""document.addEventListener('animationstart', e => {
        if (e.target.closest('.cal-check .tick-draw')) window.trazo = true;
    })""")
    with page.expect_response(f"**/routines/{agua}/check"):
        boton.press("Space")
    page.wait_for_function("window.trazo", timeout=3000)
    expect(boton).to_be_focused()
    page.click('[data-periodo="1"]')
    expect(page.locator("#rtSub")).to_contain_text("0 de 14")
    page.click('[data-periodo="-1"]')
    expect(page.locator("#rtSub")).to_contain_text("1 de 14")
    expect(boton.locator(".cal-check")).to_have_attribute("aria-checked", "true")
