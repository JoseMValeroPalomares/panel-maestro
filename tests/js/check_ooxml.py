"""Validación estructural de un documento Office Open XML (uso en tests).

Comprueba que: todas las partes XML están bien formadas, todas las relaciones internas
apuntan a partes existentes y todos los Override de [Content_Types].xml existen.
Uso: python3 -I tests/js/check_ooxml.py archivo.docx (lo llama tests/js/sinrastro.test.mjs)
"""

import posixpath
import sys
import xml.etree.ElementTree as ET
import zipfile

REL_NS = "{http://schemas.openxmlformats.org/package/2006/relationships}"
CT_NS = "{http://schemas.openxmlformats.org/package/2006/content-types}"


def main(path):
    errors = []
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())
        for n in names:
            if n.endswith(".xml") or n.endswith(".rels"):
                try:
                    ET.fromstring(z.read(n))
                except ET.ParseError as e:
                    errors.append(f"XML mal formado: {n}: {e}")
        for n in names:
            if not n.endswith(".rels"):
                continue
            base = posixpath.dirname(posixpath.dirname(n))
            for rel in ET.fromstring(z.read(n)).iter(f"{REL_NS}Relationship"):
                if rel.get("TargetMode") == "External":
                    continue
                t = rel.get("Target")
                target = t[1:] if t.startswith("/") else posixpath.normpath(posixpath.join(base, t))
                if target not in names:
                    errors.append(f"Relación rota en {n}: {t}")
        ct = ET.fromstring(z.read("[Content_Types].xml"))
        for o in ct.iter(f"{CT_NS}Override"):
            part = o.get("PartName").lstrip("/")
            if part not in names:
                errors.append(f"Override sin parte: {part}")
    if errors:
        print("\n".join(errors))
        sys.exit(1)
    print("OK")


if __name__ == "__main__":
    main(sys.argv[1])
