"""La «vista de la R» como módulo común (rejilla.js): Proyectos y Universidad con las tarjetas de Tareas y Economía con
sus paneles, cada uno del tamaño y en el sitio que se quiera."""

import uuid

import pytest


@pytest.fixture()
def proyecto(api):
    api.put("/api/prefs/proyecto.vista-tareas", json={"value": "versiones"})
    p = api.post("/api/proyectos", json={"nombre": f"Rejilla E2E {uuid.uuid4().hex[:5]}"}).json()
    ids = [
        api.post("/api/items", json={"text": f"Pieza {n}", "type": "tarea", "proyecto_id": p["id"]}).json()["id"]
        for n in "ABC"
    ]
    yield {**p, "tareas": ids}
    for i in ids:
        api.delete(f"/api/items/{i}")
    api.delete(f"/api/proyectos/{p['id']}")


def test_proyecto_r_recorre_los_modos(page, server, api, proyecto):
    page.goto(f"{server}/proyectos/{proyecto['slug']}")
    page.locator("[data-mode=versiones][aria-pressed=true]").wait_for()
    page.evaluate("document.activeElement.blur()")
    page.keyboard.press("r")
    cards = page.locator("#pjTasks .il-list > .il-item")
    cards.first.wait_for()
    assert cards.count() == 3
    # solo el grupo de tareas (sin notas, rutinas ni eventos) y sin cabecera: el bloque de debajo ya dice «Tareas»
    assert page.locator("#pjTasks .il-group").count() == 1
    assert page.locator("#pjTasks .il-group.is-sin-cabecera h2").count() == 0
    # «Recolocar» solo con la cuadrícula
    assert page.locator("[data-recolocar]").is_visible()
    # Mide las dos tarjetas en el mismo fotograma durante la transición de vista.
    a, b = cards.evaluate_all("els => els.slice(0, 2).map(el => el.getBoundingClientRect().toJSON())")
    assert a["y"] == b["y"] and b["x"] > a["x"]  # una al lado de la otra

    # La búsqueda del proyecto también filtra la cuadrícula
    page.fill("#pjTq", "Pieza B")
    page.wait_for_function("document.querySelectorAll('#pjTasks .il-list > .il-item').length === 1")
    page.fill("#pjTq", "")
    page.wait_for_function("document.querySelectorAll('#pjTasks .il-list > .il-item').length === 3")

    # Mayús + flecha ensancha la tarjeta con el foco y se guarda en el tamaño común de las tarjetas
    first = cards.nth(0)
    first.focus()
    page.keyboard.press("Shift+ArrowRight")
    tid = first.get_attribute("data-id")
    assert page.evaluate(f"Prefs.get('tareas-sizes')['{tid}'].w") == 15  # de media en media columna

    # R sigue la rueda (Por versión → Cuadrícula → Tablero → Tabla → Cronología → Mapa) y Mayús + R vuelve
    page.evaluate("document.activeElement.blur()")
    for modo in ("columnas", "lista", "cronologia", "mapa", "versiones"):
        page.keyboard.press("r")
        page.locator(f"[data-mode={modo}][aria-pressed=true]").wait_for()
    page.keyboard.press("Shift+R")
    page.locator("[data-mode=mapa][aria-pressed=true]").wait_for()
    page.keyboard.press("Shift+R")
    page.locator("[data-mode=cronologia][aria-pressed=true]").wait_for()


def test_economia_colocar_paneles(page, server, api):
    api.put("/api/prefs/economia.vista", json={"value": None})
    api.put("/api/prefs/economia.orden", json={"value": None})
    api.put("/api/prefs/economia.tamanos", json={"value": None})
    api.put("/api/prefs/economia.tamanos-sitios", json={"value": None})
    page.goto(f"{server}/economia")
    page.wait_for_function("!document.querySelector('#ecMoney .skeleton')")
    assert page.locator("#ecRejilla > section").count() == 0
    page.evaluate("document.activeElement.blur()")
    page.keyboard.press("r")
    page.wait_for_function("document.querySelectorAll('#ecRejilla > section').length === 7")
    assert page.get_attribute("#ecColocar", "aria-pressed") == "true"
    # Movimientos a todo el ancho por defecto
    rejilla = page.locator("#ecRejilla").bounding_box()
    movs = page.locator("#ecRejilla > [data-panel=movimientos]").bounding_box()
    assert abs(movs["width"] - rejilla["width"]) < 2

    # Alt + flecha desde su asa la cambia de sitio: media columna a la derecha, y se guarda
    sitio = lambda p: page.evaluate(  # noqa: E731
        f"(() => {{ const el = document.querySelector('[data-panel={p}]'); return [Number(el.style.getPropertyValue('--card-x')), Number(el.style.getPropertyValue('--card-y'))]; }})()"
    )
    x0, _ = sitio("deudas")
    page.locator("[data-panel=deudas] [data-rj-mover]").focus()
    paso = -5 if x0 >= 5 else 5
    page.keyboard.press("Alt+ArrowLeft" if paso < 0 else "Alt+ArrowRight")
    assert sitio("deudas")[0] == x0 + paso
    assert page.evaluate("Prefs.get('economia.tamanos-sitios')")["economia|ecRejilla|||"]["deudas"]["x"] == x0 + paso

    page.reload()
    page.wait_for_function("document.querySelectorAll('#ecRejilla > section').length === 7")  # se recuerda
    page.click("#ecColocar")
    page.wait_for_function("document.querySelectorAll('#ecRejilla > section').length === 0")
    assert page.locator(".ec-grid [data-rj-mover], .ec-grid .rj-asa").count() == 0  # vuelve limpio a sus columnas
    assert page.locator(".ec-col > [data-panel=dinero]").count() == 1
    assert page.locator(".ec-col > [data-panel=mes] + [data-panel=deseos]").count() == 1
    assert page.locator(".ec-grid > [data-panel=facturas] + [data-panel=movimientos]").count() == 1
