"""F-3: /buscar agrupa notas, tareas, Baúl y eventos; cada resultado lleva a su sitio; Ctrl+K enseña lo que sale
«Dentro del texto»; a 375 px no hay desborde."""

import re
import time


def _datos(api):
    r = api.post(
        "/api/notes/e2e-busqueda",
        json={"title": "Apuntes de óptica", "category": "E2E", "content": "La refracción del prisma separa colores."},
    )
    assert r.status_code == 200, r.text
    tarea = api.post("/api/items", json={"text": "Comprar un prisma de refracción", "contexto": "puntual"}).json()["id"]
    api.post("/api/calendar/events", json={"title": "Laboratorio", "start": "2026-12-04T10:00", "notes": "Refracción"})
    # Un recurso con una URL que no responde: se espera a que acabe su lectura de metadatos y se le pone título
    api.post("/api/resources", json={"url": "http://127.0.0.1:9/refraccion", "category": "Física"})
    rid = None
    for _ in range(50):
        rid = next(
            (x["id"] for x in api.get("/api/resources").json()["resources"] if x["url"].endswith("/refraccion")), None
        )
        if rid:
            break
        time.sleep(0.1)
    time.sleep(1.0)
    api.patch(f"/api/resources/{rid}", json={"title": "Vídeo de refracción", "description": "Experimento casero"})
    return tarea, rid


def test_buscar_agrupa_por_tipo_y_enlaza(page, api, server):
    tarea, rid = _datos(api)
    page.goto(f"{server}/buscar?q=refraccion")
    page.locator(".result-group").nth(3).wait_for()
    titulos = page.locator(".result-group-title").all_inner_texts()
    assert [re.sub(r"\s*\d+$", "", t.strip()) for t in titulos] == [
        "Notas",
        "Tareas, ideas y rutinas",
        "Baúl",
        "Eventos",
    ]
    assert page.locator(".result-group mark").count() >= 4  # la coincidencia, resaltada
    assert page.locator(f'a[href="/tareas?item={tarea}"]').count() == 1
    assert page.locator('a[href="/calendario?dia=2026-12-04"]').count() == 1

    # Solo el Baúl, y de ahí al recurso, resaltado
    page.locator('#kindChips [data-kind="recurso"]').click()
    page.wait_for_function("document.querySelectorAll('.result-group').length === 1")
    assert "tipo=recurso" in page.url
    page.locator(f'a[href="/vault?recurso={rid}"]').click()
    page.wait_for_url("**/vault*")
    page.locator(f'#vaultContent [data-id="{rid}"].is-flash').wait_for()

    # Ctrl+K: la nota sale «Dentro del texto» aunque su título no tenga la palabra
    page.goto(f"{server}/hoy")
    page.keyboard.press("Control+k")
    page.keyboard.type("prisma separa")
    fila = page.locator(".palette-row", has_text="Apuntes de óptica")
    fila.wait_for()
    assert fila.locator("mark").count() >= 1
    fila.click()
    page.wait_for_url("**/?note=e2e-busqueda")


def test_buscar_en_movil_sin_desborde(page, api, server):
    page.set_viewport_size({"width": 375, "height": 800})
    api.post("/api/items", json={"text": "Tarea de nefelometría con un texto bastante largo " * 4})
    page.goto(f"{server}/buscar?q=nefelometria")
    page.locator(".result-group").first.wait_for()
    assert page.evaluate("document.documentElement.scrollWidth") <= 375


def test_cuadernos_recupera_filtro_y_limpia_sin_perder_texto(page, server):
    page.goto(f"{server}/buscar?tipo=cuaderno&q=matrices")
    assert page.locator("#kindChips [data-kind=cuaderno]").get_attribute("aria-pressed") == "true"
    page.locator("#clearFilters").click(timeout=3000)
    assert page.locator("#q").input_value() == "matrices"
    assert "tipo=" not in page.url


def test_paleta_navegar_conserva_las_filas(page, server):
    page.goto(f"{server}/hoy")
    page.keyboard.press("Control+k")
    page.locator("#paletteInput").wait_for()
    page.wait_for_function("document.querySelectorAll('.palette-row').length > 2")
    page.evaluate("""() => {
        const input = document.querySelector('#paletteInput');
        window.filaInicial = document.querySelector('#pal-0');
        input.dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown', bubbles:true}));
    }""")
    assert page.evaluate("window.filaInicial.isConnected")
    assert page.locator("#paletteInput").get_attribute("aria-activedescendant") == "pal-1"
    assert page.locator(".palette-row[aria-selected=true]").count() == 1


def test_flechas_escape_y_filtros_sin_peticion_duplicada(page, server, api):
    api.post("/api/items", json={"text": "Probar galvanoplastia"})
    api.post("/api/items", json={"text": "Revisar galvanoplastia"})
    requests = []
    page.on("request", lambda r: requests.append(r.url.removeprefix(server)))
    page.goto(f"{server}/buscar")
    q = page.locator("#q")
    q.fill("galvanoplastia")
    q.press("Enter")
    page.locator("#results .result-list a").nth(1).wait_for()
    q.press("ArrowDown")
    assert page.locator("#results .result-list a").first.evaluate("el => el === document.activeElement")
    page.keyboard.press("ArrowDown")
    assert page.locator("#results .result-list a").nth(1).evaluate("el => el === document.activeElement")
    page.keyboard.press("Escape")
    assert q.evaluate("el => el === document.activeElement")
    assert q.input_value() == "galvanoplastia"
    page.wait_for_timeout(200)  # ya habría vencido el temporizador del input anterior a Intro
    assert len([r for r in requests if r.startswith("/api/search?")]) == 1


def test_filtros_en_movil_y_ahorro_de_carga(page, server, api):
    api.post("/api/notes/efecto-hall", json={"title": "Efecto Hall", "category": "Física", "content": "Hall"})
    page.set_viewport_size({"width": 375, "height": 812})
    page.emulate_media(reduced_motion="reduce")
    requests = []
    page.on("request", lambda r: requests.append(r.url.removeprefix(server)))
    page.goto(f"{server}/buscar?q=hall")
    page.locator("#results .result-list a").first.wait_for()
    assert "/api/notes" not in requests
    page.locator("#toggleFilters").click()
    assert page.locator("#noteTools").evaluate("el => !el.getAnimations().length")
    page.locator("#fCategory").fill("fisica")
    page.wait_for_url("**/buscar?q=hall&category=fisica")
    page.wait_for_function("!document.querySelector('#results').hasAttribute('aria-busy')")
    assert page.locator('#results a[href="/?note=efecto-hall"]').count() == 1
    assert page.evaluate("document.documentElement.scrollWidth") <= 375
    page.locator("#clearFilters").click()
    assert page.locator("#noteTools").is_hidden()
    assert page.locator("#q").input_value() == "hall"


def test_paleta_actualiza_privacidad_y_abre_busqueda_completa(page, api, server):
    nota = api.post(
        "/api/notes/citoplasma", json={"title": "Célula", "content": "- [ ] Revisar peroxisomas", "category": "E2E"}
    )
    assert nota.is_success, nota.text
    page.goto(f"{server}/hoy")
    page.keyboard.press("Control+k")
    page.locator("#paletteInput").fill("peroxisomas")
    page.locator(".palette-row", has_text="Revisar peroxisomas").first.wait_for(timeout=4000)
    page.keyboard.press("Escape")
    page.locator("dialog.palette").wait_for(state="detached", timeout=3000)
    page.evaluate("api('/api/notes/citoplasma/sensible', {method:'PUT',body:{sensible:true}})")
    with page.expect_response("**/api/palette/index") as response:
        page.keyboard.press("Control+k")
    assert "peroxisomas" not in response.value.text()
    page.locator("#paletteInput").fill("peroxisomas")
    page.locator("#paletteInput").press("Control+Enter")
    page.wait_for_url("**/buscar?q=peroxisomas")
    page.locator("#resultInfo", has_text="0 resultados").wait_for()


def test_guardar_area_sin_texto_y_recuperarla(page, server, api):
    api.post("/api/notes/osmosis", json={"title": "Ósmosis", "category": "Biología", "content": "Membrana"})
    page.goto(f"{server}/buscar?category=biologia")
    page.locator('#results a[href="/?note=osmosis"]').wait_for()
    page.locator("#btnSaveFilter").click()
    nombre = page.locator("dialog[open] input")
    nombre.fill("Mis apuntes de biología")
    nombre.press("Enter")
    guardada = page.locator("#savedFilters [data-apply]", has_text="Mis apuntes de biología")
    guardada.wait_for()
    page.locator("#clearFilters").click()
    assert page.locator("#fCategory").input_value() == ""
    guardada.click()
    assert page.locator("#fCategory").input_value() == "biologia"
    assert page.locator("#noteTools").is_visible()
    page.locator('#results a[href="/?note=osmosis"]').wait_for()
