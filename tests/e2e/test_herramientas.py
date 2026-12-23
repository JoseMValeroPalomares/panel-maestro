"""Herramientas (docs/herramientas.md) en el navegador: la portada, una fórmula en una hoja, una gráfica que se guarda,
el convertidor (CSV → Excel en el navegador, PNG → JPG en el servidor) y SinRastro (quita el GPS de una foto)."""

import io
import time
import zipfile
from pathlib import Path

from PIL import Image

FIX = Path(__file__).resolve().parents[1] / "fixtures" / "sinrastro"


def test_portada_con_las_cuatro(page, server):
    page.goto(f"{server}/herramientas")
    tarjetas = page.locator(".hr-card-title")
    tarjetas.first.wait_for()
    assert tarjetas.all_inner_texts() == ["Hojas de cálculo", "Gráficas", "Convertidor", "SinRastro"]
    page.locator(".hr-card-link", has_text="Convertidor").click()
    page.wait_for_url("**/herramientas/convertir")
    page.locator("#cvElegir").wait_for()


def test_formula_en_una_hoja(page, api, server):
    hid = api.post("/api/hojas", json={"nombre": "E2E hoja", "datos": {"celdas": {"A1": 2, "A2": 3}}}).json()["id"]
    page.goto(f"{server}/herramientas/hojas/{hid}")
    page.locator(".hj-fx-input").wait_for()
    # «Hojas» va en la cabecera, junto al título, y la hoja empieza justo debajo
    volver, titulo = page.locator("#hrToolbar [data-volver]"), page.locator("#hrHeading")
    a, b = volver.bounding_box(), titulo.bounding_box()
    assert abs((a["y"] + a["height"] / 2) - (b["y"] + b["height"] / 2)) < 6 and a["x"] >= b["x"] + b["width"]
    cab = page.locator(".page-header").bounding_box()
    assert page.locator(".hj").bounding_box()["y"] - (cab["y"] + cab["height"]) <= 16
    page.keyboard.press("ArrowDown")
    page.keyboard.press("ArrowDown")
    page.wait_for_function("document.querySelector('.hj-ref')?.textContent.trim() === 'A3'")
    page.locator(".hj-fx-input").click()  # como una persona: pulsar la barra, escribir, Intro
    page.wait_for_timeout(150)  # pasado el clic, el foco sigue en la barra (se iba a la rejilla y se perdía texto)
    assert page.evaluate("document.activeElement.className") == "hj-fx-input"
    page.keyboard.type("=SUMA(A1:A2)*2")
    page.keyboard.press("Enter")
    page.wait_for_function("document.querySelector('.hj-ref')?.textContent.trim() === 'A4'")
    page.wait_for_function(
        f"fetch('/api/hojas/{hid}').then(r => r.json()).then(h => JSON.stringify(h).includes('=SUMA(A1:A2)*2'))"
    )
    page.wait_for_function("document.querySelector('td[data-c=\"1\"][data-r=\"3\"]')?.textContent.trim() === '10'")
    # y sin esperar nada entre el clic y la primera tecla
    page.locator(".hj-fx-input").click()
    page.keyboard.type("=A1+40")
    page.keyboard.press("Enter")
    page.wait_for_function("document.querySelector('td[data-c=\"1\"][data-r=\"4\"]')?.textContent.trim() === '42'")


def test_grafica_se_dibuja_y_se_guarda(page, api, server):
    datos = {"expr": [{"id": "a", "texto": "", "color": "azul"}]}
    gid = api.post("/api/graficas", json={"nombre": "E2E gráfica", "datos": datos}).json()["id"]
    page.goto(f"{server}/herramientas/graficas/{gid}")
    entrada = page.locator(".gr-input").first
    entrada.wait_for()
    entrada.fill("y = x^2 - 1")
    page.wait_for_function(
        f"fetch('/api/graficas/{gid}').then(r => r.json()).then(g => JSON.stringify(g).includes('y = x^2 - 1'))"
    )
    assert page.locator(".gr-fila .gr-error, .gr-fila [role=alert]:not(:empty)").count() == 0


def _descargar(page, boton):
    with page.expect_download() as d:
        boton.click()
    return Path(d.value.path()).read_bytes()


def test_convertidor_tabla_e_imagen(page, server, tmp_path):
    csv = tmp_path / "piezas.csv"
    csv.write_text("Componente;Cantidad\nLED;8\n=1+1;2\n", encoding="utf-8")
    png = tmp_path / "logo.png"
    Image.new("RGBA", (30, 20), (200, 0, 0, 120)).save(png)
    # Los formatos tardan (la primera vez se pregunta a ImageMagick): lo elegido mientras tanto no se pierde
    page.route("**/api/convertir/formatos", lambda r: (time.sleep(0.8), r.continue_()))
    page.goto(f"{server}/herramientas/convertir")
    page.locator("#cvInput").set_input_files([str(csv), str(png)])
    filas = page.locator(".cv-fila")
    filas.nth(1).wait_for()
    assert filas.nth(0).locator("[data-a]").input_value() == "xlsx"
    filas.nth(1).locator("[data-a]").select_option("jpg")
    page.locator("#cvTodo").click()
    page.locator(".cv-fila.is-hecho").nth(1).wait_for()
    xlsx = _descargar(page, filas.nth(0).locator("[data-accion=bajar]"))
    hoja = zipfile.ZipFile(io.BytesIO(xlsx)).read("xl/worksheets/sheet1.xml").decode()
    assert "<v>8</v>" in hoja and "<f>" not in hoja  # «=1+1» llega como texto, no como fórmula
    jpg = Image.open(io.BytesIO(_descargar(page, filas.nth(1).locator("[data-accion=bajar]"))))
    assert jpg.format == "JPEG" and jpg.size == (30, 20)


def test_sinrastro_quita_el_gps(page, server):
    page.goto(f"{server}/herramientas/sinrastro")
    page.locator("#sr-panel-general [data-pick]").wait_for()
    page.locator(".sr input[type=file]").set_input_files(str(FIX / "foto_gps.jpg"))
    tarjeta = page.locator("#sr-panel-general .sr-card").first
    tarjeta.locator(".sr-badge", has_text="GPS").wait_for()
    tarjeta.locator("[data-action=clean]").click()
    page.locator("#sr-panel-general .sr-card.is-clean").wait_for()
    datos = _descargar(page, page.locator("#sr-panel-general [data-action=download]"))
    img = Image.open(io.BytesIO(datos))
    assert not img.getexif().get_ifd(0x8825)  # sin bloque GPS


def test_volver_a_las_hojas_vacia_la_cabecera(page, api, server):
    hid = api.post("/api/hojas", json={"nombre": "Presupuesto de los componentes del reloj " * 2}).json()["id"]
    page.goto(f"{server}/herramientas/hojas/{hid}")
    page.locator(".hj-fx-input").wait_for()
    for ancho in (1440, 800, 390):  # con un nombre largo se recorta el título; la cabecera sigue en una fila
        page.set_viewport_size({"width": ancho, "height": 844})
        assert page.locator(".page-header").bounding_box()["height"] < 75
        assert page.locator("#hrBack").bounding_box()["x"] < ancho - 40
    page.locator("#hrToolbar [data-volver]").click()
    page.wait_for_url("**/herramientas/hojas")
    page.locator("[data-nueva-hoja]").wait_for()
    assert page.locator("#hrToolbar > *").count() == 0
