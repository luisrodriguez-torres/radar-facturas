/**
 * app.js
 * Controlador principal y máquina de estados finita del MVP móvil
 * "Radar de Facturas y Costos".
 */

import { pingBackend, submitInvoiceDocument } from './api-client.js';
import {
  appendRecentScan,
  applyHashOnboardingIfPresent,
  clearRecentScans,
  isValidAppsScriptUrl,
  loadConfig,
  loadRecentScans,
  saveConfig,
} from './config.js';
import { formatBytes, formatDocType } from './formatters.js';
import { prepareDocumentFile } from './image-compressor.js';
import { renderRecentList, renderResultView } from './ui-renderer.js';

const state = {
  view: 'IDLE',
  previousViewBeforeSettings: 'IDLE',
  config: null,
  preparedFile: null,
  isSending: false,
  timerIntervalId: null,
  processingStartMs: 0,
  recentScans: [],
};

const dom = {};

function cacheDom() {
  dom.headerLocalName = document.getElementById('header-local-name');
  dom.btnToggleMock = document.getElementById('btn-toggle-mock');
  dom.modeChipLabel = document.getElementById('mode-chip-label');
  dom.btnOpenSettings = document.getElementById('btn-open-settings');
  dom.mockBar = document.getElementById('mock-bar');
  dom.mockScenarioPills = document.getElementById('mock-scenario-pills');

  dom.inputCamera = document.getElementById('input-camera');
  dom.inputFile = document.getElementById('input-file');

  dom.views = Array.from(document.querySelectorAll('.view'));
  dom.dock = document.getElementById('thumb-dock');
  dom.dockGroups = Array.from(document.querySelectorAll('.dock-group'));

  dom.idleThresholdLabel = document.getElementById('idle-threshold-label');
  dom.recentList = document.getElementById('recent-list');
  dom.btnClearRecent = document.getElementById('btn-clear-recent');

  dom.previewTitle = document.getElementById('preview-title');
  dom.previewImage = document.getElementById('preview-image');
  dom.previewPdfCard = document.getElementById('preview-pdf-card');
  dom.previewPdfName = document.getElementById('preview-pdf-name');
  dom.metricFormat = document.getElementById('metric-format');
  dom.metricSize = document.getElementById('metric-size');
  dom.metricDims = document.getElementById('metric-dims');
  dom.btnCancelPreview = document.getElementById('btn-cancel-preview');

  dom.processingSteps = Array.from(document.querySelectorAll('#processing-steps .step-item'));
  dom.processingTimer = document.getElementById('processing-timer');

  dom.resultContainer = document.getElementById('result-container');

  dom.errorTitle = document.getElementById('error-title');
  dom.errorMessage = document.getElementById('error-message');
  dom.errorPreserved = document.getElementById('error-preserved');
  dom.errorCode = document.getElementById('error-code');

  dom.settingsForm = document.getElementById('settings-form');
  dom.btnCloseSettings = document.getElementById('btn-close-settings');
  dom.fieldMockEnabled = document.getElementById('field-mock-enabled');
  dom.fieldLocalLabel = document.getElementById('field-local-label');
  dom.fieldWebappUrl = document.getElementById('field-webapp-url');
  dom.fieldAccessToken = document.getElementById('field-access-token');
  dom.settingsFeedback = document.getElementById('settings-feedback');
  dom.btnTestConnection = document.getElementById('btn-test-connection');

  dom.btnTakePhoto = document.getElementById('btn-take-photo');
  dom.btnPickFile = document.getElementById('btn-pick-file');
  dom.btnSendInvoice = document.getElementById('btn-send-invoice');
  dom.btnScanAnother = document.getElementById('btn-scan-another');
  dom.btnRetrySend = document.getElementById('btn-retry-send');
  dom.btnErrorHome = document.getElementById('btn-error-home');
}

function setView(nextView) {
  state.view = nextView;

  dom.views.forEach((section) => {
    section.hidden = section.dataset.view !== nextView;
  });

  if (nextView === 'SETTINGS') {
    dom.dock.hidden = true;
  } else {
    dom.dock.hidden = false;
    dom.dockGroups.forEach((group) => {
      group.hidden = group.dataset.dock !== nextView;
    });
  }

  window.scrollTo({ top: 0, behavior: 'instant' });
}

function syncHeaderAndMockUi() {
  const cfg = state.config;
  dom.headerLocalName.textContent = cfg.localLabel || 'Local Demo · Chile';
  dom.idleThresholdLabel.textContent = `${cfg.umbralAlzaPct || 8}%`;

  const isMock = Boolean(cfg.mockEnabled);
  dom.btnToggleMock.setAttribute('aria-pressed', String(isMock));
  dom.modeChipLabel.textContent = isMock ? 'MOCK' : 'REAL';
  dom.mockBar.hidden = !isMock;

  const pills = dom.mockScenarioPills.querySelectorAll('.scenario-pill');
  pills.forEach((pill) => {
    const active = pill.dataset.scenario === cfg.mockScenario;
    pill.classList.toggle('is-active', active);
    pill.setAttribute('aria-checked', String(active));
  });
}

function updateProcessingStage(stageNumber) {
  dom.processingSteps.forEach((item) => {
    const step = Number(item.dataset.step);
    item.classList.remove('is-done', 'is-active');
    if (step < stageNumber) {
      item.classList.add('is-done');
    } else if (step === stageNumber) {
      item.classList.add('is-active');
    }
  });
}

function startProcessingTimer() {
  stopProcessingTimer();
  state.processingStartMs = Date.now();
  dom.processingTimer.textContent = '0.0 s';
  state.timerIntervalId = window.setInterval(() => {
    const sec = ((Date.now() - state.processingStartMs) / 1000).toFixed(1);
    dom.processingTimer.textContent = `${sec} s`;
  }, 100);
}

function stopProcessingTimer() {
  if (state.timerIntervalId) {
    window.clearInterval(state.timerIntervalId);
    state.timerIntervalId = null;
  }
}

async function handleSelectedFile(file) {
  if (!file) {
    return;
  }
  try {
    const prepared = await prepareDocumentFile(file);
    state.preparedFile = prepared;
    renderPreview(prepared);
    setView('PREVIEW');
  } catch (err) {
    showErrorView(
      'Archivo no compatible',
      err && err.message ? err.message : 'No pudimos preparar el archivo seleccionado.',
      'FILE_PREP_ERROR',
      false
    );
  } finally {
    // Limpiar inputs para permitir reseleccionar el mismo archivo si hace falta
    dom.inputCamera.value = '';
    dom.inputFile.value = '';
  }
}

function renderPreview(prepared) {
  if (prepared.kind === 'pdf') {
    dom.previewTitle.textContent = 'PDF del SII listo';
    dom.previewImage.hidden = true;
    dom.previewImage.removeAttribute('src');
    dom.previewPdfCard.hidden = false;
    dom.previewPdfName.textContent = prepared.fileName;
    dom.metricFormat.textContent = 'PDF';
    dom.metricSize.textContent = formatBytes(prepared.compressedBytes);
    dom.metricDims.textContent = 'Original';
  } else {
    dom.previewTitle.textContent = 'Foto optimizada para bodega';
    dom.previewPdfCard.hidden = true;
    dom.previewImage.hidden = false;
    dom.previewImage.src = prepared.previewUrl;
    dom.metricFormat.textContent = 'JPEG 0.8';
    const saveTag = prepared.savingsPct > 0 ? ` (-${prepared.savingsPct}%)` : '';
    dom.metricSize.textContent = `${formatBytes(prepared.compressedBytes)}${saveTag}`;
    dom.metricDims.textContent = `${prepared.width}×${prepared.height}`;
  }
}

async function handleSendInvoice() {
  if (state.isSending || !state.preparedFile) {
    return;
  }

  // Si está en modo real sin configuración completa, abrir Ajustes con aviso claro
  if (!state.config.mockEnabled && (!isValidAppsScriptUrl(state.config.webAppUrl) || !state.config.accessToken)) {
    openSettingsView('Configura la URL del Web App y el Token del local, o activa Modo Mock para probar.');
    return;
  }

  state.isSending = true;
  dom.btnSendInvoice.disabled = true;
  dom.btnRetrySend.disabled = true;

  updateProcessingStage(2);
  startProcessingTimer();
  setView('PROCESSING');

  try {
    const result = await submitInvoiceDocument(state.config, state.preparedFile, (stage) => {
      updateProcessingStage(stage);
    });

    stopProcessingTimer();
    recordShiftHistory(result);
    renderResultView(dom.resultContainer, result);
    setView('RESULT');
    // Limpiar archivo en memoria tras éxito o duplicado confirmado
    state.preparedFile = null;
  } catch (err) {
    stopProcessingTimer();
    showErrorView(
      'No pudimos procesar la factura',
      err && err.message ? err.message : 'Ocurrió un problema de conexión. Intenta nuevamente.',
      err && err.code ? err.code : 'UNKNOWN_ERROR',
      Boolean(state.preparedFile)
    );
  } finally {
    state.isSending = false;
    dom.btnSendInvoice.disabled = false;
    dom.btnRetrySend.disabled = false;
  }
}

function recordShiftHistory(result) {
  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  if (result.status === 'duplicate' && result.existingInvoice) {
    state.recentScans = appendRecentScan({
      provider: result.existingInvoice.razon_social,
      docShort: formatDocType(result.existingInvoice.tipo_documento).split(' ')[0],
      folio: result.existingInvoice.folio,
      totalClp: result.existingInvoice.monto_total_clp,
      status: 'duplicate',
      alertsCount: 0,
      time: timeStr,
    });
  } else if (result.documento) {
    state.recentScans = appendRecentScan({
      provider: result.documento.razon_social,
      docShort: formatDocType(result.documento.tipo_documento).split(' ')[0],
      folio: result.documento.folio,
      totalClp: result.documento.monto_total_clp,
      status: result.status,
      alertsCount: Array.isArray(result.alertas_alzas) ? result.alertas_alzas.length : 0,
      time: timeStr,
    });
  }

  renderRecentList(dom.recentList, dom.btnClearRecent, state.recentScans);
}

function showErrorView(title, message, code, hasPreservedFile) {
  dom.errorTitle.textContent = title;
  dom.errorMessage.textContent = message;
  dom.errorPreserved.hidden = !hasPreservedFile;
  dom.btnRetrySend.hidden = !hasPreservedFile;

  if (code) {
    dom.errorCode.hidden = false;
    dom.errorCode.textContent = `Código: ${code}`;
  } else {
    dom.errorCode.hidden = true;
  }

  setView('ERROR');
}

function openSettingsView(initialNotice) {
  if (state.view !== 'SETTINGS') {
    state.previousViewBeforeSettings = state.view;
  }

  dom.fieldMockEnabled.checked = Boolean(state.config.mockEnabled);
  dom.fieldLocalLabel.value = state.config.localLabel || '';
  dom.fieldWebappUrl.value = state.config.webAppUrl || '';
  dom.fieldAccessToken.value = state.config.accessToken || '';

  if (initialNotice) {
    showSettingsFeedback(initialNotice, false);
  } else {
    dom.settingsFeedback.hidden = true;
  }

  setView('SETTINGS');
}

function showSettingsFeedback(text, isOk) {
  dom.settingsFeedback.hidden = false;
  dom.settingsFeedback.textContent = text;
  dom.settingsFeedback.className = `settings-feedback ${isOk ? 'is-ok' : 'is-error'}`;
}

function bindEvents() {
  dom.btnTakePhoto.addEventListener('click', () => dom.inputCamera.click());
  dom.btnPickFile.addEventListener('click', () => dom.inputFile.click());

  dom.inputCamera.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    handleSelectedFile(file);
  });

  dom.inputFile.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    handleSelectedFile(file);
  });

  dom.btnCancelPreview.addEventListener('click', () => {
    state.preparedFile = null;
    setView('IDLE');
  });

  dom.btnSendInvoice.addEventListener('click', () => handleSendInvoice());
  dom.btnRetrySend.addEventListener('click', () => handleSendInvoice());

  dom.btnScanAnother.addEventListener('click', () => {
    state.preparedFile = null;
    setView('IDLE');
  });

  dom.btnErrorHome.addEventListener('click', () => {
    state.preparedFile = null;
    setView('IDLE');
  });

  dom.btnClearRecent.addEventListener('click', () => {
    state.recentScans = clearRecentScans();
    renderRecentList(dom.recentList, dom.btnClearRecent, state.recentScans);
  });

  // Alternar Mock ON/OFF desde el header
  dom.btnToggleMock.addEventListener('click', () => {
    const nextMock = !state.config.mockEnabled;
    state.config = saveConfig({ ...state.config, mockEnabled: nextMock });
    syncHeaderAndMockUi();
    if (!nextMock && (!isValidAppsScriptUrl(state.config.webAppUrl) || !state.config.accessToken)) {
      openSettingsView('Modo Real activado: ingresa la URL de Google Apps Script y tu ACCESS_TOKEN.');
    }
  });

  // Selección de escenario Mock
  dom.mockScenarioPills.addEventListener('click', (e) => {
    const btn = e.target.closest('.scenario-pill');
    if (!btn) return;
    const scenario = btn.dataset.scenario;
    if (!scenario) return;
    state.config = saveConfig({ ...state.config, mockScenario: scenario });
    syncHeaderAndMockUi();
  });

  // Ajustes
  dom.btnOpenSettings.addEventListener('click', () => openSettingsView());
  dom.btnCloseSettings.addEventListener('click', () => {
    setView(state.previousViewBeforeSettings === 'PROCESSING' ? 'IDLE' : state.previousViewBeforeSettings);
  });

  dom.btnTestConnection.addEventListener('click', async () => {
    const tempCfg = {
      ...state.config,
      mockEnabled: dom.fieldMockEnabled.checked,
      localLabel: dom.fieldLocalLabel.value.trim() || state.config.localLabel,
      webAppUrl: dom.fieldWebappUrl.value.trim(),
      accessToken: dom.fieldAccessToken.value.trim(),
    };
    showSettingsFeedback('Probando conexión…', true);
    try {
      const res = await pingBackend(tempCfg);
      showSettingsFeedback(
        `Conexión OK (${res.localName} · umbral alerta +${res.umbralAlzaPct || 8}% · ${res.elapsedMs} ms).`,
        true
      );
    } catch (err) {
      showSettingsFeedback(err && err.message ? err.message : 'No se pudo conectar.', false);
    }
  });

  dom.settingsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const mockEnabled = dom.fieldMockEnabled.checked;
    const webAppUrl = dom.fieldWebappUrl.value.trim();
    const accessToken = dom.fieldAccessToken.value.trim();
    const localLabel = dom.fieldLocalLabel.value.trim() || 'Mi Local · Chile';

    if (!mockEnabled) {
      if (!isValidAppsScriptUrl(webAppUrl)) {
        showSettingsFeedback('Ingresa una URL válida de https://script.google.com/macros/s/.../exec', false);
        return;
      }
      if (accessToken.length < 8) {
        showSettingsFeedback('El ACCESS_TOKEN debe tener al menos 8 caracteres.', false);
        return;
      }
    }

    state.config = saveConfig({
      ...state.config,
      mockEnabled,
      webAppUrl,
      accessToken,
      localLabel,
    });
    syncHeaderAndMockUi();
    setView(state.preparedFile ? 'PREVIEW' : 'IDLE');
  });
}

function init() {
  applyHashOnboardingIfPresent();
  cacheDom();
  state.config = loadConfig();
  state.recentScans = loadRecentScans();

  syncHeaderAndMockUi();
  renderRecentList(dom.recentList, dom.btnClearRecent, state.recentScans);
  bindEvents();
  setView('IDLE');
}

document.addEventListener('DOMContentLoaded', init);
