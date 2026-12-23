"""«Dar formato»: se revisa antes de aplicar, se puede quitar un cambio o un tipo entero, se guarda y se deshace."""

import pytest
from playwright.sync_api import expect

CUERPO = "Ayuda a regular la temperatura y el apetito, y también el estado de ánimo."
TEXTO = f"Función cerebral:\n{CUERPO}\n\nLa masa es m = E/c ^2 , más o menos.\n\nMetal | Punto\nHierro | 1538\n\nSI sube  baja.\n"


@pytest.fixture()
def nota(api):
    api.post("/api/notes/df-nota", json={"title": "Formato E2E", "category": "E2E", "content": TEXTO})
    yield "df-nota"
    api.delete("/api/notes/df-nota")


def _texto(api):
    return api.get("/api/notes/df-nota").json()["content"]


def test_revisar_aplicar_y_deshacer(page, server, api, nota):
    page.goto(f"{server}/?note={nota}")
    page.locator("#modeBtnRead").click()
    page.locator("#formatBtn").click()
    dlg = page.locator(".df-modal")
    expect(dlg.locator(".df-row")).to_have_count(4)  # título, fórmula, tabla y la limpieza junta
    dlg.locator(".df-row", has_text="Fórmula").locator("input").uncheck()
    dlg.get_by_role("button", name="Resultado").click()
    expect(dlg.locator(".df-resultado h2")).to_have_text("Función cerebral")
    expect(dlg.locator(".df-resultado td").first).to_have_text("Hierro")
    with page.expect_response(lambda r: "/api/notes/df-nota" in r.url and r.request.method == "POST"):
        dlg.get_by_role("button", name="Aplicar 3").click()
    # .first: «Notas relacionadas» llega aparte y es otro h2 de la misma caja
    expect(page.locator("#readContent h2").first).to_have_text("Función cerebral")
    guardado = _texto(api)
    assert (
        guardado.startswith("## Función cerebral\n\nAyuda")
        and "m = E/c ^2 ," in guardado
        and "Si sube baja." in guardado
    )
    with page.expect_response(lambda r: "/api/notes/df-nota" in r.url and r.request.method == "POST"):
        page.get_by_role("button", name="Deshacer").click()
    assert _texto(api).strip() == TEXTO.strip()


def test_tipo_apagado_se_recuerda_y_en_el_movil(page, server, api, nota):
    page.set_viewport_size({"width": 390, "height": 844})
    page.goto(f"{server}/?note={nota}")
    page.locator("#noteMenuBtn").click()
    page.get_by_role("menuitem", name="Dar formato").click()
    chip = page.locator("[data-regla=titulos]")
    chip.click()
    expect(chip).to_have_attribute("aria-pressed", "false")
    expect(page.locator(".df-row", has_text="Título")).to_have_count(0)
    page.keyboard.press("Escape")
    page.locator("#modeBtnEdit").click()
    page.locator("#noteContent").press("Control+Shift+F")  # también con el teclado, y recuerda lo apagado
    expect(page.locator("[data-regla=titulos]")).to_have_attribute("aria-pressed", "false")
    assert page.evaluate("document.documentElement.scrollWidth") <= 390
    page.locator("[data-regla=titulos]").click()
    assert _texto(api).strip() == TEXTO.strip()  # sin «Aplicar» no se toca nada
