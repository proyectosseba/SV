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
        const cleanGlosa = normalized.glosaBanco
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
        parts.push(cleanGlosa);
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
            cuadraturaVerificada: false,
            valid: true,
            warning: 'Cartola cargada sin Saldo Inicial ni Saldo Final: cuadratura bancaria no verificada.',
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

function normalizeHonorarioForMatch(docId, data = {}) {
    const montoLiquido = roundMoney(Math.abs(parseMoney(data.montoLiquido ?? data.liquido)));
    const montoCobrado = roundMoney(Math.max(0, parseMoney(data.montoCobrado)));
    const saldoPendiente = data.saldoPendiente !== undefined && data.saldoPendiente !== null && data.saldoPendiente !== ''
        ? roundMoney(Math.max(0, parseMoney(data.saldoPendiente)))
        : roundMoney(Math.max(0, montoLiquido - montoCobrado));
    const movs = Array.isArray(data.movimientosConciliados) ? data.movimientosConciliados : [];
    const yaVinculadaBanco = Boolean(data.conciliadoBanco) || movs.some(item => item && item.movimientoId);

    return {
        id: docId || data.id || '',
        folio: String(data.folio || '').trim(),
        tipo: String(data.tipo || data.tipoBoleta || 'EMITIDA').trim().toUpperCase(),
        fecha: normalizeDateISO(data.fecha),
        nombreReceptor: String(data.nombreReceptor || data.receptor || data.razonSocial || '').trim(),
        rutReceptor: String(data.rutReceptor || '').trim(),
        montoLiquido,
        montoCobrado,
        saldoPendiente,
        estado: String(data.estado || '').trim().toUpperCase() || (saldoPendiente <= 0.01 && montoLiquido > 0 ? 'COBRADO' : 'PENDIENTE'),
        yaVinculadaBanco
    };
}

function matchMovementsToHonorarios(movimientosToMatch = [], honorariosList = []) {
    let matches = [];
    let movimientosRestantes = [...movimientosToMatch];
    let boletasDisponibles = honorariosList
        .map(b => normalizeHonorarioForMatch(b.id || '', b))
        .filter(b => b.id && b.montoLiquido > 0 && !b.yaVinculadaBanco);

    const tryMatch = (
        paseName,
        condicionFechas,
        { requireReference = true, esConfianzaBaja = false, allowPartial = false } = {}
    ) => {
        const tempMatches = [];
        const boletasAsignadas = new Set();
        const movsAAsignar = new Set();

        for (const mov of movimientosRestantes) {
            const normMov = normalizeBankMovement(mov);
            if (!['ABONO', 'CARGO'].includes(normMov.cargoAbono) || normMov.monto <= 0) continue;
            const movMonto = normMov.monto;
            const movNormalizado = normalizeText(normMov.glosaBanco);
            const mencionaBhe = /\b(bhe|boleta|honorario|honorarios)\b/i.test(normMov.glosaBanco);

            const candidatas = boletasDisponibles.filter(bol => {
                const esRecibida = bol.tipo === 'RECIBIDA';
                const direccionOk = (normMov.cargoAbono === 'ABONO' && !esRecibida)
                    || (normMov.cargoAbono === 'CARGO' && esRecibida);
                if (!direccionOk) return false;
                const yaCobrada = bol.saldoPendiente <= 0.01;
                if (allowPartial && yaCobrada) return false;
                const objetivoMonto = yaCobrada ? bol.montoLiquido : bol.saldoPendiente;
                const montoOk = allowPartial
                    ? (movMonto > 0 && movMonto < objetivoMonto - 0.01)
                    : (Math.abs(movMonto - objetivoMonto) < 0.01);
                if (!montoOk) return false;
                if (!condicionFechas(normMov.fecha, bol.fecha)) return false;

                if (!requireReference) return true;

                const folioOk = glosaMentionsFolio(normMov.glosaBanco, bol.folio);
                const receptorNorm = normalizeText(bol.nombreReceptor);
                const receptorOk = Boolean(receptorNorm && movNormalizado) &&
                    (movNormalizado.includes(receptorNorm) || receptorNorm.includes(movNormalizado));

                return folioOk || receptorOk || (mencionaBhe && Math.abs(movMonto - objetivoMonto) < 0.01);
            });

            if (candidatas.length === 1) {
                const bol = candidatas[0];
                const yaCobrada = bol.saldoPendiente <= 0.01;
                const objetivoMonto = yaCobrada ? bol.montoLiquido : bol.saldoPendiente;
                if (!boletasAsignadas.has(bol.id)) {
                    tempMatches.push({
                        movimientoId: mov.id,
                        tipoMatch: 'honorario',
                        boletaId: bol.id,
                        folio: bol.folio,
                        receptor: bol.nombreReceptor,
                        montoLiquido: bol.montoLiquido,
                        saldoPendiente: bol.saldoPendiente,
                        yaCobrada,
                        confianza: allowPartial ? 'media' : (esConfianzaBaja ? 'media' : 'alta'),
                        origen: paseName,
                        esPagoParcial: allowPartial,
                        saldoRestanteEstimado: allowPartial ? roundMoney(objetivoMonto - movMonto) : 0,
                        revisionManualSugerida: allowPartial || esConfianzaBaja
                    });
                    boletasAsignadas.add(bol.id);
                    movsAAsignar.add(mov.id);
                } else {
                    const idx = tempMatches.findIndex(m => m.boletaId === bol.id);
                    if (idx !== -1) {
                        movsAAsignar.delete(tempMatches[idx].movimientoId);
                        tempMatches.splice(idx, 1);
                    }
                }
            }
        }

        matches = matches.concat(tempMatches);
        movimientosRestantes = movimientosRestantes.filter(m => !movsAAsignar.has(m.id));
        boletasDisponibles = boletasDisponibles.filter(b => !boletasAsignadas.has(b.id));
    };

    tryMatch('Honorarios Pase 1 (Referencia y monto exacto)', (fMov, fBol) => diffDays(fMov, fBol) <= 45, { requireReference: true, esConfianzaBaja: false });
    tryMatch('Honorarios Pase 2 (Monto líquido exacto)', (fMov, fBol) => diffDays(fMov, fBol) <= 15, { requireReference: false, esConfianzaBaja: true });
    tryMatch('Honorarios Pase 3 (Abono parcial)', (fMov, fBol) => diffDays(fMov, fBol) <= 45, { requireReference: true, esConfianzaBaja: true, allowPartial: true });

    return { matches, movimientosRestantes, boletasDisponibles };
}

function matchMovementsToLiquidaciones(movimientosToMatch = [], liquidacionesList = []) {
    let matches = [];
    let movimientosRestantes = [...movimientosToMatch];
    let liqsDisponibles = liquidacionesList
        .filter(l => l && l.id && !l.conciliadoBanco)
        .map(l => ({
            id: l.id,
            periodo: String(l.periodo || '').trim(),
            trabajadorNombre: String(l.trabajadorNombre || '').trim(),
            liquidoPago: roundMoney(Math.abs(parseMoney(l.liquidacion && l.liquidacion.liquido_pago !== undefined ? l.liquidacion.liquido_pago : l.liquido_pago)))
        }))
        .filter(l => l.liquidoPago > 0);

    const tempMatches = [];
    const liqsAsignadas = new Set();
    const movsAAsignar = new Set();

    for (const mov of movimientosRestantes) {
        const normMov = normalizeBankMovement(mov);
        if (normMov.cargoAbono !== 'CARGO' || normMov.monto <= 0) continue;
        const movNormalizado = normalizeText(normMov.glosaBanco);
        const mencionaSueldo = /\b(sueldo|sueldos|remuneracion|remuneraciones|liquidacion|nomina|salario|anticipo)\b/i.test(movNormalizado);

        const candidatas = liqsDisponibles.filter(liq => {
            if (Math.abs(normMov.monto - liq.liquidoPago) >= 0.01) return false;
            const nombreNorm = normalizeText(liq.trabajadorNombre);
            const nombreOk = Boolean(nombreNorm && movNormalizado) &&
                (movNormalizado.includes(nombreNorm) || nombreNorm.split(' ').filter(p => p.length >= 4).every(p => movNormalizado.includes(p)));
            return nombreOk || mencionaSueldo;
        });

        if (candidatas.length === 1 && !liqsAsignadas.has(candidatas[0].id)) {
            const liq = candidatas[0];
            tempMatches.push({
                movimientoId: mov.id,
                tipoMatch: 'remuneracion',
                liquidacionId: liq.id,
                trabajadorNombre: liq.trabajadorNombre,
                periodo: liq.periodo,
                montoLiquido: liq.liquidoPago,
                confianza: 'alta',
                origen: 'Remuneraciones (Liquidación emitida)'
            });
            liqsAsignadas.add(liq.id);
            movsAAsignar.add(mov.id);
        }
    }

    matches = matches.concat(tempMatches);
    movimientosRestantes = movimientosRestantes.filter(m => !movsAAsignar.has(m.id));
    liqsDisponibles = liqsDisponibles.filter(l => !liqsAsignadas.has(l.id));

    return { matches, movimientosRestantes, liqsDisponibles };
}

function matchMovementsToF29(movimientosToMatch = [], impuestosList = []) {
    let matches = [];
    let movimientosRestantes = [...movimientosToMatch];
    let f29Disponibles = impuestosList
        .filter(imp => imp && !imp.conciliadoBanco)
        .map(imp => ({
            id: imp.id || imp.mesAno || '',
            periodo: String(imp.mesAno || imp.id || '').trim(),
            totalPagarF29: roundMoney(Math.abs(parseMoney(imp.totalPagarF29)))
        }))
        .filter(imp => imp.id && imp.totalPagarF29 > 0);

    const tempMatches = [];
    const f29Asignados = new Set();
    const movsAAsignar = new Set();

    for (const mov of movimientosRestantes) {
        const normMov = normalizeBankMovement(mov);
        if (normMov.cargoAbono !== 'CARGO' || normMov.monto <= 0) continue;
        const movNormalizado = normalizeText(normMov.glosaBanco);
        const mencionaF29 = /\b(f29|f-29|formulario 29|tgr|tesoreria|sii|impuesto|impuestos)\b/i.test(movNormalizado);
        if (!mencionaF29) continue;

        const candidatas = f29Disponibles.filter(imp => Math.abs(normMov.monto - imp.totalPagarF29) < 0.01);
        if (candidatas.length === 1 && !f29Asignados.has(candidatas[0].id)) {
            const imp = candidatas[0];
            tempMatches.push({
                movimientoId: mov.id,
                tipoMatch: 'f29',
                f29Periodo: imp.id,
                totalPagarF29: imp.totalPagarF29,
                confianza: 'alta',
                origen: 'Impuestos Mensuales (F29)'
            });
            f29Asignados.add(imp.id);
            movsAAsignar.add(mov.id);
        }
    }

    matches = matches.concat(tempMatches);
    movimientosRestantes = movimientosRestantes.filter(m => !movsAAsignar.has(m.id));
    f29Disponibles = f29Disponibles.filter(f => !f29Asignados.has(f.id));

    return { matches, movimientosRestantes, f29Disponibles };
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
    matchMovementsToInvoices,
    normalizeHonorarioForMatch,
    matchMovementsToHonorarios,
    matchMovementsToLiquidaciones,
    matchMovementsToF29
};
