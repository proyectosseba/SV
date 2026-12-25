/**
 * @module periodLock
 * @description Control interno de cierre/reapertura formal de períodos contables y tributarios (`ABIERTO` / `CERRADO`),
 *              y sanitización de declaraciones F29 expuestas al Portal Cliente.
 *
 * Entradas y salidas:
 * - `assertPeriodEditable(periodRecord, periodo)` -> `{ allowed: true }` o `{ allowed: false, status: 423, error }`.
 * - `buildPeriodClosePatch` / `buildPeriodReopenPatch` -> genera patch de estado + registro inmutable `auditEntry`.
 * - `sanitizeClientF29List(rawDocs)` -> filtra exclusivamente estados `revisado`, `declarado` o `pagado`.
 *
 * Reglas de control interno y seguridad:
 * - Todo período `CERRADO` bloquea mutaciones de DTEs, asientos, conciliaciones, F29 y Honorarios con HTTP 423 (Locked).
 * - La reapertura exige rol contador y un motivo obligatorio (>= 5 caracteres) persistido en `auditoriaPeriodos`
 *   (usuario, fecha ISO, período y motivo) para trazabilidad de auditoría.
 * - El Portal Cliente nunca recibe borradores F29 ni campos de back-office (`propuestaSii`, `contrasteDiferencias`,
 *   ni notas/observaciones internas del contador).
 *
 * Efectos secundarios: Ninguno (las escrituras en Firestore `clientes/{id}/periodos` y `auditoriaPeriodos` ocurren en `server.js`).
 */
const accounting = require('./accountingDomain');

const PERIOD_STATE_OPEN = 'ABIERTO';
const PERIOD_STATE_CLOSED = 'CERRADO';
const PERIOD_STATE_DECLARED = 'DECLARADO';
const CLIENT_VISIBLE_F29_STATES = ['revisado', 'declarado', 'pagado'];

function normalizePeriodState(value) {
    const raw = String(value || PERIOD_STATE_OPEN).trim().toUpperCase();
    if (raw === PERIOD_STATE_DECLARED) return PERIOD_STATE_DECLARED;
    if (raw === PERIOD_STATE_CLOSED) return PERIOD_STATE_CLOSED;
    return PERIOD_STATE_OPEN;
}

function assertPeriodEditable(periodRecord, periodo) {
    const periodoNorm = accounting.normalizePeriodo(periodo);
    if (!periodRecord) return { allowed: true, periodo: periodoNorm, estado: PERIOD_STATE_OPEN };
    const estado = normalizePeriodState(periodRecord.estado);
    if (estado === PERIOD_STATE_CLOSED || estado === PERIOD_STATE_DECLARED) {
        return {
            allowed: false,
            status: 423,
            periodo: periodoNorm,
            estado,
            error: `El período ${periodoNorm} está ${estado}. Para realizar cambios retroactivos en DTEs, honorarios o liquidaciones, un contador debe reabrirlo explícitamente registrando un motivo de auditoría.`
        };
    }
    return { allowed: true, periodo: periodoNorm, estado };
}

function buildPeriodDeclaredPatch({ periodo, usuario, folioSii = '', remanenteSiguiente = 0, remanenteSiguienteUtm = 0, motivo = '' } = {}) {
    const periodoNorm = accounting.normalizePeriodo(periodo);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodoNorm)) {
        return { success: false, error: 'El período debe usar formato YYYY-MM.' };
    }
    const ahora = new Date().toISOString();
    const cleanUser = String(usuario || 'contador').trim();
    const cleanFolio = String(folioSii || '').trim();
    const cleanMotivo = String(motivo || '').trim()
        || `F29 declarado${cleanFolio ? ` (Folio SII ${cleanFolio})` : ''}. Período bloqueado contra ediciones retroactivas.`;
    const auditEntry = {
        accion: 'DECLARACION_F29',
        periodo: periodoNorm,
        usuario: cleanUser,
        fecha: ahora,
        folioSii: cleanFolio,
        motivo: cleanMotivo
    };
    return {
        success: true,
        value: {
            periodo: periodoNorm,
            estado: PERIOD_STATE_DECLARED,
            declaradoPor: cleanUser,
            declaradoEn: ahora,
            folioSii: cleanFolio,
            remanenteSiguiente: Math.max(0, Math.round(Number(remanenteSiguiente) || 0)),
            remanenteSiguienteUtm: Math.max(0, Number(remanenteSiguienteUtm) || 0),
            ultimoMotivo: cleanMotivo,
            auditEntry
        }
    };
}

function buildPeriodClosePatch({ periodo, usuario, motivo = '' } = {}) {
    const periodoNorm = accounting.normalizePeriodo(periodo);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodoNorm)) {
        return { success: false, error: 'El período debe usar formato YYYY-MM.' };
    }
    const ahora = new Date().toISOString();
    const cleanUser = String(usuario || 'contador').trim();
    const cleanMotivo = String(motivo || '').trim() || 'Cierre mensual de período contable y tributario.';
    const auditEntry = {
        accion: 'CIERRE',
        periodo: periodoNorm,
        usuario: cleanUser,
        fecha: ahora,
        motivo: cleanMotivo
    };
    return {
        success: true,
        value: {
            periodo: periodoNorm,
            estado: PERIOD_STATE_CLOSED,
            cerradoPor: cleanUser,
            cerradoEn: ahora,
            ultimoMotivo: cleanMotivo,
            auditEntry
        }
    };
}

function buildPeriodReopenPatch({ periodo, usuario, motivo } = {}) {
    const periodoNorm = accounting.normalizePeriodo(periodo);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodoNorm)) {
        return { success: false, error: 'El período debe usar formato YYYY-MM.' };
    }
    const cleanMotivo = String(motivo || '').trim();
    if (cleanMotivo.length < 5) {
        return {
            success: false,
            error: 'Debes indicar un motivo obligatorio (mínimo 5 caracteres) para reabrir un período cerrado.'
        };
    }
    const ahora = new Date().toISOString();
    const cleanUser = String(usuario || 'contador').trim();
    const auditEntry = {
        accion: 'REAPERTURA',
        periodo: periodoNorm,
        usuario: cleanUser,
        fecha: ahora,
        motivo: cleanMotivo
    };
    return {
        success: true,
        value: {
            periodo: periodoNorm,
            estado: PERIOD_STATE_OPEN,
            reabiertoPor: cleanUser,
            reabiertoEn: ahora,
            ultimoMotivo: cleanMotivo,
            auditEntry
        }
    };
}

function sanitizeClientF29Record(raw = {}) {
    const estado = String(raw.estado || 'borrador').trim().toLowerCase();
    if (!CLIENT_VISIBLE_F29_STATES.includes(estado)) return null;

    return {
        id: raw.id || raw.mesAno,
        mesAno: raw.mesAno || raw.id,
        ventasNetas: Number(raw.ventasNetas) || 0,
        ventasExentas: Number(raw.ventasExentas) || 0,
        comprasNetas: Number(raw.comprasNetas) || 0,
        ivaVentas: Number(raw.ivaVentas) || 0,
        ivaCompras: Number(raw.ivaCompras) || 0,
        remanenteAnterior: Number(raw.remanenteAnterior) || 0,
        ivaAPagar: Number(raw.ivaAPagar) || 0,
        remanenteSiguiente: Number(raw.remanenteSiguiente) || 0,
        ppm: Number(raw.ppm) || 0,
        impuestoUnico: Number(raw.impuestoUnico) || 0,
        retencionHonorarios: Number(raw.retencionHonorarios) || 0,
        totalPagarF29: Number(raw.totalPagarF29) || 0,
        estado,
        folioSii: raw.folioSii || '',
        generadoEn: raw.generadoEn || null
    };
}

function sanitizeClientF29List(records = []) {
    if (!Array.isArray(records)) return [];
    return records.map(sanitizeClientF29Record).filter(Boolean);
}

module.exports = {
    PERIOD_STATE_OPEN,
    PERIOD_STATE_CLOSED,
    PERIOD_STATE_DECLARED,
    CLIENT_VISIBLE_F29_STATES,
    normalizePeriodState,
    assertPeriodEditable,
    buildPeriodClosePatch,
    buildPeriodDeclaredPatch,
    buildPeriodReopenPatch,
    sanitizeClientF29Record,
    sanitizeClientF29List
};
