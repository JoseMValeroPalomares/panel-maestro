"""Botón y tecla G de la cuadrícula: se ve, encaja o deja mover libre, y se recuerda."""

from tests.e2e.test_board import _board, _open, doc, drag, screen

NODOS = [
    {"id": "a", "kind": "rect", "x": 200, "y": 160, "w": 160, "h": 80, "text": "A"},
    {"id": "b", "kind": "rect", "x": 600, "y": 400, "w": 160, "h": 80, "text": "B"},
]
PUNTOS = "getComputedStyle(document.querySelector('.board-grid')).opacity"


def _mover(page, dx, dy):
    """Arrastra A lo que se pida desde donde esté y devuelve lo que se ha movido de verdad."""
    a = next(n for n in doc(page)["nodes"] if n["id"] == "a")
    x, y = a["x"] + 30, a["y"] + 20
    drag(page, screen(page, x, y), screen(page, x + dx, y + dy))
    d = next(n for n in doc(page)["nodes"] if n["id"] == "a")
    return round(d["x"] - a["x"], 1), round(d["y"] - a["y"], 1)


def test_la_cuadricula_se_apaga_y_se_enciende(page, server, api):
    _open(page, server, _board(api, {"nodes": NODOS}))
    boton = page.locator("#btnSnap")
    try:
        assert boton.get_attribute("aria-pressed") == "true"
        assert _mover(page, 47, 33) == (40, 40)  # encaja
        # Apagada: sin puntos, con aviso y sin imanes, ni el de las guías (B está a 400 en x: 360 + 37 lo rozaría)
        boton.click()
        page.locator(".toast", has_text="movimiento libre").wait_for()
        page.wait_for_function(f"{PUNTOS} === '0'")
        assert boton.get_attribute("aria-pressed") == "false"
        assert _mover(page, 13, 7) == (13, 7)
        assert _mover(page, 344, 3) == (344, 3)  # a 3 px del borde de B: tampoco lo atrae la guía
        # Se recuerda al volver, también al cambiar el zoom
        page.wait_for_load_state("networkidle")
        page.wait_for_timeout(800)
        page.reload()
        page.wait_for_function("window.__board && __board.state.boardId")
        page.wait_for_function("document.querySelector('#btnSnap').getAttribute('aria-pressed') === 'false'")
        page.click("#btnZoomIn")
        page.wait_for_timeout(400)
        assert page.evaluate(PUNTOS) == "0"
        # Con G vuelve
        page.keyboard.press("g")
        page.wait_for_function(f"{PUNTOS} === '1'")
        assert boton.get_attribute("aria-pressed") == "true"
    finally:
        page.evaluate("Prefs.set('tablero.cuadricula', true)")
        page.wait_for_timeout(800)
