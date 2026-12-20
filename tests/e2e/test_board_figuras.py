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


def _sin_paneles(page):
    """El lienzo despejado (en el móvil, la hoja de «Elementos» empieza abierta encima)."""
    page.evaluate("LienzoPaneles.poner('elementos', false, {recordar: false}); LienzoPaneles.poner('formas', false)")
    page.wait_for_timeout(250)


@pytest.mark.parametrize("ancho,tema", [(1280, "mocha"), (768, "light"), (375, "latte")])
def test_lista_del_tablero(page, server, api, ancho, tema):
    bid = _board(api, {"nodes": []})
    page.add_init_script(f"localStorage.setItem('theme', '{tema}')")
    page.set_viewport_size({"width": ancho, "height": 812})
    _open(page, server, bid)
    page.set_viewport_size({"width": ancho, "height": 812})
    _sin_paneles(page)
    _accion(page, "Lista con casillas")
    # se escribe en el sitio: título, Intro, filas (Intro = otra), Intro en una vacía = terminar
    page.locator('.ficha-editor[aria-label="Título"]').fill("Miércoles")
    page.keyboard.press("Enter")
    page.locator('.ficha-editor[aria-label="Texto de la fila"]').fill("Preparar el tema")
    page.keyboard.press("Enter")
    page.locator('.ficha-editor[aria-label="Texto de la fila"]').fill("Sincronizar")
    page.keyboard.press("Enter")
    page.keyboard.press("Enter")
    assert page.locator(".ficha-editor").count() == 0
    n = doc(page)["nodes"][0]
    assert n["text"] == "Miércoles" and [f["texto"] for f in n["filas"]] == ["Preparar el tema", "Sincronizar"]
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
    # quitar una fila: vaciarla y Retroceso
    page.locator('.node-lista [data-fila-txt="1"]').dblclick()
    page.locator('.ficha-editor[aria-label="Texto de la fila"]').fill("")
    page.keyboard.press("Backspace")
    page.evaluate("__board.save()")
    assert saved(api, bid)["nodes"][0]["filas"] == [{"hecha": True, "texto": "Preparar el tema"}]
    page.reload()
    check.wait_for()
    assert check.get_attribute("aria-checked") == "true"
    assert "Preparar el tema" in page.evaluate("__board.exportSvg()")
    _sin_paneles(page)
    page.locator(".node-lista [data-ficha-titulo]").first.click()
    page.keyboard.press("Delete")
    assert not doc(page)["nodes"]


def test_progreso_y_mapa(page, server, api):
    bid = _board(api, {"nodes": []})
    _open(page, server, bid)
    _accion(page, "progreso")
    page.locator('.ficha-editor[aria-label="Título"]').fill("Ideas procesadas")
    page.keyboard.press("Enter")
    page.locator(".node-progreso [data-ficha-cifra]").dblclick()
    page.locator('.ficha-editor[aria-label="Hecho / objetivo"]').fill("61 / 200")
    page.keyboard.press("Enter")
    page.locator('.node-progreso [data-ficha-act="mas"]').click()
    n = doc(page)["nodes"][0]
    assert (n["text"], n["hecho"], n["objetivo"]) == ("Ideas procesadas", 62, 200)
    assert "Ideas procesadas" in page.evaluate("__board.exportSvg()")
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
