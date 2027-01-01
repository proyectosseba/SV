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
const honorariosDomain = require('./honorariosDomain');
const taxParametersDomain = require('./taxParametersDomain');

const DEFAULT_HONORARIOS_RATE_2026 = 0.1525; // Mantenido por compatibilidad; el motor usa Ley 21.133 por año
const EXCLUDED_RECORD_STATES = new Set(['anulado', 'anulada', 'borrador', 'rechazado', 'rechazada']);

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

function isSegundaCategoriaHonorarios(cliente = {}) {
    return honorariosDomain.normalizeRegimenTributario(
        cliente.regimenTributario || cliente.REGIMEN_TRIBUTARIO
    ) === honorariosDomain.REGIMEN_HONORARIOS;
}

function isProPymeTransparente(cliente = {}) {
    return honorariosDomain.normalizeRegimenTributario(
        cliente.regimenTributario || cliente.REGIMEN_TRIBUTARIO
    ) === honorariosDomain.REGIMEN_PRO_PYME_TRANSPARENTE;
}

function isRegimenGeneral14A(cliente = {}) {
    return honorariosDomain.normalizeRegimenTributario(
        cliente.regimenTributario || cliente.REGIMEN_TRIBUTARIO
    ) === honorariosDomain.REGIMEN_GENERAL;
}

function inferDefaultPpmRate(cliente = {}) {
    if (isSegundaCategoriaHonorarios(cliente)) return 0;
    const explicit = cliente.tasaPPM ?? cliente.TASA_PPM;
    if (explicit !== undefined && explicit !== null && explicit !== '') {
        const num = Number(explicit);
        if (Number.isFinite(num) && num >= 0) {
            return num > 1 ? num / 100 : num;
        }
    }
    const regimen = String(cliente.regimenTributario || cliente.REGIMEN_TRIBUTARIO || '').toUpperCase();
    if (isRegimenGeneral14A(cliente) || regimen.includes('14 A') || regimen.includes('SEMI')) return 0.01;
    if (isProPymeTransparente(cliente) || regimen.includes('14 D8') || regimen.includes('TRANSPARENTE')) {
        const ingresosUf = Number(cliente.ingresosAnioAnteriorUf ?? cliente.ingresosBrutosUf ?? 0);
        return Number.isFinite(ingresosUf) && ingresosUf > 50000 ? 0.005 : 0.002;
    }
    if (regimen.includes('14 D') || regimen.includes('PRO PYME') || regimen.includes('PYME')) return 0.0025;
    return 0.0025;
}

function isExcludedRecordStatus(record = {}) {
    if (!record || typeof record !== 'object') return false;
    if (record.anulada === true || record.anulado === true) return true;
    const estado = String(record.estado || record.ESTADO || '').trim().toLowerCase();
    return EXCLUDED_RECORD_STATES.has(estado);
}

function isCancelledInvoice(factura = {}) {
    return isExcludedRecordStatus(factura);
}

/**
 * Resuelve el Remanente de Crédito Fiscal del período anterior (Cód. 504) evitando doble reajuste UTM
 * y división por cero.
 * - Si `remanenteEsManual === true`, respeta exactamente el monto ingresado en pesos del período actual.
 * - Si proviene del período anterior, prioriza `remanenteAnteriorUtm * utmActual` (norma SII Cód. 77)
 *   y como respaldo reajusta `(remanenteAnterior / utmAnterior) * utmActual`.
 */
function resolveReadjustedRemanente({
    remanenteAnterior = 0,
    remanenteAnteriorUtm = 0,
    utmAnterior = 0,
    utmActual = 0,
    remanenteEsManual = false
} = {}) {
    const remPesos = Math.max(0, roundPesos(remanenteAnterior));
    if (remanenteEsManual) {
        return remPesos;
    }
    const remUtm = Number(remanenteAnteriorUtm) || 0;
    const utmPrev = Number(utmAnterior) || 0;
    const utmCurr = Number(utmActual) || 0;

    if (remUtm > 0 && utmCurr > 0) {
        return roundPesos(remUtm * utmCurr);
    }
    if (remPesos > 0 && utmPrev > 0 && utmCurr > 0 && utmPrev !== utmCurr) {
        const utmBase = roundUtm(remPesos / utmPrev);
        return roundPesos(utmBase * utmCurr);
    }
    return remPesos;
}

function calculateF29FromRecords({
    periodo,
    cliente = {},
    facturas = [],
    liquidaciones = [],
    honorarios = [],
    tasaPPM,
    remanenteAnterior = 0,
    remanenteAnteriorUtm = 0,
    remanenteEsManual = false,
    utmAnterior = 0,
    utmActual = 0,
    factorUsoComun,
    impuestoUnicoManual = null,
    retencionHonorariosManual = null
} = {}) {
    const periodoNormalizado = accounting.normalizePeriodo(periodo);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodoNormalizado)) {
        return { success: false, error: 'El período debe tener formato YYYY-MM.' };
    }

    const anioPeriodo = Number(periodoNormalizado.slice(0, 4));
    const statutoryHonorariosRate = taxParametersDomain.getStatutoryHonorariosRate(anioPeriodo);
    const esSegundaCategoria = isSegundaCategoriaHonorarios(cliente);

    const ppmRate = esSegundaCategoria
        ? 0
        : ((tasaPPM !== undefined && tasaPPM !== null && tasaPPM !== '')
            ? (Number(tasaPPM) > 1 ? Number(tasaPPM) / 100 : Math.max(0, Number(tasaPPM) || 0))
            : inferDefaultPpmRate(cliente));
    const hasExplicitPeriodFactor = factorUsoComun !== undefined && factorUsoComun !== null && factorUsoComun !== '';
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
    const countedHonorariosKeys = new Set();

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
            // Cód. 151 corresponde exclusivamente a retenciones practicadas en BH recibidas (COMPRA), no a BH emitidas (VENTA)
            if (tipo === 'VENTA') {
                continue;
            }
            const retencion = iva > 0 ? iva : roundPesos(total * statutoryHonorariosRate);
            const dedupKey = `${String(doc.FOLIO || '').trim()}|${total}`;
            countedHonorariosKeys.add(dedupKey);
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
                const factorDoc = hasExplicitPeriodFactor
                    ? factorPeriodo
                    : accounting.clampFactor(rawDoc.factorUsoComun ?? rawDoc.factorProporcionalidad, factorPeriodo);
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

    // Retenciones de Boletas de Honorarios Electrónicas (BHE) recibidas desde colección dedicada `honorarios`
    for (const bol of (Array.isArray(honorarios) ? honorarios : [])) {
        if (!bol || isExcludedRecordStatus(bol)) continue;
        const estadoBol = String(bol.estado || '').trim().toLowerCase();
        if (estadoBol === 'anulada' || estadoBol === 'anulado') continue;
        const tipoBol = String(bol.tipo || bol.tipoOperacion || bol.direccion || 'EMITIDA').trim().toUpperCase();
        // Código 151 F29 aplica solo a BHE RECIBIDAS (retención practicada por la empresa pagadora)
        if (tipoBol !== 'RECIBIDA') continue;
        const bolPeriodo = accounting.normalizePeriodo(bol.periodo || accounting.periodoFromDate(bol.fecha || bol.fechaEmision));
        if (bolPeriodo !== periodoNormalizado) continue;

        const folioBol = String(bol.folio || bol.numero || '-').trim();
        const brutoBol = Math.abs(roundPesos(bol.montoBruto ?? bol.bruto ?? bol.total ?? 0));
        const dedupKey = `${folioBol}|${brutoBol}`;
        if (countedHonorariosKeys.has(dedupKey)) continue;
        countedHonorariosKeys.add(dedupKey);

        const retencionBol = (bol.montoRetencion !== undefined && bol.montoRetencion !== null && bol.montoRetencion !== '')
            ? Math.abs(roundPesos(bol.montoRetencion))
            : ((bol.retencion !== undefined && bol.retencion !== null && bol.retencion !== '')
                ? Math.abs(roundPesos(bol.retencion))
                : roundPesos(brutoBol * statutoryHonorariosRate));

        retencionHonorariosCalc += retencionBol;
        cantidadHonorarios++;
        documentosIncluidos.push({
            id: bol.id || bol.boletaKey || null,
            tipo: 'HONORARIOS',
            tipoDoc: 'BHE',
            folio: folioBol,
            fecha: bol.fecha || bol.fechaEmision || '-',
            razonSocial: bol.nombreEmisor || bol.nombreReceptor || bol.razonSocial || '-',
            neto: Math.abs(roundPesos(bol.montoLiquido ?? bol.liquido ?? (brutoBol - retencionBol))),
            iva: retencionBol,
            total: brutoBol
        });
    }

    // Impuesto Único 2da Categoría desde liquidaciones del período (excluyendo anuladas/borradores/rechazadas)
    let impuestoUnicoCalc = 0;
    let cantidadLiquidaciones = 0;
    for (const liqDoc of liquidaciones) {
        const liqPeriodo = accounting.normalizePeriodo(liqDoc.periodo || liqDoc.mesAno || liqDoc.MES_AÑO || '');
        if (liqPeriodo !== periodoNormalizado) continue;
        const liq = liqDoc.liquidacion || liqDoc;
        if (isExcludedRecordStatus(liqDoc) || isExcludedRecordStatus(liq)) continue;
        cantidadLiquidaciones++;
        impuestoUnicoCalc += Math.max(0, roundPesos(
            liq.impuesto_unico ?? liq.impuestoUnico ?? liq.desc_impuesto ?? 0
        ));
    }

    // Remanente crédito fiscal período anterior (prioriza UTM oficial y evita doble reajuste si es manual)
    const remanenteAplicado = esSegundaCategoria
        ? 0
        : resolveReadjustedRemanente({
            remanenteAnterior,
            remanenteAnteriorUtm,
            utmAnterior,
            utmActual,
            remanenteEsManual
        });

    const ventasNetas = esSegundaCategoria ? 0 : Math.max(0, ventasNetasAfectas + ndVentasNeto - ncVentasNeto);
    const comprasNetas = esSegundaCategoria ? 0 : Math.max(0, comprasNetasAfectas + ndComprasNeto - ncComprasNeto);
    const baseImponiblePpm = esSegundaCategoria ? 0 : Math.max(0, ventasNetas + ventasExentas);

    const rawDebitoFiscal = ivaVentasAfectas + ndVentasIva - ncVentasIva;
    const rawCreditoFiscalMes = ivaComprasAfectas + ndComprasIva - ncComprasIva;
    if (!esSegundaCategoria && rawDebitoFiscal < 0) {
        advertencias.push(`Las Notas de Crédito de venta superan el Débito Fiscal del período por $${Math.abs(rawDebitoFiscal).toLocaleString('es-CL')}; revisa el saldo en la propuesta del SII.`);
    }
    if (!esSegundaCategoria && rawCreditoFiscalMes < 0) {
        advertencias.push(`Las Notas de Crédito de compra superan el Crédito Fiscal del período por $${Math.abs(rawCreditoFiscalMes).toLocaleString('es-CL')}; revisa el ajuste en el RCV/SII.`);
    }

    const debitoFiscal = esSegundaCategoria ? 0 : Math.max(0, rawDebitoFiscal);
    const creditoFiscalMes = esSegundaCategoria ? 0 : Math.max(0, rawCreditoFiscalMes);
    const creditoFiscalTotal = esSegundaCategoria ? 0 : (creditoFiscalMes + remanenteAplicado);

    let ivaAPagar = esSegundaCategoria ? 0 : (debitoFiscal - creditoFiscalTotal);
    let remanenteSiguiente = 0;
    if (ivaAPagar < 0) {
        remanenteSiguiente = Math.abs(ivaAPagar);
        ivaAPagar = 0;
    }

    const remanenteSiguienteUtm = (!esSegundaCategoria && Number(utmActual) > 0)
        ? roundUtm(remanenteSiguiente / Number(utmActual))
        : 0;

    const ppm = esSegundaCategoria ? 0 : roundPesos(baseImponiblePpm * ppmRate);
    const impuestoUnico = impuestoUnicoManual !== null && impuestoUnicoManual !== undefined && impuestoUnicoManual !== ''
        ? Math.max(0, roundPesos(impuestoUnicoManual))
        : impuestoUnicoCalc;
    const retencionHonorarios = retencionHonorariosManual !== null && retencionHonorariosManual !== undefined && retencionHonorariosManual !== ''
        ? Math.max(0, roundPesos(retencionHonorariosManual))
        : retencionHonorariosCalc;

    const totalPagarF29 = ivaAPagar + ppm + impuestoUnico + retencionHonorarios;

    if (esSegundaCategoria) {
        advertencias.push('El contribuyente pertenece al régimen SEGUNDA_CATEGORIA_HONORARIOS: no aplica IVA ni PPM de Primera Categoría en F29.');
    } else {
        if (isProPymeTransparente(cliente) && ppm > 0) {
            advertencias.push(`Régimen Pro Pyme Transparente (Art. 14 D N° 8): el PPM pagado ($${ppm.toLocaleString('es-CL')}, tasa ${(ppmRate * 100).toFixed(2)}%) se asignará proporcionalmente a los propietarios en F22 / DJ 1947.`);
        }
        if (isRegimenGeneral14A(cliente) && ppm > 0) {
            advertencias.push(`Régimen General Semi-Integrado (Art. 14 A): PPM calculado al ${(ppmRate * 100).toFixed(2)}% ($${ppm.toLocaleString('es-CL')}). Verifica la tasa variable anual según Art. 84 letra a) LIR.`);
        }
        if (cantidadVentas === 0 && cantidadCompras === 0) {
            advertencias.push(`No existen DTEs registrados en el sistema para el período ${periodoNormalizado}.`);
        }
        if (ventasNetas > 0 && ppmRate === 0) {
            advertencias.push('La tasa de PPM está en 0%. Verifica la tasa vigente en el SII para este contribuyente.');
        }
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
    EXCLUDED_RECORD_STATES,
    previousPeriodo,
    isSegundaCategoriaHonorarios,
    isExcludedRecordStatus,
    inferDefaultPpmRate,
    resolveReadjustedRemanente,
    calculateF29FromRecords,
    contrastWithSiiProposal
};
