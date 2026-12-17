"""Tanda 6 · «Escribir la semana» en Comidas: de martes a lunes en texto, con vista previa, elegir un plato parecido
y crear los que no están solo con el nombre."""

import uuid
from datetime import date, timedelta

from playwright.sync_api import expect

BASE = "/comidas/api"


def _martes(hoy: date) -> date:
    return hoy - timedelta(days=(hoy.weekday() - 1) % 7)


def test_escribir_la_semana(page, server, api):
    tag = uuid.uuid4().hex[:5]
    mid = api.post(f"{BASE}/meals", json={"nombre": f"Lentejas{tag} con verduras", "franja": "comida"}).json()["id"]
    page.set_viewport_size({"width": 1280, "height": 900})
    page.goto(f"{server}/comidas/")
    page.wait_for_load_state("networkidle")
    page.click("#btnPlanTexto")
    ta = page.locator("#ptTexto")
    expect(ta).to_be_focused()
    page.wait_for_function("document.querySelector('#ptTexto').value.startsWith('Martes:')")  # carga lo que hay
    ta.fill(f"Martes: lentejas{tag} / tortilla{tag}\nLunes: - / sopa{tag}")
    sel = page.locator(f"select[data-clave='lentejas{tag}']")
    expect(sel).to_be_visible()
    sel.select_option(str(mid))
    expect(page.locator(".pt-tabla")).to_contain_text(f"Lentejas{tag} con verduras")
    expect(page.locator(".pt-previa")).to_contain_text(f"Sopa{tag}")
    page.click("#ptGo")
    expect(page.locator("dialog.plan-texto")).to_have_count(0)

    martes = _martes(date.today())
    plan1 = api.get(f"{BASE}/weekly-plan/{(martes - timedelta(days=1)).isoformat()}").json()["plan"]
    assert any(p["dia"] == "martes" and p["franja"] == "comida" and p["meal_id"] == mid for p in plan1)
    assert any(p["dia"] == "martes" and p["franja"] == "cena" and p["nombre"] == f"Tortilla{tag}" for p in plan1)
    plan2 = api.get(f"{BASE}/weekly-plan/{(martes + timedelta(days=6)).isoformat()}").json()["plan"]
    assert any(p["dia"] == "lunes" and p["franja"] == "cena" and p["nombre"] == f"Sopa{tag}" for p in plan2)
