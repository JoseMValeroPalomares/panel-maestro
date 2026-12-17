"""A qué nota lleva un [[enlace]] (app/enlaces.py): mismos casos que tests/js/enlaces.test.mjs, y quién los usa."""

import json
from pathlib import Path

import pytest

from app import enlaces

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "enlaces.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize(("texto", "esperado"), FIXTURE["casos"])
def test_resuelve(texto, esperado):
    assert enlaces.Resolutor(FIXTURE["notas"])(texto) == esperado


def test_no_ve_enlaces_en_codigo_ni_tareas():
    texto = "[[A]] y [[B|be]]\n\n```js\nconst m = [[1, 2]]\n```\n\n`[[C]]` [[tarea:3]]"
    assert enlaces.enlaces(texto) == ["A", "B|be"]


@pytest.fixture(autouse=True)
def _limpia(request):
    """La BD es común a todos los tests: lo creado aquí (consolidadas incluidas) no puede salir en los de otros."""
    yield
    if "client" in request.fixturenames:
        c = request.getfixturevalue("client")
        for n in c.get("/api/notes").json()["notes"]:
            if n["id"].startswith("enl-"):
                c.delete(f"/api/notes/{n['id']}")


def nota(client, nid, titulo, contenido, **mas):
    r = client.post(f"/api/notes/{nid}", json={"title": titulo, "category": "Enlaces", "content": contenido, **mas})
    assert r.status_code == 200, r.text


def test_singular_texto_propio_y_grafo(client):
    nota(client, "enl-mensajeros", "Mensajeros químicos", "Moléculas.")
    nota(client, "enl-a", "Enl A", "Un [[mensajero químico]] actúa.")
    nota(client, "enl-b", "Enl B", "Los [[Mensajeros químicos|recaderos]] actúan.")
    nota(client, "enl-c", "Enl C", "```\n[[Mensajeros químicos]]\n```")
    back = {b["id"] for b in client.get("/api/notes/enl-mensajeros/backlinks").json()["backlinks"]}
    assert back == {"enl-a", "enl-b"}
    aristas = {(e["from"], e["to"]) for e in client.get("/api/graph").json()["edges"] if e["type"] == "auto"}
    assert {("enl-a", "enl-mensajeros"), ("enl-b", "enl-mensajeros")} <= aristas
    assert ("enl-c", "enl-mensajeros") not in aristas
    rel = {n["id"] for n in client.get("/api/notes/enl-mensajeros/related").json()["related"]}
    assert {"enl-a", "enl-b"} <= rel
    huerfanas = {n["id"] for n in client.get("/api/brain-health").json()["orphans"]}
    assert "enl-a" not in huerfanas and "enl-c" in huerfanas


def test_repaso_nunca_da_notas_vacias(client, monkeypatch):
    from app import notes

    nota(client, "enl-vacia", "Enl vacía", "# Enl vacía\n\n## Apartado\n\n", status="consolidado")
    nota(client, "enl-llena", "Enl llena", "# Enl llena\n\nCon texto.", status="consolidado")
    # El sorteo es por peso: se recorre entero en vez de fiarse de la suerte
    total = {}
    monkeypatch.setattr(notes.random, "uniform", lambda a, b: total.setdefault("t", b) * total.get("f", 0))
    vistas = set()
    for i in range(400):
        total["f"] = i / 400
        vistas.add(client.get("/api/notes/recall").json()["note_id"])
    assert "enl-vacia" not in vistas and not any(v.startswith("indice-") for v in vistas)
    assert "enl-vacia" not in {n["id"] for n in client.get("/api/notes-home").json()["olvidadas"]}
