/**
 * ui-renderer.js
 * Renderizado seguro (DOM puro con textContent, cero innerHTML con datos OCR)
 * para el historial del turno y las pantallas de resultado.
 */

import {
  formatClp,
  formatDocType,
  formatNumber,
  formatPercent,
  formatUnitBase,
} from './formatters.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined && text !== null) {
    node.textContent = String(text);
  }
  return node;
}

export function renderRecentList(container, clearBtn, scans) {
  container.textContent = '';

  if (!scans || scans.length === 0) {
    if (clearBtn) clearBtn.hidden = true;
    container.appendChild(
      el('div', 'recent-empty', 'Aún no hay facturas cargadas en este turno. Usa el botón de cámara abajo.')
    );
    return;
  }

  if (clearBtn) clearBtn.hidden = false;

  scans.forEach((scan) => {
    const row = el('div', 'recent-row');

    const info = el('div', 'recent-info');
    info.appendChild(el('div', 'recent-provider', scan.provider || 'Proveedor'));
    info.appendChild(
      el('div', 'recent-meta mono', `${scan.docShort || 'Doc'} #${scan.folio || 'S/F'} · ${scan.time || ''}`)
    );

    const right = el('div', 'recent-right');
    right.appendChild(el('div', 'recent-total mono', formatClp(scan.totalClp || 0)));

    let badgeClass = 'badge badge--ok';
    let badgeText = 'OK';
    if (scan.status === 'success_with_alerts') {
      badgeClass = 'badge badge--danger';
      badgeText = `${scan.alertsCount || 1} ALZA`;
    } else if (scan.status === 'success_needs_review') {
      badgeClass = 'badge badge--warn';
      badgeText = 'REVISAR';
    } else if (scan.status === 'duplicate') {
      badgeClass = 'badge badge--info';
      badgeText = 'DUPLICADO';
    }
    right.appendChild(el('span', badgeClass, badgeText));

    row.appendChild(info);
    row.appendChild(right);
    container.appendChild(row);
  });
}

export function renderResultView(container, result) {
  container.textContent = '';

  if (result.status === 'duplicate') {
    container.appendChild(buildDuplicateBanner(result));
    if (result.existingInvoice) {
      container.appendChild(buildDuplicateDetailsCard(result.existingInvoice));
    }
    return;
  }

  const doc = result.documento || {};
  const alertas = Array.isArray(result.alertas_alzas) ? result.alertas_alzas : [];
  const items = Array.isArray(result.items) ? result.items : [];
  const bajas = Array.isArray(result.bajas_detectadas) ? result.bajas_detectadas : [];

  // 1. Banner principal de estado
  container.appendChild(buildStatusBanner(result, doc, alertas));

  // 2. Bloque destacado en rojo de Alertas de Alza (máxima prioridad visual)
  if (alertas.length > 0) {
    container.appendChild(buildAlertsBlock(alertas, result.umbralAlzaPct || 8));
  }

  // 3. Banner de revisión si aplica (aunque también haya alertas)
  if (doc.requiere_revision && doc.observaciones_ia) {
    const revBanner = el('div', 'status-banner status-banner--review');
    const head = el('div', 'banner-head');
    head.appendChild(el('h3', 'banner-title', 'Guardada con revisión pendiente'));
    head.appendChild(el('span', 'badge badge--warn', 'NO BLOQUEADA'));
    revBanner.appendChild(head);
    revBanner.appendChild(el('p', 'banner-copy', doc.observaciones_ia));
    container.appendChild(revBanner);
  } else if (doc.observaciones_ia) {
    const noteBanner = el('div', 'status-banner status-banner--duplicate');
    noteBanner.appendChild(el('p', 'banner-copy', doc.observaciones_ia));
    container.appendChild(noteBanner);
  }

  // 4. Bajas de precio destacables (feedback positivo breve)
  if (bajas.length > 0) {
    const drop = bajas[0];
    const dropBanner = el('div', 'status-banner status-banner--ok');
    dropBanner.appendChild(
      el(
        'p',
        'banner-copy',
        `Buena compra: ${drop.insumo} bajó ${formatPercent(drop.variacion_pct)} (${formatClp(drop.precio_anterior_clp)} → ${formatClp(drop.precio_actual_clp)} / ${formatUnitBase(drop.unidad_base)}).`
      )
    );
    container.appendChild(dropBanner);
  }

  // 5. Tarjeta resumen tributario (CLP enteros, Neto, IVA 19%, ILA, Total)
  container.appendChild(buildInvoiceSummaryCard(doc, result));

  // 6. Tabla resumida de ítems extraídos y comparables
  container.appendChild(buildItemsTableCard(items));
}

function buildStatusBanner(result, doc, alertas) {
  let cls = 'status-banner status-banner--ok';
  let title = 'Factura guardada y cuadrada';
  let badgeCls = 'badge badge--ok';
  let badgeLabel = 'OK';
  let copy = `Registrada en Google Sheets (${result.invoiceId || 'OK'}) en ${((result.elapsedMs || 0) / 1000).toFixed(1)} s.`;

  if (alertas.length > 0) {
    cls = 'status-banner status-banner--alert';
    title = alertas.length === 1
      ? 'Guardada · 1 alza de precio detectada'
      : `Guardada · ${alertas.length} alzas de precio detectadas`;
    badgeCls = 'badge badge--danger';
    badgeLabel = 'ALERTA ALZA';
    copy = `Se registró la factura y se crearon ${alertas.length} alerta(s) en la pestaña Alertas_Alzas.`;
  } else if (doc.requiere_revision) {
    cls = 'status-banner status-banner--review';
    title = 'Guardada · Requiere revisión';
    badgeCls = 'badge badge--warn';
    badgeLabel = 'REVISAR';
    copy = `La factura quedó respaldada en Sheets sin bloquear tu turno (${result.invoiceId || ''}).`;
  }

  const box = el('div', cls);
  const head = el('div', 'banner-head');
  head.appendChild(el('h2', 'banner-title', title));
  head.appendChild(el('span', badgeCls, badgeLabel));
  box.appendChild(head);
  box.appendChild(el('p', 'banner-copy', copy));
  return box;
}

function buildAlertsBlock(alertas, thresholdPct) {
  const section = el('section', 'alerts-block');
  section.setAttribute('aria-label', 'Alertas de alza de precios');

  const header = el('div', 'alerts-block-header');
  header.appendChild(el('h3', 'alerts-block-title', `Alzas sobre +${thresholdPct}%`));
  header.appendChild(el('span', 'badge badge--danger', `${alertas.length} INSUMO${alertas.length > 1 ? 'S' : ''}`));
  section.appendChild(header);

  const list = el('div', 'alert-list');
  alertas.forEach((alerta) => {
    const card = el('article', 'alert-item');

    const top = el('div', 'alert-item-top');
    const nameWrap = el('div');
    nameWrap.appendChild(el('div', 'alert-item-name', alerta.insumo || 'Insumo'));
    const packDesc = alerta.detalle_empaque
      ? `Empaque: ${alerta.detalle_empaque} · Base: ${formatUnitBase(alerta.unidad_base)}`
      : `Base comparable: ${formatUnitBase(alerta.unidad_base)}`;
    nameWrap.appendChild(el('div', 'alert-item-pack', packDesc));

    top.appendChild(nameWrap);
    top.appendChild(el('span', 'alert-pct', formatPercent(alerta.variacion_pct)));
    card.appendChild(top);

    const prices = el('div', 'alert-prices');
    const compare = el('div', 'alert-price-compare mono');
    compare.appendChild(document.createTextNode(`${formatClp(alerta.precio_anterior_clp)} → `));
    const currentStrong = el('strong', '', `${formatClp(alerta.precio_actual_clp)}/${formatUnitBase(alerta.unidad_base)}`);
    compare.appendChild(currentStrong);

    const impact = el('div', 'alert-impact mono', `+${formatClp(alerta.impacto_compra_clp || 0)} hoy`);
    prices.appendChild(compare);
    prices.appendChild(impact);
    card.appendChild(prices);

    list.appendChild(card);
  });

  section.appendChild(list);
  return section;
}

function buildInvoiceSummaryCard(doc, result) {
  const card = el('section', 'invoice-summary-card');

  const head = el('div', 'summary-header');
  const left = el('div');
  left.appendChild(el('h3', 'summary-provider', doc.razon_social || 'Proveedor'));
  const sub = el('p', 'summary-sub mono');
  sub.appendChild(document.createTextNode(`${formatDocType(doc.tipo_documento)} #${doc.folio || 'S/F'} · `));
  sub.appendChild(el('span', 'nowrap', `RUT ${doc.rut_proveedor || 'S/R'}`));
  if (doc.fecha_emision) {
    sub.appendChild(document.createTextNode(' · '));
    sub.appendChild(el('span', 'nowrap', doc.fecha_emision));
  }
  left.appendChild(sub);

  const right = el('div', 'summary-total-box');
  right.appendChild(el('div', 'summary-total-label', 'Total CLP'));
  right.appendChild(el('div', 'summary-total-value mono', formatClp(doc.monto_total_clp || 0)));

  head.appendChild(left);
  head.appendChild(right);
  card.appendChild(head);

  const grid = el('div', 'tax-grid');
  const cells = [
    ['Neto', formatClp(doc.monto_neto_clp || 0)],
    ['IVA 19%', formatClp(doc.iva_19_clp || 0)],
  ];
  if (doc.monto_exento_clp > 0) {
    cells.push(['Exento', formatClp(doc.monto_exento_clp)]);
  }
  if (doc.impuestos_adicionales_clp > 0) {
    cells.push(['ILA / Adic.', formatClp(doc.impuestos_adicionales_clp)]);
  }
  cells.push([
    'Cuadratura',
    doc.diferencia_cuadratura_clp === 0
      ? 'Exacta ($0)'
      : `${doc.diferencia_cuadratura_clp > 0 ? '+' : ''}${formatClp(doc.diferencia_cuadratura_clp)}`,
  ]);
  cells.push(['Tiempo', `${((result.elapsedMs || 0) / 1000).toFixed(1)} s`]);

  cells.forEach(([label, val]) => {
    const cell = el('div', 'tax-cell');
    cell.appendChild(el('span', '', label));
    cell.appendChild(el('strong', 'mono', val));
    grid.appendChild(cell);
  });

  card.appendChild(grid);
  return card;
}

function buildItemsTableCard(items) {
  const card = el('section', 'items-card');

  const head = el('div', 'items-card-head');
  head.appendChild(el('h3', 'items-card-title', `Detalle de insumos (${items.length})`));
  head.appendChild(el('span', 'badge badge--neutral', 'CLP NETO'));
  card.appendChild(head);

  const table = el('table', 'items-table');
  const thead = document.createElement('thead');
  const headRow = document.createElement('tr');
  headRow.appendChild(el('th', '', 'Insumo / Empaque'));
  headRow.appendChild(el('th', '', 'Subtotal / Var.'));
  thead.appendChild(headRow);
  table.appendChild(thead);

  const tbody = document.createElement('tbody');
  items.forEach((item) => {
    const tr = el('tr', item.disparo_alerta ? 'is-alert-row' : '');

    const tdName = document.createElement('td');
    tdName.appendChild(el('div', 'item-name', item.nombre_normalizado || item.descripcion_original));
    const qtyLabel = `${formatNumber(item.cantidad_facturada)} ${String(item.unidad_medida || '').toLowerCase()}` +
      (item.detalle_empaque ? ` (${item.detalle_empaque})` : '');
    tdName.appendChild(el('div', 'item-meta', qtyLabel));
    tdName.appendChild(
      el(
        'div',
        'item-comparable mono',
        `Comparable: ${formatClp(item.precio_comparable_neto_clp)}/${formatUnitBase(item.unidad_base)}`
      )
    );

    const tdVal = document.createElement('td');
    tdVal.appendChild(el('div', 'item-name mono', formatClp(item.subtotal_linea_clp)));

    let deltaClass = 'item-meta mono';
    if (item.disparo_alerta) {
      deltaClass = 'item-meta mono delta-up';
    } else if (item.variacion_pct !== null && item.variacion_pct <= -5) {
      deltaClass = 'item-meta mono delta-down';
    }
    tdVal.appendChild(el('div', deltaClass, formatPercent(item.variacion_pct)));

    tr.appendChild(tdName);
    tr.appendChild(tdVal);
    tbody.appendChild(tr);
  });

  table.appendChild(tbody);
  card.appendChild(table);
  return card;
}

function buildDuplicateBanner(result) {
  const box = el('div', 'status-banner status-banner--duplicate');
  const head = el('div', 'banner-head');
  head.appendChild(el('h2', 'banner-title', 'Factura ya registrada'));
  head.appendChild(el('span', 'badge badge--info', 'DUPLICADO EVITADO'));
  box.appendChild(head);
  box.appendChild(
    el(
      'p',
      'banner-copy',
      result.message || 'Esta factura ya existe en Google Sheets. No se guardó ningún registro doble.'
    )
  );
  return box;
}

function buildDuplicateDetailsCard(existing) {
  const card = el('section', 'invoice-summary-card');
  const head = el('div', 'summary-header');

  const left = el('div');
  left.appendChild(el('h3', 'summary-provider', existing.razon_social || 'Proveedor'));
  left.appendChild(
    el(
      'p',
      'summary-sub mono',
      `${formatDocType(existing.tipo_documento)} #${existing.folio || 'S/F'} · RUT ${existing.rut_proveedor || ''}`
    )
  );

  const right = el('div', 'summary-total-box');
  right.appendChild(el('div', 'summary-total-label', 'Total previo'));
  right.appendChild(el('div', 'summary-total-value mono', formatClp(existing.monto_total_clp || 0)));

  head.appendChild(left);
  head.appendChild(right);
  card.appendChild(head);

  const grid = el('div', 'tax-grid');
  [
    ['ID Previo', existing.id_factura || '—'],
    ['Fecha Emisión', existing.fecha_emision || '—'],
    ['Cargada el', existing.timestamp_carga || '—'],
    ['Estado', existing.estado_revision || 'OK_AUTO'],
  ].forEach(([label, val]) => {
    const cell = el('div', 'tax-cell');
    cell.appendChild(el('span', '', label));
    cell.appendChild(el('strong', 'mono', val));
    grid.appendChild(cell);
  });

  card.appendChild(grid);
  return card;
}
