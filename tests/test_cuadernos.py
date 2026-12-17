"""Cuaderno de un proyecto o asignatura (app/cuadernos.py): un .md fuera de Notas, con conflictos, en la búsqueda y en
las copias."""

from pathlib import Path

import frontmatter
import pytest

from app import cuadernos
from app.notes_core import note_path
from core import config


@pytest.fixture(scope="module")
def proy(client):
    r = client.post("/api/proyectos", json={"nombre": "Cuaderno E2E"})
    assert r.status_code == 200, r.text
    return r.json()


def test_leer_guardar_y_conflicto(client, proy):
    url = f"/api/cuadernos/proyecto/{proy['id']}"
    r = client.get(url).json()
    assert r["contenido"] == "" and r["titulo"] == "Cuaderno E2E"
    v0 = r["version"]
    r = client.put(url, json={"contenido": "## Decisiones\n- usar SQLite\n", "base_version": v0})
    assert r.status_code == 200, r.text
    v1 = r.json()["version"]
    archivo = config.DATA_DIR / "cuadernos" / f"proyecto-{proy['id']}.md"
    assert archivo.read_text() == "## Decisiones\n- usar SQLite\n"
    # No es una nota: ni en Notas ni en el grafo
    assert not any(n["title"] == "Cuaderno E2E" for n in client.get("/api/notes").json()["notes"])
    # Otro dispositivo con la versión vieja: 409 con lo de ahora, sin pisar nada
    r = client.put(url, json={"contenido": "otra cosa", "base_version": v0})
    assert r.status_code == 409
    assert r.json()["conflict"] and r.json()["current"].startswith("## Decisiones") and r.json()["version"] == v1
    assert archivo.read_text().startswith("## Decisiones")
    # Mismo contenido = éxito aunque la versión sea vieja (un reintento)
    assert client.put(url, json={"contenido": "## Decisiones\n- usar SQLite\n", "base_version": v0}).status_code == 200
    assert client.get("/api/cuadernos/proyecto/999999").status_code == 404
    assert client.get("/api/cuadernos/nota/1").status_code == 404


def test_busqueda(client, proy):
    url = f"/api/cuadernos/proyecto/{proy['id']}"
    v = client.get(url).json()["version"]
    client.put(url, json={"contenido": "Apunte sobre zarigüeyas migratorias", "base_version": v})
    r = client.get("/api/search", params={"q": "zarigueyas", "contexto": "todo"}).json()
    assert [c["title"] for c in r["cuadernos"]] == ["Cuaderno · Cuaderno E2E"]
    c = r["cuadernos"][0]
    assert c["tipo"] == "proyecto" and c["href"] == f"/proyectos/{proy['slug']}?pestana=cuaderno"
    # Es del contexto Proyectos
    assert client.get("/api/search", params={"q": "zarigueyas", "contexto": "universidad"}).json()["cuadernos"] == []
    assert (
        client.get("/api/search", params={"q": "zarigueyas", "tipo": "cuaderno", "contexto": "todo"}).json()["total"]
        == 1
    )


def test_asignatura_y_bitacora(client, proy):
    a = client.post("/api/uni/asignaturas", json={"nombre": "Cálculo cuaderno", "codigo": "CCU"})
    assert a.status_code == 200, a.text
    aid = a.json()["id"]
    url = f"/api/cuadernos/asignatura/{aid}"
    assert (
        client.put(url, json={"contenido": "Límites", "base_version": client.get(url).json()["version"]}).status_code
        == 200
    )
    assert cuadernos.leer("asignatura", aid) == "Límites"
    r = client.get("/api/search", params={"q": "limites", "contexto": "todo", "tipo": "cuaderno"}).json()
    assert r["cuadernos"][0]["href"] == f"/universidad?asignatura={aid}&pestana=cuaderno"
    # La bitácora antigua (una nota) se trae al principio del cuaderno, una sola vez
    nid = client.post(f"/api/proyectos/{proy['id']}/bitacora").json()["note_id"]
    path = Path(note_path(nid))
    post = frontmatter.load(path)
    post.content = "Bitácora: elegimos FastAPI"
    path.write_text(frontmatter.dumps(post))
    assert client.get(f"/api/cuadernos/proyecto/{proy['id']}").json()["bitacora"] == nid
    r = client.post(f"/api/cuadernos/proyecto/{proy['id']}/bitacora").json()
    assert r["contenido"].startswith("Bitácora: elegimos FastAPI") and "zarigüeyas" in r["contenido"]
    again = client.post(f"/api/cuadernos/proyecto/{proy['id']}/bitacora").json()["contenido"]
    assert again == r["contenido"]
    assert client.post(f"/api/cuadernos/asignatura/{aid}/bitacora").status_code == 404
