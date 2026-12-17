# Lector de escritura del lápiz perfecto

Con esto se hicieron `static/modelos/escritura.bin` y `palabras.txt`. No hace falta para usar el panel: solo para volver a entrenar.

```bash
python -m venv .venv && .venv/bin/pip install torch numpy       # unos 3,5 GB; bórralo al acabar
# En datos/: ujipenchars2.txt (https://archive.ics.uci.edu/dataset/177) y es_50k.txt (https://github.com/hermitdave/FrequencyWords)
python entrenar.py dev 30000                  # red_dev.pt; aparta a 8 personas para medir
python lexico.py palabras.txt 32000 x         # diccionario + vocabulario.txt
python naturales.py                           # ajuste.json y prueba.json: 4 personas cada uno, sin frases en común
python exportar.py red_dev.pt escritura.bin
node medir.mjs escritura.bin ajuste.json      # elegir PESO
node medir.mjs escritura.bin prueba.json && node calibrar.mjs   # CONF y la medida de verdad
```

Reglas: `PESO`, `CONF` y el umbral se eligen mirando **solo** `ajuste.json`; `prueba.json` es para la cifra final. `rasgos` de
`datos.py` y de `static/js/escritura.js` son la misma cuenta: si cambia una, cambia la otra y hay que reentrenar.
