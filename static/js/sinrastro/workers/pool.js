// Pool de Web Workers con cola. Reparte el trabajo entre varios workers para procesar
// archivos en paralelo sin bloquear la interfaz. Si los workers no están disponibles,
// o una tarea necesita el DOM (p. ej. decodificar HEIC en Safari), se ejecuta en el hilo principal.

import { ErrorCode } from '../core/errors.js';

const SIZE = Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));

let workers = null;
const queue = [];
const pending = new Map();
let nextId = 1;

function spawn() {
  const w = new Worker(new URL('./cleaner.worker.js', import.meta.url), { type: 'module' });
  w.busy = false;
  w.addEventListener('message', (ev) => {
    const { id, ok, result, error } = ev.data;
    const task = pending.get(id);
    pending.delete(id);
    w.busy = false;
    if (task) (ok ? task.resolve(result) : task.reject(Object.assign(new Error(error.message), { code: error.code })));
    pump();
  });
  w.addEventListener('error', (ev) => {
    // Error fatal del worker: rechazamos su tarea y lo sustituimos
    ev.preventDefault();
    for (const [id, task] of pending) {
      if (task.worker === w) {
        pending.delete(id);
        task.reject(Object.assign(new Error('El proceso de limpieza falló (posible falta de memoria).'), { code: ErrorCode.INTERNAL }));
      }
    }
    workers[workers.indexOf(w)] = spawn();
    w.terminate();
    pump();
  });
  return w;
}

function init() {
  if (workers) return workers;
  try {
    workers = Array.from({ length: SIZE }, spawn);
  } catch {
    workers = []; // sin workers: todo irá al hilo principal
  }
  return workers;
}

function pump() {
  while (queue.length) {
    const w = workers.find((x) => !x.busy);
    if (!w) return;
    const task = queue.shift();
    w.busy = true;
    task.worker = w;
    pending.set(task.id, task);
    w.postMessage(task.msg);
  }
}

/** Fallback: ejecuta la operación en el hilo principal. */
async function runMain(msg) {
  const { analyze, clean } = await import('../core/processor.js');
  if (msg.op === 'analyze') return analyze(msg.file, msg.options);
  if (msg.op === 'clean') return clean(msg.file, msg.options, msg.mode, msg.before);
  throw new Error('Operación no disponible en el hilo principal.');
}

function run(msg) {
  init();
  if (!workers.length) return runMain(msg);
  return new Promise((resolve, reject) => {
    const id = nextId++;
    queue.push({ id, msg: { ...msg, id }, resolve, reject });
    pump();
  }).catch((err) => {
    if (err.code === ErrorCode.NEEDS_MAIN_THREAD || (err.code === ErrorCode.DECODE && msg.op === 'clean')) return runMain(msg);
    throw err;
  });
}

export const analyzeInWorker = (file, options) => run({ op: 'analyze', file, options });
export const cleanInWorker = (file, options, mode, before) => run({ op: 'clean', file, options, mode, before });
export const zipInWorker = (entries) => run({ op: 'zip', entries });
