# python entrenar.py dev 30000 → red_dev.pt (deja fuera a 8 personas). Unos 25 min en una RTX 3050
import random
import sys
import time

import datos
import torch
from red import Red

torch.set_num_threads(4)
DEV = "cuda"
W = datos.leer()
todos = sorted(W)
random.Random(7).shuffle(todos)
FUERA, DENTRO = todos[:8], todos[8:]
modo = sys.argv[1]
pasos = int(sys.argv[2])
ini = sys.argv[3] if len(sys.argv) > 3 else None
quienes = DENTRO if modo == "dev" else todos
lex = datos.Lexico()


class DS(torch.utils.data.IterableDataset):
    def __iter__(s):
        w = torch.utils.data.get_worker_info()
        r = random.Random(time.time_ns() ^ (w.id * 7919))
        sub = {k: W[k] for k in quienes}
        while True:
            # cubos por largo, para no rellenar de más
            L = []
            while len(L) < 48 * 8:
                f, y = datos.muestra(sub, quienes, lex, r)
                if len(f) < 900 and (len(f) + 1) // 2 > len(y):
                    L.append((f, y))
            L.sort(key=lambda t: len(t[0]))
            B = [L[i : i + 48] for i in range(0, len(L), 48)]
            r.shuffle(B)
            for b in B:
                yield juntar(b)


def juntar(b):
    n = torch.tensor([len(f) for f, _ in b])
    x = torch.zeros(len(b), int(n.max()), 9)
    for i, (f, _) in enumerate(b):
        x[i, : len(f)] = torch.from_numpy(f)
    return x, n, torch.tensor([c for _, y in b for c in y]), torch.tensor([len(y) for _, y in b])


def lev(a, b):
    p = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        q = [i]
        for j, y in enumerate(b, 1):
            q.append(min(p[j] + 1, q[-1] + 1, p[j - 1] + (x != y)))
        p = q
    return p[-1]


if __name__ == "__main__":
    r = random.Random(123)
    sub = {k: W[k] for k in FUERA}
    V = []
    while len(V) < 480:
        f, y = datos.muestra(sub, FUERA, lex, r)
        V.append((f, y))
    m = Red(datos.NCL).to(DEV)
    if ini:
        m.load_state_dict(torch.load(ini))
    print(sum(p.numel() for p in m.parameters()), "parámetros", flush=True)
    op = torch.optim.AdamW(m.parameters(), lr=2e-3, weight_decay=1e-3)
    pico = 2e-3 if not ini else 8e-4
    sch = torch.optim.lr_scheduler.OneCycleLR(op, pico, total_steps=pasos, pct_start=0.08, final_div_factor=200)
    ctc = torch.nn.CTCLoss(zero_infinity=True)
    dl = iter(torch.utils.data.DataLoader(DS(), batch_size=None, num_workers=14, prefetch_factor=6))
    t0 = time.time()
    ac = 0
    for k in range(1, pasos + 1):
        x, n, y, ny = next(dl)
        o, n2 = m(x.to(DEV), n)
        l = ctc(o.log_softmax(-1).transpose(0, 1), y.to(DEV), n2.to(DEV), ny.to(DEV))
        op.zero_grad()
        l.backward()
        torch.nn.utils.clip_grad_norm_(m.parameters(), 2.0)
        op.step()
        sch.step()
        ac += l.item()
        if k % 200 == 0:
            print(k, f"{ac / 200:.3f}", f"{time.time() - t0:.0f}s", flush=True)
            ac = 0
        if k % 1000 == 0 or k == pasos:
            m.eval()
            e = tot = ok = 0
            with torch.no_grad():
                for i in range(0, len(V), 48):
                    x, n, _, _ = juntar(V[i : i + 48])
                    o, n2 = m(x.to(DEV), n)
                    a = o.argmax(-1).cpu()
                    for j, (_, y) in enumerate(V[i : i + 48]):
                        g, pr = [], 0
                        for c in a[j, : n2[j]].tolist():
                            if c != pr and c:
                                g.append(c)
                            pr = c
                        d = lev(g, y)
                        e += d
                        tot += len(y)
                        ok += d == 0
            m.train()
            torch.save(m.state_dict(), f"red_{modo}.pt")
            print("  VAL cer", f"{e / tot:.4f}", "líneas exactas", f"{ok / len(V):.3f}", flush=True)
