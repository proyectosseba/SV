/**
 * @module mobileApi
 * @description Endpoints de snapshot de solo lectura para la app Android complementaria de SV Contabilidades,
 *              estrictamente separados de `/mcp` y alineados con el aislamiento multi-tenant del portal.
 *
 * Garantías:
 * - `GET /api/mobile/client/snapshot`: deriva siempre el cliente desde `req.clientId` (resuelto por `authUid`),
 *   rechaza con `403 CROSS_TENANT_FORBIDDEN` cualquier intento de pedir otro RUT en query/body y devuelve un
 *   snapshot restringido/bloqueado sin detalles sensibles cuando `estado === "suspendido"`.
 *   Contrato cliente Android (Kotlin/Compose): evaluar siempre `snapshot.restricted || snapshot.blocked ||
 *   snapshot.nextAction == "ACCOUNT_SUSPENDED" || snapshot.estadoOperativo == "suspendido"` ANTES de
 *   `onboardingCompleted` para que un snapshot restringido nunca caiga en Onboarding ni ClientHome.
 * - `GET /api/mobile/admin/brief`: exclusivo del contador administrador (`requireAdmin`), solo lectura, soporta
 *   contexto de un cliente (`?rut=...`) o vista agregada de cartera sin mutar estados.
 */
'use strict';

const carpetaChecklist = require('./carpetaChecklist');

function toIsoDate(value) {
    if (!value) return null;
    if (typeof value === 'string') return value;
    if (typeof value.toDate === 'function') {
        try {
            return value.toDate().toISOString();
        } catch (_) {
            return null;
        }
    }
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        return value.toISOString();
    }
    return null;
}

function getCurrentPeriodo(now = new Date()) {
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
}

function resolveActivePeriodo(periodosSnap, fallbackPeriodo) {
    const periodos = [];
    if (periodosSnap && typeof periodosSnap.forEach === 'function') {
        periodosSnap.forEach((doc) => {
            const d = doc.data() || {};
            const code = String(d.periodo || doc.id || '').trim();
            if (/^\d{4}-(0[1-9]|1[0-2])$/.test(code)) {
                periodos.push({
                    periodo: code,
                    estado: String(d.estado || 'ABIERTO').trim().toUpperCase()
                });
            }
        });
    }
    periodos.sort((a, b) => b.periodo.localeCompare(a.periodo));
    const latestOpen = periodos.find((p) => p.estado === 'ABIERTO');
    if (latestOpen) return latestOpen;
    if (periodos.length > 0) return periodos[0];
    return { periodo: fallbackPeriodo, estado: 'ABIERTO' };
}

function summarizeDocuments(docsSnap, periodoActivo) {
    const all = [];
    if (docsSnap && typeof docsSnap.forEach === 'function') {
        docsSnap.forEach((doc) => {
            const d = doc.data() || {};
            all.push({
                documentoId: doc.id,
                nombreArchivo: String(d.nombreArchivo || d.nombre || d.fileName || 'documento').trim(),
                periodo: String(d.periodo || '').trim() || null,
                categoria: String(d.categoria || d.subcarpeta || d.modulo || 'documentos').trim(),
                estado: String(d.estado || 'recibido').trim().toLowerCase(),
                fechaSubida: toIsoDate(d.fechaSubida || d.createdAt || d.uploadedAt)
            });
        });
    }

    let periodoActual = 0;
    let recibidos = 0;
    let clasificados = 0;
    let observados = 0;

    for (const item of all) {
        if (periodoActivo && item.periodo === periodoActivo) periodoActual += 1;
        if (item.estado === 'observado') observados += 1;
        else if (item.estado === 'clasificado' || item.estado === 'aprobado') clasificados += 1;
        else recibidos += 1;
    }

    all.sort((a, b) => String(b.fechaSubida || '').localeCompare(String(a.fechaSubida || '')));

    return {
        total: all.length,
        periodoActual,
        recibidos,
        clasificados,
        observados,
        recientes: all.slice(0, 5)
    };
}

function summarizeOpenRequests(solicitudesSnap) {
    const open = [];
    if (solicitudesSnap && typeof solicitudesSnap.forEach === 'function') {
        solicitudesSnap.forEach((doc) => {
            const d = doc.data() || {};
            const estado = String(d.estado || 'pendiente').trim().toLowerCase();
            if (estado === 'resuelta' || estado === 'cerrada') return;
            open.push({
                id: doc.id,
                categoria: String(d.categoria || 'solicitud').trim(),
                asunto: String(d.asunto || d.titulo || 'Solicitud').trim().slice(0, 120),
                estado,
                prioridad: String(d.prioridad || 'media').trim().toLowerCase(),
                periodo: String(d.periodo || '').trim() || null,
                fecha: toIsoDate(d.fecha || d.creadaEn)
            });
        });
    }
    open.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));
    return {
        total: open.length,
        items: open.slice(0, 10)
    };
}

function countUnreadNotifications(notifSnap) {
    let unread = 0;
    if (notifSnap && typeof notifSnap.forEach === 'function') {
        notifSnap.forEach((doc) => {
            const d = doc.data() || {};
            if (d.leida !== true) unread += 1;
        });
    }
    return unread;
}

/**
 * Construye el snapshot de solo lectura para un cliente autenticado (`GET /api/mobile/client/snapshot`).
 * Nunca confía en `rut` recibido por query/body; si viene uno distinto al del tenant autenticado, rechaza con 403.
 */
async function buildClientSnapshot({
    db,
    clientId,
    clientData = {},
    requestedRut = null,
    clientDirectory,
    clientOnboarding,
    honorariosDomain,
    now = new Date()
}) {
    if (!db || !clientId) {
        return {
            status: 503,
            body: { success: false, code: 'DB_UNAVAILABLE', error: 'El servicio de datos no está disponible temporalmente.' }
        };
    }

    const canonicalRut = String(clientData.rut || clientId).trim();
    const rawRequested = String(requestedRut || '').trim();
    if (rawRequested && !clientDirectory.isSameClientRut(rawRequested, canonicalRut) && !clientDirectory.isSameClientRut(rawRequested, clientId)) {
        return {
            status: 403,
            body: {
                success: false,
                code: 'CROSS_TENANT_FORBIDDEN',
                error: 'No tienes permiso para consultar el expediente de otro RUT.'
            }
        };
    }

    const opStatus = clientDirectory.normalizeClientOperationalStatus({ ...clientData, id: clientId });
    const onboardingCompleted = clientOnboarding.isOnboardingCompleted(clientData);
    const regimenTributario = honorariosDomain.normalizeRegimenTributario(clientData.regimenTributario || clientData.regimen);

    // Cuenta suspendida: snapshot restringido/bloqueado sin exponer detalles sensibles ni generar bucle
    if (opStatus.code === 'suspendido') {
        return {
            status: 200,
            body: {
                success: true,
                generadoEn: now.toISOString(),
                restricted: true,
                blocked: true,
                readOnly: true,
                estado: 'suspendido',
                estadoOperativo: 'suspendido',
                onboardingCompleted,
                nextAction: 'ACCOUNT_SUSPENDED',
                mensaje: 'Tu cuenta se encuentra suspendida. Contacta al estudio contable de SV Contabilidades para reactivarla.',
                cliente: {
                    clienteId: clientId,
                    rut: canonicalRut,
                    razonSocial: String(clientData.razonSocial || '').trim()
                },
                periodoActivo: null,
                documentosResumen: null,
                solicitudesAbiertas: null,
                notificacionesNoLeidas: 0
            }
        };
    }

    const base = `clientes/${clientId}`;
    const [periodosSnap, docsSnap, solicitudesSnap, notifSnap] = await Promise.all([
        db.collection(`${base}/periodos`).get(),
        db.collection(`${base}/documentos`).get(),
        db.collection(`${base}/solicitudes`).get(),
        db.collection(`${base}/notificaciones`).get()
    ]);

    const uploadedDocsList = [];
    if (docsSnap && typeof docsSnap.forEach === 'function') {
        docsSnap.forEach((doc) => uploadedDocsList.push({ id: doc.id, ...(doc.data() || {}) }));
    }
    const checklist = await carpetaChecklist.loadClientChecklist(db, clientId, uploadedDocsList);

    const periodoActivo = resolveActivePeriodo(periodosSnap, getCurrentPeriodo(now));
    const documentosResumen = summarizeDocuments(docsSnap, periodoActivo.periodo);
    const solicitudesAbiertas = summarizeOpenRequests(solicitudesSnap);
    const notificacionesNoLeidas = countUnreadNotifications(notifSnap);

    return {
        status: 200,
        body: {
            success: true,
            generadoEn: now.toISOString(),
            restricted: false,
            blocked: false,
            readOnly: false,
            estado: opStatus.code,
            estadoOperativo: opStatus.code,
            onboardingCompleted,
            nextAction: onboardingCompleted ? 'PORTAL_READY' : 'COMPLETE_ONBOARDING',
            cliente: {
                clienteId: clientId,
                rut: canonicalRut,
                razonSocial: String(clientData.razonSocial || '').trim(),
                regimenTributario,
                emailContacto: String(clientData.emailContacto || clientData.email || '').trim().toLowerCase() || null
            },
            periodoActivo,
            documentosResumen,
            carpetaChecklist: checklist,
            solicitudesAbiertas,
            notificacionesNoLeidas
        }
    };
}

/**
 * Construye el brief de solo lectura para el contador administrador (`GET /api/mobile/admin/brief`).
 * - Con `rut`: devuelve contexto resumido de un cliente específico para anticipar atención.
 * - Sin `rut`: devuelve resumen agregado de cartera y clientes prioritarios.
 */
async function buildAdminBrief({
    db,
    rut = '',
    findClientByIdentifier,
    clientDirectory,
    clientOnboarding,
    honorariosDomain,
    now = new Date()
}) {
    if (!db) {
        return {
            status: 503,
            body: { success: false, code: 'DB_UNAVAILABLE', error: 'El servicio de datos no está disponible temporalmente.' }
        };
    }

    const cleanRut = String(rut || '').trim();
    const currentPeriodo = getCurrentPeriodo(now);

    // Modo cliente individual (?rut=...)
    if (cleanRut) {
        const found = await findClientByIdentifier(cleanRut);
        if (!found) {
            return {
                status: 404,
                body: { success: false, code: 'CLIENT_NOT_FOUND', error: 'Cliente no encontrado.' }
            };
        }

        const data = found.data || {};
        const opStatus = clientDirectory.normalizeClientOperationalStatus({ ...data, id: found.id });
        const onboardingCompleted = clientOnboarding.isOnboardingCompleted(data);
        const regimenTributario = honorariosDomain.normalizeRegimenTributario(data.regimenTributario || data.regimen);
        const health = clientDirectory.evaluateClientHealth({ ...data, id: found.id });

        const base = `clientes/${found.id}`;
        const [periodosSnap, docsSnap, solicitudesSnap, alertasSnap] = await Promise.all([
            db.collection(`${base}/periodos`).get(),
            db.collection(`${base}/documentos`).get(),
            db.collection(`${base}/solicitudes`).get(),
            db.collection('alertas').where('clienteId', '==', found.id).get()
        ]);

        const uploadedDocsList = [];
        if (docsSnap && typeof docsSnap.forEach === 'function') {
            docsSnap.forEach((doc) => uploadedDocsList.push({ id: doc.id, ...(doc.data() || {}) }));
        }
        const checklist = await carpetaChecklist.loadClientChecklist(db, found.id, uploadedDocsList);
        const periodoActivo = resolveActivePeriodo(periodosSnap, currentPeriodo);
        const documentosResumen = summarizeDocuments(docsSnap, periodoActivo.periodo);
        const solicitudesAbiertas = summarizeOpenRequests(solicitudesSnap);

        let f29Estado = null;
        try {
            const f29Snap = await db.collection(`${base}/impuestos`).doc(periodoActivo.periodo).get();
            if (f29Snap && f29Snap.exists) {
                const f29Data = f29Snap.data() || {};
                f29Estado = {
                    periodo: periodoActivo.periodo,
                    estado: String(f29Data.estado || 'BORRADOR').trim().toUpperCase(),
                    totalAPagar: Number(f29Data.totalAPagar ?? f29Data.totalF29 ?? 0)
                };
            }
        } catch (_) {
            f29Estado = null;
        }

        const alertasPendientes = [];
        if (alertasSnap && typeof alertasSnap.forEach === 'function') {
            alertasSnap.forEach((doc) => {
                const a = doc.data() || {};
                if (a.resuelta === true || String(a.estado || '').toLowerCase() === 'resuelta') return;
                alertasPendientes.push({
                    id: doc.id,
                    tipo: String(a.tipo || 'solicitud'),
                    severidad: String(a.severidad || 'media'),
                    titulo: String(a.titulo || 'Alerta').slice(0, 120),
                    periodo: a.periodo || null,
                    fecha: toIsoDate(a.fecha || a.creadaEn)
                });
            });
        }
        alertasPendientes.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || '')));

        const proximasAcciones = [];
        if (opStatus.code === 'suspendido') proximasAcciones.push('Cuenta suspendida: confirmar eventual reactivación o cierre');
        if (!onboardingCompleted) proximasAcciones.push('Onboarding tributario pendiente de completar por el cliente');
        if (opStatus.code === 'pendiente_carpeta') proximasAcciones.push('Revisar carpeta inicial y aprobar estado operativo');
        if (documentosResumen.observados > 0) proximasAcciones.push(`Dar seguimiento a ${documentosResumen.observados} documento(s) observado(s)`);
        if (solicitudesAbiertas.total > 0) proximasAcciones.push(`Responder ${solicitudesAbiertas.total} solicitud(es) abierta(s)`);
        if (alertasPendientes.length > 0) proximasAcciones.push(`Atender ${alertasPendientes.length} alerta(s) pendiente(s)`);

        return {
            status: 200,
            body: {
                success: true,
                mode: 'cliente',
                generadoEn: now.toISOString(),
                cliente: {
                    clienteId: found.id,
                    rut: String(data.rut || found.id).trim(),
                    razonSocial: String(data.razonSocial || '').trim(),
                    contacto: String(data.nombreContacto || data.contacto || '').trim() || null,
                    emailContacto: String(data.emailContacto || data.email || '').trim().toLowerCase() || null,
                    regimenTributario
                },
                estadoOperativo: opStatus.code,
                onboardingCompleted,
                semaforo: {
                    code: health.general.code,
                    label: health.general.label,
                    tone: health.general.tone
                },
                periodoActivo,
                resumen: {
                    documentosTotal: documentosResumen.total,
                    documentosPeriodoActual: documentosResumen.periodoActual,
                    documentosObservados: documentosResumen.observados,
                    solicitudesAbiertas: solicitudesAbiertas.total,
                    alertasPendientes: alertasPendientes.length,
                    f29: f29Estado
                },
                carpetaChecklist: checklist,
                proximasAcciones,
                solicitudesRecientes: solicitudesAbiertas.items.slice(0, 5),
                alertasRecientes: alertasPendientes.slice(0, 5)
            }
        };
    }

    // Modo cartera completa (sin ?rut=)
    const [clientesSnap, alertasSnap, solicitudesGlobalesSnap] = await Promise.all([
        db.collection('clientes').get(),
        db.collection('alertas').get(),
        db.collection('solicitudesGlobales').get()
    ]);

    const alertsByClient = new Map();
    let totalAlertasAbiertas = 0;
    if (alertasSnap && typeof alertasSnap.forEach === 'function') {
        alertasSnap.forEach((doc) => {
            const a = doc.data() || {};
            if (a.resuelta === true || String(a.estado || '').toLowerCase() === 'resuelta') return;
            totalAlertasAbiertas += 1;
            const cid = String(a.clienteId || '').trim();
            if (cid) alertsByClient.set(cid, (alertsByClient.get(cid) || 0) + 1);
        });
    }

    const requestsByClient = new Map();
    let totalSolicitudesAbiertas = 0;
    if (solicitudesGlobalesSnap && typeof solicitudesGlobalesSnap.forEach === 'function') {
        solicitudesGlobalesSnap.forEach((doc) => {
            const s = doc.data() || {};
            const st = String(s.estado || 'pendiente').trim().toLowerCase();
            if (st === 'resuelta' || st === 'cerrada') return;
            totalSolicitudesAbiertas += 1;
            const cid = String(s.clienteId || '').trim();
            if (cid) requestsByClient.set(cid, (requestsByClient.get(cid) || 0) + 1);
        });
    }

    let activos = 0;
    let pendienteCarpeta = 0;
    let suspendidos = 0;
    let onboardingPendiente = 0;
    const items = [];

    if (clientesSnap && typeof clientesSnap.forEach === 'function') {
        clientesSnap.forEach((doc) => {
            const d = doc.data() || {};
            const opStatus = clientDirectory.normalizeClientOperationalStatus({ ...d, id: doc.id });
            const onbDone = clientOnboarding.isOnboardingCompleted(d);
            const health = clientDirectory.evaluateClientHealth({ ...d, id: doc.id });
            const alertasPendientes = alertsByClient.get(doc.id) || 0;
            const solicitudesAbiertas = requestsByClient.get(doc.id) || 0;

            if (opStatus.code === 'suspendido') suspendidos += 1;
            else if (opStatus.code === 'pendiente_carpeta') pendienteCarpeta += 1;
            else activos += 1;
            if (!onbDone) onboardingPendiente += 1;

            const priorityScore =
                (alertasPendientes * 10) +
                (solicitudesAbiertas * 6) +
                (opStatus.code === 'pendiente_carpeta' ? 4 : 0) +
                (!onbDone ? 3 : 0);

            items.push({
                clienteId: doc.id,
                rut: String(d.rut || doc.id).trim(),
                razonSocial: String(d.razonSocial || '').trim(),
                regimenTributario: honorariosDomain.normalizeRegimenTributario(d.regimenTributario || d.regimen),
                estadoOperativo: opStatus.code,
                onboardingCompleted: onbDone,
                alertasPendientes,
                solicitudesAbiertas,
                semaforo: {
                    code: health.general.code,
                    label: health.general.label,
                    tone: health.general.tone
                },
                _priorityScore: priorityScore
            });
        });
    }

    items.sort((a, b) => (b._priorityScore - a._priorityScore) || a.razonSocial.localeCompare(b.razonSocial, 'es'));

    const clientesPrioritarios = items.slice(0, 20).map(({ _priorityScore, ...rest }) => rest);

    return {
        status: 200,
        body: {
            success: true,
            mode: 'cartera',
            generadoEn: now.toISOString(),
            periodoActual: currentPeriodo,
            cartera: {
                totalClientes: items.length,
                activos,
                pendienteCarpeta,
                suspendidos,
                onboardingPendiente,
                alertasAbiertas: totalAlertasAbiertas,
                solicitudesAbiertas: totalSolicitudesAbiertas
            },
            clientesPrioritarios
        }
    };
}

module.exports = {
    buildClientSnapshot,
    buildAdminBrief
};
