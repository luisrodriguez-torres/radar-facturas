/**
 * Code.gs
 * Entrypoints del Web App de Google Apps Script (doGet y doPost).
 *
 * CORS limpio sin preflight OPTIONS:
 * El frontend envía POST con `Content-Type: text/plain;charset=utf-8` (CORS-safelisted)
 * y payload JSON en el cuerpo incluyendo `accessToken`.
 */

/**
 * Healthcheck seguro (no acepta ni procesa tokens por query string).
 */
function doGet() {
  return buildJsonResponse({
    ok: true,
    service: 'radar-facturas-chile',
    version: APP_VERSION,
    timestamp: Utilities.formatDate(new Date(), TIMEZONE_CL, "yyyy-MM-dd'T'HH:mm:ssXXX"),
  });
}

/**
 * Endpoint único de operaciones autenticadas.
 * Acciones permitidas:
 * - "ping": verifica conectividad y token del local.
 * - "recent_history": retorna últimas facturas cargadas.
 * - "process_invoice": valida archivo, extrae con Gemini, compara precios y guarda en Sheets.
 */
function doPost(e) {
  const startedAt = Date.now();

  try {
    if (!e || !e.postData || !e.postData.contents) {
      return buildJsonResponse({
        ok: false,
        status: 'error',
        code: 'EMPTY_BODY',
        message: 'Solicitud vacía. Intenta nuevamente.',
      });
    }

    let body;
    try {
      body = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return buildJsonResponse({
        ok: false,
        status: 'error',
        code: 'INVALID_JSON',
        message: 'Formato de solicitud inválido.',
      });
    }

    // 1. Validación obligatoria de ACCESS_TOKEN (almacenado solo en PropertiesService)
    const auth = validateAccessToken(body.accessToken);
    if (!auth.ok) {
      return buildJsonResponse({
        ok: false,
        status: 'unauthorized',
        code: 'INVALID_TOKEN',
        message: 'Token de acceso inválido o expirado. Verifica la configuración del local.',
      });
    }

    // 2. Rate limiting ligero por local/token
    const rate = checkRateLimit(auth.tokenId);
    if (!rate.allowed) {
      return buildJsonResponse({
        ok: false,
        status: 'rate_limited',
        code: 'RATE_LIMITED',
        message: 'Demasiados envíos en el último minuto. Espera unos segundos y reintenta.',
      });
    }

    const action = String(body.action || 'process_invoice');

    if (action === 'ping') {
      const ss = getTargetSpreadsheet();
      const cfg = getRuntimeConfig(ss);
      return buildJsonResponse({
        ok: true,
        status: 'ok',
        localName: cfg.NOMBRE_LOCAL || auth.localName,
        umbralAlzaPct: cfg.UMBRAL_ALZA_PCT,
        version: APP_VERSION,
        elapsedMs: Date.now() - startedAt,
      });
    }

    if (action === 'recent_history') {
      const ss = getTargetSpreadsheet();
      const limit = body.payload && body.payload.limit ? body.payload.limit : 10;
      return buildJsonResponse({
        ok: true,
        status: 'ok',
        items: getRecentInvoices(ss, limit),
        elapsedMs: Date.now() - startedAt,
      });
    }

    if (action === 'process_invoice') {
      return handleProcessInvoice(body.payload || {}, auth, startedAt);
    }

    return buildJsonResponse({
      ok: false,
      status: 'error',
      code: 'UNKNOWN_ACTION',
      message: 'Acción no soportada: ' + action,
    });
  } catch (err) {
    Logger.log('Error no controlado en doPost: ' + (err && err.stack ? err.stack : err));
    return buildJsonResponse({
      ok: false,
      status: 'error',
      code: classifyPublicErrorCode(err),
      message: sanitizePublicErrorMessage(err),
      elapsedMs: Date.now() - startedAt,
    });
  }
}

/**
 * Orquesta el flujo completo de captura, dedup pre-IA, extracción Gemini,
 * validación determinística, radar de alzas y persistencia atómica con LockService.
 */
function handleProcessInvoice(payload, auth, startedAt) {
  const mimeType = String(payload.mimeType || '').trim().toLowerCase();
  const fileCheck = validateIncomingFile(mimeType, payload.base64Data);
  if (!fileCheck.ok) {
    return buildJsonResponse({
      ok: false,
      status: 'error',
      code: fileCheck.code,
      message: fileCheck.message,
      elapsedMs: Date.now() - startedAt,
    });
  }

  const fileHash =
    payload.fileSha256 && /^[a-f0-9]{16,64}$/i.test(String(payload.fileSha256))
      ? String(payload.fileSha256).toLowerCase()
      : computeSha256Hex(fileCheck.cleanBase64);

  const ss = getTargetSpreadsheet();
  const config = getRuntimeConfig(ss);

  // Deduplicación nivel 2 (pre-IA): mismo archivo exacto ya procesado -> 0 tokens gastados
  const existingByFile = findDuplicateByFileHash(ss, fileHash);
  if (existingByFile) {
    return buildJsonResponse({
      ok: true,
      status: 'duplicate',
      duplicateReason: 'SAME_FILE_HASH',
      message: 'Este archivo ya fue registrado previamente en el sistema.',
      existingInvoice: existingByFile,
      elapsedMs: Date.now() - startedAt,
    });
  }

  // Extracción estructurada con Gemini (fuera del lock para no bloquear otros turnos)
  const geminiResult = extractInvoiceWithGemini(mimeType, fileCheck.cleanBase64);
  const aliases = getInsumoAliases(ss);
  const normalized = validateAndNormalizeInvoice(geminiResult.data, config, aliases, fileHash);

  // Sección crítica atómica: dedup por Clave_Dedup + lectura histórica + escritura batch
  const lock = LockService.getScriptLock();
  const acquired = lock.tryLock(DEFAULTS.LOCK_TIMEOUT_MS);
  if (!acquired) {
    return buildJsonResponse({
      ok: false,
      status: 'error',
      code: 'LOCK_BUSY',
      message: 'El sistema está guardando otra factura en este instante. Toca Reintentar.',
      elapsedMs: Date.now() - startedAt,
    });
  }

  try {
    // Revalidar hash de archivo dentro del lock (protección doble tap simultáneo)
    const raceByFile = findDuplicateByFileHash(ss, fileHash);
    if (raceByFile) {
      return buildJsonResponse({
        ok: true,
        status: 'duplicate',
        duplicateReason: 'CONCURRENT_FILE_HASH',
        message: 'Esta factura acaba de ser registrada segundos atrás.',
        existingInvoice: raceByFile,
        elapsedMs: Date.now() - startedAt,
      });
    }

    // Deduplicación nivel 3: RUT + Tipo + Folio (o fallback sin folio)
    const existingByKey = findDuplicateByDedupKey(ss, normalized.documento.clave_dedup);
    if (existingByKey) {
      return buildJsonResponse({
        ok: true,
        status: 'duplicate',
        duplicateReason: 'SAME_DOCUMENT_KEY',
        message:
          'Esta factura (' +
          normalized.documento.tipo_documento.replace(/_/g, ' ') +
          ' #' +
          normalized.documento.folio +
          ') ya estaba registrada.',
        existingInvoice: existingByKey,
        elapsedMs: Date.now() - startedAt,
      });
    }

    const now = new Date();
    const dateStamp = Utilities.formatDate(now, TIMEZONE_CL, 'yyyyMMdd');
    const timestampStr = Utilities.formatDate(now, TIMEZONE_CL, 'yyyy-MM-dd HH:mm:ss');
    const shortRand = Utilities.getUuid().replace(/-/g, '').slice(0, 4).toUpperCase();
    const invoiceId = 'FAC-' + dateStamp + '-' + shortRand;

    const historyMap = getLatestItemPricesMap(ss);
    const radar = evaluatePriceRadar(normalized, historyMap, config, invoiceId, timestampStr);

    const localLabel =
      (payload.localLabel && String(payload.localLabel).trim().slice(0, 40)) ||
      auth.localName ||
      config.NOMBRE_LOCAL;

    persistInvoiceBundle(
      ss,
      invoiceId,
      timestampStr,
      normalized.documento,
      radar.enrichedItems,
      radar.alertas,
      fileHash,
      localLabel
    );

    const resultStatus =
      radar.alertas.length > 0
        ? 'success_with_alerts'
        : normalized.documento.requiere_revision
          ? 'success_needs_review'
          : 'success';

    return buildJsonResponse({
      ok: true,
      status: resultStatus,
      invoiceId: invoiceId,
      modelUsed: geminiResult.modelUsed,
      umbralAlzaPct: config.UMBRAL_ALZA_PCT,
      documento: normalized.documento,
      items: radar.enrichedItems,
      alertas_alzas: radar.alertas,
      bajas_detectadas: radar.bajas_detectadas,
      elapsedMs: Date.now() - startedAt,
    });
  } finally {
    lock.releaseLock();
  }
}

function buildJsonResponse(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}

function classifyPublicErrorCode(err) {
  const msg = String(err && err.message ? err.message : '');
  const match = msg.match(/^([A-Z0-9_]+):/);
  return match ? match[1] : 'INTERNAL_ERROR';
}

function sanitizePublicErrorMessage(err) {
  const msg = String(err && err.message ? err.message : '');
  if (/^[A-Z0-9_]+:\s*/.test(msg)) {
    return msg.replace(/^[A-Z0-9_]+:\s*/, '');
  }
  return 'Ocurrió un error temporal procesando la factura. Reintenta en unos segundos.';
}
