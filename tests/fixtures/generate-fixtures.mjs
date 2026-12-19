/**
 * generate-fixtures.mjs
 * Genera fixtures binarios reales (sin dependencias externas) para pruebas QA en navegador:
 * 1) `factura_hd_2400x3200.png`: imagen PNG válida de 2400x3200 px (para probar compresión <=1600px JPEG 0.8)
 * 2) `factura_sii_48219.pdf`: archivo PDF 1.4 válido con texto tributario chileno del SII
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(__dirname, 'generated');
fs.mkdirSync(outDir, { recursive: true });

// ---- 1. Generar PNG real 2400x3200 (con bandas simulando ticket/factura) ----
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createLargeInvoicePng(width, height) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB truecolor
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);

  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter None
    const isHeaderBand = y >= 140 && y <= 420;
    const isLineRule = y > 520 && y < 2700 && y % 120 < 18;
    const isTotalBand = y >= 2780 && y <= 2980;

    for (let x = 0; x < width; x++) {
      const idx = rowStart + 1 + x * 3;
      const inMargin = x < 140 || x > width - 140;
      let r = 247;
      let g = 245;
      let b = 238;

      if (inMargin) {
        r = 62;
        g = 56;
        b = 49;
      } else if (isHeaderBand && x > 1520 && x < width - 200) {
        // Recuadro rojo típico del SII Chile
        const border = x < 1540 || x > width - 220 || y < 160 || y > 400;
        r = border ? 185 : 255;
        g = border ? 28 : 252;
        b = border ? 28 : 252;
      } else if (isLineRule && x > 200 && x < width - 200) {
        r = 45;
        g = 52;
        b = 64;
      } else if (isTotalBand && x > 1300 && x < width - 200) {
        r = 22;
        g = 24;
        b = 28;
      }
      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 1 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const pngPath = path.join(outDir, 'factura_hd_2400x3200.png');
const pngBuffer = createLargeInvoicePng(2400, 3200);
fs.writeFileSync(pngPath, pngBuffer);

// ---- 2. Generar PDF 1.4 válido estilo Factura Electrónica SII ----
function createSampleSiiPdf() {
  const streamContent = [
    'BT',
    '/F1 14 Tf',
    '50 750 Td',
    '(FACTURA ELECTRONICA SII - FOLIO 48219) Tj',
    '0 -24 Td',
    '/F1 11 Tf',
    '(Emisor: Distribuidora Sur Austral Ltda. - RUT 76.543.210-3) Tj',
    '0 -20 Td',
    '(Fecha Emision: 2026-12-18) Tj',
    '0 -28 Td',
    '(1. ACEITE MARAVILLA BIDON 5 LT   4 x $14.500 = $58.000) Tj',
    '0 -18 Td',
    '(2. LECHE ENTERA CAJA 12X1LT      3 x $13.200 = $39.600) Tj',
    '0 -18 Td',
    '(3. PALTA HASS CAJA 10KG          1 x $46.400 = $46.400) Tj',
    '0 -18 Td',
    '(4. HARINA SELECTA SACO 25KG      2 x $18.000 = $36.000) Tj',
    '0 -28 Td',
    '(NETO: $180.000  |  IVA 19%: $34.200  |  TOTAL: $214.200 CLP) Tj',
    'ET',
  ].join('\n');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'utf8')} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefPos = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

const pdfPath = path.join(outDir, 'factura_sii_48219.pdf');
const pdfBuffer = createSampleSiiPdf();
fs.writeFileSync(pdfPath, pdfBuffer);

console.log(`Fixtures generados:\n- ${pngPath} (${Math.round(pngBuffer.length / 1024)} KB, 2400x3200)\n- ${pdfPath} (${pdfBuffer.length} B)`);
