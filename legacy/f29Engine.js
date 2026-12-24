/**
 * @module f29Engine
 * @description Motor de cálculo del Formulario 29 (SII Chile) y contraste contra la propuesta del SII.
 *
 * Entradas principales (`calculateF29FromRecords`):
 * - `periodo` (YYYY-MM), `cliente`, `facturas`, `liquidaciones`, `tasaPPM`, `remanenteAnterior`, `factorUsoComun`.
 *
 * Salidas:
 * - Desglose por códigos F29 (538 Débito Fiscal, 537 Crédito Fiscal, 504 Remanente anterior, 89 IVA determinado,
 *   77 Remanente siguiente, 62 PPM, 48 Impuesto Único, 151 Retención Honorarios, 91 Total a pagar).
 *
 * Reglas tributarias no obvias:
 * - Las Notas de Crédito (TIPO_DTE = '61') restan al Débito Fiscal (ventas) o al Crédito Fiscal (compras).
 * - Las compras marcadas `iva_no_recuperable` o `no_incluir` NO suman a Cód. 537, sin alterar el flujo bancario.
 * - Las compras `uso_comun` aplican proporcionalidad del período (`factorUsoComun`).
 * - Antes de pasar a estado `revisado`/`declarado`/`pagado`, `server.js` exige validación explícita de PPM y remanente.
 *
 * Efectos secundarios: Ninguno (módulo puro; persistencia en `clientes/{id}/impuestos/{YYYY-MM}` ocurre en `server.js`).
 */
const accounting = require('./accountingDomain');

const DEFAULT_HONORARIOS_RATE_2026 = 0.1525; // Retención boletas de honorarios Chile 2026 (15,25%)

function roundPesos(value) {
    return Math.round(Number(value) || 0);
}

function roundUtm(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
}

function previousPeriodo(periodo) {
    const normalized = accounting.normalizePeriodo(periodo);
    const match = String(normalized || '').match(/^(\d{4})-(\d{2})$/);
    if (!match) return null;
    let year = Number(match[1]);
    let month = Number(match[2]) - 1;
    if (month < 1) {
        month = 12;
        year -= 1;
    }
    return `${year}-${String(month).padStart(2, '0')}`;
}

function inferDefaultPpmRate(cliente = {}) {
    const explicit = cliente.tasaPPM ?? cliente.TASA_PPM;
    if (explicit !== undefined && explicit !== null && explicit !== '') {
        const num = Number(explicit);
        if (Number.isFinite(num) && num >= 0) {
            return num > 1 ? num / 100 : num;
        }
    }
    const regimen = String(cliente.regimenTributario || cliente.REGIMEN_TRIBUTARIO || '').toUpperCase();
    if (regimen.includes('14 A') || regimen.includes('SEMI')) return 0.01;
    if (regimen.includes('14 D8') || regimen.includes('TRANSPARENTE')) return 0.002;
    if (regimen.includes('14 D') || regimen.includes('PRO PYME') || regimen.includes('PYME')) return 0.0025;
    return 0.0025;
}

function isCancelledInvoice(factura = {}) {
    const estado = String(factura.estado || factura.ESTADO || '').trim().toLowerCase();
    return estado === 'anulado' || estado === 'anulada';
}

function calculateF29FromRecords({
    periodo,
    cliente = {},
    facturas = [],
    liquidaciones = [],
    tasaPPM,
    remanenteAnterior = 0,
    remanenteAnteriorUtm = 0,
    utmAnterior = 0,
    utmActual = 0,
    factorUsoComun = 1,
    impuestoUnicoManual = null,
    retencionHonorariosManual = null
} = {}) {
    const periodoNormalizado = accounting.normalizePeriodo(periodo);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodoNormalizado)) {
        return { success: false, error: 'El período debe tener formato YYYY-MM.' };
    }

    const ppmRate = (tasaPPM !== undefined && tasaPPM !== null && tasaPPM !== '')
        ? (Number(tasaPPM) > 1 ? Number(tasaPPM) / 100 : Math.max(0, Number(tasaPPM) || 0))
        : inferDefaultPpmRate(cliente);
    const factorPeriodo = accounting.clampFactor(factorUsoComun, 1);

    let ventasNetasAfectas = 0;
    let ventasExentas = 0;
    let ivaVentasAfectas = 0;
    let ncVentasNeto = 0;
    let ncVentasIva = 0;
    let ndVentasNeto = 0;
    let ndVentasIva = 0;

    let comprasNetasAfectas = 0;
    let comprasExentas = 0;
    let ivaComprasAfectas = 0;
    let comprasActivoFijoNeto = 0;
    let comprasActivoFijoIva = 0;
    let ncComprasNeto = 0;
    let ncComprasIva = 0;
    let ndComprasNeto = 0;
    let ndComprasIva = 0;
    let ivaNoRecuperableTotal = 0;
    let ivaUsoComunTotal = 0;

    let retencionHonorariosCalc = 0;
    let cantidadVentas = 0;
    let cantidadCompras = 0;
    let cantidadHonorarios = 0;
    let omitidosAnulados = 0;
    let omitidosNoIncluir = 0;
    const documentosIncluidos = [];
    const advertencias = [];

    for (const rawDoc of facturas) {
        const doc = accounting.normalizeDte(rawDoc);
        const docPeriodo = accounting.normalizePeriodo(
            doc['MES_AÑO'] || accounting.periodoFromDate(doc.FECHA)
        );
        if (docPeriodo !== periodoNormalizado) continue;
        if (isCancelledInvoice(rawDoc)) {
            omitidosAnulados++;
            continue;
        }

        const tipo = doc.TIPO;
        const tipoDoc = String(doc.TIPO_DTE || rawDoc.tipoDoc || '33').trim().toUpperCase();
        const neto = Math.abs(roundPesos(doc.NETO));
        const iva = Math.abs(roundPesos(doc.IVA));
        const total = Math.abs(roundPesos(doc.TOTAL || (neto + iva)));

        if (tipoDoc === 'BH') {
            const retencion = iva > 0 ? iva : roundPesos(total * DEFAULT_HONORARIOS_RATE_2026);
            retencionHonorariosCalc += retencion;
            cantidadHonorarios++;
            documentosIncluidos.push({
                id: rawDoc.id || null,
                tipo: 'HONORARIOS',
                tipoDoc: 'BH',
                folio: doc.FOLIO || '-',
                fecha: doc.FECHA || '-',
                razonSocial: doc.RAZON_SOCIAL_EMISOR || doc.RAZON_SOCIAL_RECEPTOR || rawDoc.razonSocial || '-',
                neto,
                iva: retencion,
                total
            });
            continue;
        }

        if (tipo === 'VENTA') {
            cantidadVentas++;
            if (tipoDoc === '61') {
                ncVentasNeto += neto;
                ncVentasIva += iva;
            } else if (tipoDoc === '56') {
                ndVentasNeto += neto;
                ndVentasIva += iva;
            } else if (tipoDoc === '34' || tipoDoc === '41' || (iva === 0 && neto > 0 && cliente.afectoIVA === false)) {
                ventasExentas += neto || total;
            } else {
                ventasNetasAfectas += neto;
                ivaVentasAfectas += iva;
            }
            documentosIncluidos.push({
                id: rawDoc.id || null,
                tipo: 'VENTA',
                tipoDoc,
                folio: doc.FOLIO || '-',
                fecha: doc.FECHA || '-',
                razonSocial: doc.RAZON_SOCIAL_RECEPTOR || rawDoc.razonSocial || '-',
                neto: tipoDoc === '61' ? -neto : neto,
                iva: tipoDoc === '61' ? -iva : iva,
                total: tipoDoc === '61' ? -total : total
            });
        } else if (tipo === 'COMPRA') {
            const tratamientoIva = accounting.normalizeVatTreatment(rawDoc.tratamientoIva || rawDoc.TRATAMIENTO_IVA || 'credito_fiscal');
            const categoria = String(rawDoc.categoria || '').trim().toUpperCase();

            if (tratamientoIva === 'no_incluir') {
                omitidosNoIncluir++;
                documentosIncluidos.push({
                    id: rawDoc.id || null,
                    tipo: 'COMPRA',
                    tipoDoc,
                    folio: doc.FOLIO || '-',
                    fecha: doc.FECHA || '-',
                    razonSocial: doc.RAZON_SOCIAL_EMISOR || rawDoc.razonSocial || '-',
                    tratamientoIva,
                    incluidoEnF29: false,
                    neto,
                    iva: 0,
                    ivaOriginal: iva,
                    total
                });
                continue;
            }

            cantidadCompras++;
            let ivaEfectivoCredito = iva;
            let ivaNoRecDoc = 0;
            if (tratamientoIva === 'iva_no_recuperable') {
                ivaEfectivoCredito = 0;
                ivaNoRecDoc = iva;
            } else if (tratamientoIva === 'uso_comun') {
                const factorDoc = accounting.clampFactor(rawDoc.factorUsoComun ?? rawDoc.factorProporcionalidad, factorPeriodo);
                ivaEfectivoCredito = roundPesos(iva * factorDoc);
                ivaNoRecDoc = Math.max(0, iva - ivaEfectivoCredito);
                ivaUsoComunTotal += (tipoDoc === '61' ? -ivaEfectivoCredito : ivaEfectivoCredito);
            }

            if (tipoDoc === '61') {
                ncComprasNeto += neto;
                ncComprasIva += ivaEfectivoCredito;
                ivaNoRecuperableTotal = Math.max(0, ivaNoRecuperableTotal - ivaNoRecDoc);
            } else if (tipoDoc === '56') {
                ndComprasNeto += neto;
                ndComprasIva += ivaEfectivoCredito;
                ivaNoRecuperableTotal += ivaNoRecDoc;
            } else if (tipoDoc === '34' || (iva === 0 && neto > 0)) {
                comprasExentas += neto || total;
            } else {
                comprasNetasAfectas += neto;
                ivaComprasAfectas += ivaEfectivoCredito;
                ivaNoRecuperableTotal += ivaNoRecDoc;
                if (categoria.includes('ACTIVO FIJO')) {
                    comprasActivoFijoNeto += neto;
                    comprasActivoFijoIva += ivaEfectivoCredito;
                }
            }
            documentosIncluidos.push({
                id: rawDoc.id || null,
                tipo: 'COMPRA',
                tipoDoc,
                folio: doc.FOLIO || '-',
                fecha: doc.FECHA || '-',
                razonSocial: doc.RAZON_SOCIAL_EMISOR || rawDoc.razonSocial || '-',
                tratamientoIva,
                incluidoEnF29: true,
                neto: tipoDoc === '61' ? -neto : neto,
                iva: tipoDoc === '61' ? -ivaEfectivoCredito : ivaEfectivoCredito,
                ivaOriginal: tipoDoc === '61' ? -iva : iva,
                total: tipoDoc === '61' ? -total : total
            });
        }
    }

    // Impuesto Único 2da Categoría desde liquidaciones del período
    let impuestoUnicoCalc = 0;
    let cantidadLiquidaciones = 0;
    for (const liqDoc of liquidaciones) {
        const liqPeriodo = accounting.normalizePeriodo(liqDoc.periodo || liqDoc.mesAno || liqDoc.MES_AÑO || '');
        if (liqPeriodo !== periodoNormalizado) continue;
        cantidadLiquidaciones++;
        const liq = liqDoc.liquidacion || liqDoc;
        impuestoUnicoCalc += Math.max(0, roundPesos(
            liq.impuesto_unico ?? liq.impuestoUnico ?? liq.desc_impuesto ?? 0
        ));
    }

    // Remanente crédito fiscal período anterior (con soporte de reajuste UTM si existe)
    let remanenteAplicado = Math.max(0, roundPesos(remanenteAnterior));
    if (remanenteAplicado === 0 && Number(remanenteAnteriorUtm) > 0 && Number(utmActual) > 0) {
        remanenteAplicado = roundPesos(Number(remanenteAnteriorUtm) * Number(utmActual));
    } else if (remanenteAplicado > 0 && Number(utmAnterior) > 0 && Number(utmActual) > 0 && utmAnterior !== utmActual) {
        const utmBase = roundUtm(remanenteAplicado / Number(utmAnterior));
        remanenteAplicado = roundPesos(utmBase * Number(utmActual));
    }

    const ventasNetas = Math.max(0, ventasNetasAfectas + ndVentasNeto - ncVentasNeto);
    const comprasNetas = Math.max(0, comprasNetasAfectas + ndComprasNeto - ncComprasNeto);
    const baseImponiblePpm = Math.max(0, ventasNetas + ventasExentas);

    const debitoFiscal = Math.max(0, ivaVentasAfectas + ndVentasIva - ncVentasIva);
    const creditoFiscalMes = Math.max(0, ivaComprasAfectas + ndComprasIva - ncComprasIva);
    const creditoFiscalTotal = creditoFiscalMes + remanenteAplicado;

    let ivaAPagar = debitoFiscal - creditoFiscalTotal;
    let remanenteSiguiente = 0;
    if (ivaAPagar < 0) {
        remanenteSiguiente = Math.abs(ivaAPagar);
        ivaAPagar = 0;
    }

    const remanenteSiguienteUtm = Number(utmActual) > 0
        ? roundUtm(remanenteSiguiente / Number(utmActual))
        : 0;

    const ppm = roundPesos(baseImponiblePpm * ppmRate);
    const impuestoUnico = impuestoUnicoManual !== null && impuestoUnicoManual !== undefined && impuestoUnicoManual !== ''
        ? Math.max(0, roundPesos(impuestoUnicoManual))
        : impuestoUnicoCalc;
    const retencionHonorarios = retencionHonorariosManual !== null && retencionHonorariosManual !== undefined && retencionHonorariosManual !== ''
        ? Math.max(0, roundPesos(retencionHonorariosManual))
        : retencionHonorariosCalc;

    const totalPagarF29 = ivaAPagar + ppm + impuestoUnico + retencionHonorarios;

    if (cantidadVentas === 0 && cantidadCompras === 0) {
        advertencias.push(`No existen DTEs registrados en el sistema para el período ${periodoNormalizado}.`);
    }
    if (ventasNetas > 0 && ppmRate === 0) {
        advertencias.push('La tasa de PPM está en 0%. Verifica la tasa vigente en el SII para este contribuyente.');
    }

    const codigos = {
        538: { codigo: '538', nombre: 'Total Débito Fiscal (IVA Ventas - NC + ND)', monto: debitoFiscal },
        504: { codigo: '504', nombre: 'Remanente Crédito Fiscal mes anterior', monto: remanenteAplicado },
        537: { codigo: '537', nombre: 'Total Crédito Fiscal (IVA Compras + Remanente)', monto: creditoFiscalTotal },
        89: { codigo: '89', nombre: 'IVA Determinado a Pagar', monto: ivaAPagar },
        77: { codigo: '77', nombre: 'Remanente de Crédito Fiscal mes siguiente', monto: remanenteSiguiente },
        563: { codigo: '563', nombre: 'Base Imponible PPM (Ingresos netos)', monto: baseImponiblePpm },
        62: { codigo: '62', nombre: 'PPM Obligatorio', monto: ppm },
        48: { codigo: '48', nombre: 'Impuesto Único 2ª Categoría (Trabajadores)', monto: impuestoUnico },
        151: { codigo: '151', nombre: 'Retención Boletas de Honorarios', monto: retencionHonorarios },
        91: { codigo: '91', nombre: 'Total a Pagar F29 (dentro de plazo)', monto: totalPagarF29 }
    };

    return {
        success: true,
        value: {
            mesAno: periodoNormalizado,
            tasaPPM: ppmRate,
            utmActual: Number(utmActual) || 0,
            ventasNetas,
            ventasExentas,
            comprasNetas,
            comprasExentas,
            comprasActivoFijoNeto,
            comprasActivoFijoIva,
            baseImponiblePpm,
            ivaVentas: debitoFiscal,
            ivaCompras: creditoFiscalMes,
            ivaNoRecuperable: ivaNoRecuperableTotal,
            ivaUsoComun: Math.max(0, ivaUsoComunTotal),
            factorUsoComun: factorPeriodo,
            remanenteAnterior: remanenteAplicado,
            creditoFiscalTotal,
            ivaAPagar,
            remanenteSiguiente,
            remanenteSiguienteUtm,
            ppm,
            impuestoUnico,
            retencionHonorarios,
            totalPagarF29,
            resumenDocumentos: {
                cantidadVentas,
                cantidadCompras,
                cantidadHonorarios,
                cantidadLiquidaciones,
                omitidosAnulados,
                omitidosNoIncluir
            },
            codigos,
            documentosIncluidos,
            advertencias
        }
    };
}

function diagnosticHintForCode(codigo, diff) {
    const sign = diff > 0 ? 'SV es mayor que SII' : 'SII es mayor que SV';
    const hints = {
        538: `${sign}: revisa boletas/facturas de venta o notas de crédito emitidas faltantes en RCV.`,
        504: `${sign}: revisa el remanente declarado el mes anterior y su reajuste por UTM.`,
        537: `${sign}: revisa compras no acuse-recibo, compras supermercado/uso común o notas de crédito recibidas.`,
        89: `${sign}: diferencia derivada del débito fiscal, crédito fiscal o remanente anterior.`,
        77: `${sign}: diferencia en el remanente que se arrastra al próximo período.`,
        62: `${sign}: verifica la tasa PPM vigente en el SII y si hay ventas exentas en la base imponible.`,
        48: `${sign}: revisa el Impuesto Único retenido en las liquidaciones de sueldo del mes.`,
        151: `${sign}: revisa las boletas de honorarios recibidas y su tasa de retención vigente.`,
        91: `${sign}: revisa las líneas con diferencia arriba antes de declarar en el SII.`
    };
    return hints[String(codigo)] || `${sign}: revisar respaldo tributario.`;
}

function contrastWithSiiProposal(calculado, propuestaSii = {}, { tolerance = 10 } = {}) {
    const codesToCompare = ['538', '504', '537', '89', '77', '62', '48', '151', '91'];
    const rawProposal = propuestaSii && typeof propuestaSii === 'object' ? propuestaSii : {};

    let hasAnyProposalValue = false;
    let diferenciasCount = 0;
    const lineas = [];

    for (const code of codesToCompare) {
        const lineCalc = calculado.codigos && calculado.codigos[code];
        if (!lineCalc) continue;
        const svMonto = roundPesos(lineCalc.monto);
        const rawSii = rawProposal[code];
        const hasSii = rawSii !== undefined && rawSii !== null && String(rawSii).trim() !== '';

        if (!hasSii) {
            lineas.push({
                codigo: code,
                nombre: lineCalc.nombre,
                sistema: svMonto,
                sii: null,
                diferencia: null,
                estado: 'PENDIENTE',
                diagnostico: 'Ingresa el valor de la propuesta SII para contrastar.'
            });
            continue;
        }

        hasAnyProposalValue = true;
        const siiMonto = roundPesos(rawSii);
        const diferencia = svMonto - siiMonto;
        const cuadra = Math.abs(diferencia) <= tolerance;
        if (!cuadra) diferenciasCount++;

        lineas.push({
            codigo: code,
            nombre: lineCalc.nombre,
            sistema: svMonto,
            sii: siiMonto,
            diferencia,
            estado: cuadra ? 'CUADRA' : 'DIFERENCIA',
            diagnostico: cuadra
                ? (diferencia === 0 ? 'Exacto con propuesta SII.' : `Cuadra dentro de tolerancia de redondeo ($${Math.abs(diferencia)}).`)
                : diagnosticHintForCode(code, diferencia)
        });
    }

    const estadoGlobal = !hasAnyProposalValue
        ? 'SIN_PROPUESTA_SII'
        : (diferenciasCount === 0 ? 'CUADRADO' : 'CON_DIFERENCIAS');

    return {
        estadoGlobal,
        diferenciasCount,
        lineas
    };
}

module.exports = {
    DEFAULT_HONORARIOS_RATE_2026,
    previousPeriodo,
    inferDefaultPpmRate,
    calculateF29FromRecords,
    contrastWithSiiProposal
};
