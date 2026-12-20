"""Categorías como títulos: en Tareas (sueltas, agrupar por categoría o por fecha, arrastrar dentro, llevar una
selección) y en Proyectos (categoría con versiones dentro y categoría dentro de una versión, en «Por versión» y en el
Mapa, que sustituyó al Esquema)."""

import uuid

import pytest


def _arrastrar(page, asa, destino):
    """Arrastre con pasos y pausas (sortable.js espera a que el puntero pare). La página se recoloca mientras se
    arrastra (la lista de origen se recoge), así que el destino se vuelve a medir hasta que se queda quieto."""
    a = page.locator(asa).bounding_box()
    page.mouse.move(a["x"] + a["width"] / 2, a["y"] + a["height"] / 2)
    page.mouse.down()
    page.mouse.move(a["x"] + 10, a["y"] + 14, steps=3)
    page.wait_for_timeout(400)
    page.locator(destino).scroll_into_view_if_needed()
    for pasos in (14, 3, 2):
        b = page.locator(destino).bounding_box()
        page.mouse.move(b["x"] + b["width"] / 2, b["y"] + b["height"] / 2, steps=pasos)
        page.wait_for_timeout(250)
    page.mouse.up()


def _borrar_sueltas(api, nombres):
    for c in api.get("/api/secciones").json()["secciones"]:
        if c["nombre"] in nombres:
            api.delete(f"/api/secciones/{c['id']}")


@pytest.fixture()
def sueltas(api):
    suf = uuid.uuid4().hex[:5]
    api.put("/api/prefs/tareas.contexto", json={"value": "puntual"})
    api.put("/api/prefs/tareas.agrupar", json={"value": None})
    api.put("/api/prefs/tareas-view", json={"value": "lista"})
    api.put("/api/prefs/tareas-filters", json={"value": None})
    nombre = f"Casa {suf}"
    cat = api.post("/api/secciones", json={"nombre": nombre}).json()
    ids = [
        api.post("/api/items", json={"text": f"{t} {suf}", "type": "tarea", "contexto": "puntual"}).json()["id"]
        for t in ("Barrer", "Fregar", "Paquete")
    ]
    yield {"cat": cat, "ids": ids, "suf": suf}
    for i in ids:
        api.delete(f"/api/items/{i}")
    _borrar_sueltas(api, {nombre, f"Recados {suf}"})


def test_tareas_por_categoria(page, server, api, sueltas):
    cat, ids, suf = sueltas["cat"], sueltas["ids"], sueltas["suf"]
    page.goto(f"{server}/tareas")
    bloque = page.locator(f".il-subgroup[data-sub='c{cat['id']}']")
    bloque.wait_for()
    assert bloque.locator("h3").inner_text() == cat["nombre"]
    sin = page.locator(".il-subgroup[data-sub='c0']")
    for i in ids:
        sin.locator(f".il-item[data-id='{i}']").wait_for()

    # Arrastrar una tarea a la categoría la mete dentro
    page.locator(f".il-item[data-id='{ids[0]}'] .il-row").drag_to(bloque.locator(".il-list"))
    bloque.locator(f".il-item[data-id='{ids[0]}']").wait_for()
    page.wait_for_function(f"Items.get({ids[0]})?.seccion_id === {cat['id']}")

    # Elegir varias y crear con ellas una categoría nueva
    page.wait_for_timeout(400)  # sortable.js se come el clic que llega justo después de soltar
    page.click("#btnSelect")
    for i in ids[1:]:
        page.click(f".il-item[data-id='{i}'] > .il-row [data-act=select]")
    assert "2 seleccionados" in page.locator(".il-bulkbar").inner_text()
    page.click("#tNuevaCat")
    page.locator("dialog[open] input").fill(f"Recados {suf}")
    page.locator("dialog[open] input").press("Enter")
    nueva = page.locator(".il-subgroup", has=page.locator("h3", has_text=f"Recados {suf}"))
    nueva.locator(".il-item").nth(1).wait_for()
    assert nueva.locator(".il-item").count() == 2

    # El menú ⋯ de la categoría la renombra
    bloque.locator("[data-act=sub-menu]").click()
    page.locator(".menu-item", has_text="Renombrar").click()
    page.locator("dialog[open] input").fill(f"Hogar {suf}")
    page.locator("dialog[open] input").press("Enter")
    page.locator(".il-subgroup h3", has_text=f"Hogar {suf}").wait_for()
    _borrar_sueltas(api, {f"Hogar {suf}"})


@pytest.fixture()
def proyecto(api):
    api.put("/api/prefs/proyecto.vista-tareas", json={"value": "versiones"})
    api.put("/api/prefs/proyecto.versiones-plegadas", json={"value": None})
    p = api.post("/api/proyectos", json={"nombre": f"Categorías E2E {uuid.uuid4().hex[:5]}"}).json()
    v1 = api.post(f"/api/proyectos/{p['id']}/versiones", json={"nombre": "v1"}).json()["id"]
    v2 = api.post(f"/api/proyectos/{p['id']}/versiones", json={"nombre": "v2"}).json()["id"]
    fase = api.post("/api/secciones", json={"nombre": "Fase 1", "proyecto_id": p["id"]}).json()["id"]
    api.patch(f"/api/proyectos/versiones/{v1}", json={"seccion_id": fase})
    login = api.post("/api/secciones", json={"nombre": "Login", "proyecto_id": p["id"], "version_id": v2}).json()["id"]
    t1 = api.post("/api/items", json={"text": "Base", "type": "tarea", "proyecto_id": p["id"], "version_id": v1}).json()
    t2 = api.post(
        "/api/items", json={"text": "Pantalla", "type": "tarea", "proyecto_id": p["id"], "seccion_id": login}
    ).json()
    t3 = api.post("/api/items", json={"text": "Suelta", "type": "tarea", "proyecto_id": p["id"]}).json()
    yield {**p, "v1": v1, "v2": v2, "fase": fase, "login": login, "t": [t1["id"], t2["id"], t3["id"]]}
    for i in api.get("/api/items").json()["items"]:
        if i.get("proyecto_id") == p["id"]:
            api.delete(f"/api/items/{i['id']}")
    api.delete(f"/api/proyectos/{p['id']}")


def test_proyecto_categorias_y_versiones(page, server, api, proyecto):
    t1, t2, t3 = proyecto["t"]
    page.goto(f"{server}/proyectos/{proyecto['slug']}")
    fase = page.locator(f".pj-vsec[data-vkey='c{proyecto['fase']}']")
    fase.wait_for()
    # Fase 1 → v1 → Base;  v2 → Login → Pantalla;  sin nada → Suelta
    fase.locator(f".pj-vsec[data-vkey='v{proyecto['v1']}'] .pj-vtask[data-id='{t1}']").wait_for()
    v2 = page.locator(f".pj-vsec[data-vkey='v{proyecto['v2']}']")
    v2.locator(f".pj-vsec[data-vkey='c{proyecto['login']}'] .pj-vtask[data-id='{t2}']").wait_for()
    page.locator(f".pj-vsec[data-vkey='none'] .pj-vtask[data-id='{t3}']").wait_for()
    orden = page.locator(".pj-vlist > .pj-vsec").evaluate_all("els => els.map(e => e.dataset.vkey)")
    assert orden[0] == f"c{proyecto['fase']}"  # las categorías arriba

    # Arrastrar la suelta a la categoría de dentro de la v2 le pone también la versión
    _arrastrar(
        page,
        f".pj-vtask[data-id='{t3}'] [data-drag-handle]",
        f".pj-vtasks-list[data-nodo='c{proyecto['login']}']",
    )
    page.wait_for_function(
        f"Items.get({t3})?.seccion_id === {proyecto['login']} && Items.get({t3})?.version_id === {proyecto['v2']}"
    )

    # El menú de una versión la saca de su categoría
    page.wait_for_timeout(400)  # el clic justo después de soltar se lo come sortable.js
    fase.locator(f".pj-vsec[data-vkey='v{proyecto['v1']}'] [data-nodo-menu]").first.click()
    page.locator(".menu-item", has_text="Sacar de").click()
    page.locator(f".pj-vlist > .pj-vsec[data-vkey='v{proyecto['v1']}']").wait_for()

    # El Mapa (antes Esquema) es el último botón y pinta categorías y versiones como ramas
    botones = page.locator("[data-mode]").evaluate_all("els => els.map(e => e.dataset.mode)")
    assert botones[-1] == "mapa" and "esquema" not in botones
    page.click("[data-mode=mapa]")
    page.locator(f".tm-grupo[data-grupo='c{proyecto['login']}'] .tm-tarea[data-id='{t2}']").wait_for()
    page.locator(f".tm-grupo[data-grupo='c{proyecto['fase']}']").wait_for()
    # completar desde el mapa
    page.locator(f".tm-tarea[data-id='{t2}'] > .tm-nodo [data-marcar]").click()
    page.wait_for_function(f"Items.get({t2})?.done === true")
