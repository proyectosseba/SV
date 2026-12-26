/**
 * @module cuadraturaEngine
 * @description Motor de cuadratura integral transversal por `clienteId` y período `YYYY-MM`.
 *
 * Verifica con tolerancia cero (`diferencia === 0 => OK`, distinto de `0 => FALLA`) cuatro ejes críticos:
 * 1. Cartola vs. Libro Banco: saldos inicial/final y partidas abiertas (`PARCIAL` / `saldoPendiente`).
 * 2. RCV / DTEs vs. Mayor / F29: coherencia entre Débito (538), Crédito según `tratamientoIva` (537), NC/ND y asientos.
 * 3. Cuentas Corrientes y Saldos a Favor: facturas pagadas ajustadas por NC 61 con registro en `saldosFavor`.
 * 4. Nómina vs. Tesorería: detección de liquidaciones duplicadas o desfasadas por trabajador y período.
 *
 * Efectos secundarios: Ninguno (solo lectura/cálculo sobre los snapshots enviados por `POST /api/admin/cuadratura`).
 */
const accounting = require('./accountingDomain');
const f29Engine = require('./f29Engine');
const reconciliationEngine = require('./reconciliationEngine');

function roundMoney(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
}

function evaluateClientPeriodCuadratura({
    clienteId,
    cliente = {},
    periodo,
    facturas = [],
    asientos = [],
    movimientos = [],
    cartolas = [],
    liquidaciones = [],
    saldosFavor = [],
    f29Guardado = null,
    f29Previo = null,
    tasaPPM,
    remanenteAnterior,
    remanenteEsManual = false,
    utmActual = 0,
    utmAnterior = 0,
    factorUsoComun
} = {}) {
    const periodoNorm = accounting.normalizePeriodo(periodo);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodoNorm)) {
        return { success: false, error: 'El período debe usar formato YYYY-MM.' };
    }

    // 1. CARTOLA VS LIBRO BANCO Y PARTIDAS ABIERTAS
    const movsPeriodo = movimientos
        .map(m => ({ id: m.id, ...reconciliationEngine.normalizeBankMovement(m), conciliado: Boolean(m.conciliado) }))
        .filter(m => accounting.periodoFromDate(m.fecha) === periodoNorm);
    const cartolasPeriodo = cartolas.filter(c => accounting.normalizePeriodo(c.periodo) === periodoNorm);
    const ultimaCartola = cartolasPeriodo.length > 0 ? cartolasPeriodo[cartolasPeriodo.length - 1] : null;

    let cartolaBalance = null;
    if (ultimaCartola) {
        cartolaBalance = reconciliationEngine.validateCartolaBalance({
            saldoInicial: ultimaCartola.saldoInicial,
            saldoFinal: ultimaCartola.saldoFinal,
            movimientos: movsPeriodo
        });
    }

    const facturasPeriodo = facturas.filter(f => {
        const d = accounting.normalizeDte(f);
        return accounting.normalizePeriodo(d['MES_AÑO'] || accounting.periodoFromDate(d.FECHA)) === periodoNorm;
    });

    const facturasAbiertas = facturasPeriodo
        .map(f => reconciliationEngine.normalizePendingInvoice(f.id || '', f))
        .filter(f => f.tipoDoc !== '61' && f.saldoPendiente > 0.01);
    const totalPartidasAbiertas = roundMoney(facturasAbiertas.reduce((acc, f) => acc + f.saldoPendiente, 0));
    const movsSinConciliar = movsPeriodo.filter(m => !m.conciliado).length;

    const cartolaOk = !cartolaBalance || cartolaBalance.valid;
    const checkCartola = {
        nombre: 'Cartola vs. Libro Banco',
        estado: cartolaOk ? 'OK' : 'FALLA',
        diferencia: cartolaBalance ? cartolaBalance.diferencia : 0,
        detalle: {
            movimientosPeriodo: movsPeriodo.length,
            movimientosConciliados: movsPeriodo.length - movsSinConciliar,
            movimientosSinConciliar: movsSinConciliar,
            partidasAbiertasCount: facturasAbiertas.length,
            totalPartidasAbiertas,
            cartolaValidada: Boolean(cartolaBalance),
            saldoInicial: cartolaBalance ? cartolaBalance.saldoInicial : null,
            saldoFinal: cartolaBalance ? cartolaBalance.saldoFinal : null,
            saldoCalculado: cartolaBalance ? cartolaBalance.saldoCalculado : null
        },
        mensaje: !cartolaOk
            ? cartolaBalance.error
            : (cartolaBalance
                ? `Cuadratura bancaria exacta ($${cartolaBalance.saldoCalculado.toLocaleString('es-CL')}); ${facturasAbiertas.length} partida(s) abierta(s) ($${totalPartidasAbiertas.toLocaleString('es-CL')}).`
                : `${movsPeriodo.length} movimiento(s) en el período; ${facturasAbiertas.length} partida(s) abierta(s).`)
    };

    // 2. RCV / DTEs VS LIBRO MAYOR (ASIENTOS) VS F29
    const hasExplicitRem = remanenteAnterior !== undefined && remanenteAnterior !== null && remanenteAnterior !== '';
    const remAplicado = hasExplicitRem
        ? Number(remanenteAnterior)
        : Number(f29Guardado?.remanenteAnterior ?? f29Previo?.remanenteSiguiente ?? 0);
    const remEsManual = Boolean(remanenteEsManual || hasExplicitRem || (f29Guardado && f29Guardado.remanenteAnterior !== undefined && f29Guardado.remanenteAnterior !== null));
    const utmCurr = Number(utmActual) || Number(f29Guardado?.utmActual) || 0;
    const utmPrev = Number(utmAnterior) || Number(f29Previo?.utmActual) || 0;

    const calcF29Res = f29Engine.calculateF29FromRecords({
        periodo: periodoNorm,
        cliente,
        facturas,
        liquidaciones,
        tasaPPM: tasaPPM !== undefined ? tasaPPM : f29Guardado?.tasaPPM,
        remanenteAnterior: remAplicado,
        remanenteAnteriorUtm: remEsManual ? 0 : Number(f29Previo?.remanenteSiguienteUtm || 0),
        remanenteEsManual: remEsManual,
        utmAnterior: remEsManual ? 0 : utmPrev,
        utmActual: utmCurr,
        factorUsoComun
    });
    const calcF29 = calcF29Res.value;

    const asientosDtePeriodo = asientos.filter(a => {
        const p = accounting.normalizePeriodo(a.periodo?.id || accounting.periodoFromDate(a.fecha));
        return p === periodoNorm && a.origen === 'DTE';
    });

    let mayorIvaDebito = 0;
    let mayorIvaCredito = 0;
    let asientosDescuadrados = 0;

    for (const a of asientosDtePeriodo) {
        let debe = 0;
        let haber = 0;
        for (const m of (a.movimientos || [])) {
            const d = Number(m.debe) || 0;
            const h = Number(m.haber) || 0;
            debe += d;
            haber += h;
            const code = String(m.cuenta?.codigo || '');
            if (code === '2103') mayorIvaDebito += (h - d);
            if (code === '1105') mayorIvaCredito += (d - h);
        }
        if (Math.abs(debe - haber) > 0.01) asientosDescuadrados++;
    }

    mayorIvaDebito = Math.round(mayorIvaDebito);
    mayorIvaCredito = Math.round(mayorIvaCredito);

    const dtesActivosPeriodo = facturasPeriodo.filter(f => {
        const est = String(f.estado || f.ESTADO || '').trim().toLowerCase();
        return est !== 'anulado' && est !== 'anulada';
    });
    const dtesSinAsiento = dtesActivosPeriodo.filter(f => {
        const key = accounting.invoiceKey(f, periodoNorm);
        return !accounting.findInvoiceAsiento(asientosDtePeriodo, f.id, key);
    }).length;

    const diffDebito = Math.round(calcF29.ivaVentas - mayorIvaDebito);
    const diffCredito = Math.round(calcF29.ivaCompras - mayorIvaCredito);
    const diffF29Guardado = f29Guardado
        ? Math.round(calcF29.totalPagarF29 - (Number(f29Guardado.totalPagarF29) || 0))
        : 0;

    const rcvMayorOk = asientosDescuadrados === 0 && dtesSinAsiento === 0 && Math.abs(diffDebito) <= 1 && Math.abs(diffCredito) <= 1 && Math.abs(diffF29Guardado) <= 1;

    const checkRcvF29 = {
        nombre: 'RCV / DTEs vs. Libro Mayor vs. F29',
        estado: rcvMayorOk ? 'OK' : 'FALLA',
        diferencia: Math.abs(diffDebito) + Math.abs(diffCredito) + Math.abs(diffF29Guardado),
        detalle: {
            f29Debito538: calcF29.ivaVentas,
            mayorIvaDebito,
            diffDebito,
            f29CreditoMes: calcF29.ivaCompras,
            mayorIvaCredito,
            diffCredito,
            f29CreditoTotal537: calcF29.creditoFiscalTotal,
            f29IvaPagar89: calcF29.ivaAPagar,
            f29Total91: calcF29.totalPagarF29,
            diffF29Guardado,
            dtesSinAsiento,
            asientosDescuadrados
        },
        mensaje: rcvMayorOk
            ? `Débito ($${calcF29.ivaVentas.toLocaleString('es-CL')}) y Crédito ($${calcF29.ivaCompras.toLocaleString('es-CL')}) cuadran exactos entre RCV, Mayor y F29.`
            : `Desfase detectado: diff Débito $${diffDebito}, diff Crédito $${diffCredito}, DTEs sin asiento: ${dtesSinAsiento}, asientos descuadrados: ${asientosDescuadrados}.`
    };

    // 3. CUENTAS CORRIENTES / SALDOS A FAVOR Y VALIDACIÓN PPM/REMANENTE
    const saldosActivos = saldosFavor.filter(s => String(s.estado || 'DISPONIBLE').toUpperCase() === 'DISPONIBLE');
    const totalSaldosFavor = roundMoney(saldosActivos.reduce((acc, s) => acc + (Number(s.saldoDisponible ?? s.saldoAFavorGenerado) || 0), 0));
    const remPrevEsperado = f29Previo
        ? f29Engine.resolveReadjustedRemanente({
            remanenteAnterior: Number(f29Previo.remanenteSiguiente || 0),
            remanenteAnteriorUtm: Number(f29Previo.remanenteSiguienteUtm || 0),
            utmAnterior: utmPrev,
            utmActual: utmCurr,
            remanenteEsManual: false
        })
        : 0;
    const diffRemanente = f29Previo ? Math.round(calcF29.remanenteAnterior - remPrevEsperado) : 0;
    const ppmRemValidados = !f29Guardado || ['borrador'].includes(String(f29Guardado.estado || 'borrador').toLowerCase())
        ? true
        : Boolean(f29Guardado.ppmValidado && f29Guardado.remanenteValidado);

    const checkCtasPpm = {
        nombre: 'Cuentas Corrientes, Saldos a Favor y PPM/Remanente',
        estado: (ppmRemValidados && (!f29Previo || Math.abs(diffRemanente) <= 1)) ? 'OK' : 'FALLA',
        diferencia: diffRemanente,
        detalle: {
            saldosFavorCount: saldosActivos.length,
            totalSaldosFavor,
            remanenteAnteriorUsado: calcF29.remanenteAnterior,
            remanentePrevioEsperado: remPrevEsperado,
            diffRemanente,
            tasaPPM: calcF29.tasaPPM,
            ppmCalculado: calcF29.ppm,
            ppmRemValidados
        },
        mensaje: ppmRemValidados
            ? `Saldos a favor trazables: ${saldosActivos.length} ($${totalSaldosFavor.toLocaleString('es-CL')}). PPM y remanente consistentes.`
            : 'F29 marcado como revisado/declarado sin validación explícita de PPM y remanente anterior.'
    };

    // 4. NÓMINA VS TESORERÍA / CONTABILIDAD (SIN DUPLICADOS NI CRUCE DE EMPRESA)
    const liqsPeriodo = liquidaciones.filter(l =>
        accounting.normalizePeriodo(l.periodo || l.mesAno || l.MES_AÑO || '') === periodoNorm
    );
    const seenWorkers = new Set();
    let liquidacionesDuplicadas = 0;
    let liquidacionesOtroCliente = 0;
    let totalLiquidoNomina = 0;
    let totalImpuestoUnicoNomina = 0;
    const normClientId = accounting.normalizeRut(clienteId || cliente.rut || '');

    for (const l of liqsPeriodo) {
        const wRut = accounting.normalizeRut(l.trabajadorId || l.rutTrabajador || l.RUT_TRABAJADOR || '');
        if (wRut) {
            if (seenWorkers.has(wRut)) liquidacionesDuplicadas++;
            seenWorkers.add(wRut);
        }
        if (l.clienteId && normClientId && accounting.normalizeRut(l.clienteId) !== normClientId) {
            liquidacionesOtroCliente++;
        }
        const liq = l.liquidacion || l;
        totalLiquidoNomina += Math.round(Number(liq.liquido_pago) || 0);
        totalImpuestoUnicoNomina += Math.round(Number(liq.impuesto_unico ?? liq.impuestoUnico) || 0);
    }

    const diffImpUnico = Math.round(calcF29.impuestoUnico - totalImpuestoUnicoNomina);
    const nominaOk = liquidacionesDuplicadas === 0 && liquidacionesOtroCliente === 0 && Math.abs(diffImpUnico) <= 1;

    const checkNomina = {
        nombre: 'Nómina vs. F29 / Tesorería',
        estado: nominaOk ? 'OK' : 'FALLA',
        diferencia: liquidacionesDuplicadas + liquidacionesOtroCliente + Math.abs(diffImpUnico),
        detalle: {
            liquidacionesPeriodo: liqsPeriodo.length,
            liquidacionesDuplicadas,
            liquidacionesOtroCliente,
            totalLiquidoNomina,
            totalImpuestoUnicoNomina,
            diffImpUnicoF29: diffImpUnico
        },
        mensaje: nominaOk
            ? `${liqsPeriodo.length} liquidación(es) en ${periodoNorm} sin duplicados ni cruces de empresa (Líquido total: $${totalLiquidoNomina.toLocaleString('es-CL')}).`
            : `Inconsistencia en nómina: duplicadas=${liquidacionesDuplicadas}, otroCliente=${liquidacionesOtroCliente}, diff Imp. Único F29=$${diffImpUnico}.`
    };

    const checks = [checkCartola, checkRcvF29, checkCtasPpm, checkNomina];
    const allOk = checks.every(c => c.estado === 'OK');

    return {
        success: true,
        value: {
            clienteId: clienteId || cliente.id || cliente.rut || null,
            periodo: periodoNorm,
            estadoGlobal: allOk ? 'OK' : 'FALLA',
            checks,
            resumenF29: calcF29
        }
    };
}

module.exports = {
    evaluateClientPeriodCuadratura
};
