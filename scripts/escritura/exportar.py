# Pesos de PyTorch → archivo de enteros de 8 bits que lee static/js/escritura.js: python exportar.py red_dev.pt escritura.bin
import json
import struct
import sys

import datos
import numpy as np
import torch

sd = torch.load(sys.argv[1], map_location="cpu")
out = sys.argv[2]
cab, cuerpo = [], b""
for k, t in sd.items():
    a = t.float().numpy()
    f = a.shape[0]
    a = a.reshape(f, -1)
    e = np.maximum(np.abs(a).max(1), 1e-9) / 127
    cab.append([k, f, a.shape[1]])
    cuerpo += e.astype("<f4").tobytes() + np.clip(np.round(a / e[:, None]), -127, 127).astype(np.int8).tobytes()
h = json.dumps({"letras": datos.CHARS, "tensores": cab}, ensure_ascii=False).encode()
open(out, "wb").write(struct.pack("<I", len(h)) + h + cuerpo)
print(len(h) + len(cuerpo) + 4, "bytes")
