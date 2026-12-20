"""Tanda 6 · Tareas puntuales: la página empieza en «Puntual» (sin tocar el contexto del resto) y su contexto se
recuerda aparte. (El agrupado por fechas se quitó el 2026-12-20: Tareas agrupa solo por categorías.)"""

import datetime as dt
import uuid

import pytest


@pytest.fixture()
def tareas(api):
    for key in ("tareas.contexto", "tareas-view", "tareas-filters"):
        api.put(f"/api/prefs/{key}", json={"value": None})
    api.put("/api/prefs/contexto", json={"value": "universidad"})  # el común, a otra cosa
    tag = uuid.uuid4().hex[:5]
    hoy = dt.date.today()
    datos = [
        (f"Limpiar {tag}", hoy.isoformat(), False),
        (f"Paquete {tag}", (hoy + dt.timedelta(days=3)).isoformat(), True),
        (f"Sin día {tag}", None, False),
    ]
    ids = [
        api.post(
            "/api/items", json={"text": t, "type": "tarea", "contexto": "puntual", "due_date": d, "limite": lim}
        ).json()["id"]
        for t, d, lim in datos
    ]
    uni = api.post("/api/items", json={"text": f"De la uni {tag}", "type": "tarea", "contexto": "universidad"})
    ids.append(uni.json()["id"])
    yield {"tag": tag, "ids": ids}
    for i in ids:
        api.delete(f"/api/items/{i}")
    api.put("/api/prefs/contexto", json={"value": None})
    api.put("/api/prefs/tareas.contexto", json={"value": None})


def test_puntual_y_su_contexto_aparte(page, server, api, tareas):
    tag = tareas["tag"]
    page.goto(f"{server}/tareas")
    page.fill("#taskSearch", tag)  # con muchas tareas de otras pruebas, la lista podría no llegar a ellas
    page.get_by_text(f"Limpiar {tag}").wait_for()
    # Empieza en «Puntual» aunque el contexto común sea otro: lo de la universidad no sale
    assert page.locator("#tareasCtx [data-ctx='puntual']").get_attribute("aria-checked") == "true"
    assert page.get_by_text(f"De la uni {tag}").count() == 0
    paquete = page.locator(".il-item", has_text=f"Paquete {tag}")
    assert "Antes del" in paquete.locator(".il-due").inner_text()
    assert page.get_by_text(f"Sin día {tag}").count() == 1
    # Sin agrupar por fechas: ni el selector ni sus bloques
    assert page.locator("[data-agrupar]").count() == 0
    assert page.locator(".il-subgroup[data-sub='hoy']").count() == 0

    # El contexto de Tareas se recuerda aparte: «Todo» aquí no cambia el común
    page.click("#tareasCtx [data-ctx='todo']")
    page.get_by_text(f"De la uni {tag}").wait_for()
    assert api.get("/api/prefs").json()["prefs"].get("contexto") == "universidad"
    page.reload()
    page.fill("#taskSearch", tag)
    page.get_by_text(f"De la uni {tag}").wait_for()
