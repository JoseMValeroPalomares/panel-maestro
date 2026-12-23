"""core.db.connect: un «disk I/O error» pasajero al abrir (NTFS) se reintenta; lo demás sale tal cual y nada queda abierto."""

import os
import shutil
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing

import pytest

from core import db


class _Falsa:
    """Conexión que falla en el primer PRAGMA que toca el archivo, como en el panel real."""

    def __init__(self, codigo, nombre):
        self.codigo, self.nombre, self.cerrada = codigo, nombre, False

    def execute(self, sql):
        if "synchronous" in sql:
            e = sqlite3.OperationalError("disk I/O error")
            e.sqlite_errorcode, e.sqlite_errorname = self.codigo, self.nombre
            raise e

    def close(self):
        self.cerrada = True


@pytest.fixture
def fallos(monkeypatch):
    real, abiertas = sqlite3.connect, []

    def preparar(veces, codigo=sqlite3.SQLITE_IOERR_SHMOPEN, nombre="SQLITE_IOERR_SHMOPEN"):
        def connect(*a, **k):
            if len(abiertas) < veces:
                abiertas.append(_Falsa(codigo, nombre))
                return abiertas[-1]
            return real(*a, **k)

        monkeypatch.setattr(db.sqlite3, "connect", connect)
        monkeypatch.setattr(db, "ESPERAS_ABRIR_S", (0, 0, 0))
        return abiertas

    return preparar


def test_se_reintenta_y_se_apunta_el_codigo(tmp_path, fallos, monkeypatch):
    abiertas, avisos = fallos(2), []
    monkeypatch.setattr(db.log, "warning", lambda msg, *a: avisos.append(msg % a))
    with db.db_session(tmp_path / "x.db") as conn:
        conn.execute("CREATE TABLE t(x)")
    assert len(abiertas) == 2 and all(c.cerrada for c in abiertas)
    assert avisos == ["x.db: SQLITE_IOERR_SHMOPEN al abrir; se reintenta"] * 2


def test_si_no_se_pasa_acaba_fallando(tmp_path, fallos):
    abiertas = fallos(99)
    with pytest.raises(sqlite3.OperationalError):
        db.connect(tmp_path / "x.db")
    assert len(abiertas) == 4 and all(c.cerrada for c in abiertas)


def test_otros_errores_no_se_reintentan(tmp_path, fallos):
    abiertas = fallos(99, sqlite3.SQLITE_CANTOPEN, "SQLITE_CANTOPEN")
    with pytest.raises(sqlite3.OperationalError):
        db.connect(tmp_path / "x.db")
    assert len(abiertas) == 1 and abiertas[0].cerrada


def _inodos(ruta):
    return [os.stat(f"{ruta}{ext}").st_ino if os.path.exists(f"{ruta}{ext}") else None for ext in ("-wal", "-shm")]


@pytest.fixture
def base(tmp_path):
    ruta = tmp_path / "x.db"
    db.enable_wal(ruta)
    with db.db_session(ruta) as conn:
        conn.execute("CREATE TABLE t(x)")
    return ruta


def test_con_ancla_el_wal_y_el_shm_no_se_recrean(base):
    """El fallo de NTFS salía al recrear el -shm: con una conexión abierta es siempre el mismo archivo."""
    assert _inodos(base) == [None, None]  # sin ancla, el último cierre los borra
    anclas = db.anclar([base])
    try:
        antes = _inodos(base)
        assert None not in antes

        def peticion(i):
            with db.db_session(base) as conn:
                conn.execute("INSERT INTO t VALUES (?)", (i,))
            return _inodos(base)

        with ThreadPoolExecutor(8) as ex:
            assert all(v == antes for v in ex.map(peticion, range(80)))
        with db.db_session(base) as conn:
            assert conn.execute("SELECT count(*) FROM t").fetchone()[0] == 80
    finally:
        db.soltar(anclas)
    assert anclas == [] and _inodos(base) == [None, None]


def test_con_ancla_lo_escrito_pasa_al_db_en_el_acto(base, tmp_path):
    anclas = db.anclar([base])
    try:
        with db.db_session(base) as conn:
            conn.execute("INSERT INTO t VALUES (7)")
        assert os.path.getsize(f"{base}-wal") == 0
        shutil.copyfile(base, tmp_path / "solo.db")  # como tras un apagón: solo cuenta lo que hay en el .db
        with closing(sqlite3.connect(tmp_path / "solo.db")) as conn:
            assert conn.execute("SELECT x FROM t").fetchall() == [(7,)]
    finally:
        db.soltar(anclas)


def test_volcar_no_espera_a_un_lector(base):
    anclas = db.anclar([base])
    try:
        with closing(db.connect(base)) as lector:
            lector.execute("BEGIN")
            lector.execute("SELECT * FROM t").fetchall()
            t0 = time.monotonic()
            with db.db_session(base) as conn:
                conn.execute("INSERT INTO t VALUES (1)")
            assert time.monotonic() - t0 < 2  # busy_timeout son 5 s
        with db.db_session(base) as conn:
            assert conn.execute("SELECT count(*) FROM t").fetchone()[0] == 1
    finally:
        db.soltar(anclas)


def test_una_base_que_no_abre_no_impide_arrancar(base, tmp_path):
    (tmp_path / "rota.db").write_bytes(b"esto no es una base de datos" * 100)
    anclas = db.anclar([tmp_path / "rota.db", base])
    try:
        assert None not in _inodos(base)
    finally:
        db.soltar(anclas)


def test_restaurar_con_el_panel_en_marcha(base, tmp_path):
    copia = tmp_path / "copia.db"
    with closing(sqlite3.connect(copia)) as c, c:
        c.execute("CREATE TABLE t(x)")
        c.execute("INSERT INTO t VALUES ('restaurado')")
    anclas = db.anclar([base])
    try:
        with closing(sqlite3.connect(copia)) as origen, closing(sqlite3.connect(base, timeout=5)) as viva:
            origen.backup(viva)  # lo mismo que app/backup.py:_restore_db
        with db.db_session(base) as conn:
            assert conn.execute("SELECT x FROM t").fetchone()[0] == "restaurado"
            assert conn.execute("PRAGMA journal_mode").fetchone()[0] == "wal"
    finally:
        db.soltar(anclas)


def test_el_panel_en_marcha_tiene_las_dos_bases_ancladas(client):
    from core import config

    for ruta in (config.BRAIN_DB, config.COMIDAS_DB):
        antes = _inodos(ruta)
        assert None not in antes
        client.get("/api/items")
        client.get("/comidas/api/meals")
        assert _inodos(ruta) == antes
