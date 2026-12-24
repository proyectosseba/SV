/**
 * @module reconciliationEngine
 * @description Motor de tesorería y conciliación bancaria (validación de saldos, deduplicación y pagos parciales).
 *
 * Reglas de tesorería y control interno:
 * - Cuadratura obligatoria de cartola (`validateCartolaBalance`): exige `saldoInicial + totalAbonos - totalCargos === saldoFinal`
 *   antes de aprobar la carga para detectar filas faltantes o montos mal leídos.
 * - Prevención de falsos duplicados (`bankMovementKey`): incorpora `numeroOperacion` cuando existe en la glosa/cartola,
 *   permitiendo dos transferencias legítimas del mismo monto en el mismo día con distinto número de operación.
 * - Pagos/abonos parciales (`applyPaymentToInvoice`): actualiza `montoPagado`, `saldoPendiente` y transiciona la factura
 *   entre `PENDIENTE`, `PARCIAL` y `CONCILIADO` manteniendo visibles las partidas abiertas.
 *
 * Efectos secundarios: Ninguno (persistencia en `clientes/{id}/movimientos`, `cartolas` y `facturas` ocurre en `server.js`).
 */
function normalizeDateISO(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const iso = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (iso) {
        return `${iso[1]}-${String(iso[2]).padStart(2, '0')}-${String(iso[3]).padStart(2, '0')}`;
    }
    const local = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (local) {
        return `${local[3]}-${String(local[2]).padStart(2, '0')}-${String(local[1]).padStart(2, '0')}`;
    }
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) {
        return parsed.toISOString().slice(0, 10);
    }
    return raw;
}

function parseMoney(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    const raw = String(value || '').trim();
    if (!raw) return 0;
    const cleaned = raw
        .replace(/[^0-9.,-]/g, '')
        .replace(/\.(?=\d{3}(?:\D|$))/g, '')
        .replace(',', '.');
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : 0;
}

function roundMoney(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
}

function extractOperationNumber(mov = {}) {
    const explicit = mov.numeroOperacion ?? mov.nroOperacion ?? mov.operacion ?? mov.op ?? mov.nOperacion ?? '';
    const cleanExplicit = String(explicit).trim();
    if (cleanExplicit) return cleanExplicit;

    const glosa = String(mov.glosaBanco || mov.descripcion || mov.glosa || '');
    const match = glosa.match(/\b(?:op\.?|operaci[oó]n|n[°º]\s*op\.?)\s*[:#-]?\s*([A-Z0-9-]{4,})\b/i);
    return match ? match[1].trim() : '';
}

function normalizeBankMovement(mov = {}) {
    const rawMonto = parseMoney(mov.monto);
    const tipoRaw = String(mov.cargoAbono || mov.cargosAbonos || mov.tipo || '').trim().toUpperCase();
    let cargoAbono = '';
    if (['ABONO', 'INGRESO', 'CREDITO', 'CRÉDITO'].includes(tipoRaw)) {
        cargoAbono = 'ABONO';
    } else if (['CARGO', 'EGRESO', 'DEBITO', 'DÉBITO'].includes(tipoRaw)) {
        cargoAbono = 'CARGO';
    } else if (rawMonto < 0) {
        cargoAbono = 'CARGO';
    } else if (rawMonto > 0) {
        cargoAbono = 'ABONO';
    }

    const fecha = normalizeDateISO(mov.fecha);
    const glosaBanco = String(mov.glosaBanco || mov.descripcion || mov.glosa || '').trim();
    const monto = roundMoney(Math.abs(rawMonto));
    const numeroOperacion = extractOperationNumber(mov);
    const cuentaBancaria = String(mov.cuentaBancaria || mov.cuenta || '').trim();

    const normalized = {
        fecha,
        glosaBanco,
        monto,
        cargoAbono
    };
    if (numeroOperacion) normalized.numeroOperacion = numeroOperacion;
    if (cuentaBancaria) normalized.cuentaBancaria = cuentaBancaria;
    if (mov.saldo !== undefined && mov.saldo !== null && String(mov.saldo).trim() !== '') {
        normalized.saldoParcial = roundMoney(parseMoney(mov.saldo));
    }
    return normalized;
}

function bankMovementKey(mov = {}) {
    const normalized = normalizeBankMovement(mov);
    if (!normalized.fecha || normalized.monto <= 0 || !normalized.glosaBanco) return null;
    const parts = [
        normalized.fecha,
        normalized.cargoAbono || 'UNK',
        normalized.monto
    ];
    if (normalized.numeroOperacion) {
        parts.push(`op:${normalized.numeroOperacion.toLowerCase()}`);
    } else {
        parts.push(normalized.glosaBanco.toLowerCase().replace(/\s+/g, ' '));
    }
    if (normalized.cuentaBancaria) {
        parts.push(`cta:${normalized.cuentaBancaria.toLowerCase()}`);
    }
    return parts.join('|');
}

function validateCartolaBalance({ saldoInicial, saldoFinal, movimientos = [], tolerance = 1 } = {}) {
    const hasInicial = saldoInicial !== undefined && saldoInicial !== null && String(saldoInicial).trim() !== '';
    const hasFinal = saldoFinal !== undefined && saldoFinal !== null && String(saldoFinal).trim() !== '';
    if (!hasInicial && !hasFinal) {
        return {
            checked: false,
            valid: true,
            saldoInicial: null,
            saldoFinal: null,
            totalAbonos: 0,
            totalCargos: 0,
            saldoCalculado: null,
            diferencia: 0
        };
    }
    if (!hasInicial || !hasFinal) {
        return {
            checked: true,
            valid: false,
            error: 'Para validar la cuadratura de cartola debes informar tanto Saldo Inicial como Saldo Final.'
        };
    }

    const inicial = roundMoney(parseMoney(saldoInicial));
    const finalEsperado = roundMoney(parseMoney(saldoFinal));
    let totalAbonos = 0;
    let totalCargos = 0;

    for (const mov of movimientos) {
        const norm = normalizeBankMovement(mov);
        if (norm.cargoAbono === 'ABONO') totalAbonos = roundMoney(totalAbonos + norm.monto);
        else if (norm.cargoAbono === 'CARGO') totalCargos = roundMoney(totalCargos + norm.monto);
    }

    const saldoCalculado = roundMoney(inicial + totalAbonos - totalCargos);
    const diferencia = roundMoney(saldoCalculado - finalEsperado);
    const valid = Math.abs(diferencia) <= tolerance;

    return {
        checked: true,
        valid,
        saldoInicial: inicial,
        totalAbonos,
        totalCargos,
        saldoCalculado,
        saldoFinal: finalEsperado,
        diferencia,
        error: valid
            ? null
            : `La cartola no cuadra: Saldo Inicial ($${inicial.toLocaleString('es-CL')}) + Abonos ($${totalAbonos.toLocaleString('es-CL')}) - Cargos ($${totalCargos.toLocaleString('es-CL')}) = $${saldoCalculado.toLocaleString('es-CL')}, pero el Saldo Final informado es $${finalEsperado.toLocaleString('es-CL')} (diferencia: $${diferencia.toLocaleString('es-CL')}).`
    };
}

function normalizeText(text) {
    if (!text) return '';
    let t = String(text)
        .toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[.,]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    const suffixes = [' spa', ' eirl', ' ltda', ' sa', ' limitada'];
    for (const suf of suffixes) {
        if (t.endsWith(suf)) {
            t = t.substring(0, t.length - suf.length).trim();
        }
    }
    return t;
}

function normalizeFolio(folio) {
    const raw = String(folio || '').trim().replace(/^0+/, '');
    return raw || '';
}

function glosaMentionsFolio(glosa, folio) {
    const normalizedFolio = normalizeFolio(folio);
    if (!normalizedFolio) return false;
    const tokens = String(glosa || '').match(/\d+/g) || [];
    return tokens.some(token => normalizeFolio(token) === normalizedFolio);
}

function diffDays(d1, d2) {
    const iso1 = normalizeDateISO(d1);
    const iso2 = normalizeDateISO(d2);
    if (!iso1 || !iso2) return Infinity;
    const date1 = new Date(`${iso1}T00:00:00Z`);
    const date2 = new Date(`${iso2}T00:00:00Z`);
    if (Number.isNaN(date1.getTime()) || Number.isNaN(date2.getTime())) return Infinity;
    return Math.round(Math.abs(date2 - date1) / (1000 * 60 * 60 * 24));
}

function normalizePendingInvoice(docId, data = {}) {
    const tipoRaw = String(data.TIPO || data.tipo || data.tipoRegistro || '').trim().toLowerCase();
    const razonSocial = data.RAZON_SOCIAL ||
        data.razonSocial ||
        data.RAZON_SOCIAL_RECEPTOR ||
        data.RAZON_SOCIAL_EMISOR ||
        data.razon_social ||
        data.razon_social_contraparte ||
        data.nombre ||
        '';
    const total = Math.abs(parseMoney(data.TOTAL ?? data.total ?? data.monto_total ?? data.MONTO_TOTAL));
    const estadoUpper = String(data.estado || data.ESTADO || '').trim().toUpperCase();
    const montoPagadoRaw = data.montoPagado !== undefined && data.montoPagado !== null && data.montoPagado !== ''
        ? Math.max(0, roundMoney(parseMoney(data.montoPagado)))
        : (estadoUpper === 'CONCILIADO' ? total : 0);
    const saldoPendiente = data.saldoPendiente !== undefined && data.saldoPendiente !== null && data.saldoPendiente !== ''
        ? Math.max(0, roundMoney(parseMoney(data.saldoPendiente)))
        : Math.max(0, roundMoney(total - montoPagadoRaw));
    const estadoPago = saldoPendiente <= 0.01 && total > 0
        ? 'CONCILIADO'
        : (montoPagadoRaw > 0 ? 'PARCIAL' : 'PENDIENTE');

    return {
        id: docId,
        folio: data.FOLIO || data.folio || data.nDocumento || '',
        tipo: tipoRaw,
        tipoDoc: String(data.TIPO_DTE || data.tipoDoc || '33').trim(),
        neto: parseMoney(data.NETO ?? data.neto),
        iva: parseMoney(data.IVA ?? data.iva),
        total,
        montoPagado: montoPagadoRaw,
        saldoPendiente,
        estadoPago,
        razonSocial,
        emision: normalizeDateISO(data.FECHA_EMISION || data.FECHA || data.fecha || data.fecha_emision)
    };
}

function applyPaymentToInvoice(invoiceData = {}, paymentAmount) {
    const inv = normalizePendingInvoice(invoiceData.id || '', invoiceData);
    const monto = roundMoney(Math.abs(parseMoney(paymentAmount)));

    if (monto <= 0) {
        return { success: false, error: 'El monto del pago/abono debe ser mayor a cero.' };
    }
    if (inv.saldoPendiente <= 0.01) {
        return { success: false, error: 'La factura ya se encuentra totalmente pagada/conciliada.' };
    }
    if (monto > inv.saldoPendiente + 0.01) {
        return {
            success: false,
            error: `El pago ($${monto.toLocaleString('es-CL')}) excede el saldo pendiente de la factura ($${inv.saldoPendiente.toLocaleString('es-CL')}).`
        };
    }

    const nuevoMontoPagado = roundMoney(inv.montoPagado + monto);
    const nuevoSaldoPendiente = Math.max(0, roundMoney(inv.total - nuevoMontoPagado));
    const nuevoEstado = nuevoSaldoPendiente <= 0.01 ? 'CONCILIADO' : 'PARCIAL';

    return {
        success: true,
        value: {
            total: inv.total,
            montoAplicado: monto,
            montoPagado: nuevoMontoPagado,
            saldoPendiente: nuevoSaldoPendiente,
            estado: nuevoEstado,
            esPagoParcial: nuevoEstado === 'PARCIAL'
        }
    };
}

function matchMovementsToInvoices(movimientosToMatch = [], facturasPendientes = []) {
    let matches = [];
    let movimientosRestantes = [...movimientosToMatch];
    let facturasDisponibles = facturasPendientes
        .map(f => (f.saldoPendiente !== undefined ? f : normalizePendingInvoice(f.id || '', f)))
        .filter(f => f.saldoPendiente > 0.01 && f.tipoDoc !== '61');

    const tryMatch = (
        paseName,
        condicionFechas,
        { requireReference = true, esConfianzaBaja = false, allowPartial = false } = {}
    ) => {
        const tempMatches = [];
        const facturasAsignadas = new Set();
        const movsAAsignar = new Set();

        for (const mov of movimientosRestantes) {
            const normMov = normalizeBankMovement(mov);
            const movMonto = normMov.monto;
            const movNormalizado = normalizeText(normMov.glosaBanco);

            const candidatas = facturasDisponibles.filter(fac => {
                const objetivoMonto = fac.saldoPendiente > 0 ? fac.saldoPendiente : Math.abs(parseMoney(fac.total));
                const facTipo = String(fac.tipo || '').trim().toLowerCase();
                const facNormalizado = normalizeText(fac.razonSocial);

                const direccionOk = (normMov.cargoAbono === 'ABONO' && facTipo === 'venta') ||
                    (normMov.cargoAbono === 'CARGO' && facTipo === 'compra');
                const montoOk = allowPartial
                    ? (movMonto > 0 && movMonto < objetivoMonto - 0.01)
                    : (Math.abs(movMonto - objetivoMonto) < 0.01);
                const fechaOk = condicionFechas(normMov.fecha, fac.emision);

                if (!direccionOk || !montoOk || !fechaOk) return false;
                if (!requireReference) return true;

                const folioOk = glosaMentionsFolio(normMov.glosaBanco, fac.folio);
                const contraparteOk = Boolean(facNormalizado && movNormalizado) &&
                    (movNormalizado.includes(facNormalizado) || facNormalizado.includes(movNormalizado));

                return folioOk || contraparteOk;
            });

            if (candidatas.length === 1) {
                const fac = candidatas[0];
                const objetivoMonto = fac.saldoPendiente > 0 ? fac.saldoPendiente : Math.abs(parseMoney(fac.total));
                if (!facturasAsignadas.has(fac.id)) {
                    tempMatches.push({
                        movimientoId: mov.id,
                        tipoMatch: 'factura',
                        facturaId: fac.id,
                        confianza: allowPartial ? 'media' : (esConfianzaBaja ? 'baja' : 'alta'),
                        origen: paseName,
                        esPagoParcial: allowPartial,
                        saldoRestanteEstimado: allowPartial ? roundMoney(objetivoMonto - movMonto) : 0,
                        revisionManualSugerida: allowPartial || esConfianzaBaja
                    });
                    facturasAsignadas.add(fac.id);
                    movsAAsignar.add(mov.id);
                } else {
                    const idx = tempMatches.findIndex(m => m.facturaId === fac.id);
                    if (idx !== -1) {
                        movsAAsignar.delete(tempMatches[idx].movimientoId);
                        tempMatches.splice(idx, 1);
                    }
                }
            }
        }

        matches = matches.concat(tempMatches);
        movimientosRestantes = movimientosRestantes.filter(m => !movsAAsignar.has(m.id));
        facturasDisponibles = facturasDisponibles.filter(f => !facturasAsignadas.has(f.id));
    };

    tryMatch('Pase 1 (Exacto)', (fMov, fFac) => diffDays(fMov, fFac) === 0, { requireReference: true, esConfianzaBaja: false });
    tryMatch('Pase 2 (Tolerancia 1 día)', (fMov, fFac) => diffDays(fMov, fFac) <= 1, { requireReference: true, esConfianzaBaja: false });
    tryMatch('Pase 3 (Tolerancia 45 días)', (fMov, fFac) => diffDays(fMov, fFac) <= 45, { requireReference: true, esConfianzaBaja: true });
    tryMatch('Pase 4 (Monto y fecha exactos)', (fMov, fFac) => diffDays(fMov, fFac) <= 5, { requireReference: false, esConfianzaBaja: true });
    tryMatch('Pase 5 (Abono / Pago Parcial)', (fMov, fFac) => diffDays(fMov, fFac) <= 45, { requireReference: true, esConfianzaBaja: true, allowPartial: true });

    return { matches, movimientosRestantes, facturasDisponibles };
}

module.exports = {
    normalizeDateISO,
    parseMoney,
    roundMoney,
    extractOperationNumber,
    normalizeBankMovement,
    bankMovementKey,
    validateCartolaBalance,
    normalizeText,
    normalizeFolio,
    glosaMentionsFolio,
    diffDays,
    normalizePendingInvoice,
    applyPaymentToInvoice,
    matchMovementsToInvoices
};
