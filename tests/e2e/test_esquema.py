"""Tanda 6 · Esquema de un proyecto: por versión como «Por versión», pegar un esquema entero y colocar cada tarea en su
sitio desde su menú (sección, versión, subtarea)."""

import uuid

import pytest


@pytest.fixture()
def proyecto(api):
    for key in ("proyecto.versiones-plegadas", "esquema.plegadas", "esquema.ocultar-hechas"):
        api.put(f"/api/prefs/{key}", json={"value": None})
    api.put("/api/prefs/proyecto.vista-tareas", json={"value": "esquema"})
    p = api.post("/api/proyectos", json={"nombre": f"Esquema E2E {uuid.uuid4().hex[:5]}"}).json()
    v1 = api.post(f"/api/proyectos/{p['id']}/versiones", json={"nombre": "v1", "titulo": "Lo primero"}).json()
    v2 = api.post(f"/api/proyectos/{p['id']}/versiones", json={"nombre": "v2"}).json()
    ids = [
        api.post("/api/items", json={"text": t, "type": "tarea", "proyecto_id": p["id"], "version_id": v}).json()["id"]
        for t, v in (("Montar la base", v1["id"]), ("Pulir detalles", v2["id"]), ("Suelta sin versión", None))
    ]
    yield {**p, "v1": v1, "v2": v2, "tareas": ids}
    for i in api.get("/api/items").json()["items"]:
        if i.get("proyecto_id") == p["id"]:
            api.delete(f"/api/items/{i['id']}")
    api.delete(f"/api/proyectos/{p['id']}")


def bloque(page, nombre):
    return page.locator(".esq-ver", has=page.locator(".esq-ver-name", has_text=nombre))


def test_esquema_por_version_pegar_y_colocar(page, server, api, proyecto):
    page.goto(f"{server}/proyectos/{proyecto['slug']}")
    page.locator(".esq-ver").first.wait_for()
    # Un bloque por versión, en el orden de «Por versión»: abiertas y luego «Sin versión»
    assert page.locator(".esq-ver-name").all_inner_texts() == ["v1", "v2", "Sin versión"]
    assert bloque(page, "v1").locator(".esq-text[data-line^='t:']").input_value() == "Montar la base"
    assert bloque(page, "Sin versión").locator(".esq-text[data-line^='t:']").input_value() == "Suelta sin versión"

    # Pegar varias líneas en «Añadir tarea» de v2 = el esquema entero: sección, tareas y una subtarea
    nueva = bloque(page, "v2").locator("[data-new]").first
    nueva.focus()
    texto = "# Diseño\\nPantalla de inicio\\n  - Elegir colores\\nPantalla de ajustes"
    with page.expect_response(lambda r: "/api/items" in r.url and r.request.method == "POST"):
        page.evaluate(
            """(t) => { const dt = new DataTransfer(); dt.setData('text/plain', t);
                 document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); }""",
            texto.replace("\\n", "\n"),
        )
    page.wait_for_function(
        "() => [...document.querySelectorAll('.esq-text')].some((n) => n.value === 'Pantalla de ajustes')"
    )
    items = [i for i in api.get("/api/items").json()["items"] if i.get("proyecto_id") == proyecto["id"]]
    por_texto = {i["text"]: i for i in items}
    assert por_texto["Pantalla de inicio"]["version_id"] == proyecto["v2"]["id"]
    assert por_texto["Elegir colores"]["parent_id"] == por_texto["Pantalla de inicio"]["id"]
    assert por_texto["Pantalla de inicio"]["seccion_id"] == por_texto["Pantalla de ajustes"]["seccion_id"] is not None
    diseno = bloque(page, "v2").locator(".esq-sec", has=page.locator(".esq-sec-name[value='Diseño']"))
    assert diseno.locator(".esq-sec-mark").count() == 1  # la sección se distingue de una tarea

    # Desde su menú, «Pulir detalles» pasa a v1 sin arrastrar
    fila = bloque(page, "v2").locator(".esq-task", has=page.locator(".esq-text[value='Pulir detalles']"))
    fila.hover()
    fila.locator(":scope > .esq-row [data-esq-menu]").click()
    page.get_by_role("menuitem", name="Llevar a la versión…").click()
    with page.expect_response(lambda r: "/api/items" in r.url and r.request.method == "PATCH"):
        page.get_by_role("menuitemradio", name="v1 · Lo primero").click()
    page.wait_for_function(
        "() => [...document.querySelectorAll('.esq-ver')][0].querySelectorAll('.esq-text[data-line^=\"t:\"]').length === 2"
    )
    assert (
        next(i for i in api.get("/api/items").json()["items"] if i["id"] == proyecto["tareas"][1])["version_id"]
        == (proyecto["v1"]["id"])
    )

    # Escribir en el bloque de una versión crea la tarea en esa versión
    nueva = bloque(page, "Sin versión").locator("[data-new]").first
    nueva.fill("Otra suelta")
    with page.expect_response(lambda r: "/api/items" in r.url and r.request.method == "POST"):
        nueva.press("Enter")
    nueva_item = next(i for i in api.get("/api/items").json()["items"] if i["text"] == "Otra suelta")
    assert not nueva_item.get("version_id")
