"""
Acceso a SQLite común a Cerebro y Comidas.

    with db_session(path) as conn:
        conn.execute(...)

- Hace COMMIT al salir sin errores, ROLLBACK si hay excepción y SIEMPRE cierra
  la conexión (antes una excepción dejaba la conexión abierta con el bloqueo de
  escritura y el resto de peticiones fallaban con "database is locked").
- WAL: lectores y escritor no se bloquean entre sí.
- busy_timeout: si otra conexión está escribiendo, espera en vez de fallar.
- Mientras el panel está en marcha, `anclar` deja una conexión abierta por BD: sin ella, cada vez que se cerraba la
  última, SQLite borraba -wal y -shm, y quien abría en ese instante fallaba en NTFS (SQLITE_IOERR_SHMMAP).
"""

import contextlib
import logging
import os
import re
import sqlite3
import time

BUSY_TIMEOUT_MS = 5000
ESPERAS_ABRIR_S = (0.02, 0.05, 0.15)  # un disco roto de verdad falla igual, 0,2 s más tarde

log = logging.getLogger("panel.db")


def _abrir(path: str | os.PathLike) -> sqlite3.Connection:
    conn = sqlite3.connect(os.fspath(path), timeout=BUSY_TIMEOUT_MS / 1000)
    try:
        conn.row_factory = sqlite3.Row
        conn.execute(f"PRAGMA busy_timeout = {BUSY_TIMEOUT_MS}")
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA synchronous = NORMAL")  # el primero que toca el archivo (y crea -wal y -shm)
    except BaseException:
        conn.close()  # sin esto se quedaba abierta hasta que Python la recogiese
        raise
    return conn


def connect(path: str | os.PathLike) -> sqlite3.Connection:
    """Con los datos en NTFS (ntfs3, Linux 7.3.6 o posterior) abrir falla a veces con «disk I/O error», y a la siguiente va.
    Se reintenta solo la apertura: aún no se ha ejecutado nada, así que ninguna escritura puede repetirse."""
    os.makedirs(os.path.dirname(os.fspath(path)) or ".", exist_ok=True)
    for espera in ESPERAS_ABRIR_S:
        try:
            return _abrir(path)
        except sqlite3.OperationalError as e:
            if (e.sqlite_errorcode or 0) & 0xFF != sqlite3.SQLITE_IOERR:
                raise
            log.warning("%s: %s al abrir; se reintenta", os.path.basename(os.fspath(path)), e.sqlite_errorname)
            time.sleep(espera)
    return _abrir(path)


def enable_wal(path: str | os.PathLike) -> None:
    """journal_mode es persistente en el archivo: basta con fijarlo al iniciar."""
    conn = connect(path)
    try:
        conn.execute("PRAGMA journal_mode = WAL")
    finally:
        conn.close()


def anclar(paths) -> list[sqlite3.Connection]:
    """Una conexión en reposo por BD, para que -wal y -shm no se borren y se vuelvan a crear con cada petición. No tiene
    ninguna transacción abierta: no bloquea escrituras, copias, restauraciones ni checkpoints. Se cierran con `soltar`."""
    anclas = []
    for path in paths:
        try:
            conn = connect(path)
            anclas.append(conn)
            conn.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone()  # abre el WAL (y con él, el -shm)
        except sqlite3.Error as e:  # sin ancla se funciona como antes, con el reintento de `connect`
            log.warning("%s: no se pudo dejar abierta (%s)", os.path.basename(os.fspath(path)), e)
    return anclas


def soltar(anclas: list[sqlite3.Connection]) -> None:
    while anclas:
        anclas.pop().close()


def _volcar_wal(conn: sqlite3.Connection) -> None:
    """Pasa al .db lo recién escrito. Antes lo hacía SQLite al cerrarse la última conexión, y con las anclas ya no hay
    «última»: sin esto, un apagón dejaría hasta 2 min de escrituras en el -wal (docs/windows.md §3). Sin esperar a
    nadie: si otra conexión lo está usando, lo hará la siguiente escritura o `checkpoint_en_reposo`."""
    try:
        conn.execute("PRAGMA busy_timeout = 0")
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()
    except sqlite3.Error as e:  # lo escrito ya está confirmado: esto nunca puede hacer fallar la petición
        log.info("Volcado del WAL aplazado: %s", e)


@contextlib.contextmanager
def db_session(path: str | os.PathLike):
    conn = connect(path)
    try:
        yield conn
        conn.commit()
        if conn.total_changes:
            _volcar_wal(conn)
    except BaseException:
        conn.rollback()
        raise
    finally:
        conn.close()


_IDENT = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def update_fields(conn: sqlite3.Connection, tabla: str, id_, valores: dict, permitidos, columna_id: str = "id") -> int:
    """`UPDATE tabla SET campo=?, … WHERE columna_id=?` con los `valores` ya normalizados ({columna: valor}). Las columnas
    van en el SQL, así que solo valen las de `permitidos` (una tupla fija o los campos de un modelo Pydantic: nunca
    lo que mande el cliente); cualquier otra es un error de programación. Sin valores no hace nada. Devuelve rowcount."""
    permitidos = set(permitidos)
    malas = [c for c in valores if c not in permitidos or not _IDENT.match(c)]
    if malas or not _IDENT.match(tabla) or not _IDENT.match(columna_id):
        raise ValueError(f"Columnas no permitidas en {tabla}: {malas or [tabla, columna_id]}")
    if not valores:
        return 0
    sets = ", ".join(f"{c}=?" for c in valores)
    return conn.execute(f"UPDATE {tabla} SET {sets} WHERE {columna_id}=?", [*valores.values(), id_]).rowcount
