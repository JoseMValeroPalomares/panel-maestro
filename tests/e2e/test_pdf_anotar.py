"""Lector de PDF · tanda 5: resaltar, dibujar y escribir sobre un PDF de Universidad; se guarda aparte y vuelve al
abrirlo otra vez. Con `url` (facturas) no hay herramientas."""

import tempfile
from pathlib import Path

from tests.e2e.test_universidad import _pdf


def test_anotar_guarda_y_vuelve(page, server, api):
    raiz = Path(tempfile.mkdtemp(prefix="uni-anot-"))
    _pdf(raiz / "Anot" / "tema1.pdf", "Intro", 3)
    pdf_antes = (raiz / "Anot" / "tema1.pdf").read_bytes()
    assert api.put("/api/contextos/ajustes", json={"uni_raiz": str(raiz)}).status_code == 200
    try:
        aid = api.post("/api/uni/asignaturas", json={"nombre": "Anotar", "codigo": "ANOE2E", "carpeta": "Anot"}).json()[
            "id"
        ]
        p = api.get(f"/api/uni/asignaturas/{aid}/escaneo").json()
        api.post(f"/api/uni/asignaturas/{aid}/escaneo", json={"temas": [{"ruta": t["ruta"]} for t in p["nuevos"]]})
        f = api.get(f"/api/uni/asignaturas/{aid}/archivos").json()["archivos"][0]

        page.goto(f"{server}/universidad?asignatura={aid}")
        page.locator(f"button[data-ver='{f['id']}']").click()
        page.wait_for_selector(".pdf-page-box[data-n='1'].is-painted .pdf-ink")
        box = page.locator(".pdf-page-box[data-n='1']").bounding_box()
        x0, y0 = box["x"], box["y"]

        # Lápiz
        page.keyboard.press("l")
        assert page.get_attribute(".pdf-tools [data-tool=lapiz]", "aria-pressed") == "true"
        page.mouse.move(x0 + 60, y0 + 200)
        page.mouse.down()
        for i in range(12):
            page.mouse.move(x0 + 60 + i * 12, y0 + 200 + (i % 4) * 6)
        page.mouse.up()
        # Resaltar casi horizontal: queda como un subrayado recto (dos puntos)
        page.keyboard.press("h")
        page.mouse.move(x0 + 60, y0 + 120)
        page.mouse.down()
        for i in range(10):
            page.mouse.move(x0 + 60 + i * 20, y0 + 120 + (i % 2) * 2)
        page.mouse.up()
        # Texto
        page.keyboard.press("t")
        page.mouse.click(x0 + 80, y0 + 300)
        page.wait_for_function("document.activeElement?.classList.contains('pdf-text-edit')")
        page.keyboard.type("Repasar esto")
        page.keyboard.press("Control+Enter")
        assert page.locator(".pdf-page-box[data-n='1'] .pdf-ink > *").count() == 3

        # Deshacer y rehacer
        page.keyboard.press("Control+z")
        assert page.locator(".pdf-page-box[data-n='1'] .pdf-ink > *").count() == 2
        page.keyboard.press("Control+Shift+z")
        assert page.locator(".pdf-page-box[data-n='1'] .pdf-ink text").text_content() == "Repasar esto"

        # Esc: primero vuelve a Leer; luego cierra (y guarda lo pendiente)
        page.keyboard.press("Escape")
        assert page.get_attribute(".pdf-tools [data-tool=leer]", "aria-pressed") == "true"
        page.keyboard.press("Escape")
        page.wait_for_selector(".pdf-visor", state="detached")
        page.wait_for_function(
            f"fetch('/api/uni/archivos/{f['id']}/anotaciones').then((r) => r.json()).then((d) => d.total === 3)"
        )
        tipos = [a["t"] for a in api.get(f"/api/uni/archivos/{f['id']}/anotaciones").json()["paginas"]["1"]]
        assert tipos == ["trazo", "resalte", "texto"]
        rs = api.get(f"/api/uni/archivos/{f['id']}/anotaciones").json()["paginas"]["1"][1]
        assert len(rs["p"]) == 2 and rs["p"][0][1] == rs["p"][1][1]
        assert (raiz / "Anot" / "tema1.pdf").read_bytes() == pdf_antes  # el PDF no se toca

        # El documento se marca y, al volver a abrirlo, lo anotado está
        page.locator(f".uni-tile[data-id='{f['id']}'] .uni-tile-anot").wait_for()
        page.locator(f"button[data-ver='{f['id']}']").click()
        page.wait_for_selector(".pdf-page-box[data-n='1'] .pdf-ink text")
        assert page.locator(".pdf-page-box[data-n='1'] .pdf-ink path").count() == 2
        page.keyboard.press("Escape")

        # Un PDF que no es de Universidad (facturas: con url) no se anota
        page.evaluate(
            f"PdfVisor.open({{ id: 0, nombre: 'x.pdf' }}, {{ url: '/api/uni/archivos/{f['id']}/contenido' }})"
        )
        page.wait_for_selector(".pdf-visor")
        assert page.locator(".pdf-visor .pdf-tools").count() == 0
    finally:
        api.put("/api/contextos/ajustes", json={"uni_raiz": ""})
