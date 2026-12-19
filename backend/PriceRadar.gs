/**
 * PriceRadar.gs
 * Motor de comparación histórica y generación de alertas de alza de precios.
 * Compara cada ítem normalizado contra la última compra válida del mismo
 * proveedor + insumo + unidad base comparable.
 */

/**
 * Evalúa los ítems normalizados de una factura contra el mapa histórico de precios.
 *
 * @param {Object} normalizedInvoice Resultado de validateAndNormalizeInvoice()
 * @param {Object<string, {precio_comparable_neto_clp: number, fecha_emision: string, folio: string}>} historyMap
 * @param {Object} config Configuración runtime desde `Configuracion`
 * @param {string} invoiceId ID único de la factura actual
 * @param {string} timestampStr Timestamp formateado America/Santiago
 * @returns {{ enrichedItems: Array<Object>, alertas: Array<Object>, bajas_detectadas: Array<Object> }}
 */
function evaluatePriceRadar(normalizedInvoice, historyMap, config, invoiceId, timestampStr) {
  const doc = normalizedInvoice.documento;
  const items = normalizedInvoice.items || [];
  const safeHistory = historyMap || {};

  const enrichedItems = [];
  const alertas = [];
  const bajasDetectadas = [];

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const itemId = invoiceId + '-' + String(i + 1).padStart(2, '0');
    const prev = safeHistory[item.clave_insumo] || null;

    const comparison = computePriceVariation(
      item.precio_comparable_neto_clp,
      prev ? prev.precio_comparable_neto_clp : null,
      item.cantidad_base_total,
      config
    );

    const enriched = Object.assign({}, item, {
      id_item: itemId,
      id_factura: invoiceId,
      precio_anterior_clp: comparison.precio_anterior_clp,
      fecha_anterior: prev ? prev.fecha_emision : null,
      variacion_ratio: comparison.variacion_ratio,
      variacion_pct: comparison.variacion_pct,
      disparo_alerta: comparison.disparo_alerta,
      severidad: comparison.severidad,
      impacto_compra_clp: comparison.impacto_compra_clp,
    });

    enrichedItems.push(enriched);

    if (comparison.disparo_alerta) {
      const alertId = 'ALT-' + invoiceId.replace(/^FAC-/, '') + '-' + String(alertas.length + 1).padStart(2, '0');
      alertas.push({
        id_alerta: alertId,
        timestamp_alerta: timestampStr,
        fecha_factura: doc.fecha_emision,
        id_factura: invoiceId,
        folio: doc.folio,
        razon_social: doc.razon_social,
        insumo: item.nombre_normalizado,
        descripcion_original: item.descripcion_original,
        detalle_empaque: item.detalle_empaque,
        unidad_base: item.unidad_base,
        precio_anterior_clp: comparison.precio_anterior_clp,
        precio_actual_clp: item.precio_comparable_neto_clp,
        fecha_anterior: prev ? prev.fecha_emision : null,
        variacion_ratio: comparison.variacion_ratio,
        variacion_pct: comparison.variacion_pct,
        impacto_compra_clp: comparison.impacto_compra_clp,
        severidad: comparison.severidad,
        estado: 'PENDIENTE',
        notas_dueno: '',
      });
    } else if (comparison.tiene_historico && comparison.variacion_pct <= -5) {
      bajasDetectadas.push({
        insumo: item.nombre_normalizado,
        unidad_base: item.unidad_base,
        precio_anterior_clp: comparison.precio_anterior_clp,
        precio_actual_clp: item.precio_comparable_neto_clp,
        variacion_pct: comparison.variacion_pct,
        ahorro_compra_clp: Math.abs(comparison.impacto_compra_clp),
      });
    }
  }

  return {
    enrichedItems: enrichedItems,
    alertas: alertas,
    bajas_detectadas: bajasDetectadas,
  };
}
