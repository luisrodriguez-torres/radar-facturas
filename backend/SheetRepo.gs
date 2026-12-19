/**
 * SheetRepo.gs
 * Capa de acceso a datos sobre Google Sheets con lecturas/escrituras batch
 * optimizadas y manejo seguro contra Formula Injection.
 */

/**
 * Busca si un archivo (por SHA-256) ya fue procesado con éxito (no anulado).
 */
function findDuplicateByFileHash(ss, fileHash) {
  if (!fileHash) {
    return null;
  }
  const sheet = ss.getSheetByName(SHEET_NAMES.FACTURAS);
  if (!sheet || sheet.getLastRow() < 2) {
    return null;
  }

  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 22).getValues();
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    const estado = String(row[18] || '');
    const storedHash = String(row[20] || '');
    if (estado !== 'ANULADO' && storedHash && storedHash === fileHash) {
      return mapExistingInvoiceSummary(row);
    }
  }
  return null;
}

/**
 * Busca si un documento ya existe por su `Clave_Dedup` (RUT+Tipo+Folio o fallback sin folio).
 */
function findDuplicateByDedupKey(ss, dedupKey) {
  if (!dedupKey) {
    return null;
  }
  const sheet = ss.getSheetByName(SHEET_NAMES.FACTURAS);
  if (!sheet || sheet.getLastRow() < 2) {
    return null;
  }

  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 22).getValues();
  for (let i = rows.length - 1; i >= 0; i--) {
    const row = rows[i];
    const estado = String(row[18] || '');
    const storedKey = String(row[19] || '');
    if (estado !== 'ANULADO' && storedKey && storedKey === dedupKey) {
      return mapExistingInvoiceSummary(row);
    }
  }
  return null;
}

function mapExistingInvoiceSummary(row) {
  return {
    id_factura: String(row[0] || ''),
    timestamp_carga: String(row[1] || ''),
    fecha_emision: String(row[2] || ''),
    rut_proveedor: String(row[4] || ''),
    razon_social: String(row[5] || ''),
    tipo_documento: String(row[6] || ''),
    folio: String(row[7] || ''),
    monto_total_clp: Number(row[12] || 0),
    estado_revision: String(row[18] || ''),
  };
}

/**
 * Lee las reglas de unificación de nombres desde la pestaña `Alias_Insumos`.
 */
function getInsumoAliases(ss) {
  const sheet = ss.getSheetByName(SHEET_NAMES.ALIAS_INSUMOS);
  if (!sheet || sheet.getLastRow() < 2) {
    return [];
  }
  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getValues();
  const aliases = [];
  for (let i = 0; i < rows.length; i++) {
    const pattern = String(rows[i][1] || '').trim();
    const canonical = String(rows[i][2] || '').trim();
    if (!pattern || !canonical) {
      continue;
    }
    aliases.push({
      rut_proveedor: String(rows[i][0] || '*').trim(),
      texto_contiene: pattern,
      nombre_canonico: canonical,
      factor_empaque_override: rows[i][3] ? Number(rows[i][3]) : null,
      unidad_base_override: rows[i][4] ? String(rows[i][4]).trim().toUpperCase() : null,
    });
  }
  return aliases;
}

/**
 * Construye un mapa con el último precio comparable neto CLP por `Clave_Insumo`,
 * excluyendo facturas con estado `ANULADO`.
 */
function getLatestItemPricesMap(ss) {
  const canceledIds = {};
  const facturasSheet = ss.getSheetByName(SHEET_NAMES.FACTURAS);
  if (facturasSheet && facturasSheet.getLastRow() >= 2) {
    const fRows = facturasSheet.getRange(2, 1, facturasSheet.getLastRow() - 1, 19).getValues();
    for (let i = 0; i < fRows.length; i++) {
      if (String(fRows[i][18] || '') === 'ANULADO') {
        canceledIds[String(fRows[i][0])] = true;
      }
    }
  }

  const itemsSheet = ss.getSheetByName(SHEET_NAMES.DETALLE_ITEMS);
  if (!itemsSheet || itemsSheet.getLastRow() < 2) {
    return {};
  }

  const rows = itemsSheet.getRange(2, 1, itemsSheet.getLastRow() - 1, 18).getValues();
  const historyMap = {};

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const idFactura = String(row[1] || '');
    if (canceledIds[idFactura]) {
      continue;
    }

    const claveInsumo = String(row[5] || '').trim();
    const precioComparable = Number(row[17] || 0);
    const fechaEmision = String(row[2] || '');
    if (!claveInsumo || !isFinite(precioComparable) || precioComparable <= 0) {
      continue;
    }

    const existing = historyMap[claveInsumo];
    // Conservar la compra con fecha más reciente (en empate, la fila más reciente)
    if (!existing || fechaEmision >= existing.fecha_emision) {
      historyMap[claveInsumo] = {
        precio_comparable_neto_clp: Math.round(precioComparable),
        fecha_emision: fechaEmision,
        id_factura: idFactura,
      };
    }
  }

  return historyMap;
}

/**
 * Guarda cabecera, detalle de ítems y alertas en operaciones batch.
 * Debe ejecutarse dentro de un LockService activo.
 */
function persistInvoiceBundle(ss, invoiceId, timestampStr, doc, enrichedItems, alertas, fileHash, localLabel) {
  const facturasSheet = ss.getSheetByName(SHEET_NAMES.FACTURAS);
  const itemsSheet = ss.getSheetByName(SHEET_NAMES.DETALLE_ITEMS);
  const alertasSheet = ss.getSheetByName(SHEET_NAMES.ALERTAS_ALZAS);

  if (!facturasSheet || !itemsSheet || !alertasSheet) {
    throw new Error('SPREADSHEET_NOT_INITIALIZED: Ejecuta setupSpreadsheet() antes de recibir facturas.');
  }

  // 1. Insertar cabecera en `Facturas` (22 columnas A:V)
  const facturaRow = [
    invoiceId,
    timestampStr,
    doc.fecha_emision,
    doc.mes_contable,
    sanitizeForSheet(doc.rut_proveedor),
    sanitizeForSheet(doc.razon_social),
    doc.tipo_documento,
    sanitizeForSheet(String(doc.folio)),
    doc.monto_neto_clp,
    doc.monto_exento_clp,
    doc.iva_19_clp,
    doc.impuestos_adicionales_clp,
    doc.monto_total_clp,
    doc.suma_lineas_clp,
    doc.diferencia_cuadratura_clp,
    doc.cant_items,
    doc.requiere_revision,
    sanitizeForSheet(doc.observaciones_ia),
    doc.estado_revision,
    sanitizeForSheet(doc.clave_dedup),
    sanitizeForSheet(fileHash || ''),
    sanitizeForSheet(localLabel || 'Local Principal'),
  ];

  const nextFacturaRow = facturasSheet.getLastRow() + 1;
  facturasSheet.getRange(nextFacturaRow, 1, 1, facturaRow.length).setValues([facturaRow]);

  // 2. Insertar líneas en `Detalle_Items` (21 columnas A:U)
  if (enrichedItems.length > 0) {
    const itemMatrix = enrichedItems.map(function (item) {
      return [
        item.id_item,
        invoiceId,
        doc.fecha_emision,
        sanitizeForSheet(doc.rut_proveedor),
        sanitizeForSheet(doc.razon_social),
        sanitizeForSheet(item.clave_insumo),
        sanitizeForSheet(item.descripcion_original),
        sanitizeForSheet(item.nombre_normalizado),
        item.categoria,
        item.cantidad_facturada,
        item.unidad_medida,
        sanitizeForSheet(item.detalle_empaque),
        item.factor_empaque,
        item.unidad_base,
        item.cantidad_base_total,
        item.precio_unitario_facturado_clp,
        item.subtotal_linea_clp,
        item.precio_comparable_neto_clp,
        item.precio_anterior_clp !== null ? item.precio_anterior_clp : '',
        item.variacion_ratio !== null ? item.variacion_ratio : '',
        item.disparo_alerta,
      ];
    });
    const nextItemRow = itemsSheet.getLastRow() + 1;
    itemsSheet.getRange(nextItemRow, 1, itemMatrix.length, 21).setValues(itemMatrix);
  }

  // 3. Insertar alertas en `Alertas_Alzas` (15 columnas A:O)
  if (alertas.length > 0) {
    const alertMatrix = alertas.map(function (alerta) {
      return [
        alerta.id_alerta,
        alerta.timestamp_alerta,
        alerta.fecha_factura,
        alerta.id_factura,
        sanitizeForSheet(String(alerta.folio)),
        sanitizeForSheet(alerta.razon_social),
        sanitizeForSheet(alerta.insumo),
        alerta.unidad_base,
        alerta.precio_anterior_clp,
        alerta.precio_actual_clp,
        alerta.variacion_ratio,
        alerta.impacto_compra_clp,
        alerta.severidad,
        alerta.estado,
        '',
      ];
    });
    const nextAlertRow = alertasSheet.getLastRow() + 1;
    alertasSheet.getRange(nextAlertRow, 1, alertMatrix.length, 15).setValues(alertMatrix);
  }
}

/**
 * Devuelve las últimas N facturas registradas para vista rápida en el móvil.
 */
function getRecentInvoices(ss, limit) {
  const maxRows = Math.min(Math.max(Number(limit) || 10, 1), 30);
  const sheet = ss.getSheetByName(SHEET_NAMES.FACTURAS);
  if (!sheet || sheet.getLastRow() < 2) {
    return [];
  }
  const totalDataRows = sheet.getLastRow() - 1;
  const startRow = Math.max(2, sheet.getLastRow() - maxRows + 1);
  const count = sheet.getLastRow() - startRow + 1;
  const rows = sheet.getRange(startRow, 1, count, 19).getValues();

  const list = [];
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    list.push({
      id_factura: String(r[0] || ''),
      fecha_emision: String(r[2] || ''),
      razon_social: String(r[5] || ''),
      tipo_documento: String(r[6] || ''),
      folio: String(r[7] || ''),
      monto_total_clp: Number(r[12] || 0),
      cant_items: Number(r[15] || 0),
      requiere_revision: Boolean(r[16]),
      estado_revision: String(r[18] || ''),
    });
  }
  return list;
}
