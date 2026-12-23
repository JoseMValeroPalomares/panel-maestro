"""Comidas al día con el resto del panel: mover platos (arrastrando, con Alt+flechas y con el diálogo) y deshacerlo,
vistas con R y en la dirección, y la compra escrita en una línea."""

import re
from datetime import date, timedelta

import pytest
from playwright.sync_api import expect

BASE = "/comidas/api"


@pytest.fixture
def semana(api):
    """Una semana lejana solo de este test (nadie más escribe en ella), con un plato el lunes para comer."""
    lunes = date.today() - timedelta(days=date.today().weekday()) + timedelta(weeks=20)
    sem = lunes.isoformat()
    for m in api.get(f"{BASE}/meals").json()["meals"]:
        if m["nombre"].endswith("ALD"):
            api.delete(f"{BASE}/meals/{m['id']}")
    ids = [
        api.post(
            f"{BASE}/meals", json={"nombre": n, "franja": "comida", "ingredientes": [], "gramos_recomendados": 300}
        ).json()["id"]
        for n in ("Lentejas ALD", "Tortilla ALD")
    ]
    api.delete(f"{BASE}/weekly-plan", params={"semana": sem})
    for mid, dia in zip(ids, ("lunes", "miercoles"), strict=True):
        r = api.post(f"{BASE}/weekly-plan/slots", json={"semana": sem, "dia": dia, "franja": "comida", "meal_id": mid})
        assert r.status_code == 200, r.text
    return sem


def abrir(page, server, ruta, ancho=1280):
    page.set_viewport_size({"width": ancho, "height": 900})
    page.goto(f"{server}/comidas/?{ruta}")
    page.wait_for_function("() => typeof planState !== 'undefined' && !!planState")
    page.wait_for_load_state("networkidle")


def hueco(page, dia, franja="comida"):
    return page.locator(f'.meal-cell[data-hueco="{dia}|{franja}"]')


def test_arrastrar_intercambia_y_se_deshace(page, server, semana):
    abrir(page, server, f"semana={semana}")
    expect(hueco(page, "lunes")).to_contain_text("Lentejas ALD")
    a, b = hueco(page, "lunes").locator("li").bounding_box(), hueco(page, "miercoles").bounding_box()
    page.mouse.move(a["x"] + 30, a["y"] + 12)
    page.mouse.down()
    page.mouse.move(a["x"] + 50, a["y"] + 30, steps=4)
    page.mouse.move(b["x"] + b["width"] / 2, b["y"] + b["height"] / 2, steps=10)
    page.mouse.up()
    expect(hueco(page, "miercoles")).to_contain_text("Lentejas ALD")
    expect(hueco(page, "lunes")).to_contain_text("Tortilla ALD")
    expect(page.locator("#recipeModal")).to_be_hidden()  # soltar no abre la receta
    page.locator(".toast button", has_text="Deshacer").click()
    expect(hueco(page, "lunes")).to_contain_text("Lentejas ALD")


def test_mover_con_alt_y_flechas_deja_un_solo_deshacer(page, server, semana):
    abrir(page, server, f"semana={semana}")
    hueco(page, "lunes").locator("a").focus()
    page.keyboard.press("Alt+ArrowRight")
    expect(hueco(page, "martes")).to_contain_text("Lentejas ALD")
    expect(hueco(page, "martes").locator("a")).to_be_focused()  # se puede seguir pulsando
    page.keyboard.press("Alt+ArrowUp")
    expect(hueco(page, "martes", "desayuno")).to_contain_text("Lentejas ALD")
    # Solo se deshace lo último: deshacer lo de antes pisaría lo que se movió después
    expect(page.locator(".toast button", has_text="Deshacer")).to_have_count(1)


@pytest.mark.parametrize("ancho", [375, 1280])
def test_copiar_con_el_dialogo(page, server, semana, ancho):
    abrir(page, server, f"semana={semana}", ancho)
    celda = hueco(page, "lunes")
    celda.scroll_into_view_if_needed()
    if ancho > 767:
        celda.hover()
    celda.locator('[data-act="cell-menu"]').click()
    page.get_by_role("menuitem", name="Mover o copiar a…").click()
    dlg = page.locator("dialog[open]")
    dlg.locator("label", has_text="Copiar").click()
    dlg.locator("label", has_text=re.compile(r"^\s*Mié")).click()
    expect(dlg.locator(".hueco-hay")).to_contain_text("Tortilla ALD")  # avisa de lo que ya hay
    dlg.locator("label", has_text=re.compile(r"^\s*Vie")).click()
    dlg.locator("[type=submit]").click()
    expect(hueco(page, "viernes")).to_contain_text("Lentejas ALD")
    expect(hueco(page, "lunes")).to_contain_text("Lentejas ALD")
    assert page.locator(".page-body").evaluate("e => e.scrollWidth <= e.clientWidth")


def test_r_cambia_la_vista_y_la_direccion_la_recuerda(page, server, semana):
    abrir(page, server, f"semana={semana}")
    expect(page.locator("#plannerGrid")).to_be_visible()
    page.keyboard.press("r")
    expect(page.locator("#dayPanel")).to_be_visible()
    expect(page.locator("#plannerGrid")).to_be_hidden()
    assert "dia=" in page.url
    page.get_by_role("tab", name="Platos").click()
    page.reload()
    expect(page.get_by_role("tab", name="Platos")).to_have_attribute("aria-selected", "true")


@pytest.mark.parametrize("ancho", [375, 1280])
def test_la_compra_se_escribe_en_una_linea(page, server, api, ancho):
    api.delete(f"{BASE}/shopping-list")
    abrir(page, server, "vista=compra", ancho)
    page.keyboard.press("c")
    expect(page.locator("#shopText")).to_be_focused()
    page.keyboard.type("Servilletas ALD, patatas ald 1 kg")
    page.keyboard.press("Enter")
    lista = page.locator("#shopLists")
    expect(lista).to_contain_text("Servilletas ALD")
    expect(lista).to_contain_text("Patatas ald")
    expect(page.locator("#shopText")).to_have_value("")
    fila = lista.locator("li", has_text="Servilletas ALD")
    fila.get_by_role("button").last.click()
    expect(lista).not_to_contain_text("Servilletas ALD")
    page.locator(".toast button", has_text="Deshacer").click()
    expect(lista).to_contain_text("Servilletas ALD")
    assert page.locator(".page-body").evaluate("e => e.scrollWidth <= e.clientWidth")
