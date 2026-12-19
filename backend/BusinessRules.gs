/**
 * BusinessRules.gs
 * Reglas de negocio determinísticas para Chile:
 * - Normalización estricta de moneda CLP (puntos de miles -> entero, nunca 14.5)
 * - Validación y formateo de RUT chileno (Módulo 11)
 * - Normalización de empaques y unidades comparables (LITRO / KG / UNIDAD)
 * - Conversión a base neta para comparar Boleta vs Factura sin falsas alzas de +19%
 * - Cuadratura matemática independiente (tolerancia <= $50 CLP)
 * - Clave anti-duplicados con y sin folio
 */

/**
 * Convierte cualquier representación chilena de peso (CLP) a número entero.
 * Ejemplos:
 *  - "$14.500" -> 14500
 *  - "14.500" -> 14500
 *  - "$ 1.250.990" -> 1250990
 *  - "$840,50" -> 841
 *  - "-$15.000" -> -15000
 *  - 14500 -> 14500
 */
function parseClpInteger(value) {
  if (value === null || value === undefined || value === '') {
    return 0;
  }
  if (typeof value === 'number') {
    if (!isFinite(value)) {
      return 0;
    }
    return Math.round(value);
  }

  let str = String(value).trim();
  if (!str) {
    return 0;
  }

  // Eliminar símbolo $, texto CLP y espacios
  str = str.replace(/CLP/gi, '').replace(/\$/g, '').replace(/\s+/g, '');

  // Patrón negativo con paréntesis contables ej. "(14.500)"
  let sign = 1;
  if (/^\(.*\)$/.test(str)) {
    sign = -1;
    str = str.slice(1, -1);
  } else if (str.charAt(0) === '-') {
    sign = -1;
    str = str.slice(1);
  } else if (str.charAt(0) === '+') {
    str = str.slice(1);
  }

  // Caso chileno con puntos de miles y opcional coma decimal: 14.500 o 1.250.500,40
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(str)) {
    const normalized = str.replace(/\./g, '').replace(',', '.');
    return sign * Math.round(parseFloat(normalized));
  }

  // Caso con coma decimal sin miles: 840,50
  if (/^\d+,\d+$/.test(str)) {
    return sign * Math.round(parseFloat(str.replace(',', '.')));
  }

  // Caso con comas de miles estilo inglés: 14,500 o 1,250,000
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(str)) {
    return sign * Math.round(parseFloat(str.replace(/,/g, '')));
  }

  // Caso entero o decimal estándar con punto (solo si NO tiene exactamente 3 dígitos después del punto
  // cuando venía de texto de factura chilena; ej. "14.500" ya fue capturado arriba!)
  const cleaned = str.replace(/[^0-9.]/g, '');
  const parsed = parseFloat(cleaned);
  return isNaN(parsed) ? 0 : sign * Math.round(parsed);
}

/**
 * Normaliza y valida un RUT chileno aplicando algoritmo Módulo 11.
 * Retorna { valid, clean, formatted, raw }.
 */
function normalizeAndValidateRut(rawRut) {
  if (!rawRut || typeof rawRut !== 'string') {
    return { valid: false, clean: '', formatted: '', raw: '' };
  }

  const cleaned = rawRut.toUpperCase().replace(/[^0-9K]/g, '');
  if (cleaned.length < 7 || cleaned.length > 9) {
    return { valid: false, clean: cleaned, formatted: rawRut.trim(), raw: rawRut.trim() };
  }

  const body = cleaned.slice(0, -1);
  const dvProvided = cleaned.slice(-1);
  if (!/^\d+$/.test(body)) {
    return { valid: false, clean: cleaned, formatted: rawRut.trim(), raw: rawRut.trim() };
  }

  let sum = 0;
  let multiplier = 2;
  for (let i = body.length - 1; i >= 0; i--) {
    sum += parseInt(body.charAt(i), 10) * multiplier;
    multiplier = multiplier === 7 ? 2 : multiplier + 1;
  }

  const mod = 11 - (sum % 11);
  const dvExpected = mod === 11 ? '0' : mod === 10 ? 'K' : String(mod);
  const valid = dvProvided === dvExpected;

  const formattedBody = body.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return {
    valid: valid,
    clean: body + '-' + dvProvided,
    formatted: formattedBody + '-' + dvProvided,
    raw: rawRut.trim(),
  };
}

/**
 * Normaliza folio eliminando ceros a la izquierda y espacios/puntos.
 */
function normalizeFolio(rawFolio) {
  if (rawFolio === null || rawFolio === undefined) {
    return '';
  }
  const digits = String(rawFolio).replace(/[^0-9A-Za-z]/g, '').replace(/^0+(?=\d)/, '');
  return digits;
}

/**
 * Normaliza texto de insumo a slug estable para matching histórico.
 */
function slugifyInsumo(text) {
  if (!text) {
    return 'insumo_sin_nombre';
  }
  return String(text)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'insumo_sin_nombre';
}

/**
 * Fallback determinístico de empaque desde texto libre chileno
 * (solo se usa si el modelo devolvió factor_empaque inválido/ausente).
 * Detecta patrones como: "12x750ml", "24x350cc", "6x1.5L", "Malla 10kg", "Bidon 5L", "Bandeja 30u".
 */
function inferPackagingFromText(text) {
  if (!text) {
    return null;
  }
  const src = String(text).toLowerCase().replace(',', '.');

  // Patrón NxVolumen: "12x750ml", "24 x 350 cc", "6x1.5l", "12x1lt"
  const multiVol = src.match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(ml|cc|l|lt|lts|litro|litros)\b/);
  if (multiVol) {
    const count = parseFloat(multiVol[1]);
    const vol = parseFloat(multiVol[2]);
    const unit = multiVol[3];
    const liters = (unit === 'ml' || unit === 'cc') ? (count * vol) / 1000 : count * vol;
    return {
      factor_empaque: roundDecimal(liters, 3),
      unidad_base: 'LITRO',
      detalle_empaque: multiVol[0].replace(/\s+/g, ''),
    };
  }

  // Patrón NxPeso: "10x500g", "6x1kg"
  const multiWeight = src.match(/(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(g|gr|grs|kg|kilo|kilos)\b/);
  if (multiWeight) {
    const count = parseFloat(multiWeight[1]);
    const weight = parseFloat(multiWeight[2]);
    const unit = multiWeight[3];
    const kg = (unit === 'g' || unit === 'gr' || unit === 'grs') ? (count * weight) / 1000 : count * weight;
    return {
      factor_empaque: roundDecimal(kg, 3),
      unidad_base: 'KG',
      detalle_empaque: multiWeight[0].replace(/\s+/g, ''),
    };
  }

  // Patrón empaque por peso: "malla 10kg", "saco 25 kg", "caja 15kg"
  const packWeight = src.match(/(?:malla|saco|caja|bolsa|balde|pote|paquete)?\s*(\d+(?:\.\d+)?)\s*(kg|kilo|kilos|g|gr|grs)\b/);
  if (packWeight) {
    const weight = parseFloat(packWeight[1]);
    const unit = packWeight[2];
    const kg = (unit === 'g' || unit === 'gr' || unit === 'grs') ? weight / 1000 : weight;
    return {
      factor_empaque: roundDecimal(kg, 3),
      unidad_base: 'KG',
      detalle_empaque: packWeight[0].trim(),
    };
  }

  // Patrón empaque por volumen simple: "bidon 5l", "botella 750ml", "barril 30lt"
  const packVol = src.match(/(?:bidon|bidón|botella|barril|keg|caja|envase|tetrapack)?\s*(\d+(?:\.\d+)?)\s*(ml|cc|l|lt|lts|litro|litros)\b/);
  if (packVol) {
    const vol = parseFloat(packVol[1]);
    const unit = packVol[2];
    const liters = (unit === 'ml' || unit === 'cc') ? vol / 1000 : vol;
    return {
      factor_empaque: roundDecimal(liters, 3),
      unidad_base: 'LITRO',
      detalle_empaque: packVol[0].trim(),
    };
  }

  // Patrón empaque por unidades: "bandeja 30u", "display 24 unid", "caja 12 un"
  const packUnits = src.match(/(?:caja|pack|display|bandeja|bolsa|tira)\s*(?:de\s*)?(\d+)\s*(?:u|un|und|unid|unidades|botellas|latas)\b/);
  if (packUnits) {
    return {
      factor_empaque: parseInt(packUnits[1], 10),
      unidad_base: 'UNIDAD',
      detalle_empaque: packUnits[0].trim(),
    };
  }

  return null;
}

function roundDecimal(num, decimals) {
  const factor = Math.pow(10, decimals || 3);
  return Math.round(num * factor) / factor;
}

/**
 * Busca si existe una regla manual en `Alias_Insumos` para un proveedor/descripción.
 */
function matchInsumoAlias(rutClean, descripcionOriginal, nombreNormalizado, aliases) {
  if (!aliases || !aliases.length) {
    return null;
  }
  const targetDesc = String(descripcionOriginal || '').toUpperCase();
  const targetName = String(nombreNormalizado || '').toUpperCase();

  for (let i = 0; i < aliases.length; i++) {
    const alias = aliases[i];
    const aliasRut = String(alias.rut_proveedor || '*').trim().toUpperCase();
    if (aliasRut !== '*' && aliasRut !== String(rutClean || '').toUpperCase()) {
      continue;
    }
    const pattern = String(alias.texto_contiene || '').trim().toUpperCase();
    if (!pattern) {
      continue;
    }
    if (targetDesc.indexOf(pattern) !== -1 || targetName.indexOf(pattern) !== -1) {
      return alias;
    }
  }
  return null;
}

/**
 * Normaliza un ítem extraído, calcula su cantidad base total y el precio comparable neto CLP.
 */
function normalizeInvoiceItem(rawItem, context, config, aliases) {
  const descripcionOriginal = String(rawItem.descripcion_original || '').trim() || 'Ítem sin descripción';
  let nombreNormalizado = String(rawItem.nombre_normalizado || descripcionOriginal).trim();
  const categoria = CATEGORIAS_GASTRONOMIA.indexOf(rawItem.categoria_sugerida) !== -1
    ? rawItem.categoria_sugerida
    : 'Otros';

  let cantidadFacturada = Number(rawItem.cantidad_facturada);
  if (!isFinite(cantidadFacturada) || cantidadFacturada <= 0) {
    cantidadFacturada = 1;
  }

  const unidadMedida = String(rawItem.unidad_medida || 'UNIDAD').toUpperCase();
  let factorEmpaque = Number(rawItem.factor_empaque);
  let unidadBase = String(rawItem.unidad_base || '').toUpperCase();
  let detalleEmpaque = rawItem.detalle_empaque ? String(rawItem.detalle_empaque).trim() : '';

  if (['LITRO', 'KG', 'UNIDAD'].indexOf(unidadBase) === -1) {
    if (unidadMedida === 'LITRO' || unidadMedida === 'ML') {
      unidadBase = 'LITRO';
    } else if (unidadMedida === 'KG' || unidadMedida === 'GRAMO') {
      unidadBase = 'KG';
    } else {
      unidadBase = 'UNIDAD';
    }
  }

  // Fallback determinístico si factor_empaque vino ausente o <= 0
  if (!isFinite(factorEmpaque) || factorEmpaque <= 0) {
    const inferred = inferPackagingFromText(descripcionOriginal);
    if (inferred) {
      factorEmpaque = inferred.factor_empaque;
      unidadBase = inferred.unidad_base;
      detalleEmpaque = detalleEmpaque || inferred.detalle_empaque;
    } else if (unidadMedida === 'ML' || unidadMedida === 'GRAMO') {
      factorEmpaque = 0.001;
    } else {
      factorEmpaque = 1;
    }
  }

  // Aplicar override desde pestaña `Alias_Insumos` si el dueño configuró uno
  const alias = matchInsumoAlias(context.rutClean, descripcionOriginal, nombreNormalizado, aliases);
  if (alias) {
    if (alias.nombre_canonico) {
      nombreNormalizado = alias.nombre_canonico;
    }
    if (alias.factor_empaque_override && Number(alias.factor_empaque_override) > 0) {
      factorEmpaque = Number(alias.factor_empaque_override);
    }
    if (alias.unidad_base_override && ['LITRO', 'KG', 'UNIDAD'].indexOf(alias.unidad_base_override) !== -1) {
      unidadBase = alias.unidad_base_override;
    }
  }

  const precioUnitarioFacturado = parseClpInteger(rawItem.precio_unitario_facturado_clp);
  const descuentoLinea = Math.max(0, parseClpInteger(rawItem.descuento_linea_clp));
  let subtotalLinea = parseClpInteger(rawItem.subtotal_linea_clp);
  if (subtotalLinea === 0 && precioUnitarioFacturado > 0) {
    subtotalLinea = Math.round(precioUnitarioFacturado * cantidadFacturada) - descuentoLinea;
  }

  const esExento = Boolean(rawItem.es_exento) ||
    context.tipoDocumento === 'FACTURA_EXENTA' ||
    context.tipoDocumento === 'BOLETA_EXENTA';

  const cantidadBaseTotal = roundDecimal(cantidadFacturada * factorEmpaque, 3);

  // Normalización tributaria para comparar peras con peras (Boleta afecta -> Neto)
  const ivaRate = (Number(config.IVA_CHILE_PCT) || 19) / 100;
  let subtotalNetoComparable = subtotalLinea;
  if (context.preciosIncluyenIva && !esExento && config.NORMALIZAR_BOLETA_A_NETO) {
    subtotalNetoComparable = subtotalLinea / (1 + ivaRate);
  }

  const precioComparableNetoClp = cantidadBaseTotal > 0
    ? Math.round(subtotalNetoComparable / cantidadBaseTotal)
    : 0;

  const claveInsumo = (context.rutClean || 'SIN_RUT') + '|' + slugifyInsumo(nombreNormalizado) + '|' + unidadBase;

  return {
    descripcion_original: descripcionOriginal,
    nombre_normalizado: nombreNormalizado,
    categoria: categoria,
    cantidad_facturada: roundDecimal(cantidadFacturada, 3),
    unidad_medida: unidadMedida,
    detalle_empaque: detalleEmpaque,
    factor_empaque: roundDecimal(factorEmpaque, 3),
    unidad_base: unidadBase,
    cantidad_base_total: cantidadBaseTotal,
    precio_unitario_facturado_clp: precioUnitarioFacturado,
    descuento_linea_clp: descuentoLinea,
    subtotal_linea_clp: subtotalLinea,
    precio_comparable_neto_clp: precioComparableNetoClp,
    es_exento: esExento,
    legibilidad_item: rawItem.legibilidad_item || 'ALTA',
    clave_insumo: claveInsumo,
  };
}

/**
 * Construye clave única de deduplicación:
 * - Con RUT y Folio: `DTE|<RUT_CLEAN>|<TIPO_DOC>|<FOLIO>`
 * - Sin Folio (ej. boleta sin folio legible): `NOFOLIO|<RUT_OR_SINRUT>|<FECHA>|<TOTAL>|<HASH8>`
 */
function buildDedupKey(normalizedDoc, fileHash) {
  const rutPart = normalizedDoc.rut_clean || 'SIN_RUT';
  const tipoPart = normalizedDoc.tipo_documento || 'OTRO';
  const folioPart = normalizeFolio(normalizedDoc.folio);

  if (normalizedDoc.rut_clean && folioPart) {
    return 'DTE|' + rutPart + '|' + tipoPart + '|' + folioPart;
  }

  const fechaPart = normalizedDoc.fecha_emision || 'SIN_FECHA';
  const totalPart = String(normalizedDoc.monto_total_clp || 0);
  const hash8 = String(fileHash || '00000000').slice(0, 8).toLowerCase();
  return 'NOFOLIO|' + rutPart + '|' + fechaPart + '|' + totalPart + '|' + hash8;
}

/**
 * Procesa y audita determinísticamente toda la respuesta JSON de Gemini.
 * Nunca bloquea el guardado: cualquier descuadre > $50 CLP o anomalía marca
 * `requiere_revision = true` y explica el motivo en `observaciones_ia`.
 */
function validateAndNormalizeInvoice(geminiPayload, config, aliases, fileHash) {
  const cfg = Object.assign({}, DEFAULTS.CONFIG, config || {});
  const tolerancia = Number(cfg.TOLERANCIA_CUADRATURA_CLP);
  const toleranciaClp = isFinite(tolerancia) ? tolerancia : 50;

  const calidad = geminiPayload.calidad_lectura || {};
  const emisor = geminiPayload.emisor || {};
  const doc = geminiPayload.documento || {};
  const totales = geminiPayload.totales_documento || {};
  const evalFinal = geminiPayload.evaluacion_final || {};

  const rutInfo = normalizeAndValidateRut(emisor.rut_proveedor || '');
  const tipoDocumento = TIPOS_DOCUMENTO_SII.indexOf(doc.tipo_documento) !== -1
    ? doc.tipo_documento
    : 'OTRO';
  const folioClean = normalizeFolio(doc.folio);

  const fechaEmision = /^\d{4}-\d{2}-\d{2}$/.test(String(doc.fecha_emision || ''))
    ? String(doc.fecha_emision)
    : Utilities_formatTodayCl();
  const mesContable = fechaEmision.slice(0, 7);

  const preciosIncluyenIva = typeof doc.precios_detalle_incluyen_iva === 'boolean'
    ? doc.precios_detalle_incluyen_iva
    : (tipoDocumento === 'BOLETA_ELECTRONICA');

  const montoNeto = parseClpInteger(totales.monto_neto_clp);
  const montoExento = parseClpInteger(totales.monto_exento_clp);
  const descuentoGlobal = Math.max(0, parseClpInteger(totales.descuento_global_clp));
  const iva19 = parseClpInteger(totales.iva_19_clp);
  const impAdicTotal = parseClpInteger(totales.impuestos_adicionales_total_clp);
  const montoTotal = parseClpInteger(totales.monto_total_clp);

  const rawItems = Array.isArray(geminiPayload.items) ? geminiPayload.items : [];
  const itemContext = {
    rutClean: rutInfo.clean,
    tipoDocumento: tipoDocumento,
    preciosIncluyenIva: preciosIncluyenIva,
  };

  const normalizedItems = [];
  let sumaLineas = 0;
  let hayItemBajaLegibilidad = false;

  for (let i = 0; i < rawItems.length; i++) {
    const item = normalizeInvoiceItem(rawItems[i], itemContext, cfg, aliases);
    normalizedItems.push(item);
    sumaLineas += item.subtotal_linea_clp;
    if (item.legibilidad_item === 'BAJA') {
      hayItemBajaLegibilidad = true;
    }
  }

  // Verificación matemática determinística #1: Suma de líneas vs base del documento
  const baseEsperadaItems = preciosIncluyenIva
    ? montoTotal + descuentoGlobal
    : montoNeto + montoExento + descuentoGlobal;
  const difItemsVsBase = sumaLineas - baseEsperadaItems;

  // Verificación matemática determinística #2: Cuadratura de totales tributarios
  const totalTributarioEsperado = montoNeto + montoExento + iva19 + impAdicTotal;
  const difTotalesTributarios = totalTributarioEsperado - montoTotal;

  // Verificación matemática determinística #3: IVA 19% en Factura Electrónica afecta
  const ivaEsperado = Math.round(montoNeto * ((Number(cfg.IVA_CHILE_PCT) || 19) / 100));
  const difIva = (tipoDocumento === 'FACTURA_ELECTRONICA' && montoNeto > 0)
    ? Math.abs(iva19 - ivaEsperado)
    : 0;

  const motivos = Array.isArray(evalFinal.motivos_revision)
    ? evalFinal.motivos_revision.slice()
    : [];
  const observaciones = [];
  if (evalFinal.observaciones_ia && String(evalFinal.observaciones_ia).trim()) {
    observaciones.push(String(evalFinal.observaciones_ia).trim());
  }

  let requiereRevision = Boolean(evalFinal.requiere_revision);

  function addRevisionReason(code, text) {
    requiereRevision = true;
    if (motivos.indexOf(code) === -1) {
      motivos.push(code);
    }
    if (text && observaciones.join(' ').indexOf(text) === -1) {
      observaciones.push(text);
    }
  }

  if (calidad.es_documento_tributario === false) {
    addRevisionReason(
      'DOCUMENTO_NO_ESTANDAR',
      'La imagen/PDF no parece un documento tributario estándar del SII.'
    );
  }
  if (calidad.nivel_legibilidad === 'BAJA' || hayItemBajaLegibilidad) {
    addRevisionReason(
      'CAMPO_ILEGIBLE',
      'Legibilidad baja en uno o más campos' +
        (Array.isArray(calidad.campos_dudosos_o_ilegibles) && calidad.campos_dudosos_o_ilegibles.length
          ? ' (' + calidad.campos_dudosos_o_ilegibles.join(', ') + ').'
          : '.')
    );
  }
  if (!rutInfo.valid) {
    addRevisionReason(
      'RUT_DUDOSO',
      'RUT emisor ausente o con dígito verificador inválido (' + (emisor.rut_proveedor || 'vacío') + ').'
    );
  }
  if (!folioClean) {
    addRevisionReason('FOLIO_FALTANTE', 'Folio no encontrado o ilegible en el documento.');
  }
  if (!doc.fecha_emision || !/^\d{4}-\d{2}-\d{2}$/.test(String(doc.fecha_emision))) {
    addRevisionReason('CAMPO_ILEGIBLE', 'Fecha de emisión ilegible; se usó fecha de carga.');
  }
  if (normalizedItems.length === 0) {
    addRevisionReason('CAMPO_ILEGIBLE', 'No se pudieron extraer líneas de ítems del documento.');
  }
  if (montoTotal <= 0) {
    addRevisionReason('DIFERENCIA_MATEMATICA', 'Monto total igual a $0 o ilegible.');
  }
  if (Math.abs(difItemsVsBase) > toleranciaClp) {
    addRevisionReason(
      'DIFERENCIA_MATEMATICA',
      'Descuadre de $' + Math.abs(difItemsVsBase) + ' CLP entre suma de líneas ($' + sumaLineas + ') y base documento ($' + baseEsperadaItems + ').'
    );
  }
  if (Math.abs(difTotalesTributarios) > toleranciaClp && montoTotal > 0 && (montoNeto > 0 || montoExento > 0)) {
    addRevisionReason(
      'DIFERENCIA_MATEMATICA',
      'Descuadre tributario de $' + Math.abs(difTotalesTributarios) + ' CLP entre Neto+Exento+IVA+ILA ($' + totalTributarioEsperado + ') y Total ($' + montoTotal + ').'
    );
  }
  if (difIva > toleranciaClp) {
    addRevisionReason(
      'DIFERENCIA_MATEMATICA',
      'IVA leído ($' + iva19 + ') difiere en $' + difIva + ' CLP del 19% calculado ($' + ivaEsperado + ').'
    );
  }
  if (impAdicTotal > 0 && motivos.indexOf('IMPUESTO_ADICIONAL_DETECTADO') === -1) {
    motivos.push('IMPUESTO_ADICIONAL_DETECTADO');
    observaciones.push('Incluye impuestos adicionales (ILA/otros) por $' + impAdicTotal + ' CLP.');
  }

  const normalizedDoc = {
    fecha_emision: fechaEmision,
    mes_contable: mesContable,
    rut_proveedor: rutInfo.formatted || (emisor.rut_proveedor || 'SIN_RUT'),
    rut_clean: rutInfo.clean,
    rut_valido: rutInfo.valid,
    razon_social: String(emisor.razon_social || 'Proveedor sin identificar').trim(),
    tipo_documento: tipoDocumento,
    folio: folioClean || 'SIN_FOLIO',
    precios_detalle_incluyen_iva: preciosIncluyenIva,
    monto_neto_clp: montoNeto,
    monto_exento_clp: montoExento,
    descuento_global_clp: descuentoGlobal,
    iva_19_clp: iva19,
    impuestos_adicionales_clp: impAdicTotal,
    impuestos_adicionales_detalle: Array.isArray(totales.impuestos_adicionales_detalle)
      ? totales.impuestos_adicionales_detalle
      : [],
    monto_total_clp: montoTotal,
    suma_lineas_clp: sumaLineas,
    diferencia_cuadratura_clp: difItemsVsBase,
    cant_items: normalizedItems.length,
    requiere_revision: requiereRevision,
    motivos_revision: motivos,
    observaciones_ia: observaciones.join(' | ').trim(),
    estado_revision: requiereRevision ? 'PENDIENTE_REVISION' : 'OK_AUTO',
  };

  normalizedDoc.clave_dedup = buildDedupKey(normalizedDoc, fileHash);

  return {
    documento: normalizedDoc,
    items: normalizedItems,
  };
}

/**
 * Calcula la variación de precio comparable contra el último histórico.
 */
function computePriceVariation(currentPriceClp, previousPriceClp, quantityBaseTotal, config) {
  const cfg = Object.assign({}, DEFAULTS.CONFIG, config || {});
  const umbralAlerta = Number(cfg.UMBRAL_ALZA_PCT) || 8;
  const umbralAlta = Number(cfg.UMBRAL_ALTA_PCT) || 15;
  const umbralCritica = Number(cfg.UMBRAL_CRITICA_PCT) || 25;

  if (!previousPriceClp || previousPriceClp <= 0 || !currentPriceClp || currentPriceClp <= 0) {
    return {
      tiene_historico: false,
      precio_anterior_clp: null,
      variacion_ratio: null,
      variacion_pct: null,
      disparo_alerta: false,
      severidad: null,
      impacto_compra_clp: 0,
    };
  }

  const ratio = (currentPriceClp - previousPriceClp) / previousPriceClp;
  const pct = roundDecimal(ratio * 100, 1);
  const disparoAlerta = pct >= umbralAlerta;
  const impactoCompra = Math.round((currentPriceClp - previousPriceClp) * (Number(quantityBaseTotal) || 0));

  let severidad = null;
  if (disparoAlerta) {
    if (pct >= umbralCritica) {
      severidad = 'CRITICA';
    } else if (pct >= umbralAlta) {
      severidad = 'ALTA';
    } else {
      severidad = 'MEDIA';
    }
  }

  return {
    tiene_historico: true,
    precio_anterior_clp: Math.round(previousPriceClp),
    variacion_ratio: roundDecimal(ratio, 4),
    variacion_pct: pct,
    disparo_alerta: disparoAlerta,
    severidad: severidad,
    impacto_compra_clp: impactoCompra,
  };
}

/**
 * Fecha actual YYYY-MM-DD en zona horaria Chile (compatible con Apps Script y Node tests).
 */
function Utilities_formatTodayCl() {
  if (typeof Utilities !== 'undefined' && typeof Utilities.formatDate === 'function') {
    return Utilities.formatDate(new Date(), TIMEZONE_CL, 'yyyy-MM-dd');
  }
  const now = new Date();
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}
