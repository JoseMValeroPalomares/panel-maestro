"""Esquemas ya rellenados (app/esquema_auto.py): un tablero nuevo de un proyecto o de una asignatura empieza con lo suyo."""

import json
import uuid

from app import esquema_auto


def _proy(client, **extra):
    r = client.post("/api/proyectos", json={"nombre": f"Esquema {uuid.uuid4().hex[:6]}", **extra})
    assert r.status_code == 200, r.text
    return r.json()


def _tarea(client, pid, texto, tipo="tarea", **extra):
    r = client.post("/api/items", json={"text": texto, "type": tipo, "proyecto_id": pid, **extra})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _lienzo(client, board_id):
    return json.loads(client.get(f"/api/boards/{board_id}").json()["data"])


def test_esquema_de_un_proyecto_con_versiones_tareas_e_ideas(client):
    p = _proy(client, descripcion="Un reloj con pantalla de tinta electrónica.")
    v1 = client.post(f"/api/proyectos/{p['id']}/versiones", json={"nombre": "0.1", "titulo": "Lo mínimo"}).json()["id"]
    v2 = client.post(f"/api/proyectos/{p['id']}/versiones", json={"nombre": "0.2"}).json()["id"]
    a = _tarea(client, p["id"], "Elegir la pantalla")
    b = _tarea(client, p["id"], "Montar la caja")
    c = _tarea(client, p["id"], "Sin versión todavía")
    idea = _tarea(client, p["id"], "Correa intercambiable", tipo="idea")
    client.patch(f"/api/items/{a}", json={"version_id": v1})
    client.patch(f"/api/items/{b}", json={"version_id": v2})
    paso = client.post("/api/items", json={"text": "Comparar precios", "type": "tarea", "parent_id": a}).json()["id"]

    r = client.post("/api/boards", json={"name": "Esquema", "proyecto_id": p["id"], "rellenar": True})
    assert r.status_code == 200, r.text
    doc = _lienzo(client, r.json()["id"])
    nodos = {n["id"]: n for n in doc["nodes"]}

    # Cabecera: enlace vivo al proyecto y su descripción
    assert nodos[f"auto_proyecto:{p['slug']}"]["kind"] == "enlace"
    assert "tinta" in nodos["auto_desc"]["text"]
    # Un bloque por versión, en su orden y unidos por una flecha; las tareas, tarjetas vivas dentro de su bloque
    v1n, v2n = nodos[f"auto_v:{v1}"], nodos[f"auto_v:{v2}"]
    assert v1n["kind"] == v2n["kind"] == "container" and v1n["text"].startswith("v0.1 · Lo mínimo")
    assert v1n["x"] < v2n["x"]
    assert any(e["from"] == v1n["id"] and e["to"] == v2n["id"] for e in doc["edges"])
    ta = nodos[f"auto_t:{a}"]
    assert ta["kind"] == "inbox" and ta["inboxId"] == a
    assert v1n["x"] <= ta["x"] and ta["x"] + ta["w"] <= v1n["x"] + v1n["w"]
    assert v1n["y"] <= ta["y"] and ta["y"] + ta["h"] <= v1n["y"] + v1n["h"]
    assert ta["h"] > esquema_auto.TARJETA_MIN  # con su paso dentro, más alta: no pisa a la de debajo
    assert f"auto_t:{paso}" not in nodos  # los pasos van dentro de su tarjeta
    # Lo suelto y las ideas, en sus bloques
    assert nodos["auto_v:0"]["text"] == "Sin versión" and f"auto_t:{c}" in nodos
    assert nodos[f"auto_t:{idea}"]["itemType"] == "idea"
    # Los contenedores van antes (debajo) que lo que llevan
    orden = [n["kind"] for n in doc["nodes"]]
    assert orden.index("inbox") > max(i for i, k in enumerate(orden) if k == "container")
    # Sin solapes entre bloques
    cajas = [n for n in doc["nodes"] if n["kind"] == "container"]
    for i, x in enumerate(cajas):
        for y in cajas[i + 1 :]:
            assert (
                x["x"] + x["w"] <= y["x"]
                or y["x"] + y["w"] <= x["x"]
                or x["y"] + x["h"] <= y["y"]
                or y["y"] + y["h"] <= x["y"]
            )


def test_sin_rellenar_el_tablero_empieza_vacio_y_se_puede_pedir_despues(client):
    p = _proy(client)
    _tarea(client, p["id"], "Una tarea")
    r = client.post("/api/boards", json={"name": "En blanco", "proyecto_id": p["id"]})
    assert client.get(f"/api/boards/{r.json()['id']}").json()["data"] in ("{}", "")
    doc = client.get("/api/boards/esquema-auto", params={"proyecto_id": p["id"]}).json()
    assert doc["format"] == 2 and any(n["kind"] == "inbox" for n in doc["nodes"])
    assert client.get("/api/boards/esquema-auto", params={"proyecto_id": 999999}).status_code == 404


def test_esquema_de_una_asignatura_por_temas():
    a = {"id": 7, "nombre": "Física", "codigo": "FIS"}
    temas = [
        {"id": 1, "titulo": "Tema 1 · Cinemática", "estado": "repasado"},
        {"id": 2, "titulo": "Tema 2 · Dinámica", "estado": "sin-ver"},
    ]
    tareas = [
        {"id": 10, "titulo": "Problemas del tema 2", "tipo": "tarea", "temas": [2], "hecha": False, "pasos": 0},
        {"id": 11, "titulo": "Pedir tutoría", "tipo": "tarea", "temas": [], "hecha": False, "pasos": 0},
    ]
    entregas = [{"id": 5, "titulo": "Parcial", "tipo": "examen", "fecha": "2099-01-20T09:00", "temas": [1, 2]}]
    doc = esquema_auto.doc_asignatura(a, temas, tareas, entregas)
    nodos = {n["id"]: n for n in doc["nodes"]}
    assert nodos["auto_asignatura:7"]["url"] == "/universidad?asignatura=7"
    assert nodos["auto_tema:1"]["text"] == "Tema 1 · Cinemática · repasado"
    assert any(e["from"] == "auto_tema:1" and e["to"] == "auto_tema:2" for e in doc["edges"])
    t2, t10 = nodos["auto_tema:2"], nodos["auto_t:10"]
    assert t2["x"] <= t10["x"] < t2["x"] + t2["w"]
    assert nodos["auto_evento:5"]["sub"].startswith("20 ene")  # el examen, en el primer tema que cubre, una sola vez
    assert sum(1 for n in doc["nodes"] if n["id"] == "auto_evento:5") == 1
    assert "auto_t:11" in nodos and nodos["auto_tema:0"]["text"] == "Tareas sin tema"


def test_asignatura_por_la_api(client):
    r = client.post("/api/uni/asignaturas", json={"nombre": "Química", "codigo": f"Q{uuid.uuid4().hex[:4]}"})
    aid = r.json()["id"]
    client.post("/api/items", json={"text": "Formulación", "type": "tarea", "asignatura_id": aid})
    r = client.post("/api/boards", json={"name": "Química", "asignatura_id": aid, "rellenar": True})
    doc = _lienzo(client, r.json()["id"])
    assert any(n["kind"] == "inbox" and n["text"] == "Formulación" for n in doc["nodes"])
