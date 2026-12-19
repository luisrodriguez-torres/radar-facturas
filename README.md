# Radar de Facturas y Costos — MVP Gastronomía Chile

Herramienta web móvil-first (costo fijo cercano a $0) para bares, cafés y restaurantes independientes en Chile. El encargado de barra, cocina o bodega saca una foto a una factura/boleta o sube un PDF del SII desde su celular, el sistema extrae los ítems en CLP con Gemini Structured Outputs, los guarda en Google Sheets y alerta de inmediato si algún insumo subió de precio comparable respecto a la compra anterior.

---

## Arquitectura y Estructura

```text
radar-facturas-chile/
├── docs/                           # Frontend estático (publicar directo en GitHub Pages)
│   ├── index.html                  # UI móvil-first una mano + input cámara trasera y PDF SII
│   ├── manifest.webmanifest        # Instalable en pantalla de inicio iOS/Android
│   ├── css/styles.css              # Sistema visual alto contraste (botones >= 54px)
│   └── js/
│       ├── app.js                  # Máquina de estados (IDLE/PREVIEW/PROCESSING/RESULT/ERROR/SETTINGS)
│       ├── config.js               # localStorage + onboarding seguro vía #setup=<base64url>
│       ├── image-compressor.js     # Compresión Canvas (<=1600px lado largo, JPEG 0.8) + SHA-256
│       ├── api-client.js           # POST text/plain sin preflight CORS para Apps Script
│       ├── mock-backend.js         # Simulador de 5 escenarios para QA/demos sin Apps Script
│       ├── formatters.js           # Formateo CLP ($14.500), porcentajes y DTE SII
│       └── ui-renderer.js          # Renderizado DOM seguro sin innerHTML con datos OCR
├── backend/                        # Google Apps Script (runtime V8, America/Santiago)
│   ├── appsscript.json             # Manifiesto con scopes mínimos
│   ├── Config.gs                   # PropertiesService + lectura de pestaña Configuracion
│   ├── Security.gs                 # ACCESS_TOKEN tiempo constante, RateLimit, magic bytes y anti Formula Injection
│   ├── BusinessRules.gs            # Parser CLP, RUT Módulo 11, cuadratura <=$50, empaques y base neta
│   ├── GeminiClient.gs             # Prompt DTE Chile + JSON Schema ordenado + llamada REST x-goog-api-key
│   ├── PriceRadar.gs               # Comparación histórica comparable + severidad e impacto CLP
│   ├── SheetRepo.gs                # Lecturas/escrituras batch + dedup 2 niveles
│   ├── Setup.gs                    # setupSpreadsheet() idempotente (6 pestañas + fórmulas Dashboard)
│   └── Code.gs                     # doGet (healthcheck) y doPost con LockService
└── tests/
    ├── unit/business-rules.test.mjs # Pruebas unitarias sobre los .gs reales (Node built-in test runner)
    └── fixtures/                   # Generador de PNG HD 2400x3200 y PDF SII de prueba
```

---

## Despliegue en 10 Minutos (Producción Real)

### Paso 1 — Crear la Planilla y el Proyecto de Google Apps Script

1. Crea una nueva planilla en **Google Sheets** (ej. `Radar de Costos - Mi Local`).
2. Ve a **Extensiones → Apps Script**.
3. En **Configuración del proyecto** (engranaje), activa **Mostrar el archivo de manifiesto `appsscript.json` en el editor**.
4. Reemplaza `appsscript.json` y crea cada archivo `.gs` de `backend/` (`Config.gs`, `Security.gs`, `BusinessRules.gs`, `GeminiClient.gs`, `PriceRadar.gs`, `SheetRepo.gs`, `Setup.gs`, `Code.gs`).

### Paso 2 — Inicializar Hojas y Credenciales Seguras

1. En el editor de Apps Script, selecciona la función `setupSpreadsheet` y presiona **Ejecutar**.
   - Crea automáticamente las 6 pestañas (`Dashboard`, `Alertas_Alzas`, `Facturas`, `Detalle_Items`, `Configuracion`, `Alias_Insumos`), formatos CLP (`$#,##0`), validaciones dropdown, formato condicional y todas las fórmulas del panel del dueño.
   - Registra automáticamente `SPREADSHEET_ID` en `PropertiesService`.
2. Configura tus secretos **únicamente** en **Configuración del proyecto → Propiedades de la secuencia de comandos** (o ejecutando `initSecuritySecrets('TU_GEMINI_API_KEY')` una sola vez):
   - `GEMINI_API_KEY`: tu API key de Google AI Studio.
   - `ACCESS_TOKEN`: token secreto aleatorio de 32+ caracteres (generado automáticamente si ejecutas `initSecuritySecrets()`).
   - `GEMINI_MODEL` *(opcional)*: por defecto `gemini-3.5-flash-lite` (máxima velocidad `< 10 s` y menor costo). Puedes cambiarlo a `gemini-3.8-flash` sin redesplegar código.
   - `LOCAL_TOKENS_JSON` *(opcional multi-sucursal)*: `{"Barra Providencia":"tok_aaa","Cocina Ñuñoa":"tok_bbb"}`.

> **Importante:** Si un encargado pierde el celular o deja el local, ejecuta `rotateAccessToken()` en Apps Script para revocar el token anterior al instante.

### Paso 3 — Publicar Apps Script como Web App

1. En Apps Script haz clic en **Implementar → Nueva implementación → Aplicación web**.
2. Configura:
   - **Ejecutar como:** `Yo` (tu cuenta dueña de la planilla).
   - **Quién tiene acceso:** `Cualquier persona` *(la seguridad se aplica en `Code.gs` exigiendo `ACCESS_TOKEN` válido en cada `POST`)*.
3. Copia la URL terminada en `/exec` (`https://script.google.com/macros/s/.../exec`).

### Paso 4 — Publicar el Frontend en GitHub Pages

1. Sube este repositorio a GitHub.
2. En **Settings → Pages**, selecciona **Branch: `main`** y carpeta **`/docs`**.
3. Abre la URL pública en el celular del encargado, toca el ícono de engranaje (Ajustes), desactiva **Modo Simulación**, pega la URL `/exec` y el `ACCESS_TOKEN` del local y pulsa **Probar conexión → Guardar ajustes**.
4. En iPhone (Safari: *Compartir → Agregar a inicio*) o Android (Chrome: *Instalar app*) déjala como acceso directo en la pantalla principal.

#### Onboarding Rápido por QR (`#setup=`)

Puedes generar un link/QR para enrolar un celular en 10 segundos sin dictar el token. El fragmento `#setup=` jamás se envía al servidor de GitHub Pages y la app lo borra de inmediato de la barra de direcciones (`history.replaceState`):

```js
const payload = btoa(JSON.stringify({
  url: 'https://script.google.com/macros/s/TU_ID/exec',
  token: 'TU_ACCESS_TOKEN',
  local: 'Barra Principal'
})).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
console.log(`https://tu-usuario.github.io/radar-facturas/#setup=${payload}`);
```

---

## Pruebas Locales y Modo Mock

```bash
# 1. Ejecutar pruebas unitarias de reglas de negocio chilenas (directo sobre backend/*.gs)
npm test

# 2. Generar fixtures binarios (imagen HD 2400x3200 y PDF SII)
npm run fixtures

# 3. Levantar servidor local del frontend (abre http://localhost:8080 en viewport móvil 390x844)
npm run serve
```

En el navegador, el chip **MOCK** en la barra superior permite alternar entre los 5 escenarios sin necesidad de Apps Script: `Normal`, `Alza >8%`, `Revisión`, `Duplicado` y `Sin señal` (probando reintento sin volver a sacar la foto).
