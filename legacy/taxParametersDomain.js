/**
 * @module taxParametersDomain
 * @description Fuente única de verdad (UMD: Node + navegador) para:
 *   1. Parámetros legales de Remuneraciones y Tabla de Impuesto Único de Segunda Categoría (Art. 43 N° 1 LIR en UTM).
 *   2. Cálculo determinista de Impuesto Único mensual compartido por Remuneraciones y Cód. 48 de F29.
 *   3. Apertura segura de Año Tributario / Ejercicio Comercial por cliente (arrastre de remanente Cód. 77,
 *      saldos iniciales y parámetros vigentes con aislamiento estricto por RUT y auditoría).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SVTaxParameters = factory();
    }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    // Tramos legales fijos en UTM — Art. 43 N° 1 Ley sobre Impuesto a la Renta (Chile)
    // Continuidad verificada en todos los límites: 13.5, 30, 50, 70, 90, 120 y 310 UTM.
    const DEFAULT_IMPUESTO_UNICO_TRAMOS = Object.freeze([
        Object.freeze({ desdeUTM: 0, hastaUTM: 13.5, factor: 0, rebajaUTM: 0 }),
        Object.freeze({ desdeUTM: 13.5, hastaUTM: 30, factor: 0.04, rebajaUTM: 0.54 }),
        Object.freeze({ desdeUTM: 30, hastaUTM: 50, factor: 0.08, rebajaUTM: 1.74 }),
        Object.freeze({ desdeUTM: 50, hastaUTM: 70, factor: 0.135, rebajaUTM: 4.49 }),
        Object.freeze({ desdeUTM: 70, hastaUTM: 90, factor: 0.23, rebajaUTM: 11.14 }),
        Object.freeze({ desdeUTM: 90, hastaUTM: 120, factor: 0.304, rebajaUTM: 17.80 }),
        Object.freeze({ desdeUTM: 120, hastaUTM: 310, factor: 0.35, rebajaUTM: 23.32 }),
        Object.freeze({ desdeUTM: 310, hastaUTM: null, factor: 0.40, rebajaUTM: 38.82 })
    ]);

    const DEFAULT_TASAS_AFP = Object.freeze({
        Capital: 11.44,
        Cuprum: 11.44,
        Habitat: 11.27,
        Modelo: 10.58,
        PlanVital: 11.16,
        ProVida: 11.45,
        Uno: 10.49
    });

    const DEFAULT_TOPES_UF_BY_YEAR = Object.freeze({
        2024: 84.3,
        2025: 87.8,
        2026: 90.0,
        2027: 90.0,
        2028: 90.0
    });

    // Tope imponible Seguro de Cesantía (AFC) fijado anualmente por Superintendencia de Pensiones
    const DEFAULT_TOPE_CESANTIA_UF_BY_YEAR = Object.freeze({
        2024: 126.6,
        2025: 131.9,
        2026: 135.2,
        2027: 135.2,
        2028: 135.2
    });

    // Ingreso Mínimo Mensual (IMM) referencial por año (base tope Gratificación Art. 50: 4.75 IMM / 12)
    const DEFAULT_SUELDO_MINIMO_BY_YEAR = Object.freeze({
        2024: 500000,
        2025: 510636,
        2026: 529000,
        2027: 539000,
        2028: 539000
    });

    // Tramos referenciales de Asignación Familiar (Ley 18.987 — haber no imponible / no tributable)
    const DEFAULT_ASIGNACION_FAMILIAR_TRAMOS = Object.freeze([
        Object.freeze({ tramo: 'A', hastaPesos: 586227, montoPorCarga: 21243 }),
        Object.freeze({ tramo: 'B', hastaPesos: 856247, montoPorCarga: 13036 }),
        Object.freeze({ tramo: 'C', hastaPesos: 1335450, montoPorCarga: 4119 }),
        Object.freeze({ tramo: 'D', hastaPesos: null, montoPorCarga: 0 })
    ]);

    // Tasas legales de retención de boletas de honorarios (Ley 21.133)
    const STATUTORY_HONORARIOS_RATES = Object.freeze({
        2024: 0.1375,
        2025: 0.145,
        2026: 0.1525,
        2027: 0.16,
        2028: 0.17
    });

    // Sugerencias estándar para convención de motivos en auditoriaPeriodos
    const PERIOD_REOPEN_SUGGESTIONS = Object.freeze([
        'Rectificatoria SII por NC tardía',
        'Ajuste remuneraciones',
        'Corrección DTE/honorarios',
        'Ajuste remanente crédito fiscal (Cód. 77)'
    ]);

    function normalizeYear(anio) {
        const parsed = Number(anio);
        if (Number.isInteger(parsed) && parsed >= 2020 && parsed <= 2040) {
            return parsed;
        }
        return new Date().getFullYear();
    }

    function cloneDefaultTramos() {
        return DEFAULT_IMPUESTO_UNICO_TRAMOS.map((t) => ({
            desdeUTM: t.desdeUTM,
            hastaUTM: t.hastaUTM,
            factor: t.factor,
            rebajaUTM: t.rebajaUTM
        }));
    }

    function normalizeTramoRow(raw) {
        if (!raw || typeof raw !== 'object') return null;
        const desdeRaw = raw.desdeUTM ?? raw.desde;
        const hastaRaw = raw.hastaUTM ?? raw.hasta;
        const factorRaw = raw.factor;
        const rebajaRaw = raw.rebajaUTM ?? raw.rebaja;

        const desdeUTM = Number(desdeRaw);
        const factor = Number(factorRaw);
        const rebajaUTM = Number(rebajaRaw);
        if (!Number.isFinite(desdeUTM) || desdeUTM < 0) return null;
        if (!Number.isFinite(factor) || factor < 0 || factor > 0.6) return null;
        if (!Number.isFinite(rebajaUTM) || rebajaUTM < 0) return null;

        let hastaUTM = null;
        if (hastaRaw !== null && hastaRaw !== undefined && String(hastaRaw).trim() !== '') {
            const parsedHasta = Number(hastaRaw);
            if (Number.isFinite(parsedHasta) && parsedHasta < 90000) {
                if (parsedHasta <= desdeUTM) return null;
                hastaUTM = Number(parsedHasta.toFixed(4));
            }
        }

        return {
            desdeUTM: Number(desdeUTM.toFixed(4)),
            hastaUTM,
            factor: Number(factor.toFixed(4)),
            rebajaUTM: Number(rebajaUTM.toFixed(4))
        };
    }

    function normalizeImpuestoUnicoTramos(rawTramos) {
        if (!Array.isArray(rawTramos) || rawTramos.length === 0) {
            return cloneDefaultTramos();
        }
        const cleaned = rawTramos
            .map(normalizeTramoRow)
            .filter(Boolean)
            .sort((a, b) => a.desdeUTM - b.desdeUTM);
        if (cleaned.length < 2) {
            return cloneDefaultTramos();
        }
        return cleaned;
    }

    function getDefaultLegalParameters(anio) {
        const year = normalizeYear(anio);
        const tope = DEFAULT_TOPES_UF_BY_YEAR[year] ?? 90.0;
        const topeCesantiaUF = DEFAULT_TOPE_CESANTIA_UF_BY_YEAR[year] ?? 135.2;
        const sueldoMinimo = DEFAULT_SUELDO_MINIMO_BY_YEAR[year] ?? 529000;
        return {
            anio: year,
            tasasAFP: { ...DEFAULT_TASAS_AFP },
            topeImponibleUF: tope,
            topeCesantiaUF,
            sueldoMinimo,
            tasaSalud: 7.0,
            tasaCesantiaIndefinido: 0.6,
            tasaCesantiaPlazoFijo: 3.0,
            tablaImpuestoUnico: cloneDefaultTramos(),
            tramosAsignacionFamiliar: DEFAULT_ASIGNACION_FAMILIAR_TRAMOS.map(t => ({ ...t })),
            source: 'default_art43',
            actualizadoEn: null,
            actualizadoPor: null
        };
    }

    function normalizeLegalParameters(raw, anio) {
        const year = normalizeYear(anio ?? (raw && raw.anio));
        const defaults = getDefaultLegalParameters(year);
        if (!raw || typeof raw !== 'object') {
            return defaults;
        }

        const rawAfp = raw.tasasAFP && typeof raw.tasasAFP === 'object' ? raw.tasasAFP : {};
        const tasasAFP = { ...defaults.tasasAFP };
        for (const key of Object.keys(defaults.tasasAFP)) {
            const val = Number(rawAfp[key]);
            if (Number.isFinite(val) && val > 0 && val <= 30) {
                tasasAFP[key] = Number(val.toFixed(2));
            }
        }

        const hasCustomTramos = Array.isArray(raw.tablaImpuestoUnico) && raw.tablaImpuestoUnico.length >= 2;
        const tablaImpuestoUnico = normalizeImpuestoUnicoTramos(raw.tablaImpuestoUnico);

        const tope = Number(raw.topeImponibleUF);
        const topeCes = Number(raw.topeCesantiaUF);
        const imm = Number(raw.sueldoMinimo);
        const salud = Number(raw.tasaSalud);
        const cesInd = Number(raw.tasaCesantiaIndefinido);
        const cesFijo = Number(raw.tasaCesantiaPlazoFijo);
        const tramosAsig = Array.isArray(raw.tramosAsignacionFamiliar) && raw.tramosAsignacionFamiliar.length > 0
            ? raw.tramosAsignacionFamiliar
            : defaults.tramosAsignacionFamiliar;

        return {
            anio: year,
            tasasAFP,
            topeImponibleUF: Number.isFinite(tope) && tope > 0 ? Number(tope.toFixed(2)) : defaults.topeImponibleUF,
            topeCesantiaUF: Number.isFinite(topeCes) && topeCes > 0 ? Number(topeCes.toFixed(2)) : defaults.topeCesantiaUF,
            sueldoMinimo: Number.isFinite(imm) && imm > 0 ? Math.round(imm) : defaults.sueldoMinimo,
            tasaSalud: Number.isFinite(salud) && salud > 0 && salud <= 30 ? Number(salud.toFixed(2)) : defaults.tasaSalud,
            tasaCesantiaIndefinido: Number.isFinite(cesInd) && cesInd >= 0 && cesInd <= 15 ? Number(cesInd.toFixed(2)) : defaults.tasaCesantiaIndefinido,
            tasaCesantiaPlazoFijo: Number.isFinite(cesFijo) && cesFijo >= 0 && cesFijo <= 15 ? Number(cesFijo.toFixed(2)) : defaults.tasaCesantiaPlazoFijo,
            tablaImpuestoUnico,
            tramosAsignacionFamiliar: tramosAsig,
            source: hasCustomTramos ? (raw.source || 'firestore') : 'default_art43',
            actualizadoEn: raw.actualizadoEn || null,
            actualizadoPor: raw.actualizadoPor || null
        };
    }

    /**
     * Calcula la Asignación Familiar (haber no imponible / no tributable) según tramo de ingreso y número de cargas.
     */
    function calculateAsignacionFamiliar(ingresoBase, cargasFamiliares, tramos) {
        const cargas = Math.max(0, Math.floor(Number(cargasFamiliares) || 0));
        const ingreso = Math.max(0, Number(ingresoBase) || 0);
        if (cargas <= 0 || ingreso <= 0) return 0;

        const pool = Array.isArray(tramos) && tramos.length > 0 ? tramos : DEFAULT_ASIGNACION_FAMILIAR_TRAMOS;
        for (const t of pool) {
            const limit = t.hastaPesos === null || t.hastaPesos === undefined ? Infinity : Number(t.hastaPesos);
            if (ingreso <= limit) {
                return Math.max(0, Math.round(Number(t.montoPorCarga) || 0)) * cargas;
            }
        }
        return 0;
    }

    function validateLegalParametersPayload(payload, anio) {
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return { valid: false, status: 400, error: 'Payload de parámetros legales inválido.' };
        }
        const year = Number(anio ?? payload.anio);
        if (!Number.isInteger(year) || year < 2020 || year > 2040) {
            return { valid: false, status: 422, error: 'El año comercial debe estar entre 2020 y 2040.' };
        }

        const rawTramos = payload.tablaImpuestoUnico;
        if (!Array.isArray(rawTramos) || rawTramos.length < 2) {
            return { valid: false, status: 422, error: 'La tabla de Impuesto Único debe incluir al menos 2 tramos en UTM.' };
        }

        const parsedTramos = [];
        for (let i = 0; i < rawTramos.length; i++) {
            const norm = normalizeTramoRow(rawTramos[i]);
            if (!norm) {
                return { valid: false, status: 422, error: `Tramo #${i + 1} de Impuesto Único inválido (verifica Desde, Hasta, Factor y Rebaja en UTM).` };
            }
            parsedTramos.push(norm);
        }
        parsedTramos.sort((a, b) => a.desdeUTM - b.desdeUTM);
        for (let i = 1; i < parsedTramos.length; i++) {
            if (parsedTramos[i].desdeUTM < parsedTramos[i - 1].desdeUTM) {
                return { valid: false, status: 422, error: 'Los tramos de Impuesto Único deben estar ordenados ascendentemente por Desde (UTM).' };
            }
        }

        const normalized = normalizeLegalParameters({ ...payload, tablaImpuestoUnico: parsedTramos, source: 'firestore' }, year);
        return { valid: true, value: normalized };
    }

    /**
     * Calcula el Impuesto Único de Segunda Categoría (Art. 43 LIR) en pesos chilenos enteros.
     * Si no se pasa tabla o viene vacía, usa automáticamente los tramos legales Art. 43 LIR en UTM.
     */
    function calculateImpuestoUnico(baseTributable, utm, tabla) {
        const base = Number(baseTributable);
        const utmVal = Number(utm);
        if (!Number.isFinite(base) || base <= 0 || !Number.isFinite(utmVal) || utmVal <= 0) {
            return 0;
        }

        const tramos = normalizeImpuestoUnicoTramos(tabla);
        const baseUTM = base / utmVal;
        let impuestoFinal = 0;

        for (let i = 0; i < tramos.length; i++) {
            const tramo = tramos[i];
            const hasta = tramo.hastaUTM === null || tramo.hastaUTM === undefined ? Infinity : Number(tramo.hastaUTM);
            const inBracket = i === 0
                ? (baseUTM >= tramo.desdeUTM && baseUTM <= hasta)
                : (baseUTM > tramo.desdeUTM && baseUTM <= hasta);
            if (inBracket) {
                impuestoFinal = (base * tramo.factor) - (tramo.rebajaUTM * utmVal);
                break;
            }
        }

        return impuestoFinal > 0 ? Math.round(impuestoFinal) : 0;
    }

    function buildVigenciaBadgeText({ anio, source, actualizadoEn } = {}) {
        const year = normalizeYear(anio);
        const dateSuffix = actualizadoEn ? ` · Act. ${String(actualizadoEn).slice(0, 10)}` : '';
        if (source === 'firestore') {
            return `Art. 43 LIR · Año ${year} (Guardado${dateSuffix})`;
        }
        return `Art. 43 LIR · Año ${year} (Tramos legales en UTM)`;
    }

    function getStatutoryHonorariosRate(anio) {
        const year = normalizeYear(anio);
        if (STATUTORY_HONORARIOS_RATES[year] !== undefined) return STATUTORY_HONORARIOS_RATES[year];
        return year >= 2028 ? 0.17 : 0.1375;
    }

    /**
     * Evalúa el estado de vigencia anual de parámetros legales y retención Ley 21.133
     * para un año comercial destino, indicando si existe confirmación en Firestore o
     * si se está operando con respaldo/fallback por defecto.
     */
    function evaluateFiscalYearParametersStatus({ anioDestino, parametrosLegalesDoc = null } = {}) {
        const year = normalizeYear(anioDestino);
        const tasaRetencionHonorarios = getStatutoryHonorariosRate(year);
        const tasaRetencionHonorariosPct = Number((tasaRetencionHonorarios * 100).toFixed(2));
        const hasValidPersistedTable = Boolean(
            parametrosLegalesDoc &&
            typeof parametrosLegalesDoc === 'object' &&
            Array.isArray(parametrosLegalesDoc.tablaImpuestoUnico) &&
            parametrosLegalesDoc.tablaImpuestoUnico.length >= 2 &&
            parametrosLegalesDoc.source !== 'default_art43'
        );
        const actualizadoEn = hasValidPersistedTable ? (parametrosLegalesDoc.actualizadoEn || null) : null;
        const origenParametros = hasValidPersistedTable ? 'firestore' : 'default_art43';
        const origenLabel = hasValidPersistedTable
            ? `Guardado en Firestore${actualizadoEn ? ` (${String(actualizadoEn).slice(0, 10)})` : ''}`
            : 'Respaldo/fallback por defecto (Art. 43 LIR · sin confirmar en Firestore)';

        return {
            anio: year,
            anioTributario: year + 1,
            tasaRetencionHonorarios,
            tasaRetencionHonorariosPct,
            parametrosConfirmadosEnFirestore: hasValidPersistedTable,
            origenParametros,
            origenLabel,
            actualizadoEn,
            requiereConfirmacionExplicita: !hasValidPersistedTable,
            advertencia: hasValidPersistedTable
                ? ''
                : `Los parámetros legales del año ${year} no están guardados/confirmados en Firestore. Se aplicará el respaldo por defecto Art. 43 LIR y la tasa legal Ley 21.133 de ${tasaRetencionHonorariosPct.toFixed(2)}%.`
        };
    }

    /**
     * Construye el registro de Apertura de Ejercicio / Año Tributario por cliente (aislado por RUT).
     * Incluye arrastre de remanente de crédito fiscal (Cód. 77 dic. año anterior), saldos iniciales,
     * tasa PPM y tasa legal de retención de honorarios vigente para el año destino.
     */
    function buildFiscalYearOpeningPlan({
        cliente,
        anioDestino,
        ejercicioExistente = null,
        f29DiciembrePrevio = null,
        parametrosLegalesDoc = null,
        saldosIniciales = {},
        utmApertura = 0,
        tasaPPM = null,
        tasaRetencionHonorarios = null,
        regimenTributario = null,
        remanenteCreditoFiscalInicial = null,
        remanenteInicialUtm = null,
        usuario = 'contador',
        forceUpdate = false,
        exigirConfirmacionParametros = false,
        confirmarParametrosPorDefecto = false,
        motivo = ''
    } = {}) {
        const clienteId = String((cliente && (cliente.id || cliente.rut)) || '').trim();
        const clienteRut = String((cliente && (cliente.rut || cliente.id)) || '').trim();
        if (!clienteId || !clienteRut) {
            return { success: false, status: 400, code: 'CLIENT_REQUIRED', error: 'Se requiere un cliente válido (RUT) para abrir el ejercicio.' };
        }

        const year = Number(anioDestino);
        if (!Number.isInteger(year) || year < 2020 || year > 2040) {
            return { success: false, status: 422, code: 'INVALID_FISCAL_YEAR', error: 'El año comercial/tributario destino debe estar entre 2020 y 2040.' };
        }

        const vigenciaAnual = evaluateFiscalYearParametersStatus({
            anioDestino: year,
            parametrosLegalesDoc
        });

        if (exigirConfirmacionParametros && vigenciaAnual.requiereConfirmacionExplicita && !confirmarParametrosPorDefecto) {
            return {
                success: false,
                status: 428,
                code: 'LEGAL_PARAMS_CONFIRMATION_REQUIRED',
                vigenciaAnual,
                error: `${vigenciaAnual.advertencia} Marca la confirmación explícita antes de abrir el ejercicio.`
            };
        }

        const cleanMotivo = String(motivo || '').trim();
        if (ejercicioExistente && String(ejercicioExistente.estado || '').toUpperCase() === 'ABIERTO') {
            if (!forceUpdate) {
                return {
                    success: false,
                    status: 409,
                    code: 'EXERCISE_ALREADY_OPEN',
                    error: `El ejercicio ${year} ya se encuentra abierto para este cliente. Confirma explícitamente la actualización con un motivo de auditoría.`
                };
            }
            if (cleanMotivo.length < 5) {
                return {
                    success: false,
                    status: 422,
                    code: 'AUDIT_REASON_REQUIRED',
                    error: 'Debes indicar un motivo de auditoría (mínimo 5 caracteres) para actualizar una apertura de ejercicio existente.'
                };
            }
        }

        const prevRemPesos = Math.max(0, Math.round(Number(f29DiciembrePrevio && f29DiciembrePrevio.remanenteSiguiente) || 0));
        const prevRemUtm = Math.max(0, Number(f29DiciembrePrevio && f29DiciembrePrevio.remanenteSiguienteUtm) || 0);

        const remPesosFinal = (remanenteCreditoFiscalInicial !== null && remanenteCreditoFiscalInicial !== undefined && remanenteCreditoFiscalInicial !== '')
            ? Math.max(0, Math.round(Number(remanenteCreditoFiscalInicial) || 0))
            : prevRemPesos;
        const utmVal = Math.max(0, Math.round(Number(utmApertura) || 0));
        const remUtmFinal = (remanenteInicialUtm !== null && remanenteInicialUtm !== undefined && remanenteInicialUtm !== '')
            ? Math.max(0, Number(Number(remanenteInicialUtm).toFixed(4)) || 0)
            : (prevRemUtm > 0 ? Number(prevRemUtm.toFixed(4)) : (utmVal > 0 && remPesosFinal > 0 ? Number((remPesosFinal / utmVal).toFixed(4)) : 0));

        const rawPpm = (tasaPPM !== null && tasaPPM !== undefined && tasaPPM !== '')
            ? Number(tasaPPM)
            : Number((cliente && (cliente.tasaPPM ?? cliente.tasaPpm)) ?? 0.0025);
        const normalizedPpm = Number.isFinite(rawPpm) && rawPpm >= 0
            ? (rawPpm > 1 ? Number((rawPpm / 100).toFixed(6)) : Number(rawPpm.toFixed(6)))
            : 0.0025;

        const rawHonRate = (tasaRetencionHonorarios !== null && tasaRetencionHonorarios !== undefined && tasaRetencionHonorarios !== '')
            ? Number(tasaRetencionHonorarios)
            : getStatutoryHonorariosRate(year);
        const normalizedHonRate = Number.isFinite(rawHonRate) && rawHonRate >= 0
            ? (rawHonRate > 1 ? Number((rawHonRate / 100).toFixed(6)) : Number(rawHonRate.toFixed(6)))
            : getStatutoryHonorariosRate(year);

        const saldos = saldosIniciales && typeof saldosIniciales === 'object' ? saldosIniciales : {};
        const normalizedSaldos = {
            banco: Math.round(Number(saldos.banco) || 0),
            clientesPorCobrar: Math.max(0, Math.round(Number(saldos.clientesPorCobrar) || 0)),
            proveedoresPorPagar: Math.max(0, Math.round(Number(saldos.proveedoresPorPagar) || 0)),
            perdidaTributariaArrastre: Math.max(0, Math.round(Number(saldos.perdidaTributariaArrastre) || 0))
        };

        const ahora = new Date().toISOString();
        const cleanUser = String(usuario || 'contador').trim();
        const isUpdate = Boolean(ejercicioExistente);
        const regFinal = String(regimenTributario || (cliente && (cliente.regimenTributario || cliente.REGIMEN_TRIBUTARIO)) || 'PRO_PYME_GENERAL').trim();

        const record = {
            anio: year,
            anioTributario: year + 1,
            clienteId,
            clienteRut,
            estado: 'ABIERTO',
            regimenTributario: regFinal,
            tasaPPM: normalizedPpm,
            tasaRetencionHonorarios: normalizedHonRate,
            utmApertura: utmVal,
            origenParametrosLegales: vigenciaAnual.origenParametros,
            parametrosLegalesConfirmados: vigenciaAnual.parametrosConfirmadosEnFirestore,
            confirmadoConParametrosPorDefecto: Boolean(vigenciaAnual.requiereConfirmacionExplicita && confirmarParametrosPorDefecto),
            remanenteCreditoFiscalInicial: remPesosFinal,
            remanenteInicialUtm: remUtmFinal,
            origenRemanente: (remanenteCreditoFiscalInicial !== null && remanenteCreditoFiscalInicial !== undefined && remanenteCreditoFiscalInicial !== '')
                ? 'manual_apertura'
                : (f29DiciembrePrevio ? `arrastre_${year - 1}-12` : 'sin_remanente_previo'),
            saldosIniciales: normalizedSaldos,
            abiertoPor: ejercicioExistente?.abiertoPor || cleanUser,
            abiertoEn: ejercicioExistente?.abiertoEn || ahora,
            actualizadoPor: cleanUser,
            actualizadoEn: ahora,
            ultimoMotivo: cleanMotivo || (isUpdate ? 'Actualización de apertura de ejercicio.' : `Apertura de ejercicio comercial ${year}.`)
        };

        const auditEntry = {
            accion: isUpdate ? 'ACTUALIZACION_APERTURA_EJERCICIO' : 'APERTURA_EJERCICIO',
            periodo: `${year}-01`,
            anio: year,
            clienteRut,
            usuario: cleanUser,
            fecha: ahora,
            motivo: record.ultimoMotivo,
            origenParametrosLegales: vigenciaAnual.origenParametros,
            remanenteCreditoFiscalInicial: remPesosFinal
        };

        return {
            success: true,
            value: {
                record,
                vigenciaAnual,
                auditEntry
            }
        };
    }

    return {
        DEFAULT_IMPUESTO_UNICO_TRAMOS,
        DEFAULT_TASAS_AFP,
        DEFAULT_TOPES_UF_BY_YEAR,
        DEFAULT_TOPE_CESANTIA_UF_BY_YEAR,
        DEFAULT_SUELDO_MINIMO_BY_YEAR,
        DEFAULT_ASIGNACION_FAMILIAR_TRAMOS,
        STATUTORY_HONORARIOS_RATES,
        PERIOD_REOPEN_SUGGESTIONS,
        normalizeYear,
        cloneDefaultTramos,
        normalizeImpuestoUnicoTramos,
        getDefaultLegalParameters,
        normalizeLegalParameters,
        validateLegalParametersPayload,
        calculateImpuestoUnico,
        calculateAsignacionFamiliar,
        buildVigenciaBadgeText,
        getStatutoryHonorariosRate,
        evaluateFiscalYearParametersStatus,
        buildFiscalYearOpeningPlan
    };
}));
