// Detección de metadatos de IA.
// Recibe lo que los demás módulos extraen (texto PNG, EXIF, XMP, cajas C2PA, campos de
// documentos…) y devuelve "hallazgos" con el contenido completo para poder auditarlo.
//
// IMPORTANTE: esto solo detecta METADATOS. Las marcas de agua invisibles en los píxeles
// (SynthID, Stable Signature, etc.) no son metadatos y no se detectan ni se eliminan aquí.

import { bytesToLatin1, decodeUtf8, indexOfBytes, truncate } from '../core/utils.js';

/** Herramientas de IA generativa conocidas (para campos Software, Producer, Creator…). */
export const AI_TOOL_RE = new RegExp(
  [
    'stable[\\s_-]?diffusion', 'automatic1111', '\\ba1111\\b', 'sd[\\s_-]?xl', 'comfyui', 'invoke\\s?ai',
    // Patrones acotados para evitar falsos positivos en español ("imagen 3", "se llama"…)
    'fooocus', 'swarmui', 'sd\\.next', 'novel\\s?ai', 'midjourney', 'niji\\s?journey', 'dall[\\s·.\\-]?e',
    'openai', 'chat\\s?gpt', 'gpt-?[345]o?\\b', 'gpt-image', 'openai sora', 'sora\\s?2', 'firefly',
    'google imagen', 'imagen-[234]', 'vertex ai', 'google\\s?(ai|gemini|deepmind)', '\\bgemini\\b',
    'copilot', 'bing image creator', 'leonardo\\.?ai', 'ideogram', 'flux\\.?1', 'flux\\s?(dev|pro|schnell)',
    'black forest labs', 'runway\\s?(ml|gen)', '\\bkling\\b', 'playground\\s?ai', 'nightcafe', 'dreamstudio',
    'stability\\s?ai', 'draw things', 'diffusionbee', 'craiyon', 'claude\\.ai', 'claude\\s?(\\d|opus|sonnet|haiku)',
    'anthropic', '\\bgrok\\b', 'recraft', 'krea\\.ai', 'generative fill', 'relleno generativo', 'magic media',
    'dreamina', 'hailuo', 'deepseek', '\\bqwen', 'perplexity', 'meta ai', 'meta llama',
  ].join('|'),
  'i',
);

/** Valores IPTC DigitalSourceType que indican contenido generado o alterado por IA. */
const DST_AI = {
  trainedAlgorithmicMedia: 'Generado íntegramente por IA',
  compositeWithTrainedAlgorithmicMedia: 'Composición con elementos generados por IA',
  algorithmicMedia: 'Generado algorítmicamente',
  compositeSynthetic: 'Composición sintética',
  algorithmicallyEnhanced: 'Mejorado algorítmicamente',
};

/* ------------------------------------------------------------------ */
/* Parsers de formatos de prompts                                     */
/* ------------------------------------------------------------------ */

/** Formato "parameters" de Automatic1111/Forge/SD.Next. */
export function parseA1111(text) {
  const lines = text.split(/\r?\n/);
  let settingsIdx = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^Steps:\s*\d+/.test(lines[i])) { settingsIdx = i; break; }
  }
  const head = settingsIdx >= 0 ? lines.slice(0, settingsIdx).join('\n') : text;
  const negIdx = head.indexOf('Negative prompt:');
  const prompt = (negIdx >= 0 ? head.slice(0, negIdx) : head).trim();
  const negative = negIdx >= 0 ? head.slice(negIdx + 16).trim() : '';
  const fields = [];
  if (prompt) fields.push(['Prompt', prompt]);
  if (negative) fields.push(['Prompt negativo', negative]);
  if (settingsIdx >= 0) {
    // "Steps: 20, Sampler: Euler a, CFG scale: 7, Seed: 123, Model: x" (con valores entre comillas)
    const settings = lines.slice(settingsIdx).join(' ');
    for (const m of settings.matchAll(/\s*([\w .\-/]+?):\s*("(?:[^"\\]|\\.)*"|[^,]*)(?:,|$)/g)) {
      if (m[1] && m[2] !== undefined && m[2] !== '') fields.push([m[1].trim(), m[2].trim()]);
    }
  }
  return fields;
}

/** ComfyUI: "prompt" es el grafo de ejecución; extraemos los textos de los nodos de texto. */
export function parseComfy(json) {
  const fields = [];
  try {
    const obj = JSON.parse(json);
    const nodes = Array.isArray(obj.nodes) ? obj.nodes : Object.values(obj);
    let n = 0;
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const type = node.class_type || node.type || '';
      if (/CLIPTextEncode|PromptText|TextEncode|Prompt/i.test(type)) {
        const text = node.inputs?.text ?? node.inputs?.text_g ?? (Array.isArray(node.widgets_values) ? node.widgets_values.find((w) => typeof w === 'string') : null);
        if (typeof text === 'string' && text.trim()) fields.push([`Texto (nodo ${type})`, text.trim()]);
      }
      if (/CheckpointLoader|UNETLoader|LoraLoader/i.test(type)) {
        const model = node.inputs?.ckpt_name || node.inputs?.unet_name || node.inputs?.lora_name || node.widgets_values?.[0];
        if (model) fields.push([`Modelo (${type})`, String(model)]);
      }
      if (/KSampler/i.test(type) && node.inputs) {
        const { seed, steps, cfg, sampler_name: sampler } = node.inputs;
        if (seed != null) fields.push(['Semilla', String(seed)]);
        if (steps != null) fields.push(['Pasos', String(steps)]);
        if (cfg != null) fields.push(['CFG', String(cfg)]);
        if (sampler) fields.push(['Sampler', String(sampler)]);
      }
      n++;
    }
    fields.push(['Nodos en el grafo', String(n)]);
  } catch {
    /* JSON no válido: se mostrará el texto en bruto */
  }
  return fields;
}

/** Intenta formatear JSON para lectura; si no es JSON, devuelve el texto tal cual. */
function pretty(text) {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/* ------------------------------------------------------------------ */
/* C2PA / JUMBF                                                       */
/* ------------------------------------------------------------------ */

/**
 * Lectura heurística de un manifiesto C2PA (JUMBF + CBOR) para mostrar el generador.
 * No valida firmas: solo busca cadenas CBOR conocidas.
 */
export function inspectC2pa(bytes) {
  const info = { generator: [], agents: [], sourceTypes: [], actions: [], labels: [] };
  const latin = bytesToLatin1(bytes, 0, Math.min(bytes.length, 4 * 1024 * 1024));
  // Lee una cadena de texto CBOR (tipo mayor 3) en la posición p
  const readCborText = (p) => {
    const b = bytes[p];
    if (b >= 0x60 && b <= 0x77) return decodeUtf8(bytes.subarray(p + 1, p + 1 + (b - 0x60)));
    if (b === 0x78) return decodeUtf8(bytes.subarray(p + 2, p + 2 + bytes[p + 1]));
    if (b === 0x79) return decodeUtf8(bytes.subarray(p + 3, p + 3 + ((bytes[p + 1] << 8) | bytes[p + 2])));
    return null;
  };
  const valuesAfterKey = (key, max = 6) => {
    const out = [];
    let from = 0;
    while (out.length < max) {
      const i = latin.indexOf(key, from);
      if (i < 0) break;
      from = i + key.length;
      // Valor directo o, en claim_generator_info, el campo "name" del mapa siguiente
      let v = readCborText(from);
      if (!v) {
        const n = latin.indexOf('name', from);
        if (n > 0 && n - from < 16) v = readCborText(n + 4);
      }
      if (v && /^[\x20-\x7e -￿]{2,200}$/.test(v)) out.push(v);
    }
    return [...new Set(out)];
  };
  info.generator = [...valuesAfterKey('claim_generator_info'), ...valuesAfterKey('claim_generator')];
  info.generator = [...new Set(info.generator)];
  info.agents = valuesAfterKey('softwareAgent');
  info.actions = [...new Set((latin.match(/c2pa\.(created|edited|opened|placed|converted|color_adjustments|resized|cropped|drawing|filtered|orientation|published|transcoded)/g) || []))];
  for (const m of latin.matchAll(/digitalsourcetype\/(\w+)/gi)) info.sourceTypes.push(m[1]);
  info.sourceTypes = [...new Set(info.sourceTypes)];
  for (const m of latin.matchAll(/urn:(?:uuid|c2pa):[0-9a-f-]{20,}/gi)) info.labels.push(m[0]);
  info.labels = [...new Set(info.labels)].slice(0, 3);
  return info;
}

/** ¿Contiene una caja JUMBF con etiqueta c2pa? */
export function looksLikeC2pa(bytes) {
  return indexOfBytes(bytes, [0x6a, 0x75, 0x6d, 0x62]) >= 0 && indexOfBytes(bytes, [0x63, 0x32, 0x70, 0x61]) >= 0;
}

/* ------------------------------------------------------------------ */
/* Detección principal                                                */
/* ------------------------------------------------------------------ */

let seq = 0;
const finding = (o) => ({ id: `ai${++seq}`, ...o });

/**
 * @param {object} src
 * @param {Array<{keyword:string,text:string,chunk:string}>} [src.pngText]
 * @param {Array<{tag:string,value:string}>} [src.exifFields]
 * @param {string|null} [src.xmp]
 * @param {Array<{where:string,bytes:Uint8Array}>} [src.c2pa]
 * @param {Array<{label:string,value:string,where:string}>} [src.docFields]
 * @param {Array<string>} [src.comments]
 * @param {Array<{where:string,note:string}>} [src.rawMarkers]
 */
export function detectAI(src) {
  const out = [];
  const texts = src.pngText || [];
  const byKey = (k) => texts.find((t) => t.keyword.toLowerCase() === k.toLowerCase());
  const software = byKey('Software')?.text || '';
  const used = new Set();

  for (const t of texts) {
    const key = t.keyword;
    const where = `PNG ${t.chunk} «${key}»`;
    const lower = key.toLowerCase();
    let f = null;
    if (lower === 'parameters') {
      const isJson = t.text.trim().startsWith('{');
      f = finding({
        kind: 'prompt', tool: isJson && /fooocus/i.test(t.text) ? 'Fooocus' : 'Stable Diffusion (Automatic1111 / Forge / SD.Next)',
        title: 'Prompt y parámetros de generación', where, content: isJson ? pretty(t.text) : t.text,
        fields: isJson ? [] : parseA1111(t.text),
      });
    } else if (lower === 'prompt' && t.text.trim().startsWith('{')) {
      f = finding({ kind: 'prompt', tool: 'ComfyUI', title: 'Grafo de ejecución con prompt', where, content: pretty(t.text), fields: parseComfy(t.text) });
    } else if (lower === 'workflow' && t.text.trim().startsWith('{')) {
      f = finding({ kind: 'workflow', tool: 'ComfyUI', title: 'Flujo de trabajo completo (workflow)', where, content: pretty(t.text), fields: parseComfy(t.text) });
    } else if (/^(invokeai_metadata|invokeai_graph|sd-metadata|dream)$/i.test(key)) {
      f = finding({ kind: 'prompt', tool: 'InvokeAI', title: 'Metadatos de generación', where, content: pretty(t.text) });
    } else if (lower === 'sui_image_params') {
      f = finding({ kind: 'prompt', tool: 'SwarmUI', title: 'Parámetros de generación', where, content: pretty(t.text) });
    } else if (lower === 'comment' && /novelai/i.test(software + t.text)) {
      let fields = [];
      try {
        const j = JSON.parse(t.text);
        fields = Object.entries(j).filter(([, v]) => typeof v !== 'object').map(([k, v]) => [k, String(v)]);
      } catch { /* texto plano */ }
      f = finding({ kind: 'prompt', tool: 'NovelAI', title: 'Parámetros de generación', where, content: pretty(t.text), fields });
    } else if (lower === 'description' && /novelai/i.test(software)) {
      f = finding({ kind: 'prompt', tool: 'NovelAI', title: 'Prompt', where, content: t.text, fields: [['Prompt', t.text]] });
    } else if (/^(description|title|comment)$/i.test(key) && /(--ar\s|--v\s|--niji|--style\s|Job ID:)/i.test(t.text)) {
      f = finding({ kind: 'prompt', tool: 'Midjourney', title: 'Prompt de Midjourney', where, content: t.text, fields: [['Prompt', t.text]] });
    } else if (/Steps:\s*\d+.*Sampler:/s.test(t.text)) {
      f = finding({ kind: 'prompt', tool: 'Stable Diffusion', title: 'Prompt y parámetros', where, content: t.text, fields: parseA1111(t.text) });
    } else if (AI_TOOL_RE.test(t.text) || AI_TOOL_RE.test(key)) {
      const m = AI_TOOL_RE.exec(`${key} ${t.text}`);
      f = finding({ kind: 'software', tool: m ? m[0] : 'IA', title: `Texto que menciona una herramienta de IA`, where, content: t.text });
    }
    if (f) { out.push(f); used.add(t); }
  }

  // EXIF / IPTC: Software, ImageDescription, UserComment, Artist…
  for (const { tag, value } of src.exifFields || []) {
    if (!value) continue;
    if (/Steps:\s*\d+.*Sampler:/s.test(value)) {
      out.push(finding({ kind: 'prompt', tool: 'Stable Diffusion (A1111)', title: 'Prompt y parámetros en EXIF', where: `EXIF ${tag}`, content: value, fields: parseA1111(value) }));
    } else if (/(--ar\s|--v\s|--niji|Job ID:)/i.test(value)) {
      out.push(finding({ kind: 'prompt', tool: 'Midjourney', title: 'Prompt de Midjourney', where: `EXIF ${tag}`, content: value, fields: [['Prompt', value]] }));
    } else if (AI_TOOL_RE.test(value)) {
      out.push(finding({ kind: 'software', tool: AI_TOOL_RE.exec(value)[0], title: `Campo «${tag}» menciona una herramienta de IA`, where: tag.startsWith('IPTC') ? 'IPTC' : 'EXIF', content: value }));
    }
  }

  // XMP: DigitalSourceType, CreatorTool, descripción con prompt, referencias C2PA
  if (src.xmp) {
    const x = src.xmp;
    const dst = [...x.matchAll(/digitalsourcetype\/(\w+)/gi)].map((m) => m[1]);
    for (const v of new Set(dst)) {
      if (DST_AI[v]) {
        out.push(finding({ kind: 'dst', tool: 'IPTC', title: `DigitalSourceType: ${v}`, where: 'XMP (Iptc4xmpExt)', content: `http://cv.iptc.org/newscodes/digitalsourcetype/${v}\n${DST_AI[v]}` }));
      }
    }
    const tool = /CreatorTool(?:="|>)([^"<]+)/.exec(x)?.[1];
    if (tool && AI_TOOL_RE.test(tool)) {
      out.push(finding({ kind: 'software', tool, title: 'Herramienta de creación de IA (XMP)', where: 'XMP xmp:CreatorTool', content: tool }));
    }
    const agents = [...x.matchAll(/softwareAgent(?:="|>)([^"<]+)/g)].map((m) => m[1]).filter((a) => AI_TOOL_RE.test(a));
    for (const a of new Set(agents)) out.push(finding({ kind: 'software', tool: a, title: 'Historial de edición con herramienta de IA', where: 'XMP xmpMM:History', content: a }));
    if (/c2pa|contentauth|xmlns:cai/i.test(x)) {
      out.push(finding({ kind: 'c2pa', tool: 'C2PA', title: 'Referencia a Content Credentials en XMP', where: 'XMP', content: truncate(x.match(/[^\n]*(c2pa|contentauth)[^\n]*/i)?.[0] || 'Referencia C2PA', 600) }));
    }
    const desc = /<dc:description>[\s\S]*?<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/.exec(x)?.[1];
    if (desc && /(--ar\s|--v\s|--niji|Job ID:)/i.test(desc)) {
      out.push(finding({ kind: 'prompt', tool: 'Midjourney', title: 'Prompt en la descripción XMP', where: 'XMP dc:description', content: desc, fields: [['Prompt', desc]] }));
    }
    if (/xmlns:(sd|comfy|invokeai)=/i.test(x) || /Steps:\s*\d+.*Sampler:/s.test(x)) {
      out.push(finding({ kind: 'prompt', tool: 'Stable Diffusion', title: 'Parámetros de generación en XMP', where: 'XMP', content: truncate(x, 4000) }));
    }
  }

  // Cajas C2PA / JUMBF
  for (const c of src.c2pa || []) {
    const info = inspectC2pa(c.bytes);
    const lines = [];
    if (info.generator.length) lines.push(`Generador: ${info.generator.join(' · ')}`);
    if (info.agents.length) lines.push(`Agente de software: ${info.agents.join(' · ')}`);
    if (info.sourceTypes.length) lines.push(`DigitalSourceType: ${info.sourceTypes.join(', ')}`);
    if (info.actions.length) lines.push(`Acciones: ${info.actions.join(', ')}`);
    if (info.labels.length) lines.push(`Manifiesto: ${info.labels.join(', ')}`);
    lines.push(`Tamaño del manifiesto: ${c.bytes.length.toLocaleString('es-ES')} bytes`);
    const tool = [...info.generator, ...info.agents].find((g) => AI_TOOL_RE.test(g)) || info.generator[0] || 'C2PA';
    out.push(finding({ kind: 'c2pa', tool, title: 'Credenciales de contenido (C2PA / JUMBF)', where: c.where, content: lines.join('\n') }));
  }

  // Campos de documentos (PDF Producer/Creator, Office Application…)
  for (const d of src.docFields || []) {
    if (d.value && AI_TOOL_RE.test(d.value)) {
      out.push(finding({ kind: 'software', tool: AI_TOOL_RE.exec(d.value)[0], title: `${d.label} indica una herramienta de IA`, where: d.where, content: d.value }));
    }
  }

  // Comentarios (JPEG COM, GIF) que mencionan IA
  for (const c of src.comments || []) {
    if (AI_TOOL_RE.test(c) || /Steps:\s*\d+.*Sampler:/s.test(c)) {
      out.push(finding({ kind: 'software', tool: AI_TOOL_RE.exec(c)?.[0] || 'IA', title: 'Comentario incrustado relacionado con IA', where: 'Comentario', content: c }));
    }
  }

  for (const r of src.rawMarkers || []) {
    out.push(finding({ kind: 'c2pa', tool: 'C2PA', title: 'Posible manifiesto C2PA', where: r.where, content: r.note }));
  }

  return out;
}

/** Etiqueta visible del tipo de hallazgo. */
export const AI_KIND_LABEL = {
  prompt: 'Prompt / parámetros',
  workflow: 'Workflow',
  c2pa: 'C2PA',
  dst: 'Origen digital IA',
  software: 'Software IA',
};
