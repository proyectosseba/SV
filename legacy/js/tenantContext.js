/**
 * @module tenantContext (SVTenantContext)
 * @description Gestor global de cliente/tenant activo para el Portal Contador y visibilidad por régimen tributario.
 *
 * Responsabilidades y efectos secundarios:
 * - Persiste el `clienteId` activo EXCLUSIVAMENTE en `sessionStorage` por pestaña (`sv_admin_active_tenant_id`);
 *   nunca en query params de URL ni como valor fijo en la base de datos.
 * - Al cambiar de cliente (`switchTenant`): verifica cambios/períodos sin guardar (`hasUnsavedChanges`), pide
 *   confirmación al usuario, ejecuta todos los limpiadores registrados (`onClearState`) para evitar fugas entre
 *   tenants y sincroniza el header y los selectores atajo de módulos operativos.
 * - `requireActiveTenant()` bloquea cualquier escritura operativa si no hay un cliente válido seleccionado.
 * - `getModuleVisibilityForRegimen()` oculta RCV/F29 IVA/Remuneraciones cuando el cliente es `SEGUNDA_CATEGORIA_HONORARIOS`,
 *   manteniendo Dashboard, Centro de Alertas y Calendario como vistas consolidadas de cartera.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SVTenantContext = factory();
    }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const STORAGE_KEY = 'sv_admin_active_tenant_id';
    const REGIMEN_PRO_PYME = 'PRO_PYME_GENERAL';
    const REGIMEN_PRO_PYME_TRANSPARENTE = 'PRO_PYME_TRANSPARENTE';
    const REGIMEN_GENERAL = 'REGIMEN_GENERAL';
    const REGIMEN_HONORARIOS = 'SEGUNDA_CATEGORIA_HONORARIOS';

    const CONSOLIDATED_VIEWS = new Set([
        'view-gestion-central',
        'view-dashboard',
        'view-alertas',
        'view-calendario',
        'view-directorio',
        'view-reportes',
        'view-mi-negocio',
        'view-configuracion'
    ]);

    const OPERATIONAL_VIEWS = new Set([
        'view-conciliacion',
        'view-rcv-global',
        'view-impuestos',
        'view-contabilidad-global',
        'view-remuneraciones',
        'view-honorarios',
        'view-client-detail'
    ]);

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

    function normalizeClientKey(value) {
        const raw = String(value || '').trim();
        if (!raw || /^(undefined|null|nan|n\/a|rut cliente actual)$/i.test(raw)) return '';
        return raw;
    }

    function getModuleVisibilityForRegimen(regimen) {
        const norm = normalizeRegimen(regimen);
        if (norm === REGIMEN_HONORARIOS) {
            return {
                regimen: norm,
                adminHiddenViews: ['view-rcv-global', 'view-impuestos', 'view-remuneraciones'],
                clientHiddenViews: ['view-ventas', 'view-compras', 'view-impuestos', 'view-remuneraciones', 'view-pagos-proveedores'],
                honorariosEnabled: true
            };
        }
        return {
            regimen: norm,
            adminHiddenViews: [],
            clientHiddenViews: ['view-honorarios-cliente'],
            honorariosEnabled: false
        };
    }

    const SELECTOR_REGIME_POLICY = Object.freeze({
        'admin-rem-filter-cliente': 'FIRST_CATEGORY_ONLY',
        'admin-rem-empresa': 'FIRST_CATEGORY_ONLY',
        'admin-rcv-rut': 'FIRST_CATEGORY_ONLY',
        'imp-rut-cliente': 'FIRST_CATEGORY_ONLY',
        'admin-honorarios-rut': 'HONORARIOS_ONLY'
    });

    function isClientEligibleForSelector(selectorId, cliente) {
        if (!cliente) return false;
        const policy = SELECTOR_REGIME_POLICY[String(selectorId || '').trim()] || 'ALL';
        if (policy === 'ALL') return true;
        const norm = normalizeRegimen(cliente.regimenTributario || cliente.regimen_tributario || cliente.REGIMEN_TRIBUTARIO);
        if (policy === 'HONORARIOS_ONLY') return norm === REGIMEN_HONORARIOS;
        if (policy === 'FIRST_CATEGORY_ONLY') return norm !== REGIMEN_HONORARIOS;
        return true;
    }

    function filterClientsForSelector(selectorId, clientes) {
        if (!Array.isArray(clientes)) return [];
        return clientes.filter(c => isClientEligibleForSelector(selectorId, c));
    }

    function createTenantContextManager(options = {}) {
        const storage = options.storage !== undefined
            ? options.storage
            : (typeof sessionStorage !== 'undefined' ? sessionStorage : null);

        let activeClientId = '';
        let activeClient = null;
        let clientsList = [];
        const dirtyKeys = new Set();
        const clearListeners = [];
        const changeListeners = [];

        function readStoredId() {
            if (!storage || typeof storage.getItem !== 'function') return '';
            try {
                return normalizeClientKey(storage.getItem(STORAGE_KEY));
            } catch (_) {
                return '';
            }
        }

        function writeStoredId(id) {
            if (!storage) return;
            try {
                if (id) {
                    if (typeof storage.setItem === 'function') storage.setItem(STORAGE_KEY, id);
                } else if (typeof storage.removeItem === 'function') {
                    storage.removeItem(STORAGE_KEY);
                }
            } catch (_) { /* noop */ }
        }

        function resolveClient(clientId, list) {
            const target = normalizeClientKey(clientId);
            if (!target) return null;
            const pool = Array.isArray(list) ? list : clientsList;
            const compact = target.replace(/[.\-\s]/g, '').toUpperCase();
            return pool.find(c => {
                if (!c) return false;
                const candidates = [c.id, c.rut, c.RUT_EMPRESA, c.rut_empresa].filter(Boolean);
                return candidates.some(v => String(v).trim() === target || String(v).replace(/[.\-\s]/g, '').toUpperCase() === compact);
            }) || null;
        }

        function enrichClient(c) {
            if (!c) return null;
            const rut = normalizeClientKey(c.rut || c.RUT_EMPRESA || c.rut_empresa || c.id);
            return {
                ...c,
                id: normalizeClientKey(c.id || rut),
                rut,
                razonSocial: c.razonSocial || c.razon_social || c.nombre || c.NOMBRE_EMPRESA || rut,
                regimenTributario: normalizeRegimen(c.regimenTributario || c.regimen_tributario || c.REGIMEN_TRIBUTARIO)
            };
        }

        function setClients(clientes) {
            clientsList = Array.isArray(clientes) ? clientes.map(enrichClient).filter(Boolean) : [];
            const storedId = activeClientId || readStoredId();
            if (storedId) {
                const found = resolveClient(storedId, clientsList);
                if (found) {
                    activeClientId = found.rut || found.id;
                    activeClient = found;
                    writeStoredId(activeClientId);
                } else {
                    // Cliente guardado en pestaña ya no existe en BD -> limpiar contexto
                    activeClientId = '';
                    activeClient = null;
                    writeStoredId('');
                }
            }
            return { activeClientId, activeClient };
        }

        function markDirty(key) {
            if (key) dirtyKeys.add(String(key));
        }

        function clearDirty(key) {
            if (key) {
                dirtyKeys.delete(String(key));
            } else {
                dirtyKeys.clear();
            }
        }

        function hasUnsavedChanges() {
            return dirtyKeys.size > 0;
        }

        function onClearState(fn) {
            if (typeof fn === 'function' && !clearListeners.includes(fn)) {
                clearListeners.push(fn);
            }
        }

        function onChange(fn) {
            if (typeof fn === 'function' && !changeListeners.includes(fn)) {
                changeListeners.push(fn);
            }
        }

        function runClearListeners(prevId, nextId) {
            for (const fn of clearListeners) {
                try { fn({ prevClientId: prevId, nextClientId: nextId }); } catch (_) { /* noop */ }
            }
        }

        function switchTenant(nextClientId, switchOptions = {}) {
            const target = normalizeClientKey(nextClientId);
            const prevId = activeClientId;

            if (target === prevId && !switchOptions.force) {
                return { switched: false, reason: 'unchanged', activeClientId, activeClient };
            }

            if (prevId && hasUnsavedChanges() && !switchOptions.skipConfirm) {
                const confirmFn = switchOptions.confirmFn || (typeof window !== 'undefined' && typeof window.confirm === 'function' ? window.confirm.bind(window) : null);
                const message = 'Tienes cambios o períodos sin guardar para el cliente actual. Si cambias de cliente se limpiarán los datos no guardados. ¿Deseas continuar?';
                if (confirmFn && !confirmFn(message)) {
                    return { switched: false, reason: 'cancelled_unsaved', activeClientId, activeClient };
                }
            }

            let resolved = null;
            if (target) {
                resolved = resolveClient(target, switchOptions.clients || clientsList);
                if (!resolved && switchOptions.fallbackClient) {
                    resolved = enrichClient(switchOptions.fallbackClient);
                }
                if (!resolved) {
                    return {
                        switched: false,
                        reason: 'invalid_client',
                        error: 'El cliente seleccionado no es válido o ya no está disponible.',
                        activeClientId,
                        activeClient
                    };
                }
            }

            // Limpiar estado y dirty flags del tenant anterior
            dirtyKeys.clear();
            runClearListeners(prevId, resolved ? (resolved.rut || resolved.id) : '');

            activeClient = resolved;
            activeClientId = resolved ? (resolved.rut || resolved.id) : '';
            writeStoredId(activeClientId);

            for (const fn of changeListeners) {
                try { fn({ prevClientId: prevId, activeClientId, activeClient }); } catch (_) { /* noop */ }
            }

            return { switched: true, prevClientId: prevId, activeClientId, activeClient };
        }

        function requireActiveTenant(explicitClientId) {
            const candidate = normalizeClientKey(explicitClientId) || activeClientId;
            if (!candidate) {
                return {
                    allowed: false,
                    error: 'Selecciona un cliente válido en el selector superior antes de realizar cambios.'
                };
            }
            const found = resolveClient(candidate, clientsList);
            if (clientsList.length > 0 && !found) {
                return {
                    allowed: false,
                    error: 'El cliente seleccionado no existe en el directorio activo. Vuelve a seleccionarlo.'
                };
            }
            return {
                allowed: true,
                clientId: found ? (found.rut || found.id) : candidate,
                client: found || activeClient
            };
        }

        function getState() {
            return {
                activeClientId,
                activeClient,
                regimen: activeClient ? activeClient.regimenTributario : null,
                hasUnsavedChanges: hasUnsavedChanges(),
                dirtyKeys: Array.from(dirtyKeys)
            };
        }

        function reset() {
            const prevId = activeClientId;
            dirtyKeys.clear();
            activeClientId = '';
            activeClient = null;
            writeStoredId('');
            runClearListeners(prevId, '');
        }

        return {
            STORAGE_KEY,
            setClients,
            switchTenant,
            requireActiveTenant,
            markDirty,
            clearDirty,
            hasUnsavedChanges,
            onClearState,
            onChange,
            getState,
            reset
        };
    }

    return {
        STORAGE_KEY,
        REGIMEN_PRO_PYME,
        REGIMEN_HONORARIOS,
        CONSOLIDATED_VIEWS,
        OPERATIONAL_VIEWS,
        normalizeRegimen,
        getModuleVisibilityForRegimen,
        SELECTOR_REGIME_POLICY,
        isClientEligibleForSelector,
        filterClientsForSelector,
        isConsolidatedView: (viewId) => CONSOLIDATED_VIEWS.has(String(viewId || '')),
        isOperationalView: (viewId) => OPERATIONAL_VIEWS.has(String(viewId || '')),
        createTenantContextManager
    };
}));
