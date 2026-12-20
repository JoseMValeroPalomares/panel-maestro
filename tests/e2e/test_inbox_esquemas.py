"""Inbox y esquemas rellenados (2026-12-20): la cuadrícula no parpadea al cambiar un tamaño, el lienzo con «Nuevo» en
«Elementos» y el botón del esquema escrito, «Formas» sin barra de lado a lado y el esquema de un proyecto ya rellenado."""

import uuid

from playwright.sync_api import expect

from tests.e2e.test_board import _board, _open
from tests.e2e.test_correcciones_compactas import celdas  # noqa: F401  (fixture)


def test_cambiar_el_tamano_no_hace_saltar_a_las_vecinas(page, server, api, celdas):  # noqa: F811
    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(f"{server}/tareas")
    page.fill("#taskSearch", "Hueco")
    page.wait_for_function("document.querySelectorAll('#itemList .il-item').length === 3")
    page.click("[data-view=matriz]")
    asa = page.locator('.il-list > .il-item [data-resize="se"]').first
    asa.wait_for()
    b = asa.bounding_box()
    # Se anota el sitio de cada tarjeta en cada fotograma mientras se agranda la primera
    page.evaluate("""() => { window.__f = []; const l = document.querySelector('.il-list');
        const tick = () => { window.__f.push([...l.children].map(c => c.style.getPropertyValue('--card-y')).join(','));
          if (window.__f.length < 240) requestAnimationFrame(tick); }; requestAnimationFrame(tick); }""")
    page.mouse.move(b["x"] + 8, b["y"] + 8)
    page.mouse.down()
    for i in range(1, 13):
        page.mouse.move(b["x"] + 8 + i * 20, b["y"] + 8 + i * 12)
        page.wait_for_timeout(50)
    page.mouse.up()
    fotos = page.evaluate("window.__f")
    cambios = [f for i, f in enumerate(fotos) if i and f != fotos[i - 1]]
    # Una tarjeta no vuelve a un sitio que ya dejó (antes iba y venía en fotogramas seguidos)
    assert len(cambios) == len(set(cambios)), cambios


def test_lienzo_nuevo_en_elementos_y_boton_del_esquema(page, server, api):
    page.set_viewport_size({"width": 1440, "height": 900})
    _open(page, server, _board(api, {"nodes": []}), elementos=True)
    page.set_viewport_size({"width": 1440, "height": 900})
    page.wait_for_selector(".il .il-group")
    assert page.locator(".page-header #btnSidebar").count() == 0  # «Elementos» solo en la barra del lienzo
    assert page.locator("#boardDock .capture-form").count() == 0  # sin la captura de la izquierda
    page.click("#dockNuevo")
    expect(page.locator("#captureModal")).to_be_visible()
    page.keyboard.press("Escape")
    page.click("#btnEsquema")
    expect(page.locator(".esquema-pop textarea")).to_be_focused()
    page.keyboard.press("Escape")
    # Herramientas y opciones en una sola fila, y «Formas» sin barra de lado a lado
    tops = page.evaluate(
        "[...document.querySelectorAll('.board-tools, .board-bar-tools')].map(e => Math.round(e.getBoundingClientRect().top))"
    )
    assert abs(tops[0] - tops[1]) < 6
    page.click("#btnFormas")
    cuerpo = page.locator("#boardFormas .board-panel-body")
    assert cuerpo.evaluate("e => e.scrollWidth <= e.clientWidth")


def test_esquema_de_proyecto_desde_nuevo(page, server, api):
    nombre = f"Esquema {uuid.uuid4().hex[:5]}"
    pid = api.post("/api/proyectos", json={"nombre": nombre}).json()["id"]
    vid = api.post(f"/api/proyectos/{pid}/versiones", json={"nombre": "1.0"}).json()["id"]
    tid = api.post("/api/items", json={"text": "Tarea del esquema", "type": "tarea", "proyecto_id": pid}).json()["id"]
    api.patch(f"/api/items/{tid}", json={"version_id": vid})
    page.goto(f"{server}/inbox")
    page.wait_for_selector(".il .il-group")
    page.click("#btnNewBoard")
    page.get_by_role("menuitem", name="Esquema de un proyecto…").click()
    page.fill(".pick-search input", nombre)
    page.keyboard.press("Enter")
    page.wait_for_function(f"__board.state.doc.nodes.some(n => n.inboxId === {tid})")
    nodos = page.evaluate("__board.state.doc.nodes.map(n => n.id)")
    assert f"auto_v:{vid}" in nodos and any(n.startswith("auto_proyecto:") for n in nodos)
    expect(page.locator("#boardSelect option:checked")).to_have_text(f"{nombre} · esquema")
