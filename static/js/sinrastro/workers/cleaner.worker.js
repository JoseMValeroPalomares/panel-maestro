// Web Worker de limpieza: analiza y limpia imágenes, PDF y Office fuera del hilo principal,
// y genera el ZIP de "Descargar todo". Nunca hace peticiones de red.

import JSZip from '../../../vendor/jszip/jszip.mjs';
import { analyze, clean } from '../core/processor.js';
import { toErrorPayload } from '../core/errors.js';
import { ZIP_DATE } from '../modules/office.js';

async function makeZip(entries) {
  const zip = new JSZip();
  for (const { name, blob } of entries) zip.file(name, blob, { date: ZIP_DATE, binary: true });
  // Las imágenes/ZIP ya están comprimidos: STORE es más rápido y casi igual de pequeño
  return zip.generateAsync({ type: 'blob', compression: 'STORE', comment: '' });
}

self.addEventListener('message', async (ev) => {
  const { id, op, file, options, mode, before, entries } = ev.data;
  try {
    if (op === 'analyze') {
      self.postMessage({ id, ok: true, result: await analyze(file, options) });
    } else if (op === 'clean') {
      const result = await clean(file, options, mode, before);
      // Transferimos el buffer (sin copia) al hilo principal
      self.postMessage({ id, ok: true, result }, [result.bytes.buffer]);
    } else if (op === 'zip') {
      self.postMessage({ id, ok: true, result: await makeZip(entries) });
    } else {
      throw new Error(`Operación desconocida: ${op}`);
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: toErrorPayload(err) });
  }
});
