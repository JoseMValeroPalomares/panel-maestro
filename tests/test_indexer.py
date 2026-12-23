import os
import time

from app.database import get_db
from app.indexer import sync_notes_to_db


def _write(tmp_root, name, body):
    path = tmp_root / "data" / "notes" / f"{name}.md"
    path.write_text(body, encoding="utf-8")
    return path


def test_sync_incremental_conserva_last_reviewed(client, tmp_root):
    path = _write(
        tmp_root, "idx-a", "---\ntitle: Idx A\ncategory: Idx\nstatus: en-desarrollo\ntags: [uno, dos]\n---\nCuerpo\n"
    )
    sync_notes_to_db()
    with get_db() as conn:
        conn.execute("UPDATE notes SET last_reviewed = 12345 WHERE id = 'idx-a'")
    # sin cambios en disco: no se reescribe
    stats = sync_notes_to_db()
    assert stats["nuevas"] == 0 and stats["actualizadas"] == 0
    # cambio en disco: se actualiza el contenido pero se conserva last_reviewed
    path.write_text("---\ntitle: Idx A editada\ncategory: Idx\n---\nNuevo\n", encoding="utf-8")
    os.utime(path, (time.time() + 5, time.time() + 5))
    stats = sync_notes_to_db()
    assert stats["actualizadas"] == 1
    with get_db() as conn:
        row = conn.execute("SELECT title, tags, status, last_reviewed FROM notes WHERE id='idx-a'").fetchone()
    assert row["title"] == "Idx A editada" and row["last_reviewed"] == 12345
    assert row["status"] == "por-escribir"


def test_sync_elimina_solo_las_borradas(client, tmp_root):
    path = _write(tmp_root, "idx-b", "---\ntitle: B\n---\nx\n")
    sync_notes_to_db()
    path.unlink()
    stats = sync_notes_to_db()
    assert stats["eliminadas"] == 1
    with get_db() as conn:
        assert conn.execute("SELECT 1 FROM notes WHERE id='idx-b'").fetchone() is None
        assert conn.execute("SELECT 1 FROM notes WHERE id='nota-inicial'").fetchone() is not None


def test_nota_corrupta_no_rompe_el_sync(client, tmp_root):
    path = _write(tmp_root, "idx-rota", "---\ntitle: [sin cerrar\n---\nx\n")
    stats = sync_notes_to_db()
    assert stats["errores"] >= 1
    path.unlink()
    sync_notes_to_db()


def test_wal_activo(client):
    with get_db() as conn:
        assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
        assert conn.execute("PRAGMA busy_timeout").fetchone()[0] == 5000


def test_sync_trae_las_flashcards_de_un_md_cambiado_por_fuera(client, tmp_root):
    """Un .md escrito fuera del panel (importado, restaurado a mano) trae sus flashcards; el repaso de las preguntas
    que no cambian se conserva y las cifradas no se leen."""
    cuerpo = "---\ntitle: Idx F\ncategory: Idx\n---\n# Idx F\n\n¿Uno? >> Primera\n¿Dos? >> Segunda\n"
    path = _write(tmp_root, "idx-f", cuerpo)
    sync_notes_to_db()

    def tarjetas():
        with get_db() as conn:
            rows = conn.execute("SELECT question, answer, next_review FROM flashcards WHERE note_id='idx-f'")
            return {r["question"]: (r["answer"], r["next_review"]) for r in rows}

    assert {q: a for q, (a, _) in tarjetas().items()} == {"¿Uno?": "Primera", "¿Dos?": "Segunda"}
    with get_db() as conn:
        conn.execute("UPDATE flashcards SET next_review = 999 WHERE note_id='idx-f' AND question='¿Uno?'")
    path.write_text(cuerpo.replace("Primera", "Primera, mejorada").replace("¿Dos? >> Segunda", "¿Tres? >> Tercera"))
    os.utime(path, (time.time() + 5, time.time() + 5))
    sync_notes_to_db()
    assert tarjetas() == {"¿Uno?": ("Primera, mejorada", 999), "¿Tres?": ("Tercera", tarjetas()["¿Tres?"][1])}

    _write(tmp_root, "idx-cifrada", "---\ntitle: Cifrada\nencrypted: true\n---\nabc >> def\n")
    sync_notes_to_db()
    with get_db() as conn:
        assert conn.execute("SELECT 1 FROM flashcards WHERE note_id='idx-cifrada'").fetchone() is None


def test_sync_rehace_los_enlaces_de_un_md_cambiado_por_fuera(client, tmp_root):
    """Importar notas por fuera del panel dejaba el grafo con los enlaces de antes (2026-12-22: 95 de 823)."""
    from app.enlaces import aristas, rehacer_enlaces

    d = tmp_root / "data" / "notes"
    md = "---\ntitle: {}\ncategory: Pruebas - Enlaces\nstatus: {}\n---\n\n{}\n"
    (d / "idx-ea.md").write_text(md.format("Idx enlace A", "consolidado", "Va a [[Idx enlace B]]."), encoding="utf-8")
    (d / "idx-eb.md").write_text(md.format("Idx enlace B", "consolidado", "Nada."), encoding="utf-8")
    (d / "idx-ei.md").write_text(md.format("Idx enlace I", "indice", "[[Idx enlace A]]"), encoding="utf-8")

    def mias(conn):
        return {(a["source"], a["target"]) for a in aristas(conn) if a["source"].startswith("idx-e")}

    try:
        sync_notes_to_db()
        with get_db() as conn:
            rehacer_enlaces(conn)  # lo que hayan dejado otros tests
            assert mias(conn) == {("idx-ea", "idx-eb")}  # el índice no: repetiría la categoría
            # Una BD que se quedó atrás (la nota ya no cambia en disco) se arregla al arrancar, y solo una vez
            conn.execute("DELETE FROM graph_edges WHERE source='idx-ea'")
            conn.execute("INSERT INTO graph_edges (source, target, type) VALUES ('idx-eb', 'idx-ea', 'auto')")
            conn.execute("INSERT INTO graph_edges (source, target, type) VALUES ('idx-eb', 'nota-inicial', 'manual')")
            assert rehacer_enlaces(conn) == 2
            assert mias(conn) == {("idx-ea", "idx-eb"), ("idx-eb", "nota-inicial")}  # lo manual se queda
            assert rehacer_enlaces(conn) == 0
    finally:
        with get_db() as conn:
            conn.execute("DELETE FROM graph_edges WHERE source LIKE 'idx-e%'")
        for n in ("idx-ea", "idx-eb", "idx-ei"):
            (d / f"{n}.md").unlink(missing_ok=True)
        sync_notes_to_db()
