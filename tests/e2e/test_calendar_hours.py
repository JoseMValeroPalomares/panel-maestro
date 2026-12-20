"""Calendario: la altura de cada hora crece con el ancho de la columna (las franjas no quedan aplastadas)."""

from datetime import date, timedelta

import pytest
from playwright.sync_api import expect


def medir(page):
    return page.evaluate("""() => { const s = document.querySelector('.cal-scroll'), g = document.querySelector('.cal-grid');
      const cols = [...document.querySelectorAll('.cal-col')], heads = [...document.querySelectorAll('.cal-dayhead')];
      return { col: cols[0].getBoundingClientRect().width, hour: parseFloat(g.style.getPropertyValue('--hour')),
               scrolls: s.scrollHeight > s.clientHeight, top: s.scrollTop,
               skew: Math.abs(cols.at(-1).getBoundingClientRect().right - heads.at(-1).getBoundingClientRect().right) } }""")


@pytest.mark.parametrize("vista,ratio", [("week", 2.2), ("3d", 4.2)])
def test_franjas_proporcionadas_y_cabecera_cuadrada(page, server, vista, ratio):
    page.set_viewport_size({"width": 1920, "height": 1080})
    page.goto(f"{server}/calendario?vista={vista}")
    page.wait_for_selector(".cal-col")
    page.wait_for_load_state("networkidle")
    m = medir(page)
    assert m["hour"] >= 72 and m["col"] / m["hour"] <= ratio
    assert m["skew"] < 1  # la barra de desplazamiento no descuadra la cabecera


def test_vista_dia_de_borde_a_borde_y_sin_rotulo(page, server):
    page.set_viewport_size({"width": 1920, "height": 1080})
    page.goto(f"{server}/calendario?vista=day")
    page.wait_for_selector(".cal-col")
    page.wait_for_load_state("networkidle")
    tarjeta = page.locator("#calendar .cal-grid").evaluate("g => g.parentElement.getBoundingClientRect().width")
    assert abs(page.locator("#calendar .cal-grid").bounding_box()["width"] - tarjeta) < 2
    assert medir(page)["skew"] < 1
    assert page.locator(".cal-allday .cal-gutter").inner_text() == ""
    assert page.get_by_role("group", name="Todo el día").count() == 1  # el lector de pantalla sí lo anuncia


def test_altura_elegida_se_recuerda(page, server):
    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(f"{server}/calendario?vista=week")
    page.wait_for_selector(".cal-col")
    page.wait_for_load_state("networkidle")
    normal = medir(page)
    assert normal["scrolls"]
    page.click("#calHoursBtn")
    page.click("dialog[open] .choice-chip:has(input[value=fit])")
    page.click("dialog[open] [type=submit]")
    page.wait_for_timeout(400)
    fit = medir(page)
    assert fit["hour"] < normal["hour"]  # «Que quepa todo»: cabe el horario entero
    page.reload()
    page.wait_for_selector(".cal-col")
    page.wait_for_load_state("networkidle")
    assert abs(medir(page)["hour"] - fit["hour"]) <= 1


def test_abre_en_la_hora_actual_o_en_lo_primero(page, server, api):
    # otra semana con un evento por la tarde: la rejilla empieza cerca de él, no arriba del todo
    dia = (date.today() + timedelta(days=14)).isoformat()
    api.post("/api/calendar/events", json={"title": "Tarde E2E", "start": f"{dia}T18:00", "end": f"{dia}T19:00"})
    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(f"{server}/calendario?vista=day&dia={dia}")
    page.locator(".cal-ev", has_text="Tarde E2E").wait_for()
    page.wait_for_load_state("networkidle")
    assert medir(page)["top"] > 0


@pytest.mark.parametrize("ancho", [375, 768, 1280, 1440])
def test_barra_y_captura_del_calendario(page, server, ancho):
    page.set_viewport_size({"width": ancho, "height": 900})
    page.emulate_media(reduced_motion="reduce")
    page.goto(f"{server}/calendario?vista=week&dia=2032-03-08")
    page.locator(".cal-col").first.wait_for()
    fecha = page.locator("#calTitle").bounding_box()
    filtro = page.locator(".cal-toolbar .ctx-switch").bounding_box()
    vistas = page.locator(".cal-views").bounding_box()
    agenda = page.locator("[data-cal-view=agenda]").bounding_box()
    menu = page.locator("#calMenuBtn").bounding_box()
    assert agenda["x"] + agenda["width"] <= menu["x"]
    assert menu["y"] <= agenda["y"] + agenda["height"] / 2 <= menu["y"] + menu["height"]
    assert page.locator(".page-body").evaluate("el => el.scrollWidth <= el.clientWidth")

    mini = page.locator(".cal-mini-panel").bounding_box()
    colores = page.locator(".cal-colores").bounding_box()
    horas = page.locator("#calHoursBtn").bounding_box()
    assert page.locator("#calQuick, #calRoutinesBtn").count() == 0
    if ancho >= 1024:
        assert fecha["x"] + fecha["width"] < filtro["x"]
        # el horario visible va entre los contextos y las vistas
        assert filtro["x"] + filtro["width"] < horas["x"] and horas["x"] + horas["width"] < vistas["x"]
        assert filtro["y"] <= fecha["y"] + fecha["height"] / 2 <= filtro["y"] + filtro["height"]
        assert mini["y"] + mini["height"] < colores["y"]
        assert mini["x"] == colores["x"]
        principal = page.locator(".cal-main").bounding_box()
        pie = principal["y"] + principal["height"]
        assert abs(colores["y"] + colores["height"] - pie) < 12
    else:
        page.locator("[data-mini-fold]").click()
        assert page.locator(".cal-mini-day:visible").count() == 42
        page.locator("[data-mini-fold]").click()
        assert page.locator(".cal-mini-day:visible").count() == 7
    page.keyboard.press("n")
    expect(page.locator("dialog.cal-form[open] #calEdTitle")).to_be_focused()


def test_flechas_del_filtro_conservan_la_fecha(page, server):
    page.goto(f"{server}/calendario?vista=week&dia=2032-03-08")
    page.locator(".cal-col").first.wait_for()
    activo = page.locator(".cal-toolbar [data-ctx][aria-checked=true]")
    anterior = activo.get_attribute("data-ctx")
    try:
        activo.press("ArrowRight")
        assert activo.get_attribute("data-ctx") != anterior
        page.wait_for_load_state("networkidle")
        assert page.url.endswith("?vista=week&dia=2032-03-08")
    finally:
        page.locator(f'.cal-toolbar [data-ctx="{anterior}"]').click()
