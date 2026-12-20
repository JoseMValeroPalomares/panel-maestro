"""Hojas de ruta de los canales: botón del Baúl, importación, revisión y nodos del tablero. YouTube no se toca: la hoja se
siembra en la BD del servidor de pruebas y la importación se simula en el navegador (leerlo se prueba en tests/test_rutas.py)."""

import json
import re
import sqlite3
import uuid

import pytest

from tests.e2e.helpers import mouse_drag, wait_still
from tests.e2e.test_board import doc, drag, saved, screen


def _sembrar(server_dir, con_hoja=True):
    """Un canal del Baúl con dos ramas (A: a1→a2→a3, B: b1→b2) y b1 que necesita a2."""
    sufijo = uuid.uuid4().hex[:8]
    vid = {n: f"{n}_{sufijo}" for n in ("a1", "a2", "a3", "b1", "b2")}  # 11 caracteres, como los de YouTube
    conn = sqlite3.connect(server_dir / "data" / "brain.db", timeout=10)
    try:
        rid = conn.execute(
            "INSERT INTO resources (url, title, resource_type, category) VALUES (?, ?, 'youtube', 'E2E canales')",
            (f"https://www.youtube.com/@canal{sufijo}", f"Canal {sufijo}"),
        ).lastrowid
        ruta = None
        if con_hoja:
            ruta = conn.execute(
                "INSERT INTO rutas (clave, titulo, completa, synced_at) VALUES (?, ?, 1, unixepoch())",
                (f"@canal{sufijo}", f"Canal {sufijo}"),
            ).lastrowid
            ramas = [
                conn.execute(
                    "INSERT INTO ruta_ramas (ruta_id, nombre, posicion, color) VALUES (?, ?, ?, ?)", (ruta, n, p, c)
                ).lastrowid
                for n, p, c in (("Rama A", 1, "#89b4fa"), ("Rama B", 2, "#a6e3a1"))
            ]
            for i, n in enumerate(vid):
                conn.execute(
                    "INSERT INTO ruta_videos (ruta_id, video_id, titulo, duracion_s, rama_id, posicion) VALUES (?,?,?,?,?,?)",
                    (ruta, vid[n], f"Vídeo {n}", 60 + i, ramas[n[0] == "b"], i),
                )
            conn.execute(
                "INSERT INTO ruta_deps (ruta_id, video_id, necesita, motivo) VALUES (?, ?, ?, 'Se apoya en a2')",
                (ruta, vid["b1"], vid["a2"]),
            )
        conn.commit()
    finally:
        conn.close()
    return {"recurso": rid, "ruta": ruta, "vid": vid, "titulo": f"Canal {sufijo}"}


@pytest.fixture()
def canal(server, server_dir, api):
    c = _sembrar(server_dir)
    yield c
    api.delete(f"/api/rutas/{c['ruta']}")
    api.delete(f"/api/resources/{c['recurso']}")


def _abrir_tablero(page, server, api, c):
    c["board"] = api.post(f"/api/rutas/{c['ruta']}/tablero", json={}).json()["board_id"]
    page.add_init_script(
        f"localStorage.setItem('board-view:{c['board']}', JSON.stringify({{x: 10, y: 10, zoom: 0.6}}));"
        "localStorage.setItem('board-elementos', '0');"  # sin la banda de «Elementos»: todo el alto para el lienzo
    )
    page.goto(f"{server}/inbox?esquema={c['board']}")
    page.wait_for_function("window.__board && __board.state.boardId === %d" % c["board"])
    page.wait_for_selector(".rl-video .rl-b")


def _nodo(page, vid):
    return page.locator(f".node[data-id='ruta_v:{vid}']")


def test_revisar_desde_el_baul_y_dibujar(page, server, api, canal):
    page.goto(server + "/vault")
    boton = page.locator(f"[data-ruta-canal='{canal['recurso']}'] .ruta-btn")
    page.wait_for_function(
        "(id) => document.querySelector(`[data-ruta-canal='${id}']`)?.textContent.includes('0 de 5')",
        arg=canal["recurso"],
    )
    boton.click()
    dlg = page.locator("dialog.ruta-modal")
    page.wait_for_selector(".ruta-fila")
    assert dlg.locator(".ruta-rama").count() == 2
    wait_still(page, "dialog.ruta-modal")
    # Arrastrar a1 detrás de a2
    fila = ".ruta-fila[data-video='{}']".format
    mouse_drag(page, fila(canal["vid"]["a1"]), fila(canal["vid"]["a2"]), where="bottom")
    page.wait_for_function(
        "(v) => document.querySelectorAll('.ruta-fila')[0]?.dataset.video === v", arg=canal["vid"]["a2"]
    )
    page.wait_for_load_state("networkidle")
    hoja = api.get(f"/api/rutas/{canal['ruta']}").json()
    assert [v["id"] for v in hoja["videos"] if v["num"]][:3] == [canal["vid"][n] for n in ("a2", "a1", "a3")]
    # Mover a otra rama desde el menú, con teclado en el selector
    dlg.locator(f"[data-video='{canal['vid']['a3']}'] [data-r='menu-video']").click()
    page.get_by_role("menuitem", name="Mover a otra rama…").click()
    page.get_by_placeholder("Buscar una rama").fill("Rama B")
    page.keyboard.press("Enter")
    page.wait_for_function(
        "() => document.querySelectorAll('.ruta-lista')[1]?.querySelectorAll('.ruta-fila').length === 3"
    )
    # La dependencia se ve con su vídeo y se quita
    dep = dlg.locator(f"[data-video='{canal['vid']['b1']}'] .ruta-dep")
    assert "Vídeo a2" in dep.inner_text()
    dep.locator("button").click()
    page.wait_for_function("() => !document.querySelector('.ruta-dep')")
    # Visto desde la ventana: cuenta en la rama, en el canal y en el botón del Baúl
    dlg.locator(f"[data-video='{canal['vid']['a2']}'] [data-r='visto']").click()
    page.wait_for_function("() => document.querySelector('#rutaSub').textContent === '1 de 5 vistos'")
    dlg.locator("[data-r='dibujar']").click()
    page.wait_for_url(re.compile(r"/ruta/\d+$"))  # su vista propia, a pantalla completa (tanda 6)
    page.wait_for_selector(".rl-video .rl-b")
    assert page.locator(".rl-video").count() == 5
    assert page.locator(".rl-rama").count() == 2
    assert page.locator("[data-ruta-n]").text_content() == "1/5"
    assert page.locator("#boardArea.fullscreen").count() == 1 and not page.locator("#boardSelect").is_visible()
    # Salir de la pantalla completa deja el lienzo solo (sin la lista del Inbox) y «Baúl» vuelve
    page.keyboard.press("f")
    page.wait_for_selector("#boardArea:not(.fullscreen)")
    assert page.locator("#boardDock").count() == 0
    page.locator(".board-volver").click()
    page.wait_for_url(re.compile(r"/vault"))
    lienzo = page.locator(f"[data-ruta-canal='{canal['recurso']}'] .ruta-lienzo")
    lienzo.wait_for()
    assert lienzo.get_attribute("href") == f"/ruta/{canal['ruta']}"


def test_estado_en_vivo_en_el_tablero(page, server, api, canal):
    _abrir_tablero(page, server, api, canal)
    a1, a2 = canal["vid"]["a1"], canal["vid"]["a2"]
    assert "Siguiente" in _nodo(page, a1).text_content()
    _nodo(page, a1).locator("[data-ruta-act='visto']").click()
    page.wait_for_function("(v) => document.querySelector(`.node[data-id='ruta_v:${v}'] .is-visto`)", arg=a1)
    page.wait_for_function("(v) => document.querySelector(`.node[data-id='ruta_v:${v}'] .is-siguiente`)", arg=a2)
    assert page.evaluate("__board.state.sel.size") == 0  # el botón no selecciona ni arrastra la tarjeta
    page.wait_for_function("() => document.querySelector('[data-ruta-n]').textContent === '1/5'")
    page.wait_for_load_state("networkidle")
    assert api.get(f"/api/rutas/{canal['ruta']}").json()["vistos"] == 1
    # Lo que cambie fuera (la extensión) entra al refrescar la hoja, sin tocar el tablero
    api.put(f"/api/resources/youtube/{a2}/estado", json={"estado": "quiero", "ruta_id": canal["ruta"]})
    page.evaluate("(id) => Rutas.cargar(id)", canal["ruta"])
    page.wait_for_function("(v) => document.querySelector(`.node[data-id='ruta_v:${v}'] .is-quiero`)", arg=a2)
    assert page.evaluate("__board.state.past.length") == 0


def test_mover_rama_flechas_y_revisar_sin_perder_lo_manual(page, server, api, canal):
    _abrir_tablero(page, server, api, canal)
    nodos = {n["id"]: n for n in doc(page)["nodes"]}
    rama = next(n for n in nodos.values() if n["kind"] == "rama" and n["text"] == "Rama B")
    b1 = nodos[f"ruta_v:{canal['vid']['b1']}"]
    # Arrastrar el bloque por su cabecera lleva dentro los vídeos
    drag(page, screen(page, rama["x"] + 150, rama["y"] + 30), screen(page, rama["x"] + 150, rama["y"] + 230))
    d = {n["id"]: n for n in doc(page)["nodes"]}
    assert d[rama["id"]]["y"] == rama["y"] + 200
    assert d[b1["id"]]["y"] == b1["y"] + 200
    # Abrir la revisión guarda antes; renombrar y cerrar con «Listo» redibuja sin recolocar lo movido
    page.locator("#btnRuta").click()
    page.wait_for_selector(".ruta-fila")
    page.locator(".ruta-rama").nth(0).locator("[data-r='menu-rama']").click()
    page.get_by_role("menuitem", name="Cambiar el nombre").click()
    page.locator("dialog[open] input[type=text], dialog[open] input:not([type])").last.fill("Fundamentos")
    page.keyboard.press("Enter")
    page.wait_for_function("() => document.querySelector('.ruta-rama-n').textContent === 'Fundamentos'")
    page.locator(f"[data-video='{canal['vid']['a3']}'] [data-r='menu-video']").click()
    page.get_by_role("menuitem", name="Quitar de la hoja").click()
    page.wait_for_function(
        "() => document.querySelectorAll('.ruta-lista')[0].querySelectorAll('.ruta-fila').length === 2"
    )
    page.locator("[data-r='dibujar']").click()
    page.wait_for_function(
        "(v) => !__board.state.doc.nodes.some((n) => n.id === `ruta_v:${v}`)", arg=canal["vid"]["a3"]
    )
    s = {n["id"]: n for n in saved(api, canal["board"])["nodes"]}
    assert s[rama["id"]]["y"] == rama["y"] + 200
    assert "Fundamentos" in page.locator(".rl-rama").nth(0).inner_text() + page.locator(".rl-rama").nth(1).inner_text()


def test_lo_dibujado_a_mano_y_exportar(page, server, api, canal):
    _abrir_tablero(page, server, api, canal)
    page.evaluate("__board.insertShape('rect', { x: 100, y: -300 })")
    page.evaluate("__board.save()")
    page.wait_for_function("() => !__board.state.dirty")
    assert api.post(f"/api/rutas/{canal['ruta']}/tablero", json={"recolocar": True}).status_code == 200
    assert any(n["kind"] == "rect" for n in saved(api, canal["board"])["nodes"])
    svg = page.evaluate("__board.exportSvg()")
    assert "foreignObject" not in svg and "Vídeo a1" in svg and "Rama A" in svg


def test_importar_con_progreso_sin_bloquear(page, server, server_dir, api):
    c = _sembrar(server_dir, con_hoja=False)
    paso = {"n": 0}
    trabajo = {
        "id": "t1", "estado": "leyendo", "texto": "Lista «Uno»", "hecho": 1, "total": 4, "ruta_id": None, "nuevos": 0,
        "primera": True, "error": None, "avisos": [], "titulo": c["titulo"], "resource_id": c["recurso"],
        "clave": "@x",
    }  # fmt: skip

    def responder(route):
        paso["n"] += 1
        fin = paso["n"] > 3 and {"estado": "error", "error": "YouTube no responde."} or {}
        route.fulfill(content_type="application/json", body=json.dumps({**trabajo, **fin}))

    page.route(f"**/api/resources/{c['recurso']}/ruta", responder)
    page.route("**/api/rutas/trabajos/t1", responder)
    page.goto(server + "/vault")
    boton = page.locator(f"[data-ruta-canal='{c['recurso']}'] .ruta-btn")
    boton.click()
    page.wait_for_selector(".ruta-pasos .is-now")
    assert "Lista «Uno» · 1 de 4" in page.locator(".ruta-espera").inner_text()
    page.locator("[data-r='fondo']").click()  # se puede seguir usando el Baúl
    page.wait_for_function("() => !document.querySelector('dialog.ruta-modal').open")
    page.locator(".toast", has_text="YouTube no responde").wait_for()
    page.wait_for_function(
        "(id) => document.querySelector(`[data-ruta-canal='${id}']`).textContent === 'Hoja de ruta'", arg=c["recurso"]
    )
    api.delete(f"/api/resources/{c['recurso']}")


def test_lista_propia_en_hoja_de_ruta(page, server, api, canal):
    bid = api.post(f"/api/rutas/{canal['ruta']}/tablero", json={}).json()["board_id"]
    page.goto(f"{server}/ruta/{canal['ruta']}")
    page.wait_for_selector(".rl-video .rl-b")
    page.locator(".board-svg").focus()
    page.keyboard.press("/")
    page.locator("#baInput").fill("Lista con casillas")
    page.locator("#baInput").press("Enter")
    page.locator('.ficha-editor[aria-label="Título"]').fill("Viernes")
    page.keyboard.press("Enter")
    page.locator('.ficha-editor[aria-label="Texto de la fila"]').fill("Anotar las dudas")
    page.keyboard.press("Enter")
    page.keyboard.press("Escape")
    page.locator(".node-lista").wait_for()
    page.evaluate("__board.save()")
    assert any(n["kind"] == "lista" for n in saved(api, bid)["nodes"])
    page.reload()
    page.locator(".node-lista").wait_for()
    assert page.locator(".rl-video").count() == 5
    assert "Anotar las dudas" in page.evaluate("__board.exportSvg()")


def test_hoja_a_mano_desde_el_inbox(page, server, api):
    """«Nuevo» → «Hoja de ruta…»: título y ramas, pasos escritos rama a rama, marcar uno y verlo en el lienzo."""
    titulo = f"Hoja a mano {uuid.uuid4().hex[:6]}"
    page.add_init_script("localStorage.setItem('board-elementos', '0')")
    page.goto(f"{server}/inbox")
    page.wait_for_function("window.__board && window.Rutas")
    page.locator("#btnNewBoard").click()
    page.get_by_role("menuitem", name="Hoja de ruta…").click()
    page.locator("dialog[open] [name=titulo]").fill(titulo)
    page.locator("dialog[open] [name=ramas]").fill("Primero\nDespués")
    page.locator("dialog[open] [type=submit]").click()
    campo = page.locator(".ruta-modal[open] .ruta-anadir-t").first
    campo.fill("Instalar las herramientas\nLeer la guía https://example.com/guia")
    campo.press("Enter")
    page.locator(".ruta-fila").nth(1).wait_for()
    assert campo.input_value() == ""
    assert page.locator(".ruta-fila .ruta-t").all_inner_texts() == ["Instalar las herramientas", "Leer la guía"]
    page.locator(".ruta-fila").first.locator('[data-r="visto"]').click()
    page.locator("#rutaSub", has_text="1 de 2 hechos").wait_for()
    page.locator('.ruta-modal [data-r="dibujar"]').click()  # «Listo»: vuelve al lienzo, puesto al día
    page.locator(".rl-video.is-paso").nth(1).wait_for()
    assert page.locator(".rl-video.is-paso.is-visto").count() == 1
    assert page.locator(".rl-rama").count() == 2
    rid = next(r["id"] for r in api.get("/api/rutas").json()["rutas"] if r["titulo"] == titulo)
    api.delete(f"/api/rutas/{rid}")
