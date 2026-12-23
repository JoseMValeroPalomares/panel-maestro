// SinRastro (static/js/sinrastro/): el núcleo que limpia imágenes, PDF y Office, portado de ~/Projects/nometadatos
// (sus tests de vitest, aquí con node:test). Los archivos de prueba están en tests/fixtures/sinrastro/ (inventados).
// El modo Canvas no se puede probar en Node; con exiftool instalado se verifica además el resultado con él.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import JSZip from '../../static/vendor/jszip/jszip.mjs';
import {
  parseGif, parseJpeg, parsePng, parseWebp, stripGif, stripJpeg, stripPng, stripWebp,
} from '../../static/js/sinrastro/core/containers.js';
import { detectFormat } from '../../static/js/sinrastro/core/formats.js';
import { analyze, clean } from '../../static/js/sinrastro/core/processor.js';
import { parseA1111 } from '../../static/js/sinrastro/modules/ai.js';

const AQUI = fileURLToPath(new URL('.', import.meta.url));
const FIX = join(AQUI, '..', 'fixtures', 'sinrastro');
const OUT = mkdtempSync(join(tmpdir(), 'sinrastro-'));
const OOXML = join(AQUI, 'check_ooxml.py');
const hay = (bin) => { try { execFileSync('which', [bin], { stdio: 'pipe' }); return true; } catch { return false; } };
const hasExiftool = hay('exiftool');

const load = (name) => new Uint8Array(readFileSync(join(FIX, name)));
const asFile = (name) => new File([readFileSync(join(FIX, name))], name);
const cerca = (a, b, dec) => assert.ok(Math.abs(a - b) < 10 ** -dec / 2, `${a} ≉ ${b}`);

const OPTS = {
  maxSizeMB: 250, imageMethod: 'lossless', quality: 0.95, respectOrientation: true, keepIcc: false,
  removeComments: true, acceptRevisions: false, cleanEmbeddedImages: true,
};

function exifTags(path) {
  const json = JSON.parse(execFileSync('exiftool', ['-j', '-G1', '-a', '-u', path], { encoding: 'utf8' }))[0];
  return Object.keys(json).filter((k) => !/^(SourceFile|ExifTool:|System:|File:|Composite:|PNG:|PNG-pHYs:|JFIF:|RIFF:|GIF:|PDF:Linearized|PDF:PDFVersion|PDF:PageCount|ZIP:|XML:|QuickTime:)/.test(k));
}

async function cleanToDisk(name, opts = OPTS, mode = 'general') {
  const file = asFile(name);
  const { analysis } = await analyze(file, opts);
  const res = await clean(file, opts, mode, analysis);
  const path = join(OUT, res.name);
  writeFileSync(path, res.bytes);
  return { analysis, res, path };
}
const ooxmlOk = (path) => execFileSync('python3', ['-I', OOXML, path], { encoding: 'utf8' }).trim() === 'OK';
const rechaza = async (p, code) => { await assert.rejects(p, (e) => e.code === code); };

describe('detección de formato', () => {
  it('reconoce por contenido y no por extensión', () => {
    assert.equal(detectFormat(load('foto_gps.jpg').subarray(0, 64), 'engaño.png').format, 'jpeg');
    assert.equal(detectFormat(load('ia_comfyui.png').subarray(0, 64), 'x').format, 'png');
    assert.equal(detectFormat(load('informe.docx').subarray(0, 64), 'informe.docx').kind, 'office');
    assert.equal(detectFormat(load('documento.pdf').subarray(0, 64), 'a').kind, 'pdf');
    assert.equal(detectFormat(load('notas.txt').subarray(0, 64), 'notas.txt').kind, 'unsupported');
    assert.equal(detectFormat(load('video.mp4').subarray(0, 64), 'video.mp4').kind, 'media');
    assert.equal(detectFormat(load('audio.mp3').subarray(0, 64), 'audio.mp3').kind, 'media');
  });
});

describe('contenedores binarios (modo sin pérdida)', () => {
  it('JPEG: elimina APPn/COM y lo que hay tras EOI, conserva la imagen', () => {
    const out = stripJpeg(load('foto_gps.jpg'));
    const markers = parseJpeg(out).segments.map((s) => s.marker);
    for (const m of [0xe1, 0xed, 0xfe]) assert.ok(!markers.includes(m));
    assert.equal(markers.at(-1), 0xd9);
    assert.equal(out[out.length - 2], 0xff);
    assert.equal(out[out.length - 1], 0xd9);
  });

  it('JPEG: conserva solo la orientación cuando se pide', () => {
    const app1 = parseJpeg(stripJpeg(load('foto_gps.jpg'), { orientation: 6 })).segments.filter((s) => s.marker === 0xe1);
    assert.equal(app1.length, 1);
    assert.equal(app1[0].end - app1[0].offset, 36);  // FFE1 + longitud(34)
  });

  it('PNG: elimina chunks de texto, eXIf, tIME', () => {
    const tipos = parsePng(stripPng(load('ia_automatic1111.png'))).chunks.map((c) => c.type);
    for (const t of ['tEXt', 'iTXt', 'zTXt', 'eXIf', 'tIME']) assert.ok(!tipos.includes(t), t);
  });

  it('WebP: elimina EXIF/XMP y corrige flags y tamaño RIFF', () => {
    const out = stripWebp(load('foto.webp'));
    assert.deepEqual(parseWebp(out).chunks.map((c) => c.type), ['VP8X', 'VP8 ']);
    assert.equal(out[20] & 0x0c, 0);
    assert.equal(new DataView(out.buffer).getUint32(4, true), out.length - 8);
  });

  it('GIF: elimina comentario y XMP, conserva los fotogramas', () => {
    const src = load('animado.gif');
    const p = parseGif(stripGif(src));
    assert.equal(p.blocks.some((b) => b.label === 0xfe), false);
    assert.equal(p.blocks.some((b) => b.app && b.app.startsWith('XMP')), false);
    assert.equal(p.frames, parseGif(src).frames);
  });
});

describe('análisis de metadatos', () => {
  it('detecta GPS, autor y número de serie en la foto', async () => {
    const { analysis } = await analyze(asFile('foto_gps.jpg'), OPTS);
    cerca(analysis.gps.lat, 40.4168, 3);
    cerca(analysis.gps.lon, -3.7038, 3);
    assert.equal(analysis.flags.gps, true);
    assert.equal(analysis.flags.personal, true);
    const labels = analysis.items.map((i) => i.label);
    for (const l of ['Fabricante', 'Autor', 'Nº de serie', 'Miniatura incrustada', 'Autor (XMP)']) assert.ok(labels.includes(l), l);
    assert.equal(analysis.orientation, 6);
  });

  it('detecta GPS en WebP', async () => {
    const { analysis } = await analyze(asFile('foto.webp'), OPTS);
    cerca(analysis.gps.lat, 41.3874, 3);
  });
});

describe('detección de IA', () => {
  const casos = [
    ['ia_automatic1111.png', /Automatic1111/, 'prompt'],
    ['ia_automatic1111.jpg', /A1111/, 'prompt'],
    ['ia_comfyui.png', /ComfyUI/, 'workflow'],
    ['ia_novelai.png', /NovelAI/, 'prompt'],
    ['ia_midjourney.png', /Midjourney/, 'prompt'],
    ['ia_c2pa.jpg', /ChatGPT|DALL/, 'c2pa'],
    ['ia_informe.pdf', /ChatGPT|openai/i, 'software'],
    ['informe.docx', /ChatGPT/, 'software'],
  ];
  for (const [name, tool, kind] of casos) {
    it(`${name}: ${tool}`, async () => {
      const { analysis } = await analyze(asFile(name), OPTS);
      assert.ok(analysis.ai.some((f) => tool.test(f.tool) && (f.kind === kind || kind === 'prompt')));
    });
  }

  it('DigitalSourceType trainedAlgorithmicMedia y C2PA con generador', async () => {
    const { analysis } = await analyze(asFile('ia_c2pa.jpg'), OPTS);
    assert.ok(analysis.ai.some((f) => f.kind === 'dst' && /trainedAlgorithmicMedia/.test(f.title)));
    const c2pa = analysis.ai.find((f) => f.kind === 'c2pa' && f.where.includes('APP11'));
    assert.match(c2pa.content, /ChatGPT/);
    assert.match(c2pa.content, /DALL·E 3/);
  });

  it('parsea el formato "parameters" de A1111', () => {
    const f = Object.fromEntries(parseA1111('gato\nNegative prompt: feo\nSteps: 20, Sampler: Euler a, CFG scale: 7, Seed: 1'));
    assert.equal(f.Prompt, 'gato');
    assert.equal(f['Prompt negativo'], 'feo');
    assert.equal(f.Seed, '1');
    assert.equal(f.Sampler, 'Euler a');
  });

  it('no da falsos positivos en una foto normal', async () => {
    const { analysis } = await analyze(asFile('foto_gps.jpg'), OPTS);
    assert.equal(analysis.ai.length, 0);
  });

  it('tras la limpieza IA no queda ningún hallazgo', async () => {
    for (const name of ['ia_automatic1111.png', 'ia_comfyui.png', 'ia_novelai.png', 'ia_midjourney.png', 'ia_c2pa.jpg', 'ia_automatic1111.jpg']) {
      const { res } = await cleanToDisk(name, OPTS, 'ai');
      assert.equal(res.after.ai.length, 0, name);
    }
  });
});

describe('limpieza completa', () => {
  for (const name of ['foto_gps.jpg', 'foto.webp', 'animado.gif', 'ia_automatic1111.png', 'ia_comfyui.png', 'ia_c2pa.jpg']) {
    it(`${name} queda sin metadatos (según el propio análisis${hasExiftool ? ' y exiftool' : ''})`, async () => {
      const { path, res } = await cleanToDisk(name);
      assert.equal(res.after.flags.gps, false);
      assert.equal(res.after.items.filter((i) => i.sensitive).length, 0);
      if (hasExiftool) {
        const tags = exifTags(path).filter((t) => !/Orientation$/.test(t) && !/ExifByteOrder/.test(t));
        assert.deepEqual(tags, [], `${name}: ${tags.join(', ')}`);
      }
    });
  }

  it('PDF: sin autor ni revisiones antiguas, y sigue siendo válido (pdfinfo)', async () => {
    const { path, res, analysis } = await cleanToDisk('documento.pdf');
    assert.ok(analysis.items.some((i) => i.label === 'Autor'));
    assert.ok(!Buffer.from(res.bytes).toString('latin1').includes('Autor de una revisión antigua'));
    assert.deepEqual(res.after.items.filter((i) => i.sensitive), []);
    if (hay('pdfinfo')) execFileSync('pdfinfo', [path], { stdio: 'pipe' });
  });

  it('DOCX: propiedades vacías, sin custom/comentarios/miniatura, autores anónimos, imagen limpia', async () => {
    const { res, path } = await cleanToDisk('informe.docx');
    const zip = await JSZip.loadAsync(res.bytes);
    assert.doesNotMatch(await zip.file('docProps/core.xml').async('string'), /Ana|Luis/);
    assert.doesNotMatch(await zip.file('docProps/app.xml').async('string'), /Consultora|Marta/);
    for (const f of ['docProps/custom.xml', 'docProps/thumbnail.jpeg', 'word/comments.xml', 'word/people.xml']) assert.equal(zip.file(f), null, f);
    assert.doesNotMatch(await zip.file('word/document.xml').async('string'), /Luis Martín|w:rsid|w:date|commentReference/);
    assert.doesNotMatch(await zip.file('word/settings.xml').async('string'), /w:rsids/);
    assert.doesNotMatch(await zip.file('word/_rels/settings.xml.rels').async('string'), /AnaPerez/);
    assert.doesNotMatch(await zip.file('_rels/.rels').async('string'), /custom|thumbnail/);
    const img = await zip.file('word/media/image1.jpeg').async('uint8array');
    assert.equal(parseJpeg(img).segments.some((s) => s.marker === 0xe1), false);
    for (const f of Object.values(zip.files)) assert.equal(f.date.getFullYear(), 1980);
    assert.ok(ooxmlOk(path));
    assert.equal(res.after.ai.length, 0);
  });

  it('DOCX: aceptar revisiones elimina el texto borrado y conserva el insertado', async () => {
    const { res } = await cleanToDisk('informe.docx', { ...OPTS, acceptRevisions: true });
    const doc = await (await JSZip.loadAsync(res.bytes)).file('word/document.xml').async('string');
    assert.doesNotMatch(doc, /Texto borrado|<w:ins|<w:del/);
    assert.match(doc, /Texto añadido por Luis/);
  });

  it('XLSX: sin ruta local ni autor real; estructura válida', async () => {
    const { res, path } = await cleanToDisk('hoja.xlsx');
    const zip = await JSZip.loadAsync(res.bytes);
    assert.doesNotMatch(await zip.file('xl/workbook.xml').async('string'), /LuisMartin|absPath|documentId/);
    assert.match(await zip.file('xl/comments1.xml').async('string'), /<author>Autor<\/author>/);
    assert.ok(ooxmlOk(path));
  });

  it('errores: formato no soportado, límite de tamaño y archivo roto', async () => {
    await rechaza(analyze(asFile('notas.txt'), OPTS), 'UNSUPPORTED');
    await rechaza(analyze(asFile('foto_gps.jpg'), { ...OPTS, maxSizeMB: 0.001 }), 'TOO_LARGE');
    await rechaza(analyze(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 0x50, 1, 2])], 'roto.jpg'), OPTS), 'CORRUPT');
  });
});

if (!existsSync(FIX)) throw new Error('Faltan los archivos de prueba de tests/fixtures/sinrastro');

describe('audio y vídeo (la lectura del log de ffmpeg, que hace el servidor)', () => {
  it('saca etiquetas, pistas y GPS del log de `ffmpeg -i`', async (t) => {
    if (!hay('ffmpeg')) { t.skip('sin ffmpeg'); return; }
    const { parseFfmpegLog } = await import('../../static/js/sinrastro/modules/media.js');
    let log = '';
    try { execFileSync('ffmpeg', ['-hide_banner', '-i', join(FIX, 'video.mp4')], { stdio: 'pipe' }); } catch (e) { log = e.stderr.toString(); }
    const r = parseFfmpegLog(log);
    assert.deepEqual(r.gps, { lat: 40.4168, lon: -3.7038 });
    const labels = r.items.map((i) => i.label);
    for (const l of ['title', 'artist', 'comment']) assert.ok(labels.includes(l), l);
    assert.ok(r.items.find((i) => i.label === 'artist').sensitive);
    assert.ok(!labels.some((l) => /handler_name|major_brand/.test(l)), 'lo técnico no cuenta');
  });
});
