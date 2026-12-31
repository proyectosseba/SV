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
    nombres,
    apellidoPaterno,
    apellidoMaterno,
    sexo,
    fechaNacimiento,
    nacionalidad,
    direccion,
    comuna,
    correo,
    fechaIngreso,
    fechaContrato,
    fechaTermino,
    tipoContrato,
    jornada,
    cargo,
    sueldoBase,
    tipoGratificacion,
    movilizacion,
    colacion,
    tipoTrabajador,
    afp,
    salud,
    planUf,
    cargas,
    banco,
    tipoCuenta,
    numeroCuenta,
    observaciones
} = {}) {
    const cleanRut = String(rutTrabajador || '').trim().toUpperCase();
    const rawNombres = String(nombres || '').trim();
    const rawApPat = String(apellidoPaterno || '').trim();
    const rawApMat = String(apellidoMaterno || '').trim();
    const cleanNombre = rawNombres
        ? [rawNombres, rawApPat, rawApMat].filter(Boolean).join(' ')
        : String(nombre || '').trim();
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

    let finalNombres = rawNombres;
    let finalApPat = rawApPat;
    let finalApMat = rawApMat;
    if (!finalNombres) {
        const parts = cleanNombre.split(/\s+/);
        finalNombres = parts[0] || cleanNombre;
        finalApPat = parts.slice(1).join(' ');
    }

    const normalizedTipo = String(tipoContrato || 'INDEFINIDO').trim().toUpperCase().replace(/\s+/g, '_');
    const safeTipoContrato = ['INDEFINIDO', 'PLAZO_FIJO', 'OBRA_FAENA'].includes(normalizedTipo) ? normalizedTipo : 'INDEFINIDO';
    const normalizedJornada = String(jornada || 'COMPLETA_44').trim().toUpperCase();
    const safeJornada = ['COMPLETA_45', 'COMPLETA_44', 'COMPLETA_42', 'COMPLETA_40', 'PARCIAL_30', 'ART_22'].includes(normalizedJornada) ? normalizedJornada : 'COMPLETA_44';
    const normalizedGrat = String(tipoGratificacion || 'ART_50_TOPE').trim().toUpperCase();
    const safeGrat = ['ART_50_TOPE', 'ART_47_ANUAL', 'SIN_GRATIFICACION'].includes(normalizedGrat) ? normalizedGrat : 'ART_50_TOPE';
    const normalizedTipoTrab = String(tipoTrabajador || 'ACTIVO').trim().toUpperCase();
    const safeTipoTrab = ['ACTIVO', 'PENSIONADO_COTIZA', 'PENSIONADO_NO_COTIZA'].includes(normalizedTipoTrab) ? normalizedTipoTrab : 'ACTIVO';
    const safeSexo = ['M', 'F'].includes(String(sexo || '').trim().toUpperCase()) ? String(sexo).trim().toUpperCase() : '';

    return ok({
        rut: cleanRut,
        RUT_TRABAJADOR: cleanRut,
        nombres: cleanNombre,
        NOMBRES: finalNombres,
        APELLIDO_PATERNO: finalApPat,
        APELLIDO_MATERNO: finalApMat,
        SEXO: safeSexo,
        FECHA_NACIMIENTO: String(fechaNacimiento || '').trim(),
        NACIONALIDAD: String(nacionalidad || 'CHILENA').trim().toUpperCase(),
        DIRECCION: String(direccion || '').trim(),
        COMUNA: String(comuna || '').trim(),
        CORREO: String(correo || '').trim().toLowerCase(),
        FECHA_INGRESO: String(fechaIngreso || fechaContrato || '').trim(),
        FECHA_CONTRATO: String(fechaContrato || fechaIngreso || '').trim(),
        fecha_contrato: String(fechaContrato || fechaIngreso || '').trim() || null,
        FECHA_TERMINO: String(fechaTermino || '').trim(),
        TIPO_CONTRATO: safeTipoContrato,
        tipo_contrato: safeTipoContrato,
        JORNADA: safeJornada,
        CARGO: String(cargo || '').trim(),
        SUELDO_BASE: Math.round(sueldoNum),
        sueldo_base: Math.round(sueldoNum),
        TIPO_GRATIFICACION: safeGrat,
        MOVILIZACION: Math.max(0, Math.round(Number(movilizacion) || 0)),
        COLACION: Math.max(0, Math.round(Number(colacion) || 0)),
        TIPO_TRABAJADOR: safeTipoTrab,
        CARGAS_FAMILIARES: Math.max(0, parseInt(cargas, 10) || 0),
        cargas: Math.max(0, parseInt(cargas, 10) || 0),
        AFP: String(afp || 'CAPITAL').trim().toUpperCase(),
        afp: String(afp || 'CAPITAL').trim().toUpperCase(),
        SALUD: String(salud || 'FONASA').trim().toUpperCase(),
        salud: String(salud || 'FONASA').trim().toUpperCase(),
        PLAN_ISAPRE_UF: Math.max(0, Number(planUf) || 0),
        plan_uf: Math.max(0, Number(planUf) || 0),
        BANCO: String(banco || '').trim(),
        TIPO_CUENTA: String(tipoCuenta || '').trim(),
        NUMERO_CUENTA: String(numeroCuenta || '').trim(),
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
