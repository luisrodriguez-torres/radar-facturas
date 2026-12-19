/**
 * mock-backend.js
 * Simulador realista del contrato de respuesta de `backend/Code.gs` para QA móvil
 * en navegador integrado (390x844) sin depender de Apps Script ni cuota Gemini.
 */

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export async function runMockPing(config) {
  await wait(260);
  return {
    ok: true,
    status: 'ok',
    localName: config.localLabel || 'Local Demo · Chile',
    umbralAlzaPct: config.umbralAlzaPct || 8,
    version: '1.0.0-mock',
    elapsedMs: 260,
  };
}

export async function runMockProcessInvoice(scenario, preparedFile, onStageChange) {
  if (typeof onStageChange === 'function') {
    onStageChange(2);
  }
  await wait(380);

  if (scenario === 'network_error') {
    const err = new Error(
      'Se perdió la señal en bodega antes de confirmar el guardado. Tu foto comprimida sigue lista.'
    );
    err.code = 'NETWORK_OFFLINE';
    throw err;
  }

  if (typeof onStageChange === 'function') {
    onStageChange(3);
  }
  await wait(340);

  const fileNote = preparedFile.kind === 'pdf'
    ? `PDF SII (${preparedFile.fileName})`
    : `Foto optimizada (${preparedFile.width}x${preparedFile.height})`;

  if (scenario === 'duplicate') {
    return {
      ok: true,
      status: 'duplicate',
      duplicateReason: 'SAME_DOCUMENT_KEY',
      message: 'Esta Factura Electrónica #48219 ya fue registrada previamente. No se duplicaron filas en Sheets.',
      existingInvoice: {
        id_factura: 'FAC-20261218-7K2M',
        timestamp_carga: '2026-12-18 11:42:10',
        fecha_emision: '2026-12-18',
        rut_proveedor: '76.543.210-3',
        razon_social: 'Distribuidora Sur Austral Ltda.',
        tipo_documento: 'FACTURA_ELECTRONICA',
        folio: '48219',
        monto_total_clp: 214200,
        estado_revision: 'OK_AUTO',
      },
      elapsedMs: 720,
      mockMeta: fileNote,
    };
  }

  if (scenario === 'price_alert') {
    return {
      ok: true,
      status: 'success_with_alerts',
      invoiceId: 'FAC-20261218-AL91',
      modelUsed: 'gemini-3.5-flash-lite (mock)',
      umbralAlzaPct: 8,
      documento: {
        fecha_emision: '2026-12-18',
        mes_contable: '2026-12',
        rut_proveedor: '77.120.890-8',
        razon_social: 'Comercializadora Andina Bebidas SpA',
        tipo_documento: 'FACTURA_ELECTRONICA',
        folio: '91044',
        monto_neto_clp: 318000,
        monto_exento_clp: 0,
        iva_19_clp: 60420,
        impuestos_adicionales_clp: 71190,
        monto_total_clp: 449610,
        suma_lineas_clp: 318000,
        diferencia_cuadratura_clp: 0,
        cant_items: 3,
        requiere_revision: false,
        motivos_revision: ['IMPUESTO_ADICIONAL_DETECTADO'],
        observaciones_ia: 'Incluye impuestos adicionales ILA (31,5% destilados y 20,5% cerveza) por $71.190 CLP.',
        estado_revision: 'OK_AUTO',
      },
      items: [
        {
          id_item: 'FAC-20261218-AL91-01',
          descripcion_original: 'PISCO MISTRAL 35° CAJA 12X750ML',
          nombre_normalizado: 'Pisco Mistral 35°',
          categoria: 'Licores y Destilados',
          cantidad_facturada: 2,
          unidad_medida: 'CAJA',
          detalle_empaque: '12x750ml',
          factor_empaque: 9,
          unidad_base: 'LITRO',
          cantidad_base_total: 18,
          precio_unitario_facturado_clp: 101250,
          subtotal_linea_clp: 202500,
          precio_comparable_neto_clp: 11250,
          precio_anterior_clp: 9800,
          variacion_pct: 14.8,
          disparo_alerta: true,
          severidad: 'MEDIA',
          impacto_compra_clp: 26100,
        },
        {
          id_item: 'FAC-20261218-AL91-02',
          descripcion_original: 'LIMON SUTIL PRIMERA MALLA 10KG',
          nombre_normalizado: 'Limón Sutil',
          categoria: 'Frutas y Verduras',
          cantidad_facturada: 3,
          unidad_medida: 'MALLA',
          detalle_empaque: 'Malla 10kg',
          factor_empaque: 10,
          unidad_base: 'KG',
          cantidad_base_total: 30,
          precio_unitario_facturado_clp: 18000,
          subtotal_linea_clp: 54000,
          precio_comparable_neto_clp: 1800,
          precio_anterior_clp: 1400,
          variacion_pct: 28.6,
          disparo_alerta: true,
          severidad: 'CRITICA',
          impacto_compra_clp: 12000,
        },
        {
          id_item: 'FAC-20261218-AL91-03',
          descripcion_original: 'CERVEZA TOROBAYO LATA PACK 24X350CC',
          nombre_normalizado: 'Cerveza Kunstmann Torobayo',
          categoria: 'Cervezas y Vinos',
          cantidad_facturada: 3,
          unidad_medida: 'PACK',
          detalle_empaque: '24x350cc',
          factor_empaque: 8.4,
          unidad_base: 'LITRO',
          cantidad_base_total: 25.2,
          precio_unitario_facturado_clp: 20500,
          subtotal_linea_clp: 61500,
          precio_comparable_neto_clp: 2440,
          precio_anterior_clp: 2390,
          variacion_pct: 2.1,
          disparo_alerta: false,
          severidad: null,
          impacto_compra_clp: 1260,
        },
      ],
      alertas_alzas: [
        {
          id_alerta: 'ALT-20261218-AL91-02',
          insumo: 'Limón Sutil',
          detalle_empaque: 'Malla 10kg',
          unidad_base: 'KG',
          precio_anterior_clp: 1400,
          precio_actual_clp: 1800,
          variacion_pct: 28.6,
          impacto_compra_clp: 12000,
          severidad: 'CRITICA',
          estado: 'PENDIENTE',
        },
        {
          id_alerta: 'ALT-20261218-AL91-01',
          insumo: 'Pisco Mistral 35°',
          detalle_empaque: 'Caja 12x750ml (9 L)',
          unidad_base: 'LITRO',
          precio_anterior_clp: 9800,
          precio_actual_clp: 11250,
          variacion_pct: 14.8,
          impacto_compra_clp: 26100,
          severidad: 'MEDIA',
          estado: 'PENDIENTE',
        },
      ],
      bajas_detectadas: [],
      elapsedMs: 740,
      mockMeta: fileNote,
    };
  }

  if (scenario === 'needs_review') {
    return {
      ok: true,
      status: 'success_needs_review',
      invoiceId: 'FAC-20261218-RV34',
      modelUsed: 'gemini-3.5-flash-lite (mock)',
      umbralAlzaPct: 8,
      documento: {
        fecha_emision: '2026-12-18',
        mes_contable: '2026-12',
        rut_proveedor: '76.890.118-K',
        razon_social: 'Verdulería Lo Valledor Express SpA',
        tipo_documento: 'BOLETA_ELECTRONICA',
        folio: '10582',
        monto_neto_clp: 54202,
        monto_exento_clp: 0,
        iva_19_clp: 10298,
        impuestos_adicionales_clp: 0,
        monto_total_clp: 64500,
        suma_lineas_clp: 64180,
        diferencia_cuadratura_clp: -320,
        cant_items: 3,
        requiere_revision: true,
        motivos_revision: ['DIFERENCIA_MATEMATICA', 'CAMPO_ILEGIBLE'],
        observaciones_ia:
          'Descuadre de $320 CLP entre suma de líneas ($64.180) y total boleta ($64.500). Línea "Cilantro atado" parcialmente borrosa en papel térmico. Guardada como PENDIENTE_REVISION.',
        estado_revision: 'PENDIENTE_REVISION',
      },
      items: [
        {
          id_item: 'FAC-20261218-RV34-01',
          descripcion_original: 'TOMATE LARGA VIDA CAJA 15KG',
          nombre_normalizado: 'Tomate Larga Vida',
          categoria: 'Frutas y Verduras',
          cantidad_facturada: 2,
          unidad_medida: 'CAJA',
          detalle_empaque: 'Caja 15kg',
          factor_empaque: 15,
          unidad_base: 'KG',
          cantidad_base_total: 30,
          precio_unitario_facturado_clp: 19500,
          subtotal_linea_clp: 39000,
          precio_comparable_neto_clp: 1092,
          precio_anterior_clp: 1050,
          variacion_pct: 4.0,
          disparo_alerta: false,
        },
        {
          id_item: 'FAC-20261218-RV34-02',
          descripcion_original: 'CEBOLLA MORADA MALLA 10KG',
          nombre_normalizado: 'Cebolla Morada',
          categoria: 'Frutas y Verduras',
          cantidad_facturada: 1,
          unidad_medida: 'MALLA',
          detalle_empaque: 'Malla 10kg',
          factor_empaque: 10,
          unidad_base: 'KG',
          cantidad_base_total: 10,
          precio_unitario_facturado_clp: 16500,
          subtotal_linea_clp: 16500,
          precio_comparable_neto_clp: 1387,
          precio_anterior_clp: 1350,
          variacion_pct: 2.7,
          disparo_alerta: false,
        },
        {
          id_item: 'FAC-20261218-RV34-03',
          descripcion_original: 'CILANTRO ATADO X12 (BORROSO)',
          nombre_normalizado: 'Cilantro Fresco',
          categoria: 'Frutas y Verduras',
          cantidad_facturada: 1,
          unidad_medida: 'PACK',
          detalle_empaque: '12 atados',
          factor_empaque: 12,
          unidad_base: 'UNIDAD',
          cantidad_base_total: 12,
          precio_unitario_facturado_clp: 8680,
          subtotal_linea_clp: 8680,
          precio_comparable_neto_clp: 608,
          precio_anterior_clp: null,
          variacion_pct: null,
          disparo_alerta: false,
        },
      ],
      alertas_alzas: [],
      bajas_detectadas: [],
      elapsedMs: 730,
      mockMeta: fileNote,
    };
  }

  // Escenario por defecto: success (normal, cuadrado, sin alzas)
  return {
    ok: true,
    status: 'success',
    invoiceId: 'FAC-20261218-OK42',
    modelUsed: 'gemini-3.5-flash-lite (mock)',
    umbralAlzaPct: 8,
    documento: {
      fecha_emision: '2026-12-18',
      mes_contable: '2026-12',
      rut_proveedor: '76.543.210-3',
      razon_social: 'Distribuidora Sur Austral Ltda.',
      tipo_documento: 'FACTURA_ELECTRONICA',
      folio: '48219',
      monto_neto_clp: 180000,
      monto_exento_clp: 0,
      iva_19_clp: 34200,
      impuestos_adicionales_clp: 0,
      monto_total_clp: 214200,
      suma_lineas_clp: 180000,
      diferencia_cuadratura_clp: 0,
      cant_items: 4,
      requiere_revision: false,
      motivos_revision: [],
      observaciones_ia: '',
      estado_revision: 'OK_AUTO',
    },
    items: [
      {
        id_item: 'FAC-20261218-OK42-01',
        descripcion_original: 'ACEITE MARAVILLA CHEF BIDON 5 LT',
        nombre_normalizado: 'Aceite Maravilla',
        categoria: 'Abarrotes',
        cantidad_facturada: 4,
        unidad_medida: 'BIDON',
        detalle_empaque: 'Bidón 5L',
        factor_empaque: 5,
        unidad_base: 'LITRO',
        cantidad_base_total: 20,
        precio_unitario_facturado_clp: 14500,
        subtotal_linea_clp: 58000,
        precio_comparable_neto_clp: 2900,
        precio_anterior_clp: 2850,
        variacion_pct: 1.8,
        disparo_alerta: false,
      },
      {
        id_item: 'FAC-20261218-OK42-02',
        descripcion_original: 'LECHE ENTERA COLUN CAJA 12X1LT',
        nombre_normalizado: 'Leche Entera Colún',
        categoria: 'Lácteos',
        cantidad_facturada: 3,
        unidad_medida: 'CAJA',
        detalle_empaque: '12x1L',
        factor_empaque: 12,
        unidad_base: 'LITRO',
        cantidad_base_total: 36,
        precio_unitario_facturado_clp: 13200,
        subtotal_linea_clp: 39600,
        precio_comparable_neto_clp: 1100,
        precio_anterior_clp: 1100,
        variacion_pct: 0.0,
        disparo_alerta: false,
      },
      {
        id_item: 'FAC-20261218-OK42-03',
        descripcion_original: 'PALTA HASS CALIBRE 48 CAJA 10KG',
        nombre_normalizado: 'Palta Hass',
        categoria: 'Frutas y Verduras',
        cantidad_facturada: 1,
        unidad_medida: 'CAJA',
        detalle_empaque: 'Caja 10kg',
        factor_empaque: 10,
        unidad_base: 'KG',
        cantidad_base_total: 10,
        precio_unitario_facturado_clp: 46400,
        subtotal_linea_clp: 46400,
        precio_comparable_neto_clp: 4640,
        precio_anterior_clp: 5100,
        variacion_pct: -9.0,
        disparo_alerta: false,
      },
      {
        id_item: 'FAC-20261218-OK42-04',
        descripcion_original: 'HARINA SELECTA SACO 25KG',
        nombre_normalizado: 'Harina Sin Polvos',
        categoria: 'Panadería y Pastelería',
        cantidad_facturada: 2,
        unidad_medida: 'SACO',
        detalle_empaque: 'Saco 25kg',
        factor_empaque: 25,
        unidad_base: 'KG',
        cantidad_base_total: 50,
        precio_unitario_facturado_clp: 18000,
        subtotal_linea_clp: 36000,
        precio_comparable_neto_clp: 720,
        precio_anterior_clp: 710,
        variacion_pct: 1.4,
        disparo_alerta: false,
      },
    ],
    alertas_alzas: [],
    bajas_detectadas: [
      {
        insumo: 'Palta Hass',
        unidad_base: 'KG',
        precio_anterior_clp: 5100,
        precio_actual_clp: 4640,
        variacion_pct: -9.0,
        ahorro_compra_clp: 4600,
      },
    ],
    elapsedMs: 710,
    mockMeta: fileNote,
  };
}
