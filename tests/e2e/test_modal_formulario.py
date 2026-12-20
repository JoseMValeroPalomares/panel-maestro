"""Formularios comunes en Economía y el resto de secciones. El foco y las acciones siguen accesibles."""

import os
from pathlib import Path

import pytest
from playwright.sync_api import expect

from tests.e2e.helpers import wait_still
from tests.e2e.test_board import _board, _open


def _comprobar_ventana(page, titulo):
    dlg = page.get_by_role("dialog", name=titulo, exact=True)
    expect(dlg).to_be_visible()
    wait_still(page, "dialog.modal-formulario[open]")
    caja = dlg.bounding_box()
    ancho, alto = page.viewport_size["width"], page.viewport_size["height"]
    assert abs(caja["x"] * 2 + caja["width"] - ancho) <= 2
    if ancho < 768:
        assert abs(caja["y"] + caja["height"] - alto) <= 2
    else:
        assert abs(caja["y"] * 2 + caja["height"] - alto) <= 2
    assert dlg.evaluate("""d => {
        const f = d.querySelector('form');
        return d.scrollWidth <= d.clientWidth && f.scrollWidth <= f.clientWidth &&
          d.querySelector('[type=submit]').form === f &&
          [...d.querySelectorAll('.modal-footer button, .modal-close')].every(b => {
            const r = b.getBoundingClientRect();
            return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
          });
    }"""), titulo
    if capturas := os.environ.get("BOARD_SHOTS"):
        page.screenshot(path=Path(capturas) / f"modal-{ancho}-{titulo}.png")
    return dlg


@pytest.mark.parametrize("ancho", [375, 768, 1280])
def test_economia_ventanas_y_foco(page, server, ancho):
    page.set_viewport_size({"width": ancho, "height": 720})
    page.emulate_media(reduced_motion="reduce")
    page.goto(server + "/economia")
    page.wait_for_selector("#ecMoney .skeleton", state="detached")
    for selector, titulo, campo in [
        ("#ecNew", "Apuntar", "importe"),
        (".panel-header [data-add=account]", "Nueva cuenta", "nombre"),
        ("[data-add=wish]", "Algo que quieres comprar", "nombre"),
        ("[data-add=debt]", "Nueva deuda", "persona"),
        ("[data-add=recurring]", "Nuevo gasto o ingreso de cada mes", "concepto"),
        ("[data-budgets]", "Presupuesto de cada mes", None),
    ]:
        boton = page.locator(selector)
        boton.click()
        dlg = _comprobar_ventana(page, titulo)
        amplio = selector in ("#ecNew", "[data-add=recurring]")
        assert dlg.bounding_box()["width"] == (ancho if ancho < 768 else 560 if amplio else 400)
        expect(dlg.locator(f"[name={campo}]" if campo else "[data-budget]").first).to_be_focused()
        page.keyboard.press("Escape")
        expect(dlg).to_have_count(0)
        expect(boton).to_be_focused()


def test_economia_guardar_y_editar_movimiento(page, server):
    page.goto(server + "/economia")
    page.wait_for_selector("#ecMoney .skeleton", state="detached")
    page.click("#ecNew")
    dlg = _comprobar_ventana(page, "Apuntar")
    dlg.locator("[data-tipo=transferencia]").click()
    expect(dlg.locator("[name=cuenta_destino]")).to_be_visible()
    dlg.locator("[data-tipo=gasto]").click()
    dlg.locator("[name=importe]").fill("3,25")
    dlg.locator("[name=concepto]").fill("Cuaderno")
    dlg.locator("[type=submit]").click()
    page.locator("[data-edit-mov]", has_text="Cuaderno").click()
    dlg = _comprobar_ventana(page, "Movimiento")
    expect(dlg.locator("[name=importe]")).to_have_value("3,25")
    expect(dlg.locator("[data-fac-mov] input")).to_be_attached()
    dlg.locator("[data-del]").click()
    expect(page.locator("[data-edit-mov]", has_text="Cuaderno")).to_have_count(0)


def test_factura_con_nombre_largo_y_visor(page, server):
    page.set_viewport_size({"width": 375, "height": 667})
    page.goto(server + "/economia")
    imagen = page.locator("#ecNew").screenshot()
    nombre = "recibo" * 20 + ".png"
    page.set_input_files("#ecFacFile", {"name": nombre, "mimeType": "image/png", "buffer": imagen})
    dlg = _comprobar_ventana(page, "Factura guardada")
    expect(dlg.locator("[name=proveedor]")).to_be_focused()
    dlg.locator("[name=titulo]").fill("Recibo del curso")
    dlg.locator("[data-fac-ver]").click()
    expect(page.locator("dialog.ec-fac-img img")).to_be_visible()
    page.keyboard.press("Escape")
    expect(dlg.locator("[data-fac-ver]")).to_be_focused()
    dlg.locator("[type=submit]").click()
    expect(page.locator("[data-fac-view]")).to_contain_text("Recibo del curso")


def test_contexto_del_tablero_y_avisos(page, server, api):
    _open(page, server, _board(api, {"nodes": []}))
    page.click("#btnBoardMenu")
    page.get_by_role("menuitem", name="Contexto o proyecto…").click()
    dlg = _comprobar_ventana(page, "¿De qué es «E2E tablero»?")
    dlg.locator("[type=submit]").click()
    expect(dlg).to_have_count(0)
    page.click(".sidebar [data-open-more]")
    page.get_by_role("button", name="Avisos y recordatorios").click()
    dlg = _comprobar_ventana(page, "Avisos")
    dlg.get_by_role("button", name="Cancelar").click()
    expect(dlg).to_have_count(0)


@pytest.mark.parametrize(
    "ruta,boton,titulo", [("proyectos", "#pjNew", "Nuevo proyecto"), ("universidad", "#uniAdd", "Nueva asignatura")]
)
def test_formularios_de_alta_en_movil(page, server, ruta, boton, titulo):
    page.set_viewport_size({"width": 375, "height": 667})
    page.goto(f"{server}/{ruta}")
    page.click(boton)
    dlg = _comprobar_ventana(page, titulo)
    dlg.locator(".modal-close").click()
    expect(page.locator(boton)).to_be_focused()


def test_duplicar_evento_en_movil(page, server):
    page.set_viewport_size({"width": 375, "height": 667})
    page.goto(server + "/calendario")
    page.evaluate("""Calendar.openEditor({
        kind: 'event', title: 'Reunión', start: '2026-11-18T12:00', end: '2026-11-18T13:00',
        recurring: true, series_start: '2026-11-11T12:00'
    })""")
    dlg = _comprobar_ventana(page, "Evento")
    expect(dlg.locator("[data-del]")).to_have_text("Borrar la serie")
    dlg.locator("[data-dup]").click()
    copia = _comprobar_ventana(page, "Nuevo evento")
    expect(copia.locator("#calEdTitle")).to_have_value("Reunión")
    expect(copia.locator("[data-del]")).to_have_count(0)
    copia.get_by_role("button", name="Cancelar").click()
    expect(copia).to_have_count(0)
