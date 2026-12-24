/**
 * @module indicadoresEngine
 * @description Servicio de indicadores económicos chilenos (UF y UTM) con caché/TTL diferenciado,
 *              preservación de snapshots históricos, fallback seguro y respaldo manual auditado.
 *
 * Reglas de negocio y TTL:
 * - **UF (refresco diario):** reutiliza `indicadoresEconomicos/actual` si `fechaConsultaUf === YYYY-MM-DD`
 *   y `uf > 0`. Solo consulta la fuente externa si cambió el día o falta el dato.
 * - **UTM (refresco mensual):** reutiliza `indicadoresEconomicos/actual` si `periodoUtm === YYYY-MM`
 *   y `utm > 0`. Solo consulta la fuente externa si cambió el mes o falta el dato.
 * - **Preservación de históricos:** al consultar un período pasado (`periodo < YYYY-MM` actual),
 *   busca el snapshot histórico en `indicadoresEconomicos/{YYYY-MM-DD}` correspondiente a ese período
 *   para evitar recalcular meses pasados o cerrados con valores de hoy, y NUNCA modifica snapshots pasados.
 * - **Fallback seguro:** ante fallo de red, timeout o dato inválido (`<= 0`, `NaN`, `null`),
 *   NUNCA sobrescribe `actual` con `null`/`0` ni parciales; conserva el último valor válido y devuelve
 *   `pendienteConfirmacionManual: true` + `aviso: "Indicador pendiente de confirmación manual"`.
 * - **Precedencia manual:** un ingreso manual para el día/mes vigente prevalece sobre el refresco
 *   automático hasta el siguiente ciclo, salvo que el contador solicite explícitamente `forceSync: true`.
 *
 * Efectos secundarios: Solo lee/escribe en `indicadoresEconomicos/actual` y `indicadoresEconomicos/{YYYY-MM-DD}`
 * a través del adaptador `store` inyectado; nunca toca colecciones `clientes/*`.
 */

'use strict';

const MANUAL_CONFIRMATION_WARNING = 'Indicador pendiente de confirmación manual';
const DEFAULT_FETCH_TIMEOUT_MS = 3500;
const DEFAULT_RETRY_DELAY_MS = 200;
const DEFAULT_RETRIES_PER_SOURCE = 1;

function getChileDateParts(now = new Date()) {
    const date = now instanceof Date ? now : new Date(now);
    try {
        const fmt = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'America/Santiago',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
        });
        const formatted = fmt.format(date); // YYYY-MM-DD
        if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
            return {
                fechaHoy: formatted,
                periodoMes: formatted.slice(0, 7),
                nowIso: date.toISOString()
            };
        }
    } catch (_) { /* fallback ISO */ }

    const iso = date.toISOString();
    return {
        fechaHoy: iso.slice(0, 10),
        periodoMes: iso.slice(0, 7),
        nowIso: iso
    };
}

function isValidIndicatorValue(value) {
    if (value === null || value === undefined || value === '') return false;
    const num = Number(value);
    return Number.isFinite(num) && num > 0 && num < 1e9;
}

function roundIndicator(value) {
    return Math.round(Number(value) * 100) / 100;
}

function extractDateFromTimestamp(ts) {
    if (!ts) return '';
    if (typeof ts === 'string') {
        const m = ts.match(/^(\d{4}-\d{2}-\d{2})/);
        return m ? m[1] : '';
    }
    if (typeof ts.toDate === 'function') {
        return getChileDateParts(ts.toDate()).fechaHoy;
    }
    if (typeof ts._seconds === 'number') {
        return getChileDateParts(new Date(ts._seconds * 1000)).fechaHoy;
    }
    if (ts instanceof Date && !Number.isNaN(ts.getTime())) {
        return getChileDateParts(ts).fechaHoy;
    }
    return '';
}

function normalizeStoredIndicators(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const uf = isValidIndicatorValue(raw.uf) ? roundIndicator(raw.uf) : null;
    const utm = isValidIndicatorValue(raw.utm) ? roundIndicator(raw.utm) : null;
    const fallbackDate = extractDateFromTimestamp(raw.fechaConsulta || raw.fechaActualizacion);
    const fechaConsultaUf = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.fechaConsultaUf || ''))
        ? String(raw.fechaConsultaUf)
        : fallbackDate;
    const periodoUtm = /^\d{4}-\d{2}$/.test(String(raw.periodoUtm || ''))
        ? String(raw.periodoUtm)
        : (fechaConsultaUf ? fechaConsultaUf.slice(0, 7) : '');

    const origen = raw.origen === 'manual' ? 'manual' : 'automatico';
    const origenUf = raw.origenUf || origen;
    const origenUtm = raw.origenUtm || origen;

    return {
        uf,
        utm,
        fechaConsultaUf,
        periodoUtm,
        origen,
        origenUf,
        origenUtm,
        actualizadoPor: raw.actualizadoPor || null,
        fechaActualizacion: raw.fechaActualizacion || (fallbackDate ? `${fallbackDate}T00:00:00.000Z` : null),
        motivo: raw.motivo || ''
    };
}

/**
 * Clasifica fallos de red/HTTP/parseo en un código redactado seguro para logs del servidor
 * (nunca expone tokens, cabeceras, trazas ni detalles crudos al cliente).
 */
function classifyFetchFailureReason(err) {
    if (!err) return 'network_error';
    if (typeof err.reasonCode === 'string' && err.reasonCode) return err.reasonCode;
    const name = String(err.name || '');
    const msg = String(err.message || '');
    if (name === 'AbortError' || name === 'TimeoutError' || /timeout|aborted/i.test(msg)) {
        return 'timeout';
    }
    const httpMatch = msg.match(/external_http_(\d{3})/);
    if (httpMatch) return `http_${httpMatch[1]}`;
    if (/parse|json|unexpected token|invalid_payload/i.test(msg)) return 'parse_error';
    if (/invalid_range/i.test(msg)) return 'invalid_range';
    return 'network_error';
}

function sleepMs(ms) {
    if (!ms || ms <= 0) return Promise.resolve();
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Proveedores públicos de indicadores de Chile ordenados por confiabilidad y latencia:
 * 1. findic.cl (primaria)
 * 2. api.boostr.cl (alterna)
 * 3. mindicador.cl (respaldo terciario)
 */
const DEFAULT_INDICATOR_SOURCES = [
    {
        name: 'findic.cl',
        buildUrl: (code) => `https://findic.cl/api/${encodeURIComponent(code)}`,
        parseValue: (json) => {
            const serie = Array.isArray(json && json.serie) ? json.serie : [];
            return serie.length > 0 ? serie[0].valor : null;
        }
    },
    {
        name: 'boostr.cl',
        buildUrl: (code) => `https://api.boostr.cl/economy/indicator/${encodeURIComponent(code)}.json`,
        parseValue: (json) => (json && json.data ? json.data.value : null)
    },
    {
        name: 'mindicador.cl',
        buildUrl: (code) => `https://mindicador.cl/api/${encodeURIComponent(code)}`,
        parseValue: (json) => {
            const serie = Array.isArray(json && json.serie) ? json.serie : [];
            return serie.length > 0 ? serie[0].valor : null;
        }
    }
];

async function fetchFromSingleSource(source, indicatorCode, { timeoutMs = DEFAULT_FETCH_TIMEOUT_MS, fetchImpl = fetch } = {}) {
    const url = source.buildUrl(indicatorCode);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        const res = await fetchImpl(url, {
            method: 'GET',
            headers: {
                Accept: 'application/json',
                'User-Agent': 'SVContabilidades/1.0'
            },
            signal: controller ? controller.signal : undefined
        });
        if (!res.ok) {
            const err = new Error(`external_http_${res.status}`);
            err.reasonCode = `http_${res.status}`;
            err.retryable = res.status >= 500 || res.status === 429;
            throw err;
        }

        let json;
        try {
            json = await res.json();
        } catch (_) {
            const err = new Error('external_parse_error');
            err.reasonCode = 'parse_error';
            err.retryable = false;
            throw err;
        }

        const rawValue = source.parseValue(json);
        if (rawValue === null || rawValue === undefined || rawValue === '') {
            const err = new Error('external_invalid_payload');
            err.reasonCode = 'parse_error';
            err.retryable = false;
            throw err;
        }
        if (!isValidIndicatorValue(rawValue)) {
            const err = new Error('external_invalid_range');
            err.reasonCode = 'invalid_range';
            err.retryable = false;
            throw err;
        }
        return roundIndicator(rawValue);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

/**
 * Consulta un indicador intentando reintento corto y failover automático entre fuentes alternas.
 * Registra en log del servidor el motivo redactado de cada fallo sin exponer detalles crudos al cliente.
 */
async function fetchIndicatorWithFailover(indicatorCode, {
    sources = DEFAULT_INDICATOR_SOURCES,
    timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    retriesPerSource = DEFAULT_RETRIES_PER_SOURCE,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
    fetchImpl = fetch,
    logger = console
} = {}) {
    const attempts = [];
    const codeUpper = String(indicatorCode || '').toUpperCase();

    for (const source of sources) {
        const maxAttempts = 1 + Math.max(0, Number(retriesPerSource) || 0);
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                const value = await fetchFromSingleSource(source, indicatorCode, { timeoutMs, fetchImpl });
                return { value, source: source.name, attempts };
            } catch (err) {
                const reason = classifyFetchFailureReason(err);
                attempts.push({ source: source.name, attempt, reason });
                if (logger && typeof logger.warn === 'function') {
                    logger.warn(`[indicadores] ${codeUpper} fallo en fuente=${source.name} intento=${attempt}/${maxAttempts} motivo=${reason}`);
                }
                const canRetry = err && err.retryable !== false && reason !== 'parse_error' && reason !== 'invalid_range';
                if (canRetry && attempt < maxAttempts) {
                    await sleepMs(retryDelayMs);
                } else {
                    break;
                }
            }
        }
    }

    const finalErr = new Error('all_sources_failed');
    finalErr.reasonCode = attempts.length ? attempts[attempts.length - 1].reason : 'network_error';
    finalErr.attempts = attempts;
    throw finalErr;
}

function createDefaultExternalFetcher(options = {}) {
    const opts = typeof options === 'number' ? { timeoutMs: options } : (options || {});
    return {
        fetchUf: async () => (await fetchIndicatorWithFailover('uf', opts)).value,
        fetchUtm: async () => (await fetchIndicatorWithFailover('utm', opts)).value
    };
}

/**
 * Crea un adaptador de almacenamiento sobre Firestore (`indicadoresEconomicos`).
 * Nunca escribe en colecciones de clientes.
 */
function createFirestoreIndicatorStore(db) {
    const col = db.collection('indicadoresEconomicos');
    return {
        async getActual() {
            const snap = await col.doc('actual').get();
            return snap.exists ? snap.data() : null;
        },
        async getByDate(fecha) {
            const snap = await col.doc(fecha).get();
            return snap.exists ? snap.data() : null;
        },
        async listHistoricalSnapshots() {
            const snap = await col.get();
            return snap.docs
                .filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d.id))
                .map(d => ({ id: d.id, ...d.data() }))
                .sort((a, b) => b.id.localeCompare(a.id));
        },
        async setActual(data) {
            await col.doc('actual').set(data, { merge: false });
        },
        async setSnapshot(fecha, data) {
            await col.doc(fecha).set(data, { merge: false });
        }
    };
}

/**
 * Busca el snapshot histórico más cercano dentro del período `YYYY-MM` solicitado
 * sin disparar refresco automático ni alterar snapshots pasados.
 */
async function resolveHistoricalPeriodIndicators({ store, periodoSolicitado, actualNormalizado }) {
    const snapshots = typeof store.listHistoricalSnapshots === 'function'
        ? await store.listHistoricalSnapshots()
        : [];

    const exactPeriod = snapshots.filter(s => String(s.id || '').startsWith(`${periodoSolicitado}-`));
    if (exactPeriod.length > 0) {
        const chosen = exactPeriod[0]; // orden descendente: último snapshot del mes
        const norm = normalizeStoredIndicators(chosen);
        return {
            uf: norm.uf,
            utm: norm.utm,
            fechaConsultaUf: norm.fechaConsultaUf || chosen.id,
            periodoUtm: norm.periodoUtm || periodoSolicitado,
            origen: norm.origen,
            origenUf: norm.origenUf,
            origenUtm: norm.origenUtm,
            actualizadoPor: norm.actualizadoPor,
            fechaActualizacion: norm.fechaActualizacion,
            motivo: norm.motivo,
            esHistorico: true,
            snapshotId: chosen.id,
            pendienteConfirmacionManual: !(isValidIndicatorValue(norm.uf) && isValidIndicatorValue(norm.utm)),
            aviso: (isValidIndicatorValue(norm.uf) && isValidIndicatorValue(norm.utm)) ? null : MANUAL_CONFIRMATION_WARNING,
            refreshed: { uf: false, utm: false }
        };
    }

    // Sin snapshot específico de ese mes pasado -> usa último valor válido conocido con aviso de confirmación manual
    const fallbackUf = actualNormalizado && isValidIndicatorValue(actualNormalizado.uf) ? actualNormalizado.uf : null;
    const fallbackUtm = actualNormalizado && isValidIndicatorValue(actualNormalizado.utm) ? actualNormalizado.utm : null;
    return {
        uf: fallbackUf,
        utm: fallbackUtm,
        fechaConsultaUf: actualNormalizado ? actualNormalizado.fechaConsultaUf : '',
        periodoUtm: actualNormalizado ? actualNormalizado.periodoUtm : '',
        origen: actualNormalizado ? actualNormalizado.origen : 'automatico',
        origenUf: actualNormalizado ? actualNormalizado.origenUf : 'automatico',
        origenUtm: actualNormalizado ? actualNormalizado.origenUtm : 'automatico',
        actualizadoPor: actualNormalizado ? actualNormalizado.actualizadoPor : null,
        fechaActualizacion: actualNormalizado ? actualNormalizado.fechaActualizacion : null,
        motivo: actualNormalizado ? actualNormalizado.motivo : '',
        esHistorico: true,
        snapshotId: null,
        pendienteConfirmacionManual: true,
        aviso: MANUAL_CONFIRMATION_WARNING,
        refreshed: { uf: false, utm: false }
    };
}

/**
 * Resuelve UF y UTM vigentes aplicando TTL diferenciado (UF diario, UTM mensual),
 * precedencia manual y fallback seguro ante errores externos.
 */
async function resolveIndicators({
    store,
    fetchExternal = createDefaultExternalFetcher(),
    now = new Date(),
    forceSync = false,
    periodoSolicitado = null,
    logger = console
} = {}) {
    if (!store) {
        throw new Error('Indicator store es obligatorio.');
    }

    const { fechaHoy, periodoMes, nowIso } = getChileDateParts(now);
    const rawActual = await store.getActual();
    const current = normalizeStoredIndicators(rawActual);

    // 1. Si se solicita explícitamente un período PASADO (< mes actual), preservar históricos sin sobrescribir
    const periodoReq = /^\d{4}-\d{2}$/.test(String(periodoSolicitado || '').trim())
        ? String(periodoSolicitado).trim()
        : null;

    if (periodoReq && periodoReq < periodoMes && !forceSync) {
        return resolveHistoricalPeriodIndicators({
            store,
            periodoSolicitado: periodoReq,
            actualNormalizado: current
        });
    }

    // 2. Evaluar caché/TTL diferenciado y precedencia manual
    const ufValidToday = Boolean(current && isValidIndicatorValue(current.uf) && current.fechaConsultaUf === fechaHoy);
    const utmValidThisMonth = Boolean(current && isValidIndicatorValue(current.utm) && current.periodoUtm === periodoMes);

    const ufManualLocksToday = Boolean(!forceSync && current && current.origenUf === 'manual' && current.fechaConsultaUf === fechaHoy && isValidIndicatorValue(current.uf));
    const utmManualLocksMonth = Boolean(!forceSync && current && current.origenUtm === 'manual' && current.periodoUtm === periodoMes && isValidIndicatorValue(current.utm));

    const needsUfRefresh = forceSync || (!ufValidToday && !ufManualLocksToday);
    const needsUtmRefresh = forceSync || (!utmValidThisMonth && !utmManualLocksMonth);

    let nextUf = current ? current.uf : null;
    let nextUtm = current ? current.utm : null;
    let nextFechaUf = current ? current.fechaConsultaUf : '';
    let nextPeriodoUtm = current ? current.periodoUtm : '';
    let nextOrigenUf = current ? current.origenUf : 'automatico';
    let nextOrigenUtm = current ? current.origenUtm : 'automatico';
    let refreshedUf = false;
    let refreshedUtm = false;
    let externalFailed = false;

    // 3 y 4. Refrescar UF (diario) y UTM (mensual) en paralelo si corresponden
    const [ufOutcome, utmOutcome] = await Promise.all([
        needsUfRefresh
            ? Promise.resolve()
                .then(() => fetchExternal.fetchUf(fechaHoy))
                .then(val => ({ ok: isValidIndicatorValue(val), val, reason: isValidIndicatorValue(val) ? null : 'invalid_range' }))
                .catch(err => ({ ok: false, val: null, reason: classifyFetchFailureReason(err) }))
            : Promise.resolve({ skipped: true }),
        needsUtmRefresh
            ? Promise.resolve()
                .then(() => fetchExternal.fetchUtm(periodoMes))
                .then(val => ({ ok: isValidIndicatorValue(val), val, reason: isValidIndicatorValue(val) ? null : 'invalid_range' }))
                .catch(err => ({ ok: false, val: null, reason: classifyFetchFailureReason(err) }))
            : Promise.resolve({ skipped: true })
    ]);

    if (!ufOutcome.skipped) {
        if (ufOutcome.ok) {
            nextUf = roundIndicator(ufOutcome.val);
            nextFechaUf = fechaHoy;
            nextOrigenUf = 'automatico';
            refreshedUf = true;
        } else {
            externalFailed = true;
            if (logger && typeof logger.warn === 'function') {
                logger.warn(`[indicadores] UF no pudo sincronizarse (motivo=${ufOutcome.reason}). Se conserva último valor válido.`);
            }
        }
    }

    if (!utmOutcome.skipped) {
        if (utmOutcome.ok) {
            nextUtm = roundIndicator(utmOutcome.val);
            nextPeriodoUtm = periodoMes;
            nextOrigenUtm = 'automatico';
            refreshedUtm = true;
        } else {
            externalFailed = true;
            if (logger && typeof logger.warn === 'function') {
                logger.warn(`[indicadores] UTM no pudo sincronizarse (motivo=${utmOutcome.reason}). Se conserva último valor válido.`);
            }
        }
    }

    // 5. Fallback seguro: NUNCA sobrescribir actual con null/0 o datos parciales si hubo fallo
    const bothValid = isValidIndicatorValue(nextUf) && isValidIndicatorValue(nextUtm);
    const origenConsolidado = (nextOrigenUf === 'manual' || nextOrigenUtm === 'manual') && !forceSync
        ? 'manual'
        : 'automatico';

    if ((refreshedUf || refreshedUtm) && bothValid) {
        const recordToPersist = {
            uf: nextUf,
            utm: nextUtm,
            fechaConsultaUf: nextFechaUf || fechaHoy,
            periodoUtm: nextPeriodoUtm || periodoMes,
            origen: origenConsolidado,
            origenUf: nextOrigenUf,
            origenUtm: nextOrigenUtm,
            actualizadoPor: origenConsolidado === 'manual' ? (current && current.actualizadoPor) : 'sistema',
            fechaActualizacion: nowIso,
            motivo: origenConsolidado === 'manual' ? (current && current.motivo || '') : ''
        };
        await store.setActual(recordToPersist);
        await store.setSnapshot(fechaHoy, recordToPersist);

        return {
            ...recordToPersist,
            esHistorico: false,
            snapshotId: fechaHoy,
            pendienteConfirmacionManual: externalFailed,
            aviso: externalFailed ? MANUAL_CONFIRMATION_WARNING : null,
            refreshed: { uf: refreshedUf, utm: refreshedUtm }
        };
    }

    // Si falló la consulta externa o no hubo cambios que persistir: mantener el último valor válido conocido
    const pendienteConfirmacionManual = externalFailed || !bothValid;
    return {
        uf: current ? current.uf : null,
        utm: current ? current.utm : null,
        fechaConsultaUf: current ? current.fechaConsultaUf : '',
        periodoUtm: current ? current.periodoUtm : '',
        origen: current ? current.origen : 'automatico',
        origenUf: current ? current.origenUf : 'automatico',
        origenUtm: current ? current.origenUtm : 'automatico',
        actualizadoPor: current ? current.actualizadoPor : null,
        fechaActualizacion: current ? current.fechaActualizacion : null,
        motivo: current ? current.motivo : '',
        esHistorico: false,
        snapshotId: current ? current.fechaConsultaUf || null : null,
        pendienteConfirmacionManual,
        aviso: pendienteConfirmacionManual ? MANUAL_CONFIRMATION_WARNING : null,
        refreshed: { uf: false, utm: false }
    };
}

/**
 * Registra o corrige manualmente UF y/o UTM con auditoría.
 * - Para la fecha/mes vigente: actualiza `actual` + snapshot `{fecha}` y bloquea sobrescritura automática en el ciclo vigente.
 * - Para una fecha/período pasado: escribe solo el snapshot histórico `{fecha}` sin alterar `actual`.
 */
async function saveManualIndicators({
    store,
    uf,
    utm,
    fecha,
    periodo,
    motivo = '',
    usuario = 'contador',
    now = new Date()
} = {}) {
    if (!store) {
        return { success: false, status: 500, error: 'Servicio de indicadores no disponible.' };
    }

    const hasUfInput = uf !== undefined && uf !== null && String(uf).trim() !== '';
    const hasUtmInput = utm !== undefined && utm !== null && String(utm).trim() !== '';

    if (!hasUfInput && !hasUtmInput) {
        return { success: false, status: 422, error: 'Debes ingresar al menos un valor válido de UF o UTM.' };
    }
    if (hasUfInput && !isValidIndicatorValue(uf)) {
        return { success: false, status: 422, error: 'El valor de UF debe ser un número positivo válido.' };
    }
    if (hasUtmInput && !isValidIndicatorValue(utm)) {
        return { success: false, status: 422, error: 'El valor de UTM debe ser un número positivo válido.' };
    }

    const { fechaHoy, periodoMes, nowIso } = getChileDateParts(now);

    let fechaAplicacion = fechaHoy;
    if (fecha && /^\d{4}-\d{2}-\d{2}$/.test(String(fecha).trim())) {
        fechaAplicacion = String(fecha).trim();
    } else if (periodo && /^\d{4}-\d{2}$/.test(String(periodo).trim())) {
        const p = String(periodo).trim();
        fechaAplicacion = p === periodoMes ? fechaHoy : `${p}-01`;
    }

    const periodoAplicacion = (periodo && /^\d{4}-\d{2}$/.test(String(periodo).trim()))
        ? String(periodo).trim()
        : fechaAplicacion.slice(0, 7);

    const rawActual = await store.getActual();
    const current = normalizeStoredIndicators(rawActual) || {};

    const cleanUsuario = String(usuario || 'contador').trim();
    const cleanMotivo = String(motivo || '').trim();
    const isPastPeriod = periodoAplicacion < periodoMes;

    if (isPastPeriod) {
        const existingSnap = normalizeStoredIndicators(await store.getByDate(fechaAplicacion)) || {};
        const finalUf = hasUfInput ? roundIndicator(uf) : (existingSnap.uf ?? current.uf);
        const finalUtm = hasUtmInput ? roundIndicator(utm) : (existingSnap.utm ?? current.utm);
        if (!isValidIndicatorValue(finalUf) || !isValidIndicatorValue(finalUtm)) {
            return { success: false, status: 422, error: 'Para registrar un snapshot histórico se requieren valores válidos de UF y UTM.' };
        }
        const historicalRecord = {
            uf: finalUf,
            utm: finalUtm,
            fechaConsultaUf: fechaAplicacion,
            periodoUtm: periodoAplicacion,
            origen: 'manual',
            origenUf: hasUfInput ? 'manual' : (existingSnap.origenUf || 'automatico'),
            origenUtm: hasUtmInput ? 'manual' : (existingSnap.origenUtm || 'automatico'),
            actualizadoPor: cleanUsuario,
            fechaActualizacion: nowIso,
            motivo: cleanMotivo
        };
        await store.setSnapshot(fechaAplicacion, historicalRecord);
        return {
            success: true,
            esHistorico: true,
            snapshotId: fechaAplicacion,
            data: { ...historicalRecord, pendienteConfirmacionManual: false, aviso: null },
            message: `Indicadores históricos guardados manualmente para ${fechaAplicacion} (sin alterar el indicador vigente).`
        };
    }

    const finalUf = hasUfInput ? roundIndicator(uf) : current.uf;
    const finalUtm = hasUtmInput ? roundIndicator(utm) : current.utm;
    if (!isValidIndicatorValue(finalUf) || !isValidIndicatorValue(finalUtm)) {
        return { success: false, status: 422, error: 'Debes contar con valores positivos válidos tanto para UF como para UTM.' };
    }

    const updatedRecord = {
        uf: finalUf,
        utm: finalUtm,
        fechaConsultaUf: hasUfInput ? fechaAplicacion : (current.fechaConsultaUf || fechaAplicacion),
        periodoUtm: hasUtmInput ? periodoAplicacion : (current.periodoUtm || periodoAplicacion),
        origen: 'manual',
        origenUf: hasUfInput ? 'manual' : (current.origenUf || 'automatico'),
        origenUtm: hasUtmInput ? 'manual' : (current.origenUtm || 'automatico'),
        actualizadoPor: cleanUsuario,
        fechaActualizacion: nowIso,
        motivo: cleanMotivo
    };

    await store.setActual(updatedRecord);
    await store.setSnapshot(fechaAplicacion, updatedRecord);

    return {
        success: true,
        esHistorico: false,
        snapshotId: fechaAplicacion,
        data: { ...updatedRecord, pendienteConfirmacionManual: false, aviso: null },
        message: `Indicadores actualizados manualmente (${fechaAplicacion} / ${periodoAplicacion}).`
    };
}

module.exports = {
    MANUAL_CONFIRMATION_WARNING,
    DEFAULT_INDICATOR_SOURCES,
    classifyFetchFailureReason,
    getChileDateParts,
    isValidIndicatorValue,
    normalizeStoredIndicators,
    fetchIndicatorWithFailover,
    createDefaultExternalFetcher,
    createFirestoreIndicatorStore,
    resolveIndicators,
    saveManualIndicators
};
