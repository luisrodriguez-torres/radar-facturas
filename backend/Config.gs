/**
 * Config.gs
 * Constantes del sistema, acceso a PropertiesService y lectura de parámetros
 * editables desde la pestaña `Configuracion` de Google Sheets.
 */

const APP_VERSION = '1.0.0';
const TIMEZONE_CL = 'America/Santiago';

const SHEET_NAMES = {
  DASHBOARD: 'Dashboard',
  FACTURAS: 'Facturas',
  DETALLE_ITEMS: 'Detalle_Items',
  ALERTAS_ALZAS: 'Alertas_Alzas',
  CONFIGURACION: 'Configuracion',
  ALIAS_INSUMOS: 'Alias_Insumos',
};

const PROP_KEYS = {
  GEMINI_API_KEY: 'GEMINI_API_KEY',
  ACCESS_TOKEN: 'ACCESS_TOKEN',
  LOCAL_TOKENS_JSON: 'LOCAL_TOKENS_JSON',
  SPREADSHEET_ID: 'SPREADSHEET_ID',
  GEMINI_MODEL: 'GEMINI_MODEL',
  RATE_LIMIT_PER_MIN: 'RATE_LIMIT_PER_MIN',
};

const DEFAULTS = {
  GEMINI_MODEL: 'gemini-3.5-flash-lite',
  FALLBACK_GEMINI_MODEL: 'gemini-3.8-flash',
  RATE_LIMIT_PER_MIN: 20,
  MAX_BASE64_BYTES: 12 * 1024 * 1024, // ~9 MB binarios (límite seguro para bodega + GAS + Gemini inline)
  LOCK_TIMEOUT_MS: 15000,
  CONFIG: {
    NOMBRE_LOCAL: 'Mi Local Gastronómico',
    UMBRAL_ALZA_PCT: 8,
    UMBRAL_ALTA_PCT: 15,
    UMBRAL_CRITICA_PCT: 25,
    TOLERANCIA_CUADRATURA_CLP: 50,
    IVA_CHILE_PCT: 19,
    NORMALIZAR_BOLETA_A_NETO: true,
  },
};

const ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
];

const TIPOS_DOCUMENTO_SII = [
  'FACTURA_ELECTRONICA',
  'FACTURA_EXENTA',
  'BOLETA_ELECTRONICA',
  'BOLETA_EXENTA',
  'NOTA_CREDITO',
  'GUIA_DESPACHO',
  'OTRO',
];

const CATEGORIAS_GASTRONOMIA = [
  'Licores y Destilados',
  'Cervezas y Vinos',
  'Bebidas y Mixers',
  'Proteínas',
  'Frutas y Verduras',
  'Lácteos',
  'Abarrotes',
  'Panadería y Pastelería',
  'Descartables y Aseo',
  'Otros',
];

const ESTADOS_REVISION_FACTURA = [
  'OK_AUTO',
  'PENDIENTE_REVISION',
  'REVISADO',
  'ANULADO',
];

const ESTADOS_ALERTA = [
  'PENDIENTE',
  'RECLAMADO_PROVEEDOR',
  'ACEPTADO',
  'FALSO_POSITIVO',
];

/**
 * Obtiene una propiedad obligatoria o con fallback desde ScriptProperties.
 */
function getScriptProp(key, fallbackValue) {
  const props = PropertiesService.getScriptProperties();
  const value = props.getProperty(key);
  if (value !== null && value !== '') {
    return value;
  }
  return fallbackValue !== undefined ? fallbackValue : null;
}

/**
 * Abre el Spreadsheet configurado en PropertiesService o el activo si está vinculado.
 */
function getTargetSpreadsheet() {
  const spreadsheetId = getScriptProp(PROP_KEYS.SPREADSHEET_ID, null);
  if (spreadsheetId) {
    return SpreadsheetApp.openById(spreadsheetId);
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) {
    throw new Error(
      'No se encontró Spreadsheet vinculado. Configura SPREADSHEET_ID en PropertiesService o ejecuta setupSpreadsheet() desde una hoja vinculada.'
    );
  }
  return active;
}

/**
 * Lee los parámetros editables de la pestaña `Configuracion` con fallback seguro.
 */
function getRuntimeConfig(ss) {
  const config = Object.assign({}, DEFAULTS.CONFIG);
  if (!ss) {
    return config;
  }
  const sheet = ss.getSheetByName(SHEET_NAMES.CONFIGURACION);
  if (!sheet || sheet.getLastRow() < 2) {
    return config;
  }

  const values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues();
  for (let i = 0; i < values.length; i++) {
    const key = String(values[i][0] || '').trim();
    const rawVal = values[i][1];
    if (!key || rawVal === '' || rawVal === null || rawVal === undefined) {
      continue;
    }

    if (
      key === 'UMBRAL_ALZA_PCT' ||
      key === 'UMBRAL_ALTA_PCT' ||
      key === 'UMBRAL_CRITICA_PCT' ||
      key === 'TOLERANCIA_CUADRATURA_CLP' ||
      key === 'IVA_CHILE_PCT'
    ) {
      const parsed = Number(String(rawVal).replace(',', '.'));
      if (!isNaN(parsed) && parsed >= 0) {
        config[key] = parsed;
      }
    } else if (key === 'NORMALIZAR_BOLETA_A_NETO') {
      config[key] =
        rawVal === true ||
        String(rawVal).trim().toUpperCase() === 'TRUE' ||
        String(rawVal).trim().toUpperCase() === 'SI';
    } else if (key === 'NOMBRE_LOCAL') {
      config[key] = String(rawVal).trim();
    }
  }
  return config;
}
