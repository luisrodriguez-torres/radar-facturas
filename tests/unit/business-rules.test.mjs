/**
 * business-rules.test.mjs
 * Ejecuta pruebas unitarias directamente sobre los archivos reales de Google Apps Script
 * (`Config.gs`, `Security.gs`, `BusinessRules.gs`, `PriceRadar.gs`, `GeminiClient.gs`)
 * cargados en un contexto vm aislado de Node.js.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const backendDir = path.resolve(__dirname, '../../backend');
const fixturesPath = path.resolve(__dirname, '../fixtures/sample-responses.json');
const sampleResponses = JSON.parse(fs.readFileSync(fixturesPath, 'utf8'));

function loadGasRuntime() {
  const sandbox = {
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    RegExp,
    Error,
    isNaN,
    isFinite,
    parseFloat,
    parseInt,
    encodeURIComponent,
    Logger: { log: () => {} },
  };
  const ctx = vm.createContext(sandbox);

  const files = [
    'Config.gs',
    'Security.gs',
    'BusinessRules.gs',
    'PriceRadar.gs',
    'GeminiClient.gs',
  ];

  for (const file of files) {
    const code = fs.readFileSync(path.join(backendDir, file), 'utf8');
    vm.runInContext(code, ctx, { filename: file });
  }
  return ctx;
}

const gas = loadGasRuntime();

test('UT-01 Moneda CLP: normaliza puntos de miles chilenos a enteros (jamás 14.5)', () => {
  assert.equal(gas.parseClpInteger('$14.500'), 14500);
  assert.equal(gas.parseClpInteger('14.500'), 14500);
  assert.equal(gas.parseClpInteger('$ 1.250.990'), 1250990);
  assert.equal(gas.parseClpInteger('CLP 89.990'), 89990);
  assert.equal(gas.parseClpInteger('$840,50'), 841);
  assert.equal(gas.parseClpInteger('-$15.000'), -15000);
  assert.equal(gas.parseClpInteger('(4.200)'), -4200);
  assert.equal(gas.parseClpInteger(14500), 14500);
  assert.equal(gas.parseClpInteger(null), 0);
});

test('UT-02 RUT Chileno: valida Módulo 11 (0-9 y K) y formatea correctamente', () => {
  const rValidZero = gas.normalizeAndValidateRut('76123456-0');
  assert.equal(rValidZero.valid, true);
  assert.equal(rValidZero.clean, '76123456-0');
  assert.equal(rValidZero.formatted, '76.123.456-0');

  const rValidNum = gas.normalizeAndValidateRut('76.543.210-3');
  assert.equal(rValidNum.valid, true);
  assert.equal(rValidNum.clean, '76543210-3');

  const rValidK = gas.normalizeAndValidateRut('76.890.118-k');
  assert.equal(rValidK.valid, true);
  assert.equal(rValidK.clean, '76890118-K');
  assert.equal(rValidK.formatted, '76.890.118-K');

  const rBad = gas.normalizeAndValidateRut('76.123.456-9');
  assert.equal(rBad.valid, false);
});

test('UT-03 Cuadratura Matemática: acepta diferencia <= $50 CLP y marca revisión si > $50 CLP sin bloquear', () => {
  const basePayload = structuredClone(sampleResponses.factura_licores_ila_cuadrada);
  basePayload.emisor.rut_proveedor = '76.123.456-0'; // RUT Mod 11 válido

  // Caso 1: Cuadrada exacta con IVA 19% + ILA 31.5%
  const okRes = gas.validateAndNormalizeInvoice(basePayload, {}, [], 'abcdef1234567890');
  assert.equal(okRes.documento.requiere_revision, false);
  assert.equal(okRes.documento.diferencia_cuadratura_clp, 0);
  assert.equal(okRes.documento.impuestos_adicionales_clp, 31894);
  assert.equal(okRes.documento.estado_revision, 'OK_AUTO');

  // Caso 2: Diferencia de $35 CLP (dentro de tolerancia <= $50 CLP)
  const tolPayload = structuredClone(basePayload);
  tolPayload.items[0].subtotal_linea_clp = 101285; // +35 sobre 101250
  const tolRes = gas.validateAndNormalizeInvoice(tolPayload, {}, [], 'abcdef1234567890');
  assert.equal(tolRes.documento.diferencia_cuadratura_clp, 35);
  assert.equal(tolRes.documento.requiere_revision, false);

  // Caso 3: Descuadre de $120 CLP (> $50 CLP) -> marca revisión pero devuelve todo para guardar
  const badPayload = structuredClone(basePayload);
  badPayload.items[0].subtotal_linea_clp = 101370; // +120 sobre 101250
  const badRes = gas.validateAndNormalizeInvoice(badPayload, {}, [], 'abcdef1234567890');
  assert.equal(badRes.documento.diferencia_cuadratura_clp, 120);
  assert.equal(badRes.documento.requiere_revision, true);
  assert.equal(badRes.documento.estado_revision, 'PENDIENTE_REVISION');
  assert.ok(badRes.documento.motivos_revision.includes('DIFERENCIA_MATEMATICA'));
  assert.match(badRes.documento.observaciones_ia, /Descuadre de \$120 CLP/);

  // Caso 4: RUT con DV inválido activa revisión sin lanzar excepción ni bloquear
  const badRutPayload = structuredClone(basePayload);
  badRutPayload.emisor.rut_proveedor = '76.123.456-9';
  const badRutRes = gas.validateAndNormalizeInvoice(badRutPayload, {}, [], 'abcdef1234567890');
  assert.equal(badRutRes.documento.requiere_revision, true);
  assert.ok(badRutRes.documento.motivos_revision.includes('RUT_DUDOSO'));
});

test('UT-04 Normalización de empaques y comparación real (Caja 12x750ml vs Botella 750ml y Boleta vs Factura)', () => {
  const cfg = { IVA_CHILE_PCT: 19, NORMALIZAR_BOLETA_A_NETO: true, UMBRAL_ALZA_PCT: 8 };

  // 1) Compra previa: Botella 750ml a $7.500 neto => $10.000 / LITRO
  const prevBottle = gas.normalizeInvoiceItem(
    {
      descripcion_original: 'PISCO MISTRAL 35° BOTELLA 750ML',
      nombre_normalizado: 'Pisco Mistral 35°',
      categoria_sugerida: 'Licores y Destilados',
      cantidad_facturada: 1,
      unidad_medida: 'UNIDAD',
      detalle_empaque: '750ml',
      factor_empaque: 0.75,
      unidad_base: 'LITRO',
      precio_unitario_facturado_clp: 7500,
      descuento_linea_clp: 0,
      subtotal_linea_clp: 7500,
      es_exento: false,
    },
    { rutClean: '76123456-0', tipoDocumento: 'FACTURA_ELECTRONICA', preciosIncluyenIva: false },
    cfg,
    []
  );
  assert.equal(prevBottle.precio_comparable_neto_clp, 10000);

  // 2) Nueva compra: Caja 12x750ml a $90.000 neto => 9 L => $10.000 / LITRO => 0% variación (sin falsa alerta)
  const samePriceBox = gas.normalizeInvoiceItem(
    {
      descripcion_original: 'PISCO MISTRAL 35° CAJA 12X750ML',
      nombre_normalizado: 'Pisco Mistral 35°',
      categoria_sugerida: 'Licores y Destilados',
      cantidad_facturada: 1,
      unidad_medida: 'CAJA',
      detalle_empaque: '12x750ml',
      factor_empaque: 9,
      unidad_base: 'LITRO',
      precio_unitario_facturado_clp: 90000,
      descuento_linea_clp: 0,
      subtotal_linea_clp: 90000,
      es_exento: false,
    },
    { rutClean: '76123456-0', tipoDocumento: 'FACTURA_ELECTRONICA', preciosIncluyenIva: false },
    cfg,
    []
  );
  assert.equal(samePriceBox.clave_insumo, prevBottle.clave_insumo);
  assert.equal(samePriceBox.precio_comparable_neto_clp, 10000);

  const compZero = gas.computePriceVariation(
    samePriceBox.precio_comparable_neto_clp,
    prevBottle.precio_comparable_neto_clp,
    samePriceBox.cantidad_base_total,
    cfg
  );
  assert.equal(compZero.variacion_pct, 0);
  assert.equal(compZero.disparo_alerta, false);

  // 3) Alza real: nueva caja a $101.250 neto => $11.250 / LITRO => +12.5% => dispara alerta MEDIA
  const raisedBoxComp = gas.computePriceVariation(11250, 10000, 9, cfg);
  assert.equal(raisedBoxComp.variacion_pct, 12.5);
  assert.equal(raisedBoxComp.disparo_alerta, true);
  assert.equal(raisedBoxComp.severidad, 'MEDIA');
  assert.equal(raisedBoxComp.impacto_compra_clp, 11250);

  // 4) Boleta electrónica afecta ($11.900 bruto por 1L) vs Factura previa ($10.000 neto) => 0% (sin falsa alerta +19%)
  const boletaItem = gas.normalizeInvoiceItem(
    {
      descripcion_original: 'ACEITE MARAVILLA 1 LT',
      nombre_normalizado: 'Aceite Maravilla',
      categoria_sugerida: 'Abarrotes',
      cantidad_facturada: 1,
      unidad_medida: 'LITRO',
      detalle_empaque: '1L',
      factor_empaque: 1,
      unidad_base: 'LITRO',
      precio_unitario_facturado_clp: 11900,
      descuento_linea_clp: 0,
      subtotal_linea_clp: 11900,
      es_exento: false,
    },
    { rutClean: '76123456-0', tipoDocumento: 'BOLETA_ELECTRONICA', preciosIncluyenIva: true },
    cfg,
    []
  );
  assert.equal(boletaItem.precio_comparable_neto_clp, 10000);

  // 5) Fallback determinístico de empaque + Alias_Insumos
  const inferred = gas.inferPackagingFromText('CERVEZA PACK 24X350CC');
  assert.equal(inferred.unidad_base, 'LITRO');
  assert.equal(inferred.factor_empaque, 8.4);

  const aliased = gas.normalizeInvoiceItem(
    {
      descripcion_original: 'LIMON MALLA 10K VERDULERIA',
      nombre_normalizado: 'Limon Malla',
      categoria_sugerida: 'Frutas y Verduras',
      cantidad_facturada: 2,
      unidad_medida: 'MALLA',
      factor_empaque: 0, // ausente/inválido -> usa alias override
      unidad_base: 'UNIDAD',
      subtotal_linea_clp: 36000,
    },
    { rutClean: '76123456-0', tipoDocumento: 'FACTURA_ELECTRONICA', preciosIncluyenIva: false },
    cfg,
    [{ rut_proveedor: '*', texto_contiene: 'LIMON MALLA 10K', nombre_canonico: 'Limón Sutil', factor_empaque_override: 10, unidad_base_override: 'KG' }]
  );
  assert.equal(aliased.nombre_normalizado, 'Limón Sutil');
  assert.equal(aliased.cantidad_base_total, 20);
  assert.equal(aliased.precio_comparable_neto_clp, 1800);
});

test('UT-05 Radar de Alzas y Anti-Duplicados (con folio y sin folio)', () => {
  const payload = structuredClone(sampleResponses.factura_licores_ila_cuadrada);
  payload.emisor.rut_proveedor = '76.123.456-0';
  const normalized = gas.validateAndNormalizeInvoice(payload, {}, [], 'aabbccdd11223344');

  // Folio "00091044" normalizado sin ceros iniciales -> misma clave dedup
  assert.equal(normalized.documento.clave_dedup, 'DTE|76123456-0|FACTURA_ELECTRONICA|91044');

  // Fallback sin folio
  const noFolioKey = gas.buildDedupKey(
    { rut_clean: '76123456-0', tipo_documento: 'BOLETA_ELECTRONICA', folio: '', fecha_emision: '2026-12-18', monto_total_clp: 24500 },
    'deadbeef99887766'
  );
  assert.equal(noFolioKey, 'NOFOLIO|76123456-0|2026-12-18|24500|deadbeef');

  // Evaluación Radar contra histórico ($9.800/L anterior vs $11.250/L actual => +14.8% alerta)
  const historyMap = {
    [normalized.items[0].clave_insumo]: {
      precio_comparable_neto_clp: 9800,
      fecha_emision: '2026-12-01',
    },
  };
  const radar = gas.evaluatePriceRadar(
    normalized,
    historyMap,
    { UMBRAL_ALZA_PCT: 8, UMBRAL_ALTA_PCT: 15, UMBRAL_CRITICA_PCT: 25 },
    'FAC-20261218-TEST',
    '2026-12-18 12:00:00'
  );
  assert.equal(radar.alertas.length, 1);
  assert.equal(radar.alertas[0].variacion_pct, 14.8);
  assert.equal(radar.alertas[0].severidad, 'MEDIA');
  assert.equal(radar.alertas[0].impacto_compra_clp, 13050);
});

test('UT-06 Seguridad (constantTimeEqual, magic bytes, Formula Injection) y orden del JSON Schema Gemini', () => {
  assert.equal(gas.constantTimeEqual('secret_token_1234', 'secret_token_1234'), true);
  assert.equal(gas.constantTimeEqual('secret_token_1234', 'secret_token_1235'), false);
  assert.equal(gas.constantTimeEqual('', ''), false);

  // Magic bytes JPEG y PDF
  const fakeJpeg = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwc=';
  const fakePdf = 'JVBERi0xLjQKMSAwIG9iago8PC9UeXBlL0NhdGFsb2c+Pg==';
  assert.equal(gas.validateIncomingFile('image/jpeg', fakeJpeg).ok, true);
  assert.equal(gas.validateIncomingFile('application/pdf', fakePdf).ok, true);
  assert.equal(gas.validateIncomingFile('application/pdf', fakeJpeg).ok, false);
  assert.equal(gas.validateIncomingFile('text/html', fakeJpeg).ok, false);

  // OWASP Spreadsheet Formula Injection
  assert.equal(gas.sanitizeForSheet('=HYPERLINK("http://evil.com")'), '\'=HYPERLINK("http://evil.com")');
  assert.equal(gas.sanitizeForSheet('+1+1'), '\'+1+1');
  assert.equal(gas.sanitizeForSheet('@SUM(A1:A5)'), '\'@SUM(A1:A5)');
  assert.equal(gas.sanitizeForSheet('Distribuidora Sur Austral Ltda.'), 'Distribuidora Sur Austral Ltda.');

  // Orden deliberado de propiedades en Gemini JSON Schema (razonamiento antes de evaluación final)
  const schema = gas.getGeminiInvoiceJsonSchema();
  const topKeys = Object.keys(schema.properties);
  assert.deepEqual(topKeys, [
    'calidad_lectura',
    'emisor',
    'documento',
    'items',
    'totales_documento',
    'verificacion_matematica',
    'evaluacion_final',
  ]);
  const itemKeys = Object.keys(schema.properties.items.items.properties);
  assert.ok(itemKeys.indexOf('razonamiento_empaque') < itemKeys.indexOf('factor_empaque'));
});
