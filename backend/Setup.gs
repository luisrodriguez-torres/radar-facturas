/**
 * Setup.gs
 * Inicialización idempotente de Google Sheets: crea las 6 pestañas, encabezados,
 * formatos CLP/porcentaje, validaciones dropdown, formato condicional y fórmulas
 * del panel del dueño (`Dashboard`).
 */

/**
 * Ejecuta la creación y formateo completo del Spreadsheet.
 * Seguro de ejecutar múltiples veces: preserva datos existentes y actualiza
 * encabezados, validaciones, estilos y fórmulas del Dashboard.
 */
function setupSpreadsheet() {
  const ss = getTargetSpreadsheet();
  ss.setSpreadsheetTimeZone(TIMEZONE_CL);

  const dashboard = getOrCreateSheet(ss, SHEET_NAMES.DASHBOARD);
  const facturas = getOrCreateSheet(ss, SHEET_NAMES.FACTURAS);
  const detalle = getOrCreateSheet(ss, SHEET_NAMES.DETALLE_ITEMS);
  const alertas = getOrCreateSheet(ss, SHEET_NAMES.ALERTAS_ALZAS);
  const configSheet = getOrCreateSheet(ss, SHEET_NAMES.CONFIGURACION);
  const aliasSheet = getOrCreateSheet(ss, SHEET_NAMES.ALIAS_INSUMOS);

  setupFacturasSheet(facturas);
  setupDetalleItemsSheet(detalle);
  setupAlertasSheet(alertas);
  setupConfiguracionSheet(configSheet);
  setupAliasSheet(aliasSheet);
  setupDashboardSheet(dashboard);

  // Ordenar pestañas con Dashboard al frente
  const ordered = [dashboard, alertas, facturas, detalle, configSheet, aliasSheet];
  for (let i = 0; i < ordered.length; i++) {
    ss.setActiveSheet(ordered[i]);
    ss.moveActiveSheet(i + 1);
  }
  ss.setActiveSheet(dashboard);

  // Guardar SPREADSHEET_ID automáticamente en PropertiesService
  PropertiesService.getScriptProperties().setProperty(PROP_KEYS.SPREADSHEET_ID, ss.getId());

  Logger.log('setupSpreadsheet() completado con éxito en: ' + ss.getName() + ' (' + ss.getId() + ')');
  return { ok: true, spreadsheetId: ss.getId(), spreadsheetName: ss.getName() };
}

function getOrCreateSheet(ss, name) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  return sheet;
}

function styleHeaderRow(sheet, headers, bgColor, textColor, technicalStartCol) {
  const range = sheet.getRange(1, 1, 1, headers.length);
  range.setValues([headers]);
  range
    .setFontWeight('bold')
    .setFontFamily('Inter')
    .setFontSize(10)
    .setBackground(bgColor || '#1C2430')
    .setFontColor(textColor || '#FFFFFF')
    .setVerticalAlignment('middle')
    .setWrap(true);
  sheet.setRowHeight(1, 34);
  sheet.setFrozenRows(1);

  if (technicalStartCol && technicalStartCol <= headers.length) {
    sheet
      .getRange(1, technicalStartCol, 1, headers.length - technicalStartCol + 1)
      .setBackground('#4B5563');
  }

  if (!sheet.getFilter()) {
    sheet.getRange(1, 1, Math.max(sheet.getLastRow(), 2), headers.length).createFilter();
  }
}

function setupFacturasSheet(sheet) {
  const headers = [
    'ID_Factura',
    'Timestamp_Carga',
    'Fecha_Emision',
    'Mes_Contable',
    'RUT_Proveedor',
    'Razon_Social',
    'Tipo_Documento',
    'Folio',
    'Monto_Neto_CLP',
    'Monto_Exento_CLP',
    'IVA_19_CLP',
    'Impuestos_Adicionales_CLP',
    'Monto_Total_CLP',
    'Suma_Lineas_CLP',
    'Diferencia_Cuadratura_CLP',
    'Cant_Items',
    'Requiere_Revision',
    'Observaciones_IA',
    'Estado_Revision',
    'Clave_Dedup',
    'Hash_Archivo',
    'Local_Turno',
  ];

  styleHeaderRow(sheet, headers, '#1C2430', '#FFFFFF', 20);

  const maxRows = Math.max(sheet.getMaxRows(), 1000);
  // Formatos de texto para fechas ISO, folio y claves (evita notación científica / parseo regional)
  sheet.getRange(2, 3, maxRows - 1, 2).setNumberFormat('@');
  sheet.getRange(2, 8, maxRows - 1, 1).setNumberFormat('@');
  sheet.getRange(2, 20, maxRows - 1, 2).setNumberFormat('@');

  // Formatos CLP
  sheet.getRange(2, 9, maxRows - 1, 6).setNumberFormat('$#,##0');
  sheet.getRange(2, 15, maxRows - 1, 1).setNumberFormat('$#,##0;-$#,##0;$0');
  sheet.getRange(2, 16, maxRows - 1, 1).setNumberFormat('0');

  // Validaciones dropdown
  const tipoRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(TIPOS_DOCUMENTO_SII, true)
    .setAllowInvalid(true)
    .build();
  sheet.getRange(2, 7, maxRows - 1, 1).setDataValidation(tipoRule);

  const estadoRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(ESTADOS_REVISION_FACTURA, true)
    .setAllowInvalid(false)
    .build();
  sheet.getRange(2, 19, maxRows - 1, 1).setDataValidation(estadoRule);

  // Formato condicional: fila ámbar si Requiere_Revision = TRUE; rojo en diferencia > 50 CLP
  const rowRange = sheet.getRange(2, 1, maxRows - 1, 19);
  const diffRange = sheet.getRange(2, 15, maxRows - 1, 1);
  const rules = [
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=AND($Q2=TRUE, $S2="PENDIENTE_REVISION")')
      .setBackground('#FEF3C7')
      .setFontColor('#92400E')
      .setRanges([rowRange])
      .build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=ABS($O2)>50')
      .setBackground('#FEE2E2')
      .setFontColor('#991B1B')
      .setBold(true)
      .setRanges([diffRange])
      .build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=$S2="ANULADO"')
      .setBackground('#F3F4F6')
      .setFontColor('#6B7280')
      .setStrikethrough(true)
      .setRanges([rowRange])
      .build(),
  ];
  sheet.setConditionalFormatRules(rules);

  const widths = [150, 145, 105, 95, 115, 220, 155, 95, 115, 115, 105, 130, 120, 115, 125, 80, 115, 290, 145, 210, 160, 130];
  for (let i = 0; i < widths.length; i++) {
    sheet.setColumnWidth(i + 1, widths[i]);
  }
}

function setupDetalleItemsSheet(sheet) {
  const headers = [
    'ID_Item',
    'ID_Factura',
    'Fecha_Emision',
    'RUT_Proveedor',
    'Razon_Social',
    'Clave_Insumo',
    'Descripcion_Original',
    'Nombre_Normalizado',
    'Categoria',
    'Cantidad_Facturada',
    'Unidad_Medida',
    'Detalle_Empaque',
    'Factor_Empaque',
    'Unidad_Base',
    'Cantidad_Base_Total',
    'Precio_Unitario_Facturado_CLP',
    'Subtotal_Linea_CLP',
    'Precio_Comparable_Neto_CLP',
    'Precio_Anterior_CLP',
    'Variacion_Pct',
    'Disparo_Alerta',
  ];

  styleHeaderRow(sheet, headers, '#1C2430', '#FFFFFF');

  const maxRows = Math.max(sheet.getMaxRows(), 2000);
  sheet.getRange(2, 3, maxRows - 1, 1).setNumberFormat('@');
  sheet.getRange(2, 10, maxRows - 1, 1).setNumberFormat('0.##');
  sheet.getRange(2, 13, maxRows - 1, 1).setNumberFormat('0.###');
  sheet.getRange(2, 15, maxRows - 1, 1).setNumberFormat('0.###');
  sheet.getRange(2, 16, maxRows - 1, 4).setNumberFormat('$#,##0');
  sheet.getRange(2, 20, maxRows - 1, 1).setNumberFormat('+0.0%;-0.0%;0.0%');

  const catRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(CATEGORIAS_GASTRONOMIA, true)
    .setAllowInvalid(true)
    .build();
  sheet.getRange(2, 9, maxRows - 1, 1).setDataValidation(catRule);

  const varRange = sheet.getRange(2, 20, maxRows - 1, 1);
  const rules = [
    SpreadsheetApp.newConditionalFormatRule()
      .whenNumberGreaterThanOrEqualTo(0.08)
      .setBackground('#FEE2E2')
      .setFontColor('#991B1B')
      .setBold(true)
      .setRanges([varRange])
      .build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenNumberLessThanOrEqualTo(-0.05)
      .setBackground('#DCFCE7')
      .setFontColor('#166534')
      .setBold(true)
      .setRanges([varRange])
      .build(),
  ];
  sheet.setConditionalFormatRules(rules);

  const widths = [165, 145, 100, 110, 190, 210, 250, 190, 150, 95, 100, 115, 100, 95, 110, 130, 125, 140, 125, 100, 100];
  for (let i = 0; i < widths.length; i++) {
    sheet.setColumnWidth(i + 1, widths[i]);
  }
}

function setupAlertasSheet(sheet) {
  const headers = [
    'ID_Alerta',
    'Timestamp_Alerta',
    'Fecha_Factura',
    'ID_Factura',
    'Folio',
    'Razon_Social',
    'Insumo',
    'Unidad_Base',
    'Precio_Anterior_CLP',
    'Precio_Actual_CLP',
    'Variacion_Pct',
    'Impacto_Compra_CLP',
    'Severidad',
    'Estado',
    'Notas_Dueno',
  ];

  styleHeaderRow(sheet, headers, '#991B1B', '#FFFFFF');

  const maxRows = Math.max(sheet.getMaxRows(), 1000);
  sheet.getRange(2, 3, maxRows - 1, 1).setNumberFormat('@');
  sheet.getRange(2, 5, maxRows - 1, 1).setNumberFormat('@');
  sheet.getRange(2, 9, maxRows - 1, 2).setNumberFormat('$#,##0');
  sheet.getRange(2, 11, maxRows - 1, 1).setNumberFormat('+0.0%;-0.0%;0.0%');
  sheet.getRange(2, 12, maxRows - 1, 1).setNumberFormat('$#,##0');

  const estadoRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(ESTADOS_ALERTA, true)
    .setAllowInvalid(false)
    .build();
  sheet.getRange(2, 14, maxRows - 1, 1).setDataValidation(estadoRule);

  const sevRange = sheet.getRange(2, 13, maxRows - 1, 1);
  const rules = [
    SpreadsheetApp.newConditionalFormatRule()
      .whenTextEqualTo('CRITICA')
      .setBackground('#991B1B')
      .setFontColor('#FFFFFF')
      .setBold(true)
      .setRanges([sevRange])
      .build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenTextEqualTo('ALTA')
      .setBackground('#FEE2E2')
      .setFontColor('#991B1B')
      .setBold(true)
      .setRanges([sevRange])
      .build(),
    SpreadsheetApp.newConditionalFormatRule()
      .whenTextEqualTo('MEDIA')
      .setBackground('#FEF3C7')
      .setFontColor('#92400E')
      .setBold(true)
      .setRanges([sevRange])
      .build(),
  ];
  sheet.setConditionalFormatRules(rules);

  const widths = [155, 145, 105, 145, 90, 200, 200, 95, 125, 125, 100, 130, 100, 155, 250];
  for (let i = 0; i < widths.length; i++) {
    sheet.setColumnWidth(i + 1, widths[i]);
  }
}

function setupConfiguracionSheet(sheet) {
  styleHeaderRow(sheet, ['Clave', 'Valor', 'Descripcion'], '#1C2430', '#FFFFFF');

  if (sheet.getLastRow() < 2) {
    const defaultsRows = [
      ['NOMBRE_LOCAL', 'Mi Local Gastronómico', 'Nombre del restaurante/bar/café mostrado en el Dashboard y respuestas.'],
      ['UMBRAL_ALZA_PCT', 8, 'Porcentaje mínimo de subida comparable para disparar alerta de alza (ej. 8 = +8%).'],
      ['UMBRAL_ALTA_PCT', 15, 'Porcentaje mínimo para clasificar una alerta como severidad ALTA.'],
      ['UMBRAL_CRITICA_PCT', 25, 'Porcentaje mínimo para clasificar una alerta como severidad CRITICA.'],
      ['TOLERANCIA_CUADRATURA_CLP', 50, 'Diferencia máxima en CLP entre suma de líneas y total antes de marcar revisión.'],
      ['IVA_CHILE_PCT', 19, 'Tasa de IVA vigente en Chile para normalizar boletas afectas a base neta.'],
      ['NORMALIZAR_BOLETA_A_NETO', true, 'TRUE: divide precios de boleta afecta por 1.19 al comparar contra facturas.'],
    ];
    sheet.getRange(2, 1, defaultsRows.length, 3).setValues(defaultsRows);
  }

  sheet.setColumnWidth(1, 240);
  sheet.setColumnWidth(2, 200);
  sheet.setColumnWidth(3, 520);
}

function setupAliasSheet(sheet) {
  styleHeaderRow(
    sheet,
    [
      'RUT_Proveedor',
      'Texto_Contiene',
      'Nombre_Canonico',
      'Factor_Empaque_Override',
      'Unidad_Base_Override',
    ],
    '#374151',
    '#FFFFFF'
  );

  if (sheet.getLastRow() < 2) {
    sheet.getRange(2, 1, 1, 5).setValues([
      ['*', 'EJEMPLO LIMON MALLA 10K', 'Limón Sutil', 10, 'KG'],
    ]);
    sheet.getRange(2, 1, 1, 5).setFontColor('#6B7280').setFontStyle('italic');
  }

  const unitRule = SpreadsheetApp.newDataValidation()
    .requireValueInList(['LITRO', 'KG', 'UNIDAD'], true)
    .setAllowInvalid(true)
    .build();
  sheet.getRange(2, 5, 200, 1).setDataValidation(unitRule);

  const widths = [140, 240, 220, 175, 155];
  for (let i = 0; i < widths.length; i++) {
    sheet.setColumnWidth(i + 1, widths[i]);
  }
}

function setupDashboardSheet(sheet) {
  sheet.clear();
  sheet.setHiddenGridlines(true);

  // Banner título
  sheet.getRange('A1:H1').merge();
  sheet
    .getRange('A1')
    .setFormula('="RADAR DE FACTURAS Y COSTOS — " & UPPER(IFERROR(VLOOKUP("NOMBRE_LOCAL", Configuracion!A2:B10, 2, FALSE), "MI LOCAL"))')
    .setFontFamily('Inter')
    .setFontSize(15)
    .setFontWeight('bold')
    .setFontColor('#FFFFFF')
    .setBackground('#141619')
    .setVerticalAlignment('middle');
  sheet.setRowHeight(1, 44);

  // Selector de Mes
  sheet.getRange('A2').setValue('Mes de análisis (YYYY-MM):').setFontWeight('bold').setFontColor('#374151');
  sheet
    .getRange('B2')
    .setFormula('=TEXT(TODAY(),"yyyy-mm")')
    .setNumberFormat('@')
    .setBackground('#FEF3C7')
    .setFontWeight('bold')
    .setHorizontalAlignment('center');
  sheet.getRange('C2:H2').merge().setValue('Edita B2 (ej. 2026-12) para revisar meses anteriores.').setFontColor('#6B7280').setFontStyle('italic');
  sheet.setRowHeight(2, 28);

  // Tarjetas KPI (Fila 4 etiquetas, Fila 5 valores)
  const kpiLabels = [
    'Gasto Total Mes',
    'Gasto Neto + Exento',
    'Impuestos (IVA + ILA)',
    'Docs Cargados',
    'Alertas Pendientes',
    'Sobrecosto Mes (Alzas)',
    'Docs por Revisar',
  ];
  sheet.getRange('B4:H4').setValues([kpiLabels])
    .setBackground('#F3F4F6')
    .setFontColor('#4B5563')
    .setFontSize(9)
    .setFontWeight('bold')
    .setHorizontalAlignment('center');

  const kpiFormulas = [[
    '=SUMIFS(Facturas!M2:M, Facturas!D2:D, $B$2, Facturas!S2:S, "<>ANULADO")',
    '=SUMIFS(Facturas!I2:I, Facturas!D2:D, $B$2, Facturas!S2:S, "<>ANULADO")+SUMIFS(Facturas!J2:J, Facturas!D2:D, $B$2, Facturas!S2:S, "<>ANULADO")',
    '=SUMIFS(Facturas!K2:K, Facturas!D2:D, $B$2, Facturas!S2:S, "<>ANULADO")+SUMIFS(Facturas!L2:L, Facturas!D2:D, $B$2, Facturas!S2:S, "<>ANULADO")',
    '=COUNTIFS(Facturas!D2:D, $B$2, Facturas!S2:S, "<>ANULADO")',
    '=COUNTIF(Alertas_Alzas!N2:N, "PENDIENTE")',
    '=IFERROR(SUM(FILTER(Alertas_Alzas!L2:L, LEFT(Alertas_Alzas!C2:C, 7)=$B$2, Alertas_Alzas!N2:N<>"FALSO_POSITIVO")), 0)',
    '=COUNTIFS(Facturas!Q2:Q, TRUE, Facturas!S2:S, "PENDIENTE_REVISION")',
  ]];
  const kpiValuesRange = sheet.getRange('B5:H5');
  kpiValuesRange
    .setFormulas(kpiFormulas)
    .setBackground('#FFFFFF')
    .setFontSize(14)
    .setFontWeight('bold')
    .setHorizontalAlignment('center')
    .setVerticalAlignment('middle')
    .setBorder(true, true, true, true, true, true, '#E5E7EB', SpreadsheetApp.BorderStyle.SOLID);
  sheet.setRowHeight(5, 40);

  // Formatos KPI
  sheet.getRange('B5:D5').setNumberFormat('$#,##0');
  sheet.getRange('E5:F5').setNumberFormat('#,##0');
  sheet.getRange('G5').setNumberFormat('$#,##0').setFontColor('#B91C1C');
  sheet.getRange('F5').setFontColor('#B91C1C');
  sheet.getRange('H5').setNumberFormat('#,##0').setFontColor('#B45309');

  // Bloque A: Top 8 Proveedores del Mes
  sheet.getRange('A8:C8').merge().setValue('TOP 8 PROVEEDORES DEL MES').setBackground('#1C2430').setFontColor('#FFFFFF').setFontWeight('bold');
  sheet.getRange('A9').setFormula(
    '=IFERROR(QUERY(Facturas!D2:S, "SELECT F, COUNT(F), SUM(M) WHERE D = \'"&$B$2&"\' AND S <> \'ANULADO\' GROUP BY F ORDER BY SUM(M) DESC LIMIT 8 LABEL F \'Proveedor\', COUNT(F) \'Docs\', SUM(M) \'Total CLP\'", 0), "Sin compras registradas en el mes")'
  );
  sheet.getRange('C10:C18').setNumberFormat('$#,##0');

  // Bloque B: Gasto por Categoría del Mes
  sheet.getRange('E8:G8').merge().setValue('GASTO POR CATEGORÍA (MES)').setBackground('#1C2430').setFontColor('#FFFFFF').setFontWeight('bold');
  sheet.getRange('E9').setFormula(
    '=IFERROR(QUERY(Detalle_Items!C2:Q, "SELECT I, SUM(Q) WHERE C >= \'"&$B$2&"-01\' AND C <= \'"&$B$2&"-31\' GROUP BY I ORDER BY SUM(Q) DESC LABEL I \'Categoría\', SUM(Q) \'Subtotal CLP\'", 0), "Sin ítems registrados en el mes")'
  );
  sheet.getRange('F10:F18').setNumberFormat('$#,##0');

  // Bloque C: Alertas de Alza Pendientes
  sheet.getRange('A20:H20').merge().setValue('ALERTAS DE ALZA PENDIENTES (PRIORIZADAS POR % DE SUBIDA)').setBackground('#991B1B').setFontColor('#FFFFFF').setFontWeight('bold');
  sheet.getRange('A21').setFormula(
    '=IFERROR(QUERY(Alertas_Alzas!C2:N, "SELECT C, F, G, I, J, K, L, M WHERE N = \'PENDIENTE\' ORDER BY K DESC LIMIT 10 LABEL C \'Fecha\', F \'Proveedor\', G \'Insumo\', I \'Anterior\', J \'Actual\', K \'Alza %\', L \'Impacto CLP\', M \'Severidad\'", 0), "Sin alertas de alza pendientes")'
  );
  sheet.getRange('D22:E31').setNumberFormat('$#,##0');
  sheet.getRange('F22:F31').setNumberFormat('+0.0%');
  sheet.getRange('G22:G31').setNumberFormat('$#,##0');

  // Bloque D: Documentos con Revisión Pendiente
  sheet.getRange('A33:H33').merge().setValue('DOCUMENTOS PENDIENTES DE REVISIÓN (CUADRATURA / LEGIBILIDAD)').setBackground('#B45309').setFontColor('#FFFFFF').setFontWeight('bold');
  sheet.getRange('A34').setFormula(
    '=IFERROR(QUERY(Facturas!C2:S, "SELECT C, F, G, H, M, O, R WHERE Q = TRUE AND S = \'PENDIENTE_REVISION\' ORDER BY C DESC LIMIT 10 LABEL C \'Fecha\', F \'Proveedor\', G \'Tipo\', H \'Folio\', M \'Total CLP\', O \'Dif. CLP\', R \'Observación IA\'", 0), "Todos los documentos cuadrados y al día")'
  );
  sheet.getRange('E35:F44').setNumberFormat('$#,##0');

  // Anchos de columna Dashboard
  const dashWidths = [165, 165, 155, 145, 155, 165, 155, 155];
  for (let i = 0; i < dashWidths.length; i++) {
    sheet.setColumnWidth(i + 1, dashWidths[i]);
  }
}
