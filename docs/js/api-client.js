/**
 * api-client.js
 * Cliente HTTP resiliente para Google Apps Script Web App.
 * Usa POST `Content-Type: text/plain;charset=utf-8` (CORS-safelisted simple request)
 * para evitar errores de preflight OPTIONS en script.google.com.
 */

import { isValidAppsScriptUrl } from './config.js';
import { runMockPing, runMockProcessInvoice } from './mock-backend.js';

const REQUEST_TIMEOUT_MS = 45000;

function createRequestId() {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return window.crypto.randomUUID();
  }
  return 'req-' + Date.now() + '-' + Math.random().toString(16).slice(2, 10);
}

async function postAppsScript(config, action, payload) {
  if (!isValidAppsScriptUrl(config.webAppUrl)) {
    const err = new Error('Configura una URL válida de Google Apps Script en Ajustes antes de enviar.');
    err.code = 'INVALID_WEBAPP_URL';
    throw err;
  }
  if (!config.accessToken) {
    const err = new Error('Falta ingresar el ACCESS_TOKEN del local en Ajustes.');
    err.code = 'MISSING_TOKEN';
    throw err;
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await window.fetch(config.webAppUrl, {
      method: 'POST',
      headers: {
        // Simple request: evita preflight OPTIONS incompatible con Google Apps Script
        'Content-Type': 'text/plain;charset=utf-8',
      },
      redirect: 'follow',
      signal: controller.signal,
      body: JSON.stringify({
        action,
        accessToken: config.accessToken,
        requestId: createRequestId(),
        payload,
      }),
    });

    if (!response.ok) {
      const err = new Error(`El servidor respondió HTTP ${response.status}. Intenta nuevamente.`);
      err.code = `HTTP_${response.status}`;
      throw err;
    }

    let data;
    try {
      data = await response.json();
    } catch {
      const err = new Error('Respuesta inesperada de Apps Script. Verifica que el Web App esté publicado como "Cualquier persona".');
      err.code = 'INVALID_SERVER_JSON';
      throw err;
    }

    if (!data.ok) {
      const err = new Error(data.message || 'El servidor no pudo procesar el documento.');
      err.code = data.code || data.status || 'SERVER_ERROR';
      throw err;
    }

    return data;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      const timeoutErr = new Error('Tiempo agotado por mala señal. Tu foto sigue lista: intenta nuevamente.');
      timeoutErr.code = 'TIMEOUT';
      throw timeoutErr;
    }
    if (err instanceof TypeError) {
      const netErr = new Error('Sin conexión o red inestable en bodega. Revisa la señal y reintenta.');
      netErr.code = 'NETWORK_ERROR';
      throw netErr;
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function pingBackend(config) {
  if (config.mockEnabled) {
    return runMockPing(config);
  }
  return postAppsScript(config, 'ping', {});
}

export async function submitInvoiceDocument(config, preparedFile, onStageChange) {
  if (config.mockEnabled) {
    return runMockProcessInvoice(config.mockScenario || 'success', preparedFile, onStageChange);
  }

  if (typeof onStageChange === 'function') {
    onStageChange(2);
  }

  const stageTimer = window.setTimeout(() => {
    if (typeof onStageChange === 'function') {
      onStageChange(3);
    }
  }, 3600);

  try {
    return await postAppsScript(config, 'process_invoice', {
      mimeType: preparedFile.mimeType,
      base64Data: preparedFile.base64Data,
      fileSha256: preparedFile.fileSha256,
      fileName: preparedFile.fileName,
      localLabel: config.localLabel,
    });
  } finally {
    window.clearTimeout(stageTimer);
  }
}
