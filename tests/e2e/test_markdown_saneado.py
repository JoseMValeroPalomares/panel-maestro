"""S-2: el Markdown de Proyectos (registro de cambios y bitácora) pasa por renderMarkdown() de ui.js.

Un <a data-call="closeModal" style="x"> pegado desde fuera no puede llegar al DOM: el despachador data-call de
ui.js ejecuta funciones desde atributos, así que el contenido del usuario nunca lleva data-* ni style.
"""

import re

from playwright.sync_api import expect

MALO = 'Antes <a href="#" data-call="closeModal" style="x" id="malo">pulsa</a> después'


def test_bitacora_y_changelog_sin_data_call_ni_style(page, server):
    r = page.request.post(f"{server}/api/proyectos", data={"nombre": "Saneado E2E"})
    assert r.ok, r.text()
    p = r.json()
    pid, slug = p["id"], p["slug"]

    vid = page.request.post(f"{server}/api/proyectos/{pid}/versiones", data={"nombre": "v0.1"}).json()["id"]
    assert page.request.patch(f"{server}/api/proyectos/versiones/{vid}", data={"changelog": MALO}).ok

    note_id = page.request.post(f"{server}/api/proyectos/{pid}/bitacora").json()["note_id"]
    nota = page.request.get(f"{server}/api/notes/{note_id}").json()
    r = page.request.post(
        f"{server}/api/notes/{note_id}",
        data={
            "title": nota["title"],
            "category": nota["category"],
            "status": "en-desarrollo",
            "content": f"# Bitácora\n\n{MALO}\n\n| a | b |\n|---|---|\n| 1 | 2 |\n",
        },
    )
    assert r.ok, r.text()

    for pestana, caja in (("versiones", ".pj-log"), ("bitacora", ".cuad-lectura")):
        page.goto(f"{server}/proyectos/{slug}?pestana={pestana}")
        if pestana == "bitacora":
            # El enlace antiguo lleva al cuaderno. La importación se hace a petición.
            page.locator(".cuad-texto").fill("Apuntes nuevos")
            page.locator(".cuad [data-traer]").click()
            page.locator(".cuad [data-traer]").wait_for(state="hidden", timeout=5000)
            page.locator(".cuad [data-modo=leer]").click()
            assert "Apuntes nuevos" in page.locator(caja).inner_text()
        enlace = page.locator(f"{caja} a#malo")
        enlace.wait_for()
        html = enlace.evaluate("a => a.outerHTML")
        assert "data-call" not in html and "style" not in html, html
        assert re.search(r'href="#"', html)
    # la tabla de la bitácora sigue pintándose (el saneado no se come el Markdown)
    assert page.locator(".cuad-lectura table td", has_text="2").count() == 1
    original = page.request.get(f"{server}/api/notes/{note_id}").json()["content"]
    assert MALO in original and "Apuntes nuevos" not in original


def test_importar_bitacora_respeta_un_conflicto_aplazado(page, server, api):
    p = api.post("/api/proyectos", json={"nombre": "Bitácora compartida E2E"}).json()
    pid = p["id"]
    api.post(f"/api/proyectos/{pid}/bitacora").raise_for_status()
    page.goto(f"{server}/proyectos/{p['slug']}?pestana=cuaderno")
    traer = page.locator(".cuad [data-traer]")
    expect(traer).to_be_visible()
    url = f"/api/cuadernos/proyecto/{pid}"
    api.put(url, json={"contenido": "Otro dispositivo"}).raise_for_status()
    editor = page.locator(".cuad-texto")
    editor.fill("Mi borrador")
    traer.click()
    page.get_by_role("button", name="Decidir más tarde").click()
    expect(traer).to_be_enabled()
    expect(traer).to_be_visible()
    expect(editor).to_have_value("Mi borrador")
    assert api.get(url).json()["contenido"] == "Otro dispositivo"
