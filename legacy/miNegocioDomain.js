'use strict';

const clientDirectory = require('./js/clientDirectory');

const VALID_PAYMENT_STATES = ['pagado', 'pendiente', 'parcial', 'anulado'];
const PERIODO_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function sanitizeText(value, maxLen, fallback = '') {
    if (typeof value !== 'string') return fallback;
    const trimmed = value.trim();
    return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function getCurrentPeriodo(now = new Date()) {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
}

function normalizePeriodo(rawPeriodo, now = new Date()) {
    const clean = String(rawPeriodo || '').trim();
    return PERIODO_REGEX.test(clean) ? clean : getCurrentPeriodo(now);
}

function computeDueDateForPeriod(periodo, diaCobro) {
    const safePeriodo = normalizePeriodo(periodo);
    const [yearStr, monthStr] = safePeriodo.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    const lastDay = new Date(year, month, 0).getDate();
    const parsedDay = Math.round(Number(diaCobro));
    const day = Number.isInteger(parsedDay) && parsedDay >= 1
        ? Math.min(parsedDay, lastDay)
        : Math.min(5, lastDay);
    return `${yearStr}-${monthStr}-${String(day).padStart(2, '0')}`;
}

function resolveClientDisplayName(client) {
    const c = client && typeof client === 'object' ? client : {};
    return sanitizeText(
        c.razonSocial || c.razon_social || c.nombre || c.empresa || c.emailContacto || c.rut || c.id || 'Cliente',
        140,
        'Cliente'
    );
}

function resolveClientRut(client) {
    const c = client && typeof client === 'object' ? client : {};
    const raw = c.rut || c.RUT_EMPRESA || c.rut_empresa || c.id || '';
    const formatted = clientDirectory.formatRut(raw);
    return formatted || String(raw || '').trim();
}

function validatePaymentPayload(payload, clientInfo = {}, now = new Date()) {
    if (!payload || typeof payload !== 'object') {
        return { valid: false, status: 400, error: 'Datos de pago inválidos.' };
    }

    const clienteId = sanitizeText(String(payload.clienteId || clientInfo.id || ''), 120, '');
    if (!clienteId) {
        return { valid: false, status: 400, error: 'Debes seleccionar un cliente.' };
    }

    const rawPeriodo = String(payload.periodo || '').trim();
    if (!PERIODO_REGEX.test(rawPeriodo)) {
        return { valid: false, status: 400, error: 'Período inválido (formato esperado YYYY-MM).' };
    }

    const montoNum = Number(payload.monto);
    if (!Number.isFinite(montoNum) || montoNum <= 0 || montoNum > 50000000) {
        return { valid: false, status: 400, error: 'El monto debe ser un número entero mayor a $0.' };
    }
    const monto = Math.round(montoNum);

    const estado = String(payload.estado || 'pagado').trim().toLowerCase();
    if (!VALID_PAYMENT_STATES.includes(estado)) {
        return { valid: false, status: 400, error: 'Estado de pago inválido (pagado, pendiente, parcial o anulado).' };
    }

    let montoPagado = 0;
    if (estado === 'pagado') {
        montoPagado = monto;
    } else if (estado === 'parcial') {
        const parsedPagado = Number(payload.montoPagado);
        if (!Number.isFinite(parsedPagado) || parsedPagado <= 0 || parsedPagado >= monto) {
            return { valid: false, status: 400, error: 'Para un pago parcial, el monto abonado debe ser mayor a $0 y menor al monto total.' };
        }
        montoPagado = Math.round(parsedPagado);
    }

    const rawVence = String(payload.fechaVencimiento || '').trim();
    if (rawVence && !DATE_REGEX.test(rawVence)) {
        return { valid: false, status: 400, error: 'Fecha de vencimiento inválida (formato YYYY-MM-DD).' };
    }
    const fechaVencimiento = rawVence || computeDueDateForPeriod(rawPeriodo, clientInfo.diaCobro);

    const rawFechaPago = String(payload.fechaPago || '').trim();
    if (rawFechaPago && !DATE_REGEX.test(rawFechaPago)) {
        return { valid: false, status: 400, error: 'Fecha de pago inválida (formato YYYY-MM-DD).' };
    }
    const todayIso = now.toISOString().slice(0, 10);
    const fechaPago = (estado === 'pagado' || estado === 'parcial')
        ? (rawFechaPago || todayIso)
        : (rawFechaPago || '');

    const plan = sanitizeText(
        payload.plan,
        140,
        sanitizeText(clientInfo.planContratado || '', 140, 'Honorarios Mensuales')
    );
    const metodoPago = sanitizeText(
        payload.metodoPago,
        80,
        sanitizeText(clientInfo.metodoPago || '', 80, 'Transferencia bancaria')
    );
    const referencia = sanitizeText(payload.referencia, 120, '');
    const observacion = sanitizeText(payload.observacion, 500, '');

    return {
        valid: true,
        value: {
            clienteId,
            clienteRut: resolveClientRut(clientInfo),
            clienteNombre: resolveClientDisplayName(clientInfo),
            periodo: rawPeriodo,
            plan,
            monto,
            montoPagado,
            saldoPendiente: estado === 'anulado' ? 0 : Math.max(0, monto - montoPagado),
            estado,
            fechaVencimiento,
            fechaPago,
            metodoPago,
            referencia,
            observacion
        }
    };
}

function buildMiNegocioResumen({ periodo, clientes = [], pagos = [], now = new Date() } = {}) {
    const safePeriodo = normalizePeriodo(periodo, now);
    const clientesById = new Map();
    let clientesActivos = 0;
    let clientesPendientesCarpeta = 0;

    const clientesDisponibles = [];
    for (const rawClient of clientes) {
        if (!rawClient || typeof rawClient !== 'object') continue;
        const id = String(rawClient.id || rawClient.rut || '').trim();
        if (!id) continue;
        const opStatus = clientDirectory.normalizeClientOperationalStatus(rawClient);
        if (opStatus.code === 'activo') clientesActivos += 1;
        else if (opStatus.code === 'pendiente_carpeta') clientesPendientesCarpeta += 1;

        const normalizedClient = {
            id,
            rut: resolveClientRut(rawClient),
            razonSocial: resolveClientDisplayName(rawClient),
            planContratado: sanitizeText(rawClient.planContratado || '', 140, ''),
            montoMensualCLP: Math.max(0, Math.round(Number(rawClient.montoMensualCLP) || 0)),
            diaCobro: Number.isInteger(Number(rawClient.diaCobro)) ? Number(rawClient.diaCobro) : 5,
            estadoPlan: sanitizeText(rawClient.estadoPlan || '', 40, 'sin_plan'),
            metodoPago: sanitizeText(rawClient.metodoPago || '', 80, 'Transferencia bancaria'),
            estadoOperativo: opStatus.code,
            estadoOperativoLabel: opStatus.label
        };
        clientesById.set(id, normalizedClient);
        clientesDisponibles.push(normalizedClient);
    }

    clientesDisponibles.sort((a, b) => {
        const rank = (s) => (s === 'activo' ? 0 : s === 'pendiente_carpeta' ? 1 : 2);
        const diff = rank(a.estadoOperativo) - rank(b.estadoOperativo);
        if (diff !== 0) return diff;
        return a.razonSocial.localeCompare(b.razonSocial, 'es');
    });

    const filas = [];
    const clientesConPagoPeriodo = new Set();

    for (const rawPago of pagos) {
        if (!rawPago || typeof rawPago !== 'object') continue;
        if (String(rawPago.periodo || '').trim() !== safePeriodo) continue;

        const estado = VALID_PAYMENT_STATES.includes(String(rawPago.estado || '').toLowerCase())
            ? String(rawPago.estado).toLowerCase()
            : 'pendiente';
        const monto = Math.max(0, Math.round(Number(rawPago.monto) || 0));
        const montoPagado = estado === 'pagado'
            ? monto
            : estado === 'parcial'
                ? Math.min(monto, Math.max(0, Math.round(Number(rawPago.montoPagado) || 0)))
                : 0;
        const saldoPendiente = estado === 'anulado' ? 0 : Math.max(0, monto - montoPagado);

        const cId = String(rawPago.clienteId || '').trim();
        const clientMeta = clientesById.get(cId);
        if (cId && estado !== 'anulado') {
            clientesConPagoPeriodo.add(cId);
        }

        filas.push({
            id: String(rawPago.id || '').trim() || null,
            origen: 'pago',
            clienteId: cId,
            clienteRut: rawPago.clienteRut || (clientMeta ? clientMeta.rut : cId),
            clienteNombre: rawPago.clienteNombre || (clientMeta ? clientMeta.razonSocial : 'Cliente'),
            periodo: safePeriodo,
            plan: sanitizeText(rawPago.plan || (clientMeta ? clientMeta.planContratado : ''), 140, 'Honorarios Mensuales'),
            monto,
            montoPagado,
            saldoPendiente,
            estado,
            fechaVencimiento: rawPago.fechaVencimiento || computeDueDateForPeriod(safePeriodo, clientMeta ? clientMeta.diaCobro : 5),
            fechaPago: rawPago.fechaPago || '',
            metodoPago: rawPago.metodoPago || 'Transferencia bancaria',
            referencia: rawPago.referencia || '',
            observacion: rawPago.observacion || ''
        });
    }

    // Proyectar cobro pendiente para clientes activos con monto mensual configurado que aún no tienen pago en el período
    for (const c of clientesDisponibles) {
        if (c.estadoOperativo !== 'activo') continue;
        if (c.montoMensualCLP <= 0) continue;
        if (clientesConPagoPeriodo.has(c.id)) continue;

        filas.push({
            id: null,
            origen: 'plan',
            clienteId: c.id,
            clienteRut: c.rut,
            clienteNombre: c.razonSocial,
            periodo: safePeriodo,
            plan: c.planContratado || 'Honorarios Mensuales',
            monto: c.montoMensualCLP,
            montoPagado: 0,
            saldoPendiente: c.montoMensualCLP,
            estado: 'pendiente',
            fechaVencimiento: computeDueDateForPeriod(safePeriodo, c.diaCobro),
            fechaPago: '',
            metodoPago: c.metodoPago,
            referencia: '',
            observacion: 'Cuota mensual proyectada según plan contratado'
        });
    }

    const estadoRank = { pendiente: 0, parcial: 1, pagado: 2, anulado: 3 };
    filas.sort((a, b) => {
        const diff = (estadoRank[a.estado] ?? 9) - (estadoRank[b.estado] ?? 9);
        if (diff !== 0) return diff;
        return String(a.fechaVencimiento || '').localeCompare(String(b.fechaVencimiento || ''));
    });

    let facturadoMes = 0;
    let cobradoMes = 0;
    let porCobrarMes = 0;
    for (const f of filas) {
        if (f.estado === 'anulado') continue;
        facturadoMes += f.monto;
        cobradoMes += f.montoPagado;
        porCobrarMes += f.saldoPendiente;
    }

    return {
        periodo: safePeriodo,
        kpis: {
            clientesActivos,
            clientesPendientesCarpeta,
            clientesTotales: clientesActivos + clientesPendientesCarpeta,
            facturadoMes,
            cobradoMes,
            porCobrarMes
        },
        filas,
        clientes: clientesDisponibles
    };
}

module.exports = {
    VALID_PAYMENT_STATES,
    getCurrentPeriodo,
    normalizePeriodo,
    computeDueDateForPeriod,
    validatePaymentPayload,
    buildMiNegocioResumen
};
