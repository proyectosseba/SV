/**
 * @module clientDirectory (SVClientDirectory)
 * @description Helpers compartidos (UMD: navegador + Node) para el Directorio de Clientes:
 *              normalización y validación RUT/DV (módulo 11), sincronización de cliente activo,
 *              semáforo honesto de estado operativo y módulos, búsqueda/filtros y validación de edición.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SVClientDirectory = factory();
    }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const REGIMEN_PRO_PYME = 'PRO_PYME_GENERAL';
    const REGIMEN_PRO_PYME_TRANSPARENTE = 'PRO_PYME_TRANSPARENTE';
    const REGIMEN_GENERAL = 'REGIMEN_GENERAL';
    const REGIMEN_HONORARIOS = 'SEGUNDA_CATEGORIA_HONORARIOS';
    const ALLOWED_OPERATIONAL_STATES = new Set(['activo', 'suspendido', 'pendiente_carpeta', 'pendiente_revision']);

    function sanitizeRutRaw(value) {
        const raw = String(value || '').trim();
        if (!raw || /^(undefined|null|nan|n\/a|rut cliente actual)$/i.test(raw)) return '';
        return raw;
    }

    function normalizeRutKey(value) {
        const raw = sanitizeRutRaw(value);
        if (!raw) return '';
        return raw.replace(/[^0-9kK]/g, '').toUpperCase();
    }

    function formatRut(value) {
        const clean = normalizeRutKey(value);
        if (clean.length < 2) return clean;
        const verifier = clean.slice(-1);
        let body = clean.slice(0, -1);
        let formattedBody = '';
        while (body.length > 3) {
            formattedBody = `.${body.slice(-3)}${formattedBody}`;
            body = body.slice(0, -3);
        }
        return `${body}${formattedBody}-${verifier}`;
    }

    function computeRutDv(bodyDigits) {
        const digits = String(bodyDigits || '').replace(/\D/g, '');
        if (digits.length < 7 || digits.length > 8) return '';
        let sum = 0;
        let factor = 2;
        for (let i = digits.length - 1; i >= 0; i -= 1) {
            sum += Number(digits[i]) * factor;
            factor = factor === 7 ? 2 : factor + 1;
        }
        const remainder = 11 - (sum % 11);
        if (remainder === 11) return '0';
        if (remainder === 10) return 'K';
        return String(remainder);
    }

    function validateRutDv(value) {
        const clean = normalizeRutKey(value);
        if (!clean) {
            return { valid: false, status: 'pendiente', formatted: '', normalized: '', expectedDv: '' };
        }
        if (clean.length < 8 || clean.length > 9 || !/^\d{7,8}[0-9K]$/.test(clean)) {
            return { valid: false, status: 'dv_invalido', formatted: formatRut(clean), normalized: clean, expectedDv: '' };
        }
        const body = clean.slice(0, -1);
        const dv = clean.slice(-1);
        const expectedDv = computeRutDv(body);
        const valid = Boolean(expectedDv && dv === expectedDv);
        return {
            valid,
            status: valid ? 'valido' : 'dv_invalido',
            formatted: formatRut(clean),
            normalized: clean,
            expectedDv
        };
    }

    /**
     * Construye representación visual discreta para el chip de validación RUT/DV:
     * - RUT vacío o incompleto: aviso claro (`warning`).
     * - RUT con formato completo pero DV observado (p. ej. datos de prueba): tono neutro/discreto (`muted`)
     *   con detalle técnico módulo 11 en `tooltip`, sin competir con el estado operativo ni el semáforo.
     * - RUT válido: indicador sutil (`subtle_ok`).
     */
    function describeRutBadge(rutInput) {
        const check = (rutInput && typeof rutInput === 'object' && 'status' in rutInput)
            ? rutInput
            : validateRutDv(rutInput);

        if (check.status === 'pendiente') {
            return {
                tone: 'warning',
                label: '⚠ Sin RUT',
                tooltip: 'RUT no informado. Completa el RUT del cliente.',
                status: 'pendiente'
            };
        }

        if (check.status === 'dv_invalido') {
            if (!check.expectedDv) {
                return {
                    tone: 'warning',
                    label: '⚠ RUT incompleto',
                    tooltip: 'El RUT está incompleto o tiene un formato inválido.',
                    status: 'incompleto'
                };
            }
            return {
                tone: 'muted',
                label: 'DV observado',
                tooltip: `Dígito verificador observado según módulo 11 (esperado: ${check.expectedDv}). No bloquea lectura ni edición.`,
                status: 'dv_observado'
            };
        }

        return {
            tone: 'subtle_ok',
            label: '✓ DV válido',
            tooltip: 'RUT y dígito verificador válidos (módulo 11).',
            status: 'valido'
        };
    }

    function isSameClientRut(a, b) {
        const normA = normalizeRutKey(a);
        const normB = normalizeRutKey(b);
        return Boolean(normA && normB && normA === normB);
    }

    function normalizeRegimen(value) {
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

    /**
     * Normaliza el estado operativo de carpeta del cliente (`activo` | `suspendido` | `pendiente_carpeta`).
     */
    function normalizeClientOperationalStatus(cliente) {
        const c = cliente && typeof cliente === 'object' ? cliente : {};
        const rawEstado = String(c.estado || '').trim().toLowerCase();
        const rutVal = sanitizeRutRaw(c.rut || c.RUT_EMPRESA || c.rut_empresa || c.id);

        if (rawEstado === 'suspendido' || rawEstado === 'inactivo') {
            return { code: 'suspendido', label: 'Suspendido', tone: 'danger' };
        }
        if (
            rawEstado === 'pendiente_carpeta' ||
            rawEstado === 'pendiente_revision' ||
            rawEstado === 'pendiente' ||
            !rutVal
        ) {
            return { code: 'pendiente_carpeta', label: 'Pendiente de carpeta', tone: 'warning' };
        }
        return { code: 'activo', label: 'Activo', tone: 'success' };
    }

    /**
     * Evalúa el semáforo honesto de estado general y por módulo, evitando mostrar chips verdes
     * de "Sin alertas" o "Al día" cuando no existen movimientos cargados o falta cierre.
     */
    function evaluateClientHealth(cliente) {
        const c = cliente && typeof cliente === 'object' ? cliente : {};
        const opStatus = normalizeClientOperationalStatus(c);
        const regimen = normalizeRegimen(c.regimenTributario || c.regimen_tributario || c.REGIMEN_TRIBUTARIO);
        const resumen = (c.resumenAlertas && typeof c.resumenAlertas === 'object') ? c.resumenAlertas : {};

        const countTesoreria = Math.max(0, Number(resumen.tesoreria) || 0);
        const countImpuestos = Math.max(0, Number(resumen.impuestos) || 0);
        const countRemuneraciones = Math.max(0, Number(resumen.remuneraciones) || 0);
        const countDocumentos = Math.max(0, Number(resumen.documentos) || 0);
        const countHonorarios = Math.max(0, Number(resumen.honorarios) || 0);
        const totalAlertas = countTesoreria + countImpuestos + countRemuneraciones + countDocumentos + countHonorarios;

        const rawEstadoGeneral = String(resumen.estadoGeneral || '').trim().toLowerCase();
        const hasVerifiedUpToDate = opStatus.code === 'activo' && rawEstadoGeneral === 'al_dia' && totalAlertas === 0;

        let general;
        if (opStatus.code === 'suspendido') {
            general = {
                code: 'suspendido',
                label: 'Suspendido',
                detail: 'Operación pausada por el estudio',
                tone: 'danger'
            };
        } else if (opStatus.code === 'pendiente_carpeta') {
            general = {
                code: 'pendiente_carpeta',
                label: 'Pendiente de carpeta',
                detail: 'Falta revisión o documentación base',
                tone: 'warning'
            };
        } else if (totalAlertas > 0 || rawEstadoGeneral === 'requiere_accion') {
            general = {
                code: 'requiere_accion',
                label: 'Requiere acción',
                detail: totalAlertas > 0 ? `${totalAlertas} alerta(s) pendiente(s)` : 'Con observaciones activas',
                tone: 'danger'
            };
        } else if (hasVerifiedUpToDate) {
            general = {
                code: 'al_dia',
                label: 'Al día',
                detail: 'Movimientos verificados sin alertas',
                tone: 'success'
            };
        } else {
            general = {
                code: 'pendiente_carga',
                label: 'Sin datos / Pendiente carga',
                detail: 'Sin movimientos ni cierre aprobado',
                tone: 'neutral'
            };
        }

        const isHonorarios = regimen === REGIMEN_HONORARIOS;

        function buildModuleChip(key, icon, label, count, applicable) {
            if (!applicable) {
                return {
                    key,
                    label: `${icon} ${label}: No aplica`,
                    tone: 'muted',
                    count: 0,
                    state: 'not_applicable'
                };
            }
            if (count > 0) {
                return {
                    key,
                    label: `${icon} ${label}: ${count} ${count === 1 ? 'alerta' : 'alertas'}`,
                    tone: count >= 2 ? 'danger' : 'warning',
                    count,
                    state: 'alerts'
                };
            }
            if (hasVerifiedUpToDate) {
                return {
                    key,
                    label: `${icon} ${label}: Al día`,
                    tone: 'success',
                    count: 0,
                    state: 'ok'
                };
            }
            return {
                key,
                label: `${icon} ${label}: Sin datos`,
                tone: 'neutral',
                count: 0,
                state: 'no_data'
            };
        }

        const modules = [
            buildModuleChip('tesoreria', '💰', 'Tesorería', countTesoreria, true),
            buildModuleChip('impuestos', '📄', 'Impuestos', countImpuestos, !isHonorarios),
            buildModuleChip('remuneraciones', '👥', 'Remuneraciones', countRemuneraciones, !isHonorarios)
        ];

        if (isHonorarios) {
            modules.push(buildModuleChip('honorarios', '🧾', 'Honorarios', countHonorarios, true));
        }

        return {
            operationalStatus: opStatus,
            regimen,
            general,
            totalAlertas,
            modules
        };
    }

    /**
     * Filtra la lista de clientes por buscador (RUT o razón social/contacto), régimen,
     * estado operativo/carpeta y filtro rápido de módulo con alertas.
     */
    function filterDirectoryClients(clientes, criteria = {}) {
        const pool = Array.isArray(clientes) ? clientes : [];
        const rawSearch = String(criteria.search || '').trim().toLowerCase();
        const searchNormRut = normalizeRutKey(rawSearch);
        const regimenFilter = String(criteria.regimen || 'todos').trim().toUpperCase();
        const estadoFilter = String(criteria.estado || 'todos').trim().toLowerCase();
        const moduleFilter = criteria.moduleFilter ? String(criteria.moduleFilter).trim().toLowerCase() : '';
        const alertIdsByType = criteria.alertClientIdsByType || null;

        return pool.filter((c) => {
            if (!c || typeof c !== 'object') return false;
            const rutRaw = sanitizeRutRaw(c.rut || c.RUT_EMPRESA || c.rut_empresa || c.id);
            const rutNorm = normalizeRutKey(rutRaw);
            const nombre = String(c.razonSocial || c.razon_social || c.nombre || c.NOMBRE_EMPRESA || '').toLowerCase();
            const contacto = String(c.nombreContacto || c.contacto || '').toLowerCase();
            const email = String(c.email || c.correo || '').toLowerCase();

            if (rawSearch) {
                const matchesText = rutRaw.toLowerCase().includes(rawSearch) ||
                    nombre.includes(rawSearch) ||
                    contacto.includes(rawSearch) ||
                    email.includes(rawSearch);
                const matchesNormRut = Boolean(searchNormRut && rutNorm && rutNorm.includes(searchNormRut));
                if (!matchesText && !matchesNormRut) return false;
            }

            const health = evaluateClientHealth(c);

            if (regimenFilter && regimenFilter !== 'TODOS' && health.regimen !== regimenFilter) {
                return false;
            }

            if (estadoFilter && estadoFilter !== 'todos') {
                if (estadoFilter === 'activos_y_pendientes') {
                    if (health.operationalStatus.code === 'suspendido') return false;
                } else {
                    const matchesOp = health.operationalStatus.code === estadoFilter;
                    const matchesGeneral = health.general.code === estadoFilter;
                    if (!matchesOp && !matchesGeneral) return false;
                }
            }

            if (moduleFilter && ['tesoreria', 'impuestos', 'remuneraciones'].includes(moduleFilter)) {
                const ids = alertIdsByType && alertIdsByType[moduleFilter];
                const hasAlert = ids
                    ? ids.has(String(c.id || '')) || ids.has(rutRaw)
                    : Number(c.resumenAlertas && c.resumenAlertas[moduleFilter]) > 0;
                if (!hasAlert) return false;
            }

            return true;
        });
    }

    /**
     * Valida y normaliza el payload de edición de cliente (`PATCH /api/admin/clientes/:clienteId`).
     */
    function validateClientUpdatePayload(input) {
        const body = input && typeof input === 'object' && !Array.isArray(input) ? input : null;
        if (!body) {
            return { valid: false, status: 400, error: 'Datos de actualización inválidos.' };
        }

        const patch = {};

        if (body.razonSocial !== undefined) {
            const rs = String(body.razonSocial || '').trim();
            if (rs.length < 2 || rs.length > 120) {
                return { valid: false, status: 422, error: 'La razón social debe tener entre 2 y 120 caracteres.' };
            }
            patch.razonSocial = rs;
        }

        if (body.nombreContacto !== undefined || body.contacto !== undefined) {
            const contacto = String(body.nombreContacto !== undefined ? body.nombreContacto : body.contacto || '').trim();
            if (contacto.length > 100) {
                return { valid: false, status: 422, error: 'El nombre de contacto no puede superar 100 caracteres.' };
            }
            patch.nombreContacto = contacto;
        }

        if (body.email !== undefined) {
            const email = String(body.email || '').trim().toLowerCase();
            if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
                return { valid: false, status: 422, error: 'Ingresa un correo electrónico válido.' };
            }
            patch.email = email;
        }

        if (body.telefono !== undefined) {
            patch.telefono = String(body.telefono || '').trim().slice(0, 32);
        }

        if (body.direccion !== undefined) {
            patch.direccion = String(body.direccion || '').trim().slice(0, 200);
        }

        if (body.giro !== undefined) {
            patch.giro = String(body.giro || '').trim().slice(0, 140);
        }

        if (body.regimenTributario !== undefined) {
            const reg = normalizeRegimen(body.regimenTributario);
            patch.regimenTributario = reg;
            if (reg === REGIMEN_HONORARIOS) {
                patch.afectoIVA = false;
                patch.tieneTrabajadores = false;
            }
        }

        if (body.estado !== undefined) {
            const rawEstado = String(body.estado || '').trim().toLowerCase();
            if (!ALLOWED_OPERATIONAL_STATES.has(rawEstado)) {
                return {
                    valid: false,
                    status: 422,
                    error: 'Estado de cliente inválido. Valores permitidos: activo, pendiente_carpeta o suspendido.'
                };
            }
            const normalizedEstado = rawEstado === 'pendiente_revision' ? 'pendiente_carpeta' : rawEstado;
            patch.estado = normalizedEstado;
            if (normalizedEstado === 'suspendido') {
                patch.fechaBaja = new Date().toISOString();
            } else if (normalizedEstado === 'activo') {
                patch.reactivadoEn = new Date().toISOString();
            }
        }

        if (body.motivoBaja !== undefined) {
            patch.motivoBaja = String(body.motivoBaja || '').trim().slice(0, 200);
        }

        if (Object.keys(patch).length === 0) {
            return { valid: false, status: 400, error: 'No se enviaron campos válidos para actualizar.' };
        }

        patch.actualizadoEn = new Date().toISOString();
        return { valid: true, value: patch };
    }

    /**
     * Resume conteos operativos del directorio (activos, pendientes de carpeta y suspendidos).
     */
    function summarizeDirectoryCounts(clientes) {
        const list = Array.isArray(clientes) ? clientes : [];
        const counts = { total: list.length, activos: 0, pendientesCarpeta: 0, suspendidos: 0 };
        for (const c of list) {
            const op = normalizeClientOperationalStatus(c);
            if (op.code === 'suspendido') counts.suspendidos += 1;
            else if (op.code === 'pendiente_carpeta') counts.pendientesCarpeta += 1;
            else counts.activos += 1;
        }
        return counts;
    }

    /**
     * Determina si un cliente puede eliminarse definitivamente como registro de prueba
     * sin comprometer integridad contable ni respaldos documentales.
     */
    function evaluateClientDeletionEligibility({ documentos = 0, facturas = 0, asientos = 0 } = {}) {
        const docsCount = Math.max(0, Number(documentos) || 0);
        const invCount = Math.max(0, Number(facturas) || 0);
        const asCount = Math.max(0, Number(asientos) || 0);
        if (docsCount > 0 || invCount > 0 || asCount > 0) {
            return {
                allowed: false,
                status: 409,
                code: 'CLIENT_HAS_HISTORY',
                error: 'Este cliente tiene historial documental o contable. Usa "Dar de baja" (estado Suspendido) para conservar contratos y respaldos en Drive.'
            };
        }
        return { allowed: true };
    }

    const CLIENT_WRITE_PATHS_BLOCKED_WHEN_SUSPENDED = new Set([
        '/api/documentos/upload',
        '/api/cliente/solicitudes',
        '/api/cliente/guardar-trabajador',
        '/api/cliente/guardar-variables',
        '/api/onboarding-tributario',
        '/api/format-cartola'
    ]);

    /**
     * Evalúa si una petición del portal cliente está permitida según su estado operativo.
     * Política: un cliente `suspendido` mantiene acceso de SOLO LECTURA a su historial y documentos,
     * bloqueando limpiamente con HTTP 403 cualquier carga o escritura nueva (sin 500 ni pantallas rotas).
     */
    function evaluateClientPortalAccess({ clientData, method = 'GET', apiPath = '' } = {}) {
        const op = normalizeClientOperationalStatus(clientData);
        const readOnly = op.code === 'suspendido';
        const cleanMethod = String(method || 'GET').trim().toUpperCase();
        const cleanPath = String(apiPath || '').split('?')[0].trim();

        if (readOnly && cleanMethod !== 'GET' && cleanMethod !== 'HEAD' && CLIENT_WRITE_PATHS_BLOCKED_WHEN_SUSPENDED.has(cleanPath)) {
            return {
                allowed: false,
                readOnly: true,
                operationalStatus: op,
                status: 403,
                code: 'CLIENT_SUSPENDED_READ_ONLY',
                error: 'Tu cuenta está en estado Suspendido (solo lectura). Puedes consultar y descargar tus documentos históricos, pero no enviar nuevos archivos ni solicitudes.'
            };
        }

        return {
            allowed: true,
            readOnly,
            operationalStatus: op
        };
    }

    /**
     * Formatea una etiqueta legible de cliente combinando razón social y RUT sin duplicarlos.
     */
    function formatClientContextLabel(rut, name) {
        const cleanRut = sanitizeRutRaw(rut);
        const cleanName = String(name || '').trim();
        if (cleanName && cleanRut) {
            if (normalizeRutKey(cleanName) === normalizeRutKey(cleanRut)) {
                return cleanRut;
            }
            return `${cleanName} (${cleanRut})`;
        }
        return cleanName || cleanRut || 'Cliente sin identificar';
    }

    /**
     * Detecta si el cliente objetivo de un filtro o acción de escritura difiere
     * del cliente activo en el selector global de contexto.
     */
    function detectClientContextMismatch({
        activeClientId = '',
        activeClientName = '',
        targetClientId = '',
        targetClientName = '',
        actionLabel = 'esta acción'
    } = {}) {
        const cleanActiveId = sanitizeRutRaw(activeClientId);
        const cleanTargetId = sanitizeRutRaw(targetClientId);
        const activeLabel = formatClientContextLabel(cleanActiveId, activeClientName);
        const targetLabel = formatClientContextLabel(cleanTargetId, targetClientName);

        if (!cleanActiveId || !cleanTargetId || isSameClientRut(cleanActiveId, cleanTargetId)) {
            return {
                mismatch: false,
                activeClientId: cleanActiveId,
                targetClientId: cleanTargetId,
                activeLabel,
                targetLabel,
                bannerText: '',
                confirmMessage: ''
            };
        }

        const cleanAction = String(actionLabel || 'esta acción').trim();
        return {
            mismatch: true,
            activeClientId: cleanActiveId,
            targetClientId: cleanTargetId,
            activeLabel,
            targetLabel,
            bannerText: `Viendo filtro de ${targetLabel} · Contexto global: ${activeLabel}`,
            confirmMessage:
                `⚠️ Desfase de cliente detectado\n\n` +
                `Tu contexto activo es ${activeLabel}, pero ${cleanAction} afectará a ${targetLabel}.\n\n` +
                `¿Deseas continuar de todas formas?`
        };
    }

    /**
     * Resuelve el valor que debe tomar el filtro local de cliente en Gestión Documental
     * cuando el usuario cambia el selector global:
     * - Si estaba en modo transversal ("Todos los Clientes", valor vacío), lo mantiene en "".
     * - Si estaba filtrado a un cliente individual, lo sincroniza al nuevo contexto global.
     */
    function resolveSyncedDocFilterValue(currentDocFilterValue, nextGlobalClientId) {
        const current = sanitizeRutRaw(currentDocFilterValue);
        const next = sanitizeRutRaw(nextGlobalClientId);
        if (!current) return '';
        return next || '';
    }

    return {
        REGIMEN_PRO_PYME,
        REGIMEN_HONORARIOS,
        ALLOWED_OPERATIONAL_STATES,
        CLIENT_WRITE_PATHS_BLOCKED_WHEN_SUSPENDED,
        normalizeRutKey,
        formatRut,
        computeRutDv,
        validateRutDv,
        describeRutBadge,
        isSameClientRut,
        formatClientContextLabel,
        detectClientContextMismatch,
        resolveSyncedDocFilterValue,
        normalizeRegimen,
        normalizeClientOperationalStatus,
        evaluateClientHealth,
        evaluateClientPortalAccess,
        filterDirectoryClients,
        summarizeDirectoryCounts,
        evaluateClientDeletionEligibility,
        validateClientUpdatePayload
    };
}));
