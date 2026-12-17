"""Lápiz perfecto del tablero: modos, figuras, conectores, escritura, deshacer en un paso y preguntar antes."""

import json
import math
from pathlib import Path

import pytest

from tests.e2e.helpers import wait_js
from tests.e2e.test_board import _board, _open, doc, saved

TINTA = json.loads((Path(__file__).parents[1] / "fixtures" / "tinta.json").read_text())
SEPARADAS = TINTA["separadas"]  # tilde alta y palabras muy separadas: no deben partirse en dos
TINTA = TINTA["frases"]


def abrir(page, server, api, modo="perfecto", aplicar="instante", zoom=1, **contenido):
    api.put("/api/prefs/tablero.lapiz", json={"value": modo})
    api.put("/api/prefs/tablero.lapiz-aplicar", json={"value": aplicar})
    bid = _board(api, {"nodes": [], **contenido})
    _open(page, server, bid, zoom=zoom)
    page.evaluate("Prefs.ready")
    page.click(".tool-btn[data-tool=pen]")
    return bid


@pytest.fixture(autouse=True)
def _lapiz_libre_al_acabar(api):
    yield
    api.put("/api/prefs/tablero.lapiz", json={"value": "libre"})
    api.put("/api/prefs/tablero.lapiz-aplicar", json={"value": "instante"})


def trazar(page, *trazos, pausa=0):
    """Dibuja con el ratón en píxeles del lienzo."""
    x0, y0 = page.evaluate(
        "(() => { const r = document.querySelector('.board-svg').getBoundingClientRect(); return [r.left, r.top]; })()"
    )
    for t in trazos:
        page.mouse.move(x0 + t[0][0], y0 + t[0][1])
        page.mouse.down()
        for x, y in t[1:]:
            page.mouse.move(x0 + x, y0 + y)
        page.mouse.up()
        if pausa:
            page.wait_for_timeout(pausa)


def linea(*v, paso=8):
    out = [v[0]]
    for a, b in zip(v, v[1:], strict=False):
        k = max(1, int(math.dist(a, b) / paso))
        out += [(a[0] + (b[0] - a[0]) * i / k, a[1] + (b[1] - a[1]) * i / k) for i in range(1, k + 1)]
    # Pulso: una onda suave, para que no sea una recta perfecta
    return [(x + 1.6 * math.sin(i / 4), y + 1.6 * math.cos(i / 5)) for i, (x, y) in enumerate(out)]


def ovalo(cx, cy, rx, ry):
    return [
        (cx + (rx + 2 * math.sin(i / 5)) * math.cos(i / 10), cy + (ry + 2 * math.cos(i / 4)) * math.sin(i / 10))
        for i in range(65)
    ]


def escrito(frase, x, y):
    return [[(a + x, b + y) for a, b in t] for t in TINTA[frase]]


CAJAS = [
    {"id": "a", "kind": "rect", "x": 100, "y": 100, "w": 160, "h": 80, "text": "A"},
    {"id": "b", "kind": "rect", "x": 500, "y": 100, "w": 160, "h": 80, "text": "B"},
]


def test_libre_no_cambia_nada(page, server, api):
    abrir(page, server, api, modo="libre")
    trazar(page, ovalo(300, 250, 80, 78), linea((500, 200), (700, 204)))
    page.wait_for_timeout(1500)
    d = doc(page)
    assert (len(d["strokes"]), d["nodes"], d["edges"]) == (2, [], [])
    # El «quieto al acabar» de siempre sigue en el modo libre
    x0, y0 = page.evaluate(
        "(() => { const r = document.querySelector('.board-svg').getBoundingClientRect(); return [r.left, r.top]; })()"
    )
    for i, (x, y) in enumerate(ovalo(300, 520, 80, 78)):
        page.mouse.move(x0 + x, y0 + y)
        if i == 0:
            page.mouse.down()
    page.wait_for_timeout(800)
    page.mouse.up()
    assert [n["kind"] for n in doc(page)["nodes"]] == ["ellipse"]


def test_figuras_se_corrigen_y_se_guardan(page, server, api):
    bid = abrir(page, server, api)
    figuras = {
        "ellipse": ovalo(160, 160, 70, 69),
        "rect": linea((320, 90), (520, 94), (516, 220), (322, 216), (321, 92)),
        "diamond": linea((680, 80), (770, 160), (682, 240), (590, 161), (679, 81)),
        "triangle": linea((880, 330), (960, 470), (800, 468), (879, 331)),
    }
    for t in figuras.values():
        trazar(page, t)
    wait_js(page, "__board.state.doc.nodes.length === 4")
    d = doc(page)
    assert [n["kind"] for n in d["nodes"]] == list(figuras)
    assert d["strokes"] == []
    assert d["nodes"][0]["w"] == d["nodes"][0]["h"], "el círculo queda redondo"
    # Son formas como las demás: se seleccionan, se mueven y se conectan
    page.keyboard.press("v")
    x0, y0 = page.evaluate(
        "(() => { const r = document.querySelector('.board-svg').getBoundingClientRect(); return [r.left, r.top]; })()"
    )
    t = d["nodes"][3]
    page.mouse.move(x0 + t["x"] + t["w"] / 2, y0 + t["y"] + t["h"] * 0.7)
    page.mouse.down()
    page.mouse.move(x0 + t["x"] + t["w"] / 2 - 200, y0 + t["y"] + t["h"] * 0.7, steps=8)
    page.mouse.up()
    assert doc(page)["nodes"][3]["x"] < t["x"] - 150
    wait_js(page, "!__board.state.dirty")
    page.wait_for_timeout(1500)
    assert [n["kind"] for n in saved(api, bid)["nodes"]] == list(figuras)


def test_deshacer_devuelve_el_trazo_y_no_insiste(page, server, api):
    abrir(page, server, api)
    trazar(page, ovalo(300, 250, 90, 88))
    wait_js(page, "__board.state.doc.nodes.length === 1")
    page.keyboard.press("Control+z")
    d = doc(page)
    assert (len(d["nodes"]), len(d["strokes"])) == (0, 1)
    page.wait_for_timeout(1400)
    assert len(doc(page)["strokes"]) == 1, "no se vuelve a convertir solo"
    page.keyboard.press("Control+Shift+z")
    assert (len(doc(page)["nodes"]), len(doc(page)["strokes"])) == (1, 0)


def test_flecha_entre_formas_queda_anclada(page, server, api):
    abrir(page, server, api, nodes=CAJAS)
    trazar(page, linea((264, 140), (380, 142), (495, 139)), linea((478, 126), (496, 139), (480, 154)))
    wait_js(page, "__board.state.doc.edges.length === 1 && __board.state.doc.edges[0].endHead !== 'none'")
    d = doc(page)
    e = d["edges"][0]
    assert (e["from"], e["to"], e["startHead"], d["strokes"]) == ("a", "b", "none", [])
    # Y sigue a la forma, como cualquier conector
    antes = page.evaluate("document.querySelector('.edge-line').getAttribute('d')")
    page.keyboard.press("v")
    x0, y0 = page.evaluate(
        "(() => { const r = document.querySelector('.board-svg').getBoundingClientRect(); return [r.left, r.top]; })()"
    )
    page.mouse.move(x0 + 580, y0 + 165)
    page.mouse.down()
    page.mouse.move(x0 + 580, y0 + 365, steps=8)
    page.mouse.up()
    assert page.evaluate("document.querySelector('.edge-line').getAttribute('d')") != antes


@pytest.mark.parametrize("frase", list(TINTA))
def test_escritura_se_vuelve_texto(page, server, api, frase):
    abrir(page, server, api)
    trazar(page, *escrito(frase, 150, 200))
    wait_js(page, "__board.state.doc.nodes.length === 1")
    d = doc(page)
    assert (d["nodes"][0]["kind"], d["nodes"][0]["text"], d["strokes"]) == ("text", frase, [])
    page.keyboard.press("Control+z")
    assert len(doc(page)["strokes"]) == len(TINTA[frase]), "un paso devuelve todos los trazos"


@pytest.mark.parametrize("frase", list(SEPARADAS))
def test_una_palabra_no_se_parte(page, server, api, frase):
    abrir(page, server, api)
    trazar(page, *[[(a + 200, b + 250) for a, b in t] for t in SEPARADAS[frase]])
    page.wait_for_timeout(2500)
    d = doc(page)
    assert ([n["text"] for n in d["nodes"]], d["strokes"]) == ([frase], [])


def test_escribir_dentro_de_una_forma(page, server, api):
    frase = next(iter(TINTA))
    abrir(page, server, api, nodes=[{"id": "c", "kind": "rect", "x": 120, "y": 120, "w": 420, "h": 200, "text": ""}])
    trazar(page, *escrito(frase, 180, 220))
    wait_js(page, "__board.state.doc.nodes[0].text !== ''")
    d = doc(page)
    assert (len(d["nodes"]), d["nodes"][0]["text"], d["strokes"]) == (1, frase, [])


def test_lo_dudoso_se_queda_como_se_dibujo(page, server, api):
    abrir(page, server, api)
    garabato = [(300 + 70 * math.cos(i * 0.9) + i * 2, 250 + 45 * math.sin(i * 1.7)) for i in range(45)]
    trazar(page, linea(*garabato))
    page.wait_for_timeout(1800)
    d = doc(page)
    assert (len(d["strokes"]), d["nodes"], d["edges"]) == (1, [], [])


def test_preguntar_antes(page, server, api):
    abrir(page, server, api, aplicar="preguntar")
    trazar(page, ovalo(300, 250, 90, 88))
    page.wait_for_selector(".lapiz-pregunta")
    assert "Círculo" in page.inner_text(".lapiz-pregunta")
    assert len(doc(page)["strokes"]) == 1, "nada cambia hasta decir que sí"
    page.keyboard.press("Escape")
    assert page.locator(".lapiz-pregunta").count() == 0
    trazar(page, ovalo(700, 250, 90, 88))
    page.wait_for_selector(".lapiz-pregunta")
    page.click(".lapiz-pregunta [data-si]")
    d = doc(page)
    assert (len(d["nodes"]), len(d["strokes"])) == (1, 1)


def test_cambiar_de_modo_no_pierde_lo_dibujado(page, server, api):
    abrir(page, server, api)
    boton = page.locator(".tool-btn[data-tool=pen]")
    assert "perfecto" in (boton.get_attribute("aria-label") or "")
    trazar(page, ovalo(200, 250, 30, 29))  # pequeño: espera antes de convertirse
    page.click("[data-modo=libre]")
    page.wait_for_timeout(1200)
    d = doc(page)
    assert (len(d["strokes"]), d["nodes"]) == (1, [])
    assert page.get_attribute("[data-modo=libre]", "aria-pressed") == "true"
    assert page.locator("[data-aplicar]").is_hidden()
    page.locator(".board-svg").focus()
    page.keyboard.press("p")
    assert page.get_attribute("[data-modo=perfecto]", "aria-pressed") == "true"


def test_el_zoom_no_importa(page, server, api):
    abrir(page, server, api, zoom=0.5)
    trazar(page, ovalo(300, 250, 80, 79))
    wait_js(page, "__board.state.doc.nodes.length === 1")
    n = doc(page)["nodes"][0]
    assert n["kind"] == "ellipse" and 280 < n["w"] < 360


def test_tactil_el_lienzo_no_se_mueve_al_dibujar(browser, server, api):
    """Ni «tirar para recargar» ni «Guardando…» desplazan el lienzo a mitad de un trazo."""
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    api.put("/api/prefs/tablero.lapiz", json={"value": "libre"})
    bid = _board(api, {"nodes": []})
    page.add_init_script(
        f"localStorage.setItem('board-current', '{bid}');"
        f"localStorage.setItem('board-view:{bid}', JSON.stringify({{x: 0, y: 0, zoom: 1}}));"
    )
    page.goto(server + "/inbox")
    wait_js(page, "window.__board && __board.state.boardId === %d" % bid)
    page.evaluate("""() => { const l = document.querySelector('#inboxSidebar');
        if (l.getBoundingClientRect().width) document.querySelector('[aria-controls=inboxSidebar]').click(); }""")
    page.wait_for_timeout(400)
    page.click(".tool-btn[data-tool=pen]")
    wait_js(page, "__board.state.tool === 'pen'")
    cdp = ctx.new_cdp_session(page)
    for _ in range(2):  # el segundo coincide con el guardado del primero
        x0, y0 = page.evaluate(
            "(() => { const r = document.querySelector('.board-svg').getBoundingClientRect(); return [r.left, r.top]; })()"
        )
        trazo = ovalo(150, 150, 70, 70)
        for i, (x, y) in enumerate(trazo):
            cdp.send(
                "Input.dispatchTouchEvent",
                {"type": "touchMove" if i else "touchStart", "touchPoints": [{"x": x0 + x, "y": y0 + y}]},
            )
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        ys = [q[1] for q in doc(page)["strokes"][-1]["points"]]
        assert abs(min(ys) - min(y for _, y in trazo)) < 4 and abs(max(ys) - max(y for _, y in trazo)) < 4
    ctx.close()


def test_tablero_grande_sigue_fluido(page, server, api):
    nodos = [
        {
            "id": f"n{i}",
            "kind": "rect",
            "x": 900 + (i % 25) * 200,
            "y": (i // 25) * 120,
            "w": 160,
            "h": 80,
            "text": str(i),
        }
        for i in range(400)
    ]
    abrir(page, server, api, nodes=nodos)
    trazar(page, ovalo(300, 250, 90, 88))
    wait_js(page, "__board.state.doc.nodes.some((n) => n.kind === 'ellipse')", timeout=2000)
    assert doc(page)["strokes"] == []


def test_la_letra_sale_del_tamano_de_lo_escrito(page, server, api):
    """Tanda 6: escrito el doble de grande, la letra del texto sale (casi) el doble de grande."""
    frase = next(iter(TINTA))
    tam = []
    for k in (1, 2):
        abrir(page, server, api)
        trazar(page, *[[(a * k + 120, b * k + 160) for a, b in t] for t in TINTA[frase]])
        wait_js(page, "__board.state.doc.nodes.length === 1")
        tam.append(doc(page)["nodes"][0].get("fontSize") or 20)
    assert 1.6 < tam[1] / tam[0] < 2.4


def test_bajar_el_lapiz_mientras_lee_no_parte_la_palabra(page, server, api):
    """Tanda 6: si se sigue escribiendo justo cuando empieza la lectura, se lee todo junto."""
    frase = next(iter(SEPARADAS))
    trazos = [[(a + 200, b + 250) for a, b in t] for t in SEPARADAS[frase]]
    abrir(page, server, api)
    trazar(page, *trazos[:-1])
    page.wait_for_timeout(1480)  # justo cuando va a leer lo de antes
    trazar(page, trazos[-1])
    page.wait_for_timeout(2500)
    d = doc(page)
    assert ([n["text"] for n in d["nodes"]], d["strokes"]) == ([frase], [])
