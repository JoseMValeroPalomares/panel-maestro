# La red: dos convoluciones, dos GRU bidireccionales y CTC (333 002 parámetros). static/js/escritura.js la repite a mano
import torch
import torch.nn as nn


class Red(nn.Module):
    def __init__(s, ncl, h=96):
        super().__init__()
        s.c1 = nn.Conv1d(9, 64, 5, padding=2)
        s.c2 = nn.Conv1d(64, 96, 5, stride=2, padding=2)
        s.g1 = nn.GRU(96, h, batch_first=True, bidirectional=True)
        s.g2 = nn.GRU(2 * h, h, batch_first=True, bidirectional=True)
        s.d = nn.Dropout(0.15)
        s.o = nn.Linear(2 * h, ncl)

    def forward(s, x, n):
        x = x.transpose(1, 2)
        x = torch.relu(s.c1(x))
        x = torch.relu(s.c2(x)).transpose(1, 2)
        n = (n + 1) // 2
        m = (torch.arange(x.shape[1])[None] < n[:, None]).float().to(x.device)[..., None]
        x = x * m
        P = lambda t: nn.utils.rnn.pack_padded_sequence(t, n, batch_first=True, enforce_sorted=False)
        U = lambda t: nn.utils.rnn.pad_packed_sequence(t, batch_first=True)[0]
        x = s.d(U(s.g1(P(s.d(x)))[0]))
        x = s.d(U(s.g2(P(x))[0]))
        return s.o(x), n
