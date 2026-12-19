/**
 * GeminiClient.gs
 * Integración REST con Gemini API usando Structured Outputs (responseJsonSchema)
 * con ordenamiento de campos diseñado para razonamiento previo a la validación final.
 */

const GEMINI_SYSTEM_PROMPT = [
  'Eres un auditor contable y de compras gastronómicas experto en documentos tributarios chilenos (SII: Factura Electrónica código 33, Factura Exenta 34, Boleta Electrónica 39, Boleta Exenta 41, Guía de Despacho 52 y Nota de Crédito 61).',
  'REGLAS CRÍTICAS DE EXTRACCIÓN:',
  '1. MONEDA CLP ENTERA: En Chile el punto "." separa MILES y la coma "," separa decimales. Ejemplo: "$14.500" es 14500 (catorce mil quinientos), JAMÁS 14.5. "$1.250.990" es 1250990. Todos los campos *_clp deben ser enteros CLP.',
  '2. IMPUESTOS CHILENOS: Identifica Monto Neto, Monto Exento, IVA 19% e Impuestos Adicionales (especialmente ILA en licores 31.5%, cervezas/vinos 20.5%, bebidas azucaradas 18% o bajo azúcar 10%, harinas 12%).',
  '3. IVA EN LÍNEAS: En Facturas Electrónicas (33) los subtotales de ítems normalmente son NETO (precios_detalle_incluyen_iva = false). En Boletas Electrónicas (39) normalmente incluyen IVA 19% (precios_detalle_incluyen_iva = true).',
  '4. EMPAQUES Y UNIDADES COMPARABLES: Analiza cuidadosamente cada descripción antes de fijar factor_empaque. Ejemplos:',
  '   - "PISCO MISTRAL CAJA 12X750ML" => cantidad_facturada en CAJA, unidad_base="LITRO", factor_empaque=9 (12 * 0.75 L).',
  '   - "PISCO MISTRAL BOTELLA 750ML" => unidad_base="LITRO", factor_empaque=0.75.',
  '   - "LIMON SUTIL MALLA 10KG" => unidad_medida="MALLA", unidad_base="KG", factor_empaque=10.',
  '   - "HUEVO BLANCO BANDEJA 30 UN" => unidad_medida="BANDEJA", unidad_base="UNIDAD", factor_empaque=30.',
  '   - "ACEITE MARAVILLA BIDON 5 LT" => unidad_medida="BIDON", unidad_base="LITRO", factor_empaque=5.',
  '   - "CERVEZA LATA PACK 24X350CC" => unidad_medida="PACK", unidad_base="LITRO", factor_empaque=8.4.',
  '5. NOMBRE NORMALIZADO: Limpia códigos SKU internos y el empaque en nombre_normalizado para poder comparar compras en caja vs botella del mismo insumo (ej. "Pisco Mistral 35°", "Limón Sutil", "Cerveza Kunstmann Torobayo").',
  '6. HONESTIDAD ANTE ILEGIBILIDAD: Si un número está cortado, borroso o manchado, NO inventes datos: registra el campo en campos_dudosos_o_ilegibles, marca legibilidad BAJA y refleja el motivo en evaluacion_final.',
].join('\n');

/**
 * JSON Schema estricto ordenado deliberadamente:
 * calidad_lectura -> emisor -> documento -> items (razonamiento_empaque antes de factor)
 * -> totales_documento -> verificacion_matematica -> evaluacion_final.
 */
function getGeminiInvoiceJsonSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    required: [
      'calidad_lectura',
      'emisor',
      'documento',
      'items',
      'totales_documento',
      'verificacion_matematica',
      'evaluacion_final',
    ],
    properties: {
      calidad_lectura: {
        type: 'object',
        description: 'Paso 1: Evaluar legibilidad del documento antes de extraer montos.',
        additionalProperties: false,
        required: ['es_documento_tributario', 'nivel_legibilidad', 'campos_dudosos_o_ilegibles'],
        properties: {
          es_documento_tributario: {
            type: 'boolean',
            description: 'true si corresponde a factura, boleta, nota de crédito o guía de proveedor.',
          },
          nivel_legibilidad: {
            type: 'string',
            enum: ['ALTA', 'MEDIA', 'BAJA'],
          },
          campos_dudosos_o_ilegibles: {
            type: 'array',
            items: { type: 'string' },
            description: 'Campos borrosos, cortados o manchados (vacío si es nítido).',
          },
        },
      },
      emisor: {
        type: 'object',
        description: 'Paso 2: Identificación del proveedor emisor chileno.',
        additionalProperties: false,
        required: ['rut_proveedor', 'razon_social'],
        properties: {
          rut_proveedor: {
            type: ['string', 'null'],
            description: 'RUT emisor chileno con guion y DV (ej. 76.123.456-K). null si no es visible.',
          },
          razon_social: {
            type: ['string', 'null'],
            description: 'Razón social o nombre comercial del emisor.',
          },
        },
      },
      documento: {
        type: 'object',
        description: 'Paso 3: Metadatos del documento tributario SII Chile.',
        additionalProperties: false,
        required: [
          'tipo_documento',
          'codigo_sii',
          'folio',
          'fecha_emision',
          'precios_detalle_incluyen_iva',
        ],
        properties: {
          tipo_documento: {
            type: 'string',
            enum: TIPOS_DOCUMENTO_SII,
          },
          codigo_sii: {
            type: ['integer', 'null'],
            description: 'Código DTE SII si aparece (33, 34, 39, 41, 52, 61).',
          },
          folio: {
            type: ['string', 'null'],
            description: 'Número de folio como texto sin ceros iniciales ni puntos de miles.',
          },
          fecha_emision: {
            type: ['string', 'null'],
            description: 'Fecha de emisión en formato ISO YYYY-MM-DD.',
          },
          precios_detalle_incluyen_iva: {
            type: 'boolean',
            description: 'false en Factura Electrónica/Exenta; true en Boleta Electrónica afecta.',
          },
        },
      },
      items: {
        type: 'array',
        description: 'Paso 4: Líneas de productos del documento en CLP enteros.',
        items: {
          type: 'object',
          additionalProperties: false,
          required: [
            'descripcion_original',
            'nombre_normalizado',
            'categoria_sugerida',
            'cantidad_facturada',
            'unidad_medida',
            'razonamiento_empaque',
            'detalle_empaque',
            'factor_empaque',
            'unidad_base',
            'precio_unitario_facturado_clp',
            'descuento_linea_clp',
            'subtotal_linea_clp',
            'es_exento',
            'legibilidad_item',
          ],
          properties: {
            descripcion_original: { type: 'string' },
            nombre_normalizado: { type: 'string' },
            categoria_sugerida: {
              type: 'string',
              enum: CATEGORIAS_GASTRONOMIA,
            },
            cantidad_facturada: { type: 'number' },
            unidad_medida: {
              type: 'string',
              enum: [
                'UNIDAD',
                'CAJA',
                'PACK',
                'DISPLAY',
                'BIDON',
                'BARRIL',
                'KG',
                'GRAMO',
                'LITRO',
                'ML',
                'SACO',
                'MALLA',
                'BANDEJA',
                'OTRO',
              ],
            },
            razonamiento_empaque: {
              type: 'string',
              description: 'Razonamiento paso a paso del empaque antes de definir factor_empaque.',
            },
            detalle_empaque: { type: ['string', 'null'] },
            factor_empaque: { type: 'number' },
            unidad_base: {
              type: 'string',
              enum: ['LITRO', 'KG', 'UNIDAD'],
            },
            precio_unitario_facturado_clp: { type: 'integer' },
            descuento_linea_clp: { type: 'integer' },
            subtotal_linea_clp: { type: 'integer' },
            es_exento: { type: 'boolean' },
            legibilidad_item: {
              type: 'string',
              enum: ['ALTA', 'MEDIA', 'BAJA'],
            },
          },
        },
      },
      totales_documento: {
        type: 'object',
        description: 'Paso 5: Totales al pie del documento en CLP enteros.',
        additionalProperties: false,
        required: [
          'monto_neto_clp',
          'monto_exento_clp',
          'descuento_global_clp',
          'iva_19_clp',
          'impuestos_adicionales_detalle',
          'impuestos_adicionales_total_clp',
          'monto_total_clp',
        ],
        properties: {
          monto_neto_clp: { type: 'integer' },
          monto_exento_clp: { type: 'integer' },
          descuento_global_clp: { type: 'integer' },
          iva_19_clp: { type: 'integer' },
          impuestos_adicionales_detalle: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['nombre', 'tasa_pct', 'monto_clp'],
              properties: {
                nombre: { type: 'string' },
                tasa_pct: { type: ['number', 'null'] },
                monto_clp: { type: 'integer' },
              },
            },
          },
          impuestos_adicionales_total_clp: { type: 'integer' },
          monto_total_clp: { type: 'integer' },
        },
      },
      verificacion_matematica: {
        type: 'object',
        description: 'Paso 6: Auditoría aritmética antes de concluir si requiere revisión.',
        additionalProperties: false,
        required: [
          'suma_subtotales_items_clp',
          'base_esperada_items_clp',
          'diferencia_items_vs_base_clp',
          'total_recalculado_tributario_clp',
          'diferencia_total_tributario_clp',
          'explicacion_cuadratura',
        ],
        properties: {
          suma_subtotales_items_clp: { type: 'integer' },
          base_esperada_items_clp: { type: 'integer' },
          diferencia_items_vs_base_clp: { type: 'integer' },
          total_recalculado_tributario_clp: { type: 'integer' },
          diferencia_total_tributario_clp: { type: 'integer' },
          explicacion_cuadratura: { type: 'string' },
        },
      },
      evaluacion_final: {
        type: 'object',
        description: 'Paso 7: Decisión de revisión derivada de los pasos 1 a 6.',
        additionalProperties: false,
        required: ['requiere_revision', 'motivos_revision', 'observaciones_ia'],
        properties: {
          requiere_revision: { type: 'boolean' },
          motivos_revision: {
            type: 'array',
            items: {
              type: 'string',
              enum: [
                'DIFERENCIA_MATEMATICA',
                'CAMPO_ILEGIBLE',
                'RUT_DUDOSO',
                'FOLIO_FALTANTE',
                'EMPAQUE_AMBIGUO',
                'DOCUMENTO_NO_ESTANDAR',
                'IMPUESTO_ADICIONAL_DETECTADO',
              ],
            },
          },
          observaciones_ia: { type: 'string' },
        },
      },
    },
  };
}

/**
 * Invoca a la API REST de Gemini con imagen JPEG/PNG/WebP o PDF del SII en inline_data.
 * La clave API se lee exclusivamente de PropertiesService y se envía por header `x-goog-api-key`.
 */
function extractInvoiceWithGemini(mimeType, cleanBase64) {
  const apiKey = getScriptProp(PROP_KEYS.GEMINI_API_KEY, null);
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING: Configura GEMINI_API_KEY en PropertiesService.');
  }

  const model = getScriptProp(PROP_KEYS.GEMINI_MODEL, DEFAULTS.GEMINI_MODEL);
  const endpoint =
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) +
    ':generateContent';

  const requestBody = {
    systemInstruction: {
      parts: [{ text: GEMINI_SYSTEM_PROMPT }],
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: 'Extrae y valida todos los datos de este documento tributario chileno respetando estrictamente el esquema JSON.',
          },
          {
            inline_data: {
              mime_type: mimeType,
              data: cleanBase64,
            },
          },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      responseJsonSchema: getGeminiInvoiceJsonSchema(),
      maxOutputTokens: 4096,
      thinkingConfig: {
        thinkingLevel: 'low',
      },
    },
  };

  const response = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-goog-api-key': apiKey,
    },
    payload: JSON.stringify(requestBody),
    muteHttpExceptions: true,
  });

  const statusCode = response.getResponseCode();
  const rawText = response.getContentText();

  if (statusCode === 429) {
    throw new Error('GEMINI_QUOTA: Se alcanzó temporalmente el límite de consultas a Gemini. Reintenta en unos segundos.');
  }
  if (statusCode < 200 || statusCode >= 300) {
    Logger.log('Gemini HTTP ' + statusCode + ': ' + rawText.slice(0, 600));
    throw new Error('GEMINI_API_ERROR: Error del motor IA (HTTP ' + statusCode + '). Reintenta nuevamente.');
  }

  let parsedEnvelope;
  try {
    parsedEnvelope = JSON.parse(rawText);
  } catch (err) {
    throw new Error('GEMINI_PARSE_ERROR: Respuesta no válida del servicio IA.');
  }

  const candidate = parsedEnvelope.candidates && parsedEnvelope.candidates[0];
  const parts = candidate && candidate.content && candidate.content.parts;
  let jsonText = '';
  if (Array.isArray(parts)) {
    for (let i = 0; i < parts.length; i++) {
      if (parts[i].text) {
        jsonText += parts[i].text;
      }
    }
  }

  if (!jsonText) {
    throw new Error('GEMINI_EMPTY_OUTPUT: El modelo no devolvió contenido estructurado.');
  }

  try {
    return {
      modelUsed: model,
      data: JSON.parse(jsonText),
      usageMetadata: parsedEnvelope.usageMetadata || null,
    };
  } catch (err) {
    Logger.log('JSON malformado de Gemini: ' + jsonText.slice(0, 800));
    throw new Error('GEMINI_SCHEMA_ERROR: No se pudo interpretar el JSON extraído.');
  }
}
