"""Tanda 6 · Tareas puntuales: la página empieza en «Puntual» (sin tocar el contexto del resto), agrupa por fechas
(Hoy · Esta semana · Antes de… · Más adelante · Sin fecha) y soltar en otro grupo cambia la fecha."""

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


def _item(api, iid):
    return next(i for i in api.get("/api/items").json()["items"] if i["id"] == iid)


def _sub(page, key):
    return page.locator(f".il-subgroup[data-sub='{key}']")


def test_puntual_por_fechas_y_soltar_cambia_la_fecha(page, server, api, tareas):
    tag = tareas["tag"]
    page.goto(f"{server}/tareas")
    _sub(page, "hoy").wait_for()
    # Empieza en «Puntual» aunque el contexto común sea otro: lo de la universidad no sale
    assert page.locator("#tareasCtx [data-ctx='puntual']").get_attribute("aria-checked") == "true"
    assert page.get_by_text(f"De la uni {tag}").count() == 0
    assert _sub(page, "hoy").get_by_text(f"Limpiar {tag}").count() == 1
    paquete = _sub(page, "antes").locator(".il-item", has_text=f"Paquete {tag}")
    assert "Antes del" in paquete.locator(".il-due").inner_text()
    assert _sub(page, "sin").get_by_text(f"Sin día {tag}").count() == 1

    # Arrastrar «Sin día» a «Hoy» le pone la fecha de hoy
    grip = (
        _sub(page, "sin").locator(".il-item", has_text=f"Sin día {tag}").locator(":scope > .il-row [data-drag-handle]")
    )
    a = grip.bounding_box()
    b = _sub(page, "hoy").locator(".il-list").bounding_box()
    page.mouse.move(a["x"] + a["width"] / 2, a["y"] + a["height"] / 2)
    page.mouse.down()
    page.mouse.move(a["x"] + 10, a["y"] - 10, steps=3)
    page.mouse.move(b["x"] + 80, b["y"] + b["height"] - 6, steps=16)
    page.wait_for_timeout(250)
    with page.expect_response(lambda r: f"/api/items/{tareas['ids'][2]}" in r.url and r.request.method == "PATCH"):
        page.mouse.up()
    page.wait_for_function(
        "(t) => [...document.querySelectorAll(\".il-subgroup[data-sub='hoy'] .il-text\")].some((n) => n.textContent.includes(t))",
        arg=f"Sin día {tag}",
    )
    assert _item(api, tareas["ids"][2])["due_date"] == dt.date.today().isoformat()

    # El contexto de Tareas se recuerda aparte: «Todo» aquí no cambia el común
    page.wait_for_timeout(400)  # tras soltar, sortable.js se come el clic siguiente durante 350 ms
    page.click("#tareasCtx [data-ctx='todo']")
    page.fill("#taskSearch", tag)  # con muchas tareas de otras pruebas, la lista podría no llegar a ella
    page.get_by_text(f"De la uni {tag}").wait_for()
    assert api.get("/api/prefs").json()["prefs"].get("contexto") == "universidad"
    page.reload()
    page.fill("#taskSearch", tag)
    page.get_by_text(f"De la uni {tag}").wait_for()
