"""Pantalla completa del tablero: F entra y sale, y nada flota encima del lienzo ni se pisa entre sí."""

import pytest

from tests.e2e.test_board import _board, _open, screen

NODO = {"id": "n1", "kind": "rect", "x": 200, "y": 160, "w": 160, "h": 80, "text": "Caja"}
COMPLETA = "document.querySelector('#boardArea').classList.contains('fullscreen')"
# Parejas visibles que se solapan entre el lienzo, el pie del zoom, el panel y el minimapa
SOLAPES = """() => {
  const cajas = ['.board-bar', '.board-svg', '.board-zoom', '.board-props', '.board-minimap'].map((s) => {
    const e = document.querySelector(s), r = e.getBoundingClientRect();
    return r.width && getComputedStyle(e).opacity !== '0' ? [s, r] : null;
  }).filter(Boolean);
  const out = [];
  cajas.forEach(([a, p], i) => cajas.slice(i + 1).forEach(([b, q]) => {
    if (Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1) out.push(a + ' ' + b);
  }));
  return out; }"""


def test_f_entra_y_sale(page, server, api):
    _open(page, server, _board(api, {"nodes": [NODO]}), props=True)
    page.keyboard.press("f")
    page.wait_for_function(COMPLETA)
    assert page.get_attribute("#btnFullscreen", "aria-pressed") == "true"
    page.keyboard.press("f")
    page.wait_for_function(f"!{COMPLETA}")
    # También justo después de pulsar el botón, o con el foco en el panel
    page.click("#btnFullscreen")
    page.wait_for_function(COMPLETA)
    page.keyboard.press("f")
    page.wait_for_function(f"!{COMPLETA}")
    page.locator(".board-props button").first.focus()
    page.keyboard.press("f")
    page.wait_for_function(COMPLETA)
    # Esc suelta primero la selección y después sale
    page.evaluate("document.activeElement.blur(); __board.state.sel = new Set(['n1']); __board.renderAll()")
    page.keyboard.press("Escape")
    assert page.evaluate(COMPLETA) and page.evaluate("__board.state.sel.size") == 0
    page.keyboard.press("Escape")
    page.wait_for_function(f"!{COMPLETA}")
    # Escribiendo es una letra: ni en un campo ni en el texto de una forma
    p = screen(page, 280, 200)
    page.mouse.dblclick(p["x"], p["y"])
    page.wait_for_function("__board.state.editing")
    page.keyboard.type("f")
    assert not page.evaluate(COMPLETA)


@pytest.mark.parametrize("ancho,alto", [(1920, 1080), (1366, 768), (390, 844)])
def test_nada_se_pisa(page, server, api, ancho, alto):
    _open(page, server, _board(api, {"nodes": [NODO]}), props=True)
    page.set_viewport_size({"width": ancho, "height": alto})
    page.evaluate("document.activeElement.blur()")
    page.keyboard.press("f")
    page.wait_for_function(COMPLETA)
    page.wait_for_timeout(2200)  # el minimapa suelto se aparta solo al dejar de moverse
    assert page.evaluate(SOLAPES) == []
    if ancho > 900:
        assert page.locator(".board-minimap").is_visible()  # al pie del panel
    # El resto de la página (la barra del móvil, por ejemplo) no asoma por encima
    assert page.evaluate(
        "() => [10, innerWidth / 2, innerWidth - 10].every((x) => document.querySelector('#boardArea').contains(document.elementFromPoint(x, innerHeight - 10)))"
    )
