# Diccionario del lector: python lexico.py palabras.txt 32000 [x]   (x = añade vocabulario.txt)
import sys

import datos

L = datos.Lexico()
n = int(sys.argv[2])
sueltas = set("aeyouñ")
p = [w for w in L.p if len(w) > 1 or w in sueltas][:n]
extra = open("vocabulario.txt", encoding="utf-8").read().split() if len(sys.argv) > 3 else []
ya = set(p)
mas = [w for w in extra if w not in ya]
p[4000:4000] = mas
open(sys.argv[1], "w", encoding="utf-8").write("\n".join(dict.fromkeys(p)) + "\n")
print(len(p), "palabras,", len(mas), "añadidas")
