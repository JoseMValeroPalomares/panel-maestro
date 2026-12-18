"""Figuras del tablero autónomas, sin efectos en las tareas del Inbox."""

import os
from pathlib import Path

import pytest

from tests.e2e.test_board import _board, _open, doc, saved


def _accion(page, nombre):
    page.locator(".board-svg").focus()
    page.keyboard.press("/")
    page.locator("#baInput").fill(nombre)
    page.locator("#baInput").press("Enter")


def _guardar(page):
    page.locator('button[form="formaTablero"]').click()
    page.locator("#formaTablero").wait_for(state="detached")


@pytest.mark.parametrize("ancho,tema", [(1280, "mocha"), (768, "light"), (375, "latte")])
def test_lista_del_tablero(page, server, api, ancho, tema):
    bid = _board(api, {"nodes": []})
    page.add_init_script(f"localStorage.setItem('theme', '{tema}')")
    page.set_viewport_size({"width": ancho, "height": 812})
    _open(page, server, bid)
    page.set_viewport_size({"width": ancho, "height": 812})
    _accion(page, "Lista con casillas")
    page.fill("[name=titulo]", "Miércoles")
    fila = page.get_by_label("Texto de la fila")
    fila.fill("Preparar el tema")
    fila.press("Enter")
    fila.last.fill("Sincronizar")
    if carpeta := os.environ.get("BOARD_SHOTS"):
        page.wait_for_timeout(450)
        page.screenshot(path=Path(carpeta) / f"lista-editor-{ancho}.png")
    _guardar(page)
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    check = page.locator(".node-lista [data-fila]").first
    check.click(timeout=3000)
    assert check.get_attribute("aria-checked") == "true"
    page.keyboard.press("Control+z")
    assert check.get_attribute("aria-checked") == "false"
    check.press("Space")
    assert check.get_attribute("aria-checked") == "true"
    if carpeta := os.environ.get("BOARD_SHOTS"):
        page.wait_for_timeout(450)
        page.screenshot(path=Path(carpeta) / f"lista-{ancho}.png")
    page.locator(".board-svg").focus()
    page.keyboard.press("Enter")
    page.get_by_label("Quitar fila").last.click()
    _guardar(page)
    page.evaluate("__board.save()")
    assert saved(api, bid)["nodes"][0]["filas"] == [{"hecha": True, "texto": "Preparar el tema"}]
    page.reload()
    check.wait_for()
    assert check.get_attribute("aria-checked") == "true"
    assert "Preparar el tema" in page.evaluate("__board.exportSvg()")
    if ancho < 768:
        page.locator("#btnSidebar").click()
    page.locator(".node-lista text").first.click()
    page.keyboard.press("Delete")
    assert not doc(page)["nodes"]


def test_progreso_y_mapa(page, server, api):
    bid = _board(api, {"nodes": []})
    _open(page, server, bid)
    _accion(page, "progreso")
    page.locator("#formaTablero").wait_for()
    page.keyboard.press("Escape")
    assert not doc(page)["nodes"]
    page.locator("#paneTabPlantilla").click()
    page.locator('[data-shape="progreso"]').click()
    page.fill("[name=titulo]", "Ideas procesadas")
    page.fill("[name=objetivo]", "200")
    page.fill("[name=hecho]", "61")
    _guardar(page)
    assert page.locator(".node-progreso circle").count() == 2
    page.locator(".node-progreso text").first.dblclick()
    page.select_option("[name=indicador]", "barra")
    _guardar(page)
    assert page.locator(".node-progreso circle").count() == 0
    assert "61 / 200" in page.evaluate("__board.exportSvg()")
    _accion(page, "concepto")
    page.locator(".node-concepto [contenteditable]").fill("Ideas")
    page.keyboard.press("Control+Enter")
    page.locator(".board-svg").focus()
    page.keyboard.press("Tab")
    page.locator(".node-concepto [contenteditable]").fill("Proyectos")
    page.keyboard.press("Escape")
    assert len(doc(page)["edges"]) == 1
    _accion(page, "hexágono")
    page.locator(".node-hexagono polygon").wait_for()
    page.evaluate("__board.save()")
    assert [n["kind"] for n in saved(api, bid)["nodes"]] == ["progreso", "concepto", "concepto", "hexagono"]
    page.reload()
    page.locator(".node-hexagono").wait_for()
    exportado = page.evaluate("__board.exportSvg()")
    assert "Ideas procesadas" in exportado and "Proyectos" in exportado and "<polygon" in exportado
