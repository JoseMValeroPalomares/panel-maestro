"""Fecha límite de una tarea («antes del viernes»): inbox.limite (migración 34)."""

import sqlite3
from contextlib import closing

from app.migrations import MIGRATIONS
from core.migrations import apply_pending, revert


def test_migracion_34_conserva_fechas_y_vinculos():
    with closing(sqlite3.connect(":memory:", isolation_level=None)) as conn:
        conn.row_factory = sqlite3.Row
        conn.execute(
            "CREATE TABLE inbox (id INTEGER PRIMARY KEY, content TEXT, item_type TEXT, status TEXT DEFAULT 'pending', "
            "parent_id INTEGER, sort_order REAL DEFAULT 0, created_at REAL DEFAULT 0, note_id TEXT, note_task TEXT, category TEXT)"
        )
        conn.execute(
            "CREATE TABLE resources (id INTEGER PRIMARY KEY, url TEXT, title TEXT, category TEXT, resource_type TEXT, "
            "channel TEXT, added_at REAL, watch_later INTEGER DEFAULT 0, watched INTEGER DEFAULT 0)"
        )
        apply_pending(conn, [m for m in MIGRATIONS if m.version < 34])
        conn.execute("""INSERT INTO inbox (id, content, item_type, due_date, parent_id, note_id, note_task) VALUES
            (1, 'Viaje', 'tarea', '2026-12-20', NULL, NULL, NULL),
            (2, 'Billetes', 'tarea', NULL, 1, NULL, NULL),
            (3, 'Maleta', 'tarea', '2026-12-19', NULL, 'lista', 'Maleta')""")
        anteriores = [tuple(r) for r in conn.execute("SELECT * FROM inbox ORDER BY id")]
        hasta_34 = [m for m in MIGRATIONS if m.version <= 34]
        assert apply_pending(conn, hasta_34) == [34]
        assert [tuple(r) for r in conn.execute("SELECT * FROM inbox ORDER BY id")] == [(*r, 0) for r in anteriores]
        conn.execute("UPDATE inbox SET limite = 1 WHERE id = 1")
        assert apply_pending(conn, hasta_34) == []
        assert conn.execute("SELECT limite FROM inbox WHERE id = 1").fetchone()[0] == 1
        assert revert(conn, hasta_34, 33) == [34]
        assert [tuple(r) for r in conn.execute("SELECT * FROM inbox ORDER BY id")] == anteriores


def _item(client, iid):
    return next(i for i in client.get("/api/items").json()["items"] if i["id"] == iid)


def test_captura_lee_el_limite(client):
    r = client.post("/api/capture", json={"text": "t: recoger el paquete antes del viernes"}).json()
    it = _item(client, r["id"])
    assert it["text"] == "Recoger el paquete" and it["due_date"] and it["limite"] is True
    assert r["preview"]["when"].startswith("antes del ")
    # Con fecha normal no es límite; sin la marca, el texto no cambia
    r2 = client.post("/api/capture", json={"text": "t: llamar a Juan el viernes"}).json()
    assert _item(client, r2["id"])["limite"] is False
    r3 = client.post("/api/capture", json={"text": "t: antes de nada, revisar"}).json()
    assert _item(client, r3["id"])["text"] == "antes de nada, revisar" and not _item(client, r3["id"])["due_date"]
    # «Más opciones» manda: quitar el límite o ponerlo
    r4 = client.post("/api/capture", json={"text": "t: pagar hasta el lunes", "opciones": {"limite": False}}).json()
    assert _item(client, r4["id"])["limite"] is False


def test_editar_y_quitar_la_fecha_quita_el_limite(client):
    iid = client.post("/api/items", json={"text": "Paquete", "due_date": "2026-12-18", "limite": True}).json()["id"]
    assert _item(client, iid)["limite"] is True
    assert client.patch(f"/api/items/{iid}", json={"limite": False}).status_code == 200
    assert _item(client, iid)["limite"] is False
    client.patch(f"/api/items/{iid}", json={"limite": True})
    client.patch(f"/api/items/{iid}", json={"due_date": ""})
    it = _item(client, iid)
    assert it["due_date"] is None and it["limite"] is False
    # Sin fecha, el límite no se guarda
    sin = client.post("/api/items", json={"text": "Sin fecha", "limite": True}).json()["id"]
    assert _item(client, sin)["limite"] is False
