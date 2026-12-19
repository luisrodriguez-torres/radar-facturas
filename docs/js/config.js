/**
 * config.js
 * Configuración persistente del local en localStorage, onboarding seguro por #setup=
 * (sin exponer tokens al servidor HTTP) e historial rápido del turno.
 */

const CONFIG_STORAGE_KEY = 'radar_facturas_config_v1';
const RECENT_STORAGE_KEY = 'radar_facturas_recent_v1';
const MAX_RECENT_ITEMS = 6;

export const DEFAULT_CONFIG = {
  webAppUrl: '',
  accessToken: '',
  localLabel: 'Local Demo · Chile',
  mockEnabled: true,
  mockScenario: 'success',
  umbralAlzaPct: 8,
};

/**
 * Permite onboarding en 10 segundos escaneando un QR con fragmento:
 * #setup=<base64url({"url":"https://script.google.com/.../exec","token":"...","local":"Barra"})>
 * El hash nunca se envía al servidor de GitHub Pages y se limpia de inmediato del historial.
 */
export function applyHashOnboardingIfPresent() {
  try {
    const hash = window.location.hash || '';
    const match = hash.match(/setup=([A-Za-z0-9\-_]+)/);
    if (!match) {
      return false;
    }

    const base64 = match[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const decoded = JSON.parse(atob(padded));

    const current = loadConfig();
    const updated = {
      ...current,
      webAppUrl: typeof decoded.url === 'string' ? decoded.url.trim() : current.webAppUrl,
      accessToken: typeof decoded.token === 'string' ? decoded.token.trim() : current.accessToken,
      localLabel: typeof decoded.local === 'string' && decoded.local.trim() ? decoded.local.trim() : current.localLabel,
      mockEnabled: !(decoded.url && decoded.token),
    };
    saveConfig(updated);

    // Limpiar el token del URL/historial del navegador inmediatamente
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    return true;
  } catch {
    return false;
  }
}

export function loadConfig() {
  let stored = {};
  try {
    const raw = window.localStorage.getItem(CONFIG_STORAGE_KEY);
    if (raw) {
      stored = JSON.parse(raw);
    }
  } catch {
    stored = {};
  }

  const merged = { ...DEFAULT_CONFIG, ...stored };

  // Permitir forzar modo mock por query param para pruebas rápidas (?mock=1&scenario=price_alert)
  const params = new URLSearchParams(window.location.search);
  if (params.get('mock') === '1') {
    merged.mockEnabled = true;
  }
  const scenarioParam = params.get('scenario');
  if (
    scenarioParam &&
    ['success', 'price_alert', 'needs_review', 'duplicate', 'network_error'].includes(scenarioParam)
  ) {
    merged.mockScenario = scenarioParam;
  }

  return merged;
}

export function saveConfig(nextConfig) {
  const clean = {
    ...DEFAULT_CONFIG,
    ...nextConfig,
    webAppUrl: String(nextConfig.webAppUrl || '').trim(),
    accessToken: String(nextConfig.accessToken || '').trim(),
    localLabel: String(nextConfig.localLabel || DEFAULT_CONFIG.localLabel).trim().slice(0, 40),
    mockEnabled: Boolean(nextConfig.mockEnabled),
  };
  try {
    window.localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Modo privado sin cuota de storage
  }
  return clean;
}

export function isValidAppsScriptUrl(url) {
  if (!url || typeof url !== 'string') {
    return false;
  }
  try {
    const parsed = new URL(url.trim());
    return (
      parsed.protocol === 'https:' &&
      parsed.hostname === 'script.google.com' &&
      parsed.pathname.includes('/macros/s/')
    );
  } catch {
    return false;
  }
}

export function loadRecentScans() {
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function appendRecentScan(entry) {
  const list = loadRecentScans();
  const next = [entry, ...list].slice(0, MAX_RECENT_ITEMS);
  try {
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignorar fallo de cuota
  }
  return next;
}

export function clearRecentScans() {
  try {
    window.localStorage.removeItem(RECENT_STORAGE_KEY);
  } catch {
    // Ignorar
  }
  return [];
}
