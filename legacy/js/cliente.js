/**
 * @file cliente.js
 * @description Lógica del Portal Cliente (SV Contabilidades): resumen ejecutivo aislado por tenant,
 *              adaptación por régimen (`PRO_PYME_GENERAL` vs `SEGUNDA_CATEGORIA_HONORARIOS`),
 *              sanitización de errores (`SVErrorSanitizer`) y consumo de vistas aprobadas (`/api/cliente/*`).
 *
 * Reglas front-office:
 * - Nunca renderiza `error.message` ni errores del SDK directamente en tablas, modales o alertas.
 * - Solo consume F29 en estados aprobados/declarados/pagados y boletas de honorarios con `aprobada === true`.
 */
import { initChatbot } from './modules/chatbot.js';
import {
    formatClp,
    calcHonorariosFromBruto,
    calcHonorariosFromLiquido,
    calcIvaFromNeto,
    calcIvaFromBruto,
    resolveDefaultPpmRate,
    calcF29Simulado,
    calcCostoTrabajador,
    calcRentaHonorarios,
    getRegimenEducativo,
    getGuiasEducativas
} from './modules/calculadorasTributarias.js';

function escapeClientHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function formatRegimenLabel(code) {
    const raw = String(code || '').trim();
    if (!raw) return 'No configurado';
    const map = {
        SEGUNDA_CATEGORIA_HONORARIOS: 'Segunda Categoría (Honorarios)',
        PRO_PYME_GENERAL: 'Pro Pyme General (14 D3)',
        PRO_PYME_TRANSPARENTE: 'Pro Pyme Transparente (14 D8)',
        REGIMEN_GENERAL: 'Régimen General (14 A)',
        RENTA_PRESUNTA: 'Renta Presunta'
    };
    return map[raw.toUpperCase()] || raw.replace(/_/g, ' ');
}

function inferClientToastType(message) {
    const text = String(message || '').toLowerCase();
    if (/error|no se pudo|no pudimos|inválid|excede|rechazad|vacío|suspendid|expir/.test(text)) return 'error';
    if (/selecciona|completa|debe|falta|mínimo|duplicad|marcar|por favor/.test(text)) return 'warning';
    if (/enviad|confirmad|completad|subid|éxito|guardad|actualizad|procesad|aprob/.test(text)) return 'success';
    return 'info';
}

window.showClientToast = function (message, type, durationMs = 4600) {
    const container = document.getElementById('sv-toast-container');
    if (!container) return;
    const resolvedType = type || inferClientToastType(message);
    const styles = {
        success: { bg: '#ffffff', border: '#e5e7eb', accent: '#16a34a', icon: 'fa-check-circle', color: '#16a34a' },
        error:   { bg: '#ffffff', border: '#e5e7eb', accent: '#dc2626', icon: 'fa-exclamation-circle', color: '#dc2626' },
        warning: { bg: '#ffffff', border: '#e5e7eb', accent: '#d97706', icon: 'fa-exclamation-triangle', color: '#d97706' },
        info:    { bg: '#ffffff', border: '#e5e7eb', accent: '#9c02ba', icon: 'fa-info-circle', color: '#9c02ba' }
    };
    const s = styles[resolvedType] || styles.info;
    const toast = document.createElement('div');
    toast.setAttribute('role', 'status');
    toast.style.cssText = `pointer-events:auto; background:${s.bg}; border:1px solid ${s.border}; border-left:4px solid ${s.accent}; color:#212529; padding:12px 16px; border-radius:12px; font-size:13px; line-height:1.45; display:flex; align-items:flex-start; gap:10px; box-shadow:0 12px 28px rgba(15,23,42,0.14); transition:opacity .25s ease, transform .25s ease; white-space:pre-line;`;
    toast.innerHTML = `<i class="fas ${s.icon}" style="color:${s.color}; margin-top:2px; font-size:15px;"></i><span style="flex:1; color:#212529;">${escapeClientHtml(message)}</span>`;
    container.appendChild(toast);
    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-6px)';
        setTimeout(() => toast.remove(), 260);
    }, durationMs);
};

// Reemplaza alert() dentro del módulo Portal Cliente por Toasts no bloqueantes
function alert(message) {
    if (typeof window !== 'undefined' && typeof window.showClientToast === 'function' && document.getElementById('sv-toast-container')) {
        window.showClientToast(String(message ?? ''));
        return;
    }
    if (typeof window !== 'undefined' && typeof window.alert === 'function') {
        window.alert(message);
    }
}

function safeClientError(err, fallback = 'No se pudo completar la operación. Intenta nuevamente.', httpStatus) {
    if (typeof window !== 'undefined' && window.SVErrorSanitizer) {
        return window.SVErrorSanitizer.handleUiError(err, fallback, { httpStatus });
    }
    return fallback;
}

async function getClientAuthToken() {
    if (typeof window !== 'undefined' && window.SVErrorSanitizer && window.SVErrorSanitizer.isSessionExpiredHandled()) {
        throw window.SVErrorSanitizer.buildSessionExpiredError();
    }
    const authInstance = typeof firebase !== 'undefined' && firebase.auth ? firebase.auth() : null;
    const currentUser = authInstance ? authInstance.currentUser : null;
    if (!currentUser) {
        if (typeof window !== 'undefined' && window.SVErrorSanitizer) {
            window.SVErrorSanitizer.handleExpiredSession({ auth: authInstance });
            throw window.SVErrorSanitizer.buildSessionExpiredError();
        }
        throw new Error('Tu sesión expiró por seguridad. Vuelve a iniciar sesión para continuar.');
    }
    try {
        return await currentUser.getIdToken();
    } catch (tokenErr) {
        if (typeof window !== 'undefined' && window.SVErrorSanitizer) {
            if (window.SVErrorSanitizer.isSessionExpiredError(tokenErr)) {
                window.SVErrorSanitizer.handleExpiredSession({ error: tokenErr, auth: authInstance });
                throw window.SVErrorSanitizer.buildSessionExpiredError();
            }
            throw new Error(window.SVErrorSanitizer.sanitizeErrorMessage(tokenErr, 'No pudimos validar tu sesión.'));
        }
        throw new Error('Tu sesión expiró por seguridad. Vuelve a iniciar sesión para continuar.');
    }
}

window.getLoggedRut = function() {
    return localStorage.getItem('rutCliente') || '';
};

// Webhook externo removido del frontend por seguridad; toda comunicacion pasa por /api en el backend.

let dashboardDataCache = [];
let currentDashboardTab = 'pendientes';

function clearClientTenantState() {
    dashboardDataCache = [];
    if (typeof currentFileToUpload !== 'undefined') currentFileToUpload = null;
    if (typeof window !== 'undefined') {
        window.facturasCliDTE = [];
        window.clientSessionReady = false;
    }
    try { localStorage.removeItem('rutCliente'); } catch (_) {}
}

if (typeof window !== 'undefined' && window.SVErrorSanitizer) {
    window.SVErrorSanitizer.registerTenantStateCleaner(clearClientTenantState);
}

document.addEventListener('DOMContentLoaded', () => {
    // Inicializar Chatbot en modo Portal Cliente
    initChatbot({ mode: 'client' });

    // Navegación SPA (Intercambio de Módulos)
    const navLinks = document.querySelectorAll('.nav-link');
    const moduleViews = document.querySelectorAll('.module-view');
    const topbarTitle = document.querySelector('.topbar-title');

    navLinks.forEach(link => {
        link.addEventListener('click', (e) => {
            // Quitar clase active de todos los links, sub-items y menu-items
            document.querySelectorAll('.nav-link, .menu-item, .sub-item').forEach(el => el.classList.remove('active'));
            // Agregar active al link actual
            link.classList.add('active');
            
            // Si el link actual es un sub-item, agregar active al padre menu-item si existe
            if (link.classList.contains('sub-item')) {
                const parentMenu = link.closest('.sub-menu')?.previousElementSibling;
                if (parentMenu && parentMenu.classList.contains('menu-item')) {
                    parentMenu.classList.add('active');
                }
            }
            
            // Ocultar todas las vistas
            moduleViews.forEach(view => {
                view.style.display = 'none';
                view.classList.remove('active');
            });
            
            // Mostrar la vista objetivo
            const targetId = link.getAttribute('data-view');
            const targetView = document.getElementById(targetId);
            if (targetView) {
                targetView.style.display = 'block';
                targetView.classList.add('active');
                
                if (targetId === 'view-dashboard') loadDashboardData();
                if (targetId === 'view-conciliacion') loadDashboardData();
                if (targetId === 'view-impuestos') loadImpuestos();
                if (targetId === 'view-honorarios-cliente') loadHonorariosCliente();
                if (targetId === 'view-ventas') loadVentas();
                if (targetId === 'view-compras') loadCompras();
                if (targetId === 'view-contabilidad') loadContabilidad();
                if (targetId === 'view-remuneraciones') {
                    loadRemuneracionesCliente();
                    if (typeof loadMisTrabajadoresCliente === 'function') loadMisTrabajadoresCliente();
                }
                if (targetId === 'view-documentos') loadMisDocumentos();
                if (targetId === 'view-firmas' && typeof loadMisFirmas === 'function') loadMisFirmas();
                if (targetId === 'view-solicitudes' && typeof loadMisSolicitudes === 'function') loadMisSolicitudes();
                if (targetId === 'view-notificaciones' && typeof loadClientNotifications === 'function') loadClientNotifications();
                if (targetId === 'view-flujo-caja') loadFlujoCaja();
                if (targetId === 'view-pagos-proveedores') loadPagosProveedores();
                if (targetId === 'view-reportes') loadReportes();
                if (targetId === 'view-herramientas' && typeof window.renderClientToolsAndGuides === 'function') {
                    window.renderClientToolsAndGuides();
                }
            }

            // Actualizar título de la barra superior
            const newTitle = link.getAttribute('data-title');
            if (newTitle) {
                topbarTitle.innerText = newTitle;
            }
        });
    });

    const btnRefreshDashboard = document.getElementById('btn-refresh-dashboard');
    if (btnRefreshDashboard) {
        btnRefreshDashboard.addEventListener('click', loadDashboardData);
    }

    const btnExportDashboard = document.getElementById('btn-export-dashboard');
    if (btnExportDashboard) {
        btnExportDashboard.addEventListener('click', exportDashboardToExcel);
    }

    const dashTabs = document.querySelectorAll('.dash-tab');
    dashTabs.forEach(btn => {
        btn.addEventListener('click', () => {
            dashTabs.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            
            if (typeof currentDashboardTab !== 'undefined') {
                currentDashboardTab = btn.getAttribute('data-dash-tab');
                if (typeof renderDashboardTable === 'function') {
                    renderDashboardTable();
                }
            }
        });
    });

    const btnAddRow = document.getElementById('btn-add-row');

    // Lógica Contabilidad (Portal Cliente)
    const btnToggleMovimientos = document.getElementById('btn-toggle-movimientos');
    const tbodyMovimientos = document.getElementById('contabilidad-movimientos-body');
    if (btnToggleMovimientos && tbodyMovimientos) {
        btnToggleMovimientos.addEventListener('click', () => {
            if (tbodyMovimientos.style.display === 'none') {
                tbodyMovimientos.style.display = 'table-row-group';
                btnToggleMovimientos.innerHTML = '<i class="fas fa-eye-slash"></i> Ocultar detalle';
            } else {
                tbodyMovimientos.style.display = 'none';
                btnToggleMovimientos.innerHTML = '<i class="fas fa-list"></i> Ver detalle';
            }
        });
    }

    const btnToggleAvanzado = document.getElementById('btn-toggle-avanzado');
    const panelAvanzado = document.getElementById('contabilidad-avanzado-panel');
    if (btnToggleAvanzado && panelAvanzado) {
        btnToggleAvanzado.addEventListener('click', () => {
            if (panelAvanzado.style.display === 'none') {
                panelAvanzado.style.display = 'block';
                btnToggleAvanzado.innerHTML = '<i class="fas fa-chevron-up"></i> Ocultar Avanzado';
            } else {
                panelAvanzado.style.display = 'none';
                btnToggleAvanzado.innerHTML = '<i class="fas fa-cogs"></i> Avanzado';
            }
        });
    }
    const btnSend = document.getElementById('btn-send-data');
    const tableBody = document.querySelector('#table-movimientos tbody');

    // Elementos DOM de Conciliación
    let currentTipoRegistro = 'CARTOLA';
    const tabBtns = document.querySelectorAll('.tab-btn');
    const selectEmpresa = document.getElementById('select-empresa');
    const selectBanco = document.getElementById('select-banco');
    const selectCuenta = document.getElementById('select-cuenta');
    
    const gridToolbar = document.getElementById('grid-toolbar');
    const gridContainer = document.getElementById('grid-container');
    const dropZoneText = document.querySelector('.dz-text');

    // Manejo de Pestañas (Tabs)
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            tabBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            
            currentTipoRegistro = btn.getAttribute('data-tab');
            
            // Limpiar la tabla
            tableBody.innerHTML = '';
            
            if (currentTipoRegistro === 'CARTOLA') {
                dropZoneText.innerText = "Arrastra tu Cartola aquí para que la IA la procese";
                btnAddRow.style.display = 'none';
                btnSend.innerText = "Enviar Cartola al Contador";
            } else {
                dropZoneText.innerText = "Arrastra tu Registro Propio aquí (o agrega filas)";
                btnAddRow.style.display = 'inline-block';
                btnSend.innerText = "Sincronizar Registro";
                addRow(tableBody); // Agregar una fila vacía por defecto
            }
        });
    });

    // Función para validar si los 3 selectores tienen valor
    // Función para validar si los 3 selectores tienen valor
    const checkContext = () => {
        if (selectEmpresa && selectBanco && selectCuenta && selectEmpresa.value && selectBanco.value && selectCuenta.value) {
            if (gridToolbar) gridToolbar.style.opacity = "1";
            if (gridContainer) gridContainer.style.opacity = "1";
        } else {
            if (gridToolbar) gridToolbar.style.opacity = "0.5";
            if (gridContainer) gridContainer.style.opacity = "0.5";
        }
    };


    // Escuchar cambios en los selectores
    if (selectEmpresa) selectEmpresa.addEventListener('change', checkContext);
    if (selectBanco) selectBanco.addEventListener('change', checkContext);
    if (selectCuenta) selectCuenta.addEventListener('change', checkContext);

    // Estado inicial
    if (btnAddRow) btnAddRow.style.display = 'none';
    if (btnSend) btnSend.innerText = 'Enviar Cartola al Contador';
    if (tableBody) tableBody.innerHTML = '';

    if (btnAddRow) {
        btnAddRow.addEventListener('click', () => {
            if (typeof addRow === 'function' && tableBody) addRow(tableBody);
        });
    }

    if (btnSend) {
        btnSend.addEventListener('click', async () => {
            if (!selectEmpresa || !selectBanco || !selectCuenta || !selectEmpresa.value || !selectBanco.value || !selectCuenta.value) {
                alert('Por favor, seleccione la Empresa, Banco y Cuenta Bancaria antes de enviar.');
                return;
            }
            if (typeof sendToGoogleSheets === 'function') {
                await sendToGoogleSheets(currentTipoRegistro, selectEmpresa.value, selectBanco.value, selectCuenta.value);
            }
        });
    }

    // INTEGRACIÓN IA: MOTOR CENTRAL (MUDADO A ADMIN)
    // ==========================================
    // El cliente ya no procesa archivos. Solo visualiza.

    // ==========================================
    // MÓDULO REMUNERACIONES LISTENERS
    // ==========================================
    const remTabs = document.querySelectorAll('.rem-tab');
    const remSubviews = document.querySelectorAll('.rem-subview');
    remTabs.forEach(tab => {
        tab.addEventListener('click', () => {
            remTabs.forEach(t => t.classList.remove('active'));
            remSubviews.forEach(v => v.style.display = 'none');
            
            tab.classList.add('active');
            const target = tab.getAttribute('data-rem-tab');
            document.getElementById(`rem-${target}`).style.display = 'block';
        });
    });

    const btnSaveWorker = document.getElementById('btn-save-worker');
    if(btnSaveWorker) {
        btnSaveWorker.addEventListener('click', saveWorker);
    }

    const btnSendVariables = document.getElementById('btn-send-variables');
    if(btnSendVariables) {
        btnSendVariables.addEventListener('click', sendVariables);
    }

    const btnLoadWorkers = document.getElementById('btn-load-workers');
    if(btnLoadWorkers) {
        btnLoadWorkers.addEventListener('click', loadWorkers);
    }

    const activateDashboard = () => {
        const dashboardLink = document.querySelector('.nav-link[data-view="view-dashboard"]');
        if (dashboardLink) dashboardLink.click();
        if (typeof loadClientNotifications === 'function') loadClientNotifications();
        if (typeof loadMisFirmas === 'function') loadMisFirmas();
    };
    document.addEventListener('client-session-ready', () => {
    if (window.clientRegimenTributario && typeof window.applyClientRegimenVisibility === 'function') {
        window.applyClientRegimenVisibility(window.clientRegimenTributario);
    }
    activateDashboard();
});

window.applyClientRegimenVisibility = function(regimen) {
    const vis = window.SVTenantContext
        ? window.SVTenantContext.getModuleVisibilityForRegimen(regimen)
        : { regimen: regimen || 'PRO_PYME_GENERAL', clientHiddenViews: [], honorariosEnabled: false };

    ['view-ventas', 'view-compras', 'view-impuestos', 'view-remuneraciones', 'view-pagos-proveedores'].forEach(viewId => {
        const el = document.querySelector(`.nav-link[data-view="${viewId}"]`);
        if (!el) return;
        el.style.display = vis.clientHiddenViews.includes(viewId) ? 'none' : '';
    });

    const navHon = document.getElementById('nav-client-honorarios');
    if (navHon) {
        navHon.style.display = vis.honorariosEnabled ? 'flex' : 'none';
    }
};

window.loadHonorariosCliente = async function() {
    const tbody = document.getElementById('table-client-honorarios-body');
    const periodoInput = document.getElementById('cli-hon-periodo');
    if (periodoInput && !periodoInput.value) {
        periodoInput.value = new Date().toISOString().slice(0, 7);
    }
    const periodo = periodoInput ? periodoInput.value : new Date().toISOString().slice(0, 7);
    const anio = periodo.slice(0, 4);
    const rutCliente = getLoggedRut();

    if (tbody) tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:20px;">Cargando boletas aprobadas...</td></tr>';

    try {
        if (!rutCliente) throw new Error('No se pudo identificar tu sesión.');
        const response = await fetch(`/api/cliente/honorarios?rutCliente=${encodeURIComponent(rutCliente)}&periodo=${encodeURIComponent(periodo)}&anio=${encodeURIComponent(anio)}`);
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(safeClientError(result.error, 'No se pudieron cargar tus honorarios.', response.status));
        }

        const m = result.resumen?.mensual || {};
        const a = result.resumen?.anual || {};
        const fmt = (n) => `$${Math.round(Number(n) || 0).toLocaleString('es-CL')}`;
        const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

        setTxt('cli-hon-bruto-mes', fmt(m.bruto));
        setTxt('cli-hon-bruto-anio', `Anual (${anio}): ${fmt(a.bruto)}`);
        setTxt('cli-hon-ret-mes', fmt(m.retencion));
        setTxt('cli-hon-ret-anio', `Anual (${anio}): ${fmt(a.retencion)}`);
        setTxt('cli-hon-liq-mes', fmt(m.liquido));
        setTxt('cli-hon-liq-anio', `Anual (${anio}): ${fmt(a.liquido)}`);
        setTxt('cli-hon-pend-mes', fmt(m.pendiente));
        setTxt('cli-hon-cob-mes', `Cobrado mes: ${fmt(m.cobrado)}`);

        if (!tbody) return;
        const rows = Array.isArray(result.data) ? result.data : [];
        if (rows.length === 0) {
            showClientTableMessage(tbody, 7, 'No hay boletas de honorarios aprobadas para este período.', false);
            return;
        }

        tbody.replaceChildren();
        rows.forEach(b => {
            const tr = document.createElement('tr');
            const cFecha = appendClientCell(tr, `${b.fecha || '-'} · Folio ${b.folio || '-'}`);
            cFecha.style.fontWeight = '600';
            appendClientCell(tr, `${b.nombreReceptor || 'Sin nombre'} (${b.rutReceptor || '-'})`);
            const cBruto = appendClientCell(tr, fmt(b.montoBruto));
            cBruto.style.textAlign = 'right';
            const cRet = appendClientCell(tr, `${fmt(b.montoRetencion)} (${(Number(b.tasaRetencion || 0) * 100).toFixed(2)}%)`);
            cRet.style.textAlign = 'right';
            cRet.style.color = '#fbbf24';
            const cLiq = appendClientCell(tr, fmt(b.montoLiquido));
            cLiq.style.textAlign = 'right';
            cLiq.style.color = '#4ade80';
            cLiq.style.fontWeight = '700';
            appendClientCell(tr, b.estado || 'PENDIENTE');
            appendClientCell(tr, b.comprobanteRef || 'Sin comprobante');
            tbody.appendChild(tr);
        });
    } catch (error) {
        console.error('Error cargando honorarios cliente:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(error) : 'client_hon_error');
        if (tbody) showClientTableMessage(tbody, 7, safeClientError(error, 'No se pudieron cargar tus honorarios en este momento.'), true);
    }
};
    if (window.clientSessionReady) activateDashboard();
});

function formatClientCurrency(value) {
    return new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(Number(value) || 0);
}

function setClientSummaryValue(id, value, color = null) {
    const element = document.getElementById(id);
    if (!element) return;
    element.textContent = value;
    if (color) {
        element.style.color = color;
    } else if (value === 'Sin datos' || value === 'No disponible' || value === 'Cargando...') {
        element.style.color = '#94a3b8';
    }
}

window.clientOperationalState = 'activo';
window.clientIsReadOnly = false;

window.applyClientOperationalState = function({ estadoOperativo = 'activo', readOnly = false, motivoBaja = '' } = {}) {
    const code = String(estadoOperativo || 'activo').trim().toLowerCase();
    const isSuspended = Boolean(readOnly || code === 'suspendido');
    const isPending = !isSuspended && (code === 'pendiente_carpeta' || code === 'pendiente_revision');

    window.clientOperationalState = isSuspended ? 'suspendido' : (isPending ? 'pendiente_carpeta' : 'activo');
    window.clientIsReadOnly = isSuspended;

    const statusPill = document.getElementById('client-connection-status');
    if (statusPill) {
        if (isSuspended) {
            statusPill.textContent = 'Cuenta suspendida · Solo lectura';
            statusPill.style.cssText = 'background:rgba(248,113,113,0.16);color:#fca5a5;border:1px solid rgba(248,113,113,0.45);padding:5px 12px;border-radius:20px;font-size:12px;font-weight:600;';
        } else if (isPending) {
            statusPill.textContent = 'Pendiente de carpeta';
            statusPill.style.cssText = 'background:rgba(245,158,11,0.16);color:#fde68a;border:1px solid rgba(245,158,11,0.45);padding:5px 12px;border-radius:20px;font-size:12px;font-weight:600;';
        } else {
            statusPill.textContent = 'Cuenta activa';
            statusPill.style.cssText = 'background:rgba(148,163,184,0.14);color:#e2e8f0;border:1px solid rgba(148,163,184,0.3);padding:5px 12px;border-radius:20px;font-size:12px;font-weight:600;';
        }
    }

    const banner = document.getElementById('client-operational-banner');
    if (banner) {
        if (isSuspended) {
            const motivoSuffix = motivoBaja ? ` Motivo registrado: ${motivoBaja}.` : '';
            banner.style.cssText = 'display:block;margin-bottom:18px;padding:14px 18px;border-radius:10px;font-size:13px;line-height:1.5;background:rgba(248,113,113,0.10);border:1px solid rgba(248,113,113,0.40);color:#fecaca;';
            banner.textContent = `Cuenta en estado Suspendido (solo lectura). Puedes consultar y descargar tus documentos históricos y contratos en cualquier momento, pero el envío de nuevos archivos y solicitudes está deshabilitado.${motivoSuffix} Contacta a tu contador para reactivar el servicio.`;
        } else if (isPending) {
            banner.style.cssText = 'display:block;margin-bottom:18px;padding:14px 18px;border-radius:10px;font-size:13px;line-height:1.5;background:rgba(245,158,11,0.10);border:1px solid rgba(245,158,11,0.35);color:#fde68a;';
            banner.textContent = 'Tu carpeta está en estado Pendiente de carpeta. Puedes revisar tu panel y subir documentación base mientras el contador completa tu habilitación.';
        } else {
            banner.style.display = 'none';
            banner.textContent = '';
        }
    }

    const writeControlIds = [
        'btn-select-client-doc',
        'client-doc-upload',
        'client-doc-categoria',
        'btn-upload-doc',
        'btn-enviar-solicitud',
        'btn-cli-enviar-trabajador',
        'btn-cli-enviar-vars'
    ];
    writeControlIds.forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.disabled = isSuspended;
        if (isSuspended) {
            el.title = 'Cuenta en modo solo lectura (suspendida). Contacta a tu contador para reactivar.';
            el.style.opacity = '0.5';
            el.style.cursor = 'not-allowed';
        } else {
            el.title = '';
            el.style.opacity = '';
            el.style.cursor = '';
        }
    });
};

async function loadClientSummary() {
    const summaryIds = [
        'dash-ventas-neto', 'dash-compras-neto', 'dash-sueldos-liquidos',
        'dash-liquidaciones', 'dash-f29-count', 'dash-f29-latest',
        'ventas-total-neto', 'ventas-cantidad', 'compras-total-neto',
        'compras-iva', 'remuneraciones-liquido', 'remuneraciones-cantidad',
        'contabilidad-ventas', 'contabilidad-compras', 'contabilidad-remuneraciones'
    ];
    summaryIds.forEach(id => setClientSummaryValue(id, 'Cargando...'));

    try {
        const rutCliente = getLoggedRut();
        if (!rutCliente) throw new Error('No se pudo identificar la empresa autenticada.');

        const response = await fetch(`/api/cliente/dashboard-metrics?rutCliente=${encodeURIComponent(rutCliente)}`);
        const result = await response.json();
        if (!response.ok || !result.success || !result.data) {
            throw new Error(result.error || `No se pudieron cargar los resúmenes (HTTP ${response.status}).`);
        }

        const data = result.data;
        const amount = (count, value) => Number(count) > 0 ? formatClientCurrency(value) : 'Sin datos';
        const count = value => Number(value) > 0 ? Number(value).toLocaleString('es-CL') : 'Sin datos';
        const sales = amount(data.cantidadVentas, data.totalVentas);
        const purchases = amount(data.cantidadCompras, data.totalCompras);
        const payroll = amount(data.cantidadLiquidaciones, data.totalSueldosLiquidos);

        setClientSummaryValue('dash-ventas-neto', sales, Number(data.cantidadVentas) > 0 ? '#4ade80' : '#94a3b8');
        setClientSummaryValue('dash-compras-neto', purchases, Number(data.cantidadCompras) > 0 ? '#ff6b6b' : '#94a3b8');
        setClientSummaryValue('dash-sueldos-liquidos', payroll, Number(data.cantidadLiquidaciones) > 0 ? '#ffffff' : '#94a3b8');
        setClientSummaryValue('dash-liquidaciones', count(data.cantidadLiquidaciones), Number(data.cantidadLiquidaciones) > 0 ? '#ffffff' : '#94a3b8');
        setClientSummaryValue('dash-f29-count', count(data.cantidadF29), Number(data.cantidadF29) > 0 ? '#ffffff' : '#94a3b8');
        setClientSummaryValue('dash-f29-latest', data.ultimoPeriodoF29 || 'Sin datos', data.ultimoPeriodoF29 ? '#4ade80' : '#94a3b8');
        setClientSummaryValue('ventas-total-neto', sales);
        setClientSummaryValue('ventas-cantidad', count(data.cantidadVentas));
        setClientSummaryValue('compras-total-neto', purchases);
        setClientSummaryValue('compras-iva', amount(data.cantidadCompras, data.totalIvaFavor));
        setClientSummaryValue('remuneraciones-liquido', payroll);
        setClientSummaryValue('remuneraciones-cantidad', count(data.cantidadLiquidaciones));
        setClientSummaryValue('contabilidad-ventas', sales);
        setClientSummaryValue('contabilidad-compras', purchases);
        setClientSummaryValue('contabilidad-remuneraciones', payroll);
    } catch (error) {
        console.error('Error cargando resúmenes del cliente:', error);
        summaryIds.forEach(id => setClientSummaryValue(id, 'No disponible'));
    }
}

async function loadDashboardData() {
    const tbody = document.getElementById('table-dashboard-pendientes');
    const kpiConciliado = document.getElementById('kpi-conciliado');
    const kpiCargos = document.getElementById('kpi-cargos');
    const kpiAbonos = document.getElementById('kpi-abonos');

    await loadClientSummary();
    
    if (!tbody || !kpiConciliado) return;
    
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 20px; color: var(--color-text-muted);">Cargando movimientos bancarios...</td></tr>`;
    setClientSummaryValue('reconciliation-state', 'Consultando movimientos...');
    setClientSummaryValue('reconciliation-updated', 'No disponible');
    
    try {
        const rutCliente = getLoggedRut();
        if (!rutCliente) throw new Error("No RUT");
        
        const response = await fetch(`/api/movimientos-cartola?rutCliente=${encodeURIComponent(rutCliente)}`);
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.error || `No se pudieron cargar los movimientos (HTTP ${response.status}).`);
        }
        
        if (!Array.isArray(result.movimientos) || result.movimientos.length === 0) {
            dashboardDataCache = [];
            [kpiConciliado, kpiCargos, kpiAbonos].forEach(element => {
                if (element) element.textContent = 'Sin datos';
            });
            setClientSummaryValue('dash-saldo-conciliado', 'Sin datos');
            setClientSummaryValue('dash-kpi-mvts-pendientes', 'Sin datos');
            setClientSummaryValue('reconciliation-state', 'Sin movimientos sincronizados');
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 20px; color: #ffc107;">No hay movimientos bancarios sincronizados para esta empresa.</td></tr>`;
            return;
        }
        
        // Map the new movements format to the dashboardDataCache format expected by the frontend
        dashboardDataCache = result.movimientos.map(m => {
            let estado = "";
            let monto = Number(m.monto) || 0;
            
            if (m.conciliado || m.clasificacionManual) {
                // If it's manually classified, we treat it as conciliated or automatic bank expense
                estado = "CONCILIADO"; 
            } else {
                let esAbono = m.cargosAbonos === 'ABONO' || monto > 0;
                if (esAbono) {
                    estado = "ABONO_BANCO_NO_IDENTIFICADO";
                    monto = Math.abs(monto); // ensure positive
                } else {
                    estado = "CARGO_BANCO_NO_CONTABILIZADO";
                    monto = -Math.abs(monto); // ensure negative
                }
            }
            
            return {
                FECHA: m.fecha || "",
                DESCRIPCION: m.glosaBanco || "",
                MONTO: monto,
                ORIGEN: "BANCO",
                ESTADO: estado
            };
        });
        
        let sumConciliado = 0;
        let sumCargos = 0;
        let sumAbonos = 0;
        let countPendientes = 0;
        
        dashboardDataCache.forEach(row => {
            const monto = Number(row.MONTO) || 0;
            const estado = row.ESTADO;
            
            if (estado !== 'CONCILIADO' && estado !== 'GASTO_BANCARIO_AUTOMATICO') {
                countPendientes++;
            }
            
            if (estado === 'CONCILIADO' || estado === 'GASTO_BANCARIO_AUTOMATICO') {
                sumConciliado += Math.abs(monto);
            } else if (estado === 'CARGO_BANCO_NO_CONTABILIZADO') {
                sumCargos += Math.abs(monto);
            } else if (estado === 'ABONO_BANCO_NO_IDENTIFICADO') {
                sumAbonos += Math.abs(monto);
            }
        });
        
        kpiConciliado.innerText = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(sumConciliado);
        kpiCargos.innerText = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(sumCargos);
        kpiAbonos.innerText = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(sumAbonos);
        setClientSummaryValue('dash-saldo-conciliado', formatClientCurrency(sumConciliado));
        setClientSummaryValue('reconciliation-state', countPendientes ? 'Pendiente de revisión' : 'Movimientos registrados');
        setClientSummaryValue('reconciliation-updated', 'No registrada');
        
        const kpiPendientes = document.getElementById('dash-kpi-mvts-pendientes');
        if (kpiPendientes) kpiPendientes.innerText = `${countPendientes} movimientos`;

        renderDashboardTable();
        
    } catch (error) {
        console.error("Error cargando cartola:", error);
        dashboardDataCache = [];
        [kpiConciliado, kpiCargos, kpiAbonos].forEach(element => {
            if (element) element.textContent = 'No disponible';
        });
        setClientSummaryValue('dash-saldo-conciliado', 'No disponible');
        setClientSummaryValue('dash-kpi-mvts-pendientes', 'No disponible');
        setClientSummaryValue('reconciliation-state', 'No disponible');
        setClientSummaryValue('reconciliation-updated', 'No disponible');
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 20px; color: #ff6b6b;">Error al conectar con el servidor.</td></tr>`;
    }
}

function renderDashboardTable() {
    const tbody = document.getElementById('table-dashboard-pendientes');
    const title = document.getElementById('dashboard-table-title');
    const desc = document.getElementById('dashboard-table-desc');
    if(!tbody) return;

    if (currentDashboardTab === 'pendientes') {
        title.innerText = "Atención Requerida (Pendientes)";
        desc.innerText = "Movimientos bancarios que no tienen una boleta o factura asociada y requieren tu revisión.";
    } else {
        title.innerText = "Movimientos Ya Revisados (Listo)";
        desc.innerText = "Los movimientos bancarios que ya fueron justificados y ordenados por el contador.";
    }

    let rowsHtml = '';
    
    dashboardDataCache.forEach(row => {
        const monto = Number(row.MONTO) || 0;
        const estado = String(row.ESTADO || '').trim().toUpperCase();
        const origen = String(row.ORIGEN || '').trim().toUpperCase();
        const montoFormatted = new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(monto);
        
        let shouldShow = false;

        if (currentDashboardTab === 'pendientes') {
            if (estado !== 'CONCILIADO' && estado !== 'GASTO_BANCARIO_AUTOMATICO') {
                shouldShow = true;
            }
        } else {
            if (estado === 'CONCILIADO' || estado === 'GASTO_BANCARIO_AUTOMATICO') {
                shouldShow = true;
            }
        }

        if (shouldShow) {
            let isBad = estado.includes('NO_CONTABILIZADO') || estado.includes('NO_IDENTIFICADO') || estado.includes('NO_COBRADO') || estado.includes('NO_PAGADA') || estado.includes('NO_PAGADO');
            let isGood = !isBad;
            
            let badgeColor = isBad ? '#ff6b6b' : '#4ade80';
            let badgeBg = isBad ? 'rgba(220,53,69,0.2)' : 'rgba(74,222,128,0.2)';
            
            let estadoDisplay = "Pendiente";
            if (estado === "CARGO_BANCO_NO_CONTABILIZADO") estadoDisplay = "Falta boleta de gasto";
            if (estado === "ABONO_BANCO_NO_IDENTIFICADO") estadoDisplay = "Falta factura de ingreso";
            if (estado === "CONCILIADO") estadoDisplay = "Revisado (Listo)";
            if (estado === "GASTO_BANCARIO_AUTOMATICO") estadoDisplay = "Gasto Bancario (Listo)";
            
            let fechaDisplay = row.FECHA;
            if (fechaDisplay && typeof fechaDisplay === 'string' && fechaDisplay.includes('T')) {
                fechaDisplay = new Date(fechaDisplay).toLocaleDateString('es-CL');
            }
            
            rowsHtml += `
                <tr>
                    <td style="color: #bbb;">${fechaDisplay || '-'}</td>
                    <td style="color: white; font-weight: 500;">${row.DESCRIPCION || '-'}</td>
                    <td style="font-weight: 600; color: ${monto < 0 ? '#ff6b6b' : '#4ade80'}">${montoFormatted}</td>
                    <td style="color: #aaa;">${origen || '-'}</td>
                    <td><span style="background: ${badgeBg}; color: ${badgeColor}; padding: 4px 8px; border-radius: 4px; font-size: 11px; font-weight: 600;">${estadoDisplay}</span></td>
                </tr>
            `;
        }
    });

    if (rowsHtml === '') {
        let emptyMsg = currentDashboardTab === 'pendientes' 
            ? "¡Todo está justificado y al da! No hay pendientes." 
            : "No hay movimientos justificados para mostrar.";
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 20px; color: ${currentDashboardTab === 'pendientes' ? '#4ade80' : 'var(--color-text-muted)'};">${emptyMsg}</td></tr>`;
    } else {
        tbody.innerHTML = rowsHtml;
    }
}

function exportDashboardToExcel() {
    if (!dashboardDataCache || dashboardDataCache.length === 0) {
        alert("No hay datos para exportar. Actualiza el Dashboard primero.");
        return;
    }

    // Preparar arreglos de datos
    let pendientes = [];
    let sistema = [];
    let banco = [];

    dashboardDataCache.forEach(row => {
        const estado = String(row.ESTADO || '').trim().toUpperCase();
        const origen = String(row.ORIGEN || '').trim().toUpperCase();
        const monto = Number(row.MONTO) || 0;
        
        let formattedRow = {
            "FECHA": row.FECHA,
            "DESCRIPCION": row.DESCRIPCION,
            "MONTO": monto,
            "ORIGEN": row.ORIGEN,
            "ESTADO": estado.replace(/_/g, ' ')
        };

        if (estado !== 'CONCILIADO' && estado !== 'GASTO_BANCARIO_AUTOMATICO') {
            pendientes.push(formattedRow);
        }
        if (estado === 'CONCILIADO' && origen === 'SISTEMA') {
            sistema.push(formattedRow);
        }
        if ((estado === 'CONCILIADO' || estado === 'GASTO_BANCARIO_AUTOMATICO') && origen === 'BANCO') {
            banco.push(formattedRow);
        }
    });

    if(pendientes.length === 0) pendientes.push({"Aviso": "No hay movimientos pendientes"});
    if(sistema.length === 0) sistema.push({"Aviso": "No hay movimientos conciliados (SISTEMA)"});
    if(banco.length === 0) banco.push({"Aviso": "No hay movimientos conciliados (BANCO)"});

    try {
        var wb = window.XLSX.utils.book_new();

        var wsPendientes = window.XLSX.utils.json_to_sheet(pendientes);
        var wsSistema = window.XLSX.utils.json_to_sheet(sistema);
        var wsBanco = window.XLSX.utils.json_to_sheet(banco);

        window.XLSX.utils.book_append_sheet(wb, wsPendientes, "Pendientes");
        window.XLSX.utils.book_append_sheet(wb, wsSistema, "Conciliados (SISTEMA)");
        window.XLSX.utils.book_append_sheet(wb, wsBanco, "Conciliados (BANCO)");

        const fecha = new Date().toISOString().split('T')[0];
        window.XLSX.writeFile(wb, `Reporte_Conciliacion_${fecha}.xlsx`);
    } catch (e) {
        console.error(e);
        alert("No se pudo generar el archivo Excel en este momento. Verifica tu conexión e intenta nuevamente.");
    }
}

function addRow(tbody) {
    const tr = document.createElement('tr');
    
    tr.innerHTML = `
        <td><input type="date" class="input-fecha"></td>
        <td><input type="text" class="input-desc" placeholder="Descripción"></td>
        <td><input type="number" class="input-monto" placeholder="Monto" step="0.01"></td>
        <td>
            <select class="input-tipo">
                <option value="INGRESO">INGRESO</option>
                <option value="EGRESO">EGRESO</option>
            </select>
        </td>
        <td><input type="text" class="input-doc" placeholder="N° Documento"></td>
        <td><input type="text" class="input-cliente" placeholder="ID Cliente/Proveedor"></td>
        <td><button class="btn-danger btn-delete">Eliminar</button></td>
    `;

    const btnDelete = tr.querySelector('.btn-delete');
    btnDelete.addEventListener('click', () => {
        tr.remove();
    });

    tbody.appendChild(tr);
}

async function sendToGoogleSheets(tipo, empresa, banco, cuenta) {
    const sessionId = getLoggedRut();
    if (!sessionId) {
        alert("No se pudo identificar la empresa autenticada. Vuelve a iniciar sesión.");
        return;
    }

    const rows = Array.from(document.querySelectorAll('#table-movimientos tbody tr'));
    const statusMsg = document.getElementById('status-message');
    const btnSend = document.getElementById('btn-send-data');
    
    if (rows.length === 0) {
        alert("No hay datos en la grilla para enviar.");
        return;
    }

    const data = [];
    
    rows.forEach(tr => {
        let fechaVal = tr.querySelector('.input-fecha').value;
        if (fechaVal) {
            const [year, month, day] = fechaVal.split('-');
            fechaVal = `${day}-${month}-${year}`;
        }

        const descripcion = tr.querySelector('.input-desc').value;
        let monto = Number(tr.querySelector('.input-monto').value) || 0;
        const tipoRow = tr.querySelector('.input-tipo').value;
        const documento = tr.querySelector('.input-doc').value;
        const clienteProveedor = tr.querySelector('.input-cliente').value;
        
        monto = Math.abs(monto);
        if (tipoRow === "EGRESO") {
            monto = -monto;
        }

        if (fechaVal || descripcion || monto !== 0 || documento || clienteProveedor) {
            const rowData = {
                id_sesion: sessionId,
                tipo_registro: tipo,
                rut_empresa: empresa,
                banco: banco,
                cuenta: cuenta,
                fecha: fechaVal,
                descripcion: descripcion,
                monto: monto,
                tipo: tipoRow,
                n_documento: documento,
                id_cliente_proveedor: clienteProveedor
            };
            
            data.push(rowData);
        }
    });

    if (data.length === 0) {
        alert("Todas las filas están vacías.");
        return;
    }

    try {
        btnSend.disabled = true;
        btnSend.innerText = "Enviando...";
        statusMsg.innerText = "Enviando datos a SV Contabilidades...";
        statusMsg.style.color = "#4ade80";

        const payload = {
            action: "bulk_insert",
            tipo_registro: tipo,
            id_sesion: sessionId,
            rows: data,
            saldo_inicial: null,
            saldo_final: null
        };

        await fetch('/api/bulk-insert', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
            },
            body: JSON.stringify(payload)
        });

        statusMsg.innerText = "¡Datos guardados con éxito!";
        
    } catch (error) {
        console.error(error);
        statusMsg.innerText = "Error al enviar los datos. Revisa tu conexión.";
        statusMsg.style.color = "#ff6b6b";
    } finally {
        btnSend.disabled = false;
        btnSend.innerText = tipo === 'CARTOLA' ? "Enviar Cartola al Contador" : "Enviar Registro al Contador";
        
        setTimeout(() => {
            if(statusMsg.innerText === "¡Datos guardados con éxito!") {
                statusMsg.innerText = "";
            }
        }, 5000);
    }
}

// ==========================================
// FUNCIÓN PARA PROCESAR ARCHIVO CON IA
// ==========================================
async function processFileWithAI(file, tipoRegistro, empresa, banco, cuenta) {
    const statusMsg = document.getElementById('status-message');
    const dropZone = document.getElementById('drop-zone');
    const originalText = dropZone.innerHTML;

    try {
        dropZone.innerHTML = `<div style="font-size: 24px; margin-bottom: 5px;">⏳</div>
                              <div style="font-weight: 600; font-size: 14px; color: white;">Leyendo archivo...</div>`;
        
        // Leer con SheetJS
        const data = await file.arrayBuffer();
        const workbook = XLSX.read(data);
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        
        // Convertir a CSV (limpio)
        const csvData = XLSX.utils.sheet_to_csv(worksheet, { strip: true, blankrows: false });

        dropZone.innerHTML = `<div style="font-size: 24px; margin-bottom: 5px;">✨🤖</div>
                              <div style="font-weight: 600; font-size: 14px; color: var(--color-primary);">IA Analizando Cartola...</div>
                              <div style="font-size: 12px; color: #aaa; margin-top: 5px;">Extrayendo movimientos e insertando en Google Sheets</div>`;

        // Llamar al Motor de IA (Backend local)
        const response = await fetch('/api/format-cartola', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                fileData: csvData,
                metadata: {
                    empresa: empresa,
                    banco: banco,
                    cuenta: cuenta,
                    tipoRegistro: tipoRegistro,
                    previewOnly: true // Para que el backend no lo envie a Sheets todavia
                }
            })
        });

        if (!response.ok) {
            let backendError = 'Error en el motor de IA';
            try {
                const errData = await response.json();
                if (errData && errData.error) backendError = errData.error;
            } catch(e) {}
            throw new Error(backendError);
        }

        const result = await response.json();
        
        // Limpiar la tabla actual
        const tbody = document.querySelector('#table-movimientos tbody');
        tbody.innerHTML = '';

        // Si la IA procesó exitosamente
        if (result.success && result.data && result.data.rows) {
            result.data.rows.forEach(row => {
                const tr = document.createElement('tr');
                
                // Formatear la fecha para el input type="date"
                let dateForInput = "";
                if (row.fecha) {
                    const parts = row.fecha.includes('/') ? row.fecha.split('/') : row.fecha.split('-');
                    if (parts.length === 3) {
                        dateForInput = `${parts[2]}-${parts[1]}-${parts[0]}`;
                    }
                }

                // Determinar TIPO basado en el monto (en Gemini el monto puede venir positivo/negativo o tener un campo tipo)
                let tipo = "EGRESO";
                let montoAbs = Math.abs(row.monto || 0);
                
                if (row.tipo) {
                    tipo = row.tipo.toUpperCase() === "INGRESO" || row.tipo.toUpperCase() === "ABONO" ? "INGRESO" : "EGRESO";
                } else if (row.monto > 0) {
                    tipo = "INGRESO";
                }

                // Si es cartola, los campos son de solo lectura
                const isCartola = tipoRegistro === 'CARTOLA';
                const readonlyAttr = isCartola ? 'readonly' : '';
                const disabledAttr = isCartola ? 'disabled' : '';
                const styleInput = isCartola ? 'background-color: transparent; border: none; color: #fff; cursor: not-allowed;' : '';

                tr.innerHTML = `
                    <td><input type="date" class="input-fecha" value="${escapeClientHtml(dateForInput)}" ${readonlyAttr} style="${styleInput}"></td>
                    <td><input type="text" class="input-desc" placeholder="Descripción" value="${escapeClientHtml(row.descripcion || '')}" ${readonlyAttr} style="${styleInput}"></td>
                    <td><input type="number" class="input-monto" placeholder="Monto" step="0.01" value="${escapeClientHtml(montoAbs)}" ${readonlyAttr} style="${styleInput}"></td>
                    <td>
                        <select class="input-tipo" ${disabledAttr} style="${styleInput}">
                            <option value="INGRESO" ${tipo === 'INGRESO' ? 'selected' : ''}>INGRESO</option>
                            <option value="EGRESO" ${tipo === 'EGRESO' ? 'selected' : ''}>EGRESO</option>
                        </select>
                    </td>
                    <td><input type="text" class="input-doc" placeholder="N° Documento" value="${escapeClientHtml(row.numero_documento || row.documento || '')}" ${readonlyAttr} style="${styleInput}"></td>
                    <td><input type="text" class="input-cliente" placeholder="ID Cliente/Proveedor" value="${escapeClientHtml(row.rut_asociado || row.clienteProveedor || '')}" ${readonlyAttr} style="${styleInput}"></td>
                    <td>
                        ${isCartola ? 
                            '<span style="color: #4ade80; font-size: 12px; font-weight: bold;">✓ Oficial</span>' : 
                            '<button class="btn-danger btn-delete">Eliminar</button>'
                        }
                    </td>
                `;

                if (!isCartola) {
                    const btnDelete = tr.querySelector('.btn-delete');
                    btnDelete.addEventListener('click', () => tr.remove());
                }
                
                tbody.appendChild(tr);
            });

            statusMsg.innerText = "¡Cartola procesada y enviada a Contabilidad!";
            statusMsg.style.color = "#4ade80";
        } else {
            throw new Error('La IA no devolvió filas estructuradas.');
        }

    } catch (error) {
        console.error("Error en processFileWithAI:", error);
        alert("No pudimos leer el archivo automáticamente. Verifica que no esté dañado e intenta nuevamente.");
    } finally {
        // Restaurar Dropzone
        setTimeout(() => {
            dropZone.innerHTML = originalText;
        }, 3000);
    }
}

// ==========================================
// MÓDULO REMUNERACIONES
// ==========================================
async function saveWorker() {
    const btn = document.getElementById('btn-save-worker');
    const msg = document.getElementById('rem-msg-maestro');
    
    const empresa = document.getElementById('rem-empresa').value;
    const rut = document.getElementById('rem-rut').value;
    const nombre = document.getElementById('rem-nombre').value;
    const fecha = document.getElementById('rem-fecha').value;
    const tipo = document.getElementById('rem-tipo').value;
    const sueldo = document.getElementById('rem-sueldo').value;
    const afp = document.getElementById('rem-afp').value;
    const salud = document.getElementById('rem-salud').value;
    const plan = document.getElementById('rem-plan').value;
    const cargas = document.getElementById('rem-cargas').value;

    if(!rut || !nombre || !fecha || !sueldo) {
        alert("Por favor completa los campos obligatorios (RUT, Nombre, Fecha, Sueldo).");
        return;
    }

    try {
        btn.disabled = true;
        btn.innerText = "Guardando...";
        msg.innerText = "";

        const payload = {
            action: "insert_trabajador",
            rut_empresa: empresa,
            rut_trabajador: rut,
            nombre: nombre,
            fecha_contrato: fecha,
            tipo_contrato: tipo,
            sueldo_base: sueldo,
            afp: afp,
            salud: salud,
            plan_uf: plan,
            cargas: cargas
        };

        const token = await getClientAuthToken();
        await fetch('/api/cliente/guardar-trabajador', {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify(payload)
        });

        msg.innerText = "Trabajador guardado con éxito.";
        
        // Limpiar
        document.getElementById('rem-rut').value = '';
        document.getElementById('rem-nombre').value = '';
        document.getElementById('rem-sueldo').value = '';

    } catch (e) {
        console.error('Error guardando trabajador:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'save_worker_error');
        msg.innerText = safeClientError(e, "Error al guardar trabajador.");
        msg.style.color = "#ff6b6b";
    } finally {
        btn.disabled = false;
        btn.innerText = "Guardar Trabajador";
        setTimeout(() => msg.innerText = "", 5000);
    }
}

async function loadWorkers() {
    const btn = document.getElementById('btn-load-workers');
    const tbody = document.querySelector('#table-rem-variables tbody');
    
    try {
        btn.disabled = true;
        btn.innerText = "Cargando...";
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;">Cargando trabajadores...</td></tr>`;
        
        const response = await fetch('/api/get-trabajadores');
        const result = await response.json();
        
        if (!result.success || !result.data || result.data.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color: #ffc107;">No hay trabajadores activos.</td></tr>`;
            return;
        }
        
        tbody.innerHTML = '';
        result.data.forEach(worker => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${escapeClientHtml(worker.RUT_TRABAJADOR || '-')}</td>
                <td>${escapeClientHtml(worker.NOMBRE || '-')}</td>
                <td><input type="number" class="var-ausencias" value="0" min="0" max="30" style="width:100%;"></td>
                <td><input type="number" class="var-horas" value="0" min="0" style="width:100%;"></td>
                <td><input type="number" class="var-bonos" value="0" min="0" style="width:100%;"></td>
                <td><input type="number" class="var-anticipos" value="0" min="0" style="width:100%;"></td>
            `;
            tbody.appendChild(tr);
        });
        
    } catch (e) {
        console.error(e);
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color: #ff6b6b;">Error al cargar trabajadores.</td></tr>`;
    } finally {
        btn.disabled = false;
        btn.innerText = "Cargar Activos";
    }
}

async function sendVariables() {
    const btn = document.getElementById('btn-send-variables');
    const msg = document.getElementById('rem-msg-variables');
    
    const mesAno = document.getElementById('rem-var-mes').value;
    if(!mesAno) {
        alert("Selecciona el mes a procesar.");
        return;
    }

    const tbody = document.querySelector('#table-rem-variables tbody');
    const rows = tbody.querySelectorAll('tr');
    
    let variablesData = [];
    rows.forEach(tr => {
        const rut = tr.cells[0].innerText;
        const ausencias = tr.querySelector('.var-ausencias').value;
        const horas = tr.querySelector('.var-horas').value;
        const bonos = tr.querySelector('.var-bonos').value;
        const anticipos = tr.querySelector('.var-anticipos').value;

        variablesData.push({
            rut_trabajador: rut,
            ausencias: Number(ausencias) || 0,
            horas_extras: Number(horas) || 0,
            bonos: Number(bonos) || 0,
            anticipos: Number(anticipos) || 0
        });
    });

    if(variablesData.length === 0) return;

    try {
        btn.disabled = true;
        btn.innerText = "Enviando...";
        msg.innerText = "Guardando en Google Sheets...";

        const payload = {
            action: "insert_variables",
            mes_ano: mesAno,
            rows: variablesData
        };

        const token = await getClientAuthToken();
        await fetch('/api/cliente/guardar-variables', {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify(payload)
        });

        msg.innerText = "Cierre de mes enviado al contador.";
        msg.style.color = "#4ade80";

    } catch (e) {
        console.error('Error enviando variables:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'save_vars_error');
        msg.innerText = safeClientError(e, "Error al enviar variables.");
        msg.style.color = "#ff6b6b";
    } finally {
        btn.disabled = false;
        btn.innerText = "Cerrar Mes y Enviar a Contador";
        setTimeout(() => msg.innerText = "", 5000);
    }
}

// ==========================================
// ONBOARDING TRIBUTARIO (FASE 1 - IMPUESTOS)
// ==========================================

document.addEventListener('DOMContentLoaded', () => {
    const modalOnboarding = document.getElementById('modal-onboarding');
    const formOnboarding = document.getElementById('form-onboarding');
    cargarPerfilTributario();

    async function cargarPerfilTributario() {
        const warning = document.getElementById('dash-profile-warning');
        const setText = (id, value) => {
            const element = document.getElementById(id);
            if (element) element.textContent = value;
        };
        const parseBoolean = value => {
            if (typeof value === 'boolean') return value;
            const normalized = String(value || '').trim().toLowerCase();
            if (['sí', 'si', 'true', '1'].includes(normalized)) return true;
            if (['no', 'false', '0'].includes(normalized)) return false;
            return undefined;
        };
        const yesNo = value => value ? 'Sí' : 'No';

        try {
            const response = await fetch('/api/cliente/perfil');
            const data = await response.json();
            if (!response.ok || !data.success || !data.data) {
                throw new Error(data.error || `No se pudo cargar el perfil (HTTP ${response.status}).`);
            }

            const client = data.data;
            if (typeof window.applyClientOperationalState === 'function') {
                window.applyClientOperationalState({
                    estadoOperativo: client.estadoOperativo || client.estado || 'activo',
                    readOnly: Boolean(client.readOnly || client.estado === 'suspendido'),
                    motivoBaja: client.motivoBaja || ''
                });
            }
            const razonSocial = client.razonSocial || client.RAZON_SOCIAL || 'Mi Empresa';
            const rutClienteDisplay = client.rut || client.RUT || getLoggedRut() || '-';
            setText('dash-razon-social', razonSocial);
            setText('dash-rut', `RUT: ${rutClienteDisplay}`);
            const topbarAccountBtn = document.getElementById('topbar-account-btn');
            if (topbarAccountBtn) {
                topbarAccountBtn.title = `${razonSocial} · RUT ${rutClienteDisplay} (Mi Cuenta)`;
            }

            const taxProfile = client.perfilTributario || {};
            const registeredRegime = client.regimenTributario || client.REGIMEN_TRIBUTARIO;
            const onboardingRegime = taxProfile.regimenInferido;
            const regimen = registeredRegime || onboardingRegime || 'No configurado';
            setText('dash-regimen', formatRegimenLabel(regimen));

            const registeredVat = parseBoolean(client.afectoIVA ?? client.AFECTO_IVA);
            const onboardingVat = parseBoolean(taxProfile.afectoIva);
            const vatConflict = registeredVat !== undefined && onboardingVat !== undefined && registeredVat !== onboardingVat;
            const iva = vatConflict
                ? `Ficha: ${yesNo(registeredVat)} · Onboarding: ${yesNo(onboardingVat)}`
                : yesNo(registeredVat ?? onboardingVat);
            setText('dash-iva', registeredVat === undefined && onboardingVat === undefined ? 'No informado' : iva);

            const ppmValue = client.tasaPPM ?? client.TASA_PPM ?? taxProfile.tasaPPM ?? taxProfile.ppm;
            let ppm = 'No informado';
            let ppmNumericRate = NaN;
            if (ppmValue !== undefined && ppmValue !== null && ppmValue !== '') {
                const ppmNumber = Number(ppmValue);
                if (Number.isFinite(ppmNumber)) {
                    ppmNumericRate = ppmNumber > 1 ? ppmNumber / 100 : ppmNumber;
                    ppm = `${(ppmNumericRate * 100).toLocaleString('es-CL')}%`;
                } else {
                    ppm = String(ppmValue);
                }
            }
            setText('dash-ppm', ppm);
            window._clientProfileCache = {
                razonSocial,
                rut: rutClienteDisplay,
                regimen,
                ppmRate: ppmNumericRate
            };
            if (typeof renderDashRegimeExplainerContent === 'function') {
                renderDashRegimeExplainerContent();
            }

            if (warning) {
                const warnings = [];
                if (vatConflict) warnings.push('Afecto a IVA no coincide entre los datos de registro y el onboarding. Confirma cuál es correcto antes de usar cálculos tributarios.');
                warning.textContent = warnings.join(' ');
                warning.style.display = warnings.length ? 'block' : 'none';
            }

            const calendarList = document.getElementById('dash-calendario');
            if (calendarList) {
                const calendarValue = client.CALENDARIO || client.calendario;
                let calendarItems = Array.isArray(calendarValue) ? calendarValue : [];
                if (typeof calendarValue === 'string' && calendarValue.trim()) {
                    try {
                        const parsed = JSON.parse(calendarValue);
                        calendarItems = Array.isArray(parsed) ? parsed : [calendarValue];
                    } catch {
                        calendarItems = [calendarValue];
                    }
                }
                calendarList.replaceChildren();
                if (calendarItems.length === 0) {
                    const item = document.createElement('li');
                    item.textContent = 'Calendario no configurado.';
                    calendarList.appendChild(item);
                } else {
                    calendarItems.forEach(entry => {
                        const item = document.createElement('li');
                        const text = typeof entry === 'string'
                            ? entry
                            : [entry.obligacion, entry.vencimiento, entry.frecuencia].filter(Boolean).join(' — ');
                        item.textContent = text || 'Obligación sin detalle.';
                        calendarList.appendChild(item);
                    });
                }
            }

            const hasTaxProfile = Boolean(regimen !== 'No configurado' || registeredVat !== undefined || onboardingVat !== undefined);
            if (modalOnboarding) modalOnboarding.style.display = hasTaxProfile ? 'none' : 'flex';
            if (typeof window.loadClientCarpetaChecklist === 'function') {
                window.loadClientCarpetaChecklist();
            }
            if (typeof window.loadClientPlanInteligente === 'function') {
                window.loadClientPlanInteligente();
            }
        } catch (error) {
            console.error('Error al cargar el perfil tributario:', error);
            setText('dash-regimen', 'No disponible');
            setText('dash-ppm', 'No disponible');
            setText('dash-iva', 'No disponible');
            const calendarList = document.getElementById('dash-calendario');
            if (calendarList) {
                calendarList.replaceChildren();
                const item = document.createElement('li');
                item.textContent = 'No se pudo cargar el calendario.';
                calendarList.appendChild(item);
            }
            if (warning) {
                warning.textContent = 'No se pudo sincronizar el perfil tributario. Intenta actualizar el portal.';
                warning.style.display = 'block';
            }
        }
    }

    if (formOnboarding) {
        formOnboarding.addEventListener('submit', async (e) => {
            e.preventDefault();
            
            const estructura = document.getElementById('onb-estructura').value;
            const afectoIva = document.getElementById('onb-iva').value;
            const ventas = document.getElementById('onb-ventas').value;
            const trabajadores = document.getElementById('onb-trabajadores').value;
            const rutEmpresa = getLoggedRut();

            const payload = {
                rutEmpresa,
                estructura,
                afectoIva,
                ventas,
                trabajadores
            };

            const btn = formOnboarding.querySelector('button');
            btn.disabled = true;
            btn.innerText = "Configurando...";

            try {
                const response = await fetch('/api/onboarding-tributario', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                
                const result = await response.json();
                
                if (result.success) {
                    modalOnboarding.style.display = 'none';
                    alert(`¡Configuración completada!\nTu régimen inferido es: ${result.regimen}\nRevisa tu nuevo calendario tributario.`);
                    cargarPerfilTributario();
                } else {
                    alert("Error en el servidor al configurar el perfil.");
                }
            } catch (err) {
                console.error(err);
                alert("Error de red al guardar el onboarding.");
            } finally {
                btn.disabled = false;
                btn.innerText = "Configurar mi Perfil 🚀";
            }
        });
    }
});

async function loadImpuestos() {
    const tbody = document.querySelector('#tabla-impuestos tbody');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">Cargando...</td></tr>';
    const rut = getLoggedRut();
    await loadClientSummary();

    try {
        const response = await fetch(`/api/cliente/f29?rutCliente=${encodeURIComponent(rut)}`);
        const data = await response.json();
        if (!response.ok || !data.success) {
            throw new Error(data.error || `No se pudieron cargar los F29 (HTTP ${response.status}).`);
        }

        if (data.success && data.data && data.data.length > 0) {
            tbody.innerHTML = '';
            const stateColors = {
                borrador: { bg: 'rgba(255,193,7,0.18)', color: '#ffc107', label: 'Borrador' },
                revisado: { bg: 'rgba(96,165,250,0.2)', color: '#60a5fa', label: 'Revisado' },
                declarado: { bg: 'rgba(74,222,128,0.18)', color: '#4ade80', label: 'Declarado SII' },
                pagado: { bg: 'rgba(34,197,94,0.25)', color: '#4ade80', label: 'Pagado' }
            };
            data.data.forEach(f29 => {
                const fechaDisplay = f29.mesAno || '-';
                const ivaAPagar = f29.ivaAPagar ?? Math.max(0, Number(f29.ivaVentas) - Number(f29.ivaCompras));
                const remanenteSig = Number(f29.remanenteSiguiente) || 0;
                const st = stateColors[String(f29.estado || 'borrador').toLowerCase()] || stateColors.borrador;
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td>${fechaDisplay}</td>
                    <td>$${Number(f29.ventasNetas || 0).toLocaleString('es-CL')}</td>
                    <td>$${Number(f29.comprasNetas || 0).toLocaleString('es-CL')}</td>
                    <td>$${Number(ivaAPagar || 0).toLocaleString('es-CL')}</td>
                    <td style="color:#60a5fa;">$${remanenteSig.toLocaleString('es-CL')}</td>
                    <td>$${Number(f29.ppm || 0).toLocaleString('es-CL')}</td>
                    <td style="font-weight: bold; color: #ffeb3b;">$${Number(f29.totalPagarF29 || 0).toLocaleString('es-CL')}</td>
                    <td><span style="background:${st.bg}; color:${st.color}; padding:3px 9px; border-radius:6px; font-size:12px; font-weight:600;">${st.label}</span></td>
                `;
                tbody.appendChild(tr);
            });
        } else {
            tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;">No hay F29 registrados</td></tr>';
        }
    } catch (error) {
        console.error("Error cargando impuestos:", error);
        tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; color:#ff6b6b;">No se pudieron cargar los datos tributarios.</td></tr>';
    }
}

// ==========================================
// MÓDULO ENVÍO DTE (CLIENTE)
// ==========================================
window.facturasCliDTE = [];

document.addEventListener('DOMContentLoaded', () => {
    const csvVentas = document.getElementById('cli-csv-ventas');
    const csvCompras = document.getElementById('cli-csv-compras');
    const btnSendDte = document.getElementById('btn-send-cli-dte');

    if (csvVentas) {
        csvVentas.addEventListener('change', (e) => handleCliCsvDte(e, 'VENTA'));
    }
    if (csvCompras) {
        csvCompras.addEventListener('change', (e) => handleCliCsvDte(e, 'COMPRA'));
    }
    if (btnSendDte) {
        btnSendDte.addEventListener('click', sendCliDteToBackend);
    }
});

function handleCliCsvDte(event, tipoReg) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(e) {
        const text = e.target.result;
        const lines = text.split('\n').filter(line => line.trim() !== '');
        if (lines.length < 2) return alert("CSV vacío o inválido.");

        let sep = ';';
        if (lines[0].indexOf(';') === -1 && lines[0].indexOf(',') !== -1) sep = ',';

        const headers = lines[0].toLowerCase().split(sep).map(h => h.replace(/"/g, '').trim());
        
        const idxNeto = headers.findIndex(h => h.includes('neto'));
        const idxIva = headers.findIndex(h => h === 'iva' || h.includes('monto iva'));
        const idxTotal = headers.findIndex(h => h.includes('total'));
        const idxRut = headers.findIndex(h => h.includes('rut'));
        const idxRazon = headers.findIndex(h => h.includes('razón social') || h.includes('razon') || h.includes('nombre'));
        const idxFolio = headers.findIndex(h => h.includes('folio') || h.includes('doc'));
        const idxFecha = headers.findIndex(h => h.includes('fecha'));
        const idxTipoDoc = headers.findIndex(h => h.includes('tipo doc'));

        if(idxTotal === -1 || idxRut === -1 || idxNeto === -1) {
            return alert(`No se reconocieron las columnas en el CSV de ${tipoReg}. Asegúrese de que provenga del SII.`);
        }

        let procesados = 0;

        for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(sep).map(c => c.replace(/"/g, '').trim());
            if (cols.length > idxTotal) {
                const f = {
                    tipoReg: tipoReg,
                    fecha: cols[idxFecha] || '',
                    rut: cols[idxRut] || '',
                    razon: cols[idxRazon] || '',
                    folio: cols[idxFolio] || '',
                    tipoDoc: cols[idxTipoDoc] || '',
                    neto: Number(cols[idxNeto]) || 0,
                    iva: Number(cols[idxIva]) || 0,
                    total: Number(cols[idxTotal]) || 0
                };

                if(f.neto > 0 || f.total > 0) {
                    window.facturasCliDTE.push(f);
                    procesados++;
                }
            }
        }
        renderCliDteTable();
        alert(`CSV procesado. Se pre-visualizan ${procesados} facturas.`);
    };
    reader.readAsText(file);
}

function renderCliDteTable() {
    const tbody = document.querySelector('#table-cli-dte-preview tbody');
    if (!tbody) return;

    if (window.facturasCliDTE.length === 0) {
        tbody.innerHTML = '<tr id="row-empty-cli-dte"><td colspan="6" style="text-align: center; color: #888; font-style: italic;">Sube tus CSV para pre-visualizar las facturas.</td></tr>';
        return;
    }

    tbody.innerHTML = '';
    window.facturasCliDTE.forEach((f) => {
        const tr = document.createElement('tr');
        let badgeClass = f.tipoReg === 'VENTA' ? 'badge-success' : 'badge-warning';
        
        tr.innerHTML = `
            <td><span class="badge ${badgeClass}">${f.tipoReg}</span></td>
            <td>${f.fecha}</td>
            <td>${f.rut}</td>
            <td>${f.razon}</td>
            <td>${f.folio}</td>
            <td style="font-weight:bold;">$${f.total.toLocaleString('es-CL')}</td>
        `;
        tbody.appendChild(tr);
    });
}

async function sendCliDteToBackend() {
    const mes = document.getElementById('cli-dte-mes').value;
    const activeClientRut = getLoggedRut();

    if (!activeClientRut) return alert("No se pudo identificar la empresa autenticada. Vuelve a iniciar sesión.");
    if(!mes) return alert("Debe seleccionar Mes/Año.");
    if(window.facturasCliDTE.length === 0) return alert("No hay facturas para enviar.");

    const btn = document.getElementById('btn-send-cli-dte');
    btn.disabled = true;
    btn.innerText = "🚀 Enviando...";
    const msg = document.getElementById('cli-dte-msg');
    msg.innerText = "";

    try {
        const payload = {
            rutEmpresa: activeClientRut,
            mesAno: mes,
            facturas: window.facturasCliDTE
        };

        const response = await fetch('/api/upload-facturas-pendientes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        const result = await response.json();

        if (result.success) {
            msg.innerText = "¡Enviado al contador con éxito!";
            window.facturasCliDTE = [];
            renderCliDteTable();
        } else {
            alert(safeClientError(result.msg || result.error, "No se pudieron enviar las facturas.", response.status));
        }
    } catch (error) {
        console.error('Error enviando facturas:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(error) : 'send_dte_error');
        alert(safeClientError(error, "Error de conexión al enviar las facturas."));
    } finally {
        btn.disabled = false;
        btn.innerText = "Enviar al Contador";
    }
}

// CARGA REAL DE DATOS
window.loadVentas = async function() {
    const tbody = document.getElementById('table-ventas-body');
    if (!tbody) return;
    
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">Cargando ventas...</td></tr>';
    await loadClientSummary();
    
    try {
        const response = await fetch(`/api/cliente/dte?rutCliente=${encodeURIComponent(getLoggedRut())}`);
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.error || `No se pudieron cargar las ventas (HTTP ${response.status}).`);
        }
        if (result.success && result.data && result.data.length > 0) {
            const ventas = result.data.filter(f => (f.TIPO || '').toUpperCase() === 'VENTA');
            if (ventas.length === 0) {
                tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">No hay ventas registradas</td></tr>';
                return;
            }
            let html = '';
            ventas.forEach(v => {
                html += `
                    <tr>
                        <td style="color: #bbb;">${v.FECHA_EMISION || v.MES_AÑO}</td>
                        <td style="color: white; font-weight: 500;">${v.RAZON_SOCIAL_RECEPTOR || v.RUT_RECEPTOR}</td>
                        <td style="color: #aaa;">${v.TIPO_DTE || 'DTE'}</td>
                        <td><strong style="color:#4ade80;">$${Number(v.TOTAL).toLocaleString('es-CL')}</strong></td>
                    </tr>
                `;
            });
            tbody.innerHTML = html;
        } else {
            tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">No hay ventas registradas</td></tr>';
        }
    } catch(e) {
        console.error('Error al cargar ventas:', e);
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; color:#ff6b6b;">Error de conexión</td></tr>';
    }
};

window.loadCompras = async function() {
    const tbody = document.getElementById('table-compras-body');
    if (!tbody) return;
    
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">Cargando compras...</td></tr>';
    await loadClientSummary();
    
    try {
        const response = await fetch(`/api/cliente/dte?rutCliente=${encodeURIComponent(getLoggedRut())}`);
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.error || `No se pudieron cargar las compras (HTTP ${response.status}).`);
        }
        if (result.success && result.data && result.data.length > 0) {
            const compras = result.data.filter(f => (f.TIPO || '').toUpperCase() === 'COMPRA');
            if (compras.length === 0) {
                tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">No hay compras registradas</td></tr>';
                return;
            }
            let html = '';
            compras.forEach(c => {
                html += `
                    <tr>
                        <td style="color: #bbb;">${c.FECHA_EMISION || c.MES_AÑO}</td>
                        <td style="color: white; font-weight: 500;">${c.RAZON_SOCIAL_EMISOR || c.RUT_EMISOR}</td>
                        <td style="color: #aaa;">Folio ${c.FOLIO || '-'}</td>
                        <td><strong style="color:#ff6b6b;">$${Number(c.TOTAL).toLocaleString('es-CL')}</strong></td>
                    </tr>
                `;
            });
            tbody.innerHTML = html;
        } else {
            tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">No hay compras registradas</td></tr>';
        }
    } catch(e) {
        console.error('Error al cargar compras:', e);
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; color:#ff6b6b;">Error de conexión</td></tr>';
    }
};

function getClientPeriodValue(inputId) {
    const input = document.getElementById(inputId);
    if (!input) return '';
    if (!input.value) {
        const now = new Date();
        input.value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }
    return input.value;
}

function getClientRecordPeriod(value) {
    const text = String(value || '').trim();
    const yearFirst = text.match(/^(\d{4})[-/](\d{1,2})/);
    if (yearFirst) return `${yearFirst[1]}-${String(yearFirst[2]).padStart(2, '0')}`;
    const monthFirst = text.match(/^(\d{1,2})[-/](\d{4})/);
    if (monthFirst) return `${monthFirst[2]}-${String(monthFirst[1]).padStart(2, '0')}`;
    return '';
}

function getClientBankAmount(movement) {
    const amount = Number(movement.monto) || 0;
    const direction = String(movement.cargoAbono || movement.cargosAbonos || movement.tipo || '').toUpperCase();
    if (direction.includes('CARGO')) return -Math.abs(amount);
    if (direction.includes('ABONO')) return Math.abs(amount);
    return amount;
}

function appendClientCell(row, value) {
    const cell = document.createElement('td');
    cell.textContent = value == null ? '-' : String(value);
    row.appendChild(cell);
    return cell;
}

function showClientTableMessage(tbody, colspan, message, isError = false) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = colspan;
    cell.style.textAlign = 'center';
    if (isError) cell.style.color = '#ff6b6b';
    cell.textContent = isError
        ? safeClientError(message, 'No se pudo cargar la información. Intenta nuevamente.')
        : message;
    row.appendChild(cell);
    tbody.replaceChildren(row);
}

window.loadFlujoCaja = async function() {
    const tbody = document.getElementById('table-flujo-caja-body');
    if (!tbody) return;
    const periodo = getClientPeriodValue('flujo-caja-periodo');
    const rutCliente = getLoggedRut();
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">Cargando movimientos...</td></tr>';

    try {
        if (!rutCliente) throw new Error('No se pudo identificar la empresa autenticada.');
        const response = await fetch(`/api/movimientos-cartola?rutCliente=${encodeURIComponent(rutCliente)}`);
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.movimientos)) {
            throw new Error(result.error || `No se pudieron cargar los movimientos (HTTP ${response.status}).`);
        }

        const movimientos = result.movimientos.filter(movement =>
            getClientRecordPeriod(movement.fecha) === periodo
        );
        const entradas = movimientos.reduce((total, movement) => total + Math.max(0, getClientBankAmount(movement)), 0);
        const salidas = movimientos.reduce((total, movement) => total + Math.max(0, -getClientBankAmount(movement)), 0);
        document.getElementById('flujo-caja-entradas').textContent = formatClientCurrency(entradas);
        document.getElementById('flujo-caja-salidas').textContent = formatClientCurrency(salidas);
        document.getElementById('flujo-caja-neto').textContent = formatClientCurrency(entradas - salidas);

        tbody.replaceChildren();
        if (movimientos.length === 0) {
            tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">No hay movimientos bancarios para este período.</td></tr>';
            return;
        }
        movimientos.forEach(movement => {
            const row = document.createElement('tr');
            const amount = getClientBankAmount(movement);
            appendClientCell(row, movement.fecha || '-');
            appendClientCell(row, movement.glosaBanco || movement.descripcion || movement.glosa || '-');
            const amountCell = appendClientCell(row, formatClientCurrency(amount));
            amountCell.style.color = amount < 0 ? '#ff6b6b' : '#4ade80';
            appendClientCell(row, movement.conciliado ? 'Conciliado' : 'Pendiente');
            tbody.appendChild(row);
        });
    } catch (error) {
        console.error('Error cargando flujo de caja:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(error) : 'flujo_caja_error');
        showClientTableMessage(tbody, 4, safeClientError(error, 'No se pudo cargar el flujo de caja. Intenta nuevamente.'), true);
    }
};

window.loadPagosProveedores = async function() {
    const tbody = document.getElementById('table-pagos-proveedores-body');
    if (!tbody) return;
    const periodo = getClientPeriodValue('pagos-proveedores-periodo');
    const rutCliente = getLoggedRut();
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">Cargando compras...</td></tr>';

    try {
        if (!rutCliente) throw new Error('No se pudo identificar la empresa autenticada.');
        const response = await fetch(`/api/cliente/dte?rutCliente=${encodeURIComponent(rutCliente)}`);
        const result = await response.json();
        if (!response.ok || !result.success || !Array.isArray(result.data)) {
            throw new Error(result.error || `No se pudieron cargar las compras (HTTP ${response.status}).`);
        }

        const compras = result.data.filter(invoice =>
            String(invoice.TIPO || '').toUpperCase() === 'COMPRA' &&
            getClientRecordPeriod(invoice['MES_AÑO'] || invoice.periodo || invoice.FECHA) === periodo
        );
        const pendientes = compras.filter(invoice => {
            const estado = String(invoice.estado || '').toUpperCase();
            return estado !== 'CONCILIADO' && estado !== 'PAGADO' && invoice.origen !== 'BANCO';
        });
        document.getElementById('pagos-proveedores-cantidad').textContent = String(pendientes.length);
        document.getElementById('pagos-proveedores-saldo').textContent = formatClientCurrency(
            pendientes.reduce((total, invoice) => total + (Number(invoice.TOTAL) || 0), 0)
        );

        tbody.replaceChildren();
        if (compras.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;">No hay compras para este período.</td></tr>';
            return;
        }
        compras.forEach(invoice => {
            const row = document.createElement('tr');
            const estado = String(invoice.estado || '').toUpperCase();
            const pagada = estado === 'CONCILIADO' || estado === 'PAGADO' || invoice.origen === 'BANCO';
            appendClientCell(row, invoice.FECHA_EMISION || invoice.FECHA || '-');
            appendClientCell(row, invoice.RAZON_SOCIAL_EMISOR || invoice.RUT_EMISOR || '-');
            appendClientCell(row, invoice.FOLIO || '-');
            appendClientCell(row, formatClientCurrency(invoice.TOTAL));
            appendClientCell(row, pagada ? 'Pagada / conciliada' : 'Pendiente de pago');
            tbody.appendChild(row);
        });
    } catch (error) {
        console.error('Error cargando pagos a proveedores:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(error) : 'pagos_proveedores_error');
        showClientTableMessage(tbody, 5, safeClientError(error, 'No se pudieron cargar los pagos a proveedores. Intenta nuevamente.'), true);
    }
};

window.loadReportes = function() {
    getClientPeriodValue('reporte-contable-periodo');
};

window.downloadClientReportPdf = async function() {
    const status = document.getElementById('reporte-contable-estado');
    const periodo = getClientPeriodValue('reporte-contable-periodo');
    const rutCliente = getLoggedRut();
    if (!rutCliente) {
        if (status) status.textContent = 'No se pudo identificar la empresa autenticada.';
        return;
    }

    if (status) status.textContent = 'Generando reporte...';
    try {
        const response = await fetch(
            `/api/cliente/reporte-pdf?rutCliente=${encodeURIComponent(rutCliente)}&periodo=${encodeURIComponent(periodo)}`
        );
        if (!response.ok) {
            let message = `No se pudo generar el reporte (HTTP ${response.status}).`;
            try {
                const result = await response.json();
                message = result.error || message;
            } catch (error) {
                console.error('Error leyendo respuesta del reporte:', error);
            }
            throw new Error(message);
        }
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `reporte_contable_${periodo}.pdf`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        if (status) status.textContent = 'Reporte PDF descargado.';
    } catch (error) {
        console.error('Error descargando reporte contable:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(error) : 'reporte_error');
        if (status) status.textContent = safeClientError(error, 'No se pudo generar el reporte en este momento.');
    }
};

window.loadContabilidad = async function() {
    const tbody = document.getElementById('contabilidad-movimientos-body');
    if (!tbody) return;
    await loadClientSummary();
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:20px;">Cargando asientos contables...</td></tr>';

    try {
        const rutCliente = getLoggedRut();
        const response = await fetch(`/api/asientos?rutCliente=${encodeURIComponent(rutCliente)}`);
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.error || `No se pudieron cargar los asientos (HTTP ${response.status}).`);
        }

        if (!Array.isArray(result.data) || result.data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:20px;">No hay asientos contables registrados.</td></tr>';
            return;
        }

        tbody.replaceChildren();
        result.data.forEach(asiento => {
            const row = document.createElement('tr');
            const dateCell = document.createElement('td');
            const periodCell = document.createElement('td');
            const detailCell = document.createElement('td');
            const debitCell = document.createElement('td');
            const creditCell = document.createElement('td');
            const movements = Array.isArray(asiento.movimientos) ? asiento.movimientos : [];
            const debit = Number(asiento.totalDebe) || movements.reduce((sum, movement) => sum + (Number(movement.debe) || 0), 0);
            const credit = Number(asiento.totalHaber) || movements.reduce((sum, movement) => sum + (Number(movement.haber) || 0), 0);

            dateCell.textContent = asiento.fecha || '—';
            periodCell.textContent = asiento.periodo?.id || '—';
            detailCell.textContent = asiento.glosa || 'Asiento contable';
            debitCell.textContent = formatClientCurrency(debit);
            creditCell.textContent = formatClientCurrency(credit);
            debitCell.style.textAlign = 'right';
            creditCell.style.textAlign = 'right';
            row.append(dateCell, periodCell, detailCell, debitCell, creditCell);
            tbody.appendChild(row);
        });
    } catch (error) {
        console.error('Error al cargar asientos contables:', error);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:20px; color:#ff6b6b;">No se pudieron cargar los asientos contables.</td></tr>';
    }
};

window.loadRemuneracionesCliente = function() {
    loadLiquidaciones();
};

function downloadPayrollPdfBase64(base64, filename) {
    const binary = window.atob(base64);
    const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename || 'liquidacion.pdf';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function loadLiquidaciones() {
    const tbody = document.getElementById('table-rem-body');
    if(!tbody) return;

    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px;">Cargando liquidaciones...</td></tr>';
    await loadClientSummary();
    const rut = getLoggedRut();

    try {
        const response = await fetch('/api/remuneraciones/lista-liquidaciones', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clienteId: rut })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            throw new Error(result.error || `No se pudieron cargar las liquidaciones (HTTP ${response.status}).`);
        }

        if (Array.isArray(result.data) && result.data.length > 0) {
            tbody.replaceChildren();
            
            // Fix table header if needed
            const thead = tbody.parentElement.querySelector('thead tr');
            if (thead && thead.children.length === 3) {
                const th = document.createElement('th');
                th.innerText = "ACCIÓN";
                thead.appendChild(th);
            }

            result.data.forEach(row => {
                const liquidacion = row.liquidacion || row;
                const tr = document.createElement('tr');
                const workerCell = document.createElement('td');
                const name = document.createElement('div');
                name.style.fontWeight = '500';
                name.textContent = row.trabajadorNombre || row.NOMBRE_TRABAJADOR || row.trabajadorId || '-';
                const period = document.createElement('div');
                period.style.cssText = 'font-size: 11px; color: #888;';
                period.textContent = `Periodo: ${row.periodo || row.MES_AO || '-'}`;
                workerCell.append(name, period);

                const netCell = document.createElement('td');
                netCell.style.fontWeight = '500';
                netCell.textContent = formatClientCurrency(liquidacion.liquido_pago ?? row.LIQUIDO_A_PAGAR);

                const statusCell = document.createElement('td');
                const status = document.createElement('span');
                status.className = 'badge badge-success';
                status.textContent = 'Generada';
                statusCell.appendChild(status);

                const actionCell = document.createElement('td');
                const pdfFilename = `liquidacion_${row.periodo || row.MES_AO || 'periodo'}_${row.trabajadorId || 'trabajador'}.pdf`;
                if (row.id || row.urlPDF || row.pdfBase64) {
                    const btnGroup = document.createElement('div');
                    btnGroup.style.cssText = 'display: inline-flex; gap: 6px; flex-wrap: wrap;';

                    const btnVer = document.createElement('button');
                    btnVer.type = 'button';
                    btnVer.className = 'btn-primary';
                    btnVer.style.cssText = 'padding: 5px 10px; font-size: 12px;';
                    btnVer.innerHTML = '<i class="fas fa-eye"></i> Ver';
                    btnVer.addEventListener('click', () => {
                        if (row.id) {
                            window.openClientPayslipPdf(row.id, false, pdfFilename);
                        } else if (row.urlPDF) {
                            window.descargarPDF(row.urlPDF);
                        } else {
                            downloadPayrollPdfBase64(row.pdfBase64, pdfFilename);
                        }
                    });

                    const btnDesc = document.createElement('button');
                    btnDesc.type = 'button';
                    btnDesc.className = 'btn-secondary';
                    btnDesc.style.cssText = 'padding: 5px 10px; font-size: 12px; border: 1px solid #02ba9c; color: #02ba9c;';
                    btnDesc.innerHTML = '<i class="fas fa-download"></i> PDF';
                    btnDesc.addEventListener('click', () => {
                        if (row.id) {
                            window.openClientPayslipPdf(row.id, true, pdfFilename);
                        } else if (row.urlPDF) {
                            window.descargarPDF(row.urlPDF);
                        } else {
                            downloadPayrollPdfBase64(row.pdfBase64, pdfFilename);
                        }
                    });

                    btnGroup.append(btnVer, btnDesc);
                    actionCell.appendChild(btnGroup);
                } else {
                    actionCell.textContent = 'PDF no disponible';
                }

                tr.append(workerCell, netCell, statusCell, actionCell);
                tbody.appendChild(tr);
            });
        } else {
            tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px;">No hay liquidaciones registradas para esta empresa.</td></tr>';
        }
    } catch (error) {
        console.error("Error al cargar liquidaciones:", error);
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px; color: #ff6b6b;">Error de conexión con el servidor.</td></tr>';
    }
}


window.openClientPayslipPdf = async function(liquidacionId, download = false, filename = 'liquidacion.pdf') {
    if (!liquidacionId) {
        alert('Liquidación inválida.');
        return;
    }
    try {
        const token = await getClientAuthToken();
        const url = `/api/cliente/liquidaciones/${encodeURIComponent(liquidacionId)}/pdf${download ? '?download=1' : ''}`;
        const response = await fetch(url, {
            method: 'GET',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            alert(safeClientError(errData.error, 'No se pudo obtener el PDF de la liquidación.', response.status));
            return;
        }
        const blob = await response.blob();
        const blobUrl = URL.createObjectURL(blob);
        if (download) {
            const a = document.createElement('a');
            a.href = blobUrl;
            a.download = filename;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
        } else {
            window.open(blobUrl, '_blank');
        }
    } catch (e) {
        console.error('Error al abrir PDF de liquidación:', e);
        alert('Error de conexión al intentar abrir la liquidación.');
    }
};

window.descargarPDF = async function(filePath) {
    if (!filePath || filePath === 'undefined') {
        alert("El archivo PDF no está disponible.");
        return;
    }
    
    try {
        const response = await fetch('/api/remuneraciones/descargar-pdf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filePath, clienteId: getLoggedRut() })
        });
        
        const result = await response.json();
        
        if (result.success && result.url) {
            window.open(result.url, '_blank');
        } else if (result.success && result.pdfBase64) {
            downloadPayrollPdfBase64(result.pdfBase64, result.filename || 'liquidacion.pdf');
        } else {
            alert(safeClientError(result.error, "No se pudo obtener el enlace de descarga.", response.status));
        }
    } catch (e) {
        alert(safeClientError(e, "Error de conexión al servidor."));
    }
}

// MÓDULO DE SUBIDA DE DOCUMENTOS (CLIENTE)
// ==========================================
let currentFileToUpload = null;

window.handleFileSelect = function(event) {
    if (window.clientIsReadOnly) {
        alert('Tu cuenta está en estado Suspendido (solo lectura). No es posible subir nuevos documentos.');
        if (event && event.target) event.target.value = '';
        return;
    }
    const file = event.target.files[0];
    const display = document.getElementById('file-name-display');
    const btn = document.getElementById('btn-upload-doc');
    
    if (file) {
        if (file.size === 0) {
            alert("El archivo seleccionado está vacío.");
            event.target.value = '';
            currentFileToUpload = null;
            display.innerText = "Ningún archivo seleccionado (Max 10MB)";
            btn.style.display = 'none';
            return;
        }
        if (file.size > 10 * 1024 * 1024) {
            alert("El archivo excede el límite de 10MB");
            event.target.value = '';
            currentFileToUpload = null;
            display.innerText = "Ningún archivo seleccionado (Max 10MB)";
            btn.style.display = 'none';
            return;
        }
        const nameParts = String(file.name || '').toLowerCase().split('.').filter(Boolean);
        const suspiciousIntermediateExts = new Set(['exe', 'bat', 'cmd', 'js', 'mjs', 'php', 'sh', 'ps1', 'html', 'htm', 'svg', 'vbs', 'dll', 'msi', 'scr']);
        if (nameParts.length > 2 && nameParts.slice(1, -1).some(ext => suspiciousIntermediateExts.has(ext))) {
            alert("Nombre de archivo rechazado por doble extensión sospechosa.");
            event.target.value = '';
            currentFileToUpload = null;
            display.innerText = "Ningún archivo seleccionado (Max 10MB)";
            btn.style.display = 'none';
            return;
        }
        currentFileToUpload = file;
        const sizeLabel = file.size >= 1024 * 1024
            ? `${(file.size / (1024 * 1024)).toFixed(2)} MB`
            : `${Math.max(1, Math.round(file.size / 1024))} KB`;
        display.innerText = `${file.name} · ${sizeLabel}`;
        btn.style.display = 'inline-block';
    } else {
        currentFileToUpload = null;
        display.innerText = "Arrastra tu archivo aquí o haz clic (PDF, imagen, CSV o Excel · Máx. 10 MB)";
        btn.style.display = 'none';
    }
}

let isClientDocumentUploadInFlight = false;
let pendingClientUploadAttemptKey = null;
let pendingClientUploadFingerprint = '';

function createClientUploadIdempotencyKey() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `cli-${crypto.randomUUID()}`;
    }
    return `cli-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function readClientFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
        reader.onabort = () => reject(new Error('La lectura del archivo fue cancelada.'));
        reader.readAsDataURL(file);
    });
}

function formatClientDocumentError(data, httpStatus, fallback) {
    const code = data && typeof data.code === 'string' ? data.code : '';
    const serverMsg = data && typeof data.error === 'string' ? data.error : '';
    if (httpStatus === 413 || code === 'FILE_TOO_LARGE') {
        return safeClientError(serverMsg || 'El archivo excede el tamaño máximo permitido (10 MB).', 'El archivo excede el tamaño máximo permitido (10 MB).', 413);
    }
    if (code === 'SUSPICIOUS_DOUBLE_EXTENSION') {
        return safeClientError(serverMsg || 'Nombre de archivo rechazado por doble extensión sospechosa.', 'Nombre de archivo rechazado por doble extensión sospechosa.', 415);
    }
    if (code === 'INVALID_FILE_SIGNATURE') {
        return safeClientError(serverMsg || 'El contenido real del archivo está dañado o no corresponde al formato declarado.', 'El contenido real del archivo está dañado o no corresponde al formato declarado.', 415);
    }
    if (httpStatus === 415 || code === 'UNSUPPORTED_FILE_TYPE' || code === 'INVALID_MIME_TYPE') {
        return safeClientError(serverMsg || 'Tipo de archivo no permitido. Verifica los formatos habilitados (PDF por defecto).', 'Tipo de archivo no permitido. Verifica los formatos habilitados (PDF por defecto).', 415);
    }
    if (httpStatus === 403 || code === 'ACCESS_DENIED') {
        return safeClientError(serverMsg || 'No tienes permiso para acceder a este documento.', 'No tienes permiso para acceder a este documento.', 403);
    }
    if (httpStatus === 404 || code === 'DOCUMENT_NOT_FOUND') {
        return safeClientError(serverMsg || 'El documento solicitado no está disponible.', 'El documento solicitado no está disponible.', 404);
    }
    if (httpStatus === 409 || code === 'UPLOAD_IN_PROGRESS') {
        return safeClientError(serverMsg || 'Ya hay una subida en curso para este documento. Espera unos segundos.', 'Ya hay una subida en curso para este documento. Espera unos segundos.', 409);
    }
    return safeClientError(serverMsg, fallback || 'No se pudo completar la operación documental.', httpStatus);
}

let selectedChecklistItemId = null;

window.clearSelectedChecklistItem = function() {
    selectedChecklistItemId = null;
    const banner = document.getElementById('selected-checklist-item-banner');
    if (banner) banner.style.display = 'none';
};

window.startChecklistItemUpload = function(itemId, itemLabel) {
    if (window.clientIsReadOnly) {
        alert('Tu cuenta está en estado Suspendido (solo lectura). No es posible subir nuevos documentos.');
        return;
    }
    selectedChecklistItemId = itemId || null;
    const categoriaEl = document.getElementById('client-doc-categoria');
    if (categoriaEl) categoriaEl.value = 'carpeta_tributaria';
    const banner = document.getElementById('selected-checklist-item-banner');
    const bannerText = document.getElementById('selected-checklist-item-text');
    if (banner && bannerText && itemLabel) {
        bannerText.textContent = `Subiendo respaldo para: ${itemLabel}`;
        banner.style.display = 'flex';
    }
    const fileInput = document.getElementById('client-doc-upload');
    if (fileInput) fileInput.click();
};

window.clientPlanInteligenteState = null;

function formatClpPlan(amount) {
    const n = Number(amount);
    if (!Number.isFinite(n)) return '—';
    return new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(Math.round(n));
}

function escapePlanHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

window.loadClientPlanInteligente = async function() {
    const card = document.getElementById('card-plan-inteligente');
    const container = document.getElementById('plan-inteligente-content');
    if (!card || !container) return;
    try {
        const token = await getClientAuthToken();
        if (!token) return;
        const res = await fetch('/api/cliente/plan-inteligente', {
            headers: { Authorization: `Bearer ${token}` }
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json || !json.success || !json.data) return;

        window.clientPlanInteligenteState = json.data;
        const { perfil, explicacionPerfil, modulosRecomendados, planActual, datosPago, politicas } = json.data;
        const hasPlan = Boolean(planActual && (planActual.planContratado || (Array.isArray(planActual.modulosContratados) && planActual.modulosContratados.length > 0)) && planActual.estadoPlan !== 'sin_plan');

        const dashPlanBanner = document.getElementById('dash-plan-pendiente-banner');
        if (dashPlanBanner) {
            dashPlanBanner.style.display = hasPlan ? 'none' : 'block';
        }

        const setCuentaText = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val || 'No informado'; };
        const profileData = window.currentClientProfile || {};
        setCuentaText('cuenta-razon-social', profileData.razonSocial || profileData.nombre || json.data.clienteId);
        setCuentaText('cuenta-rut', profileData.rut || json.data.clienteId);
        setCuentaText('cuenta-regimen', (perfil && perfil.regimenTributario) || profileData.regimenTributario);
        setCuentaText('cuenta-email', profileData.emailContacto || profileData.email || (firebase.auth().currentUser && firebase.auth().currentUser.email));

        card.style.display = 'block';
        if (!hasPlan) {
            const dias = Array.isArray(datosPago && datosPago.diasCobroPermitidos) ? datosPago.diasCobroPermitidos : [30, 1, 5];
            const modCardsHtml = (modulosRecomendados || []).map((mod) => {
                const extraNote = mod.id === 'remuneraciones' && mod.topeTrabajadores
                    ? ` · Incluye hasta ${mod.topeTrabajadores} trabajadores (+${formatClpPlan(mod.valorTrabajadorAdicionalCLP)} c/u adicional)`
                    : '';
                return `
                    <label style="display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border-radius: 10px; background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.1); cursor: pointer;">
                        <input type="checkbox" class="plan-int-mod-cb" value="${escapePlanHtml(mod.id)}" data-precio="${Number(mod.precioMensualCLP || 0)}" checked onchange="updatePlanInteligenteTotal()" style="margin-top: 3px; width: 16px; height: 16px;">
                        <div style="flex: 1; min-width: 0;">
                            <div style="display: flex; justify-content: space-between; gap: 10px; flex-wrap: wrap;">
                                <strong style="color: #fff; font-size: 14px;">${escapePlanHtml(mod.nombre)}</strong>
                                <strong style="color: #4ade80; font-size: 14px;">${formatClpPlan(mod.precioMensualCLP)} / mes</strong>
                            </div>
                            <div style="font-size: 12px; color: #94a3b8; margin-top: 4px;">${escapePlanHtml(mod.motivoRecomendacion || '')}</div>
                            <div style="font-size: 11px; color: #cbd5e1; margin-top: 4px;">${escapePlanHtml(mod.alcance || '')}${escapePlanHtml(extraNote)}</div>
                        </div>
                    </label>
                `;
            }).join('');

            const diasHtml = dias.map((d, idx) => `
                <label style="display: inline-flex; align-items: center; gap: 6px; padding: 7px 12px; border-radius: 8px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.12); font-size: 13px; color: #fff; cursor: pointer;">
                    <input type="radio" name="plan-int-dia-cobro" value="${d}" ${idx === 0 ? 'checked' : ''}> Día ${d} de cada mes
                </label>
            `).join('');

            container.innerHTML = `
                <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 10px; margin-bottom: 12px;">
                    <div>
                        <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                            <h3 style="margin: 0; font-size: 17px; color: #fff;"><i class="fas fa-magic" style="color: #02ba9c; margin-right: 6px;"></i>Arma tu Plan Inteligente</h3>
                            <span style="font-size: 11px; font-weight: 700; padding: 3px 10px; border-radius: 999px; background: rgba(2,186,156,0.18); color: #5eead4;">Sugerido según tu perfil</span>
                        </div>
                        <p style="margin: 6px 0 0 0; font-size: 13px; color: #cbd5e1;">${escapePlanHtml(explicacionPerfil || '')}</p>
                    </div>
                </div>

                <div style="display: flex; flex-direction: column; gap: 10px; margin-bottom: 16px;">
                    ${modCardsHtml || '<p style="color:#94a3b8; font-size:13px;">No hay módulos sugeridos activos para tu perfil. Solicita un plan a medida.</p>'}
                </div>

                <div style="margin-bottom: 14px;">
                    <div style="font-size: 12px; font-weight: 600; color: #cbd5e1; margin-bottom: 8px;">Elige tu fecha mensual de pago por transferencia bancaria:</div>
                    <div style="display: flex; flex-wrap: wrap; gap: 8px;">${diasHtml}</div>
                </div>

                <div style="padding: 12px 14px; border-radius: 8px; background: rgba(0,0,0,0.28); border: 1px solid rgba(255,255,255,0.08); margin-bottom: 12px;">
                    <div style="font-size: 12px; font-weight: 700; color: #fde68a; margin-bottom: 6px;"><i class="fas fa-shield-alt"></i> Políticas y responsabilidades de lo que contratas</div>
                    <div style="font-size: 12px; color: #cbd5e1; white-space: pre-line; line-height: 1.5; max-height: 130px; overflow-y: auto;">${escapePlanHtml((politicas && politicas.textoResponsabilidades) || '')}</div>
                    <label style="display: flex; align-items: flex-start; gap: 8px; margin-top: 10px; font-size: 12px; color: #fff; cursor: pointer;">
                        <input type="checkbox" id="plan-int-aceptar-politicas" style="margin-top: 2px;">
                        <span>Acepto el alcance de los servicios seleccionados, la fecha de pago por transferencia y las responsabilidades indicadas.</span>
                    </label>
                </div>

                <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 12px;">
                    <div>
                        <span style="font-size: 12px; color: #94a3b8;">Total mensual estimado:</span>
                        <div id="plan-int-total" style="font-size: 22px; font-weight: 800; color: #4ade80;">$0</div>
                    </div>
                    <div style="display: flex; flex-wrap: wrap; gap: 10px;">
                        <button type="button" class="btn-secondary" style="padding: 10px 14px; font-size: 13px;" onclick="togglePlanMedidaForm()">
                            Necesito otro servicio / Plan a medida
                        </button>
                        <button type="button" id="btn-confirmar-plan-inteligente" class="btn-primary" style="padding: 10px 18px; font-size: 13px;" onclick="confirmarPlanInteligente()">
                            <i class="fas fa-check-circle"></i> Confirmar mi Plan Inteligente
                        </button>
                    </div>
                </div>

                <div id="plan-medida-box" style="display: none; margin-top: 14px; padding-top: 14px; border-top: 1px solid rgba(255,255,255,0.1);">
                    <label style="font-size: 12px; color: #cbd5e1; display: block; margin-bottom: 6px;">Cuéntanos qué servicio adicional o plan especial necesitas y el equipo de SV Contabilidades gestionará tu propuesta:</label>
                    <textarea id="plan-medida-detalle" rows="3" class="form-input" placeholder="Ej. Necesito Operación Renta, más de 5 trabajadores, rectificatoria SII o asesoría específica..." style="width: 100%; padding: 10px; background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.15); border-radius: 8px; color: #fff;"></textarea>
                    <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px;">
                        <button type="button" class="btn-secondary" style="padding: 8px 12px; font-size: 12px;" onclick="togglePlanMedidaForm(false)">Cancelar</button>
                        <button type="button" id="btn-enviar-plan-medida" class="btn-primary" style="padding: 8px 14px; font-size: 12px;" onclick="enviarSolicitudPlanMedida()">Enviar caso al equipo</button>
                    </div>
                </div>
            `;
            window.updatePlanInteligenteTotal();
            return;
        }

        const estadoLabels = {
            activo: { text: 'Plan Activo', bg: 'rgba(74,222,128,0.16)', color: '#4ade80' },
            pendiente_activacion: { text: 'Pendiente de activación', bg: 'rgba(251,191,36,0.18)', color: '#fde68a' },
            pausado: { text: 'Plan Pausado', bg: 'rgba(248,113,113,0.18)', color: '#fca5a5' }
        };
        const st = estadoLabels[planActual.estadoPlan] || estadoLabels.activo;
        const chips = (planActual.modulosContratadosDetalle && planActual.modulosContratadosDetalle.length > 0
            ? planActual.modulosContratadosDetalle.map((m) => m.nombreCorto || m.nombre)
            : (planActual.modulosContratados || [])
        ).map((lbl) => `<span style="display:inline-flex; align-items:center; gap:5px; padding:4px 10px; border-radius:999px; font-size:11px; font-weight:600; background:rgba(2,186,156,0.16); border:1px solid rgba(2,186,156,0.35); color:#5eead4;"><i class="fas fa-check"></i> ${escapePlanHtml(lbl)}</span>`).join('');

        container.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 12px;">
                <div>
                    <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                        <h3 style="margin: 0; font-size: 16px; color: #fff;"><i class="fas fa-file-contract" style="color: #02ba9c; margin-right: 6px;"></i>${escapePlanHtml(planActual.planContratado || 'Mi Plan Contratado')}</h3>
                        <span style="font-size: 11px; font-weight: 700; padding: 3px 10px; border-radius: 999px; background: ${st.bg}; color: ${st.color};">${st.text}</span>
                    </div>
                    <div style="font-size: 13px; color: #cbd5e1; margin-top: 6px;">
                        Valor mensual: <strong style="color: #4ade80;">${formatClpPlan(planActual.montoMensualCLP)}</strong> · Día de pago: <strong>Día ${escapePlanHtml(planActual.diaCobro || '—')} de cada mes</strong> · Medio: <strong>${escapePlanHtml((datosPago && datosPago.metodo) || 'Transferencia bancaria')}</strong>
                    </div>
                    ${chips ? `<div style="display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px;">${chips}</div>` : ''}
                </div>
                <button type="button" class="btn-secondary" style="padding: 8px 12px; font-size: 12px;" onclick="togglePlanMedidaForm()">
                    Solicitar servicio adicional
                </button>
            </div>

            <div style="margin-top: 14px; padding: 12px 14px; border-radius: 8px; background: rgba(0,0,0,0.28); border: 1px solid rgba(255,255,255,0.08); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
                <div style="font-size: 12px; color: #cbd5e1; line-height: 1.55;">
                    <strong style="color: #fff;">Datos para transferencia bancaria:</strong><br>
                    ${escapePlanHtml(datosPago.titular)} · RUT ${escapePlanHtml(datosPago.rut)}<br>
                    ${escapePlanHtml(datosPago.banco)} · ${escapePlanHtml(datosPago.tipoCuenta)} N° <strong>${escapePlanHtml(datosPago.numeroCuenta)}</strong> · Comprobantes a: <strong>${escapePlanHtml(datosPago.correoComprobante)}</strong>
                </div>
                <button type="button" id="btn-copiar-datos-transfer" class="btn-secondary" style="padding: 8px 14px; font-size: 12px;" onclick="copiarDatosTransferenciaPlan()">
                    <i class="fas fa-copy"></i> Copiar datos
                </button>
            </div>

            <div id="plan-medida-box" style="display: none; margin-top: 12px; padding-top: 12px; border-top: 1px solid rgba(255,255,255,0.1);">
                <label style="font-size: 12px; color: #cbd5e1; display: block; margin-bottom: 6px;">Describe el servicio adicional o ajuste que necesitas:</label>
                <textarea id="plan-medida-detalle" rows="3" class="form-input" placeholder="Ej. Necesito agregar Remuneraciones, Operación Renta o un trámite puntual..." style="width: 100%; padding: 10px; background: rgba(0,0,0,0.35); border: 1px solid rgba(255,255,255,0.15); border-radius: 8px; color: #fff;"></textarea>
                <div style="display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px;">
                    <button type="button" class="btn-secondary" style="padding: 8px 12px; font-size: 12px;" onclick="togglePlanMedidaForm(false)">Cancelar</button>
                    <button type="button" id="btn-enviar-plan-medida" class="btn-primary" style="padding: 8px 14px; font-size: 12px;" onclick="enviarSolicitudPlanMedida()">Enviar al equipo</button>
                </div>
            </div>
        `;
    } catch (err) {
        console.warn('No se pudo cargar Plan Inteligente:', err);
    }
};

window.updatePlanInteligenteTotal = function() {
    const totalEl = document.getElementById('plan-int-total');
    if (!totalEl) return;
    let total = 0;
    document.querySelectorAll('.plan-int-mod-cb:checked').forEach((cb) => {
        total += Number(cb.getAttribute('data-precio') || 0);
    });
    totalEl.textContent = `${formatClpPlan(total)} / mes`;
};

window.confirmarPlanInteligente = async function() {
    const modulos = Array.from(document.querySelectorAll('.plan-int-mod-cb:checked')).map((cb) => cb.value);
    const diaRadio = document.querySelector('input[name="plan-int-dia-cobro"]:checked');
    const diaCobro = diaRadio ? Number(diaRadio.value) : null;
    const politicasAceptadas = Boolean(document.getElementById('plan-int-aceptar-politicas')?.checked);

    if (modulos.length === 0) {
        alert('Selecciona al menos uno de los servicios sugeridos para armar tu Plan Inteligente.');
        return;
    }
    if (!politicasAceptadas) {
        alert('Debes marcar la casilla de aceptación de políticas y responsabilidades antes de confirmar.');
        return;
    }

    const btn = document.getElementById('btn-confirmar-plan-inteligente');
    if (btn) { btn.disabled = true; btn.textContent = 'Confirmando plan...'; }
    try {
        const token = await getClientAuthToken();
        const res = await fetch('/api/cliente/plan-inteligente/seleccionar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ modulos, diaCobro, politicasAceptadas })
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json || !json.success) {
            alert((json && json.error) || 'No se pudo confirmar tu Plan Inteligente.');
            return;
        }
        alert(json.message || 'Plan Inteligente confirmado. Revisa los datos de transferencia en tu portal.');
        await window.loadClientPlanInteligente();
        if (typeof window.loadMisFirmas === 'function') await window.loadMisFirmas();
    } catch (err) {
        alert('Error de conexión al confirmar tu Plan Inteligente.');
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-check-circle"></i> Confirmar mi Plan Inteligente'; }
    }
};

window.togglePlanMedidaForm = function(force) {
    const box = document.getElementById('plan-medida-box');
    if (!box) return;
    const show = typeof force === 'boolean' ? force : box.style.display === 'none';
    box.style.display = show ? 'block' : 'none';
};

window.enviarSolicitudPlanMedida = async function() {
    const detalleEl = document.getElementById('plan-medida-detalle');
    const btn = document.getElementById('btn-enviar-plan-medida');
    const detalle = (detalleEl && detalleEl.value || '').trim();
    if (detalle.length < 10) {
        alert('Cuéntanos brevemente qué servicios necesitas (mínimo 10 caracteres).');
        return;
    }
    if (btn) { btn.disabled = true; btn.textContent = 'Enviando...'; }
    try {
        const token = await getClientAuthToken();
        const res = await fetch('/api/cliente/plan-inteligente/solicitar-medida', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ detalle })
        });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json || !json.success) {
            alert((json && json.error) || 'No se pudo enviar tu solicitud.');
            return;
        }
        if (detalleEl) detalleEl.value = '';
        window.togglePlanMedidaForm(false);
        alert(json.message || 'Solicitud enviada al equipo de SV Contabilidades.');
    } catch (err) {
        alert('Error de conexión al enviar tu solicitud.');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = 'Enviar al equipo'; }
    }
};

window.copiarDatosTransferenciaPlan = async function() {
    const pago = window.clientPlanInteligenteState && window.clientPlanInteligenteState.datosPago;
    if (!pago) return;
    const text = [
        `Titular: ${pago.titular}`,
        `RUT: ${pago.rut}`,
        `Banco: ${pago.banco}`,
        `Tipo de cuenta: ${pago.tipoCuenta}`,
        `N° de cuenta: ${pago.numeroCuenta}`,
        `Correo comprobante: ${pago.correoComprobante}`
    ].join('\n');
    try {
        await navigator.clipboard.writeText(text);
        const btn = document.getElementById('btn-copiar-datos-transfer');
        if (btn) {
            btn.innerHTML = '<i class="fas fa-check"></i> Copiado';
            setTimeout(() => { btn.innerHTML = '<i class="fas fa-copy"></i> Copiar datos'; }, 2000);
        }
    } catch (_) {
        alert(text);
    }
};

window.loadClientCarpetaChecklist = async function() {
    const dashCard = document.getElementById('card-dash-carpeta');
    const checklistCard = document.getElementById('card-client-carpeta-checklist');
    const dashBadge = document.getElementById('dash-carpeta-badge');
    const dashSummary = document.getElementById('dash-carpeta-resumen');
    const listEl = document.getElementById('client-carpeta-checklist-list');
    const summaryEl = document.getElementById('client-carpeta-checklist-summary');
    try {
        const token = await getClientAuthToken();
        const response = await fetch('/api/cliente/carpeta-checklist', {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.success || !data.checklist) {
            throw new Error(data.error || 'No se pudo cargar el checklist.');
        }
        const ck = data.checklist;
        const total = Number(ck.total) || (Array.isArray(ck.items) ? ck.items.length : 0);
        const confirmados = Number(ck.confirmados) || 0;
        const enviados = Number(ck.enviados) || 0;
        const pendientes = Number(ck.pendientes) || 0;
        const completo = total > 0 && pendientes === 0 && enviados === 0;

        // La carpeta tributaria es de habilitación inicial: una vez 100% confirmada, desaparece del Dashboard y de Documentos
        if (dashCard) dashCard.style.display = completo ? 'none' : 'flex';
        if (checklistCard) checklistCard.style.display = completo ? 'none' : 'flex';

        if (dashBadge && !completo) {
            if (pendientes === 0 && enviados > 0) {
                dashBadge.textContent = 'En revisión';
                dashBadge.style.background = 'rgba(96,165,250,0.18)';
                dashBadge.style.color = '#93c5fd';
            } else {
                dashBadge.textContent = `${pendientes} pendiente${pendientes === 1 ? '' : 's'}`;
                dashBadge.style.background = 'rgba(251,191,36,0.18)';
                dashBadge.style.color = '#fde68a';
            }
        }
        const summaryText = completo
            ? `Habilitación inicial completa (${confirmados} de ${total} confirmados).`
            : `${confirmados} de ${total} confirmados · ${enviados} en revisión · ${pendientes} pendiente${pendientes === 1 ? '' : 's'}.`;
        if (dashSummary) dashSummary.textContent = summaryText;
        if (summaryEl) summaryEl.textContent = summaryText;

        if (listEl && !completo && Array.isArray(ck.items)) {
            listEl.replaceChildren();
            ck.items.forEach((item) => {
                const row = document.createElement('div');
                row.style.cssText = 'display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; padding:12px 14px; border-radius:10px; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.08);';

                const left = document.createElement('div');
                left.style.cssText = 'display:flex; flex-direction:column; gap:3px; min-width:0; flex:1;';
                const title = document.createElement('strong');
                title.style.cssText = 'font-size:14px; color:#f8fafc;';
                title.textContent = item.label || item.id;
                left.appendChild(title);

                const sub = document.createElement('span');
                sub.style.cssText = 'font-size:12px; color:#94a3b8;';
                sub.textContent = item.nota || item.descripcion || 'Documento requerido para habilitación.';
                left.appendChild(sub);
                row.appendChild(left);

                const right = document.createElement('div');
                right.style.cssText = 'display:flex; align-items:center; gap:8px; flex-wrap:wrap;';

                const badge = document.createElement('span');
                const estado = String(item.estado || 'pendiente').toLowerCase();
                badge.style.cssText = 'font-size:11px; font-weight:700; padding:4px 10px; border-radius:999px;';
                if (estado === 'confirmado') {
                    badge.textContent = '✓ Confirmado';
                    badge.style.background = 'rgba(74,222,128,0.18)';
                    badge.style.color = '#4ade80';
                } else if (estado === 'enviado') {
                    badge.textContent = 'En revisión';
                    badge.style.background = 'rgba(96,165,250,0.18)';
                    badge.style.color = '#93c5fd';
                } else {
                    badge.textContent = 'Pendiente';
                    badge.style.background = 'rgba(251,191,36,0.18)';
                    badge.style.color = '#fde68a';
                }
                right.appendChild(badge);

                if (estado !== 'confirmado' && !window.clientIsReadOnly) {
                    const uploadBtn = document.createElement('button');
                    uploadBtn.type = 'button';
                    uploadBtn.className = 'btn-primary';
                    uploadBtn.style.cssText = 'padding:6px 12px; font-size:12px;';
                    uploadBtn.textContent = estado === 'enviado' ? 'Reemplazar' : 'Subir';
                    uploadBtn.addEventListener('click', () => window.startChecklistItemUpload(item.id, item.label || item.id));
                    right.appendChild(uploadBtn);
                }
                row.appendChild(right);
                listEl.appendChild(row);
            });
        }
    } catch (err) {
        if (dashBadge) dashBadge.textContent = 'Sin datos';
        if (dashSummary) dashSummary.textContent = 'Abre Documentos para revisar tu carpeta tributaria.';
        if (summaryEl) summaryEl.textContent = 'No se pudo cargar el checklist en este momento.';
        if (listEl) listEl.innerHTML = '<div style="color:#94a3b8; font-size:13px;">No se pudo cargar el checklist. Intenta actualizar.</div>';
    }
};

window.uploadClientDocument = async function() {
    if (window.clientIsReadOnly) {
        alert('Tu cuenta está en estado Suspendido (solo lectura). No es posible subir nuevos documentos.');
        return;
    }
    if (!currentFileToUpload || isClientDocumentUploadInFlight) return;

    const btn = document.getElementById('btn-upload-doc');
    const display = document.getElementById('file-name-display');
    const fileInput = document.getElementById('client-doc-upload');
    const categoriaEl = document.getElementById('client-doc-categoria');
    const categoria = categoriaEl ? String(categoriaEl.value || 'documentos').trim() : 'documentos';

    const fingerprint = `${categoria}::${selectedChecklistItemId || ''}::${currentFileToUpload.name}::${currentFileToUpload.size}::${currentFileToUpload.lastModified}`;
    if (!pendingClientUploadAttemptKey || pendingClientUploadFingerprint !== fingerprint) {
        pendingClientUploadAttemptKey = createClientUploadIdempotencyKey();
        pendingClientUploadFingerprint = fingerprint;
    }

    isClientDocumentUploadInFlight = true;
    btn.disabled = true;
    btn.innerText = "Subiendo...";

    try {
        const base64 = await readClientFileAsDataUrl(currentFileToUpload);
        const token = await getClientAuthToken();
        const response = await fetch('/api/documentos/upload', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`,
                'X-Idempotency-Key': pendingClientUploadAttemptKey
            },
            body: JSON.stringify({
                fileBase64: base64,
                filename: currentFileToUpload.name,
                mimeType: currentFileToUpload.type,
                categoria,
                ...(selectedChecklistItemId ? { checklistItemId: selectedChecklistItemId } : {}),
                idempotencyKey: pendingClientUploadAttemptKey
            })
        });

        const result = await response.json().catch(() => ({}));
        if (response.ok && result.success) {
            pendingClientUploadAttemptKey = null;
            pendingClientUploadFingerprint = '';
            window.clearSelectedChecklistItem();
            alert(result.posibleDuplicado
                ? "⚠️ Documento subido. Detectamos un archivo similar cargado previamente; el contador lo revisará evitando duplicidades."
                : "✅ Documento subido con éxito y enviado al contador.");
            currentFileToUpload = null;
            fileInput.value = '';
            if (categoriaEl) categoriaEl.value = 'documentos';
            display.innerText = "Ningún archivo seleccionado (PDF, foto o Excel · Máx 10 MB)";
            btn.style.display = 'none';

            if (typeof loadMisDocumentos === 'function') {
                loadMisDocumentos();
            }
            if (typeof window.loadClientCarpetaChecklist === 'function') {
                window.loadClientCarpetaChecklist();
            }
            return;
        }

        if (result.estadoConciliacion === 'pendiente_conciliacion') {
            pendingClientUploadAttemptKey = null;
            pendingClientUploadFingerprint = '';
            const incidentRef = result.incidentId ? ` (Ref: ${result.incidentId})` : '';
            alert(
                safeClientError(
                    result.error,
                    'El archivo fue cargado pero quedó pendiente de conciliación.',
                    response.status
                ) + incidentRef
            );
            return;
        }

        alert(formatClientDocumentError(result, response.status, 'No se pudo subir el documento.'));
    } catch (uploadErr) {
        console.error('Error al subir documento:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(uploadErr) : 'upload_error');
        alert(safeClientError(uploadErr, "No se pudo subir el documento."));
    } finally {
        isClientDocumentUploadInFlight = false;
        btn.disabled = false;
        btn.innerText = "Subir Archivo";
    }
};

const CLIENT_DOC_CATEGORIES = {
    todos: 'Todos',
    ventas: 'Ventas',
    compras: 'Compras',
    f29: 'F29 / Impuestos',
    remuneraciones: 'Remuneraciones',
    carpeta_tributaria: 'Carpeta Tributaria',
    cartolas: 'Cartolas Bancarias',
    contratos: 'Contratos',
    honorarios: 'Honorarios',
    comprobantes: 'Comprobantes',
    documentos: 'Generales'
};

let clientDocsCache = [];
let activeClientDocCategory = 'todos';

function resolveClientDocCategory(doc) {
    const raw = String(doc.categoria || doc.clasificacion || '').toLowerCase().trim();
    if (raw.includes('venta')) return 'ventas';
    if (raw.includes('compra')) return 'compras';
    if (raw.includes('f29') || raw.includes('impuesto')) return 'f29';
    if (raw.includes('remuner') || raw.includes('liquidac')) return 'remuneraciones';
    if (raw.includes('carpeta') || raw.includes('rut') || raw.includes('estatuto')) return 'carpeta_tributaria';
    if (raw.includes('cartola') || raw.includes('banco')) return 'cartolas';
    if (raw.includes('contrat')) return 'contratos';
    if (raw.includes('honorario') || raw.includes('bhe')) return 'honorarios';
    if (raw.includes('comprobante') || raw.includes('pago')) return 'comprobantes';
    return 'documentos';
}

function formatClientDocObservation(obs) {
    const text = String(obs || '').trim();
    if (!text) return 'Sin observaciones';
    return text
        .replace(/en el asiento\s+dte-[a-f0-9-]+/gi, 'en el Libro Diario')
        .replace(/dte-[a-f0-9]{12,}/gi, 'asiento contable');
}

function renderClientDocCategoryTabs() {
    const tabsEl = document.getElementById('client-docs-category-tabs');
    if (!tabsEl) return;
    const counts = { todos: clientDocsCache.length };
    clientDocsCache.forEach(doc => {
        const cat = resolveClientDocCategory(doc);
        counts[cat] = (counts[cat] || 0) + 1;
    });
    tabsEl.replaceChildren();
    Object.entries(CLIENT_DOC_CATEGORIES).forEach(([key, label]) => {
        const count = counts[key] || 0;
        if (key !== 'todos' && count === 0) return;
        const btn = document.createElement('button');
        btn.type = 'button';
        const isActive = activeClientDocCategory === key;
        btn.style.cssText = isActive
            ? 'background: var(--color-primary); color: #fff; border: 1px solid var(--color-primary); padding: 6px 12px; border-radius: 999px; font-size: 12.5px; font-weight: 600; cursor: pointer;'
            : 'background: transparent; color: inherit; border: 1px solid var(--color-glass-border); padding: 6px 12px; border-radius: 999px; font-size: 12.5px; font-weight: 500; cursor: pointer;';
        btn.textContent = `${label} (${count})`;
        btn.addEventListener('click', () => {
            activeClientDocCategory = key;
            renderClientDocCategoryTabs();
            window.filterClientDocuments();
        });
        tabsEl.appendChild(btn);
    });
}

window.filterClientDocuments = function() {
    const tbody = document.getElementById('mis-documentos-body');
    if (!tbody) return;
    const searchInput = document.getElementById('client-docs-search');
    const query = String(searchInput ? searchInput.value : '').trim().toLowerCase();

    const filtered = clientDocsCache.filter(doc => {
        const cat = resolveClientDocCategory(doc);
        if (activeClientDocCategory !== 'todos' && cat !== activeClientDocCategory) return false;
        if (!query) return true;
        const hay = `${doc.nombreArchivo || doc.nombre || ''} ${CLIENT_DOC_CATEGORIES[cat] || ''} ${formatClientDocObservation(doc.observacion)}`.toLowerCase();
        return hay.includes(query);
    });

    tbody.replaceChildren();
    if (filtered.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding: 20px; color: var(--color-text-muted);">No hay documentos en esta categoría.</td></tr>';
        return;
    }

    const statusMap = {
        sin_clasificar: { bg: 'rgba(255,193,7,0.18)', color: '#d97706', label: 'Pendiente de revisión' },
        registrado: { bg: 'rgba(74,222,128,0.18)', color: '#16a34a', label: 'Registrado' },
        clasificado: { bg: 'rgba(96,165,250,0.18)', color: '#2563eb', label: 'Clasificado' },
        duplicado: { bg: 'rgba(245,158,11,0.22)', color: '#d97706', label: 'Duplicado' },
        observado: { bg: 'rgba(248,113,113,0.22)', color: '#dc2626', label: 'Con observación' }
    };

    filtered.forEach(doc => {
        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';

        const f = doc.fechaSubida ? new Date(doc.fechaSubida).toLocaleDateString('es-CL') : '-';
        const fileName = doc.nombreArchivo || doc.nombre || 'Documento';
        const catKey = resolveClientDocCategory(doc);
        const catLabel = CLIENT_DOC_CATEGORIES[catKey] || 'Generales';
        const estadoKey = String(doc.estado || 'sin_clasificar').toLowerCase();
        const statusInfo = statusMap[estadoKey] || { bg: 'rgba(148,163,184,0.18)', color: '#64748b', label: doc.estado || 'Recibido' };
        const statusLabel = estadoKey === 'registrado' && doc.duplicado
            ? 'Registrado (sin duplicar)'
            : statusInfo.label;

        const tdDoc = document.createElement('td');
        tdDoc.style.cssText = 'padding: 14px; min-width: 210px; max-width: 290px;';
        const docWrap = document.createElement('div');
        docWrap.style.cssText = 'display:flex; align-items:center; gap:10px; min-width: 0;';
        const icon = document.createElement('i');
        icon.className = fileName.toLowerCase().match(/\.(jpg|jpeg|png)$/) ? 'fas fa-image' : 'fas fa-file-pdf';
        icon.style.cssText = `color: ${fileName.toLowerCase().match(/\.(jpg|jpeg|png)$/) ? '#d870f0' : '#f43f5e'}; font-size: 18px; flex-shrink: 0;`;
        const docTitle = document.createElement('div');
        docTitle.style.cssText = 'font-weight: 600; word-break: break-word; line-height: 1.35;';
        docTitle.textContent = fileName;
        docWrap.append(icon, docTitle);
        tdDoc.appendChild(docWrap);

        const tdCat = document.createElement('td');
        tdCat.style.cssText = 'padding: 14px; white-space: nowrap;';
        const catBadge = document.createElement('span');
        catBadge.style.cssText = 'background: rgba(156,2,186,0.12); color: #b804d9; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; display: inline-block;';
        catBadge.textContent = catLabel;
        tdCat.appendChild(catBadge);

        const tdUploader = document.createElement('td');
        tdUploader.style.cssText = 'padding: 14px; white-space: nowrap;';
        tdUploader.innerHTML = doc.subidoPor === 'contador'
            ? '<span style="color:#b804d9; font-weight:600;"><i class="fas fa-user-tie" style="margin-right:5px;"></i>Equipo SV</span>'
            : '<span><i class="fas fa-user" style="margin-right:5px;"></i>Tú</span>';

        const tdFecha = document.createElement('td');
        tdFecha.style.cssText = 'padding: 14px; white-space: nowrap;';
        tdFecha.textContent = f;

        const tdEstado = document.createElement('td');
        tdEstado.style.cssText = 'padding: 14px; white-space: nowrap;';
        const badge = document.createElement('span');
        badge.style.cssText = `background: ${statusInfo.bg}; color: ${statusInfo.color}; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; display: inline-block;`;
        badge.textContent = statusLabel;
        tdEstado.appendChild(badge);

        const tdObs = document.createElement('td');
        tdObs.style.cssText = 'padding: 14px; font-size: 13px; max-width: 280px; min-width: 160px; white-space: normal; line-height: 1.45; word-break: break-word;';
        tdObs.textContent = formatClientDocObservation(doc.observacion);

        const tdAccion = document.createElement('td');
        tdAccion.style.cssText = 'padding: 14px; white-space: nowrap; text-align: right;';
        const actionsWrap = document.createElement('div');
        actionsWrap.style.cssText = 'display: inline-flex; gap: 6px; align-items: center; justify-content: flex-end;';

        const btnVer = document.createElement('button');
        btnVer.type = 'button';
        btnVer.style.cssText = 'background: var(--color-primary); color: white; border: none; padding: 6px 12px; border-radius: 999px; cursor: pointer; font-size: 12px; font-weight: 600; display: inline-flex; align-items: center; gap: 5px; white-space: nowrap;';
        btnVer.innerHTML = '<i class="fas fa-eye"></i> Ver';
        btnVer.addEventListener('click', () => doc.firmaId ? openClientSignaturePdf(doc.firmaId) : viewClientDocument(doc.id));

        const btnDescargar = document.createElement('button');
        btnDescargar.type = 'button';
        btnDescargar.style.cssText = 'background: transparent; color: #02ba9c; border: 1px solid #02ba9c; padding: 5px 11px; border-radius: 999px; cursor: pointer; font-size: 12px; font-weight: 600; display: inline-flex; align-items: center; gap: 5px; white-space: nowrap;';
        btnDescargar.innerHTML = '<i class="fas fa-download"></i> Descargar';
        btnDescargar.addEventListener('click', () => doc.firmaId ? openClientSignaturePdf(doc.firmaId, fileName) : downloadClientDocument(doc.id, fileName));

        actionsWrap.append(btnVer, btnDescargar);
        tdAccion.appendChild(actionsWrap);

        tr.append(tdDoc, tdCat, tdUploader, tdFecha, tdEstado, tdObs, tdAccion);
        tbody.appendChild(tr);
    });
};

window.loadMisDocumentos = async function() {
    if (typeof window.loadClientCarpetaChecklist === 'function') {
        window.loadClientCarpetaChecklist();
    }
    const tbody = document.getElementById('mis-documentos-body');
    if (!tbody) return;
    
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding: 20px;">Cargando tus documentos...</td></tr>';
    
    try {
        const token = await getClientAuthToken();
        const response = await fetch('/api/mis-documentos', {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const result = await response.json();
        
        if (result.success) {
            clientDocsCache = Array.isArray(result.data) ? result.data : [];
            if (clientDocsCache.length === 0) {
                renderClientDocCategoryTabs();
                tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding: 20px;">No hay documentos subidos aún.</td></tr>';
                return;
            }
            renderClientDocCategoryTabs();
            window.filterClientDocuments();
        } else {
            showClientTableMessage(tbody, 7, safeClientError(result.error, 'No se pudieron cargar tus documentos.', response.status), true);
        }
    } catch (e) {
        console.error("Error al cargar documentos:", window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'load_docs_error');
        showClientTableMessage(tbody, 7, safeClientError(e, 'No se pudieron cargar tus documentos.'), true);
    }
};

window.viewClientDocument = async function(documentoId) {
    if (!documentoId) {
        alert("ID de documento inválido.");
        return;
    }
    
    try {
        const token = await getClientAuthToken();
        const response = await fetch(`/api/documentos/ver/${encodeURIComponent(documentoId)}`, {
            method: 'GET',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        
        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            alert(formatClientDocumentError(errData, response.status, 'No se pudo abrir el documento.'));
            return;
        }
        
        const blob = await response.blob();
        const blobUrl = URL.createObjectURL(blob);
        window.open(blobUrl, '_blank');
    } catch (e) {
        console.error("Error al solicitar el documento:", window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'view_doc_error');
        alert(safeClientError(e, "Error de conexión al intentar ver el documento."));
    }
};

window.downloadClientDocument = async function(documentoId, fileName = 'documento') {
    if (!documentoId) {
        alert("ID de documento inválido.");
        return;
    }
    try {
        const token = await getClientAuthToken();
        const response = await fetch(`/api/documentos/ver/${encodeURIComponent(documentoId)}`, {
            method: 'GET',
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            alert(formatClientDocumentError(errData, response.status, 'No se pudo descargar el documento.'));
            return;
        }
        const blob = await response.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    } catch (e) {
        console.error("Error al descargar el documento:", window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'download_doc_error');
        alert(safeClientError(e, "Error de conexión al intentar descargar el documento."));
    }
};

// ==========================================
// SOLICITUDES TRANSVERSALES Y REMUNERACIONES HÍBRIDAS (CLIENTE)
// ==========================================

window.loadMisTrabajadoresCliente = async function() {
    const tbody = document.getElementById('client-trabajadores-body');
    const selectTrab = document.getElementById('cli-var-trabajador');
    const periodoInput = document.getElementById('cli-var-periodo');
    if (periodoInput && !periodoInput.value) {
        periodoInput.value = new Date().toISOString().slice(0, 7);
    }
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 16px;">Cargando equipo...</td></tr>';
    try {
        const response = await fetch('/api/cliente/trabajadores');
        const result = await response.json();
        if (!response.ok || !result.success) {
            showClientTableMessage(tbody, 5, safeClientError(result.error, 'No se pudo cargar tu equipo.', response.status), true);
            return;
        }

        const trabajadores = result.data || [];
        if (selectTrab) {
            selectTrab.innerHTML = '<option value="">Selecciona trabajador...</option>';
            trabajadores.forEach(t => {
                const opt = document.createElement('option');
                opt.value = t.rut || t.id;
                const fullName = `${t.NOMBRES || ''} ${t.APELLIDO_PATERNO || ''}`.trim() || t.nombres || t.id;
                opt.textContent = `${fullName} (${t.rut || t.id})`;
                selectTrab.appendChild(opt);
            });
        }

        if (trabajadores.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 16px; color:#888;">Aún no tienes trabajadores cargados. Usa el formulario superior para solicitar el alta al contador.</td></tr>';
            return;
        }

        tbody.innerHTML = '';
        const statusStyles = {
            aprobado: { bg: 'rgba(74,222,128,0.18)', color: '#4ade80', label: 'Activo en nómina' },
            pendiente_validacion: { bg: 'rgba(255,193,7,0.18)', color: '#ffc107', label: 'Pendiente validación contador' },
            observado: { bg: 'rgba(248,113,113,0.2)', color: '#f87171', label: 'Observado por contador' }
        };

        trabajadores.forEach(t => {
            const tr = document.createElement('tr');
            const fullName = `${t.NOMBRES || ''} ${t.APELLIDO_PATERNO || ''}`.trim() || t.nombres || '-';
            const sueldo = Number(t.SUELDO_BASE || t.sueldo_base || 0);
            const estadoKey = t.estadoValidacion || (t.ACTIVO === false ? 'pendiente_validacion' : 'aprobado');
            const st = statusStyles[estadoKey] || statusStyles.pendiente_validacion;

            const tdRut = document.createElement('td');
            tdRut.textContent = t.rut || t.id || '-';

            const tdNombre = document.createElement('td');
            tdNombre.style.fontWeight = '600';
            tdNombre.textContent = fullName;

            const tdSueldo = document.createElement('td');
            tdSueldo.textContent = sueldo > 0 ? `$${sueldo.toLocaleString('es-CL')}` : '-';

            const tdPrev = document.createElement('td');
            tdPrev.textContent = `${t.AFP || t.afp || '-'} / ${t.SALUD || t.salud || '-'}`;

            const tdEstado = document.createElement('td');
            const badge = document.createElement('span');
            badge.style.cssText = `background:${st.bg}; color:${st.color}; padding:4px 10px; border-radius:6px; font-size:12px; font-weight:600; display:inline-block;`;
            badge.textContent = st.label;
            tdEstado.appendChild(badge);
            if (t.observacionContador && estadoKey === 'observado') {
                const note = document.createElement('div');
                note.style.cssText = 'font-size:11px; color:#fca5a5; margin-top:4px;';
                note.textContent = t.observacionContador;
                tdEstado.appendChild(note);
            }

            tr.append(tdRut, tdNombre, tdSueldo, tdPrev, tdEstado);
            tbody.appendChild(tr);
        });
    } catch (e) {
        console.error('Error cargando trabajadores del cliente:', e);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 16px; color:#ff6b6b;">Error de conexión.</td></tr>';
    }
};

function normalizeClientFichaKey(raw) {
    return String(raw || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}

function parseClientFichaDate(rawVal) {
    if (rawVal == null || rawVal === '') return '';
    if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 20000 && rawVal < 80000) {
        const dt = new Date(Math.round((rawVal - 25569) * 86400 * 1000));
        if (!Number.isNaN(dt.getTime())) return dt.toISOString().slice(0, 10);
    }
    const str = String(rawVal).trim();
    const iso = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
    const cl = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (cl) return `${cl[3]}-${cl[2].padStart(2, '0')}-${cl[1].padStart(2, '0')}`;
    return '';
}

function matchClientSelectFuzzy(selectId, rawValue, synonyms = {}) {
    const sel = document.getElementById(selectId);
    if (!sel || !rawValue) return false;
    const norm = normalizeClientFichaKey(rawValue);
    if (synonyms[norm]) {
        sel.value = synonyms[norm];
        return sel.value === synonyms[norm];
    }
    for (const opt of Array.from(sel.options)) {
        const vNorm = normalizeClientFichaKey(opt.value);
        const tNorm = normalizeClientFichaKey(opt.textContent);
        if (vNorm === norm || tNorm === norm || tNorm.includes(norm) || norm.includes(vNorm)) {
            sel.value = opt.value;
            return true;
        }
    }
    return false;
}

window.descargarFichaTrabajadorCliente = function() {
    if (!window.XLSX) {
        return alert('La herramienta de exportación no está disponible en este momento.');
    }
    const rows = [
        ['Campo', 'Valor', 'Formato / Valores sugeridos'],
        ['RUT Trabajador', '18.642.310-0', 'Con o sin puntos/guión'],
        ['Nombres', 'Matías Ignacio', 'Solo nombres'],
        ['Apellido Paterno', 'Fuentes', 'Obligatorio'],
        ['Apellido Materno', 'Paredes', 'Obligatorio'],
        ['Sexo', 'M', 'M | F'],
        ['Fecha Nacimiento', '1994-08-12', 'AAAA-MM-DD o DD-MM-AAAA'],
        ['Nacionalidad', 'CHILENA', 'CHILENA | EXTRANJERA'],
        ['Dirección', 'Av. Colón 450', 'Calle y número'],
        ['Comuna', 'San Bernardo', 'Comuna'],
        ['Correo', 'matias.fuentes@correo.cl', 'Correo del trabajador'],
        ['Fecha de Ingreso', '2026-01-02', 'AAAA-MM-DD o DD-MM-AAAA'],
        ['Fecha de Contrato', '2026-01-02', 'AAAA-MM-DD o DD-MM-AAAA'],
        ['Tipo Contrato', 'INDEFINIDO', 'INDEFINIDO | PLAZO_FIJO | OBRA_FAENA'],
        ['Fecha Término', '', 'Solo si es PLAZO_FIJO'],
        ['Jornada Laboral', 'COMPLETA_44', 'COMPLETA_44 | COMPLETA_42 | COMPLETA_40 | PARCIAL_30 | ART_22'],
        ['Cargo', 'Operario de Producción', 'Cargo o función'],
        ['Sueldo Base', 650000, 'Monto mensual CLP sin puntos'],
        ['Tipo Gratificación', 'ART_50_TOPE', 'ART_50_TOPE | ART_47_ANUAL | SIN_GRATIFICACION'],
        ['Movilización', 35000, 'Monto mensual no imponible CLP'],
        ['Colación', 35000, 'Monto mensual no imponible CLP'],
        ['Cargas Familiares', 0, 'Número entero'],
        ['AFP', 'MODELO', 'CAPITAL | CUPRUM | HABITAT | MODELO | PLANVITAL | PROVIDA | UNO'],
        ['Salud', 'FONASA', 'FONASA | BANMEDICA | COLMENA | CONSALUD | CRUZBLANCA | NUEVAMASVIDA'],
        ['Plan Isapre (UF)', 0, '0 si es FONASA o valor en UF']
    ];
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 24 }, { wch: 32 }, { wch: 52 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Ficha Trabajador');
    XLSX.writeFile(wb, 'Ficha_Ingreso_Trabajador_SV.xlsx');
};

window.importarFichaTrabajadorCliente = async function(event) {
    const file = event && event.target && event.target.files ? event.target.files[0] : null;
    const statusEl = document.getElementById('cli-trab-ficha-status');
    if (!file || !window.XLSX) return;
    try {
        const buffer = await file.arrayBuffer();
        const wb = XLSX.read(buffer, { type: 'array' });
        const matrix = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
        const kv = {};
        if (matrix.length >= 2) {
            const isVertical = normalizeClientFichaKey(matrix[0][0]) === 'campo' || (matrix.length >= 4 && matrix[0].length <= 4);
            if (isVertical) {
                matrix.forEach(r => {
                    const k = normalizeClientFichaKey(r[0]);
                    if (k && k !== 'campo' && r[1] !== '' && r[1] != null) kv[k] = r[1];
                });
            } else {
                const headers = matrix[0].map(normalizeClientFichaKey);
                headers.forEach((h, i) => { if (h && matrix[1][i] !== '' && matrix[1][i] != null) kv[h] = matrix[1][i]; });
            }
        }
        const pick = (...keys) => { for (const k of keys) { if (kv[k] !== undefined && kv[k] !== '') return kv[k]; } return ''; };
        let filled = 0;
        const setVal = (id, val) => { const el = document.getElementById(id); if (!el || val === '' || val == null) return; el.value = String(val).trim(); filled += 1; };

        setVal('cli-trab-rut', pick('rut_trabajador', 'rut'));
        const nom = pick('nombres', 'nombre');
        const apP = pick('apellido_paterno', 'paterno');
        const apM = pick('apellido_materno', 'materno');
        const full = pick('nombre_completo', 'trabajador');
        if (nom) {
            setVal('cli-trab-nombre', nom);
            setVal('cli-trab-ap-paterno', apP);
            setVal('cli-trab-ap-materno', apM);
        } else if (full) {
            const p = String(full).trim().split(/\s+/);
            if (p.length >= 3) {
                setVal('cli-trab-nombre', p.slice(0, -2).join(' '));
                setVal('cli-trab-ap-paterno', p[p.length - 2]);
                setVal('cli-trab-ap-materno', p[p.length - 1]);
            } else {
                setVal('cli-trab-nombre', p[0] || '');
                if (p[1]) setVal('cli-trab-ap-paterno', p.slice(1).join(' '));
            }
        }
        if (matchClientSelectFuzzy('cli-trab-sexo', pick('sexo'), { m: 'M', masculino: 'M', f: 'F', femenino: 'F' })) filled += 1;
        setVal('cli-trab-fecha-nac', parseClientFichaDate(pick('fecha_nacimiento', 'fecha_de_nacimiento')));
        if (matchClientSelectFuzzy('cli-trab-nacionalidad', pick('nacionalidad'), { chilena: 'CHILENA', extranjera: 'EXTRANJERA' })) filled += 1;
        setVal('cli-trab-comuna', pick('comuna'));
        setVal('cli-trab-direccion', pick('direccion', 'direccion_particular'));
        setVal('cli-trab-correo', pick('correo', 'email'));
        const fIng = parseClientFichaDate(pick('fecha_de_ingreso', 'fecha_ingreso'));
        const fCon = parseClientFichaDate(pick('fecha_de_contrato', 'fecha_contrato'));
        setVal('cli-trab-fecha-ingreso', fIng);
        setVal('cli-trab-fecha', fCon || fIng);
        setVal('cli-trab-fecha-termino', parseClientFichaDate(pick('fecha_termino', 'fecha_de_termino')));
        if (matchClientSelectFuzzy('cli-trab-tipo', pick('tipo_contrato'), { indefinido: 'INDEFINIDO', plazo_fijo: 'PLAZO_FIJO', obra_faena: 'OBRA_FAENA' })) filled += 1;
        if (matchClientSelectFuzzy('cli-trab-jornada', pick('jornada_laboral', 'jornada'), { completa_44: 'COMPLETA_44', completa_42: 'COMPLETA_42', completa_40: 'COMPLETA_40', parcial_30: 'PARCIAL_30', art_22: 'ART_22' })) filled += 1;
        setVal('cli-trab-cargo', pick('cargo'));
        const sRaw = String(pick('sueldo_base', 'sueldo')).replace(/[^\d]/g, '');
        if (sRaw) setVal('cli-trab-sueldo', sRaw);
        if (matchClientSelectFuzzy('cli-trab-gratificacion', pick('tipo_gratificacion', 'gratificacion'), { art_50_tope: 'ART_50_TOPE', art_47_anual: 'ART_47_ANUAL', sin_gratificacion: 'SIN_GRATIFICACION' })) filled += 1;
        const mRaw = String(pick('movilizacion')).replace(/[^\d]/g, '');
        if (mRaw !== '') setVal('cli-trab-movilizacion', mRaw);
        const cRaw = String(pick('colacion')).replace(/[^\d]/g, '');
        if (cRaw !== '') setVal('cli-trab-colacion', cRaw);
        if (matchClientSelectFuzzy('cli-trab-afp', pick('afp'))) filled += 1;
        if (matchClientSelectFuzzy('cli-trab-salud', pick('salud'), { fonasa: 'FONASA', nueva_masvida: 'NUEVAMASVIDA', cruz_blanca: 'CRUZBLANCA' })) filled += 1;
        const pRaw = String(pick('plan_isapre_uf', 'plan_uf')).replace(',', '.').replace(/[^0-9.]/g, '');
        if (pRaw !== '') setVal('cli-trab-plan', pRaw);
        const carRaw = String(pick('cargas_familiares', 'cargas')).replace(/[^\d]/g, '');
        if (carRaw !== '') setVal('cli-trab-cargas', carRaw);

        if (statusEl) {
            statusEl.style.display = 'block';
            statusEl.style.color = filled > 0 ? '#4ade80' : '#fbbf24';
            statusEl.textContent = filled > 0
                ? `Ficha cargada (${filled} campos autocompletados). Revisa y envía la solicitud.`
                : 'No se reconocieron campos en el archivo. Usa la ficha descargable estándar.';
        }
    } catch (e) {
        alert('No se pudo leer el archivo seleccionado.');
    } finally {
        if (event && event.target) event.target.value = '';
    }
};

window.enviarSolicitudTrabajador = async function() {
    const btn = document.getElementById('btn-cli-enviar-trabajador');
    const nombres = document.getElementById('cli-trab-nombre')?.value.trim() || '';
    const apellidoPaterno = document.getElementById('cli-trab-ap-paterno')?.value.trim() || '';
    const apellidoMaterno = document.getElementById('cli-trab-ap-materno')?.value.trim() || '';
    const payload = {
        rut_trabajador: document.getElementById('cli-trab-rut')?.value.trim(),
        nombre: [nombres, apellidoPaterno, apellidoMaterno].filter(Boolean).join(' '),
        nombres,
        apellidoPaterno,
        apellidoMaterno,
        sexo: document.getElementById('cli-trab-sexo')?.value || '',
        fechaNacimiento: document.getElementById('cli-trab-fecha-nac')?.value || '',
        nacionalidad: document.getElementById('cli-trab-nacionalidad')?.value || 'CHILENA',
        comuna: document.getElementById('cli-trab-comuna')?.value.trim() || '',
        direccion: document.getElementById('cli-trab-direccion')?.value.trim() || '',
        correo: document.getElementById('cli-trab-correo')?.value.trim() || '',
        fechaIngreso: document.getElementById('cli-trab-fecha-ingreso')?.value || '',
        fecha_contrato: document.getElementById('cli-trab-fecha')?.value,
        fechaTermino: document.getElementById('cli-trab-fecha-termino')?.value || '',
        tipo_contrato: document.getElementById('cli-trab-tipo')?.value,
        jornada: document.getElementById('cli-trab-jornada')?.value || 'COMPLETA_44',
        cargo: document.getElementById('cli-trab-cargo')?.value.trim() || '',
        sueldo_base: Number(document.getElementById('cli-trab-sueldo')?.value) || 0,
        tipoGratificacion: document.getElementById('cli-trab-gratificacion')?.value || 'ART_50_TOPE',
        movilizacion: Number(document.getElementById('cli-trab-movilizacion')?.value) || 0,
        colacion: Number(document.getElementById('cli-trab-colacion')?.value) || 0,
        afp: document.getElementById('cli-trab-afp')?.value,
        salud: document.getElementById('cli-trab-salud')?.value,
        plan_uf: Number(document.getElementById('cli-trab-plan')?.value) || 0,
        cargas: Number(document.getElementById('cli-trab-cargas')?.value) || 0
    };

    if (!payload.rut_trabajador || !payload.nombre || payload.sueldo_base <= 0) {
        alert('Completa al menos RUT, Nombres y Sueldo Base mayor a cero.');
        return;
    }

    if (btn) btn.disabled = true;
    try {
        const res = await fetch('/api/cliente/guardar-trabajador', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const result = await res.json();
        if (res.ok && result.success) {
            alert(result.message || 'Solicitud enviada al contador para validación.');
            ['cli-trab-rut', 'cli-trab-nombre', 'cli-trab-ap-paterno', 'cli-trab-ap-materno', 'cli-trab-sueldo', 'cli-trab-cargo', 'cli-trab-direccion', 'cli-trab-comuna', 'cli-trab-correo'].forEach(id => {
                const el = document.getElementById(id); if (el) el.value = '';
            });
            await loadMisTrabajadoresCliente();
        } else {
            alert(safeClientError(result.error, 'No se pudo enviar la solicitud de trabajador.', res.status));
        }
    } catch (e) {
        console.error('Error enviando trabajador:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'worker_req_error');
        alert(safeClientError(e, 'Error de conexión al enviar la solicitud de trabajador.'));
    } finally {
        if (btn) btn.disabled = false;
    }
};

window.enviarVariablesMesCliente = async function() {
    const btn = document.getElementById('btn-cli-enviar-vars');
    const mes_ano = document.getElementById('cli-var-periodo')?.value;
    const rut_trabajador = document.getElementById('cli-var-trabajador')?.value;
    if (!mes_ano || !rut_trabajador) {
        alert('Selecciona el período y el trabajador.');
        return;
    }

    const row = {
        rut_trabajador,
        ausencias: Number(document.getElementById('cli-var-ausencias')?.value) || 0,
        horas_extras: Number(document.getElementById('cli-var-he')?.value) || 0,
        bonos: Number(document.getElementById('cli-var-bonos')?.value) || 0,
        anticipos: Number(document.getElementById('cli-var-anticipos')?.value) || 0,
        observaciones: document.getElementById('cli-var-obs')?.value.trim() || ''
    };

    if (btn) btn.disabled = true;
    try {
        const res = await fetch('/api/cliente/guardar-variables', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mes_ano, rows: [row] })
        });
        const result = await res.json();
        if (res.ok && result.success) {
            alert(result.message || 'Variables del mes enviadas al contador.');
            document.getElementById('cli-var-ausencias').value = '0';
            document.getElementById('cli-var-he').value = '0';
            document.getElementById('cli-var-bonos').value = '0';
            document.getElementById('cli-var-anticipos').value = '0';
            document.getElementById('cli-var-obs').value = '';
        } else {
            alert(safeClientError(result.error, 'No se pudieron enviar las variables del mes.', res.status));
        }
    } catch (e) {
        console.error('Error enviando variables:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'vars_req_error');
        alert(safeClientError(e, 'Error de conexión al enviar las variables del mes.'));
    } finally {
        if (btn) btn.disabled = false;
    }
};

window.loadMisSolicitudes = async function() {
    const tbody = document.getElementById('mis-solicitudes-body');
    if (!tbody) return;
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">Cargando tus solicitudes...</td></tr>';

    try {
        const res = await fetch('/api/cliente/solicitudes');
        const result = await res.json();
        if (!res.ok || !result.success) {
            showClientTableMessage(tbody, 5, safeClientError(result.error, 'No se pudieron cargar las solicitudes.', res.status), true);
            return;
        }

        const list = result.data || [];
        if (list.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color:#888;">Aún no has enviado solicitudes al contador.</td></tr>';
            return;
        }

        const estadoMap = {
            pendiente: { bg: 'rgba(255,193,7,0.18)', color: '#ffc107', label: 'Pendiente' },
            en_proceso: { bg: 'rgba(96,165,250,0.2)', color: '#60a5fa', label: 'En proceso' },
            resuelta: { bg: 'rgba(74,222,128,0.18)', color: '#4ade80', label: 'Resuelta' }
        };
        const catMap = {
            reportes: 'Reporte / Certificado',
            facturas: 'Facturas (DTE)',
            impuestos: 'Impuestos / F29',
            tesoreria: 'Tesorería',
            remuneraciones: 'Remuneraciones',
            documentos: 'Documentos',
            solicitud: 'Consulta general'
        };

        tbody.innerHTML = '';
        list.forEach(item => {
            const tr = document.createElement('tr');
            tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';

            const tdFecha = document.createElement('td');
            tdFecha.style.cssText = 'padding:14px; color:#bbb; font-size:13px;';
            tdFecha.textContent = item.creadaEn ? new Date(item.creadaEn).toLocaleDateString('es-CL') : '-';

            const tdCat = document.createElement('td');
            tdCat.style.cssText = 'padding:14px; color:#e2e8f0; font-size:13px;';
            tdCat.textContent = catMap[item.categoria] || item.categoria || '-';

            const tdInfo = document.createElement('td');
            tdInfo.style.cssText = 'padding:14px; max-width:300px;';
            const title = document.createElement('div');
            title.style.cssText = 'font-weight:600; color:white;';
            title.textContent = item.asunto || '-';
            const detail = document.createElement('div');
            detail.style.cssText = 'font-size:12px; color:#9ca3af; margin-top:3px;';
            detail.textContent = item.detalle || '';
            tdInfo.append(title, detail);

            const tdEstado = document.createElement('td');
            tdEstado.style.padding = '14px';
            const st = estadoMap[item.estado] || estadoMap.pendiente;
            const badge = document.createElement('span');
            badge.style.cssText = `background:${st.bg}; color:${st.color}; padding:4px 10px; border-radius:6px; font-size:12px; font-weight:600;`;
            badge.textContent = st.label;
            tdEstado.appendChild(badge);

            const tdReply = document.createElement('td');
            tdReply.style.cssText = 'padding:14px; color:#cbd5e1; font-size:13px; max-width:280px;';
            const replyText = document.createElement('div');
            replyText.textContent = item.respuestaContador ? item.respuestaContador : 'En espera de respuesta';
            tdReply.appendChild(replyText);

            if (item.documentoRespuestaId) {
                const btnFile = document.createElement('button');
                btnFile.type = 'button';
                btnFile.style.cssText = 'margin-top:8px; background: var(--color-primary); color: white; border: none; padding: 5px 10px; border-radius: 6px; font-size: 12px; cursor: pointer; display: inline-flex; align-items: center; gap: 6px;';
                const icon = document.createElement('i');
                icon.className = 'fas fa-file-download';
                const label = document.createElement('span');
                label.textContent = item.documentoRespuestaNombre || 'Ver adjunto';
                btnFile.append(icon, label);
                btnFile.addEventListener('click', () => viewClientDocument(item.documentoRespuestaId));
                tdReply.appendChild(btnFile);
            }

            tr.append(tdFecha, tdCat, tdInfo, tdEstado, tdReply);
            tbody.appendChild(tr);
        });
    } catch (e) {
        console.error('Error cargando solicitudes:', e);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color:#ff6b6b;">Error de conexión.</td></tr>';
    }
};

window.enviarSolicitudCliente = async function() {
    const btn = document.getElementById('btn-enviar-solicitud');
    const payload = {
        categoria: document.getElementById('sol-categoria')?.value,
        prioridad: document.getElementById('sol-prioridad')?.value,
        periodo: document.getElementById('sol-periodo')?.value || null,
        asunto: document.getElementById('sol-asunto')?.value.trim(),
        detalle: document.getElementById('sol-detalle')?.value.trim()
    };

    if (!payload.asunto || payload.asunto.length < 3 || !payload.detalle || payload.detalle.length < 5) {
        alert('Completa el asunto y el detalle de tu solicitud.');
        return;
    }

    if (btn) btn.disabled = true;
    try {
        const res = await fetch('/api/cliente/solicitudes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const result = await res.json();
        if (res.ok && result.success) {
            alert(result.message || 'Solicitud enviada al contador.');
            document.getElementById('sol-asunto').value = '';
            document.getElementById('sol-detalle').value = '';
            await loadMisSolicitudes();
        } else {
            alert(safeClientError(result.error, 'No se pudo enviar tu solicitud.', res.status));
        }
    } catch (e) {
        console.error('Error enviando solicitud:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'solicitud_error');
        alert(safeClientError(e, 'Error de conexión al enviar la solicitud.'));
    } finally {
        if (btn) btn.disabled = false;
    }
};

// ==========================================
// NOTIFICACIONES DEL PORTAL CLIENTE
// ==========================================

window.openClientNotificationsView = function() {
    const link = document.querySelector('.nav-link[data-view="view-notificaciones"]');
    if (link) {
        link.click();
    } else {
        document.querySelectorAll('.module-view').forEach(v => { v.style.display = 'none'; v.classList.remove('active'); });
        const view = document.getElementById('view-notificaciones');
        if (view) { view.style.display = 'block'; view.classList.add('active'); }
        const title = document.querySelector('.topbar-title');
        if (title) title.innerText = 'Mis Notificaciones';
        loadClientNotifications();
    }
};

window.navigateClientView = function(viewId) {
    const link = document.querySelector(`.nav-link[data-view="${viewId}"]`);
    if (link) link.click();
};

window.markClientNotificationRead = async function(notificacionId) {
    try {
        // Desaparición inmediata en la UI al marcar como leída
        const row = document.querySelector(`#client-alerts-list [data-notif-id="${CSS.escape(String(notificacionId))}"]`);
        if (row) row.remove();
        await fetch(`/api/cliente/notificaciones/${encodeURIComponent(notificacionId)}/leer`, { method: 'POST' });
        await loadClientNotifications();
    } catch (e) {
        console.error('Error marcando notificación como leída:', e);
    }
};

window.markAllClientNotificationsRead = async function() {
    try {
        await fetch('/api/cliente/notificaciones/leer-todas', { method: 'POST' });
        await loadClientNotifications();
    } catch (e) {
        console.error('Error marcando todas las notificaciones:', e);
    }
};

window.loadClientNotifications = async function() {
    const badge = document.getElementById('client-alerts-badge');
    const countEl = document.getElementById('client-alerts-count');
    const list = document.getElementById('client-alerts-list');

    try {
        const res = await fetch('/api/cliente/notificaciones');
        const result = await res.json();
        if (!res.ok || !result.success) {
            if (list) {
                list.replaceChildren();
                const errRow = document.createElement('div');
                errRow.className = 'sv-notif-empty';
                errRow.style.color = '#dc2626';
                errRow.textContent = safeClientError(result.error, 'No se pudieron cargar tus notificaciones.', res.status);
                list.appendChild(errRow);
            }
            return;
        }

        // Solo mostrar notificaciones pendientes / no leídas (desaparecen al ser leídas)
        const items = (result.data || []).filter(item => item && item.leida !== true);
        const noLeidas = items.length;

        if (badge) {
            badge.textContent = String(noLeidas);
            badge.style.display = noLeidas > 0 ? 'flex' : 'none';
        }
        if (countEl) {
            countEl.textContent = noLeidas > 0
                ? `${noLeidas} notificación(es) pendiente(s)`
                : 'Sin notificaciones nuevas';
        }

        if (!list) return;
        list.replaceChildren();

        if (items.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'sv-notif-empty';
            empty.textContent = 'Estás al día. No tienes notificaciones sin leer.';
            list.appendChild(empty);
            return;
        }

        const typeMeta = {
            documentos: { label: 'Documentos', color: '#0284c7' },
            remuneraciones: { label: 'Remuneraciones', color: '#9c02ba' },
            impuestos: { label: 'Impuestos', color: '#b45309' },
            tesoreria: { label: 'Tesorería', color: '#15803d' },
            reportes: { label: 'Reportes', color: '#1d4ed8' },
            solicitud: { label: 'Solicitud', color: '#be185d' }
        };

        items.forEach(item => {
            const meta = typeMeta[item.tipo] || { label: 'Aviso', color: '#9c02ba' };
            const accent = item.severidad === 'alta' ? '#dc2626' : meta.color;

            const row = document.createElement('div');
            row.className = 'sv-notif-row';
            row.dataset.notifId = String(item.id || '');
            row.style.setProperty('--notif-accent', accent);

            const main = document.createElement('div');
            main.className = 'sv-notif-main';

            const head = document.createElement('div');
            head.className = 'sv-notif-head';

            const tag = document.createElement('span');
            tag.className = 'sv-notif-tag';
            tag.textContent = meta.label;

            const title = document.createElement('span');
            title.className = 'sv-notif-title';
            title.textContent = item.titulo || 'Notificación del contador';

            const date = document.createElement('span');
            date.className = 'sv-notif-date';
            date.textContent = item.creadaEn ? new Date(item.creadaEn).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

            head.append(tag, title, date);

            const msg = document.createElement('div');
            msg.className = 'sv-notif-msg';
            msg.textContent = item.mensaje || '';

            main.append(head, msg);

            const actions = document.createElement('div');
            actions.className = 'sv-notif-actions';

            if (item.destinoVista) {
                const btnGo = document.createElement('button');
                btnGo.type = 'button';
                btnGo.className = 'btn-secondary';
                btnGo.textContent = 'Ver';
                btnGo.addEventListener('click', () => {
                    if (!item.esVencimiento) markClientNotificationRead(item.id);
                    navigateClientView(item.destinoVista);
                });
                actions.appendChild(btnGo);
            }

            if (item.documentoId) {
                const btnDoc = document.createElement('button');
                btnDoc.type = 'button';
                btnDoc.className = 'btn-primary';
                btnDoc.textContent = 'Abrir archivo';
                btnDoc.addEventListener('click', () => {
                    if (!item.esVencimiento) markClientNotificationRead(item.id);
                    viewClientDocument(item.documentoId);
                });
                actions.appendChild(btnDoc);
            }

            if (!item.esVencimiento) {
                const btnRead = document.createElement('button');
                btnRead.type = 'button';
                btnRead.className = 'btn-secondary';
                btnRead.textContent = 'Listo';
                btnRead.title = 'Marcar como leída y ocultar';
                btnRead.addEventListener('click', () => markClientNotificationRead(item.id));
                actions.appendChild(btnRead);
            }

            row.append(main, actions);
            list.appendChild(row);
        });
    } catch (e) {
        console.error('Error cargando notificaciones cliente:', e);
    }
};

// ==========================================
// HERRAMIENTAS PRE-CARGADAS Y GUÍA CONTABLE (PORTAL CLIENTE)
// ==========================================

let clientToolsListenersBound = false;

function getCachedClientRegimen() {
    return (window._clientProfileCache && window._clientProfileCache.regimen) || document.getElementById('dash-regimen')?.textContent || 'PRO_PYME_GENERAL';
}

function renderDashRegimeExplainerContent() {
    const box = document.getElementById('dash-regimen-educativo');
    if (!box) return;
    const edu = getRegimenEducativo(getCachedClientRegimen());
    const itemsHtml = edu.claves.map(c => `<li>${escapeClientHtml(c)}</li>`).join('');
    box.innerHTML = `
        <div style="font-weight: 700; color: #d870f0; margin-bottom: 6px;">${escapeClientHtml(edu.titulo)}</div>
        <p style="margin: 0 0 8px 0;">${escapeClientHtml(edu.resumenSimple)}</p>
        <ul style="margin: 0; padding-left: 18px;">${itemsHtml}</ul>
        <div style="margin-top: 10px;">
            <button type="button" class="btn-secondary" style="padding: 5px 11px; font-size: 12px;" onclick="document.querySelector('[data-view=\\'view-herramientas\\']')?.click(); switchClientToolsTab('guias');">
                Ver Guía Rápida completa
            </button>
        </div>
    `;
}

window.toggleDashRegimeExplainer = function() {
    const box = document.getElementById('dash-regimen-educativo');
    if (!box) return;
    renderDashRegimeExplainerContent();
    box.style.display = box.style.display === 'none' ? 'block' : 'none';
};

window.switchClientToolsTab = function(tab) {
    const panelCalc = document.getElementById('herr-panel-calculadoras');
    const panelGuias = document.getElementById('herr-panel-guias');
    const btnCalc = document.getElementById('herr-tab-calculadoras');
    const btnGuias = document.getElementById('herr-tab-guias');
    const showGuias = tab === 'guias';
    if (panelCalc) panelCalc.style.display = showGuias ? 'none' : 'block';
    if (panelGuias) panelGuias.style.display = showGuias ? 'block' : 'none';
    if (btnCalc) btnCalc.className = showGuias ? 'btn-secondary' : 'btn-primary';
    if (btnGuias) btnGuias.className = showGuias ? 'btn-primary' : 'btn-secondary';
};

function bindClientToolsInputsOnce() {
    if (clientToolsListenersBound) return;
    clientToolsListenersBound = true;

    const ivaNeto = document.getElementById('cli-iva-neto');
    const ivaImp = document.getElementById('cli-iva-impuesto');
    const ivaBruto = document.getElementById('cli-iva-bruto');
    if (ivaNeto && ivaImp && ivaBruto) {
        ivaNeto.addEventListener('input', () => {
            if (document.activeElement !== ivaNeto) return;
            const res = calcIvaFromNeto(ivaNeto.value);
            ivaImp.value = res.neto > 0 ? res.iva : '';
            ivaBruto.value = res.neto > 0 ? res.bruto : '';
        });
        ivaBruto.addEventListener('input', () => {
            if (document.activeElement !== ivaBruto) return;
            const res = calcIvaFromBruto(ivaBruto.value);
            ivaNeto.value = res.bruto > 0 ? res.neto : '';
            ivaImp.value = res.bruto > 0 ? res.iva : '';
        });
    }

    const honBruto = document.getElementById('cli-hon-bruto');
    const honRet = document.getElementById('cli-hon-retencion');
    const honLiq = document.getElementById('cli-hon-liquido');
    if (honBruto && honRet && honLiq) {
        honBruto.addEventListener('input', () => {
            if (document.activeElement !== honBruto) return;
            const res = calcHonorariosFromBruto(honBruto.value);
            honRet.value = res.bruto > 0 ? res.retencion : '';
            honLiq.value = res.bruto > 0 ? res.liquido : '';
        });
        honLiq.addEventListener('input', () => {
            if (document.activeElement !== honLiq) return;
            const res = calcHonorariosFromLiquido(honLiq.value);
            honBruto.value = res.liquido > 0 ? res.bruto : '';
            honRet.value = res.liquido > 0 ? res.retencion : '';
        });
    }
}

window.clearClientIvaCalc = function() {
    ['cli-iva-neto', 'cli-iva-impuesto', 'cli-iva-bruto'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
};

window.clearClientHonCalc = function() {
    ['cli-hon-bruto', 'cli-hon-retencion', 'cli-hon-liquido'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
    });
};

window.runClientF29Sim = function() {
    const resEl = document.getElementById('cli-f29-res');
    if (!resEl) return;
    const ventasNetas = Number(document.getElementById('cli-f29-ventas')?.value) || 0;
    const comprasNetas = Number(document.getElementById('cli-f29-compras')?.value) || 0;
    const remanenteAnterior = Number(document.getElementById('cli-f29-remanente')?.value) || 0;
    const ppmPct = Number(document.getElementById('cli-f29-ppm')?.value);
    const tasaPpm = Number.isFinite(ppmPct) && ppmPct >= 0 ? ppmPct / 100 : resolveDefaultPpmRate(getCachedClientRegimen());

    const res = calcF29Simulado({ ventasNetas, comprasNetas, remanenteAnterior, tasaPpm });
    const ivaLine = res.ivaPagar > 0
        ? `<strong>${formatClp(res.ivaPagar)}</strong> por pagar`
        : `<strong>$0</strong> (Remanente a favor: ${formatClp(res.remanenteSiguiente)})`;
    resEl.innerHTML = `
        <div>IVA Débito (ventas): <strong>${formatClp(res.debito)}</strong> · Crédito total: <strong>${formatClp(res.creditoTotal)}</strong></div>
        <div>IVA determinado: ${ivaLine}</div>
        <div>PPM (${(res.tasaPpm * 100).toFixed(2)}%): <strong>${formatClp(res.ppm)}</strong></div>
        <div style="margin-top: 4px; font-size: 13.5px;">Total estimado F29: <strong style="color: #d870f0;">${formatClp(res.totalF29)}</strong></div>
    `;
    resEl.style.display = 'block';
    window._lastClientToolSummary = {
        f29: `Simulación F29: Ventas netas ${formatClp(res.ventasNetas)}, Compras netas ${formatClp(res.comprasNetas)}, IVA a pagar ${formatClp(res.ivaPagar)}, Remanente ${formatClp(res.remanenteSiguiente)}, PPM ${formatClp(res.ppm)}, Total estimado ${formatClp(res.totalF29)}.`
    };
};

window.runClientCostoTrabajador = function() {
    const resEl = document.getElementById('cli-ct-res');
    if (!resEl) return;
    const sueldoBase = Number(document.getElementById('cli-ct-sueldo')?.value) || 0;
    if (sueldoBase <= 0) {
        alert('Ingresa un sueldo base mensual mayor a $0.');
        return;
    }
    const tipoContrato = document.getElementById('cli-ct-contrato')?.value || 'indefinido';
    const incluyeGratificacion = (document.getElementById('cli-ct-grat')?.value || 'si') === 'si';
    const res = calcCostoTrabajador({ sueldoBase, tipoContrato, incluyeGratificacion });
    resEl.innerHTML = `
        <div>Imponible (Base + Grat.): <strong>${formatClp(res.totalImponible)}</strong> (Grat.: ${formatClp(res.gratificacion)})</div>
        <div>Aportes empleador (SIS + AFC + Mutual): <strong>${formatClp(res.aportesEmpleador)}</strong></div>
        <div>Sueldo líquido estimado trabajador: <strong>${formatClp(res.liquidoEstimado)}</strong></div>
        <div style="margin-top: 4px; font-size: 13.5px;">Costo total mensual empresa: <strong style="color: #0284c7;">${formatClp(res.costoTotalEmpleador)}</strong></div>
    `;
    resEl.style.display = 'block';
    window._lastClientToolSummary = {
        ...(window._lastClientToolSummary || {}),
        contratacion: `Simulación de contratación (${tipoContrato}): Sueldo base ${formatClp(res.sueldoBase)}, Imponible ${formatClp(res.totalImponible)}, Sueldo líquido estimado ${formatClp(res.liquidoEstimado)}, Costo total empresa ${formatClp(res.costoTotalEmpleador)}.`
    };
};

window.runClientRentaSim = function() {
    const resEl = document.getElementById('cli-renta-res');
    if (!resEl) return;
    const honorariosAnuales = Number(document.getElementById('cli-renta-bruto')?.value) || 0;
    const retencionesAnuales = Number(document.getElementById('cli-renta-retenciones')?.value) || 0;
    if (honorariosAnuales <= 0) {
        alert('Ingresa un monto anual bruto mayor a $0.');
        return;
    }
    const res = calcRentaHonorarios({ honorariosAnuales, retencionesAnuales });
    const saldoText = res.resultadoTipo === 'devolucion'
        ? `<strong style="color: #16a34a;">Devolución estimada de ${formatClp(res.saldo)}</strong>`
        : (res.resultadoTipo === 'pago'
            ? `<strong style="color: #dc2626;">Diferencia a pagar estimada de ${formatClp(Math.abs(res.saldo))}</strong>`
            : '<strong>Sin devolución ni pago estimado ($0)</strong>');
    resEl.innerHTML = `
        <div>Gasto presunto (30%): <strong>${formatClp(res.gastoPresunto)}</strong> · Base imponible: <strong>${formatClp(res.baseImponible)}</strong></div>
        <div>Impuesto IGC estimado: <strong>${formatClp(res.impuestoDeterminado)}</strong></div>
        <div style="margin-top: 4px; font-size: 13.5px;">Resultado proyectado: ${saldoText}</div>
    `;
    resEl.style.display = 'block';
    window._lastClientToolSummary = {
        ...(window._lastClientToolSummary || {}),
        renta: `Simulación Operación Renta: Ingresos anuales ${formatClp(res.honorariosAnuales)}, Retenciones/PPM ${formatClp(res.retencionesAnuales)}, Impuesto estimado ${formatClp(res.impuestoDeterminado)}, Saldo ${formatClp(res.saldo)}.`
    };
};

window.consultClientToolResult = function(toolKey) {
    const summaries = window._lastClientToolSummary || {};
    const configMap = {
        iva: {
            cat: 'facturas',
            asunto: 'Consulta desde Calculadora de IVA',
            detalle: `Hola equipo de SV Contabilidades, tengo una consulta sobre un cálculo de IVA (Neto: ${document.getElementById('cli-iva-neto')?.value || '0'}, IVA: ${document.getElementById('cli-iva-impuesto')?.value || '0'}, Bruto: ${document.getElementById('cli-iva-bruto')?.value || '0'}).`
        },
        f29: {
            cat: 'impuestos',
            asunto: 'Revisión de Simulación F29 del Mes',
            detalle: summaries.f29 || 'Hola equipo de SV Contabilidades, quisiera revisar la proyección de mi F29 del mes.'
        },
        honorarios: {
            cat: 'impuestos',
            asunto: 'Consulta sobre Boleta de Honorarios (16%)',
            detalle: `Hola equipo de SV Contabilidades, tengo una consulta sobre una boleta de honorarios (Bruto: ${document.getElementById('cli-hon-bruto')?.value || '0'}, Retención 16%: ${document.getElementById('cli-hon-retencion')?.value || '0'}, Líquido: ${document.getElementById('cli-hon-liquido')?.value || '0'}).`
        },
        contratacion: {
            cat: 'remuneraciones',
            asunto: 'Evaluación de nueva contratación de trabajador',
            detalle: summaries.contratacion || 'Hola equipo de SV Contabilidades, simulé contratar un trabajador y quiero revisar los pasos para el contrato.'
        },
        renta: {
            cat: 'impuestos',
            asunto: 'Consulta sobre proyección Operación Renta',
            detalle: summaries.renta || 'Hola equipo de SV Contabilidades, quisiera revisar mi proyección de Operación Renta.'
        }
    };
    const cfg = configMap[toolKey] || configMap.f29;
    const navSol = document.querySelector('[data-view="view-solicitudes"]');
    if (navSol) navSol.click();
    const catEl = document.getElementById('sol-categoria');
    const asuntoEl = document.getElementById('sol-asunto');
    const detalleEl = document.getElementById('sol-detalle');
    if (catEl) catEl.value = cfg.cat;
    if (asuntoEl) asuntoEl.value = cfg.asunto;
    if (detalleEl) {
        detalleEl.value = cfg.detalle;
        detalleEl.focus();
    }
};

window.renderClientToolsAndGuides = function() {
    bindClientToolsInputsOnce();
    const regimenRaw = getCachedClientRegimen();
    const edu = getRegimenEducativo(regimenRaw);

    const pill = document.getElementById('herr-regimen-pill');
    if (pill) pill.textContent = `Régimen: ${edu.titulo}`;

    // Pre-cargar tasa PPM en Simulador F29 desde el perfil del cliente
    const ppmInput = document.getElementById('cli-f29-ppm');
    if (ppmInput && !ppmInput.dataset.userEdited) {
        const cachedPpm = window._clientProfileCache && window._clientProfileCache.ppmRate;
        const rate = Number.isFinite(cachedPpm) ? cachedPpm : resolveDefaultPpmRate(regimenRaw);
        ppmInput.value = Number((rate * 100).toFixed(2));
        ppmInput.addEventListener('input', () => { ppmInput.dataset.userEdited = '1'; }, { once: true });
    }

    // Ordenar tarjetas según régimen (2ª Categoría prioriza Honorarios y Renta)
    const grid = document.getElementById('herr-calculadoras-grid');
    if (grid) {
        const order = edu.codigo === 'HONORARIOS'
            ? ['honorarios', 'renta', 'iva', 'f29', 'contratacion']
            : ['iva', 'f29', 'contratacion', 'renta', 'honorarios'];
        order.forEach(key => {
            const card = grid.querySelector(`[data-tool-card="${key}"]`);
            if (card) grid.appendChild(card);
        });
    }

    // Renderizar tarjeta de régimen y las 5 guías rápidas
    const regimenCard = document.getElementById('herr-regimen-card');
    if (regimenCard) {
        const clavesHtml = edu.claves.map(c => `<li>${escapeClientHtml(c)}</li>`).join('');
        regimenCard.innerHTML = `
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 8px;">
                <h3 style="margin: 0; font-size: 16px; color: #d870f0;"><i class="fas fa-graduation-cap" style="margin-right: 7px;"></i>Tu Régimen Explicado en Simple: ${escapeClientHtml(edu.titulo)}</h3>
                <button type="button" class="btn-secondary" style="padding: 6px 12px; font-size: 12px;" onclick="document.getElementById('copilot-trigger-btn')?.click()">Preguntar al Asistente SV</button>
            </div>
            <p style="margin: 0 0 10px 0; font-size: 13.5px; line-height: 1.55;">${escapeClientHtml(edu.resumenSimple)}</p>
            <ul style="margin: 0; padding-left: 18px; font-size: 13px; line-height: 1.65; color: var(--color-text-muted);">${clavesHtml}</ul>
        `;
    }

    const guiasGrid = document.getElementById('client-guias-grid');
    if (guiasGrid) {
        const guias = getGuiasEducativas(regimenRaw);
        guiasGrid.innerHTML = guias.map(g => `
            <div class="module-card" style="margin-bottom: 0; border-top: 3px solid ${g.color};">
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; margin-bottom: 8px;">
                    <h4 style="margin: 0; font-size: 15px;"><i class="fas ${g.icono}" style="color: ${g.color}; margin-right: 7px;"></i>${escapeClientHtml(g.titulo)}</h4>
                    <span style="font-size: 11px; padding: 2px 8px; border-radius: 999px; background: rgba(148,163,184,0.16); color: var(--color-text-muted); white-space: nowrap;">${escapeClientHtml(g.tiempo)}</span>
                </div>
                <p style="margin: 0; font-size: 13px; line-height: 1.55; color: var(--color-text-muted);">${escapeClientHtml(g.resumen)}</p>
            </div>
        `).join('');
    }
};

// ============================================================================
// SISTEMA DE FIRMA ELECTRÓNICA SIMPLE (LEY N° 19.799) — PORTAL CLIENTE
// ============================================================================
let clientFirmasCache = [];
let activeFirmaIdForModal = null;
let signaturePadBound = false;
let signaturePadHasStrokes = false;

function initSignaturePadCanvas() {
    const canvas = document.getElementById('signature-pad-canvas');
    if (!canvas || signaturePadBound) return;
    signaturePadBound = true;
    const ctx = canvas.getContext('2d');
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    let drawing = false;
    const getPos = (e) => {
        const rect = canvas.getBoundingClientRect();
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        const clientX = e.touches && e.touches[0] ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches && e.touches[0] ? e.touches[0].clientY : e.clientY;
        return { x: (clientX - rect.left) * scaleX, y: (clientY - rect.top) * scaleY };
    };

    const startDraw = (e) => {
        e.preventDefault();
        drawing = true;
        signaturePadHasStrokes = true;
        const pos = getPos(e);
        ctx.beginPath();
        ctx.moveTo(pos.x, pos.y);
    };
    const moveDraw = (e) => {
        if (!drawing) return;
        e.preventDefault();
        const pos = getPos(e);
        ctx.lineTo(pos.x, pos.y);
        ctx.stroke();
    };
    const stopDraw = () => {
        drawing = false;
    };

    canvas.addEventListener('pointerdown', startDraw);
    canvas.addEventListener('pointermove', moveDraw);
    window.addEventListener('pointerup', stopDraw);
    canvas.addEventListener('touchstart', startDraw, { passive: false });
    canvas.addEventListener('touchmove', moveDraw, { passive: false });
    canvas.addEventListener('touchend', stopDraw);
}

window.clearSignaturePad = function() {
    const canvas = document.getElementById('signature-pad-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    signaturePadHasStrokes = false;
};

window.loadMisFirmas = async function() {
    const container = document.getElementById('lista-firmas-cliente');
    const badge = document.getElementById('badge-firmas-pendientes');
    const banner = document.getElementById('banner-firmas-pendientes');
    const bannerTxt = document.getElementById('banner-firmas-texto');
    const kpiPend = document.getElementById('kpi-firmas-pendientes');
    const kpiFirm = document.getElementById('kpi-firmas-firmadas');

    try {
        const token = await getClientAuthToken();
        const res = await fetch('/api/cliente/firmas', {
            headers: { Authorization: `Bearer ${token}` }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            if (container) container.innerHTML = `<div class="module-card" style="padding:20px; color:#fca5a5;">${escapeClientHtml(data.error || 'No se pudieron cargar tus documentos.')}</div>`;
            return;
        }
        clientFirmasCache = Array.isArray(data.items) ? data.items : [];
        const pendientes = clientFirmasCache.filter((i) => i.estado === 'pendiente');
        const firmadas = clientFirmasCache.filter((i) => i.estado === 'firmado');

        if (kpiPend) kpiPend.textContent = String(pendientes.length);
        if (kpiFirm) kpiFirm.textContent = String(firmadas.length);

        if (badge) {
            badge.textContent = String(pendientes.length);
            badge.style.display = pendientes.length > 0 ? 'inline-block' : 'none';
        }
        if (banner) {
            if (pendientes.length > 0) {
                banner.style.display = 'flex';
                if (bannerTxt) {
                    bannerTxt.textContent = pendientes.length === 1
                        ? `Tienes 1 documento pendiente de firma electrónica: "${pendientes[0].titulo}".`
                        : `Tienes ${pendientes.length} documentos pendientes de firma electrónica.`;
                }
            } else {
                banner.style.display = 'none';
            }
        }

        if (!container) return;
        if (clientFirmasCache.length === 0) {
            container.innerHTML = `
                <div class="module-card" style="text-align: center; padding: 34px 20px; color: var(--color-text-muted);">
                    <i class="fas fa-file-signature" style="font-size: 32px; color: #a855f7; margin-bottom: 10px; opacity: 0.8;"></i>
                    <div style="font-size: 15px; font-weight: 600; color: #fff; margin-bottom: 6px;">No tienes documentos pendientes de firma</div>
                    <div style="font-size: 13px;">Cuando contrates tu Plan Inteligente o el equipo de SV Contabilidades te envíe un mandato o anexo, aparecerá aquí listo para firmar.</div>
                </div>`;
            return;
        }

        container.innerHTML = clientFirmasCache.map((item) => {
            const isSigned = item.estado === 'firmado';
            const badgeHtml = isSigned
                ? '<span style="background: rgba(34,197,94,0.18); color: #4ade80; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700;"><i class="fas fa-check-circle" style="margin-right: 4px;"></i>Firmado</span>'
                : '<span style="background: rgba(245,158,11,0.2); color: #fbbf24; padding: 4px 10px; border-radius: 999px; font-size: 12px; font-weight: 700;"><i class="fas fa-clock" style="margin-right: 4px;"></i>Pendiente de firma</span>';
            const fechaRef = isSigned && item.firmadoEnIso
                ? `Firmado el ${new Date(item.firmadoEnIso).toLocaleString('es-CL')}`
                : (item.creadoEnIso ? `Emitido el ${new Date(item.creadoEnIso).toLocaleDateString('es-CL')}` : '');
            const folioHtml = isSigned && item.folioVerificacion
                ? `<span style="font-family: monospace; font-size: 11.5px; color: #c084fc; background: rgba(168,85,247,0.14); padding: 3px 8px; border-radius: 6px;">Folio: ${escapeClientHtml(item.folioVerificacion)}</span>`
                : '';
            const safeId = escapeClientHtml(item.id);
            const actionsHtml = isSigned
                ? `<button type="button" class="btn-primary" style="padding: 8px 14px; font-size: 12.5px;" onclick="openClientSignaturePdf('${safeId}')"><i class="fas fa-file-pdf" style="margin-right: 6px;"></i>Descargar PDF Firmado</button>`
                : `<button type="button" class="btn-secondary" style="padding: 8px 13px; font-size: 12.5px;" onclick="openClientSignaturePdf('${safeId}')"><i class="fas fa-eye" style="margin-right: 5px;"></i>Ver borrador</button>
                   <button type="button" class="btn-primary" style="padding: 8px 15px; font-size: 12.5px;" onclick="openSignatureModal('${safeId}')"><i class="fas fa-pen-nib" style="margin-right: 6px;"></i>Leer y Firmar</button>`;

            return `
                <div class="module-card" style="padding: 18px 20px; border-left: 3px solid ${isSigned ? '#22c55e' : '#f59e0b'};">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; flex-wrap: wrap; gap: 12px;">
                        <div style="flex: 1 1 300px; min-width: 0;">
                            <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px;">
                                ${badgeHtml}
                                ${folioHtml}
                            </div>
                            <h3 style="margin: 0 0 6px 0; font-size: 16px; color: #fff;">${escapeClientHtml(item.titulo || 'Documento')}</h3>
                            <p style="margin: 0 0 6px 0; font-size: 13px; color: var(--color-text-muted); line-height: 1.5;">${escapeClientHtml(item.descripcion || '')}</p>
                            <div style="font-size: 12px; color: #94a3b8;">${escapeClientHtml(fechaRef)}${isSigned && item.firmanteNombre ? ` · Firmante: ${escapeClientHtml(item.firmanteNombre)}` : ''}</div>
                        </div>
                        <div style="display: flex; gap: 8px; align-items: center; flex-wrap: wrap;">
                            ${actionsHtml}
                        </div>
                    </div>
                </div>`;
        }).join('');
    } catch (err) {
        if (container) container.innerHTML = '<div class="module-card" style="padding:20px; color:#fca5a5;">Error de conexión al cargar documentos para firma.</div>';
    }
};

window.openSignatureModal = function(firmaId) {
    const item = clientFirmasCache.find((i) => i.id === firmaId);
    if (!item) return;
    activeFirmaIdForModal = firmaId;

    const modal = document.getElementById('modal-firma-electronica');
    const titleEl = document.getElementById('modal-firma-titulo');
    const bodyEl = document.getElementById('modal-firma-contenido');
    const nameEl = document.getElementById('firma-nombre-input');
    const rutEl = document.getElementById('firma-rut-input');
    const checkEl = document.getElementById('firma-aceptacion-legal');
    const otpEl = document.getElementById('firma-otp-input');
    const otpStatusEl = document.getElementById('firma-otp-status');
    const errEl = document.getElementById('firma-modal-error');

    if (titleEl) titleEl.textContent = item.titulo || 'Documento Electrónico';
    if (bodyEl) bodyEl.textContent = item.contenido || '';
    if (nameEl) nameEl.value = (window._clientProfileCache && (window._clientProfileCache.nombre || window._clientProfileCache.razonSocial)) || item.clienteNombre || '';
    if (rutEl) rutEl.value = (window._clientProfileCache && window._clientProfileCache.rut) || item.clienteRut || '';
    if (checkEl) checkEl.checked = false;
    if (otpEl) otpEl.value = '';
    if (otpStatusEl) otpStatusEl.textContent = '';
    if (errEl) { errEl.style.display = 'none'; errEl.textContent = ''; }

    if (modal) modal.style.display = 'flex';
    initSignaturePadCanvas();
    clearSignaturePad();
};

window.closeSignatureModal = function() {
    const modal = document.getElementById('modal-firma-electronica');
    if (modal) modal.style.display = 'none';
    activeFirmaIdForModal = null;
};

window.requestSignatureOtp = async function() {
    if (!activeFirmaIdForModal) return;
    const btn = document.getElementById('btn-solicitar-otp-firma');
    const statusEl = document.getElementById('firma-otp-status');
    const errEl = document.getElementById('firma-modal-error');
    if (errEl) { errEl.style.display = 'none'; errEl.textContent = ''; }
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin" style="margin-right:6px;"></i>Enviando código...'; }
    try {
        const token = await getClientAuthToken();
        const res = await fetch(`/api/cliente/firmas/${encodeURIComponent(activeFirmaIdForModal)}/solicitar-codigo`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            if (errEl) { errEl.textContent = data.error || 'No se pudo enviar el código.'; errEl.style.display = 'block'; }
            return;
        }
        if (statusEl) {
            statusEl.style.color = '#4ade80';
            statusEl.textContent = `✅ ${data.message || 'Código enviado a tu correo (válido 10 minutos).'}`;
        }
    } catch (_) {
        if (errEl) { errEl.textContent = 'Error de conexión al solicitar el código.'; errEl.style.display = 'block'; }
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-envelope" style="margin-right:6px;"></i>Reenviar código'; }
    }
};

window.submitClientSignature = async function() {
    if (!activeFirmaIdForModal) return;
    const errEl = document.getElementById('firma-modal-error');
    const btn = document.getElementById('btn-confirmar-firma');
    const showErr = (msg) => {
        if (errEl) { errEl.textContent = msg; errEl.style.display = 'block'; }
    };
    if (errEl) errEl.style.display = 'none';

    const firmanteNombre = (document.getElementById('firma-nombre-input')?.value || '').trim();
    const firmanteRut = (document.getElementById('firma-rut-input')?.value || '').trim();
    const aceptacionLegal = Boolean(document.getElementById('firma-aceptacion-legal')?.checked);
    const codigoOtp = (document.getElementById('firma-otp-input')?.value || '').trim();
    const canvas = document.getElementById('signature-pad-canvas');

    if (firmanteNombre.length < 3) return showErr('Ingresa tu nombre completo.');
    if (!signaturePadHasStrokes || !canvas) return showErr('Dibuja tu firma en el recuadro blanco antes de continuar.');
    if (!aceptacionLegal) return showErr('Debes marcar la casilla de aceptación legal.');
    if (!/^\d{6}$/.test(codigoOtp)) return showErr('Ingresa el código de 6 dígitos enviado a tu correo.');

    const firmaImagenBase64 = canvas.toDataURL('image/png');
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin" style="margin-right:6px;"></i>Sellando documento...'; }

    try {
        const token = await getClientAuthToken();
        const res = await fetch(`/api/cliente/firmas/${encodeURIComponent(activeFirmaIdForModal)}/firmar`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                firmanteNombre,
                firmanteRut,
                aceptacionLegal,
                codigoOtp,
                firmaImagenBase64
            })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            return showErr(data.error || 'No se pudo completar la firma.');
        }
        closeSignatureModal();
        alert(data.message || 'Documento firmado electrónicamente con éxito.');
        await loadMisFirmas();
    } catch (_) {
        showErr('Error de conexión al registrar la firma.');
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-check-circle" style="margin-right:6px;"></i>Confirmar y Firmar Documento'; }
    }
};

window.openClientSignaturePdf = async function(firmaId, downloadFileName) {
    try {
        const token = await getClientAuthToken();
        const res = await fetch(`/api/cliente/firmas/${encodeURIComponent(firmaId)}/pdf`, {
            headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) {
            alert('No se pudo abrir el PDF del documento.');
            return;
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        if (downloadFileName) {
            const a = document.createElement('a');
            a.href = url;
            a.download = downloadFileName;
            document.body.appendChild(a);
            a.click();
            a.remove();
        } else {
            window.open(url, '_blank', 'noopener');
        }
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (_) {
        alert('Error de conexión al descargar el PDF.');
    }
};
