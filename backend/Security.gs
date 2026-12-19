/**
 * Security.gs
 * Validación de token por local (tiempo constante), rate limiting ligero,
 * verificación de archivo/magic bytes y sanitización anti Formula Injection.
 */

/**
 * Comparación en tiempo constante para evitar ataques de timing sobre ACCESS_TOKEN.
 */
function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') {
    return false;
  }
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const codeA = i < a.length ? a.charCodeAt(i) : 0;
    const codeB = i < b.length ? b.charCodeAt(i) : 0;
    diff |= codeA ^ codeB;
  }
  return diff === 0 && a.length > 0;
}

/**
 * Valida el token del local contra `ACCESS_TOKEN` o `LOCAL_TOKENS_JSON`
 * almacenados exclusivamente en PropertiesService.
 * Retorna { ok: boolean, localName: string, tokenId: string }.
 */
function validateAccessToken(incomingToken) {
  if (typeof incomingToken !== 'string' || incomingToken.trim().length < 8) {
    return { ok: false, localName: null, tokenId: null };
  }
  const candidate = incomingToken.trim();

  // 1. Token único por defecto
  const primaryToken = getScriptProp(PROP_KEYS.ACCESS_TOKEN, null);
  if (primaryToken && constantTimeEqual(candidate, primaryToken)) {
    return { ok: true, localName: 'Local Principal', tokenId: 'primary' };
  }

  // 2. Mapa opcional multi-sucursal / multi-turno: {"Barra Norte":"tok_xxx", "Cocina":"tok_yyy"}
  const multiJson = getScriptProp(PROP_KEYS.LOCAL_TOKENS_JSON, null);
  if (multiJson) {
    try {
      const tokenMap = JSON.parse(multiJson);
      const labels = Object.keys(tokenMap);
      let matchedLabel = null;
      for (let i = 0; i < labels.length; i++) {
        const label = labels[i];
        const expected = tokenMap[label];
        if (typeof expected === 'string' && constantTimeEqual(candidate, expected)) {
          matchedLabel = label;
        }
      }
      if (matchedLabel) {
        return { ok: true, localName: matchedLabel, tokenId: 'multi_' + matchedLabel };
      }
    } catch (err) {
      Logger.log('Error parseando LOCAL_TOKENS_JSON: ' + err.message);
    }
  }

  return { ok: false, localName: null, tokenId: null };
}

/**
 * Rate limiting por ventana de 60 segundos usando CacheService.
 * Protege la cuota de Gemini ante reintentos en bucle o abuso accidental.
 */
function checkRateLimit(tokenId) {
  const limit = Number(getScriptProp(PROP_KEYS.RATE_LIMIT_PER_MIN, DEFAULTS.RATE_LIMIT_PER_MIN)) || 20;
  const cache = CacheService.getScriptCache();
  const minuteBucket = Math.floor(Date.now() / 60000);
  const key = 'rl_' + String(tokenId || 'anon') + '_' + minuteBucket;

  const current = Number(cache.get(key) || '0');
  if (current >= limit) {
    return { allowed: false, remaining: 0, limit: limit };
  }
  cache.put(key, String(current + 1), 65);
  return { allowed: true, remaining: Math.max(0, limit - (current + 1)), limit: limit };
}

/**
 * Valida MIME type permitido, tamaño Base64 y firma de magic bytes del archivo.
 */
function validateIncomingFile(mimeType, base64Data) {
  if (!mimeType || ALLOWED_MIME_TYPES.indexOf(mimeType) === -1) {
    return {
      ok: false,
      code: 'UNSUPPORTED_MIME',
      message: 'Formato no permitido. Sube una foto (JPG/PNG/WebP) o PDF del SII.',
    };
  }
  if (typeof base64Data !== 'string' || base64Data.length < 32) {
    return {
      ok: false,
      code: 'EMPTY_FILE',
      message: 'El archivo está vacío o dañado. Intenta capturarlo nuevamente.',
    };
  }

  const cleanBase64 = base64Data.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (cleanBase64.length > DEFAULTS.MAX_BASE64_BYTES) {
    return {
      ok: false,
      code: 'FILE_TOO_LARGE',
      message: 'El archivo supera el límite permitido (9 MB). Comprime la imagen o elige un PDF más liviano.',
    };
  }

  if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
    return {
      ok: false,
      code: 'INVALID_BASE64',
      message: 'El archivo no pudo decodificarse correctamente.',
    };
  }

  // Validación rápida de magic bytes por prefijo Base64
  const prefix = cleanBase64.slice(0, 12);
  let magicOk = false;
  if (mimeType === 'image/jpeg') {
    magicOk = prefix.indexOf('/9j/') === 0;
  } else if (mimeType === 'image/png') {
    magicOk = prefix.indexOf('iVBORw0KGgo') === 0;
  } else if (mimeType === 'image/webp') {
    magicOk = prefix.indexOf('UklGR') === 0;
  } else if (mimeType === 'application/pdf') {
    magicOk = prefix.indexOf('JVBERi0') === 0;
  }

  if (!magicOk) {
    return {
      ok: false,
      code: 'MAGIC_BYTES_MISMATCH',
      message: 'El contenido del archivo no coincide con el formato declarado (' + mimeType + ').',
    };
  }

  return { ok: true, cleanBase64: cleanBase64 };
}

/**
 * Neutraliza Formula Injection (OWASP Spreadsheet Injection) en strings
 * extraídos desde OCR antes de escribir en Google Sheets.
 */
function sanitizeForSheet(value) {
  if (value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  const str = String(value).replace(/\r\n|\r|\n/g, ' ').trim();
  if (/^[=+\-@\t]/.test(str)) {
    return "'" + str;
  }
  return str;
}

/**
 * Calcula SHA-256 hexadecimal en Apps Script (usado si el cliente no envió hash).
 */
function computeSha256Hex(text) {
  const bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    text,
    Utilities.Charset.UTF_8
  );
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    const unsigned = bytes[i] < 0 ? bytes[i] + 256 : bytes[i];
    const part = unsigned.toString(16);
    hex += part.length === 1 ? '0' + part : part;
  }
  return hex;
}

/**
 * Genera un token aleatorio seguro de 48 caracteres alfanuméricos URL-safe.
 */
function generateSecureToken() {
  const raw = Utilities.getUuid() + '-' + Utilities.getUuid() + '-' + Date.now();
  const digest = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, raw);
  return Utilities.base64EncodeWebSafe(digest).replace(/=+$/, '');
}

/**
 * Helper administrativo para inicializar ACCESS_TOKEN y GEMINI_MODEL en PropertiesService.
 * Ejecutar manualmente una vez desde el editor de Apps Script.
 */
function initSecuritySecrets(geminiApiKey, optionalSpreadsheetId) {
  const props = PropertiesService.getScriptProperties();
  if (geminiApiKey && typeof geminiApiKey === 'string') {
    props.setProperty(PROP_KEYS.GEMINI_API_KEY, geminiApiKey.trim());
  }
  if (optionalSpreadsheetId && typeof optionalSpreadsheetId === 'string') {
    props.setProperty(PROP_KEYS.SPREADSHEET_ID, optionalSpreadsheetId.trim());
  }
  if (!props.getProperty(PROP_KEYS.GEMINI_MODEL)) {
    props.setProperty(PROP_KEYS.GEMINI_MODEL, DEFAULTS.GEMINI_MODEL);
  }
  let token = props.getProperty(PROP_KEYS.ACCESS_TOKEN);
  if (!token) {
    token = generateSecureToken();
    props.setProperty(PROP_KEYS.ACCESS_TOKEN, token);
  }
  Logger.log('Configuración de seguridad lista. ACCESS_TOKEN activo generado (longitud: ' + token.length + ').');
  return { ok: true, tokenPreview: token.slice(0, 6) + '...' + token.slice(-4), fullToken: token };
}

/**
 * Rota el ACCESS_TOKEN principal en caso de pérdida de teléfono o salida de personal.
 */
function rotateAccessToken() {
  const props = PropertiesService.getScriptProperties();
  const newToken = generateSecureToken();
  props.setProperty(PROP_KEYS.ACCESS_TOKEN, newToken);
  Logger.log('Nuevo ACCESS_TOKEN rotado correctamente.');
  return { ok: true, newToken: newToken };
}
