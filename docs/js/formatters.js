/**
 * formatters.js
 * Formateo consistente para Chile (CLP enteros con puntos de miles, porcentajes,
 * tamaños de archivo y etiquetas legibles de DTE SII).
 */

const clpFormatter = new Intl.NumberFormat('es-CL', {
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
});

export function formatClp(amount) {
  const num = Math.round(Number(amount) || 0);
  const absFormatted = clpFormatter.format(Math.abs(num));
  return (num < 0 ? '-$' : '$') + absFormatted;
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) {
    return `${value} B`;
  }
  if (value < 1024 * 1024) {
    return `${Math.round(value / 1024)} KB`;
  }
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatPercent(pct) {
  if (pct === null || pct === undefined || !isFinite(Number(pct))) {
    return 'Nuevo';
  }
  const num = Number(pct);
  const sign = num > 0 ? '+' : '';
  return `${sign}${num.toFixed(1).replace('.', ',')}%`;
}

export function formatDocType(tipo) {
  const labels = {
    FACTURA_ELECTRONICA: 'Factura Electrónica',
    FACTURA_EXENTA: 'Factura Exenta',
    BOLETA_ELECTRONICA: 'Boleta Electrónica',
    BOLETA_EXENTA: 'Boleta Exenta',
    NOTA_CREDITO: 'Nota de Crédito',
    GUIA_DESPACHO: 'Guía de Despacho',
    OTRO: 'Documento',
  };
  return labels[tipo] || tipo || 'Documento';
}

export function formatUnitBase(unit) {
  const map = {
    LITRO: 'L',
    KG: 'kg',
    UNIDAD: 'unid',
  };
  return map[unit] || unit || 'unid';
}

export function formatNumber(n) {
  const num = Number(n);
  if (!isFinite(num)) {
    return '0';
  }
  return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, '').replace('.', ',');
}
