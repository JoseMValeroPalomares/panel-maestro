"""Secciones de tareas de un proyecto o asignatura (app/secciones.py) y su campo en la lista única (inbox.seccion_id)."""

import pytest


@pytest.fixture(scope="module")
def proy(client):
    r = client.post("/api/proyectos", json={"nombre": "Secciones E2E"})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def _items(client):
    return {i["id"]: i for i in client.get("/api/items").json()["items"]}


def _secs(client, proy):
    return client.get(f"/api/secciones?proyecto_id={proy}").json()["secciones"]


def _tarea(client, proy, text, **extra):
    r = client.post("/api/items", json={"text": text, "type": "tarea", "proyecto_id": proy, **extra})
    assert r.status_code == 200, r.text
    return r.json()["id"]


def test_crear_ordenar_renombrar(client, proy):
    a = client.post("/api/secciones", json={"nombre": "# Diseño", "proyecto_id": proy}).json()
    b = client.post("/api/secciones", json={"nombre": "Backend", "proyecto_id": proy}).json()
    c = client.post("/api/secciones", json={"nombre": "Docs", "proyecto_id": proy, "despues_de": 0}).json()
    assert a["nombre"] == "Diseño"  # la almohadilla del esquema no se guarda
    assert [s["id"] for s in _secs(client, proy)] == [c["id"], a["id"], b["id"]]
    r = client.post("/api/secciones/orden", json={"ids": [a["id"], b["id"], c["id"]]})
    assert [s["nombre"] for s in r.json()["secciones"]] == ["Diseño", "Backend", "Docs"]
    assert (
        client.patch(f"/api/secciones/{c['id']}", json={"nombre": "Documentación"}).json()["nombre"] == "Documentación"
    )
    dos = {"nombre": "x", "proyecto_id": proy, "asignatura_id": 1}
    assert client.post("/api/secciones", json=dos).status_code == 422  # las dos cosas a la vez


def test_tareas_en_su_seccion_y_orden(client, proy):
    s = client.post("/api/secciones", json={"nombre": "Lista", "proyecto_id": proy}).json()["id"]
    t1 = _tarea(client, proy, "Primera", seccion_id=s, al_final=True)
    t3 = _tarea(client, proy, "Tercera", seccion_id=s, al_final=True)
    t2 = _tarea(client, proy, "Segunda", seccion_id=s, before_id=t3)
    orden = [i for i in _items(client) if i in (t1, t2, t3)]
    assert orden == [t1, t2, t3]  # la lista viene en su orden
    assert _items(client)[t2]["seccion_id"] == s
    # un paso no lleva sección; sacarlo del padre lo deja en la que se diga
    p = client.post("/api/items", json={"text": "Paso", "type": "tarea", "parent_id": t1}).json()["id"]
    assert _items(client)[p]["seccion_id"] is None
    assert (
        client.post(f"/api/items/{p}/move", json={"parent_id": None, "before_id": t2, "seccion_id": s}).status_code
        == 200
    )
    it = _items(client)[p]
    assert it["parent_id"] is None and it["seccion_id"] == s
    # meterla en un padre le quita la sección
    client.post(f"/api/items/{p}/move", json={"parent_id": t1})
    assert _items(client)[p]["seccion_id"] is None


def test_seccion_de_otro_sitio_y_cambiar_de_proyecto(client, proy):
    otro = client.post("/api/proyectos", json={"nombre": "Otro de secciones"}).json()["id"]
    so = client.post("/api/secciones", json={"nombre": "Ajena", "proyecto_id": otro}).json()["id"]
    assert (
        client.post(
            "/api/items", json={"text": "x", "type": "tarea", "proyecto_id": proy, "seccion_id": so}
        ).status_code
        == 422
    )
    s = client.post("/api/secciones", json={"nombre": "Propia", "proyecto_id": proy}).json()["id"]
    t = _tarea(client, proy, "Se va", seccion_id=s)
    client.patch(f"/api/items/{t}", json={"proyecto_id": otro})
    assert _items(client)[t]["seccion_id"] is None  # en otro proyecto, su sección no vale
    client.patch(f"/api/items/{t}", json={"seccion_id": so})
    assert _items(client)[t]["seccion_id"] == so
    client.patch(f"/api/items/{t}", json={"seccion_id": 0})
    assert _items(client)[t]["seccion_id"] is None


def test_partir_una_seccion_y_borrar_con_deshacer(client, proy):
    s = client.post("/api/secciones", json={"nombre": "Grande", "proyecto_id": proy}).json()["id"]
    a, b = _tarea(client, proy, "Arriba", seccion_id=s), _tarea(client, proy, "Abajo", seccion_id=s)
    n = client.post(
        "/api/secciones", json={"nombre": "Nueva", "proyecto_id": proy, "despues_de": s, "mover": [b]}
    ).json()
    assert _items(client)[b]["seccion_id"] == n["id"] and _items(client)[a]["seccion_id"] == s
    r = client.delete(f"/api/secciones/{n['id']}").json()
    assert r["tareas"] == 1 and _items(client)[b]["seccion_id"] is None
    assert client.post(f"/api/trash/brain/{r['undo_token']}/restore").status_code == 200
    assert _items(client)[b]["seccion_id"] == n["id"]  # vuelve con sus tareas


def test_asignatura(client):
    aid = client.post("/api/uni/asignaturas", json={"nombre": "Secciones Uni", "codigo": "SECU"}).json()["id"]
    s = client.post("/api/secciones", json={"nombre": "Tema 1", "asignatura_id": aid}).json()["id"]
    t = client.post(
        "/api/items", json={"text": "Ejercicio", "type": "tarea", "asignatura_id": aid, "seccion_id": s}
    ).json()["id"]
    assert _items(client)[t]["seccion_id"] == s
    assert [x["nombre"] for x in client.get(f"/api/secciones?asignatura_id={aid}").json()["secciones"]] == ["Tema 1"]


def test_categorias_sueltas_de_tareas(client):
    a = client.post("/api/secciones", json={"nombre": "Casa Sueltas"}).json()
    assert a["proyecto_id"] is None and a["asignatura_id"] is None
    nombres = [s["nombre"] for s in client.get("/api/secciones").json()["secciones"]]
    assert "Casa Sueltas" in nombres
    assert client.post("/api/secciones", json={"nombre": "casa sueltas"}).status_code == 409  # sin repetidas
    t = client.post("/api/items", json={"text": "Limpiar", "type": "tarea", "seccion_id": a["id"]}).json()["id"]
    assert _items(client)[t]["seccion_id"] == a["id"]
    # «+Casa» al capturar va a la misma; un nombre nuevo crea otra
    t2 = client.post("/api/items", json={"text": "Barrer", "type": "tarea", "category": "casa sueltas"}).json()["id"]
    t3 = client.post("/api/items", json={"text": "Paquete", "type": "tarea", "category": "Recados Sueltas"}).json()[
        "id"
    ]
    its = _items(client)
    assert its[t2]["seccion_id"] == a["id"]
    assert its[t3]["seccion_id"] not in (None, a["id"])
    # en lote: una selección a una categoría y fuera
    r = client.post("/api/items/bulk", json={"ids": [t, t3], "action": "seccion", "value": str(a["id"])})
    assert r.status_code == 200, r.text
    assert _items(client)[t3]["seccion_id"] == a["id"]
    client.post("/api/items/bulk", json={"ids": [t3], "action": "seccion", "value": ""})
    assert _items(client)[t3]["seccion_id"] is None
    # meter varias de golpe
    assert client.post(f"/api/secciones/{a['id']}/tareas", json={"ids": [t3]}).json()["tareas"] >= 3
    # una tarea de un proyecto no entra en una categoría suelta
    p = client.post("/api/proyectos", json={"nombre": "Ajeno a sueltas"}).json()["id"]
    tp = client.post("/api/items", json={"text": "x", "type": "tarea", "proyecto_id": p}).json()["id"]
    assert client.patch(f"/api/items/{tp}", json={"seccion_id": a["id"]}).status_code == 422


def test_categorias_y_versiones(client, proy):
    slug = next(p["slug"] for p in client.get("/api/proyectos").json()["proyectos"] if p["id"] == proy)
    v1 = client.post(f"/api/proyectos/{proy}/versiones", json={"nombre": "v8.1"}).json()["id"]
    v2 = client.post(f"/api/proyectos/{proy}/versiones", json={"nombre": "v8.2"}).json()["id"]
    # categoría dentro de una versión: sus tareas llevan esa versión
    dentro = client.post("/api/secciones", json={"nombre": "Login", "proyecto_id": proy, "version_id": v1}).json()
    assert dentro["version_id"] == v1
    t = _tarea(client, proy, "Pantalla", seccion_id=dentro["id"])
    assert _items(client)[t]["version_id"] == v1
    client.patch(f"/api/items/{t}", json={"version_id": v2})  # cambiar de versión la saca de la categoría
    assert _items(client)[t]["seccion_id"] is None
    client.patch(f"/api/items/{t}", json={"seccion_id": dentro["id"]})  # volver a meterla la devuelve a la v1
    assert _items(client)[t]["version_id"] == v1
    # mover la categoría a otra versión se lleva sus tareas
    client.patch(f"/api/secciones/{dentro['id']}", json={"version_id": v2})
    assert _items(client)[t]["version_id"] == v2
    # categoría con versiones dentro
    fuera = client.post("/api/secciones", json={"nombre": "Fase 1", "proyecto_id": proy}).json()
    assert client.patch(f"/api/proyectos/versiones/{v1}", json={"seccion_id": fuera["id"]}).status_code == 200
    vs = {v["id"]: v for v in client.get(f"/api/proyectos/{slug}").json()["versiones"]}
    assert vs[v1]["seccion_id"] == fuera["id"]
    # una categoría con versiones no entra en una versión, ni una versión en una categoría que está en otra
    assert client.patch(f"/api/secciones/{fuera['id']}", json={"version_id": v2}).status_code == 422
    assert client.patch(f"/api/proyectos/versiones/{v1}", json={"seccion_id": dentro["id"]}).status_code == 422
    # borrarla la saca y deshacer la devuelve
    r = client.delete(f"/api/secciones/{fuera['id']}").json()
    vs = {v["id"]: v for v in client.get(f"/api/proyectos/{slug}").json()["versiones"]}
    assert vs[v1]["seccion_id"] is None
    client.post(f"/api/trash/brain/{r['undo_token']}/restore")
    vs = {v["id"]: v for v in client.get(f"/api/proyectos/{slug}").json()["versiones"]}
    assert vs[v1]["seccion_id"] == fuera["id"]
