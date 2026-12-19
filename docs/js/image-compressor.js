/**
 * image-compressor.js
 * Compresión en cliente para fotos de facturas/boletas (máx. 1600px lado largo,
 * JPEG calidad 0.8) y lectura directa de PDF del SII + cálculo SHA-256 anti-duplicados.
 */

const MAX_LONG_EDGE_PX = 1600;
const JPEG_QUALITY = 0.8;
const ADAPTIVE_MAX_IMAGE_BYTES = 2.5 * 1024 * 1024;
const MAX_PDF_BYTES = 9 * 1024 * 1024;

/**
 * Prepara una imagen o PDF del SII para subir al backend con mínimo consumo de datos.
 */
export async function prepareDocumentFile(file) {
  if (!file) {
    throw new Error('No se seleccionó ningún archivo.');
  }

  const fileName = file.name || 'documento';
  const mimeType = inferMimeType(file);

  if (mimeType === 'application/pdf') {
    if (file.size > MAX_PDF_BYTES) {
      throw new Error('El PDF supera el límite de 9 MB. Sube el PDF electrónico original del SII.');
    }
    const buffer = await file.arrayBuffer();
    const sha256 = await computeBufferSha256(buffer);
    const base64Data = arrayBufferToBase64(buffer);

    return {
      kind: 'pdf',
      fileName,
      mimeType: 'application/pdf',
      originalBytes: file.size,
      compressedBytes: file.size,
      savingsPct: 0,
      width: null,
      height: null,
      originalWidth: null,
      originalHeight: null,
      previewUrl: null,
      base64Data,
      fileSha256: sha256,
    };
  }

  if (!mimeType.startsWith('image/')) {
    throw new Error('Formato no soportado. Usa una foto (JPG/PNG/WebP) o un PDF del SII.');
  }

  return compressImageToJpeg(file, fileName);
}

function inferMimeType(file) {
  if (file.type) {
    return file.type.toLowerCase();
  }
  const lower = (file.name || '').toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return '';
}

async function compressImageToJpeg(file, fileName) {
  const { source, width: origW, height: origH, cleanup } = await decodeImageSource(file);

  try {
    const longEdge = Math.max(origW, origH);
    const scale = longEdge > MAX_LONG_EDGE_PX ? MAX_LONG_EDGE_PX / longEdge : 1;
    const targetW = Math.max(1, Math.round(origW * scale));
    const targetH = Math.max(1, Math.round(origH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('El navegador no pudo inicializar el motor de compresión de imágenes.');
    }

    // Fondo blanco limpio para evitar transparencia negra en PNGs convertidos a JPEG
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, targetW, targetH);

    let blob = await canvasToJpegBlob(canvas, JPEG_QUALITY);
    if (blob.size > ADAPTIVE_MAX_IMAGE_BYTES) {
      blob = await canvasToJpegBlob(canvas, 0.7);
    }

    const buffer = await blob.arrayBuffer();
    const base64Data = arrayBufferToBase64(buffer);
    const sha256 = await computeBufferSha256(buffer);
    const previewUrl = `data:image/jpeg;base64,${base64Data}`;
    const savingsPct =
      file.size > 0 ? Math.max(0, Math.round((1 - blob.size / file.size) * 100)) : 0;

    return {
      kind: 'image',
      fileName,
      mimeType: 'image/jpeg',
      originalBytes: file.size,
      compressedBytes: blob.size,
      savingsPct,
      width: targetW,
      height: targetH,
      originalWidth: origW,
      originalHeight: origH,
      previewUrl,
      base64Data,
      fileSha256: sha256,
    };
  } finally {
    cleanup();
  }
}

async function decodeImageSource(file) {
  if (typeof window.createImageBitmap === 'function') {
    try {
      const bitmap = await window.createImageBitmap(file, { imageOrientation: 'from-image' });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          if (typeof bitmap.close === 'function') {
            bitmap.close();
          }
        },
      };
    } catch {
      // Fallback a HTMLImageElement
    }
  }

  const objectUrl = URL.createObjectURL(file);
  const img = await new Promise((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('No pudimos leer la imagen seleccionada.'));
    el.src = objectUrl;
  });

  return {
    source: img,
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    cleanup: () => URL.revokeObjectURL(objectUrl),
  };
}

function canvasToJpegBlob(canvas, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Error al comprimir la imagen a JPEG.'));
          return;
        }
        resolve(blob);
      },
      'image/jpeg',
      quality
    );
  });
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, slice);
  }
  return btoa(binary);
}

async function computeBufferSha256(buffer) {
  if (window.crypto && window.crypto.subtle) {
    try {
      const digest = await window.crypto.subtle.digest('SHA-256', buffer);
      return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fallback determinístico si no es contexto seguro
    }
  }
  const bytes = new Uint8Array(buffer);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i] ^ (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (
    (h1 >>> 0).toString(16).padStart(8, '0') +
    (h2 >>> 0).toString(16).padStart(8, '0') +
    bytes.length.toString(16).padStart(8, '0')
  );
}
