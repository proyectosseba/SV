const ALLOWED_ALERT_TYPES = [
    'tesoreria',
    'impuestos',
    'remuneraciones',
    'documentos',
    'reportes',
    'solicitud'
];

const ALLOWED_REQUEST_CATEGORIES = [
    'reportes',
    'facturas',
    'impuestos',
    'tesoreria',
    'remuneraciones',
    'documentos',
    'solicitud'
];

const ALLOWED_REQUEST_STATES = ['pendiente', 'en_proceso', 'resuelta'];

const CATEGORY_TO_ALERT_TYPE = {
    reportes: 'reportes',
    facturas: 'impuestos',
    impuestos: 'impuestos',
    tesoreria: 'tesoreria',
    remuneraciones: 'remuneraciones',
    documentos: 'documentos',
    solicitud: 'solicitud'
};

const ALERT_TYPE_TO_ADMIN_VIEW = {
    documentos: 'view-bandeja',
    remuneraciones: 'view-remuneraciones',
    impuestos: 'view-rcv-global',
    tesoreria: 'view-conciliacion',
    reportes: 'view-reportes',
    solicitud: 'view-alertas'
};

function ok(value) {
    return { success: true, value };
}

function fail(error) {
    return { success: false, error };
}

function normalizeAlertType(tipo) {
    const raw = String(tipo || '').trim().toLowerCase();
    if (ALLOWED_ALERT_TYPES.includes(raw)) return raw;
    if (CATEGORY_TO_ALERT_TYPE[raw]) return CATEGORY_TO_ALERT_TYPE[raw];
    return 'solicitud';
}

function buildClientAlert({
    clienteId,
    clienteNombre,
    tipo,
    severidad = 'media',
    titulo,
    mensaje,
    origen = 'portal_cliente',
    destinoVista,
    solicitudId = null,
    documentoId = null,
    trabajadorId = null,
    periodo = null
} = {}) {
    const cleanClienteId = String(clienteId || '').trim();
    const cleanMensaje = String(mensaje || '').trim();
    if (!cleanClienteId) return fail('Se requiere clienteId para crear una alerta.');
    if (!cleanMensaje) return fail('Se requiere un mensaje para la alerta.');

    const normalizedTipo = normalizeAlertType(tipo);
    const normalizedSeveridad = ['alta', 'media', 'baja'].includes(String(severidad).toLowerCase())
        ? String(severidad).toLowerCase()
        : 'media';

    return ok({
        clienteId: cleanClienteId,
        clienteNombre: String(clienteNombre || cleanClienteId).trim(),
        tipo: normalizedTipo,
        severidad: normalizedSeveridad,
        titulo: String(titulo || '').trim() || `Actividad de cliente (${normalizedTipo})`,
        mensaje: cleanMensaje,
        origen: String(origen || 'portal_cliente').trim(),
        destinoVista: destinoVista || ALERT_TYPE_TO_ADMIN_VIEW[normalizedTipo] || 'view-alertas',
        solicitudId: solicitudId || null,
        documentoId: documentoId || null,
        trabajadorId: trabajadorId || null,
        periodo: periodo ? String(periodo).trim() : null,
        estado: 'pendiente',
        leida: false,
        resuelta: false,
        respuestaContador: ''
    });
}

function buildClientRequest({
    clienteId,
    clienteNombre,
    categoria,
    asunto,
    detalle,
    prioridad = 'media',
    periodo = null
} = {}) {
    const cleanClienteId = String(clienteId || '').trim();
    const cleanCategoria = String(categoria || 'solicitud').trim().toLowerCase();
    const cleanAsunto = String(asunto || '').trim();
    const cleanDetalle = String(detalle || '').trim();

    if (!cleanClienteId) return fail('Cliente no identificado.');
    if (!ALLOWED_REQUEST_CATEGORIES.includes(cleanCategoria)) {
        return fail(`Categoría inválida. Usa una de: ${ALLOWED_REQUEST_CATEGORIES.join(', ')}.`);
    }
    if (cleanAsunto.length < 3) {
        return fail('El asunto de la solicitud debe tener al menos 3 caracteres.');
    }
    if (cleanDetalle.length < 5) {
        return fail('Describe brevemente tu solicitud (al menos 5 caracteres).');
    }

    const normalizedPrioridad = ['alta', 'media', 'baja'].includes(String(prioridad).toLowerCase())
        ? String(prioridad).toLowerCase()
        : 'media';

    const tipoAlerta = CATEGORY_TO_ALERT_TYPE[cleanCategoria] || 'solicitud';

    return ok({
        clienteId: cleanClienteId,
        clienteNombre: String(clienteNombre || cleanClienteId).trim(),
        categoria: cleanCategoria,
        tipoAlerta,
        destinoVista: ALERT_TYPE_TO_ADMIN_VIEW[tipoAlerta] || 'view-alertas',
        asunto: cleanAsunto,
        detalle: cleanDetalle,
        prioridad: normalizedPrioridad,
        periodo: periodo ? String(periodo).trim() : null,
        estado: 'pendiente',
        respuestaContador: ''
    });
}

function buildWorkerDraft({
    rutTrabajador,
    nombre,
    fechaContrato,
    tipoContrato,
    sueldoBase,
    afp,
    salud,
    planUf,
    cargas,
    observaciones
} = {}) {
    const cleanRut = String(rutTrabajador || '').trim().toUpperCase();
    const cleanNombre = String(nombre || '').trim();
    const sueldoNum = Number(sueldoBase);

    if (!cleanRut || cleanRut.length < 7) {
        return fail('Ingresa un RUT válido para el trabajador.');
    }
    if (cleanNombre.length < 3) {
        return fail('Ingresa el nombre completo del trabajador.');
    }
    if (!Number.isFinite(sueldoNum) || sueldoNum <= 0) {
        return fail('El sueldo base debe ser un monto mayor a cero.');
    }

    const parts = cleanNombre.split(/\s+/);
    const nombres = parts[0] || cleanNombre;
    const apellidoPaterno = parts.slice(1).join(' ');
    const normalizedTipo = String(tipoContrato || 'INDEFINIDO').trim().toUpperCase().replace(/\s+/g, '_');

    return ok({
        rut: cleanRut,
        RUT_TRABAJADOR: cleanRut,
        nombres: cleanNombre,
        NOMBRES: nombres,
        APELLIDO_PATERNO: apellidoPaterno,
        FECHA_CONTRATO: String(fechaContrato || '').trim(),
        fecha_contrato: String(fechaContrato || '').trim() || null,
        TIPO_CONTRATO: normalizedTipo === 'PLAZO_FIJO' ? 'PLAZO_FIJO' : 'INDEFINIDO',
        tipo_contrato: normalizedTipo === 'PLAZO_FIJO' ? 'PLAZO_FIJO' : 'INDEFINIDO',
        SUELDO_BASE: Math.round(sueldoNum),
        sueldo_base: Math.round(sueldoNum),
        CARGAS_FAMILIARES: Math.max(0, parseInt(cargas, 10) || 0),
        cargas: Math.max(0, parseInt(cargas, 10) || 0),
        AFP: String(afp || 'CAPITAL').trim().toUpperCase(),
        afp: String(afp || 'CAPITAL').trim().toUpperCase(),
        SALUD: String(salud || 'FONASA').trim().toUpperCase(),
        salud: String(salud || 'FONASA').trim().toUpperCase(),
        PLAN_ISAPRE_UF: Math.max(0, Number(planUf) || 0),
        plan_uf: Math.max(0, Number(planUf) || 0),
        observacionesCliente: String(observaciones || '').trim(),
        ACTIVO: false,
        estadoValidacion: 'pendiente_validacion',
        solicitadoPorCliente: true
    });
}

function buildMonthlyVariablesPayload({
    mesAno,
    rows
} = {}) {
    const cleanPeriodo = String(mesAno || '').trim();
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(cleanPeriodo)) {
        return fail('El período debe tener formato YYYY-MM.');
    }
    if (!Array.isArray(rows) || rows.length === 0) {
        return fail('Debes incluir al menos un trabajador con variables del mes.');
    }

    const normalizedRows = [];
    for (const row of rows) {
        const rut = String(row.rut_trabajador || row.rutTrabajador || '').trim().toUpperCase();
        if (!rut) return fail('Cada fila de variables debe indicar el RUT del trabajador.');
        normalizedRows.push({
            rut_trabajador: rut,
            mes_ano: cleanPeriodo,
            ausencias: Math.max(0, Number(row.ausencias) || 0),
            horas_extras: Math.max(0, Number(row.horas_extras ?? row.horasExtras) || 0),
            bonos: Math.max(0, Number(row.bonos) || 0),
            anticipos: Math.max(0, Number(row.anticipos) || 0),
            observaciones: String(row.observaciones || '').trim(),
            estado: 'pendiente_revision',
            enviadoPorCliente: true
        });
    }

    return ok({ mesAno: cleanPeriodo, rows: normalizedRows });
}

const ALERT_TYPE_TO_CLIENT_VIEW = {
    documentos: 'view-documentos',
    remuneraciones: 'view-remuneraciones',
    impuestos: 'view-impuestos',
    tesoreria: 'view-conciliacion',
    reportes: 'view-reportes',
    solicitud: 'view-solicitudes'
};

function buildClientNotification({
    clienteId,
    tipo = 'solicitud',
    severidad = 'media',
    titulo,
    mensaje,
    destinoVista,
    documentoId = null,
    documentoNombre = null,
    solicitudId = null
} = {}) {
    const cleanClienteId = String(clienteId || '').trim();
    const cleanMensaje = String(mensaje || '').trim();
    if (!cleanClienteId) return fail('Se requiere clienteId para notificar al cliente.');
    if (!cleanMensaje) return fail('Se requiere un mensaje para la notificación.');

    const normalizedTipo = normalizeAlertType(tipo);
    const normalizedSeveridad = ['alta', 'media', 'baja'].includes(String(severidad).toLowerCase())
        ? String(severidad).toLowerCase()
        : 'media';

    return ok({
        clienteId: cleanClienteId,
        tipo: normalizedTipo,
        severidad: normalizedSeveridad,
        titulo: String(titulo || '').trim() || 'Actualización del contador',
        mensaje: cleanMensaje,
        destinoVista: destinoVista || ALERT_TYPE_TO_CLIENT_VIEW[normalizedTipo] || 'view-dashboard',
        documentoId: documentoId || null,
        documentoNombre: documentoNombre ? String(documentoNombre).trim() : null,
        solicitudId: solicitudId || null,
        origen: 'contador',
        leida: false
    });
}

module.exports = {
    ALLOWED_ALERT_TYPES,
    ALLOWED_REQUEST_CATEGORIES,
    ALLOWED_REQUEST_STATES,
    CATEGORY_TO_ALERT_TYPE,
    ALERT_TYPE_TO_ADMIN_VIEW,
    ALERT_TYPE_TO_CLIENT_VIEW,
    normalizeAlertType,
    buildClientAlert,
    buildClientNotification,
    buildClientRequest,
    buildWorkerDraft,
    buildMonthlyVariablesPayload
};
