"""Tanda 6 · Inbox más rápido: Tab / Intro hacen formas conectadas, barra corta junto a la selección, pincel para
copiar estilo y la plantilla «Mi día» con lo de hoy."""

from tests.e2e.test_board import _board, _open, doc, screen


def test_tab_e_intro_hacen_un_mapa(page, server, api):
    bid = _board(
        api, {"nodes": [{"id": "a", "kind": "rect", "x": 100, "y": 100, "w": 160, "h": 70, "text": "Proyecto"}]}
    )
    _open(page, server, bid)
    page.evaluate(
        "__board.state.sel = new Set(['a']); __board.renderAll(); document.querySelector('.board-svg').focus()"
    )
    page.keyboard.press("Tab")  # hija, ya escribiendo
    page.keyboard.type("Diseño")
    page.keyboard.press("Enter")  # hermana (del mismo padre)
    page.keyboard.type("Código")
    page.keyboard.press("Enter")
    page.keyboard.press("Escape")  # vacía: no se queda
    d = doc(page)
    textos = {n["text"]: n for n in d["nodes"]}
    assert set(textos) == {"Proyecto", "Diseño", "Código"}
    assert textos["Diseño"]["x"] > 260 and textos["Código"]["y"] > textos["Diseño"]["y"]
    pares = {(e["from"], e["to"]) for e in d["edges"]}
    assert pares == {("a", textos["Diseño"]["id"]), ("a", textos["Código"]["id"])}


def test_barra_corta_y_pincel(page, server, api):
    nodes = [
        {"id": "a", "kind": "rect", "x": 100, "y": 200, "w": 160, "h": 70, "text": "A"},
        {"id": "b", "kind": "rect", "x": 400, "y": 200, "w": 160, "h": 70, "text": "B"},
    ]
    bid = _board(api, {"nodes": nodes})
    _open(page, server, bid)
    a = screen(page, 180, 235)
    page.mouse.click(a["x"], a["y"])
    bar = page.locator(".board-quick")
    bar.wait_for()
    assert page.locator(".board-props").is_hidden()  # el panel completo, solo con «Todas las propiedades»
    bar.locator("[data-quick-color='#a6e3a1']").click()
    bar.locator("[data-quick-size='24']").click()
    na = next(n for n in doc(page)["nodes"] if n["id"] == "a")
    assert na["stroke"] == "#a6e3a1" and na["fontSize"] == 24
    # Pincel: copia el estilo de A y lo pone en B con un clic; Esc lo deja
    bar.locator("[data-quick=pincel]").click()
    b = screen(page, 480, 235)
    page.mouse.click(b["x"], b["y"])
    nb = next(n for n in doc(page)["nodes"] if n["id"] == "b")
    assert nb["stroke"] == "#a6e3a1" and nb["fontSize"] == 24
    page.keyboard.press("Escape")
    assert not page.evaluate("__board.state.pincel")
    # «Todas las propiedades» abre el panel completo (y entonces la barra corta se aparta)
    bar.locator("[data-quick=mas]").click()
    page.locator(".board-props").wait_for()
    assert bar.is_hidden()


def test_plantilla_mi_dia_trae_lo_de_hoy(page, server, api):
    import datetime as dt

    hoy = dt.date.today().isoformat()
    tid = api.post("/api/items", json={"text": "Tarea de Mi día", "type": "tarea", "due_date": hoy}).json()["id"]
    try:
        bid = _board(api, {"nodes": []})
        _open(page, server, bid)
        page.evaluate("__board.insertTemplate('midia')")
        page.wait_for_function("__board.state.doc.nodes.length > 3")
        d = doc(page)
        assert any(n["text"].startswith("Mi día") for n in d["nodes"])
        assert any(n.get("inboxId") == tid for n in d["nodes"])  # tarjeta viva de la tarea de hoy
    finally:
        api.delete(f"/api/items/{tid}")
