// Errores tipados que viajan entre el worker y la interfaz.
// El código permite a la UI mostrar mensajes claros y decidir reintentos.

export const ErrorCode = Object.freeze({
  UNSUPPORTED: 'UNSUPPORTED', // formato no soportado
  TOO_LARGE: 'TOO_LARGE', // supera el límite configurado
  CORRUPT: 'CORRUPT', // archivo dañado o no válido
  ENCRYPTED: 'ENCRYPTED', // PDF/Office protegido con contraseña
  DECODE: 'DECODE', // el navegador no sabe decodificar la imagen
  NEEDS_MAIN_THREAD: 'NEEDS_MAIN_THREAD', // el worker no puede; reintentar en el hilo principal
  INTERNAL: 'INTERNAL', // error inesperado
});

export class CleanError extends Error {
  constructor(code, message, cause) {
    super(message);
    this.name = 'CleanError';
    this.code = code;
    if (cause) this.cause = cause;
  }
}

/** Convierte cualquier excepción en un objeto serializable { code, message }. */
export function toErrorPayload(err) {
  if (err instanceof CleanError || (err && err.code && ErrorCode[err.code])) {
    return { code: err.code, message: err.message };
  }
  const msg = err && err.message ? err.message : String(err);
  // Errores típicos de librerías que en realidad indican archivo dañado
  if (/invalid|corrupt|unexpected|end of data|signature|parse|offset|bad/i.test(msg)) {
    return { code: ErrorCode.CORRUPT, message: `El archivo parece dañado o no es válido (${msg}).` };
  }
  return { code: ErrorCode.INTERNAL, message: `Error inesperado: ${msg}` };
}
