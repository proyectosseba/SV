/**
 * @module honorariosDomain
 * @description Dominio del régimen Segunda Categoría (Honorarios) en Chile (UMD: Node + navegador).
 *
 * Entradas y salidas:
 * - `normalizeRegimenTributario(raw)` -> `'PRO_PYME_GENERAL'` | `'SEGUNDA_CATEGORIA_HONORARIOS'`.
 * - `normalizeBoletaHonorarios(raw, { ratesByYear })` -> boleta normalizada con `montoBruto`, `tasaRetencion`,
 *   `montoRetencion`, `montoLiquido`, `montoCobrado`, `saldoPendiente`, `estado` (`PENDIENTE`|`PARCIAL`|`COBRADO`).
 * - `applyBankAbonoToBoleta(boleta, abono)` -> aplica abonos bancarios parciales o totales.
 * - `calculateHonorariosSummary` -> acumulados mensual (`YYYY-MM`) y anual (`YYYY`) más diferencia caja vs líquido.
 * - `sanitizeBoletaForClient(boleta)` -> filtro front-office para Portal Cliente.
 *
 * Reglas tributarias y de seguridad:
 * - Tasas legales de retención según Ley 21.133 (2024: 13.75%, 2025: 14.5%, 2026: 15.25%, 2027: 16%, 2028+: 17%),
 *   con soporte de tasa editable por boleta cuando aplica excepción (`excepcionRetencion: true`).
 * - `montoLiquido = montoBruto - montoRetencion` en pesos chilenos enteros (sin descuadres de redondeo).
 * - Portal Cliente solo recibe boletas con `aprobada === true` y sin `notaInterna` de back-office.
 *
 * Efectos secundarios: Ninguno (la persistencia en `clientes/{id}/honorarios` y el bloqueo HTTP 423 ocurren en `server.js`).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SVHonorariosDomain = factory();
    }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const REGIMEN_PRO_PYME = 'PRO_PYME_GENERAL';
    const REGIMEN_PRO_PYME_TRANSPARENTE = 'PRO_PYME_TRANSPARENTE';
    const REGIMEN_GENERAL = 'REGIMEN_GENERAL';
    const REGIMEN_HONORARIOS = 'SEGUNDA_CATEGORIA_HONORARIOS';

    // Tasas legales de retención de Boletas de Honorarios en Chile (Ley 21.133)
    const STATUTORY_RETENTION_RATES = {
        2022: 0.1225,
        2023: 0.13,
        2024: 0.1375,
        2025: 0.145,
        2026: 0.1525,
        2027: 0.16,
        2028: 0.17
    };

    const VALID_BOLETA_STATES = ['PENDIENTE', 'PARCIAL', 'COBRADO', 'ANULADA'];
    const EXCLUDED_BOLETA_STATES = ['ANULADA', 'ANULADO', 'RECHAZADA', 'RECHAZADO', 'BORRADOR'];

    function normalizeBoletaStateInput(value) {
        const raw = String(value || 'PENDIENTE').trim().toUpperCase();
        if (raw === 'PAGADA' || raw === 'PAGADO' || raw === 'COBRADA') return 'COBRADO';
        if (raw === 'ANULADO') return 'ANULADA';
        return raw;
    }

    function isExcludedBoleta(boleta) {
        if (!boleta || typeof boleta !== 'object') return true;
        if (boleta.anulada === true || boleta.anulado === true) return true;
        const estado = String(boleta.estado || boleta.ESTADO || '').trim().toUpperCase();
        return EXCLUDED_BOLETA_STATES.includes(estado);
    }

    function normalizeRegimenTributario(value) {
        const raw = String(value || '').trim();
        if (!raw) return REGIMEN_PRO_PYME;
        const upper = raw.toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        if (
            upper === REGIMEN_HONORARIOS ||
            upper.includes('SEGUNDA') ||
            upper.includes('2DA') ||
            upper.includes('HONORARIO')
        ) {
            return REGIMEN_HONORARIOS;
        }
        if (
            upper === REGIMEN_PRO_PYME_TRANSPARENTE ||
            upper.includes('TRANSPARENTE') ||
            upper.includes('14 D8') ||
            upper.includes('14D8') ||
            /14\s*D\s*N[°O]?\s*8/.test(upper)
        ) {
            return REGIMEN_PRO_PYME_TRANSPARENTE;
        }
        if (
            upper === REGIMEN_GENERAL ||
            upper.includes('14 A') ||
            upper.includes('14A') ||
            upper.includes('SEMI') ||
            (upper.includes('GENERAL') && !upper.includes('PYME'))
        ) {
            return REGIMEN_GENERAL;
        }
        return REGIMEN_PRO_PYME;
    }

    function getRegimenDisplayLabel(regimen) {
        const norm = normalizeRegimenTributario(regimen);
        if (norm === REGIMEN_HONORARIOS) return REGIMEN_HONORARIOS;
        if (norm === REGIMEN_PRO_PYME_TRANSPARENTE) return REGIMEN_PRO_PYME_TRANSPARENTE;
        if (norm === REGIMEN_GENERAL) return REGIMEN_GENERAL;
        return REGIMEN_PRO_PYME;
    }

    function normalizeRutCompact(value) {
        return String(value || '').replace(/[.\-\s]/g, '').toUpperCase();
    }

    function normalizeFecha(value) {
        const raw = String(value || '').trim();
        if (!raw) return '';
        const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
        const clMatch = raw.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
        if (clMatch) {
            return `${clMatch[3]}-${clMatch[2].padStart(2, '0')}-${clMatch[1].padStart(2, '0')}`;
        }
        return '';
    }

    function normalizePeriodo(value, fallbackFecha) {
        const raw = String(value || '').trim();
        const ym = raw.match(/^(\d{4})-(\d{2})/);
        if (ym) return `${ym[1]}-${ym[2]}`;
        const fecha = normalizeFecha(fallbackFecha || raw);
        return fecha ? fecha.slice(0, 7) : '';
    }

    function getDefaultRetentionRate(anioTributario, customRatesByYear) {
        const year = Number(anioTributario);
        if (customRatesByYear && typeof customRatesByYear === 'object') {
            const custom = customRatesByYear[year] ?? customRatesByYear[String(year)];
            if (custom !== undefined && custom !== null && Number.isFinite(Number(custom))) {
                const n = Number(custom);
                return n > 1 ? Number((n / 100).toFixed(6)) : Number(n.toFixed(6));
            }
        }
        if (!Number.isFinite(year)) return STATUTORY_RETENTION_RATES[2026];
        if (STATUTORY_RETENTION_RATES[year] !== undefined) return STATUTORY_RETENTION_RATES[year];
        if (year >= 2028) return 0.17;
        return 0.1225;
    }

    function parseRateInput(rawRate, defaultRate) {
        if (rawRate === undefined || rawRate === null || rawRate === '') {
            return defaultRate;
        }
        const cleaned = String(rawRate).replace('%', '').replace(',', '.').trim();
        const num = Number(cleaned);
        if (!Number.isFinite(num) || num < 0 || num > 100) {
            return null;
        }
        return num > 1 ? Number((num / 100).toFixed(6)) : Number(num.toFixed(6));
    }

    function parseAmount(raw) {
        if (typeof raw === 'number') return Number.isFinite(raw) ? Math.round(raw) : NaN;
        const cleaned = String(raw ?? '').replace(/\$/g, '').replace(/\./g, '').replace(/,/g, '.').trim();
        if (!cleaned) return NaN;
        const n = Number(cleaned);
        return Number.isFinite(n) ? Math.round(n) : NaN;
    }

    function computeBoletaAmounts(montoBruto, tasaRetencion) {
        const bruto = Math.round(Number(montoBruto) || 0);
        const tasa = Number(tasaRetencion);
        const retencion = Math.round(bruto * tasa);
        const liquido = bruto - retencion;
        return {
            montoBruto: bruto,
            tasaRetencion: Number(tasa.toFixed(6)),
            montoRetencion: retencion,
            montoLiquido: liquido
        };
    }

    function normalizeBoletaHonorarios(raw = {}, options = {}) {
        const fecha = normalizeFecha(raw.fecha || raw.FECHA || raw.fechaEmision);
        if (!fecha) {
            return { success: false, error: 'La fecha de la boleta de honorarios es obligatoria (YYYY-MM-DD o DD/MM/YYYY).' };
        }

        const folio = String(raw.folio ?? raw.FOLIO ?? raw.numero ?? '').trim();
        if (!folio) {
            return { success: false, error: 'El folio de la boleta de honorarios es obligatorio.' };
        }

        const rutReceptor = String(raw.rutReceptor || raw.rut_receptor || raw.rutPagador || raw.RUT_RECEPTOR || '').trim();
        if (!rutReceptor || normalizeRutCompact(rutReceptor).length < 7) {
            return { success: false, error: 'El RUT del receptor/pagador es obligatorio y debe ser válido.' };
        }

        const montoBruto = parseAmount(raw.montoBruto ?? raw.monto_bruto ?? raw.bruto ?? raw.BRUTO);
        if (!Number.isFinite(montoBruto) || montoBruto <= 0) {
            return { success: false, error: 'El monto bruto debe ser un número entero mayor a 0.' };
        }

        const periodo = normalizePeriodo(raw.periodo || raw.PERIODO, fecha);
        const anioComercial = Number(raw.anioComercial || raw.anio_comercial || periodo.slice(0, 4));
        const anioTributario = anioComercial + 1;
        const defaultRate = getDefaultRetentionRate(anioComercial, options.ratesByYear);
        const parsedRate = parseRateInput(
            raw.tasaRetencion ?? raw.tasa_retencion ?? raw.retencionPct,
            defaultRate
        );
        if (parsedRate === null) {
            return { success: false, error: 'La tasa de retención debe estar entre 0% y 100%.' };
        }

        const amounts = computeBoletaAmounts(montoBruto, parsedRate);
        const excepcionRetencion = Boolean(
            raw.excepcionRetencion || Math.abs(amounts.tasaRetencion - defaultRate) > 0.00001
        );

        const rawEstado = normalizeBoletaStateInput(raw.estado || raw.ESTADO || 'PENDIENTE');
        if (!VALID_BOLETA_STATES.includes(rawEstado)) {
            return { success: false, error: 'El estado de la boleta debe ser PENDIENTE, PARCIAL, COBRADO o ANULADA.' };
        }

        let montoCobrado = 0;
        let saldoPendiente = 0;
        let estado = rawEstado;
        let aprobada = Boolean(raw.aprobada);

        if (rawEstado === 'ANULADA') {
            montoCobrado = 0;
            saldoPendiente = 0;
            estado = 'ANULADA';
            aprobada = false;
        } else {
            montoCobrado = raw.montoCobrado !== undefined && raw.montoCobrado !== '' && raw.montoCobrado !== null
                ? parseAmount(raw.montoCobrado)
                : (rawEstado === 'COBRADO' ? amounts.montoLiquido : 0);

            if (!Number.isFinite(montoCobrado) || montoCobrado < 0) {
                return { success: false, error: 'El monto cobrado no puede ser negativo.' };
            }
            if (montoCobrado > amounts.montoLiquido) {
                montoCobrado = amounts.montoLiquido;
            }

            saldoPendiente = Math.max(0, amounts.montoLiquido - montoCobrado);
            if (saldoPendiente === 0 && amounts.montoLiquido > 0) {
                estado = 'COBRADO';
            } else if (montoCobrado > 0 && saldoPendiente > 0) {
                estado = 'PARCIAL';
            } else {
                estado = 'PENDIENTE';
            }
        }

        const boletaKey = `${periodo}_${folio.replace(/[^a-zA-Z0-9]/g, '')}_${normalizeRutCompact(rutReceptor)}`;

        return {
            success: true,
            value: {
                id: raw.id || boletaKey,
                boletaKey,
                fecha,
                periodo,
                anioComercial,
                anioTributario,
                folio,
                rutReceptor,
                nombreReceptor: String(raw.nombreReceptor || raw.nombre_receptor || raw.razonSocial || '').trim(),
                montoBruto: amounts.montoBruto,
                tasaRetencion: amounts.tasaRetencion,
                tasaRetencionLegal: defaultRate,
                excepcionRetencion,
                montoRetencion: amounts.montoRetencion,
                montoLiquido: amounts.montoLiquido,
                montoCobrado,
                saldoPendiente,
                estado,
                aprobada,
                comprobanteRef: String(raw.comprobanteRef || raw.comprobante_ref || '').trim(),
                notaInterna: String(raw.notaInterna || raw.nota_interna || '').trim(),
                movimientosConciliados: Array.isArray(raw.movimientosConciliados) ? raw.movimientosConciliados : []
            }
        };
    }

    function applyBankAbonoToBoleta(boleta, abono = {}) {
        const montoAbono = parseAmount(abono.monto ?? abono.abono ?? abono.montoAbono);
        if (!Number.isFinite(montoAbono) || montoAbono <= 0) {
            return { success: false, error: 'El monto del abono a conciliar debe ser mayor a 0.' };
        }
        const liquido = Math.round(Number(boleta.montoLiquido) || 0);
        const cobradoPrevio = Math.round(Number(boleta.montoCobrado) || 0);
        const nuevoCobrado = cobradoPrevio + montoAbono;
        const excedente = Math.max(0, nuevoCobrado - liquido);
        const cobradoAplicado = Math.min(liquido, nuevoCobrado);
        const saldoPendiente = Math.max(0, liquido - cobradoAplicado);
        const estado = saldoPendiente === 0 ? 'COBRADO' : (cobradoAplicado > 0 ? 'PARCIAL' : 'PENDIENTE');

        const movimientos = Array.isArray(boleta.movimientosConciliados)
            ? [...boleta.movimientosConciliados]
            : [];
        movimientos.push({
            movimientoId: abono.movimientoId || null,
            fecha: normalizeFecha(abono.fecha) || new Date().toISOString().slice(0, 10),
            monto: montoAbono,
            glosa: String(abono.glosa || 'Abono conciliado').trim()
        });

        return {
            success: true,
            value: {
                ...boleta,
                montoCobrado: cobradoAplicado,
                saldoPendiente,
                estado,
                excedenteAbono: excedente,
                movimientosConciliados: movimientos
            }
        };
    }

    function parseHonorariosCsv(csvText, options = {}) {
        const lines = String(csvText || '')
            .split(/\r?\n/)
            .map(l => l.trim())
            .filter(Boolean);

        if (lines.length < 2) {
            return { success: false, error: 'El CSV debe incluir encabezados y al menos una fila de boleta.' };
        }

        const delimiter = lines[0].includes(';') ? ';' : ',';
        const headers = lines[0].split(delimiter).map(h =>
            h.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_')
        );

        const boletas = [];
        const errors = [];

        for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(delimiter).map(c => c.trim().replace(/^"|"$/g, ''));
            const row = {};
            headers.forEach((h, idx) => { row[h] = cols[idx] ?? ''; });

            const normalized = normalizeBoletaHonorarios({
                fecha: row.fecha || row.fecha_emision,
                folio: row.folio || row.nro_boleta || row.numero,
                rutReceptor: row.rut_receptor || row.rut_pagador || row.rut,
                nombreReceptor: row.nombre_receptor || row.razon_social || row.pagador || row.nombre,
                montoBruto: row.monto_bruto || row.bruto,
                tasaRetencion: row.tasa_retencion || row.retencion_pct || row.tasa,
                estado: row.estado || 'PENDIENTE',
                montoCobrado: row.monto_cobrado || row.cobrado,
                comprobanteRef: row.comprobante || row.comprobante_ref,
                aprobada: row.aprobada === 'true' || row.aprobada === '1'
            }, options);

            if (normalized.success) {
                boletas.push(normalized.value);
            } else {
                errors.push({ line: i + 1, error: normalized.error });
            }
        }

        return { success: boletas.length > 0, boletas, errors };
    }

    function extractPositiveBankAbono(mov) {
        if (!mov || typeof mov !== 'object') return 0;
        if (mov.abono !== undefined && mov.abono !== null && Number(mov.abono) > 0) {
            return Math.round(Number(mov.abono));
        }
        const monto = Number(mov.monto);
        const tipo = String(mov.tipo || '').trim().toUpperCase();
        if (tipo === 'ABONO' || tipo === 'INGRESO') {
            return Math.round(Math.abs(monto || 0));
        }
        if (Number.isFinite(monto) && monto > 0 && tipo !== 'CARGO' && tipo !== 'EGRESO') {
            return Math.round(monto);
        }
        return 0;
    }

    function aggregateBoletas(boletas, movimientosBanco) {
        const list = Array.isArray(boletas) ? boletas : [];
        let excluidas = 0;

        const totals = list.reduce((acc, b) => {
            if (isExcludedBoleta(b)) {
                excluidas += 1;
                return acc;
            }
            const bruto = Math.round(Number(b.montoBruto) || 0);
            const retencion = Math.round(Number(b.montoRetencion) || 0);
            const liquido = Math.round(Number(b.montoLiquido) || 0);
            const cobrado = Math.round(Number(b.montoCobrado) || 0);
            const pendiente = Math.round(Number(b.saldoPendiente) || 0);

            acc.cantidad += 1;
            acc.bruto += bruto;
            acc.retencion += retencion;
            acc.liquido += liquido;
            acc.cobrado += cobrado;
            acc.pendiente += pendiente;

            // Base percibida (Art. 42 N° 2 LIR): solo porción efectivamente cobrada
            if (cobrado > 0) {
                acc.percibido.cantidad += 1;
                const fullPaid = String(b.estado || '').toUpperCase() === 'COBRADO' || (liquido > 0 && cobrado >= liquido);
                const ratio = liquido > 0 ? Math.min(1, cobrado / liquido) : 0;
                acc.percibido.bruto += fullPaid ? bruto : Math.round(bruto * ratio);
                acc.percibido.retencion += fullPaid ? retencion : Math.round(retencion * ratio);
                acc.percibido.liquido += cobrado;
            }
            return acc;
        }, {
            cantidad: 0,
            bruto: 0,
            retencion: 0,
            liquido: 0,
            cobrado: 0,
            pendiente: 0,
            percibido: { cantidad: 0, bruto: 0, retencion: 0, liquido: 0 }
        });

        // Restringe abonos conciliados estrictamente a movimientos vinculados a honorarios
        const abonosConciliadosBanco = (movimientosBanco || []).reduce((sum, m) => {
            if (!m || typeof m !== 'object') return sum;
            if (!m.matchHonorarios && !m.boletaId) return sum;
            return sum + extractPositiveBankAbono(m);
        }, 0);

        const diferenciaCajaVsLiquido = abonosConciliadosBanco - totals.liquido;
        const diferenciaCajaVsCobrado = abonosConciliadosBanco - totals.cobrado;

        return {
            cantidad: totals.cantidad,
            excluidas,
            bruto: totals.bruto,
            retencion: totals.retencion,
            liquido: totals.liquido,
            cobrado: totals.cobrado,
            pendiente: totals.pendiente,
            devengado: {
                cantidad: totals.cantidad,
                bruto: totals.bruto,
                retencion: totals.retencion,
                liquido: totals.liquido
            },
            percibido: totals.percibido,
            abonosConciliadosBanco,
            diferenciaCajaVsLiquido,
            diferenciaCajaVsCobrado,
            cuadradoCaja: diferenciaCajaVsLiquido === 0
        };
    }

    function calculateHonorariosSummary({ boletas = [], movimientosBanco = [], periodo, anioComercial, anioTributario } = {}) {
        const periodoNorm = normalizePeriodo(periodo);
        const anioComercialNorm = Number(
            anioComercial ||
            (periodoNorm ? periodoNorm.slice(0, 4) : (anioTributario || new Date().getFullYear()))
        );
        const anioTributarioNorm = anioComercialNorm + 1;

        const boletasMensuales = periodoNorm
            ? boletas.filter(b => normalizePeriodo(b.periodo, b.fecha) === periodoNorm)
            : boletas;
        const boletasAnuales = boletas.filter(b => {
            const bAnio = Number(b.anioComercial || normalizePeriodo(b.periodo, b.fecha).slice(0, 4));
            return bAnio === anioComercialNorm;
        });

        const movsMensuales = periodoNorm
            ? movimientosBanco.filter(m => normalizePeriodo(m.periodo, m.fecha) === periodoNorm)
            : movimientosBanco;
        const movsAnuales = movimientosBanco.filter(m => {
            const p = normalizePeriodo(m.periodo, m.fecha);
            return p && Number(p.slice(0, 4)) === anioComercialNorm;
        });

        return {
            periodo: periodoNorm,
            anioComercial: anioComercialNorm,
            anioTributario: anioTributarioNorm,
            tasaLegalAnio: getDefaultRetentionRate(anioComercialNorm),
            mensual: aggregateBoletas(boletasMensuales, movsMensuales),
            anual: aggregateBoletas(boletasAnuales, movsAnuales)
        };
    }

    function sanitizeBoletaForClient(boleta) {
        if (!boleta || typeof boleta !== 'object') return null;
        if (!boleta.aprobada || isExcludedBoleta(boleta)) return null;
        const anioComercial = Number(boleta.anioComercial || normalizePeriodo(boleta.periodo, boleta.fecha).slice(0, 4)) || 0;
        return {
            id: boleta.id || boleta.boletaKey,
            fecha: boleta.fecha || '',
            periodo: boleta.periodo || '',
            anioComercial,
            anioTributario: anioComercial ? anioComercial + 1 : (Number(boleta.anioTributario) || 0),
            folio: boleta.folio || '',
            rutReceptor: boleta.rutReceptor || '',
            nombreReceptor: boleta.nombreReceptor || '',
            montoBruto: Math.round(Number(boleta.montoBruto) || 0),
            tasaRetencion: Number(boleta.tasaRetencion) || 0,
            montoRetencion: Math.round(Number(boleta.montoRetencion) || 0),
            montoLiquido: Math.round(Number(boleta.montoLiquido) || 0),
            montoCobrado: Math.round(Number(boleta.montoCobrado) || 0),
            saldoPendiente: Math.round(Number(boleta.saldoPendiente) || 0),
            estado: boleta.estado || 'PENDIENTE',
            comprobanteRef: boleta.comprobanteRef || ''
        };
    }

    return {
        REGIMEN_PRO_PYME,
        REGIMEN_PRO_PYME_TRANSPARENTE,
        REGIMEN_GENERAL,
        REGIMEN_HONORARIOS,
        STATUTORY_RETENTION_RATES,
        VALID_BOLETA_STATES,
        EXCLUDED_BOLETA_STATES,
        normalizeRegimenTributario,
        getRegimenDisplayLabel,
        getDefaultRetentionRate,
        isExcludedBoleta,
        computeBoletaAmounts,
        normalizeBoletaHonorarios,
        applyBankAbonoToBoleta,
        parseHonorariosCsv,
        calculateHonorariosSummary,
        sanitizeBoletaForClient
    };
}));
