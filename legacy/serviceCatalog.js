'use strict';

const honorariosDomain = require('./honorariosDomain');

const VALID_MODULE_IDS = [
    'f29_rcv',
    'contabilidad_conciliacion',
    'remuneraciones',
    'honorarios'
];

const VALID_PLAN_STATES = ['sin_plan', 'pendiente_activacion', 'activo', 'pausado'];

const DEFAULT_SERVICE_CATALOG = Object.freeze({
    version: 1,
    modulos: [
        {
            id: 'f29_rcv',
            nombre: 'RCV e Impuestos Mensuales (F29)',
            nombreCorto: 'F29 + RCV',
            activo: true,
            precioMensualCLP: 39990,
            topeTrabajadores: null,
            valorTrabajadorAdicionalCLP: null,
            perfiles: ['PRO_PYME_GENERAL', 'PRO_PYME_TRANSPARENTE', 'REGIMEN_GENERAL'],
            requiereTrabajadores: false,
            alcance: 'Registro de compras y ventas (RCV), control de tratamiento IVA, cálculo e historial mensual de F29, saldos a favor, cierre de período y reportes PDF en el portal.',
            vistasCliente: ['view-ventas', 'view-compras', 'view-impuestos']
        },
        {
            id: 'contabilidad_conciliacion',
            nombre: 'Contabilidad y Conciliación Bancaria',
            nombreCorto: 'Contabilidad y Banco',
            activo: true,
            precioMensualCLP: 24990,
            topeTrabajadores: null,
            valorTrabajadorAdicionalCLP: null,
            perfiles: ['PRO_PYME_GENERAL', 'PRO_PYME_TRANSPARENTE', 'REGIMEN_GENERAL', 'SEGUNDA_CATEGORIA_HONORARIOS'],
            requiereTrabajadores: false,
            alcance: 'Formateo y carga de cartolas bancarias, conciliación mensual, asientos contables, cuadratura de saldos y panel de tesorería.',
            vistasCliente: ['view-conciliacion', 'view-contabilidad']
        },
        {
            id: 'remuneraciones',
            nombre: 'Remuneraciones (Liquidaciones PDF)',
            nombreCorto: 'Remuneraciones',
            activo: true,
            precioMensualCLP: 29990,
            topeTrabajadores: 3,
            valorTrabajadorAdicionalCLP: 7990,
            perfiles: ['PRO_PYME_GENERAL', 'PRO_PYME_TRANSPARENTE', 'REGIMEN_GENERAL'],
            requiereTrabajadores: true,
            alcance: 'Ficha de trabajadores, cálculo mensual con tasas AFP/UF/UTM vigentes y liquidaciones de sueldo en PDF descargables (incluye hasta 3 trabajadores; pago en Previred se realiza con los montos calculados).',
            vistasCliente: ['view-remuneraciones']
        },
        {
            id: 'honorarios',
            nombre: 'Gestión de Honorarios (2ª Categoría)',
            nombreCorto: 'Honorarios 2ª Cat.',
            activo: true,
            precioMensualCLP: 24990,
            topeTrabajadores: null,
            valorTrabajadorAdicionalCLP: null,
            perfiles: ['SEGUNDA_CATEGORIA_HONORARIOS'],
            requiereTrabajadores: false,
            alcance: 'Registro, control mensual y conciliación de boletas de honorarios emitidas y retenciones de Segunda Categoría.',
            vistasCliente: ['view-honorarios-cliente']
        }
    ],
    datosPago: {
        metodo: 'Transferencia bancaria',
        titular: 'Sebastián Andrés Vásquez Sandoval',
        rut: '19.232.835-7',
        banco: 'BCI / MACHBANK',
        tipoCuenta: 'Cuenta Corriente',
        numeroCuenta: '777919232835',
        correoComprobante: 'sv.contabilidades2026@gmail.com',
        diasCobroPermitidos: [30, 1, 5]
    },
    politicas: {
        diaLimiteDocumentos: 5,
        textoResponsabilidades: [
            '1. Alcance del servicio: SV Contabilidades ejecutará exclusivamente los módulos activos seleccionados en tu Plan Inteligente. Servicios adicionales (Operación Renta anual F22/DJs, rectificatorias, inicio de actividades, término de giro o trámites extraordinarios) se cotizan aparte como Plan a medida.',
            '2. Pago por transferencia: el honorario mensual se paga mediante transferencia bancaria en el día de cobro elegido (30, 1 o 5 de cada mes), enviando el comprobante a sv.contabilidades2026@gmail.com o adjuntándolo en el portal.',
            '3. Entrega oportuna y responsabilidad: el cliente debe subir sus antecedentes (cartolas, respaldos y novedades de personal) hasta el día 5 de cada mes. Multas, intereses o recargos por atraso en entrega de documentos, información omitida o no pago oportuno de impuestos/cotizaciones son de exclusiva responsabilidad del cliente.',
            '4. Activación: el plan queda en estado "Pendiente de activación" hasta que el estudio valide tu perfil y confirme la primera transferencia.'
        ].join('\n')
    }
});

function cloneDefaultCatalog() {
    return JSON.parse(JSON.stringify(DEFAULT_SERVICE_CATALOG));
}

function sanitizeText(value, maxLen, fallback = '') {
    if (typeof value !== 'string') return fallback;
    const trimmed = value.trim();
    if (!trimmed) return fallback;
    return trimmed.slice(0, maxLen);
}

function sanitizePositiveInt(value, fallback, { min = 0, max = 50000000 } = {}) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    const rounded = Math.round(n);
    if (rounded < min || rounded > max) return fallback;
    return rounded;
}

function normalizeDiasCobro(rawDias) {
    const source = Array.isArray(rawDias) ? rawDias : DEFAULT_SERVICE_CATALOG.datosPago.diasCobroPermitidos;
    const cleaned = [];
    for (const item of source) {
        const day = Math.round(Number(item));
        if (Number.isInteger(day) && day >= 1 && day <= 31 && !cleaned.includes(day)) {
            cleaned.push(day);
        }
    }
    return cleaned.length > 0 ? cleaned : [30, 1, 5];
}

function normalizeServiceCatalog(raw) {
    const defaults = cloneDefaultCatalog();
    if (!raw || typeof raw !== 'object') {
        return defaults;
    }

    const incomingModulos = Array.isArray(raw.modulos) ? raw.modulos : [];
    const byId = new Map();
    for (const item of incomingModulos) {
        if (item && typeof item === 'object' && typeof item.id === 'string') {
            byId.set(item.id.trim(), item);
        }
    }

    const modulos = defaults.modulos.map((def) => {
        const inc = byId.get(def.id);
        if (!inc) return def;
        return {
            ...def,
            nombre: sanitizeText(inc.nombre, 90, def.nombre),
            nombreCorto: sanitizeText(inc.nombreCorto, 40, def.nombreCorto),
            activo: typeof inc.activo === 'boolean' ? inc.activo : def.activo,
            precioMensualCLP: sanitizePositiveInt(inc.precioMensualCLP, def.precioMensualCLP, { min: 1000, max: 20000000 }),
            topeTrabajadores: def.id === 'remuneraciones'
                ? sanitizePositiveInt(inc.topeTrabajadores, def.topeTrabajadores || 3, { min: 1, max: 500 })
                : null,
            valorTrabajadorAdicionalCLP: def.id === 'remuneraciones'
                ? sanitizePositiveInt(inc.valorTrabajadorAdicionalCLP, def.valorTrabajadorAdicionalCLP || 7990, { min: 0, max: 500000 })
                : null,
            alcance: sanitizeText(inc.alcance, 500, def.alcance)
        };
    });

    const rawPago = (raw.datosPago && typeof raw.datosPago === 'object') ? raw.datosPago : {};
    const datosPago = {
        metodo: sanitizeText(rawPago.metodo, 60, defaults.datosPago.metodo),
        titular: sanitizeText(rawPago.titular, 120, defaults.datosPago.titular),
        rut: sanitizeText(rawPago.rut, 24, defaults.datosPago.rut),
        banco: sanitizeText(rawPago.banco, 80, defaults.datosPago.banco),
        tipoCuenta: sanitizeText(rawPago.tipoCuenta, 60, defaults.datosPago.tipoCuenta),
        numeroCuenta: sanitizeText(rawPago.numeroCuenta, 60, defaults.datosPago.numeroCuenta),
        correoComprobante: sanitizeText(rawPago.correoComprobante, 120, defaults.datosPago.correoComprobante),
        diasCobroPermitidos: normalizeDiasCobro(rawPago.diasCobroPermitidos)
    };

    const rawPoliticas = (raw.politicas && typeof raw.politicas === 'object') ? raw.politicas : {};
    const politicas = {
        diaLimiteDocumentos: sanitizePositiveInt(rawPoliticas.diaLimiteDocumentos, defaults.politicas.diaLimiteDocumentos, { min: 1, max: 28 }),
        textoResponsabilidades: sanitizeText(rawPoliticas.textoResponsabilidades, 3000, defaults.politicas.textoResponsabilidades)
    };

    return {
        version: defaults.version,
        modulos,
        datosPago,
        politicas,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
        updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : null
    };
}

function normalizeClientProfileForPlan(clientProfile) {
    const src = (clientProfile && typeof clientProfile === 'object') ? clientProfile : {};
    const rawRegimen = src.regimenTributario || src.regimen_tributario || (src.taxProfile && src.taxProfile.regimenInferido) || 'PRO_PYME_GENERAL';
    const regimenNorm = honorariosDomain.normalizeRegimenTributario(rawRegimen);
    const tieneTrabajadores = Boolean(
        src.tieneTrabajadores === true
        || src.trabajadores === true
        || src.tieneTrabajadores === 'true'
        || (src.taxProfile && src.taxProfile.tieneTrabajadores === true)
    );
    const afectoIVA = src.afectoIVA !== undefined
        ? Boolean(src.afectoIVA === true || src.afectoIVA === 'true')
        : (regimenNorm !== 'SEGUNDA_CATEGORIA_HONORARIOS');

    return {
        regimenTributario: regimenNorm,
        afectoIVA,
        tieneTrabajadores,
        estructuraSocietaria: sanitizeText(src.estructuraSocietaria || src.tipoSocietario || '', 60, ''),
        tramoVentasAnuales: sanitizeText(src.tramoVentasAnuales || '', 60, '')
    };
}

function getRecommendedModulesForClient(clientProfile, rawCatalog) {
    const catalog = normalizeServiceCatalog(rawCatalog);
    const profile = normalizeClientProfileForPlan(clientProfile);
    const activeById = new Map(catalog.modulos.filter((m) => m.activo).map((m) => [m.id, m]));
    const recommended = [];

    if (profile.regimenTributario === 'SEGUNDA_CATEGORIA_HONORARIOS') {
        if (activeById.has('honorarios')) {
            recommended.push({
                ...activeById.get('honorarios'),
                prioridad: 'principal',
                motivoRecomendacion: 'Recomendado por tu perfil de Segunda Categoría (Honorarios) para mantener tus boletas y retenciones al día.'
            });
        }
        if (activeById.has('contabilidad_conciliacion')) {
            recommended.push({
                ...activeById.get('contabilidad_conciliacion'),
                prioridad: 'complementario',
                motivoRecomendacion: 'Opcional si quieres llevar orden bancario y conciliación de ingresos y gastos en el portal.'
            });
        }
    } else {
        if (activeById.has('f29_rcv')) {
            recommended.push({
                ...activeById.get('f29_rcv'),
                prioridad: 'principal',
                motivoRecomendacion: profile.afectoIVA
                    ? 'Esencial para tu régimen afecto a IVA: cubre RCV mensual, cálculo de F29 y control de saldos.'
                    : 'Recomendado para el cumplimiento tributario mensual (F29 y registro de documentos) de tu empresa.'
            });
        }
        if (activeById.has('contabilidad_conciliacion')) {
            recommended.push({
                ...activeById.get('contabilidad_conciliacion'),
                prioridad: 'complementario',
                motivoRecomendacion: 'Complementa tu F29 con cartolas bancarias conciliadas, asientos contables y control de tesorería.'
            });
        }
        if (profile.tieneTrabajadores && activeById.has('remuneraciones')) {
            recommended.push({
                ...activeById.get('remuneraciones'),
                prioridad: 'principal',
                motivoRecomendacion: 'Habilitado porque declaraste tener trabajadores: cubre cálculo legal mensual y liquidaciones PDF en el portal.'
            });
        }
    }

    const explicacionPerfil = profile.regimenTributario === 'SEGUNDA_CATEGORIA_HONORARIOS'
        ? 'Según tu perfil de Segunda Categoría (Honorarios), habilitamos únicamente los servicios que aplican a tu actividad.'
        : profile.tieneTrabajadores
            ? 'Según tu perfil de empresa con trabajadores, habilitamos hasta 3 módulos operativos. Puedes elegir 1, 2 o los 3 para armar tu Plan Inteligente.'
            : 'Según tu perfil de empresa sin trabajadores, habilitamos los módulos tributarios y contables que corresponden a tu operación.';

    return {
        perfil: profile,
        explicacionPerfil,
        modulosRecomendados: recommended
    };
}

function buildPlanName(selectedModules) {
    if (!Array.isArray(selectedModules) || selectedModules.length === 0) {
        return '';
    }
    const labels = selectedModules.map((m) => m.nombreCorto || m.nombre);
    return `Plan Inteligente (${labels.join(' + ')})`;
}

function validatePlanSelection({ clientProfile, selectedModuleIds, diaCobro, politicasAceptadas, catalog }) {
    const normalizedCatalog = normalizeServiceCatalog(catalog);
    const recommendation = getRecommendedModulesForClient(clientProfile, normalizedCatalog);
    const allowedById = new Map(recommendation.modulosRecomendados.map((m) => [m.id, m]));

    if (!Array.isArray(selectedModuleIds) || selectedModuleIds.length === 0) {
        return { valid: false, status: 400, error: 'Debes seleccionar al menos un servicio sugerido para armar tu Plan Inteligente.' };
    }

    const uniqueIds = [];
    for (const rawId of selectedModuleIds) {
        const id = typeof rawId === 'string' ? rawId.trim() : '';
        if (!id || !allowedById.has(id)) {
            return {
                valid: false,
                status: 422,
                error: 'Uno de los servicios seleccionados no corresponde a tu perfil. Si necesitas un servicio adicional, usa la opción "Solicitar plan a medida".'
            };
        }
        if (!uniqueIds.includes(id)) {
            uniqueIds.push(id);
        }
    }

    const parsedDia = Math.round(Number(diaCobro));
    if (!normalizedCatalog.datosPago.diasCobroPermitidos.includes(parsedDia)) {
        return {
            valid: false,
            status: 400,
            error: `Debes elegir una fecha de pago válida (${normalizedCatalog.datosPago.diasCobroPermitidos.join(', ')} de cada mes).`
        };
    }

    if (politicasAceptadas !== true) {
        return {
            valid: false,
            status: 400,
            error: 'Debes aceptar las políticas y responsabilidades del servicio antes de confirmar tu plan.'
        };
    }

    const selectedModules = uniqueIds.map((id) => allowedById.get(id));
    const montoMensualCLP = selectedModules.reduce((acc, m) => acc + Number(m.precioMensualCLP || 0), 0);
    const nowIso = new Date().toISOString();

    return {
        valid: true,
        value: {
            planContratado: buildPlanName(selectedModules),
            montoMensualCLP,
            diaCobro: parsedDia,
            fechaInicioContrato: nowIso.slice(0, 10),
            modulosContratados: uniqueIds,
            modulosContratadosDetalle: selectedModules.map((m) => ({
                id: m.id,
                nombre: m.nombre,
                nombreCorto: m.nombreCorto,
                precioMensualCLP: m.precioMensualCLP
            })),
            estadoPlan: 'pendiente_activacion',
            planOrigen: 'plan_inteligente',
            metodoPago: normalizedCatalog.datosPago.metodo,
            politicasAceptadas: true,
            politicasAceptadasAt: nowIso,
            politicasDiaLimiteDocumentos: normalizedCatalog.politicas.diaLimiteDocumentos,
            politicasSnapshot: normalizedCatalog.politicas.textoResponsabilidades
        }
    };
}

function validateAdminPlanUpdate(payload, rawCatalog) {
    if (!payload || typeof payload !== 'object') {
        return { valid: false, status: 400, error: 'Datos de plan inválidos.' };
    }
    const catalog = normalizeServiceCatalog(rawCatalog);
    const catalogById = new Map(catalog.modulos.map((m) => [m.id, m]));
    const updates = {};

    if (payload.estadoPlan !== undefined) {
        const estado = String(payload.estadoPlan).trim();
        if (!VALID_PLAN_STATES.includes(estado)) {
            return { valid: false, status: 400, error: 'Estado de plan inválido.' };
        }
        updates.estadoPlan = estado;
        if (estado === 'activo') {
            updates.planActivadoAt = new Date().toISOString();
        }
    }

    if (Array.isArray(payload.modulosContratados)) {
        const validIds = [];
        for (const id of payload.modulosContratados) {
            const clean = typeof id === 'string' ? id.trim() : '';
            if (VALID_MODULE_IDS.includes(clean) && !validIds.includes(clean)) {
                validIds.push(clean);
            }
        }
        updates.modulosContratados = validIds;
        updates.modulosContratadosDetalle = validIds
            .map((id) => catalogById.get(id))
            .filter(Boolean)
            .map((m) => ({
                id: m.id,
                nombre: m.nombre,
                nombreCorto: m.nombreCorto,
                precioMensualCLP: m.precioMensualCLP
            }));
        if (payload.planContratado === undefined && validIds.length > 0) {
            updates.planContratado = buildPlanName(updates.modulosContratadosDetalle);
        }
    }

    if (payload.planContratado !== undefined) {
        updates.planContratado = sanitizeText(String(payload.planContratado), 140, '');
    }

    if (payload.montoMensualCLP !== undefined && payload.montoMensualCLP !== '') {
        const monto = Number(payload.montoMensualCLP);
        if (!Number.isFinite(monto) || monto < 0 || monto > 50000000) {
            return { valid: false, status: 400, error: 'Monto mensual CLP inválido.' };
        }
        updates.montoMensualCLP = Math.round(monto);
    }

    if (payload.diaCobro !== undefined && payload.diaCobro !== '') {
        const dia = Math.round(Number(payload.diaCobro));
        if (!Number.isInteger(dia) || dia < 1 || dia > 31) {
            return { valid: false, status: 400, error: 'Día de cobro inválido (debe estar entre 1 y 31).' };
        }
        updates.diaCobro = dia;
    }

    if (payload.fechaInicioContrato !== undefined && payload.fechaInicioContrato !== '') {
        const fecha = String(payload.fechaInicioContrato).trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
            return { valid: false, status: 400, error: 'Fecha de inicio inválida (formato YYYY-MM-DD).' };
        }
        updates.fechaInicioContrato = fecha;
    }

    if (Object.keys(updates).length === 0) {
        return { valid: false, status: 400, error: 'No se recibieron cambios válidos para el plan.' };
    }

    updates.planActualizadoAt = new Date().toISOString();
    return { valid: true, value: updates };
}

module.exports = {
    VALID_MODULE_IDS,
    VALID_PLAN_STATES,
    DEFAULT_SERVICE_CATALOG,
    normalizeServiceCatalog,
    getRecommendedModulesForClient,
    validatePlanSelection,
    validateAdminPlanUpdate,
    buildPlanName
};
