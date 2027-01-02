/**
 * @file admin.js
 * @description Lógica del Portal Contador (SV Contabilidades): contexto global de cliente por pestaña
 *              (`SVTenantContext`), sanitización de errores (`SVErrorSanitizer`), Directorio, Tesorería,
 *              RCV/DTEs, Impuestos F29, Cuadratura Integral, Remuneraciones, Honorarios (2ª Categoría),
 *              Alertas transversales y Gestión Documental.
 *
 * Efectos secundarios: Peticiones autenticadas a `/api/*`, persistencia de cliente activo en `sessionStorage`,
 * y limpieza de estado operativo en memoria/DOM al cambiar de tenant o expirar la sesión.
 */
const API_BASE_URL = (typeof window !== 'undefined' && window.location && /^https?:$/i.test(window.location.protocol))
    ? (['localhost', '127.0.0.1'].includes(window.location.hostname) && window.location.port && window.location.port !== '3000'
        ? `${window.location.protocol}//${window.location.hostname}:3000/api`
        : `${window.location.origin}/api`)
    : 'http://localhost:3000/api';

function escapeAdminToastHtml(str) {
    return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function inferAdminToastType(message) {
    const text = String(message || '').toLowerCase();
    if (/error|no se pudo|no pudimos|inválid|excede|rechazad|vacío|suspendid|expir|bloquead|faltan/.test(text)) return 'error';
    if (/selecciona|completa|debe|falta|mínimo|duplicad|marcar|por favor|primero/.test(text)) return 'warning';
    if (/enviad|confirmad|completad|subid|éxito|guardad|actualizad|procesad|aprob|activad|eliminad|importad|contabilizad|registrad|reabiert|cerrad|conciliad|descargad/.test(text)) return 'success';
    return 'info';
}

window.showAdminToast = function(message, type, durationMs = 4600) {
    const container = document.getElementById('sv-admin-toast-container');
    if (!container) return false;
    const resolvedType = type || inferAdminToastType(message);
    const styles = {
        success: { accent: '#16a34a', icon: 'fa-check-circle', color: '#16a34a' },
        error:   { accent: '#dc2626', icon: 'fa-exclamation-circle', color: '#dc2626' },
        warning: { accent: '#d97706', icon: 'fa-exclamation-triangle', color: '#d97706' },
        info:    { accent: '#9c02ba', icon: 'fa-info-circle', color: '#9c02ba' }
    };
    const s = styles[resolvedType] || styles.info;
    const toast = document.createElement('div');
    toast.setAttribute('role', 'status');
    toast.style.cssText = `pointer-events:auto; cursor:pointer; background:#ffffff; border:1px solid #e5e7eb; border-left:4px solid ${s.accent}; color:#212529; padding:12px 16px; border-radius:12px; font-size:13px; line-height:1.45; display:flex; align-items:flex-start; gap:10px; box-shadow:0 12px 28px rgba(15,23,42,0.14); transition:opacity .22s ease, transform .22s ease; white-space:pre-line;`;
    toast.innerHTML = `<i class="fas ${s.icon}" style="color:${s.color}; margin-top:2px; font-size:15px;"></i><span style="flex:1; color:#212529;">${escapeAdminToastHtml(message)}</span>`;
    const dismiss = () => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateY(-6px)';
        setTimeout(() => toast.remove(), 220);
    };
    toast.addEventListener('click', dismiss);
    container.appendChild(toast);
    setTimeout(dismiss, durationMs);
    return true;
};

// Reemplaza alert() nativo en Portal Contador por Toasts corporativos no bloqueantes
function alert(message) {
    if (typeof window !== 'undefined' && typeof window.showAdminToast === 'function' && window.showAdminToast(String(message ?? ''))) {
        return;
    }
    if (typeof window !== 'undefined' && typeof window.alert === 'function') {
        window.alert(message);
    }
}

function formatRegimenLabel(regimen) {
    const norm = String(regimen || '').trim().toUpperCase();
    if (norm === 'SEGUNDA_CATEGORIA_HONORARIOS') return '2ª Categoría (Honorarios)';
    if (norm === 'PRO_PYME_TRANSPARENTE') return 'Pro Pyme Transparente (14 D8)';
    if (norm === 'REGIMEN_GENERAL') return 'Régimen General (14 A)';
    return 'Pro Pyme General (14 D3)';
}

if (typeof document !== 'undefined' && !window.__svAdminEscModalBound) {
    window.__svAdminEscModalBound = true;
    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        const modals = Array.from(document.querySelectorAll('.modal-overlay, .modal, #modal-add-client, #modal-cuenta, #modal-variables-nomina, #modal-preview-nomina, #modal-manual-dte, #modal-clasificar-documento, #modal-responder-alerta'))
            .filter(el => el && window.getComputedStyle(el).display !== 'none');
        if (modals.length > 0) {
            modals[modals.length - 1].style.display = 'none';
        }
    });
}

function safeAdminError(err, fallback = 'No se pudo completar la operación. Intenta nuevamente.', httpStatus) {
    if (typeof window !== 'undefined' && window.SVErrorSanitizer) {
        return window.SVErrorSanitizer.handleUiError(err, fallback, { httpStatus });
    }
    return fallback;
}

async function adminAuthHeaders() {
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
        return { Authorization: `Bearer ${await currentUser.getIdToken()}` };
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

let adminDataCache = [];
let currentAdminTab = 'pendientes';
let currentClientRut = '';
window.maestroCuentas = [];
let currentGlobalCartolaFile = null;
let currentGlobalCartolaCsv = '';
let currentGlobalCartolaRows = [];

function clearAdminTenantState() {
    adminDataCache = [];
    currentClientRut = '';
    currentGlobalCartolaFile = null;
    currentGlobalCartolaCsv = '';
    currentGlobalCartolaRows = [];
    if (typeof window !== 'undefined') {
        window.clientesData = [];
        window.adminAlertsCache = [];
        window.adminTrabajadores = [];
        window.currentF29Calculation = null;
        window.documentosGlobalesCache = [];
        window.maestroCuentas = [];
    }
}

if (typeof window !== 'undefined' && window.SVErrorSanitizer) {
    window.SVErrorSanitizer.registerTenantStateCleaner(clearAdminTenantState);
}

// Toggle Sidebar Logic
window.toggleSidebar = function() {
    const sidebar = document.getElementById('sidebar');
    const overlay = document.getElementById('sidebar-overlay');
    
    if (window.innerWidth <= 991) {
        // Mobile behavior: offcanvas style
        sidebar.classList.toggle('mobile-open');
        overlay.classList.toggle('show');
    } else {
        // Desktop behavior: minimize
        sidebar.classList.toggle('sidebar-minimized');
    }
}

window.toggleSubmenu = function(submenuId) {
    const sidebar = document.getElementById('sidebar');
    if (sidebar && sidebar.classList.contains('sidebar-minimized')) {
        // Expandir el sidebar si estaba minimizado
        sidebar.classList.remove('sidebar-minimized');
    }
    const sub = document.getElementById(submenuId);
    if (sub) {
        sub.style.display = sub.style.display === 'none' ? 'flex' : 'none';
    }
}

function isSheetJSLoaded() {
    if (!window.XLSX || !window.XLSX.utils) {
        alert('La librería SheetJS (XLSX) no está disponible. Recarga la página e intenta nuevamente.');
        return false;
    }
    return true;
}

// Al cargar la página
document.addEventListener('DOMContentLoaded', () => {
    loadClientes();
    loadAdminAlerts();

    const btnRefreshClientes = document.getElementById('btn-refresh-clientes');
    if(btnRefreshClientes) {
        btnRefreshClientes.addEventListener('click', loadClientes);
    }

    const btnExecuteMatch = document.getElementById('btn-execute-match');
    if(btnExecuteMatch) {
        btnExecuteMatch.addEventListener('click', executeReconciliation);
    }

    const btnExportAdmin = document.getElementById('btn-export-admin');
    if(btnExportAdmin) {
        btnExportAdmin.addEventListener('click', exportAdminToExcel);
    }

    const adminTabs = document.querySelectorAll('.admin-tab');
    adminTabs.forEach(btn => {
        btn.addEventListener('click', () => {
            adminTabs.forEach(t => t.classList.remove('active'));
            btn.classList.add('active');
            currentAdminTab = btn.getAttribute('data-tab');
            renderAdminDashboardTable();
        });
    });
});

// 1. CARGAR LISTA DE CLIENTES
window.clientesData = [];
window.currentFilter = null;
window.alertClientIdsByType = null;

async function loadClientes() {
    const tbody = document.getElementById('table-clientes-body');
    if(!tbody) return;

    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">Cargando directorio de clientes...</td></tr>';

    try {
        const response = await fetch(`${API_BASE_URL}/get-clientes`);
        const result = await response.json();

        if (!response.ok || !result || result.success !== true || !Array.isArray(result.data)) {
            throw new Error(result && result.error ? result.error : `No se pudieron cargar clientes (HTTP ${response.status}).`);
        }

        window.clientesData = result.data;
        
        renderClientesTable(window.currentFilter);
        populateClientSelects(window.clientesData);
        
    } catch (error) {
        console.error("Error al cargar clientes:", error);
        window.clientesData = [];
        populateClientSelects([]);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#ff6b6b; padding:20px;">No se pudo sincronizar el directorio. Revisa la conexión y vuelve a intentar.</td></tr>';
        return;
    }

    // Configurar el botón de actualizar
    const btnRefresh = document.getElementById('btn-refresh-clientes');
    if (btnRefresh) {
        btnRefresh.onclick = loadClientes;
    }
}

window.adminAlertsCache = [];
window.currentAdminAlertFilter = 'todas';

window.setAdminAlertFilter = function(filterType) {
    window.currentAdminAlertFilter = filterType || 'todas';
    document.querySelectorAll('.alert-filter-btn').forEach(btn => {
        const isActive = btn.getAttribute('data-alert-filter') === window.currentAdminAlertFilter;
        btn.classList.toggle('btn-primary', isActive);
        btn.classList.toggle('btn-secondary', !isActive);
    });
    renderAdminAlertsList();
};

function openAdminAlertDestination(alerta) {
    const viewId = alerta.destinoVista || 'view-alertas';
    if (typeof switchView === 'function' && viewId !== 'view-alertas') {
        switchView(viewId);
    }
    if (alerta.clienteId) {
        if (viewId === 'view-conciliacion') {
            const sel = document.getElementById('admin-conciliacion-rut');
            if (sel) { sel.value = alerta.clienteId; if (typeof loadGlobalConciliacion === 'function') loadGlobalConciliacion(); }
        } else if (viewId === 'view-rcv-global') {
            const sel = document.getElementById('admin-rcv-rut');
            if (sel) { sel.value = alerta.clienteId; if (typeof loadGlobalInvoicesData === 'function') loadGlobalInvoicesData(); }
        }
    }
}

window.openResolveAlertModal = function(alerta, defaultEstado = 'resuelta') {
    if (!alerta || !alerta.id) return;
    document.getElementById('resp-alerta-id').value = alerta.id;
    document.getElementById('resp-alerta-meta').textContent = `${alerta.clienteNombre || alerta.clienteId || 'Cliente'} · ${alerta.titulo || alerta.tipo || 'Alerta'}`;
    document.getElementById('resp-alerta-mensaje').textContent = alerta.mensaje || 'Sin detalle adicional.';
    document.getElementById('resp-alerta-estado').value = defaultEstado === 'en_proceso' ? 'en_proceso' : 'resuelta';
    document.getElementById('resp-alerta-texto').value = alerta.respuestaContador || '';
    const fileInput = document.getElementById('resp-alerta-archivo');
    if (fileInput) fileInput.value = '';
    document.getElementById('modal-responder-alerta').style.display = 'flex';
};

window.closeResolveAlertModal = function() {
    const modal = document.getElementById('modal-responder-alerta');
    if (modal) modal.style.display = 'none';
};

window.submitResolveAlertModal = async function() {
    const alertaId = document.getElementById('resp-alerta-id')?.value;
    if (!alertaId) return;

    const estado = document.getElementById('resp-alerta-estado')?.value || 'resuelta';
    const respuestaContador = document.getElementById('resp-alerta-texto')?.value.trim() || '';
    const fileInput = document.getElementById('resp-alerta-archivo');
    const file = fileInput && fileInput.files && fileInput.files[0] ? fileInput.files[0] : null;

    if (file && file.size > 10 * 1024 * 1024) {
        alert('El archivo adjunto excede el límite de 10MB.');
        return;
    }

    const btn = document.getElementById('btn-submit-resp-alerta');
    const originalHtml = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Enviando...';
    }

    try {
        let adjunto = null;
        if (file) {
            const fileBase64 = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(reader.result);
                reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
                reader.readAsDataURL(file);
            });
            adjunto = {
                fileBase64,
                filename: file.name,
                mimeType: file.type || 'application/octet-stream'
            };
        }

        const response = await fetch(`${API_BASE_URL}/admin/alertas/${encodeURIComponent(alertaId)}/estado`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ estado, leida: true, respuestaContador, adjunto })
        });
        const rawText = await response.text();
        let result = null;
        try { result = JSON.parse(rawText); } catch (_) {}

        if (!result || !response.ok || !result.success) {
            alert(safeAdminError(result && result.error, 'No se pudo actualizar la alerta.', response.status));
            return;
        }

        alert(result.message || 'Respuesta guardada.');
        closeResolveAlertModal();
        await loadAdminAlerts();
        if (typeof loadDocumentosGlobales === 'function' && document.getElementById('view-documental')?.style.display !== 'none') {
            loadDocumentosGlobales();
        }
    } catch (error) {
        console.error('Error respondiendo alerta:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(error) : 'reply_alert_error');
        alert(safeAdminError(error, 'Error de conexión al guardar la respuesta.'));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = originalHtml;
        }
    }
};

window.updateAdminAlertState = async function(alertaId, estado, askReply = false) {
    const alerta = (window.adminAlertsCache || []).find(a => a.id === alertaId);
    if (askReply && alerta) {
        openResolveAlertModal(alerta, estado);
        return;
    }
    try {
        const response = await fetch(`${API_BASE_URL}/admin/alertas/${encodeURIComponent(alertaId)}/estado`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ estado, leida: true })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudo actualizar la alerta.', response.status));
            return;
        }
        await loadAdminAlerts();
    } catch (error) {
        console.error('Error actualizando alerta:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(error) : 'update_alert_error');
        alert(safeAdminError(error, 'Error de conexión al actualizar la alerta.'));
    }
};

function renderAdminAlertsList() {
    const list = document.getElementById('admin-alerts-list');
    if (!list) return;
    const filter = window.currentAdminAlertFilter || 'todas';
    const alertas = (window.adminAlertsCache || []).filter(a => filter === 'todas' || a.tipo === filter);

    list.replaceChildren();
    if (alertas.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'sv-notif-empty';
        empty.textContent = filter === 'todas'
            ? 'No hay alertas activas pendientes.'
            : 'No hay alertas activas en esta categoría.';
        list.appendChild(empty);
        return;
    }

    const typeLabels = {
        documentos: { label: 'Documentos', color: '#0284c7' },
        remuneraciones: { label: 'Remuneraciones', color: '#9c02ba' },
        impuestos: { label: 'Impuestos', color: '#b45309' },
        tesoreria: { label: 'Tesorería', color: '#15803d' },
        reportes: { label: 'Reportes', color: '#1d4ed8' },
        solicitud: { label: 'Solicitud', color: '#be185d' }
    };

    alertas.forEach(alerta => {
        const meta = typeLabels[alerta.tipo] || { label: alerta.tipo || 'Alerta', color: '#9c02ba' };
        const accent = alerta.severidad === 'alta' ? '#dc2626' : meta.color;

        const row = document.createElement('div');
        row.className = 'sv-notif-row';
        row.style.setProperty('--notif-accent', accent);

        const main = document.createElement('div');
        main.className = 'sv-notif-main';

        const head = document.createElement('div');
        head.className = 'sv-notif-head';

        const badge = document.createElement('span');
        badge.className = 'sv-notif-tag';
        badge.textContent = meta.label;

        const title = document.createElement('span');
        title.className = 'sv-notif-title';
        title.textContent = `${alerta.clienteNombre || alerta.clienteId || 'Cliente'} — ${alerta.titulo || meta.label}`;

        const dateEl = document.createElement('span');
        dateEl.className = 'sv-notif-date';
        dateEl.textContent = alerta.creadaEn ? new Date(alerta.creadaEn).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';

        head.append(badge, title, dateEl);

        const message = document.createElement('div');
        message.className = 'sv-notif-msg';
        message.textContent = alerta.mensaje || 'Requiere revisión.';

        main.append(head, message);

        const actions = document.createElement('div');
        actions.className = 'sv-notif-actions';

        if (alerta.destinoVista && alerta.destinoVista !== 'view-alertas') {
            const btnGo = document.createElement('button');
            btnGo.type = 'button';
            btnGo.className = 'btn-secondary';
            btnGo.textContent = 'Ir al módulo';
            btnGo.addEventListener('click', () => openAdminAlertDestination(alerta));
            actions.appendChild(btnGo);
        }

        if (alerta.solicitudId && alerta.estado !== 'en_proceso') {
            const btnProgress = document.createElement('button');
            btnProgress.type = 'button';
            btnProgress.className = 'btn-secondary';
            btnProgress.textContent = 'En proceso';
            btnProgress.addEventListener('click', () => updateAdminAlertState(alerta.id, 'en_proceso', true));
            actions.appendChild(btnProgress);
        }

        const btnResolve = document.createElement('button');
        btnResolve.type = 'button';
        btnResolve.className = 'btn-primary';
        btnResolve.textContent = alerta.solicitudId ? 'Responder' : 'Resolver';
        btnResolve.addEventListener('click', () => openResolveAlertModal(alerta, 'resuelta'));
        actions.appendChild(btnResolve);

        row.append(main, actions);
        list.appendChild(row);
    });
}

async function loadAdminAlerts() {
    const list = document.getElementById('admin-alerts-list');
    if (!list) return;

    list.innerHTML = '<p style="color:#888;">Cargando alertas desde Firestore...</p>';
    try {
        const response = await fetch(`${API_BASE_URL}/alertas-globales`);
        const result = await response.json();
        if (!response.ok || !result || result.success !== true || !Array.isArray(result.data)) {
            throw new Error(result && result.error ? result.error : `No se pudieron cargar alertas (HTTP ${response.status}).`);
        }
        if (!result.summary || !['tesoreria', 'impuestos', 'remuneraciones'].every(key => Number.isFinite(result.summary[key]) && result.summary[key] >= 0)) {
            throw new Error('El resumen de alertas recibido no es válido.');
        }

        const alertas = result.data.filter(alerta => alerta.resuelta !== true);
        window.adminAlertsCache = alertas;
        const noLeidas = alertas.filter(alerta => alerta.leida !== true).length;
        updateDashboardSummary(result.summary);
        window.alertClientIdsByType = {
            tesoreria: new Set(),
            impuestos: new Set(),
            remuneraciones: new Set()
        };
        alertas.forEach(alerta => {
            const ids = window.alertClientIdsByType[alerta.tipo];
            if (ids && alerta.clienteId) ids.add(String(alerta.clienteId));
        });
        const badge = document.getElementById('admin-alerts-badge');
        const count = document.getElementById('admin-alerts-count');
        if (badge) badge.textContent = String(alertas.length);
        if (count) count.textContent = `${alertas.length} alertas activas (${noLeidas} sin leer)`;

        renderAdminAlertsList();
    } catch (error) {
        console.error('Error al cargar alertas:', error);
        updateDashboardSummary(null);
        window.alertClientIdsByType = null;
        window.adminAlertsCache = [];
        const badge = document.getElementById('admin-alerts-badge');
        const count = document.getElementById('admin-alerts-count');
        if (badge) badge.textContent = '!';
        if (count) count.textContent = 'Alertas no disponibles';
        list.textContent = 'No se pudieron sincronizar alertas. Revisa la conexión y vuelve a intentar.';
    }
}

function populateClientSelects(clientes) {
    const selects = [
        document.getElementById('global-active-client-select'),
        document.getElementById('admin-rem-filter-cliente'),
        document.getElementById('admin-rem-empresa'),
        document.getElementById('admin-conciliacion-rut'),
        document.getElementById('imp-rut-cliente'),
        document.getElementById('f22-rut-cliente'),
        document.getElementById('admin-rcv-rut'),
        document.getElementById('admin-contabilidad-rut'),
        document.getElementById('admin-honorarios-rut'),
        document.getElementById('filtro-doc-cliente'),
        document.getElementById('ej-cliente-select')
    ];

    selects.forEach(select => {
        if (!select) return;
        const prevVal = select.value;
        const isGlobalHeader = select.id === 'global-active-client-select';
        const isDocFilter = select.id === 'filtro-doc-cliente';
        const eligibleClients = (window.SVTenantContext && typeof window.SVTenantContext.filterClientsForSelector === 'function')
            ? window.SVTenantContext.filterClientsForSelector(select.id, clientes)
            : clientes;
        const defaultLabel = isGlobalHeader
            ? 'Sin cliente activo...'
            : (isDocFilter ? 'Todos los Clientes' : (eligibleClients.length === 0 ? 'Sin clientes para este régimen...' : 'Seleccione un cliente...'));
        const defaultOption = new Option(defaultLabel, '');
        select.innerHTML = '';
        select.appendChild(defaultOption);

        eligibleClients.forEach(c => {
            const rut = c.rut || c.RUT_EMPRESA || c.rut_empresa || c.id;
            const nombre = c.razonSocial || c.razon_social || c.nombre || c.NOMBRE_EMPRESA || c.nombre_empresa || 'Empresa Desconocida';
            if (rut) {
                const opt = new Option(`${rut} - ${nombre}`, rut);
                select.appendChild(opt);
            }
        });

        if (prevVal && Array.from(select.options).some(o => o.value === prevVal)) {
            select.value = prevVal;
        } else {
            select.value = '';
        }
    });

    if (typeof window.initAdminTenantContextWithClients === 'function') {
        window.initAdminTenantContextWithClients(clientes);
    }
}

function updateDashboardSummary(summary) {
    const values = {
        'count-tesoreria': summary && summary.tesoreria,
        'count-impuestos': summary && summary.impuestos,
        'count-remuneraciones': summary && summary.remuneraciones
    };
    Object.entries(values).forEach(([id, value]) => {
        const element = document.getElementById(id);
        if (element) element.textContent = Number.isFinite(value) && value >= 0 ? String(value) : '—';
    });
}

function setFilter(filterType, filterName) {
    window.currentFilter = filterType;
    const filterIndicator = document.getElementById('filter-indicator');
    const filterText = document.getElementById('filter-text');
    if (filterIndicator && filterText) {
        if (filterType) {
            filterIndicator.style.display = 'flex';
            filterText.innerText = `Viendo: Clientes con Alertas en ${filterName}`;
        } else {
            filterIndicator.style.display = 'none';
        }
    }
    renderClientesTable(filterType);
}

document.addEventListener('DOMContentLoaded', () => {
    // Listeners for cards
    const cardTeso = document.getElementById('card-task-tesoreria');
    const cardImpu = document.getElementById('card-task-impuestos');
    const cardRemu = document.getElementById('card-task-remuneraciones');
    const btnClear = document.getElementById('btn-clear-filter');

    if(cardTeso) cardTeso.onclick = () => {
        setFilter('tesoreria', 'Tesorería');
        if (typeof switchView === 'function') switchView('view-directorio');
    };
    if(cardImpu) cardImpu.onclick = () => {
        setFilter('impuestos', 'Impuestos');
        if (typeof switchView === 'function') switchView('view-directorio');
    };
    if(cardRemu) cardRemu.onclick = () => { if(typeof switchView === 'function') switchView('view-remuneraciones'); };
    if(btnClear) btnClear.onclick = () => setFilter(null, '');
});

function getDirectoryToneStyle(tone) {
    const palette = {
        success: 'background:#dcfce7;color:#166534;border:1px solid #86efac;font-weight:600;',
        subtle_ok: 'background:#f0fdf4;color:#15803d;border:1px solid #86efac;font-weight:600;',
        warning: 'background:#fef3c7;color:#92400e;border:1px solid #fcd34d;font-weight:600;',
        danger: 'background:#fee2e2;color:#b91c1c;border:1px solid #fca5a5;font-weight:600;',
        neutral: 'background:#f1f5f9;color:#334155;border:1px solid #cbd5e1;font-weight:600;',
        muted: 'background:#f8fafc;color:#475569;border:1px dashed #cbd5e1;font-weight:600;'
    };
    return palette[tone] || palette.neutral;
}

function getActiveDirectoryClientRut() {
    if (window.adminTenantContext && typeof window.adminTenantContext.getState === 'function') {
        const state = window.adminTenantContext.getState();
        if (state && state.activeClientId) return state.activeClientId;
    }
    const sel = document.getElementById('global-active-client-select') || document.getElementById('global-tenant-select');
    return sel ? String(sel.value || '').trim() : '';
}

window.applyDirectoryFilters = function() {
    renderClientesTable(window.currentFilter);
};

window.clearDirectoryFilters = function() {
    const searchEl = document.getElementById('dir-search-input');
    const regEl = document.getElementById('dir-filter-regimen');
    const estEl = document.getElementById('dir-filter-estado');
    if (searchEl) searchEl.value = '';
    if (regEl) regEl.value = 'todos';
    if (estEl) estEl.value = 'todos';
    window.currentFilter = null;
    const ind = document.getElementById('filter-indicator');
    if (ind) ind.style.display = 'none';
    renderClientesTable(null);
};

function renderClientesTable(filter) {
    const tbody = document.getElementById('table-clientes-body');
    const countEl = document.getElementById('dir-results-count');
    if (!tbody) return;
    tbody.innerHTML = '';

    const totalClients = Array.isArray(window.clientesData) ? window.clientesData.length : 0;
    if (totalClients === 0) {
        if (countEl) countEl.textContent = 'Mostrando 0 clientes';
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">No hay clientes registrados.</td></tr>';
        return;
    }

    const dirHelper = window.SVClientDirectory;
    const searchTerm = document.getElementById('dir-search-input')?.value || '';
    const regimenFilter = document.getElementById('dir-filter-regimen')?.value || 'todos';
    const estadoFilter = document.getElementById('dir-filter-estado')?.value || 'todos';
    const activeRut = getActiveDirectoryClientRut();

    let clientesToShow = dirHelper
        ? dirHelper.filterDirectoryClients(window.clientesData, {
            search: searchTerm,
            regimen: regimenFilter,
            estado: estadoFilter,
            moduleFilter: filter,
            alertClientIdsByType: window.alertClientIdsByType
        })
        : [...window.clientesData];

    if (countEl) {
        if (dirHelper && typeof dirHelper.summarizeDirectoryCounts === 'function') {
            const summary = dirHelper.summarizeDirectoryCounts(window.clientesData);
            countEl.textContent = `Mostrando ${clientesToShow.length} de ${summary.total} clientes · Activos: ${summary.activos} · Pendientes: ${summary.pendientesCarpeta} · Suspendidos: ${summary.suspendidos}`;
        } else {
            countEl.textContent = `Mostrando ${clientesToShow.length} de ${totalClients} clientes`;
        }
    }

    if (clientesToShow.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #94a3b8;">No hay clientes que coincidan con la búsqueda o filtros activos.</td></tr>';
        return;
    }

    // Ordenar: activos/pendientes con alertas arriba, suspendidos al final
    clientesToShow.sort((a, b) => {
        const aRut = a.rut || a.RUT_EMPRESA || a.rut_empresa || a.id || '';
        const bRut = b.rut || b.RUT_EMPRESA || b.rut_empresa || b.id || '';
        const aHealth = dirHelper ? dirHelper.evaluateClientHealth(a) : { totalAlertas: 0, operationalStatus: { code: 'activo' } };
        const bHealth = dirHelper ? dirHelper.evaluateClientHealth(b) : { totalAlertas: 0, operationalStatus: { code: 'activo' } };
        const aSuspended = aHealth.operationalStatus && aHealth.operationalStatus.code === 'suspendido';
        const bSuspended = bHealth.operationalStatus && bHealth.operationalStatus.code === 'suspendido';
        if (aSuspended !== bSuspended) return aSuspended ? 1 : -1;
        if (bHealth.totalAlertas !== aHealth.totalAlertas) {
            return bHealth.totalAlertas - aHealth.totalAlertas;
        }
        const aIsActive = dirHelper ? dirHelper.isSameClientRut(activeRut, aRut) : (activeRut && activeRut === aRut);
        const bIsActive = dirHelper ? dirHelper.isSameClientRut(activeRut, bRut) : (activeRut && activeRut === bRut);
        if (aIsActive !== bIsActive) return aIsActive ? -1 : 1;
        return String(a.razonSocial || '').localeCompare(String(b.razonSocial || ''), 'es');
    });

    clientesToShow.forEach(cliente => {
        const tr = document.createElement('tr');
        const clienteRutRaw = cliente.rut || cliente.RUT_EMPRESA || cliente.rut_empresa || cliente.id || '';
        const rutCheck = dirHelper
            ? dirHelper.validateRutDv(clienteRutRaw)
            : { valid: Boolean(clienteRutRaw), status: clienteRutRaw ? 'valido' : 'pendiente', formatted: String(clienteRutRaw || '').trim(), normalized: String(clienteRutRaw || '').trim() };
        const clienteRut = rutCheck.formatted || String(clienteRutRaw || '').trim();
        const isSelectedRow = dirHelper
            ? dirHelper.isSameClientRut(activeRut, clienteRut)
            : Boolean(activeRut && clienteRut && activeRut === clienteRut);

        const health = dirHelper
            ? dirHelper.evaluateClientHealth(cliente)
            : {
                operationalStatus: { code: 'activo', label: 'Activo', tone: 'success' },
                regimen: cliente.regimenTributario || 'PRO_PYME_GENERAL',
                general: { code: 'pendiente_carga', label: 'Sin datos / Pendiente carga', detail: 'Sin movimientos ni cierre aprobado', tone: 'neutral' },
                modules: []
            };
        const isSuspendedRow = health.operationalStatus.code === 'suspendido';

        if (isSelectedRow) {
            tr.classList.add('sv-active-client-row');
            tr.style.cssText = `background:rgba(156,2,186,0.06);box-shadow:inset 3px 0 0 #9c02ba;${isSuspendedRow ? 'opacity:0.82;' : ''}`;
        } else if (isSuspendedRow) {
            tr.style.cssText = 'opacity:0.8;background:#fef2f2;';
        }

        const clienteNombre = cliente.razonSocial || cliente.razon_social || cliente.nombre || cliente.NOMBRE_EMPRESA || cliente.nombre_empresa || '';
        const contacto = cliente.nombreContacto || cliente.nombre_contacto || cliente.contacto || cliente.CONTACTO || '';
        const email = cliente.email || cliente.correo || cliente.EMAIL || cliente.CORREO || '';
        const telefono = cliente.telefono || cliente.TELEFONO || cliente.phone || '';

        // 1. Columna Cliente (RUT + validación DV + Razón Social + Régimen + Estado Operativo)
        const clienteCell = document.createElement('td');
        clienteCell.style.fontWeight = '600';

        const rutRow = document.createElement('div');
        rutRow.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;';
        const rutText = document.createElement('span');
        rutText.textContent = clienteRut || 'RUT pendiente';
        rutRow.appendChild(rutText);

        if (isSelectedRow) {
            const selectedPill = document.createElement('span');
            selectedPill.className = 'badge';
            selectedPill.style.cssText = 'font-size:10px;padding:2px 7px;background:rgba(156,2,186,0.12);color:#7e22ce;border:1px solid rgba(156,2,186,0.35);font-weight:700;';
            selectedPill.textContent = 'En uso';
            selectedPill.title = 'Cliente actualmente seleccionado en el contexto superior.';
            rutRow.appendChild(selectedPill);
        }

        const dvMeta = dirHelper && typeof dirHelper.describeRutBadge === 'function'
            ? dirHelper.describeRutBadge(rutCheck)
            : { tone: 'muted', label: 'DV observado', tooltip: '' };
        const dvBadge = document.createElement('span');
        dvBadge.className = 'badge';
        dvBadge.style.cssText = `font-size:10px;padding:2px 6px;${getDirectoryToneStyle(dvMeta.tone)}${dvMeta.tone === 'muted' ? 'cursor:help;' : ''}`;
        dvBadge.textContent = dvMeta.label;
        if (dvMeta.tooltip) dvBadge.title = dvMeta.tooltip;
        rutRow.appendChild(dvBadge);
        clienteCell.appendChild(rutRow);

        const legalName = document.createElement('span');
        legalName.style.cssText = 'display:block;font-size:12.5px;color:#334155;font-weight:600;margin-top:3px;';
        legalName.textContent = clienteNombre || 'Razón social pendiente';
        clienteCell.appendChild(legalName);

        const metaBadges = document.createElement('div');
        metaBadges.style.cssText = 'display:flex;flex-wrap:wrap;gap:5px;margin-top:5px;';

        const regBadge = document.createElement('span');
        regBadge.className = 'badge';
        regBadge.style.cssText = health.regimen === 'SEGUNDA_CATEGORIA_HONORARIOS'
            ? 'font-size:10px;background:#f3e8ff;color:#7e22ce;border:1px solid #d8b4fe;font-weight:600;'
            : (health.regimen === 'PRO_PYME_TRANSPARENTE'
                ? 'font-size:10px;background:#ccfbf1;color:#0f766e;border:1px solid #5eead4;font-weight:600;'
                : (health.regimen === 'REGIMEN_GENERAL'
                    ? 'font-size:10px;background:#fef3c7;color:#b45309;border:1px solid #fcd34d;font-weight:600;'
                    : 'font-size:10px;background:#dbeafe;color:#1d4ed8;border:1px solid #93c5fd;font-weight:600;'));
        regBadge.textContent = formatRegimenLabel(health.regimen);
        regBadge.title = health.regimen;
        metaBadges.appendChild(regBadge);

        const opBadge = document.createElement('span');
        opBadge.className = 'badge';
        opBadge.style.cssText = `font-size:10px;${getDirectoryToneStyle(health.operationalStatus.tone)}`;
        opBadge.textContent = `Carpeta: ${health.operationalStatus.label}`;
        metaBadges.appendChild(opBadge);
        clienteCell.appendChild(metaBadges);

        // 2. Columna Contacto
        const contactCell = document.createElement('td');
        const contactLines = [contacto, email, telefono].filter(value => value !== null && value !== undefined && String(value).trim());
        contactCell.textContent = contactLines.length ? contactLines.join('\n') : 'Datos de contacto pendientes';
        contactCell.style.cssText = 'white-space:pre-line;font-size:13px;color:#334155;';

        // 3. Columna Estado General (semáforo honesto)
        const statusCell = document.createElement('td');
        const statusBadge = document.createElement('span');
        statusBadge.className = 'badge';
        statusBadge.style.cssText = `display:inline-block;font-size:12px;${getDirectoryToneStyle(health.general.tone)}`;
        statusBadge.textContent = health.general.label;
        statusCell.appendChild(statusBadge);

        if (health.general.detail) {
            const statusSub = document.createElement('div');
            statusSub.style.cssText = 'font-size:11.5px;color:#475569;margin-top:4px;font-weight:500;';
            statusSub.textContent = health.general.detail;
            statusCell.appendChild(statusSub);
        }

        // 4. Columna Módulos y Alertas (semáforo honesto sin verde falso)
        const modulesCell = document.createElement('td');
        modulesCell.style.maxWidth = '450px';
        const modulesContainer = document.createElement('div');
        modulesContainer.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;line-height:1.4;';
        health.modules.forEach(mod => {
            const badge = document.createElement('span');
            badge.className = 'badge';
            badge.style.cssText = `font-size:11px;${getDirectoryToneStyle(mod.tone)}`;
            badge.textContent = mod.label;
            modulesContainer.appendChild(badge);
        });
        modulesCell.appendChild(modulesContainer);

        // 5. Columna Acciones (Seleccionar / ✓ Seleccionado, Editar, Ver Detalle)
        const actionCell = document.createElement('td');
        actionCell.style.cssText = 'text-align:right;white-space:nowrap;';

        const selectContextBtn = document.createElement('button');
        if (isSelectedRow) {
            selectContextBtn.className = 'btn-secondary';
            selectContextBtn.textContent = '✓ Seleccionado';
            selectContextBtn.disabled = true;
            selectContextBtn.setAttribute('aria-pressed', 'true');
            selectContextBtn.title = 'Este cliente ya está seleccionado en el contexto superior.';
            selectContextBtn.style.cssText = 'font-size:12px;padding:7px 10px;margin-right:6px;background:rgba(156,2,186,0.1);color:#7e22ce;border:1px solid rgba(156,2,186,0.35);font-weight:600;cursor:default;opacity:1;';
        } else {
            selectContextBtn.className = 'btn-secondary';
            selectContextBtn.textContent = 'Seleccionar';
            selectContextBtn.title = 'Abrir este cliente en el contexto superior de trabajo.';
            selectContextBtn.style.cssText = 'font-size:12px;padding:7px 10px;margin-right:6px;';
            selectContextBtn.disabled = !clienteRut;
            selectContextBtn.addEventListener('click', () => {
                if (typeof window.handleGlobalTenantSelectChange === 'function') {
                    window.handleGlobalTenantSelectChange(clienteRut);
                }
            });
        }

        const editBtn = document.createElement('button');
        editBtn.className = 'btn-secondary';
        editBtn.textContent = 'Editar';
        editBtn.style.cssText = 'font-size:12px;padding:7px 10px;margin-right:6px;';
        editBtn.disabled = !clienteRut && !cliente.id;
        editBtn.addEventListener('click', () => window.openEditClientModal(cliente));

        const detailButton = document.createElement('button');
        detailButton.className = 'btn-primary';
        detailButton.textContent = 'Ver Detalle';
        detailButton.style.cssText = 'font-size:12px;padding:7px 11px;white-space:nowrap;';
        detailButton.disabled = !clienteRut;
        detailButton.title = clienteRut ? '' : 'Completa el RUT para abrir el detalle del cliente.';
        detailButton.addEventListener('click', () => openClientDetail(clienteRut, clienteNombre || 'Desconocido', cliente));

        actionCell.append(selectContextBtn, editBtn, detailButton);

        tr.append(clienteCell, contactCell, statusCell, modulesCell, actionCell);
        tbody.appendChild(tr);
    });
}

window.openEditClientModal = function(cliente) {
    const modal = document.getElementById('modal-edit-client');
    if (!modal || !cliente) return;
    const dirHelper = window.SVClientDirectory;
    const rutRaw = cliente.rut || cliente.RUT_EMPRESA || cliente.rut_empresa || cliente.id || '';
    const rutCheck = dirHelper
        ? dirHelper.validateRutDv(rutRaw)
        : { status: rutRaw ? 'valido' : 'pendiente', formatted: rutRaw, expectedDv: '' };
    const opStatus = dirHelper
        ? dirHelper.normalizeClientOperationalStatus(cliente)
        : { code: cliente.estado || 'activo' };
    const regimen = dirHelper
        ? dirHelper.normalizeRegimen(cliente.regimenTributario || cliente.regimen_tributario)
        : (cliente.regimenTributario || 'PRO_PYME_GENERAL');

    document.getElementById('edit-cli-id').value = cliente.id || rutCheck.formatted || rutRaw;
    document.getElementById('edit-cli-rut-display').textContent = rutCheck.formatted || rutRaw || 'Sin RUT';

    const dvBadge = document.getElementById('edit-cli-rut-dv-badge');
    if (dvBadge) {
        const dvMeta = dirHelper && typeof dirHelper.describeRutBadge === 'function'
            ? dirHelper.describeRutBadge(rutCheck)
            : { tone: 'muted', label: 'DV observado', tooltip: '' };
        dvBadge.style.cssText = `font-size:11px;${getDirectoryToneStyle(dvMeta.tone)}${dvMeta.tone === 'muted' ? 'cursor:help;' : ''}`;
        dvBadge.textContent = dvMeta.label;
        dvBadge.title = dvMeta.tooltip || '';
    }

    document.getElementById('edit-cli-razon').value = cliente.razonSocial || cliente.razon_social || cliente.nombre || '';
    document.getElementById('edit-cli-contacto').value = cliente.nombreContacto || cliente.contacto || '';
    document.getElementById('edit-cli-email').value = cliente.email || cliente.correo || '';
    document.getElementById('edit-cli-telefono').value = cliente.telefono || '';
    document.getElementById('edit-cli-direccion').value = cliente.direccion || '';
    document.getElementById('edit-cli-giro').value = cliente.giro || '';
    document.getElementById('edit-cli-regimen').value = regimen;
    document.getElementById('edit-cli-estado').value = opStatus.code;

    window.currentEditingClient = cliente;
    const lifecycleBtn = document.getElementById('btn-edit-lifecycle-action');
    if (lifecycleBtn) {
        if (opStatus.code === 'suspendido') {
            lifecycleBtn.textContent = 'Reactivar cliente';
            lifecycleBtn.style.cssText = 'padding:7px 14px;font-size:12px;flex-shrink:0;color:#4ade80;border-color:rgba(74,222,128,0.45);background:rgba(74,222,128,0.12);';
        } else {
            lifecycleBtn.textContent = 'Dar de baja';
            lifecycleBtn.style.cssText = 'padding:7px 14px;font-size:12px;flex-shrink:0;color:#fbbf24;border-color:rgba(245,158,11,0.45);background:rgba(245,158,11,0.12);';
        }
    }

    modal.style.display = 'flex';
    const targetRut = rutCheck.formatted || rutRaw || cliente.id || '';
    if (targetRut && typeof window.loadAdminCarpetaChecklist === 'function') {
        window.loadAdminCarpetaChecklist(targetRut);
    }
};

window.renderAdminCarpetaChecklist = function(rut, checklist) {
    const container = document.getElementById('edit-cli-checklist-container');
    const badge = document.getElementById('edit-cli-checklist-badge');
    if (!container) return;
    container.replaceChildren();

    const items = (checklist && Array.isArray(checklist.items)) ? checklist.items : [];
    if (badge) {
        badge.textContent = `${checklist ? checklist.confirmados : 0}/${checklist ? checklist.total : items.length} confirmados`;
        badge.style.background = checklist && checklist.completo ? 'rgba(74,222,128,0.18)' : 'rgba(156,2,186,0.18)';
        badge.style.color = checklist && checklist.completo ? '#4ade80' : '#e9b8f5';
    }

    if (items.length === 0) {
        const empty = document.createElement('div');
        empty.style.cssText = 'font-size:12px;color:#94a3b8;';
        empty.textContent = 'Sin ítems de checklist disponibles.';
        container.appendChild(empty);
        return;
    }

    items.forEach((item) => {
        const row = document.createElement('label');
        row.style.cssText = 'display:flex;align-items:flex-start;gap:10px;padding:9px 11px;border-radius:8px;background:rgba(255,255,255,0.03);border:1px solid rgba(255,255,255,0.08);cursor:pointer;';

        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = item.estado === 'confirmado';
        checkbox.style.cssText = 'margin-top:3px;accent-color:#9C02BA;width:16px;height:16px;cursor:pointer;';
        checkbox.addEventListener('change', async () => {
            checkbox.disabled = true;
            const nextEstado = checkbox.checked ? 'confirmado' : (item.documentoId ? 'recibido' : 'pendiente');
            try {
                const res = await fetch(`/api/admin/clientes/${encodeURIComponent(rut)}/carpeta-checklist`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ itemId: item.id, estado: nextEstado })
                });
                const data = await res.json();
                if (res.ok && data && data.checklist) {
                    window.renderAdminCarpetaChecklist(rut, data.checklist);
                } else {
                    checkbox.checked = !checkbox.checked;
                    checkbox.disabled = false;
                }
            } catch (_) {
                checkbox.checked = !checkbox.checked;
                checkbox.disabled = false;
            }
        });

        const body = document.createElement('div');
        body.style.cssText = 'flex:1;min-width:0;';

        const top = document.createElement('div');
        top.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;';

        const title = document.createElement('span');
        title.style.cssText = 'font-size:12.5px;font-weight:600;color:#f8fafc;';
        title.textContent = item.titulo || item.id;

        const statusChip = document.createElement('span');
        const chipLabel = item.estado === 'confirmado'
            ? 'Confirmado'
            : (item.estado === 'recibido' ? 'Recibido' : (item.estado === 'observado' ? 'Observado' : 'Pendiente'));
        const chipColor = item.estado === 'confirmado'
            ? 'background:rgba(74,222,128,0.16);color:#4ade80;'
            : (item.estado === 'recibido' ? 'background:rgba(255,193,7,0.16);color:#ffc107;' : 'background:rgba(148,163,184,0.16);color:#cbd5e1;');
        statusChip.style.cssText = `font-size:10.5px;font-weight:600;padding:2px 7px;border-radius:999px;${chipColor}`;
        statusChip.textContent = chipLabel;

        top.appendChild(title);
        top.appendChild(statusChip);
        body.appendChild(top);

        if (item.nombreArchivo) {
            const fileMeta = document.createElement('div');
            fileMeta.style.cssText = 'font-size:11px;color:#94a3b8;margin-top:2px;';
            fileMeta.textContent = `Archivo: ${item.nombreArchivo}`;
            body.appendChild(fileMeta);
        }

        row.appendChild(checkbox);
        row.appendChild(body);
        container.appendChild(row);
    });
};

window.loadAdminCarpetaChecklist = async function(rut) {
    const container = document.getElementById('edit-cli-checklist-container');
    if (container) {
        container.replaceChildren();
        const loading = document.createElement('div');
        loading.style.cssText = 'font-size:12px;color:#94a3b8;';
        loading.textContent = 'Cargando checklist...';
        container.appendChild(loading);
    }
    try {
        const res = await fetch(`/api/admin/clientes/${encodeURIComponent(rut)}/carpeta-checklist`);
        const data = await res.json();
        if (res.ok && data && data.checklist) {
            window.renderAdminCarpetaChecklist(rut, data.checklist);
        }
    } catch (_) {
        if (container) {
            container.replaceChildren();
            const err = document.createElement('div');
            err.style.cssText = 'font-size:12px;color:#fca5a5;';
            err.textContent = 'No se pudo cargar el checklist.';
            container.appendChild(err);
        }
    }
};

window.closeEditClientModal = function() {
    const modal = document.getElementById('modal-edit-client');
    if (modal) modal.style.display = 'none';
};

window.triggerLifecycleFromEditModal = function() {
    const cliente = window.currentEditingClient;
    if (!cliente) return;
    const opStatus = window.SVClientDirectory
        ? window.SVClientDirectory.normalizeClientOperationalStatus(cliente)
        : { code: cliente.estado || 'activo' };
    const targetState = opStatus.code === 'suspendido' ? 'activo' : 'suspendido';
    window.closeEditClientModal();
    window.openClientLifecycleModal(cliente, targetState);
};

window.triggerLifecycleFromDetail = function() {
    const cliente = window.currentDetailClient;
    if (!cliente) return;
    const opStatus = window.SVClientDirectory
        ? window.SVClientDirectory.normalizeClientOperationalStatus(cliente)
        : { code: cliente.estado || 'activo' };
    const targetState = opStatus.code === 'suspendido' ? 'activo' : 'suspendido';
    window.openClientLifecycleModal(cliente, targetState);
};

window.openClientLifecycleModal = function(cliente, targetState) {
    const modal = document.getElementById('modal-client-lifecycle');
    if (!modal || !cliente) return;
    const isSuspend = targetState === 'suspendido';
    const rut = cliente.rut || cliente.id || '';
    const nombre = cliente.razonSocial || cliente.nombre || rut;

    document.getElementById('lifecycle-cli-id').value = cliente.id || rut;
    document.getElementById('lifecycle-target-state').value = isSuspend ? 'suspendido' : 'activo';
    document.getElementById('lifecycle-cli-label').textContent = `${rut} — ${nombre}`;

    const titleEl = document.getElementById('lifecycle-modal-title');
    const infoEl = document.getElementById('lifecycle-modal-info');
    const motivoGroup = document.getElementById('lifecycle-motivo-group');
    const motivoInput = document.getElementById('lifecycle-motivo-input');
    const confirmBtn = document.getElementById('btn-confirm-client-lifecycle');

    if (motivoInput) motivoInput.value = isSuspend ? (cliente.motivoBaja || '') : '';
    if (motivoGroup) motivoGroup.style.display = isSuspend ? 'block' : 'none';

    if (isSuspend) {
        if (titleEl) titleEl.textContent = 'Dar de baja al cliente';
        if (infoEl) {
            infoEl.style.cssText = 'padding:12px;border-radius:8px;font-size:13px;line-height:1.5;margin-bottom:14px;background:rgba(245,158,11,0.10);border:1px solid rgba(245,158,11,0.35);color:#fde68a;';
            infoEl.textContent = 'El cliente pasará a estado operativo Suspendido. Se conservará todo su historial en Firestore y todos sus archivos en Google Drive (contratos y respaldos tributarios no se borran automáticamente). Podrás reactivarlo en cualquier momento.';
        }
        if (confirmBtn) {
            confirmBtn.textContent = 'Confirmar baja (Suspendido)';
            confirmBtn.style.cssText = 'padding:8px 16px;border-radius:8px;background:#d97706;color:#fff;';
        }
    } else {
        if (titleEl) titleEl.textContent = 'Reactivar cliente';
        if (infoEl) {
            infoEl.style.cssText = 'padding:12px;border-radius:8px;font-size:13px;line-height:1.5;margin-bottom:14px;background:rgba(74,222,128,0.10);border:1px solid rgba(74,222,128,0.35);color:#bbf7d0;';
            infoEl.textContent = 'El cliente volverá a estado operativo Activo con su historial en Firestore y sus respaldos documentales en Google Drive intactos.';
        }
        if (confirmBtn) {
            confirmBtn.textContent = 'Confirmar reactivación';
            confirmBtn.style.cssText = 'padding:8px 16px;border-radius:8px;background:#16a34a;color:#fff;';
        }
    }

    modal.style.display = 'flex';
};

window.closeClientLifecycleModal = function() {
    const modal = document.getElementById('modal-client-lifecycle');
    if (modal) modal.style.display = 'none';
};

window.confirmClientLifecycleChange = async function() {
    const clienteId = document.getElementById('lifecycle-cli-id')?.value || '';
    const targetState = document.getElementById('lifecycle-target-state')?.value || 'suspendido';
    const motivoBaja = document.getElementById('lifecycle-motivo-input')?.value.trim() || '';
    if (!clienteId) return;

    const actionLabel = targetState === 'suspendido' ? 'la baja del cliente' : 'la reactivación del cliente';
    if (!confirmWriteAgainstActiveContext(clienteId, '', actionLabel)) return;

    const btn = document.getElementById('btn-confirm-client-lifecycle');
    const prevText = btn ? btn.textContent : 'Confirmar';
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Aplicando...';
    }

    try {
        const payload = targetState === 'suspendido'
            ? { estado: 'suspendido', motivoBaja }
            : { estado: 'activo', motivoBaja: '' };

        const res = await fetch(`${API_BASE_URL}/admin/clientes/${encodeURIComponent(clienteId)}`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                ...await adminAuthHeaders()
            },
            body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(safeAdminError(data.error, 'No se pudo actualizar el estado del cliente.', res.status));
            return;
        }

        window.closeClientLifecycleModal();
        await loadClientes();

        // Si estamos viendo el detalle de este mismo cliente, refrescar cabecera inmediatamente
        if (window.currentDetailClient && window.SVClientDirectory &&
            window.SVClientDirectory.isSameClientRut(window.currentDetailClient.rut || window.currentDetailClient.id, clienteId) &&
            data.data) {
            syncDetailClientLifecycleHeader(data.data);
        }

        alert(targetState === 'suspendido'
            ? 'Cliente dado de baja (estado Suspendido). Se conservaron su historial y todos sus archivos en Google Drive.'
            : 'Cliente reactivado correctamente (estado Activo).');
    } catch (err) {
        console.error('Error cambiando ciclo de vida de cliente:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(err) : 'lifecycle_error');
        alert(safeAdminError(err, 'Error de conexión al actualizar el estado del cliente.'));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = prevText;
        }
    }
};

window.deleteTestClientRecord = async function() {
    const cliente = window.currentEditingClient;
    if (!cliente) return;
    const rut = cliente.rut || cliente.id || '';
    const nombre = cliente.razonSocial || cliente.nombre || rut;

    if (!confirmWriteAgainstActiveContext(rut, nombre, 'la eliminación del registro de prueba')) return;

    const typed = prompt(
        `⚠️ ELIMINAR REGISTRO DE PRUEBA\n\n` +
        `Esta acción borra únicamente el registro en Firestore de "${nombre}" (${rut}) si NO tiene documentos, facturas ni asientos.\n` +
        `Nunca elimina archivos en Google Drive.\n\n` +
        `Escribe el RUT exacto (${rut}) para confirmar:`
    );
    if (!typed) return;

    try {
        const res = await fetch(`${API_BASE_URL}/admin/clientes/${encodeURIComponent(cliente.id || rut)}`, {
            method: 'DELETE',
            headers: {
                'Content-Type': 'application/json',
                ...await adminAuthHeaders()
            },
            body: JSON.stringify({ confirmRut: typed.trim() })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(safeAdminError(data.error, 'No se pudo eliminar el registro de prueba.', res.status));
            return;
        }

        window.closeEditClientModal();
        await loadClientes();
        alert(data.message || 'Registro de prueba eliminado del directorio.');
    } catch (err) {
        console.error('Error eliminando registro de prueba:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(err) : 'delete_test_client_error');
        alert(safeAdminError(err, 'Error de conexión al eliminar el registro de prueba.'));
    }
};

function syncDetailClientLifecycleHeader(cliente) {
    window.currentDetailClient = cliente;
    const status = document.getElementById('detail-estado');
    const lifecycleBtn = document.getElementById('btn-detail-lifecycle-toggle');
    const health = window.SVClientDirectory
        ? window.SVClientDirectory.evaluateClientHealth(cliente)
        : { operationalStatus: { code: cliente.estado || 'activo' }, general: { label: 'Sin datos / Pendiente carga', tone: 'neutral' } };

    if (status) {
        status.textContent = health.general.label;
        status.style.cssText = `${getDirectoryToneStyle(health.general.tone)}padding:6px 12px;font-size:13px;flex-shrink:0;max-width:100%;white-space:normal;`;
    }
    if (lifecycleBtn) {
        if (health.operationalStatus.code === 'suspendido') {
            lifecycleBtn.textContent = 'Reactivar';
            lifecycleBtn.style.cssText = 'padding:6px 12px;font-size:12px;flex-shrink:0;color:#4ade80;border-color:rgba(74,222,128,0.45);background:rgba(74,222,128,0.12);';
        } else {
            lifecycleBtn.textContent = 'Dar de baja';
            lifecycleBtn.style.cssText = 'padding:6px 12px;font-size:12px;flex-shrink:0;color:#fbbf24;border-color:rgba(245,158,11,0.45);background:rgba(245,158,11,0.12);';
        }
    }
}

window.saveEditedClient = async function() {
    const clienteId = document.getElementById('edit-cli-id')?.value || '';
    if (!clienteId) return;

    const payload = {
        razonSocial: document.getElementById('edit-cli-razon')?.value.trim() || '',
        nombreContacto: document.getElementById('edit-cli-contacto')?.value.trim() || '',
        email: document.getElementById('edit-cli-email')?.value.trim() || '',
        telefono: document.getElementById('edit-cli-telefono')?.value.trim() || '',
        direccion: document.getElementById('edit-cli-direccion')?.value.trim() || '',
        giro: document.getElementById('edit-cli-giro')?.value.trim() || '',
        regimenTributario: document.getElementById('edit-cli-regimen')?.value || 'PRO_PYME_GENERAL',
        estado: document.getElementById('edit-cli-estado')?.value || 'activo'
    };

    if (window.SVClientDirectory) {
        const check = window.SVClientDirectory.validateClientUpdatePayload(payload);
        if (!check.valid) {
            alert(check.error);
            return;
        }
    }

    if (!confirmWriteAgainstActiveContext(clienteId, payload.razonSocial, 'la edición de datos del cliente')) return;

    const btn = document.getElementById('btn-save-edit-client');
    const prevText = btn ? btn.textContent : 'Guardar Cambios';
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Guardando...';
    }

    try {
        const res = await fetch(`${API_BASE_URL}/admin/clientes/${encodeURIComponent(clienteId)}`, {
            method: 'PATCH',
            headers: {
                'Content-Type': 'application/json',
                ...await adminAuthHeaders()
            },
            body: JSON.stringify(payload)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(safeAdminError(data.error, 'No se pudo actualizar el cliente.', res.status));
            return;
        }

        window.closeEditClientModal();
        await loadClientes();
        alert(data.message || 'Cliente actualizado correctamente.');
    } catch (err) {
        console.error('Error actualizando cliente:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(err) : 'edit_client_error');
        alert(safeAdminError(err, 'Error de conexión al actualizar el cliente.'));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = prevText;
        }
    }
};

// 2. ABRIR DETALLE DEL CLIENTE
async function openClientDetail(rut, nombre, cliente = {}) {
    currentClientRut = rut;
    const valueOrFallback = (...values) => {
        const value = values.find(item => item !== undefined && item !== null && String(item).trim() !== '');
        return value === undefined ? 'No informado' : String(value);
    };
    const setDetailValue = (id, value) => {
        const element = document.getElementById(id);
        if (element) element.textContent = value;
    };
    const displayRut = valueOrFallback(rut);
    const displayName = valueOrFallback(
        cliente.razonSocial,
        cliente.razon_social,
        cliente.nombre,
        cliente.NOMBRE_EMPRESA,
        cliente.nombre_empresa,
        nombre
    );
    setDetailValue('detail-rut', displayRut);
    setDetailValue('detail-nombre', displayName);
    setDetailValue('detail-rut-card', displayRut);
    setDetailValue('detail-razon-social', displayName);
    setDetailValue('detail-giro', valueOrFallback(cliente.giro, cliente.GIRO));
    setDetailValue('detail-direccion', valueOrFallback(cliente.direccion, cliente.dirección, cliente.DIRECCION, cliente.DIRECCIÓN));
    setDetailValue('detail-contacto', valueOrFallback(cliente.nombreContacto, cliente.nombre_contacto, cliente.contacto, cliente.CONTACTO));
    setDetailValue('detail-email', valueOrFallback(cliente.email, cliente.correo, cliente.EMAIL, cliente.CORREO));
    setDetailValue('detail-telefono', valueOrFallback(cliente.telefono, cliente.TELEFONO, cliente.phone));
    const taxProfile = cliente.perfilTributario || {};
    const regimenNorm = window.SVHonorariosDomain
        ? window.SVHonorariosDomain.normalizeRegimenTributario(
            cliente.regimenTributario || cliente.regimen_tributario || cliente.REGIMEN_TRIBUTARIO || taxProfile.regimenInferido
        )
        : valueOrFallback(cliente.regimenTributario, cliente.regimen_tributario, cliente.REGIMEN_TRIBUTARIO, taxProfile.regimenInferido);
    setDetailValue('detail-regimen', regimenNorm);
    const detailRegSelect = document.getElementById('detail-regimen-select');
    if (detailRegSelect) detailRegSelect.value = regimenNorm;
    if (typeof window.handleGlobalTenantSelectChange === 'function' && rut) {
        window.handleGlobalTenantSelectChange(rut, { skipViewReload: true, fallbackClient: { ...cliente, rut, razonSocial: displayName, regimenTributario: regimenNorm } });
    }

    const afectoIva = cliente.afectoIVA ?? cliente.afectoIva ?? cliente.AFECTO_IVA ?? taxProfile.afectoIva;
    setDetailValue('detail-afecto-iva', afectoIva === true ? 'Sí' : afectoIva === false ? 'No' : valueOrFallback(afectoIva));
    const trabajadores = cliente.tieneTrabajadores ?? cliente.trabajadores ?? cliente.TIENE_TRABAJADORES ?? taxProfile.tieneTrabajadores;
    setDetailValue('detail-trabajadores', trabajadores === true ? 'Sí' : trabajadores === false ? 'No' : valueOrFallback(trabajadores));

    renderDetailPlanSection({ ...cliente, id: cliente.id || rut, rut: displayRut, razonSocial: displayName });

    syncDetailClientLifecycleHeader({ ...cliente, id: cliente.id || rut, rut: displayRut, razonSocial: displayName });
    switchView('view-client-detail');
    switchClientTab('perfil');
    // await loadClientDashboard(); // Desactivado temporalmente mientras se maqueta
}

const ADMIN_SERVICE_MODULE_LABELS = {
    f29_rcv: 'RCV e Impuestos',
    contabilidad_conciliacion: 'Contabilidad y Conciliación',
    remuneraciones: 'Remuneraciones',
    honorarios: 'Honorarios (2ª Cat.)'
};

function renderDetailPlanSection(cliente) {
    const valueOrFallback = (...values) => {
        const value = values.find(item => item !== undefined && item !== null && String(item).trim() !== '');
        return value === undefined ? 'No informado' : String(value);
    };
    const setDetailValue = (id, value) => {
        const element = document.getElementById(id);
        if (element) element.textContent = value;
    };
    window.currentDetailClientForPlan = cliente || null;
    const plan = cliente.planContratado || cliente.plan_contratado
        || (typeof cliente.plan === 'string' ? cliente.plan : cliente.plan && cliente.plan.nombre);
    setDetailValue('detail-plan', valueOrFallback(plan));

    const monto = cliente.montoMensualCLP ?? cliente.monto_mensual_clp;
    const formattedMonto = Number.isFinite(Number(monto)) && monto !== '' && monto !== null && monto !== undefined
        ? new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP', maximumFractionDigits: 0 }).format(Number(monto))
        : 'No informado';
    setDetailValue('detail-monto', formattedMonto);
    setDetailValue('detail-fecha-inicio', valueOrFallback(cliente.fechaInicioContrato, cliente.fecha_inicio_contrato));
    setDetailValue('detail-dia-cobro', valueOrFallback(cliente.diaCobro, cliente.dia_cobro));

    const modulos = Array.isArray(cliente.modulosContratados) ? cliente.modulosContratados : [];
    const estadoPlan = cliente.estadoPlan || ((plan || modulos.length > 0) ? 'activo' : 'sin_plan');

    const badgeEl = document.getElementById('detail-plan-estado-badge');
    if (badgeEl) {
        const badgeStyles = {
            activo: { label: 'Plan Activo', bg: 'rgba(74,222,128,0.16)', color: '#4ade80' },
            pendiente_activacion: { label: 'Pendiente de activación', bg: 'rgba(251,191,36,0.18)', color: '#fde68a' },
            pausado: { label: 'Plan Pausado', bg: 'rgba(248,113,113,0.18)', color: '#fca5a5' },
            sin_plan: { label: 'Sin plan seleccionado', bg: 'rgba(148,163,184,0.18)', color: '#cbd5e1' }
        };
        const st = badgeStyles[estadoPlan] || badgeStyles.sin_plan;
        badgeEl.textContent = st.label;
        badgeEl.style.background = st.bg;
        badgeEl.style.color = st.color;
    }

    const btnActivar = document.getElementById('btn-activar-plan-detalle');
    if (btnActivar) {
        btnActivar.style.display = estadoPlan === 'pendiente_activacion' ? 'inline-flex' : 'none';
    }

    const metaEl = document.getElementById('detail-politicas-meta');
    if (metaEl) {
        if (cliente.politicasAceptadas && cliente.politicasAceptadasAt) {
            const fechaPol = new Date(cliente.politicasAceptadasAt).toLocaleString('es-CL');
            metaEl.textContent = `Políticas y responsabilidades aceptadas por el cliente el ${fechaPol}.`;
        } else {
            metaEl.textContent = '';
        }
    }

    const chipsEl = document.getElementById('detail-modulos-chips');
    if (chipsEl) {
        if (modulos.length === 0) {
            chipsEl.innerHTML = '<span style="font-size: 12px; color: #64748b;">Sin módulos específicos asignados todavía.</span>';
        } else {
            chipsEl.innerHTML = modulos.map((id) => {
                const label = ADMIN_SERVICE_MODULE_LABELS[id] || id;
                return `<span class="sv-module-chip"><i class="fas fa-check"></i> ${escapeDocHtml(label)}</span>`;
            }).join('');
        }
    }

    const editorEl = document.getElementById('detail-plan-editor');
    if (editorEl) editorEl.style.display = 'none';
    document.querySelectorAll('.detail-plan-mod-cb').forEach((cb) => {
        cb.checked = modulos.includes(cb.value);
    });
    const estadoSel = document.getElementById('edit-detail-plan-estado');
    if (estadoSel) estadoSel.value = estadoPlan;
    const montoInput = document.getElementById('edit-detail-plan-monto');
    if (montoInput) montoInput.value = Number.isFinite(Number(monto)) ? Number(monto) : '';
    const diaSel = document.getElementById('edit-detail-plan-dia');
    if (diaSel && [30, 1, 5].includes(Number(cliente.diaCobro))) {
        diaSel.value = String(Number(cliente.diaCobro));
    }
    const inicioInput = document.getElementById('edit-detail-plan-inicio');
    if (inicioInput) {
        inicioInput.value = cliente.fechaInicioContrato || new Date().toISOString().slice(0, 10);
    }
}

window.toggleEditPlanClienteDetalle = function(forceState) {
    const editorEl = document.getElementById('detail-plan-editor');
    if (!editorEl) return;
    const nextVisible = typeof forceState === 'boolean' ? forceState : editorEl.style.display === 'none';
    editorEl.style.display = nextVisible ? 'block' : 'none';
};

window.activarPlanClienteDetalle = async function() {
    const cliente = window.currentDetailClientForPlan;
    if (!cliente) return;
    const clienteId = cliente.id || cliente.rut;
    if (!confirm(`¿Confirmar y activar el plan de ${cliente.razonSocial || clienteId}?`)) return;
    try {
        const res = await fetch(`${API_BASE_URL}/admin/clientes/${encodeURIComponent(clienteId)}/plan`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ estadoPlan: 'activo' })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
            alert(safeAdminError(data.error, 'No se pudo activar el plan.', res.status));
            return;
        }
        renderDetailPlanSection(data.data);
        if (typeof loadClientesDirectorio === 'function') loadClientesDirectorio();
        alert('Plan activado correctamente para el cliente.');
    } catch (error) {
        alert(safeAdminError(error, 'Error de conexión al activar el plan.'));
    }
};

window.guardarPlanClienteDetalle = async function() {
    const cliente = window.currentDetailClientForPlan;
    if (!cliente) return;
    const clienteId = cliente.id || cliente.rut;
    const modulosContratados = Array.from(document.querySelectorAll('.detail-plan-mod-cb:checked')).map((cb) => cb.value);
    const estadoPlan = document.getElementById('edit-detail-plan-estado')?.value || 'activo';
    const montoMensualCLP = document.getElementById('edit-detail-plan-monto')?.value;
    const diaCobro = document.getElementById('edit-detail-plan-dia')?.value;
    const fechaInicioContrato = document.getElementById('edit-detail-plan-inicio')?.value;

    try {
        const res = await fetch(`${API_BASE_URL}/admin/clientes/${encodeURIComponent(clienteId)}/plan`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({
                estadoPlan,
                modulosContratados,
                ...(montoMensualCLP !== '' ? { montoMensualCLP: Number(montoMensualCLP) } : {}),
                ...(diaCobro ? { diaCobro: Number(diaCobro) } : {}),
                ...(fechaInicioContrato ? { fechaInicioContrato } : {})
            })
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
            alert(safeAdminError(data.error, 'No se pudo actualizar el plan.', res.status));
            return;
        }
        renderDetailPlanSection(data.data);
        if (typeof loadClientesDirectorio === 'function') loadClientesDirectorio();
        alert('Plan y módulos del cliente guardados correctamente.');
    } catch (error) {
        alert(safeAdminError(error, 'Error de conexión al guardar el plan.'));
    }
};

window.switchConfigTab = function(tabName) {
    const tabsBar = document.getElementById('config-tabs-bar');
    if (tabsBar) {
        tabsBar.querySelectorAll('.sv-tab-btn').forEach((btn) => {
            btn.classList.toggle('active', btn.getAttribute('data-cfg-tab') === tabName);
        });
    }
    ['servicios', 'indicadores', 'parametros', 'ejercicio', 'cuentas'].forEach((name) => {
        const panel = document.getElementById(`cfg-panel-${name}`);
        if (panel) panel.classList.toggle('active', name === tabName);
    });
};

window.adminConfigServiciosCache = null;

window.loadAdminConfigServicios = async function() {
    const listEl = document.getElementById('cfg-servicios-list');
    const statusEl = document.getElementById('cfg-servicios-status');
    if (!listEl) return;
    try {
        const res = await fetch(`${API_BASE_URL}/admin/configuracion-servicios`, {
            headers: await adminAuthHeaders()
        });
        const json = await res.json();
        if (!res.ok || !json.success || !json.data) {
            listEl.innerHTML = `<p style="color:#fca5a5; font-size:13px;">${escapeDocHtml(json.error || 'No se pudo cargar el catálogo.')}</p>`;
            return;
        }
        const cfg = json.data;
        window.adminConfigServiciosCache = cfg;

        listEl.innerHTML = (cfg.modulos || []).map((mod) => {
            const extraWorkersHtml = mod.id === 'remuneraciones'
                ? `
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 8px;">
                        <div>
                            <label style="font-size: 11px; color: #94a3b8; display: block; margin-bottom: 3px;">Tope trabajadores incluidos</label>
                            <input type="number" min="1" id="cfg-mod-tope-${mod.id}" class="form-input" style="padding: 7px;" value="${Number(mod.topeTrabajadores || 3)}">
                        </div>
                        <div>
                            <label style="font-size: 11px; color: #94a3b8; display: block; margin-bottom: 3px;">Adicional c/u (CLP)</label>
                            <input type="number" min="0" step="10" id="cfg-mod-extra-${mod.id}" class="form-input" style="padding: 7px;" value="${Number(mod.valorTrabajadorAdicionalCLP || 7990)}">
                        </div>
                    </div>`
                : '';

            return `
                <div style="background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.09); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 8px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                        <strong style="font-size: 14px; color: #fff;">${escapeDocHtml(mod.nombre)}</strong>
                        <label style="display: inline-flex; align-items: center; gap: 6px; font-size: 12px; color: #4ade80; cursor: pointer;">
                            <input type="checkbox" id="cfg-mod-activo-${mod.id}" ${mod.activo ? 'checked' : ''}> Activo
                        </label>
                    </div>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px;">
                        <div>
                            <label style="font-size: 11px; color: #94a3b8; display: block; margin-bottom: 3px;">Nombre visible</label>
                            <input type="text" id="cfg-mod-nombre-${mod.id}" class="form-input" style="padding: 7px;" value="${escapeDocHtml(mod.nombre)}">
                        </div>
                        <div>
                            <label style="font-size: 11px; color: #94a3b8; display: block; margin-bottom: 3px;">Precio mensual (CLP)</label>
                            <input type="number" min="1000" step="10" id="cfg-mod-precio-${mod.id}" class="form-input" style="padding: 7px;" value="${Number(mod.precioMensualCLP || 0)}">
                        </div>
                    </div>
                    ${extraWorkersHtml}
                    <div>
                        <label style="font-size: 11px; color: #94a3b8; display: block; margin-bottom: 3px;">Alcance y detalle visible para el cliente</label>
                        <textarea id="cfg-mod-alcance-${mod.id}" rows="3" class="form-input" style="padding: 7px; font-size: 12px; resize: vertical;">${escapeDocHtml(mod.alcance || '')}</textarea>
                    </div>
                </div>
            `;
        }).join('');

        const pago = cfg.datosPago || {};
        const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ''; };
        setVal('cfg-pago-titular', pago.titular);
        setVal('cfg-pago-rut', pago.rut);
        setVal('cfg-pago-banco', pago.banco);
        setVal('cfg-pago-tipo', pago.tipoCuenta);
        setVal('cfg-pago-numero', pago.numeroCuenta);
        setVal('cfg-pago-correo', pago.correoComprobante);

        const dias = Array.isArray(pago.diasCobroPermitidos) ? pago.diasCobroPermitidos : [30, 1, 5];
        document.querySelectorAll('.cfg-dia-pago-cb').forEach((cb) => {
            cb.checked = dias.includes(Number(cb.value));
        });

        const pol = cfg.politicas || {};
        setVal('cfg-pol-dia-docs', pol.diaLimiteDocumentos || 5);
        setVal('cfg-pol-texto', pol.textoResponsabilidades || '');

        if (statusEl) {
            statusEl.textContent = cfg.updatedAt
                ? `Última actualización: ${new Date(cfg.updatedAt).toLocaleString('es-CL')} (${cfg.updatedBy || 'admin'})`
                : 'Mostrando valores base configurados (haz clic en Guardar para persistir cambios en Firestore).';
        }
    } catch (error) {
        listEl.innerHTML = `<p style="color:#fca5a5; font-size:13px;">Error de conexión cargando catálogo de servicios.</p>`;
    }
};

window.saveAdminConfigServicios = async function() {
    const btn = document.getElementById('btn-save-config-servicios');
    const statusEl = document.getElementById('cfg-servicios-status');
    const baseModulos = (window.adminConfigServiciosCache && window.adminConfigServiciosCache.modulos) || [];
    if (baseModulos.length === 0) return;

    const modulos = baseModulos.map((mod) => ({
        id: mod.id,
        nombre: document.getElementById(`cfg-mod-nombre-${mod.id}`)?.value || mod.nombre,
        nombreCorto: mod.nombreCorto,
        activo: Boolean(document.getElementById(`cfg-mod-activo-${mod.id}`)?.checked),
        precioMensualCLP: Number(document.getElementById(`cfg-mod-precio-${mod.id}`)?.value || mod.precioMensualCLP),
        ...(mod.id === 'remuneraciones' ? {
            topeTrabajadores: Number(document.getElementById(`cfg-mod-tope-${mod.id}`)?.value || 3),
            valorTrabajadorAdicionalCLP: Number(document.getElementById(`cfg-mod-extra-${mod.id}`)?.value || 7990)
        } : {}),
        alcance: document.getElementById(`cfg-mod-alcance-${mod.id}`)?.value || mod.alcance
    }));

    const diasCobroPermitidos = Array.from(document.querySelectorAll('.cfg-dia-pago-cb:checked')).map((cb) => Number(cb.value));
    if (diasCobroPermitidos.length === 0) {
        alert('Debes dejar habilitado al menos un día de pago (30, 1 o 5).');
        return;
    }

    const payload = {
        modulos,
        datosPago: {
            metodo: 'Transferencia bancaria',
            titular: document.getElementById('cfg-pago-titular')?.value || '',
            rut: document.getElementById('cfg-pago-rut')?.value || '',
            banco: document.getElementById('cfg-pago-banco')?.value || '',
            tipoCuenta: document.getElementById('cfg-pago-tipo')?.value || '',
            numeroCuenta: document.getElementById('cfg-pago-numero')?.value || '',
            correoComprobante: document.getElementById('cfg-pago-correo')?.value || '',
            diasCobroPermitidos
        },
        politicas: {
            diaLimiteDocumentos: Number(document.getElementById('cfg-pol-dia-docs')?.value || 5),
            textoResponsabilidades: document.getElementById('cfg-pol-texto')?.value || ''
        }
    };

    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Guardando...'; }
    try {
        const res = await fetch(`${API_BASE_URL}/admin/configuracion-servicios`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (!res.ok || !json.success) {
            alert(safeAdminError(json.error, 'No se pudo guardar el catálogo.', res.status));
            return;
        }
        window.adminConfigServiciosCache = json.data;
        if (statusEl) {
            statusEl.style.color = '#4ade80';
            statusEl.textContent = `Guardado correctamente (${new Date().toLocaleTimeString('es-CL')}).`;
        }
    } catch (error) {
        alert(safeAdminError(error, 'Error de conexión al guardar catálogo.'));
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-save"></i> Guardar Catálogo y Pagos'; }
    }
};

function switchClientTab(tabName) {
    // 1. Ocultar todos los contenidos de las pestañas
    const allContents = document.querySelectorAll('.client-tab-content');
    allContents.forEach(el => el.style.display = 'none');
    
    // 2. Quitar clase active y resetear estilos de todas las pestañas (pills)
    const allPills = document.querySelectorAll('.tab-pill');
    allPills.forEach(pill => {
        pill.classList.remove('active');
        // Estilo inactivo
        pill.style.background = 'rgba(255, 255, 255, 0.05)';
        pill.style.borderColor = 'transparent';
        pill.style.color = '#888';
    });
    
    // 3. Mostrar el contenido seleccionado
    const activeContent = document.getElementById(`tab-content-${tabName}`);
    if (activeContent) {
        activeContent.style.display = 'block';
    }
    
    // 4. Aplicar clase active y estilo a la pestaña seleccionada
    // Buscamos la pestaña cuyo onclick tenga el nombre de la tab
    const activePill = Array.from(allPills).find(p => p.getAttribute('onclick').includes(`switchClientTab('${tabName}')`));
    if (activePill) {
        activePill.classList.add('active');
        if(tabName === 'tesoreria') {
            activePill.style.background = 'rgba(184, 134, 11, 0.15)';
            activePill.style.borderColor = 'rgba(184, 134, 11, 0.4)';
            activePill.style.color = '#daa520'; // Dorado
        } else {
            // Estilo por defecto para tab activa si no es tesorería (podría ser verde)
            activePill.style.background = 'rgba(2,186,156, 0.15)';
            activePill.style.borderColor = 'rgba(2,186,156, 0.4)';
            activePill.style.color = 'var(--color-primary)';
        }
    }
    
    // Si estamos abriendo remuneraciones, cargar los trabajadores del cliente
    if (tabName === 'remuneraciones') {
        loadClientWorkers(currentClientRut);
    }
}

function switchRcvTab(subTab) {
    const ventasContent = document.getElementById('rcv-ventas-content');
    const comprasContent = document.getElementById('rcv-compras-content');
    const pills = document.querySelectorAll('.rcv-tab-btn');

    pills.forEach(pill => {
        pill.classList.remove('active');
        pill.style.background = 'rgba(255, 255, 255, 0.05)';
        pill.style.borderColor = 'transparent';
        pill.style.color = '#888';
    });

    if (subTab === 'ventas') {
        ventasContent.style.display = 'block';
        comprasContent.style.display = 'none';
        const activePill = document.querySelector('.rcv-tab-btn[onclick="switchRcvTab(\'ventas\')"]');
        if(activePill) {
            activePill.style.background = 'rgba(156,2,186, 0.15)';
            activePill.style.borderColor = 'rgba(156,2,186, 0.4)';
            activePill.style.color = '#c432f5';
        }
    } else {
        ventasContent.style.display = 'none';
        comprasContent.style.display = 'block';
        const activePill = document.querySelector('.rcv-tab-btn[onclick="switchRcvTab(\'compras\')"]');
        if(activePill) {
            activePill.style.background = 'rgba(255,193,7, 0.15)';
            activePill.style.borderColor = 'rgba(255,193,7, 0.4)';
            activePill.style.color = '#ffc107';
        }
    }
}

// 3. CARGAR DASHBOARD DEL CLIENTE (MAESTRO)
async function loadClientDashboard() {
    const tbody = document.getElementById('table-admin-detail-body');
    if(!tbody) return;

    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">Cargando datos contables...</td></tr>';
    
    document.getElementById('admin-kpi-conciliado').innerText = '...';
    document.getElementById('admin-kpi-cargos').innerText = '...';
    document.getElementById('admin-kpi-abonos').innerText = '...';

    try {
        const response = await fetch(`${API_BASE_URL}/get-maestro`);
        const result = await response.json();

        if (result.success && result.data) {
            // Filtrar solo los datos de este RUT
            adminDataCache = result.data.filter(row => row.RUT_EMPRESA == currentClientRut);
            calculateAdminKPIs();
            renderAdminDashboardTable();
        } else {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">No hay datos para este cliente.</td></tr>';
        }

        // Cargar cartolas y posibles matches
        await loadReconciliationData();

    } catch (error) {
        console.error(error);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #ff6b6b;">Error de conexión con el servidor.</td></tr>';
    }
}

async function loadReconciliationData() {
    const tbody = document.getElementById('table-reconciliation-body');
    if (!tbody) return;

    try {
        const response = await fetch(`/api/movimientos-cartola?rutCliente=${currentClientRut}`);
        const result = await response.json();
        
        if (result.success) {
            const movimientos = result.movimientos || [];
            const facturas = result.facturas || [];

            const conciliadosCount = movimientos.filter(m => m.conciliado === true || String(m.conciliado) === 'true').length;
            const pendientesCount = movimientos.length - conciliadosCount;
            const elTotal = document.getElementById('tesoreria-kpi-total');
            const elConc = document.getElementById('tesoreria-kpi-conciliados');
            const elPend = document.getElementById('tesoreria-kpi-pendientes');
            if (elTotal) elTotal.textContent = String(movimientos.length);
            if (elConc) elConc.textContent = String(conciliadosCount);
            if (elPend) elPend.textContent = String(pendientesCount);
            
            // Filtrar solo los NO conciliados
            const sinConciliar = movimientos.filter(m => !m.conciliado).sort((a,b) => new Date(a.fecha) - new Date(b.fecha));
            
            if (sinConciliar.length === 0) {
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #888;">No hay movimientos bancarios pendientes de conciliar.</td></tr>';
                return;
            }

            tbody.replaceChildren();
            sinConciliar.forEach(mov => {
                const tr = document.createElement('tr');

                const tdFecha = document.createElement('td');
                tdFecha.style.color = '#aaa';
                tdFecha.textContent = mov.fecha || '-';
                tr.appendChild(tdFecha);

                const tdGlosa = document.createElement('td');
                tdGlosa.style.cssText = 'color: white; font-weight: 500;';
                tdGlosa.textContent = mov.glosaBanco || '-';
                tr.appendChild(tdGlosa);

                const tdMonto = document.createElement('td');
                tdMonto.style.cssText = 'color: white; text-align: right; font-weight: 600;';
                tdMonto.textContent = `$${Number(mov.monto).toLocaleString('es-CL')}`;
                tr.appendChild(tdMonto);

                const tdMatch = document.createElement('td');
                const tdActions = document.createElement('td');
                tdActions.style.textAlign = 'right';

                const factura = mov.posibleMatch && mov.posibleMatch.facturaId
                    ? facturas.find(f => f.id === mov.posibleMatch.facturaId)
                    : null;

                if (factura) {
                    const icon = mov.posibleMatch.confianza === 'alta' ? '🔥' : '🤔';
                    const color = mov.posibleMatch.confianza === 'alta' ? '#4ade80' : '#ffc107';
                    const badge = document.createElement('span');
                    badge.className = 'badge';
                    badge.style.cssText = `background: rgba(255,255,255,0.05); color: ${color}; border: 1px solid ${color};`;
                    badge.textContent = `${icon} Match IA: ${factura.tipo || 'Fac'} N°${factura.folio || ''}`;
                    tdMatch.appendChild(badge);

                    const btnConfirm = document.createElement('button');
                    btnConfirm.type = 'button';
                    btnConfirm.className = 'btn btn-sm btn-success';
                    btnConfirm.title = 'Confirmar';
                    btnConfirm.innerHTML = '<i class="fas fa-check"></i>';
                    btnConfirm.addEventListener('click', () => confirmMatch(mov.id, factura.id, 'confirm'));

                    const btnReject = document.createElement('button');
                    btnReject.type = 'button';
                    btnReject.className = 'btn btn-sm btn-danger';
                    btnReject.title = 'Rechazar';
                    btnReject.innerHTML = '<i class="fas fa-times"></i>';
                    btnReject.addEventListener('click', () => confirmMatch(mov.id, factura.id, 'reject'));

                    tdActions.appendChild(btnConfirm);
                    tdActions.appendChild(document.createTextNode(' '));
                    tdActions.appendChild(btnReject);
                } else {
                    const badge = document.createElement('span');
                    badge.className = 'badge';
                    badge.style.cssText = 'background: transparent; border: 1px solid #555; color: #888;';
                    badge.textContent = 'Sin match';
                    tdMatch.appendChild(badge);
                    tdActions.textContent = '-';
                }

                tr.appendChild(tdMatch);
                tr.appendChild(tdActions);
                tbody.appendChild(tr);
            });
        }
    } catch (e) {
        console.error("Error al cargar movimientos:", e);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color: #ff6b6b;">Error de conexión</td></tr>';
    }
}

async function confirmMatch(movimientoId, facturaId, action) {
    if (!confirm(action === 'confirm' ? '¿Confirmar este match?' : '¿Rechazar esta sugerencia?')) return;
    
    try {
        const response = await fetch('/api/confirm-reconciliation', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rutEmpresa: currentClientRut, movimientoId, facturaId, action })
        });
        const result = await response.json();
        
        if (result.success) {
            alert(action === 'confirm' ? '¡Match confirmado y conciliado!' : 'Sugerencia rechazada.');
            await loadReconciliationData();
            await loadClientDashboard(); // Refresh overall KPI if needed
        } else {
            alert(safeAdminError(result.error, 'No se pudo guardar el resultado.', response.status));
        }
    } catch (e) {
        console.error('Error guardando match:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'match_error');
        alert(safeAdminError(e, 'Error de red.'));
    }
}

async function loadInvoicesData() {
    const tbodyVentas = document.getElementById('table-ventas-body');
    const tbodyCompras = document.getElementById('table-compras-body');
    if (!tbodyVentas || !tbodyCompras || !currentClientRut) return;

    tbodyVentas.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px; color: #888;">Cargando ventas...</td></tr>';
    tbodyCompras.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px; color: #888;">Cargando compras...</td></tr>';

    try {
        // Aprovechamos el endpoint que ya trae facturas
        const response = await fetch(`${API_BASE_URL}/movimientos-cartola?rutCliente=${currentClientRut}`);
        const result = await response.json();
        
        if (result.success) {
            const facturas = result.facturas || [];
            
            const ventas = facturas.filter(f => {
                const tipo = String(f.tipo || f.TIPO || '').toLowerCase();
                return tipo === 'venta';
            });
            const compras = facturas.filter(f => {
                const tipo = String(f.tipo || f.TIPO || '').toLowerCase();
                return tipo === 'compra';
            });

            const renderTable = (tbody, list) => {
                if (list.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px; color: #888;">No hay registros.</td></tr>';
                    return;
                }
                tbody.replaceChildren();
                list.forEach(f => {
                    const tr = document.createElement('tr');
                    const folioStr = String(f.folio || f.FOLIO || '-');
                    const contraparteStr = String(f.nombre || f.razonSocial || f.RAZON_SOCIAL || f.razon_social || f.razon_social_contraparte || 'Desconocido');
                    const totalNum = Number(f.total || f.TOTAL || f.monto_total || f.MONTO_TOTAL || 0);
                    const estadoStr = String(f.ESTADO || f.estado || 'PENDIENTE');
                    const colorEstado = estadoStr === 'CONCILIADO' ? '#4ade80' : '#ffc107';

                    const tdFolio = document.createElement('td');
                    tdFolio.style.cssText = 'color: white; font-weight: 500;';
                    tdFolio.textContent = folioStr;

                    const tdContraparte = document.createElement('td');
                    tdContraparte.style.color = 'white';
                    tdContraparte.textContent = contraparteStr;

                    const tdTotal = document.createElement('td');
                    tdTotal.style.cssText = 'color: white; text-align: right; font-weight: 600;';
                    tdTotal.textContent = `$${totalNum.toLocaleString('es-CL')}`;

                    const tdEstado = document.createElement('td');
                    const badge = document.createElement('span');
                    badge.className = 'badge';
                    badge.style.cssText = `background: rgba(255,255,255,0.05); color: ${colorEstado}; border: 1px solid ${colorEstado};`;
                    badge.textContent = estadoStr;
                    tdEstado.appendChild(badge);

                    tr.appendChild(tdFolio);
                    tr.appendChild(tdContraparte);
                    tr.appendChild(tdTotal);
                    tr.appendChild(tdEstado);
                    tbody.appendChild(tr);
                });
            };

            renderTable(tbodyVentas, ventas);
            renderTable(tbodyCompras, compras);
        }
    } catch(e) {
        console.error(e);
        tbodyVentas.innerHTML = '<tr><td colspan="4" style="text-align:center; color: #ff6b6b;">Error de red</td></tr>';
        tbodyCompras.innerHTML = '<tr><td colspan="4" style="text-align:center; color: #ff6b6b;">Error de red</td></tr>';
    }
}

async function loadContabilidadData() {
    const tbody = document.getElementById('table-contabilidad-body');
    if (!tbody || !currentClientRut) return;

    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #888;">Cargando registros contables...</td></tr>';

    try {
        const response = await fetch(`${API_BASE_URL}/movimientos-cartola?rutCliente=${currentClientRut}`);
        const result = await response.json();
        
        if (result.success) {
            const movimientos = result.movimientos || [];
            
            // Queremos los movimientos que ya están conciliados (factura) o clasificados manualmente
            const procesados = movimientos.filter(m => m.conciliado || m.clasificacionManual);
            
            if (procesados.length === 0) {
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #888;">No hay registros contables aún. Clasifica movimientos en Tesorería.</td></tr>';
                return;
            }

            tbody.replaceChildren();
            procesados.forEach(m => {
                const tr = document.createElement('tr');

                const tdFecha = document.createElement('td');
                tdFecha.style.color = '#aaa';
                tdFecha.textContent = m.fecha || '-';

                const tdGlosa = document.createElement('td');
                tdGlosa.style.cssText = 'color: white; font-weight: 500;';
                tdGlosa.textContent = m.glosaBanco || '-';

                const tdClasif = document.createElement('td');
                if (m.conciliado && m.facturaConciliadaId) {
                    const span = document.createElement('span');
                    span.style.color = '#4ade80';
                    span.textContent = `Cruce Factura (${m.facturaConciliadaId})`;
                    tdClasif.appendChild(span);
                } else if (m.clasificacionManual) {
                    const span = document.createElement('span');
                    span.style.color = '#c432f5';
                    span.textContent = `Manual: ${m.clasificacionManual}`;
                    tdClasif.appendChild(span);
                }

                // Determinar si es Cargo (egreso) o Abono (ingreso)
                const esAbono = m.cargosAbonos === 'ABONO' || Number(m.monto) > 0;
                const cargoStr = esAbono ? '-' : `$${Math.abs(Number(m.monto)).toLocaleString('es-CL')}`;
                const abonoStr = esAbono ? `$${Math.abs(Number(m.monto)).toLocaleString('es-CL')}` : '-';

                const tdCargo = document.createElement('td');
                tdCargo.style.cssText = 'color: #ff6b6b; text-align: right;';
                tdCargo.textContent = cargoStr;

                const tdAbono = document.createElement('td');
                tdAbono.style.cssText = 'color: #4ade80; text-align: right;';
                tdAbono.textContent = abonoStr;

                tr.appendChild(tdFecha);
                tr.appendChild(tdGlosa);
                tr.appendChild(tdClasif);
                tr.appendChild(tdCargo);
                tr.appendChild(tdAbono);
                tbody.appendChild(tr);
            });
        } else {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color: #ff6b6b;">Error al cargar datos.</td></tr>';
        }
    } catch(e) {
        console.error(e);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color: #ff6b6b;">Error de red</td></tr>';
    }
}

// 4. CARGAR TRABAJADORES DEL CLIENTE
async function loadClientWorkers(rutCliente) {
    const tbody = document.getElementById('table-client-nomina-body');
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 20px;">⏳ Cargando trabajadores...</td></tr>`;

    try {
        const response = await fetch(`${API_BASE_URL}/remuneraciones/trabajadores`);
        const result = await response.json();

        if (!result.success || !result.data || result.data.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 20px; color: #888; font-style: italic;">No hay trabajadores registrados.</td></tr>`;
            document.getElementById('badge-remuneraciones').innerText = '0';
            return;
        }

        // Filtrar los trabajadores del cliente actual
        const trabajadoresDelCliente = result.data.filter(t => t.rutEmpresa === rutCliente || t.clienteId === rutCliente);

        if (trabajadoresDelCliente.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 20px; color: #888; font-style: italic;">No hay trabajadores registrados.</td></tr>`;
            document.getElementById('badge-remuneraciones').innerText = '0';
            return;
        }

        // Update the badge count if there is one (we don't know the exact ID but maybe we can update the pill)
        
        tbody.replaceChildren();
        trabajadoresDelCliente.forEach(t => {
            const nombre = `${t.NOMBRES || ''} ${t.APELLIDO_PATERNO || ''}`.trim() || '-';
            const sueldo = t.SUELDO_BASE ? '$' + Number(t.SUELDO_BASE).toLocaleString('es-CL') : '-';
            const tr = document.createElement('tr');

            const tdId = document.createElement('td');
            tdId.style.cssText = 'font-size:13px; font-weight: 600;';
            tdId.textContent = t.id || '-';

            const tdNombre = document.createElement('td');
            tdNombre.style.fontWeight = '600';
            tdNombre.textContent = nombre;

            const tdContrato = document.createElement('td');
            tdContrato.textContent = t.TIPO_CONTRATO || 'INDEFINIDO';

            const tdSueldo = document.createElement('td');
            tdSueldo.textContent = sueldo;

            const tdPrev = document.createElement('td');
            const badge = document.createElement('span');
            badge.className = 'badge';
            badge.style.cssText = 'background: rgba(52, 152, 219, 0.15); color: #3498db; border: 1px solid rgba(52, 152, 219, 0.3);';
            badge.textContent = `${t.AFP || '-'} / ${t.SALUD || '-'}`;
            tdPrev.appendChild(badge);

            const tdAction = document.createElement('td');
            const btnFicha = document.createElement('button');
            btnFicha.type = 'button';
            btnFicha.className = 'btn btn-primary';
            btnFicha.style.cssText = 'background: rgba(255,255,255,0.05); color: #ccc; border: 1px solid rgba(255,255,255,0.1); padding: 4px 10px; font-size: 12px; border-radius: 6px;';
            btnFicha.textContent = 'Ver ficha';
            tdAction.appendChild(btnFicha);

            tr.appendChild(tdId);
            tr.appendChild(tdNombre);
            tr.appendChild(tdContrato);
            tr.appendChild(tdSueldo);
            tr.appendChild(tdPrev);
            tr.appendChild(tdAction);
            tbody.appendChild(tr);
        });

    } catch (error) {
        console.error('Error cargando trabajadores del cliente:', error);
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 20px; color: #ff6b6b;">Error al cargar trabajadores</td></tr>`;
    }
}

function calculateAdminKPIs() {
    let kpiConciliado = 0;
    let kpiCargosNoJustificados = 0;
    let kpiAbonosNoIdentificados = 0;

    adminDataCache.forEach(row => {
        const estado = String(row.ESTADO || '').trim().toUpperCase();
        const monto = Number(row.MONTO) || 0;
        const origen = String(row.ORIGEN || '').trim().toUpperCase();

        if (estado === 'CONCILIADO' || estado === 'GASTO_BANCARIO_AUTOMATICO') {
            if(origen === 'BANCO') {
                kpiConciliado += monto;
            }
        } 
        else {
            if (monto < 0) {
                kpiCargosNoJustificados += Math.abs(monto);
            } else if (monto > 0) {
                kpiAbonosNoIdentificados += monto;
            }
        }
    });

    document.getElementById('admin-kpi-conciliado').innerText = formatearMoneda(Math.abs(kpiConciliado));
    document.getElementById('admin-kpi-cargos').innerText = formatearMoneda(kpiCargosNoJustificados);
    document.getElementById('admin-kpi-abonos').innerText = formatearMoneda(kpiAbonosNoIdentificados);
}

function renderAdminDashboardTable() {
    const tbody = document.getElementById('table-admin-detail-body');
    if(!tbody) return;

    let rowsHtml = '';
    
    adminDataCache.forEach(row => {
        const estado = String(row.ESTADO || '').trim().toUpperCase();
        const origen = String(row.ORIGEN || '').trim().toUpperCase();
        const monto = Number(row.MONTO) || 0;
        const colorMonto = monto < 0 ? '#ff6b6b' : '#4ade80';

        let debeMostrar = false;

        if (currentAdminTab === 'pendientes') {
            if (estado !== 'CONCILIADO' && estado !== 'GASTO_BANCARIO_AUTOMATICO') {
                debeMostrar = true;
            }
        } else if (currentAdminTab === 'sistema') {
            if (estado === 'CONCILIADO' && origen === 'SISTEMA') {
                debeMostrar = true;
            }
        } else if (currentAdminTab === 'banco') {
            if ((estado === 'CONCILIADO' || estado === 'GASTO_BANCARIO_AUTOMATICO') && origen === 'BANCO') {
                debeMostrar = true;
            }
        }

        if (debeMostrar) {
            rowsHtml += `
                <tr>
                    <td>${formatearFecha(row.FECHA)}</td>
                    <td style="white-space: normal; max-width: 300px;">${row.DESCRIPCION}</td>
                    <td style="color: ${colorMonto}; font-weight: 600;">${formatearMoneda(monto)}</td>
                    <td><span style="padding: 3px 8px; border-radius: 4px; background: rgba(255,255,255,0.05); font-size: 11px;">${row.ORIGEN}</span></td>
                    <td>${estado.replace(/_/g, ' ')}</td>
                </tr>
            `;
        }
    });

    if (rowsHtml === '') {
        let emptyMsg = currentAdminTab === 'pendientes' 
            ? "¡Todo está conciliado y al día para este cliente! No hay pendientes." 
            : "No hay movimientos para mostrar en esta pestaña.";
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 20px; color: ${currentAdminTab === 'pendientes' ? '#4ade80' : 'var(--color-text-muted)'};">${emptyMsg}</td></tr>`;
    } else {
        tbody.innerHTML = rowsHtml;
    }
}

// ==========================================
// REGISTRO DE COMPRAS Y VENTAS (GLOBAL)
// ==========================================
let globalRcvRut = null;

function switchGlobalRcvTab(subTab) {
    const ventasContent = document.getElementById('global-rcv-ventas-content');
    const comprasContent = document.getElementById('global-rcv-compras-content');
    const conciliacionContent = document.getElementById('global-rcv-conciliacion-content');
    const pills = document.querySelectorAll('.global-rcv-tab-btn');

    pills.forEach(pill => {
        pill.classList.remove('active');
        pill.style.background = 'rgba(255, 255, 255, 0.05)';
        pill.style.borderColor = 'transparent';
        pill.style.color = '#888';
    });

    ventasContent.style.display = 'none';
    comprasContent.style.display = 'none';
    if (conciliacionContent) conciliacionContent.style.display = 'none';

    if (subTab === 'ventas') {
        ventasContent.style.display = 'block';
        const activePill = document.querySelector('.global-rcv-tab-btn[onclick="switchGlobalRcvTab(\'ventas\')"]');
        if(activePill) {
            activePill.style.background = 'rgba(156,2,186, 0.15)';
            activePill.style.borderColor = 'rgba(156,2,186, 0.4)';
            activePill.style.color = '#c432f5';
        }
    } else if (subTab === 'compras') {
        comprasContent.style.display = 'block';
        const activePill = document.querySelector('.global-rcv-tab-btn[onclick="switchGlobalRcvTab(\'compras\')"]');
        if(activePill) {
            activePill.style.background = 'rgba(255,193,7, 0.15)';
            activePill.style.borderColor = 'rgba(255,193,7, 0.4)';
            activePill.style.color = '#ffc107';
        }
    } else if (subTab === 'conciliacion') {
        if (conciliacionContent) conciliacionContent.style.display = 'block';
        const activePill = document.querySelector('.global-rcv-tab-btn[onclick="switchGlobalRcvTab(\'conciliacion\')"]');
        if(activePill) {
            activePill.style.background = 'rgba(59,130,246, 0.15)';
            activePill.style.borderColor = 'rgba(59,130,246, 0.4)';
            activePill.style.color = '#3b82f6';
        }
    }
}

async function loadGlobalInvoicesData() {
    const rutInput = document.getElementById('admin-rcv-rut').value;
    if (!rutInput) {
        document.getElementById('global-rcv-content').style.display = 'none';
        return;
    }
    globalRcvRut = rutInput;
    document.getElementById('global-rcv-content').style.display = 'block';
    
    // Setup column filters
    const setupFilters = (tableId, filterClass) => {
        const inputs = document.querySelectorAll(`.${filterClass}`);
        inputs.forEach(input => {
            input.addEventListener('keyup', () => {
                const tbody = document.getElementById(tableId);
                if (!tbody) return;
                const trs = tbody.getElementsByTagName('tr');
                
                // Get all filter values
                const filters = Array.from(inputs).map(inp => ({
                    col: parseInt(inp.getAttribute('data-col')),
                    val: inp.value.toLowerCase()
                }));

                for (let i = 0; i < trs.length; i++) {
                    const td = trs[i].getElementsByTagName('td');
                    if (td.length > 0 && td[0].colSpan === 1) { // Skip "Cargando"
                        let show = true;
                        filters.forEach(f => {
                            if (f.val && td[f.col]) {
                                if (!td[f.col].innerText.toLowerCase().includes(f.val)) {
                                    show = false;
                                }
                            }
                        });
                        trs[i].style.display = show ? '' : 'none';
                    }
                }
            });
        });
    };

    setTimeout(() => {
        setupFilters('global-table-ventas-body', 'col-filter');
        setupFilters('global-table-compras-body', 'col-filter-compra');
    }, 500);

    const tbodyVentas = document.getElementById('global-table-ventas-body');
    const tbodyCompras = document.getElementById('global-table-compras-body');

    tbodyVentas.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #888;">Cargando ventas...</td></tr>';
    tbodyCompras.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #888;">Cargando compras...</td></tr>';

    try {
        const response = await fetch(`${API_BASE_URL}/movimientos-cartola?rutCliente=${globalRcvRut}`);
        const result = await response.json();
        
        if (result.success) {
            const facturas = result.facturas || [];
            const ventas = facturas.filter(f => String(f.tipo || f.TIPO || f.tipoRegistro || f.tipoReg || '').toLowerCase() === 'venta');
            const compras = facturas.filter(f => String(f.tipo || f.TIPO || f.tipoRegistro || f.tipoReg || '').toLowerCase() === 'compra');

            const renderTable = (tbody, list) => {
                if (list.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #888;">No hay registros.</td></tr>';
                    return;
                }
                tbody.innerHTML = '';
                list.forEach(f => {
                    const tr = document.createElement('tr');
                    
                    let tipoDteTexto = `Tipo ${f.tipoDoc || f.TIPO_DOC || '-'}`;
                    const t = String(f.tipoDoc || f.TIPO_DOC || '');
                    if (t === '33') tipoDteTexto = 'Factura Electrónica';
                    else if (t === '39') tipoDteTexto = 'Boleta Electrónica';
                    else if (t === '61') tipoDteTexto = 'Nota de Crédito';
                    else if (t === '56') tipoDteTexto = 'Nota de Débito';
                    else if (t === '43') tipoDteTexto = 'Liquidación Factura';
                    
                    const folioStr = f.folio || f.FOLIO || '-';
                    const contraparteStr = f.nombre || f.razonSocial || f.RAZON_SOCIAL || f.razon_social || f.razon_social_contraparte || 'Desconocido';
                    const totalNum = Number(f.total || f.TOTAL || f.monto_total || f.MONTO_TOTAL || 0);
                    const estadoStr = f.estado || f.ESTADO || 'Vigente';
                    const colorEstado = estadoStr.toUpperCase() === 'CONCILIADO' ? '#4ade80' : 
                                        (estadoStr.toUpperCase() === 'ANULADA' ? '#ef4444' : '#ffc107');
                    
                    tr.innerHTML = `
                        <td style="color: #aaa;">${tipoDteTexto}</td>
                        <td style="color: white; font-weight: 500;">${folioStr}</td>
                        <td style="color: white;">${contraparteStr}</td>
                        <td style="color: white; text-align: right; font-weight: 600;">$${totalNum.toLocaleString('es-CL')}</td>
                        <td><span class="badge" style="background: rgba(255,255,255,0.05); color: ${colorEstado}; border: 1px solid ${colorEstado};">${estadoStr}</span></td>
                    `;
                    tbody.appendChild(tr);
                });
            };

            renderTable(tbodyVentas, ventas);
            renderTable(tbodyCompras, compras);
        }
    } catch(e) {
        console.error(e);
        tbodyVentas.innerHTML = '<tr><td colspan="4" style="text-align:center; color: #ff6b6b;">Error de red</td></tr>';
        tbodyCompras.innerHTML = '<tr><td colspan="4" style="text-align:center; color: #ff6b6b;">Error de red</td></tr>';
    }
}

function openManualDteModal(tipo) {
    if (!globalRcvRut) return alert("Primero selecciona un cliente.");
    document.getElementById('modal-manual-dte').style.display = 'flex';
    document.getElementById('man-tipo-reg').value = tipo;
    
    document.getElementById('man-fecha').value = '';
    document.getElementById('man-periodo').value = '';
    document.getElementById('man-folio').value = '';
    document.getElementById('man-rut').value = '';
    document.getElementById('man-razon').value = '';
    document.getElementById('man-neto').value = '';
    document.getElementById('man-iva').value = '';
    document.getElementById('man-total').value = '';
    document.getElementById('man-estado').value = 'Vigente';
    document.getElementById('man-tipo-doc').value = '33';
}

function validarRutInput(el) {
    let valor = el.value.replace(/[^0-9kK]/g, '');
    if (valor.length > 1) {
        valor = valor.slice(0, -1) + '-' + valor.slice(-1);
    }
    el.value = valor.toUpperCase();
}

async function guardarDteManualDirecto() {
    if (!globalRcvRut) return alert("Primero selecciona un cliente.");
    
    const factura = {
        tipoRegistro: document.getElementById('man-tipo-reg').value.toLowerCase(),
        tipoDoc: document.getElementById('man-tipo-doc').value,
        fecha: document.getElementById('man-fecha').value,
        periodo: document.getElementById('man-periodo').value,
        folio: document.getElementById('man-folio').value,
        rut: document.getElementById('man-rut').value,
        razonSocial: document.getElementById('man-razon').value,
        neto: parseInt(document.getElementById('man-neto').value) || 0,
        iva: parseInt(document.getElementById('man-iva').value) || 0,
        total: parseInt(document.getElementById('man-total').value) || 0,
        estado: document.getElementById('man-estado').value,
        tratamientoIva: document.getElementById('man-tratamiento-iva')?.value || 'credito_fiscal',
        facturaReferenciaFolio: document.getElementById('man-ref-folio')?.value.trim() || ''
    };

    if (!factura.fecha || !factura.folio || !factura.rut || !factura.total || !factura.periodo) {
        return alert("Por favor complete todos los campos obligatorios (Fecha, Período, Folio, RUT, Total).");
    }

    try {
        const response = await fetch(`${API_BASE_URL}/facturas/manual`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ rutEmpresa: globalRcvRut, factura })
        });
        const result = await response.json();
        if (result.success) {
            alert(result.message || "DTE registrado y contabilizado.");
            document.getElementById('modal-manual-dte').style.display = 'none';
            loadGlobalInvoicesData();
        } else {
            alert(safeAdminError(result.error, 'No se pudo registrar el DTE.', response.status));
        }
    } catch (e) {
        console.error('Error registrando DTE:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'dte_error');
        alert(safeAdminError(e, 'Error de red.'));
    }
}

async function importarCsvSII(event, tipoRegistro) {
    if (!globalRcvRut) {
        alert("Primero selecciona un cliente.");
        event.target.value = '';
        return;
    }
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async function(e) {
        const text = e.target.result;
        const lines = text.split('\n').filter(l => l.trim() !== '');
        if (lines.length === 0) return;

        const sep = lines[0].includes(';') ? ';' : ',';
        const headers = lines[0].split(sep).map(h => h.replace(/^"|"$/g, '').trim().toLowerCase());
        
        console.log("--- DEBUG CSV IMPORT ---");
        console.log("Líneas 1-3:", lines.slice(0, 3));
        console.log("Separador detectado:", sep);
        console.log("Headers normalizados:", headers);

        const facturas = [];
        let errores = 0;
        let firstObjLogged = false;

        const getIdx = (keywords) => headers.findIndex(h => keywords.some(k => h.includes(k)));
        const idxTipo = getIdx(['tipo doc', 'tipo']);
        const idxFolio = getIdx(['folio']);
        const idxRut = getIdx(['rut']);
        const idxRazon = getIdx(['nombre', 'razón social', 'razon social']);
        const idxFecha = getIdx(['fecha']);
        const idxNeto = getIdx(['monto neto', 'neto']);
        const idxIva = getIdx(['monto iva', 'iva']);
        const idxTotal = getIdx(['monto total', 'total']);
        const idxEstado = getIdx(['estado']);

        for (let i = 1; i < lines.length; i++) {
            const row = lines[i].split(sep);
            if (row.length < 5) {
                errores++;
                continue;
            }
            
            const clean = row.map(v => v.replace(/^"|"$/g, '').trim());
            
            const tipoDocStr = idxTipo !== -1 ? clean[idxTipo] : "";
            let tipoDoc = "33";
            if (tipoDocStr.includes('39')) tipoDoc = '39';
            if (tipoDocStr.includes('61')) tipoDoc = '61';
            if (tipoDocStr.includes('56')) tipoDoc = '56';
            if (tipoDocStr.includes('43')) tipoDoc = '43';
            if (tipoDocStr.toLowerCase().includes('honorario') || tipoDocStr.toLowerCase().includes('bh')) tipoDoc = 'BH';

            const folio = idxFolio !== -1 ? clean[idxFolio] : "";
            const fechaRaw = idxFecha !== -1 ? clean[idxFecha] : "";
            const fechaParts = fechaRaw.split('-');
            let fecha = fechaRaw;
            let periodo = '2024-01';
            
            if (fechaParts.length === 3) {
                if (fechaParts[0].length === 4) {
                    fecha = fechaRaw;
                    periodo = `${fechaParts[0]}-${fechaParts[1]}`;
                } else {
                    fecha = `${fechaParts[2]}-${fechaParts[1]}-${fechaParts[0]}`;
                    periodo = `${fechaParts[2]}-${fechaParts[1]}`;
                }
            }

            let rut = idxRut !== -1 ? clean[idxRut].replace(/\./g, '').trim().toUpperCase() : "";
            if (rut && !rut.includes('-')) {
                rut = rut.slice(0, -1) + '-' + rut.slice(-1);
            }

            const razonSocial = idxRazon !== -1 ? clean[idxRazon] : "";
            const neto = idxNeto !== -1 ? parseInt(clean[idxNeto]) || 0 : 0;
            const iva = idxIva !== -1 ? parseInt(clean[idxIva]) || 0 : 0;
            const total = idxTotal !== -1 ? parseInt(clean[idxTotal]) || 0 : 0;
            
            let estado = 'Vigente';
            if (idxEstado !== -1 && clean[idxEstado]) {
                const estRaw = clean[idxEstado].toLowerCase();
                if (estRaw.includes('anulada') || estRaw.includes('anulado')) {
                    estado = 'Anulada';
                } else if (estRaw !== '') {
                    // Title case the status if not standard
                    estado = estRaw.charAt(0).toUpperCase() + estRaw.slice(1);
                }
            }

            if (folio && rut && total) {
                const obj = {
                    tipoRegistro: tipoRegistro,
                    tipoDoc,
                    folio,
                    fecha,
                    periodo,
                    rut,
                    razonSocial,
                    neto,
                    iva,
                    total,
                    estado
                };
                facturas.push(obj);

                if (!firstObjLogged) {
                    console.log("Primer objeto construido:", obj);
                    firstObjLogged = true;
                }
            } else {
                errores++;
            }
        }

        if (facturas.length === 0) {
            alert("No se encontraron DTEs válidos en el CSV. Revisa la consola para más detalles.");
            return;
        }

        try {
            const response = await fetch(`${API_BASE_URL}/facturas/importar`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
                body: JSON.stringify({ rutEmpresa: globalRcvRut, facturas })
            });
            const result = await response.json();
            if (result.success) {
                alert(`CSV importado: ${result.insertados} importados, ${result.omitidos} ya existían, ${errores} con errores.`);
                loadGlobalInvoicesData();
            } else {
                alert(safeAdminError(result.error, 'No se pudo importar el archivo CSV.', response.status));
            }
        } catch (error) {
            console.error('Error importando CSV:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(error) : 'csv_error');
            alert(safeAdminError(error, 'Error importando CSV.'));
        }
        event.target.value = '';
    };
    reader.readAsText(file, 'UTF-8');
}

async function ejecutarConciliacionSII() {
    if (!globalRcvRut) return alert("Primero selecciona un cliente.");
    
    const periodo = document.getElementById('conciliacion-periodo').value;
    if (!periodo) return alert("Selecciona el período a revisar.");

    const fileInput = document.getElementById('conciliacion-csv');
    const file = fileInput.files[0];
    if (!file) return alert("Selecciona el archivo CSV del SII.");

    const reader = new FileReader();
    reader.onload = async function(e) {
        const text = e.target.result;
        const lines = text.split('\n').filter(l => l.trim() !== '');
        if (lines.length === 0) return;
        
        const sep = lines[0].includes(';') ? ';' : ',';
        const headers = lines[0].split(sep).map(h => h.replace(/^"|"$/g, '').trim().toLowerCase());
        const dtesSii = new Map();
        
        const getIdx = (keywords) => headers.findIndex(h => keywords.some(k => h.includes(k)));
        const idxTipo = getIdx(['tipo doc', 'tipo']);
        const idxFolio = getIdx(['folio']);
        const idxRut = getIdx(['rut']);
        const idxRazon = getIdx(['nombre', 'razón social', 'razon social']);
        const idxTotal = getIdx(['monto total', 'total']);

        for (let i = 1; i < lines.length; i++) {
            const row = lines[i].split(sep);
            if (row.length < 5) continue;
            const clean = row.map(v => v.replace(/^"|"$/g, '').trim());
            
            const tipoDocStr = idxTipo !== -1 ? clean[idxTipo] : "";
            let tipoDoc = "33";
            if (tipoDocStr.includes('39')) tipoDoc = '39';
            if (tipoDocStr.includes('61')) tipoDoc = '61';
            if (tipoDocStr.includes('56')) tipoDoc = '56';
            if (tipoDocStr.includes('43')) tipoDoc = '43';
            if (tipoDocStr.toLowerCase().includes('honorario') || tipoDocStr.toLowerCase().includes('bh')) tipoDoc = 'BH';

            const folio = idxFolio !== -1 ? clean[idxFolio] : "";
            let rut = idxRut !== -1 ? clean[idxRut].replace(/\./g, '').trim().toUpperCase() : "";
            if (rut && !rut.includes('-')) {
                rut = rut.slice(0, -1) + '-' + rut.slice(-1);
            }
            
            const razonSocial = idxRazon !== -1 ? clean[idxRazon] : "";
            const total = idxTotal !== -1 ? parseInt(clean[idxTotal]) || 0 : 0;
            
            if (folio && rut && total) {
                const key = `${folio}_${rut}`;
                dtesSii.set(key, { tipoDoc, folio, rut, razonSocial, total, foundInSystem: false });
            }
        }

        try {
            const response = await fetch(`${API_BASE_URL}/cliente/dte?rut=${globalRcvRut}`);
            const result = await response.json();
            
            if (result.success) {
                const systemDtes = result.facturas.filter(f => f.periodo === periodo);
                
                let faltaSii = 0;
                let faltaSistema = 0;
                let coinciden = 0;
                
                const tableBody = document.getElementById('table-conciliacion-sii-body');
                tableBody.innerHTML = '';
                
                systemDtes.forEach(sysDte => {
                    const key = `${sysDte.folio}_${sysDte.rut}`;
                    if (dtesSii.has(key)) {
                        coinciden++;
                        dtesSii.get(key).foundInSystem = true;
                    } else {
                        faltaSii++;
                        const tr = document.createElement('tr');
                        tr.innerHTML = `
                            <td><span style="color: #f59e0b; font-weight: bold;">En Sistema, falta en SII</span></td>
                            <td>${escapeDocHtml(sysDte.tipoDoc)}</td>
                            <td>${escapeDocHtml(sysDte.folio)}</td>
                            <td>${escapeDocHtml(sysDte.rut)}</td>
                            <td>${escapeDocHtml(sysDte.razonSocial || '-')}</td>
                            <td>$${Number(sysDte.total || 0).toLocaleString()}</td>
                        `;
                        tableBody.appendChild(tr);
                    }
                });

                dtesSii.forEach(siiDte => {
                    if (!siiDte.foundInSystem) {
                        faltaSistema++;
                        const tr = document.createElement('tr');
                        tr.innerHTML = `
                            <td><span style="color: #ef4444; font-weight: bold;">En SII, falta en Sistema</span></td>
                            <td>${escapeDocHtml(siiDte.tipoDoc)}</td>
                            <td>${escapeDocHtml(siiDte.folio)}</td>
                            <td>${escapeDocHtml(siiDte.rut)}</td>
                            <td>${escapeDocHtml(siiDte.razonSocial || '-')}</td>
                            <td>$${Number(siiDte.total || 0).toLocaleString()}</td>
                        `;
                        tableBody.appendChild(tr);
                    }
                });

                document.getElementById('lbl-falta-sistema').innerText = faltaSistema;
                document.getElementById('lbl-falta-sii').innerText = faltaSii;
                document.getElementById('lbl-coinciden').innerText = coinciden;
                
                if (faltaSistema === 0 && faltaSii === 0 && coinciden === 0) {
                    tableBody.innerHTML = '<tr><td colspan="6" style="text-align:center; color: #888;">No hay discrepancias.</td></tr>';
                }
                
                document.getElementById('conciliacion-resultados').style.display = 'block';

            }
        } catch (e) {
            console.error(e);
            alert("Error al cargar facturas del sistema.");
        }
    };
    reader.readAsText(file, 'UTF-8');
}

// ==========================================
// CONTABILIDAD (GLOBAL MODULE)
// ==========================================
let globalContabilidadRut = null;

async function sincronizarDtesAContabilidad() {
    const rutSelect = document.getElementById('admin-contabilidad-rut');
    const rut = (rutSelect && rutSelect.value) || globalContabilidadRut;
    if (!rut) {
        alert('Primero selecciona un cliente en Contabilidad.');
        return;
    }

    const periodoInput = document.getElementById('contabilidad-periodo');
    let periodo = periodoInput && periodoInput.value ? periodoInput.value : '';
    if (!periodo) {
        periodo = new Date().toISOString().slice(0, 7);
        if (periodoInput) periodoInput.value = periodo;
    }

    const btn = document.getElementById('btn-sync-dtes-asientos');
    const originalHtml = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sincronizando...';
    }

    try {
        const response = await fetch(`${API_BASE_URL}/admin/asientos/sincronizar-dtes`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ rutCliente: rut, periodo })
        });
        const rawText = await response.text();
        let result = null;
        try { result = JSON.parse(rawText); } catch (_) {}

        if (!result) {
            alert(response.status === 404
                ? 'El servidor backend no tiene cargado el endpoint de sincronización (HTTP 404). Reinicia el servidor (node legacy/server.js) y vuelve a intentar.'
                : `Error del servidor (HTTP ${response.status}) al sincronizar DTEs.`);
            return;
        }
        if (response.ok && result.success) {
            alert(`Sincronización completada para ${result.periodo || periodo}: ${result.contabilizados} DTE contabilizados, ${result.omitidos} ya tenían asiento (sin duplicar).`);
            await loadGlobalContabilidadData();
        } else {
            alert(safeAdminError(result.error, 'No se pudieron sincronizar los DTEs.', response.status));
        }
    } catch (e) {
        console.error('Error sincronizando DTEs:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'sync_dte_error');
        alert(safeAdminError(e, 'Error de conexión al sincronizar DTEs.'));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = originalHtml;
        }
    }
}

let currentContabilidadAsientos = [];
let currentContabilidadMayor = null;
let currentContabilidadBalance8 = null;
let activeContabilidadTab = 'diario';

window.switchContabilidadTab = function(tabName) {
    const allowedTabs = ['diario', 'mayor', 'balance8'];
    activeContabilidadTab = allowedTabs.includes(tabName) ? tabName : 'diario';
    document.querySelectorAll('[data-conta-tab]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.contaTab === activeContabilidadTab);
    });
    const panels = {
        diario: document.getElementById('conta-tab-diario'),
        mayor: document.getElementById('conta-tab-mayor'),
        balance8: document.getElementById('conta-tab-balance8')
    };
    Object.entries(panels).forEach(([key, panel]) => {
        if (!panel) return;
        const isActive = activeContabilidadTab === key;
        panel.style.display = isActive ? 'block' : 'none';
        panel.classList.toggle('active', isActive);
    });
    if (activeContabilidadTab === 'mayor' && globalContabilidadRut) {
        loadLibroMayorData();
    } else if (activeContabilidadTab === 'balance8' && globalContabilidadRut) {
        loadBalance8ColumnasData();
    }
};

function isAsientoBorrador(asiento) {
    return String(asiento && asiento.estadoAsiento || '').toUpperCase() === 'BORRADOR';
}

function formatAsientoNum(asiento) {
    if (isAsientoBorrador(asiento)) return 'BORRADOR';
    if (asiento && asiento.codigoCorrelativo) return String(asiento.codigoCorrelativo);
    const n = Number(asiento && asiento.numeroCorrelativo);
    if (Number.isInteger(n) && n > 0) {
        const fechaRaw = String((asiento && (asiento.fecha || (asiento.periodo && asiento.periodo.id))) || '');
        const yearMatch = fechaRaw.match(/^(\d{4})/);
        const prefix = yearMatch ? `${yearMatch[1]}-` : '';
        return `${prefix}${String(n).padStart(4, '0')}`;
    }
    return 'S/N';
}

window.regularizarCorrelativosAsientos = async function() {
    const rutCliente = globalContabilidadRut || document.getElementById('admin-contabilidad-rut')?.value || '';
    if (!rutCliente) {
        alert('Selecciona un cliente primero.');
        return;
    }
    if (!confirm('¿Asignar correlativo automático (YYYY-0001) a los asientos contabilizados sin número (S/N) de este cliente?\n\nLos asientos que ya tienen correlativo NO serán modificados.')) {
        return;
    }
    const btn = document.getElementById('btn-regularizar-correlativos');
    const prevHtml = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Numerando...';
    }
    try {
        const res = await fetch(`${API_BASE_URL}/admin/asientos/numerar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ rutCliente, renumerarTodos: false })
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
            alert(safeAdminError(json.error, 'No se pudieron regularizar los correlativos.', res.status));
            return;
        }
        alert(json.message || 'Correlativos regularizados correctamente.');
        await loadGlobalContabilidadData();
        if (typeof loadLibroMayorData === 'function') await loadLibroMayorData();
        if (typeof loadBalance8ColumnasData === 'function') await loadBalance8ColumnasData();
    } catch (err) {
        alert(safeAdminError(err, 'Error de conexión al regularizar correlativos.'));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = prevHtml;
        }
    }
};

async function loadGlobalContabilidadData() {
    const rutInput = document.getElementById('admin-contabilidad-rut').value;
    if (!rutInput) {
        document.getElementById('global-contabilidad-content').style.display = 'none';
        currentContabilidadAsientos = [];
        currentContabilidadMayor = null;
        currentContabilidadBalance8 = null;
        return;
    }
    globalContabilidadRut = rutInput;
    document.getElementById('global-contabilidad-content').style.display = 'block';

    if ((!window.maestroCuentas || window.maestroCuentas.length === 0) && typeof loadMaestroCuentas === 'function') {
        try { await loadMaestroCuentas(); } catch (_) {}
    }

    const tbody = document.getElementById('global-table-contabilidad-body');
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding: 20px; color: #888;">Cargando asientos contables...</td></tr>';

    const periodoInput = document.getElementById('contabilidad-periodo');
    const periodoSeleccionado = periodoInput ? periodoInput.value : '';

    try {
        const asientosUrl = `${API_BASE_URL}/asientos?rutCliente=${encodeURIComponent(globalContabilidadRut)}${periodoSeleccionado ? `&periodo=${encodeURIComponent(periodoSeleccionado)}` : ''}`;
        const asientosResponse = await fetch(asientosUrl);
        const asientosResult = await asientosResponse.json();

        if (!asientosResult.success) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color: #ff6b6b;">Error al cargar los asientos contables.</td></tr>';
            return;
        }

        currentContabilidadAsientos = Array.isArray(asientosResult.data) ? asientosResult.data : [];
        const borradoresCount = currentContabilidadAsientos.filter(isAsientoBorrador).length;
        const contabilizadosCount = currentContabilidadAsientos.length - borradoresCount;
        const sinNumeroCount = currentContabilidadAsientos.filter(a => !isAsientoBorrador(a) && !(Number(a.numeroCorrelativo) > 0)).length;
        const countEl = document.getElementById('contabilidad-asientos-count');
        if (countEl) {
            countEl.textContent = borradoresCount > 0
                ? `${contabilizadosCount} contabilizado${contabilizadosCount === 1 ? '' : 's'} · ${borradoresCount} borrador${borradoresCount === 1 ? '' : 'es'}`
                : `${contabilizadosCount} asiento${contabilizadosCount === 1 ? '' : 's'} contabilizado${contabilizadosCount === 1 ? '' : 's'}`;
        }
        const btnRegCorr = document.getElementById('btn-regularizar-correlativos');
        if (btnRegCorr) {
            if (sinNumeroCount > 0) {
                btnRegCorr.style.display = 'flex';
                btnRegCorr.innerHTML = `<i class="fas fa-hashtag"></i> Regularizar S/N (${sinNumeroCount})`;
            } else {
                btnRegCorr.style.display = 'none';
            }
        }

        if (currentContabilidadAsientos.length === 0) {
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding: 24px; color: #888;">No hay asientos contables en este período. Crea un <strong>Nuevo Asiento Manual</strong>, sincroniza DTEs o concilia movimientos en Tesorería.</td></tr>';
            document.getElementById('contabilidad-total-cargo').innerText = '$0';
            document.getElementById('contabilidad-total-abono').innerText = '$0';
            const diffElem = document.getElementById('contabilidad-diferencia');
            if (diffElem) { diffElem.innerText = 'Cuadrado ($0)'; diffElem.style.color = '#4ade80'; }
        } else {
            tbody.innerHTML = '';
            let totalDebeGlobal = 0;
            let totalHaberGlobal = 0;

            currentContabilidadAsientos.forEach(asiento => {
                const isBorrador = isAsientoBorrador(asiento);
                const movs = Array.isArray(asiento.movimientos) ? asiento.movimientos : [];
                const asientoDebe = Math.round(movs.reduce((s, m) => s + (Number(m.debe) || 0), 0));
                const asientoHaber = Math.round(movs.reduce((s, m) => s + (Number(m.haber) || 0), 0));
                if (!isBorrador) {
                    totalDebeGlobal += asientoDebe;
                    totalHaberGlobal += asientoHaber;
                }

                const cuentasResumen = movs.map(m => {
                    const c = m.cuenta || {};
                    const isDebe = (Number(m.debe) || 0) > 0;
                    const color = isDebe ? '#fca5a5' : '#86efac';
                    const monto = Math.round(isDebe ? Number(m.debe) : Number(m.haber));
                    return `<div style="font-size: 11px; color: #94a3b8; margin-top: 2px;">
                        <span style="color: #60a5fa;">${escapeDocHtml(c.codigo || '')} ${escapeDocHtml(c.nombre || '')}</span>
                        <span style="color: ${color}; margin-left: 6px;">${isDebe ? 'D' : 'H'}: $${monto.toLocaleString('es-CL')}</span>
                    </div>`;
                }).join('');

                const badges = [];
                if (isBorrador) {
                    badges.push('<span class="badge" style="background: rgba(251,191,36,0.18); color: #fbbf24; font-size: 11px;">BORRADOR</span>');
                } else {
                    badges.push(`<span class="badge" style="background: rgba(96,165,250,0.14); color: #93c5fd; font-size: 11px;">${escapeDocHtml(asiento.tipoComprobante || asiento.origen || 'ASIENTO')}</span>`);
                }
                if (asiento.reversado) {
                    const revLabel = asiento.reversoCodigo || (asiento.reversoNumero ? `#${asiento.reversoNumero}` : '');
                    badges.push(`<span class="badge" style="background: rgba(248,113,113,0.16); color: #fca5a5; font-size: 10px; margin-left: 4px;">Reversado (${escapeDocHtml(revLabel)})</span>`);
                }

                const tr = document.createElement('tr');
                tr.style.cursor = 'pointer';
                if (isBorrador) tr.style.opacity = '0.88';
                tr.onclick = (ev) => {
                    if (ev.target && ev.target.closest('button')) return;
                    openVerAsientoModal(asiento.id);
                };

                let actionsHtml = `<button type="button" class="btn-secondary" style="padding: 4px 8px; font-size: 11px; margin-right: 3px;" onclick="openVerAsientoModal('${escapeDocHtml(asiento.id)}')" title="Ver comprobante"><i class="fas fa-eye"></i></button>`;
                if (isBorrador) {
                    actionsHtml += `
                        <button type="button" class="btn-primary" style="padding: 4px 8px; font-size: 11px; margin-right: 3px;" onclick="contabilizarBorradorAsiento('${escapeDocHtml(asiento.id)}')" title="Contabilizar y asignar correlativo inmutable"><i class="fas fa-check-double"></i></button>
                        <button type="button" class="btn-secondary" style="padding: 4px 8px; font-size: 11px; margin-right: 3px;" onclick="openAsientoEditorModal('${escapeDocHtml(asiento.id)}')" title="Editar borrador"><i class="fas fa-edit"></i></button>
                        <button type="button" class="btn-secondary" style="padding: 4px 8px; font-size: 11px; color: #f87171; border-color: rgba(248,113,113,0.35);" onclick="eliminarAsientoContabilidad('${escapeDocHtml(asiento.id)}')" title="Eliminar borrador"><i class="fas fa-trash-alt"></i></button>
                    `;
                } else if (!asiento.reversado) {
                    actionsHtml += `
                        <button type="button" class="btn-secondary" style="padding: 4px 8px; font-size: 11px; margin-right: 3px; color: #38bdf8; border-color: rgba(56,189,248,0.35);" onclick="openReclasificarAsientoModal('${escapeDocHtml(asiento.id)}')" title="Reversar y Reclasificar (inmutable)"><i class="fas fa-exchange-alt"></i></button>
                        <button type="button" class="btn-secondary" style="padding: 4px 8px; font-size: 11px; color: #fbbf24; border-color: rgba(251,191,36,0.35);" onclick="reversarAsientoContabilidad('${escapeDocHtml(asiento.id)}')" title="Reversar asiento"><i class="fas fa-undo"></i></button>
                    `;
                }

                tr.innerHTML = `
                    <td style="font-weight: 700; color: ${isBorrador ? '#fbbf24' : '#2dd4bf'}; white-space: nowrap;">${escapeDocHtml(formatAsientoNum(asiento))}</td>
                    <td style="color: #cbd5e1; white-space: nowrap;">${escapeDocHtml(asiento.fecha || '-')}</td>
                    <td>
                        <div style="color: #fff; font-weight: 600;">${escapeDocHtml(asiento.glosa || '-')}</div>
                        ${cuentasResumen}
                    </td>
                    <td>${badges.join('')}</td>
                    <td style="color: #f87171; text-align: right; font-weight: 600; white-space: nowrap;">$${asientoDebe.toLocaleString('es-CL')}</td>
                    <td style="color: #4ade80; text-align: right; font-weight: 600; white-space: nowrap;">$${asientoHaber.toLocaleString('es-CL')}</td>
                    <td style="text-align: right; white-space: nowrap;">${actionsHtml}</td>
                `;
                tbody.appendChild(tr);
            });

            document.getElementById('contabilidad-total-cargo').innerText = `$${totalDebeGlobal.toLocaleString('es-CL')}`;
            document.getElementById('contabilidad-total-abono').innerText = `$${totalHaberGlobal.toLocaleString('es-CL')}`;
            const diff = Math.round(totalDebeGlobal - totalHaberGlobal);
            const diffElem = document.getElementById('contabilidad-diferencia');
            if (diffElem) {
                diffElem.innerText = diff === 0 ? 'Cuadrado ($0)' : `Diferencia: $${Math.abs(diff).toLocaleString('es-CL')}`;
                diffElem.style.color = diff === 0 ? '#4ade80' : '#ff6b6b';
            }
        }

        if (activeContabilidadTab === 'mayor') {
            await loadLibroMayorData();
        } else if (activeContabilidadTab === 'balance8') {
            await loadBalance8ColumnasData();
        }
    } catch (e) {
        console.error(e);
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color: #ff6b6b;">Error de red al consultar contabilidad.</td></tr>';
    }
}

window.openVerAsientoModal = function(asientoId) {
    const asiento = currentContabilidadAsientos.find(a => a.id === asientoId);
    if (!asiento) return alert('No se encontró el asiento seleccionado.');

    const isBorrador = isAsientoBorrador(asiento);
    const numLabel = formatAsientoNum(asiento);
    document.getElementById('ver-asiento-titulo').innerHTML = `<i class="fas fa-file-invoice" style="color: #2dd4bf; margin-right: 8px;"></i>Comprobante de Asiento ${escapeDocHtml(numLabel)}`;
    document.getElementById('ver-asiento-meta').textContent = `Fecha: ${asiento.fecha || '-'} · Período: ${asiento.periodo?.id || '-'} · Origen: ${asiento.origen || 'ASIENTO'}`;
    document.getElementById('ver-asiento-glosa').textContent = asiento.glosa || '-';

    const badgesEl = document.getElementById('ver-asiento-badges');
    const badgeList = [
        `<span class="badge" style="background: rgba(96,165,250,0.14); color: #93c5fd;">Tipo: ${escapeDocHtml(asiento.tipoComprobante || asiento.origen || 'ASIENTO')}</span>`
    ];
    if (isBorrador) {
        badgeList.push('<span class="badge" style="background: rgba(251,191,36,0.18); color: #fbbf24;">Estado: BORRADOR (no incluido en Libro Mayor)</span>');
    } else if (asiento.reversado) {
        const revLabel = asiento.reversoCodigo || (asiento.reversoNumero ? `#${asiento.reversoNumero}` : '');
        badgeList.push(`<span class="badge" style="background: rgba(248,113,113,0.16); color: #fca5a5;">Reversado por ${escapeDocHtml(revLabel)}</span>`);
    } else {
        badgeList.push('<span class="badge" style="background: rgba(74,222,128,0.15); color: #4ade80;"><i class="fas fa-lock" style="margin-right: 4px;"></i>CONTABILIZADO (Inmutable)</span>');
    }
    badgesEl.innerHTML = badgeList.join('');

    const linesTbody = document.getElementById('ver-asiento-lines');
    linesTbody.innerHTML = '';
    let totD = 0;
    let totH = 0;
    (asiento.movimientos || []).forEach(m => {
        const d = Math.round(Number(m.debe) || 0);
        const h = Math.round(Number(m.haber) || 0);
        totD += d;
        totH += h;
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td style="color: #60a5fa; font-weight: 600;">${escapeDocHtml(m.cuenta?.codigo || '-')}</td>
            <td style="color: #fff;">${escapeDocHtml(m.cuenta?.nombre || '-')}</td>
            <td style="color: #94a3b8; font-size: 12px;">${escapeDocHtml(m.glosa || '')}</td>
            <td style="text-align: right; color: #f87171;">${d > 0 ? '$' + d.toLocaleString('es-CL') : '-'}</td>
            <td style="text-align: right; color: #4ade80;">${h > 0 ? '$' + h.toLocaleString('es-CL') : '-'}</td>
        `;
        linesTbody.appendChild(tr);
    });
    document.getElementById('ver-asiento-total-debe').textContent = `$${totD.toLocaleString('es-CL')}`;
    document.getElementById('ver-asiento-total-haber').textContent = `$${totH.toLocaleString('es-CL')}`;

    const btnPost = document.getElementById('btn-ver-asiento-contabilizar');
    const btnEdit = document.getElementById('btn-ver-asiento-editar');
    const btnDel = document.getElementById('btn-ver-asiento-eliminar');
    const btnRev = document.getElementById('btn-ver-asiento-reversar');
    const btnReclas = document.getElementById('btn-ver-asiento-reclasificar');

    if (btnPost) {
        btnPost.style.display = isBorrador ? 'inline-flex' : 'none';
        btnPost.onclick = () => { closeVerAsientoModal(); contabilizarBorradorAsiento(asiento.id); };
    }
    if (btnEdit) {
        btnEdit.style.display = isBorrador ? 'inline-flex' : 'none';
        btnEdit.onclick = () => { closeVerAsientoModal(); openAsientoEditorModal(asiento.id); };
    }
    if (btnDel) {
        btnDel.style.display = isBorrador ? 'inline-flex' : 'none';
        btnDel.onclick = () => { closeVerAsientoModal(); eliminarAsientoContabilidad(asiento.id); };
    }
    if (btnRev) {
        btnRev.style.display = (!isBorrador && !asiento.reversado) ? 'inline-flex' : 'none';
        btnRev.onclick = () => { closeVerAsientoModal(); reversarAsientoContabilidad(asiento.id); };
    }
    if (btnReclas) {
        btnReclas.style.display = (!isBorrador && !asiento.reversado) ? 'inline-flex' : 'none';
        btnReclas.onclick = () => { closeVerAsientoModal(); openReclasificarAsientoModal(asiento.id); };
    }

    const modal = document.getElementById('modal-ver-asiento');
    if (modal) modal.style.display = 'flex';
};

window.closeVerAsientoModal = function() {
    const modal = document.getElementById('modal-ver-asiento');
    if (modal) modal.style.display = 'none';
};

function buildAsientoAccountOptions(selectedCode = '') {
    const cuentas = (window.maestroCuentas || []).filter(c => c.activa !== false);
    let html = '<option value="">Seleccione cuenta...</option>';
    cuentas.forEach(c => {
        const isSel = selectedCode && String(c.codigo) === String(selectedCode);
        html += `<option value="${escapeDocHtml(c.id)}" data-codigo="${escapeDocHtml(c.codigo || '')}" ${isSel ? 'selected' : ''}>${escapeDocHtml(c.codigo || '')} - ${escapeDocHtml(c.nombre || '')} (${escapeDocHtml(c.tipo || '')})</option>`;
    });
    return html;
}

window.addAsientoEditorLine = function(lineData = null) {
    const tbody = document.getElementById('asiento-editor-lines');
    if (!tbody) return;
    const selectedCode = lineData && lineData.cuenta ? (lineData.cuenta.codigo || '') : '';
    const glosaVal = lineData ? (lineData.glosa || '') : '';
    const debeVal = lineData && Number(lineData.debe) > 0 ? Math.round(Number(lineData.debe)) : '';
    const haberVal = lineData && Number(lineData.haber) > 0 ? Math.round(Number(lineData.haber)) : '';

    const tr = document.createElement('tr');
    tr.className = 'asiento-editor-row';
    tr.innerHTML = `
        <td>
            <select class="form-input asiento-line-cuenta" style="width: 100%; background: rgba(0,0,0,0.45); color: white; padding: 7px; font-size: 12px;" onchange="updateAsientoEditorTotals()">
                ${buildAsientoAccountOptions(selectedCode)}
            </select>
        </td>
        <td>
            <input type="text" class="form-input asiento-line-glosa" style="width: 100%; padding: 7px; font-size: 12px;" value="${escapeDocHtml(glosaVal)}" placeholder="Glosa línea...">
        </td>
        <td>
            <input type="number" min="0" step="1" class="form-input asiento-line-debe" style="width: 100%; padding: 7px; text-align: right; font-size: 12px;" value="${debeVal}" placeholder="0" oninput="if(Number(this.value)>0){this.closest('tr').querySelector('.asiento-line-haber').value='';} updateAsientoEditorTotals()">
        </td>
        <td>
            <input type="number" min="0" step="1" class="form-input asiento-line-haber" style="width: 100%; padding: 7px; text-align: right; font-size: 12px;" value="${haberVal}" placeholder="0" oninput="if(Number(this.value)>0){this.closest('tr').querySelector('.asiento-line-debe').value='';} updateAsientoEditorTotals()">
        </td>
        <td style="text-align: center;">
            <button type="button" class="btn-secondary" style="padding: 5px 8px; font-size: 11px; color: #f87171;" onclick="this.closest('tr').remove(); updateAsientoEditorTotals();" title="Quitar línea"><i class="fas fa-times"></i></button>
        </td>
    `;
    tbody.appendChild(tr);
    updateAsientoEditorTotals();
};

window.updateAsientoEditorTotals = function() {
    const rows = Array.from(document.querySelectorAll('#asiento-editor-lines .asiento-editor-row'));
    let totD = 0;
    let totH = 0;
    let validLines = 0;
    rows.forEach(row => {
        const cuentaId = row.querySelector('.asiento-line-cuenta')?.value || '';
        const d = Math.max(0, Math.round(Number(row.querySelector('.asiento-line-debe')?.value) || 0));
        const h = Math.max(0, Math.round(Number(row.querySelector('.asiento-line-haber')?.value) || 0));
        totD += d;
        totH += h;
        if (cuentaId && ((d > 0 && h === 0) || (h > 0 && d === 0))) validLines++;
    });

    const elD = document.getElementById('editor-total-debe');
    const elH = document.getElementById('editor-total-haber');
    const badge = document.getElementById('editor-cuadratura-badge');
    const btnSave = document.getElementById('btn-guardar-asiento-manual');
    const btnDraft = document.getElementById('btn-guardar-borrador-asiento');

    if (elD) elD.textContent = `$${totD.toLocaleString('es-CL')}`;
    if (elH) elH.textContent = `$${totH.toLocaleString('es-CL')}`;

    const diff = totD - totH;
    const isBalanced = validLines >= 2 && totD > 0 && diff === 0;
    if (badge) {
        if (isBalanced) {
            badge.style.background = 'rgba(74,222,128,0.16)';
            badge.style.color = '#4ade80';
            badge.textContent = '✅ Asiento Cuadrado';
        } else if (totD === 0 && totH === 0) {
            badge.style.background = 'rgba(148,163,184,0.16)';
            badge.style.color = '#cbd5e1';
            badge.textContent = 'Ingresa al menos 2 líneas con cuenta y monto';
        } else {
            badge.style.background = 'rgba(248,113,113,0.16)';
            badge.style.color = '#f87171';
            badge.textContent = `⚠️ Descuadre: $${Math.abs(diff).toLocaleString('es-CL')}`;
        }
    }
    if (btnSave) btnSave.disabled = !isBalanced;
    if (btnDraft) btnDraft.disabled = !isBalanced;
};

window.openAsientoEditorModal = async function(asientoId = null) {
    if (!globalContabilidadRut) return alert('Selecciona un cliente primero.');
    if ((!window.maestroCuentas || window.maestroCuentas.length === 0) && typeof loadMaestroCuentas === 'function') {
        await loadMaestroCuentas();
    }

    const isEdit = Boolean(asientoId);
    const asiento = isEdit ? currentContabilidadAsientos.find(a => a.id === asientoId) : null;
    if (isEdit && !asiento) return alert('No se encontró el asiento seleccionado.');
    if (isEdit && !isAsientoBorrador(asiento)) {
        return openReclasificarAsientoModal(asientoId);
    }

    document.getElementById('editor-asiento-id').value = isEdit ? asiento.id : '';
    document.getElementById('editor-asiento-reclasificar-id').value = '';
    const banner = document.getElementById('editor-reclasificar-banner');
    if (banner) banner.style.display = 'none';

    document.getElementById('editor-asiento-titulo').innerHTML = isEdit
        ? '<i class="fas fa-edit" style="color: #fbbf24; margin-right: 8px;"></i>Editar Borrador de Asiento'
        : '<i class="fas fa-pen-nib" style="color: #2dd4bf; margin-right: 8px;"></i>Nuevo Asiento Contable Manual';
    document.getElementById('editor-asiento-fecha').value = isEdit ? (asiento.fecha || '') : new Date().toISOString().slice(0, 10);
    document.getElementById('editor-asiento-tipo').value = isEdit ? (asiento.tipoComprobante || 'TRASPASO') : 'TRASPASO';
    document.getElementById('editor-asiento-glosa').value = isEdit ? (asiento.glosa || '') : '';
    document.getElementById('editor-asiento-motivo').value = '';
    document.getElementById('editor-asiento-motivo-wrap').style.display = 'none';

    const btnDraft = document.getElementById('btn-guardar-borrador-asiento');
    const btnPost = document.getElementById('btn-guardar-asiento-manual');
    if (btnDraft) {
        btnDraft.style.display = 'inline-flex';
        btnDraft.innerHTML = isEdit ? '<i class="fas fa-save"></i> Actualizar Borrador' : '<i class="fas fa-save"></i> Guardar Borrador';
    }
    if (btnPost) {
        btnPost.innerHTML = '<i class="fas fa-check-double"></i> Contabilizar Asiento';
    }

    const tbody = document.getElementById('asiento-editor-lines');
    tbody.innerHTML = '';
    if (isEdit && Array.isArray(asiento.movimientos) && asiento.movimientos.length > 0) {
        asiento.movimientos.forEach(m => addAsientoEditorLine(m));
    } else {
        addAsientoEditorLine();
        addAsientoEditorLine();
    }
    updateAsientoEditorTotals();

    const modal = document.getElementById('modal-editor-asiento');
    if (modal) modal.style.display = 'flex';
};

window.openReclasificarAsientoModal = async function(asientoId) {
    if (!globalContabilidadRut || !asientoId) return;
    if ((!window.maestroCuentas || window.maestroCuentas.length === 0) && typeof loadMaestroCuentas === 'function') {
        await loadMaestroCuentas();
    }
    const asiento = currentContabilidadAsientos.find(a => a.id === asientoId);
    if (!asiento) return alert('No se encontró el asiento a reclasificar.');
    if (asiento.reversado) return alert('Este asiento ya fue reversado.');

    document.getElementById('editor-asiento-id').value = '';
    document.getElementById('editor-asiento-reclasificar-id').value = asiento.id;
    const banner = document.getElementById('editor-reclasificar-banner');
    if (banner) banner.style.display = 'block';

    document.getElementById('editor-asiento-titulo').innerHTML = `<i class="fas fa-exchange-alt" style="color: #38bdf8; margin-right: 8px;"></i>Reversar y Reclasificar ${escapeDocHtml(formatAsientoNum(asiento))}`;
    document.getElementById('editor-asiento-fecha').value = asiento.fecha || new Date().toISOString().slice(0, 10);
    document.getElementById('editor-asiento-tipo').value = 'AJUSTE';
    document.getElementById('editor-asiento-glosa').value = `Reclasificación ${formatAsientoNum(asiento)} — ${asiento.glosa || ''}`;
    document.getElementById('editor-asiento-motivo').value = '';
    document.getElementById('editor-asiento-motivo-wrap').style.display = 'block';

    const btnDraft = document.getElementById('btn-guardar-borrador-asiento');
    const btnPost = document.getElementById('btn-guardar-asiento-manual');
    if (btnDraft) btnDraft.style.display = 'none';
    if (btnPost) btnPost.innerHTML = '<i class="fas fa-exchange-alt"></i> Confirmar Reverso y Reclasificación';

    const tbody = document.getElementById('asiento-editor-lines');
    tbody.innerHTML = '';
    (asiento.movimientos || []).forEach(m => addAsientoEditorLine(m));
    updateAsientoEditorTotals();

    const modal = document.getElementById('modal-editor-asiento');
    if (modal) modal.style.display = 'flex';
};

window.closeAsientoEditorModal = function() {
    const modal = document.getElementById('modal-editor-asiento');
    if (modal) modal.style.display = 'none';
};

window.guardarAsientoManual = async function(estadoObjetivo = 'CONTABILIZADO') {
    const asientoId = document.getElementById('editor-asiento-id')?.value.trim() || '';
    const reclasificarId = document.getElementById('editor-asiento-reclasificar-id')?.value.trim() || '';
    const fecha = document.getElementById('editor-asiento-fecha')?.value.trim() || '';
    const tipoComprobante = document.getElementById('editor-asiento-tipo')?.value || 'TRASPASO';
    const glosa = document.getElementById('editor-asiento-glosa')?.value.trim() || '';
    const motivoEdicion = document.getElementById('editor-asiento-motivo')?.value.trim() || '';

    if (!fecha || !glosa) return alert('Completa la fecha y la glosa general del asiento.');

    const rows = Array.from(document.querySelectorAll('#asiento-editor-lines .asiento-editor-row'));
    const movimientos = [];
    for (const row of rows) {
        const sel = row.querySelector('.asiento-line-cuenta');
        const cuentaId = sel?.value || '';
        const cuentaCodigo = sel?.selectedOptions?.[0]?.dataset?.codigo || '';
        const lineGlosa = row.querySelector('.asiento-line-glosa')?.value.trim() || '';
        const debe = Math.max(0, Math.round(Number(row.querySelector('.asiento-line-debe')?.value) || 0));
        const haber = Math.max(0, Math.round(Number(row.querySelector('.asiento-line-haber')?.value) || 0));
        if (!cuentaId && debe === 0 && haber === 0) continue;
        movimientos.push({ cuentaId, cuentaCodigo, glosa: lineGlosa, debe, haber });
    }

    const btnPost = document.getElementById('btn-guardar-asiento-manual');
    const btnDraft = document.getElementById('btn-guardar-borrador-asiento');
    if (btnPost) btnPost.disabled = true;
    if (btnDraft) btnDraft.disabled = true;

    try {
        const headers = { 'Content-Type': 'application/json', ...await adminAuthHeaders() };

        // Flujo 1: Reversar y Reclasificar atómico sobre asiento contabilizado
        if (reclasificarId) {
            const response = await fetch(`${API_BASE_URL}/admin/asientos/${encodeURIComponent(reclasificarId)}/reversar`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    rutCliente: globalContabilidadRut,
                    fechaReverso: fecha,
                    motivo: motivoEdicion || 'Reclasificación contable',
                    nuevoAsiento: {
                        fecha,
                        tipoComprobante,
                        glosa,
                        movimientos
                    }
                })
            });
            const result = await response.json();
            if (!response.ok || !result.success) {
                alert(safeAdminError(result.error, 'No se pudo completar el reverso y reclasificación.', response.status));
                return;
            }
            closeAsientoEditorModal();
            alert(result.message || 'Reverso y reclasificación registrados correctamente.');
            await loadGlobalContabilidadData();
            return;
        }

        // Flujo 2: Editar borrador existente (y opcionalmente contabilizarlo)
        if (asientoId) {
            const putResp = await fetch(`${API_BASE_URL}/admin/asientos/${encodeURIComponent(asientoId)}`, {
                method: 'PUT',
                headers,
                body: JSON.stringify({
                    rutCliente: globalContabilidadRut,
                    fecha,
                    tipoComprobante,
                    glosa,
                    motivoEdicion,
                    movimientos
                })
            });
            const putResult = await putResp.json();
            if (!putResp.ok || !putResult.success) {
                alert(safeAdminError(putResult.error, 'No se pudo actualizar el borrador.', putResp.status));
                return;
            }
            if (estadoObjetivo === 'CONTABILIZADO') {
                const postResp = await fetch(`${API_BASE_URL}/admin/asientos/${encodeURIComponent(asientoId)}/contabilizar`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ rutCliente: globalContabilidadRut })
                });
                const postResult = await postResp.json();
                if (!postResp.ok || !postResult.success) {
                    alert(safeAdminError(postResult.error, 'El borrador se guardó, pero no se pudo contabilizar.', postResp.status));
                    await loadGlobalContabilidadData();
                    return;
                }
                closeAsientoEditorModal();
                alert(postResult.message || 'Asiento contabilizado correctamente.');
                await loadGlobalContabilidadData();
                return;
            }
            closeAsientoEditorModal();
            alert(putResult.message || 'Borrador actualizado.');
            await loadGlobalContabilidadData();
            return;
        }

        // Flujo 3: Nuevo asiento manual (BORRADOR o CONTABILIZADO)
        const response = await fetch(`${API_BASE_URL}/admin/asientos`, {
            method: 'POST',
            headers,
            body: JSON.stringify({
                rutCliente: globalContabilidadRut,
                fecha,
                tipoComprobante,
                glosa,
                estadoAsiento: estadoObjetivo === 'BORRADOR' ? 'BORRADOR' : 'CONTABILIZADO',
                movimientos
            })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudo guardar el asiento contable.', response.status));
            return;
        }
        closeAsientoEditorModal();
        alert(result.message || 'Asiento guardado correctamente.');
        await loadGlobalContabilidadData();
    } catch (e) {
        alert(safeAdminError(e, 'Error de conexión al guardar el asiento.'));
    } finally {
        updateAsientoEditorTotals();
    }
};

window.contabilizarBorradorAsiento = async function(asientoId) {
    if (!globalContabilidadRut || !asientoId) return;
    if (!confirm('¿Contabilizar este borrador?\n\nSe asignará un correlativo automático e inmutable y el asiento quedará firme en el Libro Diario y Libro Mayor (luego solo podrá corregirse mediante Reverso o Reclasificación).')) return;

    try {
        const response = await fetch(`${API_BASE_URL}/admin/asientos/${encodeURIComponent(asientoId)}/contabilizar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ rutCliente: globalContabilidadRut })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudo contabilizar el borrador.', response.status));
            return;
        }
        alert(result.message || 'Asiento contabilizado correctamente.');
        await loadGlobalContabilidadData();
    } catch (e) {
        alert(safeAdminError(e, 'Error de conexión al contabilizar el borrador.'));
    }
};

window.reversarAsientoContabilidad = async function(asientoId) {
    if (!globalContabilidadRut || !asientoId) return;
    const asiento = currentContabilidadAsientos.find(a => a.id === asientoId);
    const label = asiento ? formatAsientoNum(asiento) : asientoId;
    const motivo = prompt(`¿Reversar el Asiento ${label}? Se emitirá un contra-asiento automático (Debe ↔ Haber) con correlativo propio.\n\nMotivo del reverso:`, 'Regularización contable');
    if (motivo === null) return;

    try {
        const response = await fetch(`${API_BASE_URL}/admin/asientos/${encodeURIComponent(asientoId)}/reversar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ rutCliente: globalContabilidadRut, motivo })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudo reversar el asiento.', response.status));
            return;
        }
        alert(result.message || 'Asiento reversado correctamente.');
        await loadGlobalContabilidadData();
    } catch (e) {
        alert(safeAdminError(e, 'Error de conexión al reversar el asiento.'));
    }
};

window.eliminarAsientoContabilidad = async function(asientoId) {
    if (!globalContabilidadRut || !asientoId) return;
    const asiento = currentContabilidadAsientos.find(a => a.id === asientoId);
    if (asiento && !isAsientoBorrador(asiento)) {
        alert('Un asiento contabilizado no puede eliminarse por normativa contable. Usa "Reversar" o "Reversar y Reclasificar".');
        return;
    }
    if (!confirm('¿Eliminar permanentemente este borrador de asiento?')) return;

    try {
        const response = await fetch(`${API_BASE_URL}/admin/asientos/${encodeURIComponent(asientoId)}?rutCliente=${encodeURIComponent(globalContabilidadRut)}`, {
            method: 'DELETE',
            headers: { ...await adminAuthHeaders() }
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudo eliminar el borrador.', response.status));
            return;
        }
        alert(result.message || 'Borrador eliminado.');
        await loadGlobalContabilidadData();
    } catch (e) {
        alert(safeAdminError(e, 'Error de conexión al eliminar el borrador.'));
    }
};

window.loadLibroMayorData = async function() {
    if (!globalContabilidadRut) return;
    const container = document.getElementById('libro-mayor-container');
    if (!container) return;
    container.innerHTML = '<div class="module-card" style="text-align: center; color: #94a3b8; padding: 24px;">Generando Libro Mayor...</div>';

    const periodo = document.getElementById('contabilidad-periodo')?.value || '';
    const cuentaSel = document.getElementById('mayor-cuenta-select');
    const cuentaCodigo = cuentaSel ? cuentaSel.value : '';

    try {
        const url = `${API_BASE_URL}/admin/libro-mayor?rutCliente=${encodeURIComponent(globalContabilidadRut)}${periodo ? `&periodo=${encodeURIComponent(periodo)}` : ''}${cuentaCodigo ? `&cuentaCodigo=${encodeURIComponent(cuentaCodigo)}` : ''}`;
        const response = await fetch(url, { headers: { ...await adminAuthHeaders() } });
        const result = await response.json();

        if (!response.ok || !result.success || !result.data) {
            container.innerHTML = '<div class="module-card" style="text-align: center; color: #f87171; padding: 24px;">No se pudo cargar el Libro Mayor.</div>';
            return;
        }

        const mayor = result.data;
        currentContabilidadMayor = mayor;

        // Poblar selector de cuentas cuando está viendo todas
        if (cuentaSel && !cuentaCodigo) {
            const currentOptions = ['<option value="">Todas las cuentas con movimiento</option>'];
            (mayor.cuentas || []).forEach(c => {
                currentOptions.push(`<option value="${escapeDocHtml(c.codigo)}">${escapeDocHtml(c.codigo)} - ${escapeDocHtml(c.nombre)} (${escapeDocHtml(c.tipo || c.naturaleza)})</option>`);
            });
            cuentaSel.innerHTML = currentOptions.join('');
        }

        const elCtas = document.getElementById('mayor-kpi-cuentas');
        const elDebe = document.getElementById('mayor-kpi-debe');
        const elHaber = document.getElementById('mayor-kpi-haber');
        const elDiff = document.getElementById('mayor-kpi-diff');
        if (elCtas) elCtas.textContent = String(mayor.totalCuentas || 0);
        if (elDebe) elDebe.textContent = `$${(Number(mayor.totalDebe) || 0).toLocaleString('es-CL')}`;
        if (elHaber) elHaber.textContent = `$${(Number(mayor.totalHaber) || 0).toLocaleString('es-CL')}`;
        if (elDiff) {
            const d = Number(mayor.diferencia) || 0;
            elDiff.textContent = d === 0 ? 'Cuadrado ($0)' : `$${Math.abs(d).toLocaleString('es-CL')}`;
            elDiff.style.color = d === 0 ? '#4ade80' : '#f87171';
        }

        if (!mayor.cuentas || mayor.cuentas.length === 0) {
            container.innerHTML = '<div class="module-card" style="text-align: center; color: #888; padding: 24px;">No hay movimientos registrados para generar el Libro Mayor en este período.</div>';
            return;
        }

        container.innerHTML = mayor.cuentas.map(cta => {
            const saldoLabel = cta.saldoDeudor > 0
                ? `<span style="color: #fca5a5;">Saldo Deudor: $${cta.saldoDeudor.toLocaleString('es-CL')}</span>`
                : (cta.saldoAcreedor > 0
                    ? `<span style="color: #86efac;">Saldo Acreedor: $${cta.saldoAcreedor.toLocaleString('es-CL')}</span>`
                    : '<span style="color: #94a3b8;">Saldada ($0)</span>');

            const rowsHtml = (cta.movimientos || []).map(m => {
                const numText = formatAsientoNum(m);
                const asientoBtn = m.asientoId
                    ? `<button type="button" class="btn-secondary" style="padding: 2px 7px; font-size: 11px; color: #2dd4bf;" onclick="openVerAsientoModal('${escapeDocHtml(m.asientoId)}')">${escapeDocHtml(numText)}</button>`
                    : escapeDocHtml(numText);
                const saldoFmt = m.saldoAcumulado < 0
                    ? `-$${Math.abs(m.saldoAcumulado).toLocaleString('es-CL')}`
                    : `$${Number(m.saldoAcumulado || 0).toLocaleString('es-CL')}`;

                return `<tr>
                    <td style="color: #cbd5e1; white-space: nowrap;">${escapeDocHtml(m.fecha || '-')}</td>
                    <td>${asientoBtn}</td>
                    <td style="color: #fff;">${escapeDocHtml(m.glosa || '-')}</td>
                    <td style="text-align: right; color: #f87171;">${m.debe > 0 ? '$' + m.debe.toLocaleString('es-CL') : '-'}</td>
                    <td style="text-align: right; color: #4ade80;">${m.haber > 0 ? '$' + m.haber.toLocaleString('es-CL') : '-'}</td>
                    <td style="text-align: right; font-weight: 600; color: #e2e8f0;">${saldoFmt}</td>
                </tr>`;
            }).join('');

            return `<div class="module-card">
                <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px;">
                    <div>
                        <span style="color: #60a5fa; font-weight: 700; font-size: 15px;">${escapeDocHtml(cta.codigo)} — ${escapeDocHtml(cta.nombre)}</span>
                        <span class="badge" style="margin-left: 8px; background: rgba(148,163,184,0.14); color: #cbd5e1; font-size: 11px;">${escapeDocHtml(cta.tipo || cta.naturaleza)} · Naturaleza ${escapeDocHtml(cta.naturaleza)}</span>
                    </div>
                    <div style="font-size: 13px; font-weight: 700;">${saldoLabel}</div>
                </div>
                <div class="table-container">
                    <table class="editable-table" style="width: 100%;">
                        <thead>
                            <tr>
                                <th style="width: 105px;">Fecha</th>
                                <th style="width: 85px;">Asiento</th>
                                <th>Glosa</th>
                                <th style="text-align: right; width: 120px;">Debe</th>
                                <th style="text-align: right; width: 120px;">Haber</th>
                                <th style="text-align: right; width: 135px;">Saldo Acumulado</th>
                            </tr>
                        </thead>
                        <tbody>${rowsHtml}</tbody>
                        <tfoot>
                            <tr style="font-weight: 700; border-top: 2px solid rgba(255,255,255,0.1);">
                                <td colspan="3" style="text-align: right; padding: 10px;">TOTALES CUENTA ${escapeDocHtml(cta.codigo)}</td>
                                <td style="text-align: right; padding: 10px; color: #f87171;">$${cta.totalDebe.toLocaleString('es-CL')}</td>
                                <td style="text-align: right; padding: 10px; color: #4ade80;">$${cta.totalHaber.toLocaleString('es-CL')}</td>
                                <td style="text-align: right; padding: 10px; color: #fff;">$${Math.abs(cta.saldoFinal).toLocaleString('es-CL')}</td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </div>`;
        }).join('');
    } catch (e) {
        console.error(e);
        container.innerHTML = '<div class="module-card" style="text-align: center; color: #f87171; padding: 24px;">Error de conexión al generar el Libro Mayor.</div>';
    }
};

function formatBalance8Amount(value) {
    const num = Number(value) || 0;
    return num === 0 ? '-' : `$${num.toLocaleString('es-CL')}`;
}

window.loadBalance8ColumnasData = async function() {
    if (!globalContabilidadRut) return;
    const tbody = document.getElementById('balance8-tbody');
    const tfoot = document.getElementById('balance8-tfoot');
    const badgesEl = document.getElementById('balance8-cuadratura-badges');
    const subtitleEl = document.getElementById('balance8-subtitle');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="10" style="text-align: center; color: #b8c0cc; padding: 24px;">Calculando Balance de 8 Columnas...</td></tr>';
    if (tfoot) tfoot.innerHTML = '';
    if (badgesEl) badgesEl.innerHTML = '';

    const periodo = document.getElementById('contabilidad-periodo')?.value || '';

    try {
        const url = `${API_BASE_URL}/admin/balance-8-columnas?rutCliente=${encodeURIComponent(globalContabilidadRut)}${periodo ? `&periodo=${encodeURIComponent(periodo)}` : ''}`;
        const response = await fetch(url, { headers: { ...await adminAuthHeaders() } });
        const result = await response.json();

        if (!response.ok || !result.success || !result.data) {
            currentContabilidadBalance8 = null;
            const msg = safeAdminError(result && result.error, 'No se pudo cargar el Balance de 8 Columnas.', response.status);
            tbody.innerHTML = `<tr><td colspan="10" style="text-align: center; color: #f87171; padding: 24px;">${escapeDocHtml(msg)}</td></tr>`;
            return;
        }

        const bal = result.data;
        currentContabilidadBalance8 = bal;

        const elCtas = document.getElementById('balance8-kpi-cuentas');
        const elResLabel = document.getElementById('balance8-kpi-resultado-label');
        const elRes = document.getElementById('balance8-kpi-resultado');
        if (elCtas) elCtas.textContent = String(bal.totalCuentas || 0);
        if (subtitleEl) {
            subtitleEl.textContent = `Período: ${bal.periodo || 'Histórico completo'} · Solo asientos contabilizados.`;
        }
        if (elResLabel) {
            elResLabel.textContent = (bal.filaResultado && bal.filaResultado.etiqueta) || 'Resultado del Ejercicio';
        }
        if (elRes) {
            const resVal = Number(bal.resultadoEjercicio) || 0;
            elRes.textContent = resVal < 0
                ? `-$${Math.abs(resVal).toLocaleString('es-CL')}`
                : `$${resVal.toLocaleString('es-CL')}`;
            elRes.style.color = bal.esUtilidad ? '#4ade80' : '#f87171';
        }

        if (badgesEl && bal.cuadrado) {
            const mkBadge = (ok, label) => `<span class="badge" style="background: ${ok ? 'rgba(74,222,128,0.14)' : 'rgba(248,113,113,0.16)'}; color: ${ok ? '#4ade80' : '#f87171'}; border: 1px solid ${ok ? 'rgba(74,222,128,0.35)' : 'rgba(248,113,113,0.35)'}; font-size: 11px;"><i class="fas ${ok ? 'fa-check-circle' : 'fa-exclamation-triangle'}" style="margin-right: 4px;"></i>${label}</span>`;
            badgesEl.innerHTML = [
                mkBadge(Boolean(bal.cuadrado.sumas), 'Sumas'),
                mkBadge(Boolean(bal.cuadrado.saldos), 'Saldos'),
                mkBadge(Boolean(bal.cuadrado.ecuacionContable), 'Ecuación Contable')
            ].join('');
        }

        if (!Array.isArray(bal.filas) || bal.filas.length === 0) {
            tbody.innerHTML = '<tr><td colspan="10" style="text-align: center; color: #888; padding: 24px;">No hay asientos contabilizados para generar el Balance de 8 Columnas en este período.</td></tr>';
            return;
        }

        tbody.innerHTML = bal.filas.map(f => `<tr>
            <td style="font-weight: 700; color: #d870f0; white-space: nowrap;">${escapeDocHtml(f.codigo)}</td>
            <td style="color: #f4f4f8;">${escapeDocHtml(f.nombre)}</td>
            <td style="text-align: right; white-space: nowrap; color: #e2e8f0;">${formatBalance8Amount(f.debe)}</td>
            <td style="text-align: right; white-space: nowrap; color: #e2e8f0;">${formatBalance8Amount(f.haber)}</td>
            <td style="text-align: right; white-space: nowrap; color: #fca5a5;">${formatBalance8Amount(f.deudor)}</td>
            <td style="text-align: right; white-space: nowrap; color: #86efac;">${formatBalance8Amount(f.acreedor)}</td>
            <td style="text-align: right; white-space: nowrap; color: #93c5fd;">${formatBalance8Amount(f.activo)}</td>
            <td style="text-align: right; white-space: nowrap; color: #c4b5fd;">${formatBalance8Amount(f.pasivo)}</td>
            <td style="text-align: right; white-space: nowrap; color: #f87171;">${formatBalance8Amount(f.perdida)}</td>
            <td style="text-align: right; white-space: nowrap; color: #4ade80;">${formatBalance8Amount(f.ganancia)}</td>
        </tr>`).join('');

        if (tfoot && bal.subtotales && bal.filaResultado && bal.totalesIguales) {
            const sub = bal.subtotales;
            const resRow = bal.filaResultado;
            const tot = bal.totalesIguales;
            const resColor = bal.esUtilidad ? '#4ade80' : '#f87171';
            tfoot.innerHTML = `
                <tr style="background: rgba(255,255,255,0.03); font-weight: 700; border-top: 2px solid rgba(255,255,255,0.14);">
                    <td colspan="2" style="text-align: right; padding: 10px;">SUBTOTALES</td>
                    <td style="text-align: right; padding: 10px;">$${(Number(sub.debe) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 10px;">$${(Number(sub.haber) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 10px;">$${(Number(sub.deudor) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 10px;">$${(Number(sub.acreedor) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 10px;">$${(Number(sub.activo) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 10px;">$${(Number(sub.pasivo) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 10px;">$${(Number(sub.perdida) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 10px;">$${(Number(sub.ganancia) || 0).toLocaleString('es-CL')}</td>
                </tr>
                <tr style="background: rgba(156, 2, 186, 0.08); font-weight: 700; color: ${resColor};">
                    <td colspan="2" style="text-align: right; padding: 10px;">${escapeDocHtml(resRow.etiqueta || 'Resultado del Ejercicio')}</td>
                    <td colspan="4" style="text-align: center; color: #94a3b8; font-weight: 500;">—</td>
                    <td style="text-align: right; padding: 10px;">${formatBalance8Amount(resRow.activo)}</td>
                    <td style="text-align: right; padding: 10px;">${formatBalance8Amount(resRow.pasivo)}</td>
                    <td style="text-align: right; padding: 10px;">${formatBalance8Amount(resRow.perdida)}</td>
                    <td style="text-align: right; padding: 10px;">${formatBalance8Amount(resRow.ganancia)}</td>
                </tr>
                <tr style="background: rgba(255,255,255,0.06); font-weight: 800; border-top: 2px solid rgba(216, 112, 240, 0.45); color: #fff;">
                    <td colspan="2" style="text-align: right; padding: 12px;">TOTALES IGUALES</td>
                    <td style="text-align: right; padding: 12px;">$${(Number(tot.debe) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 12px;">$${(Number(tot.haber) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 12px;">$${(Number(tot.deudor) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 12px;">$${(Number(tot.acreedor) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 12px;">$${(Number(tot.activo) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 12px;">$${(Number(tot.pasivo) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 12px;">$${(Number(tot.perdida) || 0).toLocaleString('es-CL')}</td>
                    <td style="text-align: right; padding: 12px;">$${(Number(tot.ganancia) || 0).toLocaleString('es-CL')}</td>
                </tr>`;
        }
    } catch (e) {
        console.error(e);
        currentContabilidadBalance8 = null;
        tbody.innerHTML = '<tr><td colspan="10" style="text-align: center; color: #f87171; padding: 24px;">Error de conexión al generar el Balance de 8 Columnas.</td></tr>';
    }
};

function exportToExcel() {
    if (!window.XLSX) return alert('La librería Excel no está disponible.');
    const sel = document.getElementById('admin-contabilidad-rut');
    const clientName = (sel && sel.selectedOptions && sel.selectedOptions[0] ? sel.selectedOptions[0].text : globalContabilidadRut || 'Cliente').replace(/[\\/:*?"<>|]/g, '_');
    const periodo = document.getElementById('contabilidad-periodo')?.value || 'Historico';
    const wb = XLSX.utils.book_new();

    if (activeContabilidadTab === 'balance8' && currentContabilidadBalance8 && Array.isArray(currentContabilidadBalance8.filas)) {
        const bal = currentContabilidadBalance8;
        const aoa = [
            [`Balance Tributario de 8 Columnas — ${clientName}`],
            [`Período: ${bal.periodo || periodo}`],
            [],
            ['Código', 'Cuenta', 'Débitos', 'Créditos', 'Saldo Deudor', 'Saldo Acreedor', 'Activo', 'Pasivo', 'Pérdida', 'Ganancia']
        ];
        bal.filas.forEach(f => {
            aoa.push([
                f.codigo,
                f.nombre,
                Number(f.debe) || 0,
                Number(f.haber) || 0,
                Number(f.deudor) || 0,
                Number(f.acreedor) || 0,
                Number(f.activo) || 0,
                Number(f.pasivo) || 0,
                Number(f.perdida) || 0,
                Number(f.ganancia) || 0
            ]);
        });
        if (bal.subtotales) {
            aoa.push([
                '', 'SUBTOTALES',
                bal.subtotales.debe, bal.subtotales.haber,
                bal.subtotales.deudor, bal.subtotales.acreedor,
                bal.subtotales.activo, bal.subtotales.pasivo,
                bal.subtotales.perdida, bal.subtotales.ganancia
            ]);
        }
        if (bal.filaResultado) {
            aoa.push([
                '', bal.filaResultado.etiqueta || 'Resultado del Ejercicio',
                0, 0, 0, 0,
                bal.filaResultado.activo, bal.filaResultado.pasivo,
                bal.filaResultado.perdida, bal.filaResultado.ganancia
            ]);
        }
        if (bal.totalesIguales) {
            aoa.push([
                '', 'TOTALES IGUALES',
                bal.totalesIguales.debe, bal.totalesIguales.haber,
                bal.totalesIguales.deudor, bal.totalesIguales.acreedor,
                bal.totalesIguales.activo, bal.totalesIguales.pasivo,
                bal.totalesIguales.perdida, bal.totalesIguales.ganancia
            ]);
        }
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!cols'] = [
            { wch: 10 }, { wch: 32 }, { wch: 14 }, { wch: 14 }, { wch: 14 },
            { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 14 }
        ];
        XLSX.utils.book_append_sheet(wb, ws, 'Balance 8 Columnas');
        XLSX.writeFile(wb, `Balance_8_Columnas_${clientName}_${periodo}.xlsx`);
        return;
    }

    if (activeContabilidadTab === 'mayor' && currentContabilidadMayor && Array.isArray(currentContabilidadMayor.cuentas)) {
        const aoa = [
            [`Libro Mayor — ${clientName}`],
            [`Período: ${periodo}`],
            [],
            ['Código', 'Cuenta', 'Fecha', 'N° Asiento', 'Glosa', 'Debe', 'Haber', 'Saldo Acumulado']
        ];
        currentContabilidadMayor.cuentas.forEach(cta => {
            (cta.movimientos || []).forEach(m => {
                aoa.push([cta.codigo, cta.nombre, m.fecha, formatAsientoNum(m), m.glosa, m.debe, m.haber, m.saldoAcumulado]);
            });
            aoa.push([cta.codigo, `TOTAL ${cta.nombre}`, '', '', cta.saldoDeudor > 0 ? 'Saldo Deudor' : (cta.saldoAcreedor > 0 ? 'Saldo Acreedor' : 'Saldada'), cta.totalDebe, cta.totalHaber, cta.saldoFinal]);
            aoa.push([]);
        });
        const ws = XLSX.utils.aoa_to_sheet(aoa);
        ws['!cols'] = [{ wch: 10 }, { wch: 30 }, { wch: 12 }, { wch: 12 }, { wch: 42 }, { wch: 14 }, { wch: 14 }, { wch: 16 }];
        XLSX.utils.book_append_sheet(wb, ws, 'Libro Mayor');
        XLSX.writeFile(wb, `Libro_Mayor_${clientName}_${periodo}.xlsx`);
        return;
    }

    const aoa = [
        [`Libro Diario — ${clientName}`],
        [`Período: ${periodo}`],
        [],
        ['N° Asiento', 'Fecha', 'Tipo / Origen', 'Código Cuenta', 'Cuenta', 'Glosa', 'Debe', 'Haber']
    ];
    (currentContabilidadAsientos || []).forEach(asiento => {
        (asiento.movimientos || []).forEach(m => {
            aoa.push([
                formatAsientoNum(asiento),
                asiento.fecha || '',
                asiento.tipoComprobante || asiento.origen || 'ASIENTO',
                m.cuenta?.codigo || '',
                m.cuenta?.nombre || '',
                m.glosa || asiento.glosa || '',
                Number(m.debe) || 0,
                Number(m.haber) || 0
            ]);
        });
    });
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = [{ wch: 12 }, { wch: 12 }, { wch: 18 }, { wch: 12 }, { wch: 30 }, { wch: 42 }, { wch: 14 }, { wch: 14 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Libro Diario');
    XLSX.writeFile(wb, `Libro_Diario_${clientName}_${periodo}.xlsx`);
}

// ==========================================
// CONCILIACION BANCARIA (GLOBAL MODULE)
// ==========================================
let globalConciliacionRut = null;

async function loadGlobalConciliacion() {
    const rutInput = document.getElementById('admin-conciliacion-rut').value.trim();
    if (!rutInput) return alert("Por favor ingresa el RUT del cliente.");
    globalConciliacionRut = rutInput;
    
    document.getElementById('global-conciliacion-content').style.display = 'block';
    
    // Reset preview UI
    const previewContainer = document.getElementById('admin-cartola-preview-container');
    if (previewContainer) previewContainer.style.display = 'none';
    const dropZone = document.getElementById('global-drop-zone-cartola');
    if (dropZone) {
        dropZone.innerHTML = `<div style="font-size: 24px; margin-bottom: 5px;">🤖📥</div>
                              <div style="font-weight: 600; font-size: 14px; color: white;">Arrastra la Cartola aquí para procesarla con el Motor IA</div>
                              <div style="font-size: 12px; color: #aaa; margin-top: 5px;">Soporta archivos Excel (.xlsx) o CSV</div>`;
    }
    const fileInput = document.getElementById('global-file-upload-cartola');
    if (fileInput) fileInput.value = '';
    currentGlobalCartolaFile = null;
    currentGlobalCartolaCsv = '';
    currentGlobalCartolaRows = [];

    await loadGlobalReconciliationData();
}

async function executeGlobalReconciliation() {
    const btnExecuteMatch = document.getElementById('btn-global-execute-match');
    if (!globalConciliacionRut) return;
    
    const file = currentGlobalCartolaFile;
    if (!file && (!currentGlobalCartolaRows || currentGlobalCartolaRows.length === 0)) {
        return alert("Por favor, sube una cartola bancaria primero.");
    }

    btnExecuteMatch.disabled = true;
    btnExecuteMatch.innerText = "Ejecutando IA...";

    try {
        let csvText = currentGlobalCartolaCsv || '';
        if (!csvText && file) {
            if (window.XLSX && file.name && file.name.toLowerCase().match(/\.(xlsx|xls)$/)) {
                const data = await file.arrayBuffer();
                const workbook = window.XLSX.read(data);
                const firstSheetName = workbook.SheetNames[0];
                csvText = window.XLSX.utils.sheet_to_csv(workbook.Sheets[firstSheetName], { strip: true, blankrows: false });
            } else {
                csvText = await file.text();
            }
        }

        const cuentaBancaria = document.getElementById('cartola-cuenta')?.value.trim() || '';
        const saldoInicialRaw = document.getElementById('cartola-saldo-inicial')?.value.trim();
        const saldoFinalRaw = document.getElementById('cartola-saldo-final')?.value.trim();

        const response = await fetch(`${API_BASE_URL}/ai-reconciliation`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                rutEmpresa: globalConciliacionRut,
                cartolaText: csvText,
                movimientosPrevia: currentGlobalCartolaRows,
                cuentaBancaria,
                saldoInicial: saldoInicialRaw !== '' && saldoInicialRaw !== undefined ? Number(saldoInicialRaw) : undefined,
                saldoFinal: saldoFinalRaw !== '' && saldoFinalRaw !== undefined ? Number(saldoFinalRaw) : undefined
            })
        });
        
        const rawText = await response.text();
        let result = null;
        try { result = JSON.parse(rawText); } catch (_) {}

        if (!result) {
            alert(`El servidor respondió con error HTTP ${response.status}. Verifica que el backend esté reiniciado.`);
            return;
        }

        if (response.ok && result.success) {
            let insertadosMsg;
            if (result.procesados > 0) {
                insertadosMsg = `Se insertaron ${result.procesados} movimientos bancarios nuevos${result.duplicados > 0 ? ` (${result.duplicados} duplicados omitidos)` : ''}.`;
            } else if (result.duplicados > 0) {
                insertadosMsg = `No se insertaron movimientos nuevos (${result.duplicados} ya existían en Tesorería).`;
            } else {
                insertadosMsg = 'No se encontraron movimientos nuevos para insertar.';
            }
            const matchesMsg = result.matchesEncontrados > 0
                ? `¡La IA encontró ${result.matchesEncontrados} sugerencias de match!`
                : 'No se encontraron matches automáticos pendientes.';
            alert(`¡Análisis Finalizado!\n${insertadosMsg}\n${matchesMsg}`);
            currentGlobalCartolaFile = null;
            currentGlobalCartolaCsv = '';
            currentGlobalCartolaRows = [];
            await loadGlobalReconciliationData();
        } else {
            alert(safeAdminError(result.error, 'No se pudo completar el análisis de conciliación.', response.status));
        }
    } catch(e) {
        console.error('Error ejecutando conciliación IA:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'reconcile_error');
        alert(safeAdminError(e, 'Hubo un error de conexión al ejecutar la conciliación.'));
    } finally {
        btnExecuteMatch.disabled = false;
        btnExecuteMatch.innerText = "⚡ Ejecutar IA de Cruce";
    }
}

async function handleGlobalCartolaPreview(file) {
    if (!globalConciliacionRut) {
        const fallbackRut = document.getElementById('admin-conciliacion-rut')?.value.trim() || '';
        if (fallbackRut) globalConciliacionRut = fallbackRut;
    }
    if (!globalConciliacionRut) return alert("Por favor carga un cliente primero.");
    
    currentGlobalCartolaFile = file;
    
    const dropZone = document.getElementById('global-drop-zone-cartola');
    const originalHtml = dropZone.innerHTML;
    
    try {
        dropZone.innerHTML = `<div style="font-size: 24px; margin-bottom: 5px;">⏳</div>
                              <div style="font-weight: 600; font-size: 14px; color: white;">Leyendo archivo...</div>`;
        
        let csvData = '';
        const isExcelFile = Boolean(file.name && file.name.toLowerCase().match(/\.(xlsx|xls)$/));
        if (isExcelFile) {
            if (!isSheetJSLoaded()) {
                dropZone.innerHTML = originalHtml;
                return;
            }
            const data = await file.arrayBuffer();
            const workbook = window.XLSX.read(data);
            const firstSheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[firstSheetName];
            csvData = window.XLSX.utils.sheet_to_csv(worksheet, { strip: true, blankrows: false });
        } else {
            csvData = await file.text();
        }
        currentGlobalCartolaCsv = csvData;
        currentGlobalCartolaRows = [];

        dropZone.innerHTML = `<div style="font-size: 24px; margin-bottom: 5px;">✨🤖</div>
                              <div style="font-weight: 600; font-size: 14px; color: var(--color-primary);">IA Analizando Cartola...</div>
                              <div style="font-size: 12px; color: #aaa; margin-top: 5px;">Formateando datos para vista previa...</div>`;

        // Llamar al Motor de IA (Backend local) - Reutiliza el endpoint de cliente
        const response = await fetch(`${API_BASE_URL}/format-cartola`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                fileData: csvData,
                metadata: {
                    rutEmpresa: globalConciliacionRut,
                    empresa: globalConciliacionRut,
                    banco: "Banco Carga Admin",
                    cuenta: "Cartola",
                    tipoRegistro: "CARTOLA",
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
        
        const previewContainer = document.getElementById('admin-cartola-preview-container');
        const tbody = document.getElementById('admin-table-cartola-preview-body');
        const btnExecuteMatch = document.getElementById('btn-global-execute-match');
        
        tbody.innerHTML = '';

        if (result.success && result.data && result.data.rows) {
            currentGlobalCartolaRows = result.data.rows;
            const sIniEl = document.getElementById('cartola-saldo-inicial');
            const sFinEl = document.getElementById('cartola-saldo-final');
            if (sIniEl && result.data.saldo_inicial !== null && result.data.saldo_inicial !== undefined) {
                sIniEl.value = Math.round(Number(result.data.saldo_inicial) || 0);
            }
            if (sFinEl && result.data.saldo_final !== null && result.data.saldo_final !== undefined) {
                sFinEl.value = Math.round(Number(result.data.saldo_final) || 0);
            }
            result.data.rows.forEach(row => {
                const tr = document.createElement('tr');
                
                let montoAbs = Math.abs(row.monto || 0);
                let isIngreso = false;
                if (row.tipo) {
                    isIngreso = row.tipo.toUpperCase() === "INGRESO" || row.tipo.toUpperCase() === "ABONO";
                } else if (row.monto > 0) {
                    isIngreso = true;
                }

                tr.innerHTML = `
                    <td style="color: #ccc;">${row.fecha || ''}</td>
                    <td style="color: #fff;">${row.descripcion || ''}</td>
                    <td style="text-align: right; color: ${!isIngreso ? '#f87171' : '#888'};">${!isIngreso ? '$' + montoAbs.toLocaleString('es-CL') : '-'}</td>
                    <td style="text-align: right; color: ${isIngreso ? '#4ade80' : '#888'};">${isIngreso ? '$' + montoAbs.toLocaleString('es-CL') : '-'}</td>
                `;
                tbody.appendChild(tr);
            });
            
            previewContainer.style.display = 'block';
            btnExecuteMatch.disabled = false;
            if (typeof actualizarCuadraturaPreviaCartola === 'function') actualizarCuadraturaPreviaCartola();
            
            dropZone.innerHTML = `<div style="font-size: 24px; margin-bottom: 5px;">✅</div>
                                  <div style="font-weight: 600; font-size: 14px; color: #4ade80;">Cartola procesada correctamente.</div>
                                  <div style="font-size: 12px; color: #aaa; margin-top: 5px;">Revisa la vista previa y haz clic en Aprobar y Conciliar.</div>`;
        } else {
            throw new Error(result.error || "Formato irreconocible.");
        }

    } catch (err) {
        console.error("Error procesando cartola:", window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(err) : 'cartola_error');
        alert(safeAdminError(err, 'No se pudo procesar la cartola. Intenta nuevamente.'));
        dropZone.innerHTML = originalHtml;
    }
}

window.actualizarCuadraturaPreviaCartola = function() {
    const statusEl = document.getElementById('cartola-cuadratura-status');
    if (!statusEl) return;
    const sIniRaw = document.getElementById('cartola-saldo-inicial')?.value.trim();
    const sFinRaw = document.getElementById('cartola-saldo-final')?.value.trim();
    if (!sIniRaw && !sFinRaw) {
        statusEl.style.color = '#cbd5e1';
        statusEl.textContent = 'Ingresa saldos para validar cuadratura';
        return;
    }
    if (!sIniRaw || !sFinRaw) {
        statusEl.style.color = '#fbbf24';
        statusEl.textContent = 'Completa ambos saldos (Inicial y Final)';
        return;
    }
    const inicial = Number(sIniRaw) || 0;
    const finalEsperado = Number(sFinRaw) || 0;
    let abonos = 0;
    let cargos = 0;
    (currentGlobalCartolaRows || []).forEach(row => {
        const monto = Math.abs(Number(row.monto) || 0);
        const tipo = String(row.tipo || row.cargoAbono || '').toUpperCase();
        const isIngreso = tipo === 'INGRESO' || tipo === 'ABONO' || (!tipo && Number(row.monto) > 0);
        if (isIngreso) abonos += monto;
        else cargos += monto;
    });
    const calculado = Math.round(inicial + abonos - cargos);
    const diff = Math.round(calculado - finalEsperado);
    if (Math.abs(diff) <= 1) {
        statusEl.style.color = '#4ade80';
        statusEl.textContent = `✅ Cuadra exacto ($${calculado.toLocaleString('es-CL')})`;
    } else {
        statusEl.style.color = '#f87171';
        statusEl.textContent = `❌ Descuadre: Calc $${calculado.toLocaleString('es-CL')} vs Final $${finalEsperado.toLocaleString('es-CL')} (Dif $${diff.toLocaleString('es-CL')})`;
    }
};

let activeConciliacionTab = 'pendientes';

window.switchConciliacionTab = function(tabName) {
    activeConciliacionTab = tabName === 'conciliados' ? 'conciliados' : 'pendientes';
    document.querySelectorAll('[data-concil-tab]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.concilTab === activeConciliacionTab);
    });
    const pendPanel = document.getElementById('concil-tab-pendientes');
    const concPanel = document.getElementById('concil-tab-conciliados');
    if (pendPanel) pendPanel.style.display = activeConciliacionTab === 'pendientes' ? 'block' : 'none';
    if (concPanel) concPanel.style.display = activeConciliacionTab === 'conciliados' ? 'block' : 'none';
};

window.reevaluarMatchesCartola = async function() {
    if (!globalConciliacionRut) return alert('Por favor carga un cliente primero.');
    const btn = document.getElementById('btn-reevaluar-matches-cartola');
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Re-evaluando...'; }

    try {
        const response = await fetch(`${API_BASE_URL}/admin/movimientos-reevaluar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ rutCliente: globalConciliacionRut })
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudieron re-evaluar los matches.', response.status));
            return;
        }
        alert(result.message || 'Matches re-evaluados correctamente.');
        await loadGlobalReconciliationData();
    } catch (e) {
        alert(safeAdminError(e, 'Error de conexión al re-evaluar matches.'));
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-sync-alt"></i> Re-evaluar matches'; }
    }
};

window.limpiarMovimientosPendientesCartola = async function() {
    if (!globalConciliacionRut) return alert('Por favor carga un cliente primero.');
    if (!confirm('¿Limpiar todos los movimientos bancarios SIN CONCILIAR y sus matches propuestos?\n\nLos movimientos ya conciliados y sus asientos contables NO se tocarán.')) return;

    const btn = document.getElementById('btn-limpiar-pendientes-cartola');
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Limpiando...'; }

    try {
        const response = await fetch(`${API_BASE_URL}/admin/movimientos-pendientes?rutCliente=${encodeURIComponent(globalConciliacionRut)}`, {
            method: 'DELETE',
            headers: { ...await adminAuthHeaders() }
        });
        const result = await response.json();
        if (!response.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudieron limpiar los movimientos pendientes.', response.status));
            return;
        }
        alert(result.message || 'Movimientos pendientes limpiados.');
        await loadGlobalReconciliationData();
    } catch (e) {
        alert(safeAdminError(e, 'Error de conexión al limpiar movimientos pendientes.'));
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-broom"></i> Limpiar pendientes'; }
    }
};

function formatBankAmountCell(mov) {
    const tipo = String(mov?.cargoAbono || '').trim().toUpperCase();
    const rawMonto = Number(mov?.monto || 0);
    const absMonto = Math.round(Math.abs(rawMonto));
    const isAbono = tipo === 'ABONO' || (!tipo && rawMonto > 0);
    const color = isAbono ? '#4ade80' : '#f87171';
    const prefix = isAbono ? '+' : '-';
    return `<span style="color: ${color}; font-weight: 600;">${prefix}$${absMonto.toLocaleString('es-CL')}</span>`;
}

async function loadGlobalReconciliationData() {
    const tbody = document.getElementById('global-table-reconciliation-body');
    const tbodyConc = document.getElementById('global-table-reconciled-body');
    if (!tbody || !globalConciliacionRut) return;

    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color: #888; padding: 20px;">Cargando movimientos...</td></tr>';
    if (tbodyConc) tbodyConc.innerHTML = '<tr><td colspan="5" style="text-align:center; color: #888; padding: 20px;">Cargando conciliados...</td></tr>';

    const periodoFiltro = document.getElementById('conciliacion-mes-filtro')?.value || '';

    try {
        const url = `${API_BASE_URL}/movimientos-cartola?rutCliente=${encodeURIComponent(globalConciliacionRut)}${periodoFiltro ? `&periodo=${encodeURIComponent(periodoFiltro)}` : ''}`;
        const response = await fetch(url);
        const result = await response.json();
        
        if (result.success) {
            const allMovimientos = result.movimientos || [];
            const movimientos = periodoFiltro
                ? allMovimientos.filter(m => String(m.fecha || '').startsWith(periodoFiltro))
                : allMovimientos;
            const facturas = result.facturas || [];
            const resumenBanco = result.resumenBanco || {};

            const conciliadosList = movimientos.filter(m => m.conciliado === true || String(m.conciliado) === 'true');
            const sinConciliar = movimientos.filter(m => !(m.conciliado === true || String(m.conciliado) === 'true'))
                .sort((a, b) => new Date(a.fecha) - new Date(b.fecha));

            const elCtas = document.getElementById('tesoreria-kpi-cuentas');
            const elTotal = document.getElementById('tesoreria-kpi-total');
            const elConc = document.getElementById('tesoreria-kpi-conciliados');
            const elPend = document.getElementById('tesoreria-kpi-pendientes');
            if (elCtas) elCtas.textContent = String(resumenBanco.cuentasBancariasCount || 1);
            if (elTotal) elTotal.textContent = String(movimientos.length);
            if (elConc) elConc.textContent = String(conciliadosList.length);
            if (elPend) elPend.textContent = String(sinConciliar.length);

            // Cuadro de Conciliación Bancaria (Cartola vs. Libro Mayor 1102)
            const elSaldoCart = document.getElementById('tesoreria-saldo-cartola');
            const elSaldoMay = document.getElementById('tesoreria-saldo-mayor');
            const elDiffBanco = document.getElementById('tesoreria-diff-banco');
            if (elSaldoCart) {
                elSaldoCart.textContent = resumenBanco.saldoFinalCartola !== null && resumenBanco.saldoFinalCartola !== undefined
                    ? `$${Number(resumenBanco.saldoFinalCartola).toLocaleString('es-CL')}${resumenBanco.cartolaCuadrada ? ' ✅' : ' ⚠️'}`
                    : 'Sin informar';
            }
            if (elSaldoMay) {
                elSaldoMay.textContent = `$${Number(resumenBanco.saldoMayorBanco || 0).toLocaleString('es-CL')}`;
            }
            if (elDiffBanco) {
                if (resumenBanco.diferenciaBancoMayor === null || resumenBanco.diferenciaBancoMayor === undefined) {
                    elDiffBanco.textContent = 'Ingresa saldo final en cartola';
                    elDiffBanco.style.color = '#94a3b8';
                } else {
                    const diffVal = Number(resumenBanco.diferenciaBancoMayor);
                    elDiffBanco.textContent = diffVal === 0 ? 'Cuadrado ($0)' : `$${diffVal.toLocaleString('es-CL')}`;
                    elDiffBanco.style.color = diffVal === 0 ? '#4ade80' : '#fbbf24';
                }
            }

            // Poblar tabla de Conciliados
            if (tbodyConc) {
                if (conciliadosList.length === 0) {
                    tbodyConc.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #888;">No hay movimientos conciliados en este período.</td></tr>';
                } else {
                    tbodyConc.innerHTML = '';
                    conciliadosList
                        .sort((a, b) => new Date(b.fecha) - new Date(a.fecha))
                        .forEach(mov => {
                            const refLabel = mov.conciliadoCon
                                || (mov.cuentaCodigo ? `${mov.cuentaCodigo} - ${mov.cuentaNombre || ''}` : '')
                                || (mov.facturaConciliadaId ? `Factura ${mov.facturaConciliadaId}` : 'Conciliado');
                            const asientoBadge = mov.asientoCodigo
                                ? `<span class="badge" style="background: rgba(45,212,191,0.14); color: #2dd4bf; border: 1px solid rgba(45,212,191,0.35);">${escapeDocHtml(mov.asientoCodigo)}</span>`
                                : (mov.asientoPagoId || mov.asientoId ? '<span class="badge" style="background: rgba(74,222,128,0.12); color: #4ade80;">Contabilizado</span>' : '<span style="color: #888;">-</span>');
                            const tr = document.createElement('tr');
                            tr.innerHTML = `
                                <td style="color: #aaa;">${escapeDocHtml(mov.fecha || '-')}</td>
                                <td style="color: white; font-weight: 500;">${escapeDocHtml(mov.glosaBanco || '-')}</td>
                                <td style="text-align: right;">${formatBankAmountCell(mov)}</td>
                                <td style="color: #cbd5e1; font-size: 12px;">${escapeDocHtml(refLabel)}</td>
                                <td style="text-align: right;">${asientoBadge}</td>
                            `;
                            tbodyConc.appendChild(tr);
                        });
                }
            }
            
            // Llenar la tabla de Facturas Pendientes
            const tbodyFacturas = document.getElementById('global-table-facturas-body');
            if (tbodyFacturas) {
                const facturasPendientes = facturas.filter(f => f.ESTADO !== 'CONCILIADO' && f.estado !== 'CONCILIADO');
                if (facturasPendientes.length === 0) {
                    tbodyFacturas.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #888;">No hay facturas pendientes.</td></tr>';
                } else {
                    tbodyFacturas.innerHTML = '';
                    facturasPendientes.forEach(f => {
                        const tr = document.createElement('tr');
                        const tipoStr = f.tipo || f.TIPO || 'Fac';
                        const folioStr = f.folio || f.FOLIO || '-';
                        const contraparteStr = f.nombre || f.razonSocial || f.RAZON_SOCIAL || f.RAZON_SOCIAL_RECEPTOR || f.RAZON_SOCIAL_EMISOR || f.razon_social || f.razon_social_contraparte || 'Desconocido';
                        const totalNum = Number(f.total || f.TOTAL || f.monto_total || f.MONTO_TOTAL || 0);
                        const saldoPend = f.saldoPendiente !== undefined && f.saldoPendiente !== null ? Number(f.saldoPendiente) : totalNum;
                        const estadoStr = f.ESTADO || f.estado || 'PENDIENTE';
                        const isParcial = String(estadoStr).toUpperCase() === 'PARCIAL' || (saldoPend > 0 && saldoPend < totalNum);
                        const montoDisplay = isParcial
                            ? `$${saldoPend.toLocaleString('es-CL')} <span style="font-size:11px; color:#93c5fd;">(de $${totalNum.toLocaleString('es-CL')})</span>`
                            : `$${totalNum.toLocaleString('es-CL')}`;
                        
                        tr.innerHTML = `
                            <td style="color: #aaa;">${tipoStr}</td>
                            <td style="color: white; font-weight: 500;">${folioStr}</td>
                            <td style="color: white;">${contraparteStr}</td>
                            <td style="color: white; text-align: right; font-weight: 600;">${montoDisplay}</td>
                            <td><span class="badge" style="background: ${isParcial ? 'rgba(96,165,250,0.18)' : 'rgba(255,193,7,0.1)'}; color: ${isParcial ? '#60a5fa' : '#ffc107'}; border: 1px solid ${isParcial ? '#60a5fa' : '#ffc107'};">${estadoStr}</span></td>
                        `;
                        tbodyFacturas.appendChild(tr);
                    });
                }
            }

            if (sinConciliar.length === 0) {
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #888;">No hay movimientos bancarios pendientes de conciliar.</td></tr>';
                return;
            }

            tbody.innerHTML = '';
            sinConciliar.forEach(mov => {
                let matchHtml = '<span class="badge" style="background: transparent; border: 1px solid #555; color: #888;">Sin match</span>';
                let actionsHtml = '-';

                if (mov.posibleMatch) {
                    if (mov.posibleMatch.tipoMatch === 'honorario' && mov.posibleMatch.boletaId) {
                        const folioLabel = mov.posibleMatch.folio ? `BHE N°${mov.posibleMatch.folio}` : 'BHE';
                        const receptorLabel = mov.posibleMatch.receptor ? ` — ${mov.posibleMatch.receptor}` : '';
                        const statusNote = mov.posibleMatch.yaCobrada
                            ? ' · Vincular banco'
                            : (mov.posibleMatch.esPagoParcial ? ` · Abono parcial (saldo $${Number(mov.posibleMatch.saldoRestanteEstimado || 0).toLocaleString('es-CL')})` : '');
                        matchHtml = `<span class="badge" style="background: rgba(20, 184, 166, 0.14); color: #2dd4bf; border: 1px solid #2dd4bf;">
                            🧾 Honorarios: ${escapeDocHtml(folioLabel)}${escapeDocHtml(receptorLabel)}${escapeDocHtml(statusNote)}
                        </span>`;
                        actionsHtml = `
                            <button class="btn btn-sm btn-success" title="Confirmar cruce con Honorarios" onclick="confirmMatchGlobal('${mov.id}', '${mov.posibleMatch.boletaId}', 'confirm', 'honorario')"><i class="fas fa-check"></i></button>
                            <button class="btn btn-sm btn-danger" title="Rechazar" onclick="confirmMatchGlobal('${mov.id}', '${mov.posibleMatch.boletaId}', 'reject', 'honorario')"><i class="fas fa-times"></i></button>
                        `;
                    } else if (mov.posibleMatch.tipoMatch === 'remuneracion' && mov.posibleMatch.liquidacionId) {
                        const trabLabel = mov.posibleMatch.trabajadorNombre || 'Trabajador';
                        const perLabel = mov.posibleMatch.periodo ? ` (${mov.posibleMatch.periodo})` : '';
                        matchHtml = `<span class="badge" style="background: rgba(59, 130, 246, 0.14); color: #60a5fa; border: 1px solid #60a5fa;">
                            👥 Remuneraciones: ${escapeDocHtml(trabLabel)}${escapeDocHtml(perLabel)}
                        </span>`;
                        actionsHtml = `
                            <button class="btn btn-sm btn-success" title="Confirmar cruce con Remuneraciones" onclick="confirmMatchGlobal('${mov.id}', '${mov.posibleMatch.liquidacionId}', 'confirm', 'remuneracion')"><i class="fas fa-check"></i></button>
                            <button class="btn btn-sm btn-danger" title="Rechazar" onclick="confirmMatchGlobal('${mov.id}', '${mov.posibleMatch.liquidacionId}', 'reject', 'remuneracion')"><i class="fas fa-times"></i></button>
                        `;
                    } else if (mov.posibleMatch.tipoMatch === 'f29' && mov.posibleMatch.f29Periodo) {
                        matchHtml = `<span class="badge" style="background: rgba(245, 158, 11, 0.14); color: #fbbf24; border: 1px solid #fbbf24;">
                            🏛️ Impuestos F29: ${escapeDocHtml(mov.posibleMatch.f29Periodo)}
                        </span>`;
                        actionsHtml = `
                            <button class="btn btn-sm btn-success" title="Confirmar pago F29" onclick="confirmMatchGlobal('${mov.id}', '${mov.posibleMatch.f29Periodo}', 'confirm', 'f29')"><i class="fas fa-check"></i></button>
                            <button class="btn btn-sm btn-danger" title="Rechazar" onclick="confirmMatchGlobal('${mov.id}', '${mov.posibleMatch.f29Periodo}', 'reject', 'f29')"><i class="fas fa-times"></i></button>
                        `;
                    } else if (mov.posibleMatch.tipoMatch === 'regla' || mov.posibleMatch.cuentaId) {
                        const icon = mov.posibleMatch.confianza === 'alta' ? '🔥' : '🤔';
                        const color = mov.posibleMatch.confianza === 'alta' ? '#8b5cf6' : '#c084fc';
                        const ctaCodigo = mov.posibleMatch.cuentaCodigo || '';
                        const ctaNombre = mov.posibleMatch.cuentaNombre || '';
                        
                        matchHtml = `<span class="badge" style="background: rgba(139, 92, 246, 0.1); color: ${color}; border: 1px solid ${color};">
                            ${icon} Regla IA: ${escapeDocHtml(ctaCodigo)} - ${escapeDocHtml(ctaNombre)}
                        </span>`;
                        
                        actionsHtml = `
                            <button class="btn btn-sm btn-success" title="Confirmar" onclick="confirmMatchGlobal('${mov.id}', '${mov.posibleMatch.cuentaId}', 'confirm', 'regla', '${escapeDocHtml(ctaNombre)}')"><i class="fas fa-check"></i></button>
                            <button class="btn btn-sm btn-danger" title="Rechazar" onclick="confirmMatchGlobal('${mov.id}', '${mov.posibleMatch.cuentaId}', 'reject', 'regla')"><i class="fas fa-times"></i></button>
                        `;
                    } else if (mov.posibleMatch.facturaId || mov.posibleMatch.tipoMatch === 'factura') {
                        const factura = facturas.find(f => f.id === mov.posibleMatch.facturaId);
                        if (factura) {
                            const icon = mov.posibleMatch.confianza === 'alta' ? '🔥' : '🤔';
                            const color = mov.posibleMatch.confianza === 'alta' ? '#4ade80' : '#ffc107';
                            const facFolio = factura.folio || factura.FOLIO || '';
                            const partialNote = mov.posibleMatch.esPagoParcial
                                ? ` · Abono Parcial (saldo $${Number(mov.posibleMatch.saldoRestanteEstimado || 0).toLocaleString('es-CL')})`
                                : '';
                            matchHtml = `<span class="badge" style="background: rgba(255,255,255,0.05); color: ${color}; border: 1px solid ${color};">
                                ${icon} Match IA: ${escapeDocHtml(factura.tipo || factura.TIPO || 'Fac')} N°${escapeDocHtml(String(facFolio))}${escapeDocHtml(partialNote)}
                            </span>`;
                            
                            actionsHtml = `
                                <button class="btn btn-sm btn-success" title="Confirmar" onclick="confirmMatchGlobal('${mov.id}', '${factura.id}', 'confirm', 'factura')"><i class="fas fa-check"></i></button>
                                <button class="btn btn-sm btn-danger" title="Rechazar" onclick="confirmMatchGlobal('${mov.id}', '${factura.id}', 'reject', 'factura')"><i class="fas fa-times"></i></button>
                            `;
                        }
                    }
                }
                
                if (actionsHtml === '-') {
                    let opcionesHtml = '<option value="">Seleccione cuenta...</option>';
                    if (window.maestroCuentas && window.maestroCuentas.length > 0) {
                        window.maestroCuentas
                            .filter(c => c.activa !== false && c.imputable !== false && String(c.codigo) !== '1102')
                            .forEach(c => {
                                opcionesHtml += `<option value="${escapeDocHtml(c.id)}" data-nombre="${escapeDocHtml(c.nombre)}">${escapeDocHtml(c.codigo)} - ${escapeDocHtml(c.nombre)} (${escapeDocHtml(c.tipo)})</option>`;
                            });
                    } else {
                        opcionesHtml += `<option value="">(No hay cuentas - configure el Plan)</option>`;
                    }

                    actionsHtml = `
                        <div style="display: flex; gap: 5px; align-items: center; justify-content: flex-end;">
                            <select id="cat-manual-${mov.id}" style="background: rgba(0,0,0,0.5); border: 1px solid #555; color: white; padding: 4px; border-radius: 4px; font-size: 12px; max-width: 150px;">
                                ${opcionesHtml}
                            </select>
                            <button class="btn btn-sm btn-primary" title="Clasificar Manualmente" onclick="manualConciliateGlobal('${mov.id}')">Clasificar</button>
                        </div>
                    `;
                }

                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td style="color: #aaa;">${escapeDocHtml(mov.fecha || '-')}</td>
                    <td style="color: white; font-weight: 500;">${escapeDocHtml(mov.glosaBanco || '-')}</td>
                    <td style="text-align: right;">${formatBankAmountCell(mov)}</td>
                    <td>${matchHtml}</td>
                    <td style="text-align: right;">${actionsHtml}</td>
                `;
                tbody.appendChild(tr);
            });
        }
    } catch (e) {
        console.error("Error al cargar movimientos globales:", e);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color: #ff6b6b;">Error de conexión</td></tr>';
    }
}

async function confirmMatchGlobal(movimientoId, targetId, action, tipoMatch = 'factura', cuentaNombre = '') {
    if (!confirm(action === 'confirm' ? '¿Confirmar este match?' : '¿Rechazar esta sugerencia?')) return;
    
    try {
        let endpoint = `${API_BASE_URL}/confirm-reconciliation`;
        let payload = { rutEmpresa: globalConciliacionRut, movimientoId, tipoMatch, action };

        if (tipoMatch === 'factura') {
            payload.facturaId = targetId;
        } else if (tipoMatch === 'honorario') {
            payload.boletaId = targetId;
        } else if (tipoMatch === 'remuneracion') {
            payload.liquidacionId = targetId;
        } else if (tipoMatch === 'f29') {
            payload.f29Periodo = targetId;
        } else if (tipoMatch === 'regla') {
            if (action === 'confirm') {
                endpoint = `${API_BASE_URL}/manual-reconciliation`;
                payload = { 
                    rutEmpresa: globalConciliacionRut, 
                    movimientoId, 
                    categoria: cuentaNombre, 
                    cuentaId: targetId, 
                    cuentaNombre 
                };
            } else {
                payload.facturaId = 'dummy';
            }
        }

        const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify(payload)
        });
        const result = await response.json();
        
        if (response.ok && result.success) {
            alert(action === 'confirm' ? (result.message || '¡Match confirmado y conciliado!') : 'Sugerencia rechazada.');
            await loadGlobalReconciliationData();
        } else {
            alert(safeAdminError(result.error, 'No se pudo guardar el resultado.', response.status));
        }
    } catch (e) {
        console.error('Error guardando match:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'match_error');
        alert(safeAdminError(e, 'Error de red.'));
    }
}

async function manualConciliateGlobal(movimientoId) {
    const select = document.getElementById(`cat-manual-${movimientoId}`);
    const cuentaId = select ? select.value : '';
    
    if (!cuentaId) {
        return alert("Por favor, selecciona una cuenta contable antes de clasificar.");
    }

    const cuentaNombre = select.options[select.selectedIndex].getAttribute('data-nombre');

    if (!confirm(`¿Clasificar este movimiento en la cuenta '${cuentaNombre}'?`)) return;

    try {
        const response = await fetch(`${API_BASE_URL}/manual-reconciliation`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ rutEmpresa: globalConciliacionRut, movimientoId, categoria: cuentaNombre, cuentaId, cuentaNombre })
        });
        const result = await response.json();
        
        if (response.ok && result.success) {
            alert(result.message || '¡Movimiento clasificado y conciliado exitosamente!');
            await loadGlobalReconciliationData();
        } else {
            alert(safeAdminError(result.error, 'No se pudo clasificar el movimiento.', response.status));
        }
    } catch (e) {
        console.error('Error clasificando movimiento:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'manual_reconcile_error');
        alert(safeAdminError(e, 'Error de red.'));
    }
}

// 5. EXPORTAR A EXCEL
function exportAdminToExcel() {
    if (!adminDataCache || adminDataCache.length === 0) {
        alert("No hay datos para exportar de este cliente.");
        return;
    }

    let pendientes = [];
    let sistema = [];
    let banco = [];

    adminDataCache.forEach(row => {
        const estado = String(row.ESTADO || '').trim().toUpperCase();
        const origen = String(row.ORIGEN || '').trim().toUpperCase();
        const monto = Number(row.MONTO) || 0;
        
        let formattedRow = {
            "FECHA": formatearFecha(row.FECHA),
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

    if (!isSheetJSLoaded()) {
        return;
    }

    try {
        var wb = window.XLSX.utils.book_new();
        var wsPendientes = window.XLSX.utils.json_to_sheet(pendientes);
        var wsSistema = window.XLSX.utils.json_to_sheet(sistema);
        var wsBanco = window.XLSX.utils.json_to_sheet(banco);

        window.XLSX.utils.book_append_sheet(wb, wsPendientes, "Pendientes");
        window.XLSX.utils.book_append_sheet(wb, wsSistema, "Conciliados (SISTEMA)");
        window.XLSX.utils.book_append_sheet(wb, wsBanco, "Conciliados (BANCO)");

        const fecha = new Date().toISOString().split('T')[0];
        window.XLSX.writeFile(wb, `Conciliacion_${currentClientRut}_${fecha}.xlsx`);
    } catch (e) {
        console.error(e);
        alert("Error al generar el Excel.");
    }
}

// UTILIDADES
function formatearMoneda(valor) {
    return new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(valor);
}

function formatearFecha(fechaStr) {
    if (!fechaStr) return '';
    try {
        const date = new Date(fechaStr);
        if (isNaN(date.getTime())) return fechaStr;
        return date.toLocaleDateString('es-CL');
    } catch(e) {
        return fechaStr;
    }
}


// ==========================================
// MÓDULO REMUNERACIONES - FLUJO COMPLETO
// ==========================================

window.adminTrabajadores = [];   // cache de trabajadores
window.currentPreviewData = null; // datos del preview actual

window.onRemuneracionesClientChange = function() {
    const filterSel = document.getElementById('admin-rem-filter-cliente');
    const empresaSel = document.getElementById('admin-rem-empresa');
    const selected = filterSel ? filterSel.value : '';
    if (empresaSel && selected) empresaSel.value = selected;
    window.adminTrabajadores = [];
    window.currentPreviewData = null;
    loadAdminRemuneraciones();
};

async function loadAdminRemuneraciones() {
    const tbody = document.getElementById('table-admin-rem-body');
    if (!tbody) return;

    const filterSel = document.getElementById('admin-rem-filter-cliente');
    const empresaSel = document.getElementById('admin-rem-empresa');
    const selectedClient = (filterSel && filterSel.value) || (empresaSel && empresaSel.value) || '';
    const caption = document.getElementById('admin-rem-client-caption');

    if (!selectedClient) {
        window.adminTrabajadores = [];
        if (caption) caption.textContent = 'Selecciona un cliente para consultar su nómina';
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 20px; color: #aaa;">Selecciona un cliente arriba para cargar únicamente su nómina de trabajadores.</td></tr>`;
        const liqBody = document.getElementById('table-liquidaciones-body');
        if (liqBody) liqBody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 15px; color: #888;">Selecciona un cliente para ver sus liquidaciones.</td></tr>`;
        return;
    }

    if (filterSel && filterSel.value !== selectedClient) filterSel.value = selectedClient;
    if (empresaSel && empresaSel.value !== selectedClient) empresaSel.value = selectedClient;
    if (caption) caption.textContent = `Cliente activo: ${selectedClient}`;

    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 20px;">⏳ Cargando trabajadores de ${escapeDocHtml(selectedClient)}...</td></tr>`;

    try {
        const response = await fetch(`${API_BASE_URL}/remuneraciones/trabajadores?clienteId=${encodeURIComponent(selectedClient)}`);
        const result = await response.json();

        if (!result.success || !result.data || result.data.length === 0) {
            window.adminTrabajadores = [];
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 20px; color: #ffc107;">No hay trabajadores registrados para ${escapeDocHtml(selectedClient)}.<br><small style="color:#888;">Usa "+ Nuevo Trabajador" o aprueba las solicitudes enviadas por este cliente.</small></td></tr>`;
            if (typeof window.updateNuevoTrabajadorEmployerContext === 'function') window.updateNuevoTrabajadorEmployerContext();
            loadLiquidaciones();
            return;
        }

        window.adminTrabajadores = result.data;
        if (typeof window.updateNuevoTrabajadorEmployerContext === 'function') window.updateNuevoTrabajadorEmployerContext();
        tbody.innerHTML = '';

        result.data.forEach((t, idx) => {
            const nombre = `${t.NOMBRES || ''} ${t.APELLIDO_PATERNO || ''}`.trim() || t.nombres || '-';
            const sueldo = (t.SUELDO_BASE || t.sueldo_base) ? '$' + Number(t.SUELDO_BASE || t.sueldo_base).toLocaleString('es-CL') : '-';
            const estadoVal = t.estadoValidacion || (t.ACTIVO === false ? 'pendiente_validacion' : 'aprobado');
            let estadoBadge = '<span class="badge" style="background:rgba(74,222,128,0.18);color:#4ade80;">Activo</span>';
            if (estadoVal === 'pendiente_validacion') {
                estadoBadge = '<span class="badge" style="background:rgba(255,193,7,0.2);color:#ffc107;">Pendiente validación</span>';
            } else if (estadoVal === 'observado') {
                estadoBadge = '<span class="badge" style="background:rgba(248,113,113,0.2);color:#f87171;">Observado</span>';
            }

            const tr = document.createElement('tr');
            const clientIdEsc = escapeDocHtml(t.clienteId || t.rutEmpresa || '');
            const workerIdEsc = escapeDocHtml(t.id || '');
            const approvalBtns = estadoVal !== 'aprobado'
                ? `<button onclick="validarTrabajadorCliente('${clientIdEsc}', '${workerIdEsc}', 'aprobar')" style="padding:6px 10px; background:#16a34a; border:none; border-radius:6px; color:white; font-size:12px; font-weight:600; cursor:pointer; margin-right:6px;">Aprobar</button>
                   <button onclick="validarTrabajadorCliente('${clientIdEsc}', '${workerIdEsc}', 'observar')" style="padding:6px 10px; background:transparent; border:1px solid #f87171; border-radius:6px; color:#f87171; font-size:12px; cursor:pointer; margin-right:6px;">Observar</button>`
                : '';

            tr.innerHTML = `
                <td style="font-size:13px; font-weight: 600;">${escapeDocHtml(t.rutEmpresa || '-')}</td>
                <td style="font-size:13px;">${workerIdEsc || '-'}</td>
                <td style="font-weight:600;">${escapeDocHtml(nombre)}</td>
                <td>${sueldo}</td>
                <td><span class="badge" style="background:rgba(2,186,156,0.15);color:#02ba9c;border:1px solid rgba(2,186,156,0.3);">${escapeDocHtml(t.TIPO_CONTRATO || t.tipo_contrato || '-')}</span></td>
                <td>${estadoBadge}</td>
                <td>
                    ${approvalBtns}
                    <button onclick="openVariablesModal(${idx})" style="padding:6px 12px; background:linear-gradient(135deg,#02ba9c,#018570); border:none; border-radius:6px; color:white; font-size:12px; font-weight:600; cursor:pointer;">
                        Procesar Mes
                    </button>
                </td>
            `;
            tbody.appendChild(tr);
        });

        // Cargar liquidaciones recientes
        loadLiquidaciones();

    } catch (error) {
        console.error('Error cargando trabajadores:', error);
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 20px; color: #ff6b6b;">Error de conexión con el servidor.</td></tr>`;
    }
}

window.validarTrabajadorCliente = async function(clienteId, trabajadorId, accion) {
    let observacion = '';
    if (accion === 'observar') {
        const input = prompt('Indica al cliente qué dato falta o debe corregir en la ficha del trabajador:', '');
        if (input === null || !input.trim()) return;
        observacion = input.trim();
    } else if (!confirm(`¿Aprobar y activar al trabajador ${trabajadorId} en nómina?`)) {
        return;
    }

    try {
        const res = await fetch(`${API_BASE_URL}/admin/trabajadores/${encodeURIComponent(clienteId)}/${encodeURIComponent(trabajadorId)}/aprobar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ accion, observacion })
        });
        const result = await res.json();
        if (res.ok && result.success) {
            alert(result.message || 'Estado del trabajador actualizado.');
            await Promise.all([loadAdminRemuneraciones(), loadAdminAlerts()]);
        } else {
            alert(safeAdminError(result.error, 'No se pudo validar el trabajador.', res.status));
        }
    } catch (error) {
        console.error('Error validando trabajador:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(error) : 'validate_worker_error');
        alert(safeAdminError(error, 'Error de conexión al validar el trabajador.'));
    }
};

window.updateNuevoTrabajadorEmployerContext = function() {
    const infoEl = document.getElementById('modal-trabajador-employer-context');
    const empresaSel = document.getElementById('admin-rem-empresa');
    const filterSel = document.getElementById('admin-rem-filter-cliente');
    if (!infoEl) return;

    const selectedRut = String((empresaSel && empresaSel.value) || (filterSel && filterSel.value) || '').trim();
    if (!selectedRut) {
        infoEl.textContent = 'Sin empleador seleccionado · Elige una empresa para registrar su trabajador.';
        return;
    }

    const displayName = typeof findAdminClientDisplayName === 'function' ? findAdminClientDisplayName(selectedRut) : '';
    const loadedRut = String((filterSel && filterSel.value) || '').trim();
    const sameAsLoaded = loadedRut && (
        window.SVClientDirectory
            ? window.SVClientDirectory.isSameClientRut(loadedRut, selectedRut)
            : loadedRut === selectedRut
    );
    const workerCount = Array.isArray(window.adminTrabajadores) ? window.adminTrabajadores.length : 0;
    const countLabel = sameAsLoaded
        ? `${workerCount} ${workerCount === 1 ? 'trabajador' : 'trabajadores'} en nómina`
        : 'Nómina no cargada para esta empresa';
    const employerLabel = displayName ? `${displayName} (${selectedRut})` : selectedRut;
    infoEl.textContent = `Empleador: ${employerLabel} · ${countLabel}`;
};

window.openNuevoTrabajadorModal = function() {
    const modal = document.getElementById('modal-nuevo-trabajador');
    if (!modal) return;
    const empresaSel = document.getElementById('admin-rem-empresa');
    const filterSel = document.getElementById('admin-rem-filter-cliente');
    const activeCtx = typeof getActiveGlobalClientContext === 'function' ? getActiveGlobalClientContext() : { clientId: '' };
    const preferredRut = (filterSel && filterSel.value) || activeCtx.clientId || '';
    if (empresaSel && preferredRut && typeof selectOptionByClientRut === 'function') {
        selectOptionByClientRut(empresaSel, preferredRut);
    } else if (empresaSel && preferredRut) {
        empresaSel.value = preferredRut;
    }
    window.updateNuevoTrabajadorEmployerContext();
    modal.style.display = 'flex';
};

window.closeNuevoTrabajadorModal = function() {
    const modal = document.getElementById('modal-nuevo-trabajador');
    if (modal) modal.style.display = 'none';
};

window.formatAndValidateWorkerRutInput = function(applyFormatting = true) {
    const input = document.getElementById('admin-rem-rut');
    const feedback = document.getElementById('admin-rem-rut-feedback');
    if (!input) return true;
    const raw = input.value.trim();
    if (!raw) {
        if (feedback) {
            feedback.textContent = 'Puedes escribirlo con o sin puntos/guión; se valida Módulo 11.';
            feedback.style.color = '#94a3b8';
        }
        return false;
    }
    if (!window.SVClientDirectory || typeof window.SVClientDirectory.validateRutDv !== 'function') {
        return true;
    }
    const check = window.SVClientDirectory.validateRutDv(raw);
    if (applyFormatting && check.formatted) {
        input.value = check.formatted;
    }
    if (feedback) {
        if (check.valid) {
            feedback.textContent = `RUT válido (${check.formatted}).`;
            feedback.style.color = '#4ade80';
        } else if (check.expectedDv) {
            feedback.textContent = `Dígito verificador inválido: para ese número corresponde -${check.expectedDv}.`;
            feedback.style.color = '#f87171';
        } else {
            feedback.textContent = 'Formato incompleto (ej: 18642310-0 o 18.642.310-0).';
            feedback.style.color = '#fbbf24';
        }
    }
    return check.valid;
};

function parseFechaFichaToIso(rawVal) {
    if (rawVal == null || rawVal === '') return '';
    if (typeof rawVal === 'number' && Number.isFinite(rawVal) && rawVal > 20000 && rawVal < 80000) {
        // Número serial de fecha Excel (base 1899-12-30)
        const utcMs = Math.round((rawVal - 25569) * 86400 * 1000);
        const dt = new Date(utcMs);
        if (!Number.isNaN(dt.getTime())) {
            return dt.toISOString().slice(0, 10);
        }
    }
    const str = String(rawVal).trim();
    const isoMatch = str.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
    if (isoMatch) {
        return `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    }
    const clMatch = str.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (clMatch) {
        return `${clMatch[3]}-${clMatch[2].padStart(2, '0')}-${clMatch[1].padStart(2, '0')}`;
    }
    return '';
}

function normalizeFichaKey(raw) {
    return String(raw || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '');
}

function matchSelectOptionFuzzy(selectId, rawValue, synonyms = {}) {
    const sel = document.getElementById(selectId);
    if (!sel || !rawValue) return false;
    const norm = normalizeFichaKey(rawValue);
    if (synonyms[norm]) {
        sel.value = synonyms[norm];
        return sel.value === synonyms[norm];
    }
    for (const opt of Array.from(sel.options)) {
        const vNorm = normalizeFichaKey(opt.value);
        const tNorm = normalizeFichaKey(opt.textContent);
        if (vNorm === norm || tNorm === norm || tNorm.includes(norm) || norm.includes(vNorm)) {
            sel.value = opt.value;
            return true;
        }
    }
    return false;
}

window.descargarFichaTrabajadorTemplate = function() {
    if (!window.XLSX) {
        return alert('La librería Excel no está disponible en este momento.');
    }
    const rows = [
        ['Campo', 'Valor', 'Formato / Valores sugeridos'],
        ['RUT Trabajador', '18.642.310-0', 'Con o sin puntos/guión (validado Módulo 11)'],
        ['Nombres', 'Matías Ignacio', 'Solo nombres'],
        ['Apellido Paterno', 'Fuentes', 'Obligatorio Previred / LRE'],
        ['Apellido Materno', 'Paredes', 'Obligatorio Previred / LRE'],
        ['Sexo', 'M', 'M (Masculino) | F (Femenino)'],
        ['Fecha Nacimiento', '1994-08-12', 'AAAA-MM-DD o DD-MM-AAAA'],
        ['Nacionalidad', 'CHILENA', 'CHILENA | EXTRANJERA'],
        ['Dirección', 'Av. Colón 450', 'Calle y número (Art. 10 CT)'],
        ['Comuna', 'San Bernardo', 'Comuna de domicilio'],
        ['Correo', 'matias.fuentes@correo.cl', 'Para envío de liquidación PDF'],
        ['Fecha de Ingreso', '2026-01-02', 'AAAA-MM-DD o DD-MM-AAAA'],
        ['Fecha de Contrato', '2026-01-02', 'AAAA-MM-DD o DD-MM-AAAA'],
        ['Tipo Contrato', 'INDEFINIDO', 'INDEFINIDO | PLAZO_FIJO | OBRA_FAENA'],
        ['Fecha Término', '', 'Obligatoria si es PLAZO_FIJO (AAAA-MM-DD)'],
        ['Jornada Laboral', 'COMPLETA_44', 'COMPLETA_44 | COMPLETA_42 | COMPLETA_40 | PARCIAL_30 | ART_22'],
        ['Cargo', 'Operario de Producción', 'Cargo o función'],
        ['Sueldo Base', 650000, 'Monto mensual en CLP sin puntos'],
        ['Tipo Gratificación', 'ART_50_TOPE', 'ART_50_TOPE | ART_47_ANUAL | SIN_GRATIFICACION'],
        ['Movilización', 35000, 'Haber no imponible mensual CLP'],
        ['Colación', 35000, 'Haber no imponible mensual CLP'],
        ['Cargas Familiares', 0, 'Número entero (0 o mayor)'],
        ['Tipo Trabajador', 'ACTIVO', 'ACTIVO | PENSIONADO_COTIZA | PENSIONADO_NO_COTIZA'],
        ['AFP', 'MODELO', 'CAPITAL | CUPRUM | HABITAT | MODELO | PLANVITAL | PROVIDA | UNO'],
        ['Salud', 'FONASA', 'FONASA | BANMEDICA | COLMENA | CONSALUD | CRUZBLANCA | NUEVAMASVIDA'],
        ['Plan Isapre (UF)', 0, '0 si es FONASA, o monto en UF (ej: 3.45)'],
        ['Banco', 'BancoEstado', 'Opcional para transferencia de sueldo'],
        ['Tipo de Cuenta', 'CUENTA_RUT', 'CUENTA_RUT | CUENTA_VISTA | CUENTA_CORRIENTE'],
        ['Número de Cuenta', '18642310', 'Opcional']
    ];
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = [{ wch: 24 }, { wch: 32 }, { wch: 58 }];
    XLSX.utils.book_append_sheet(wb, ws, 'Ficha Trabajador');
    XLSX.writeFile(wb, 'Ficha_Ingreso_Trabajador_SV.xlsx');
};

window.importarFichaTrabajador = async function(event) {
    const file = event && event.target && event.target.files ? event.target.files[0] : null;
    const statusEl = document.getElementById('admin-rem-ficha-status');
    if (!file) return;
    if (!window.XLSX) {
        alert('La librería Excel no está disponible para leer la ficha.');
        return;
    }

    try {
        const buffer = await file.arrayBuffer();
        const wb = XLSX.read(buffer, { type: 'array' });
        const firstSheet = wb.Sheets[wb.SheetNames[0]];
        const matrix = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });

        const kv = {};
        if (matrix.length >= 2) {
            const firstHeaderNorm = normalizeFichaKey(matrix[0][0]);
            const secondHeaderNorm = normalizeFichaKey(matrix[0][1]);
            const isVertical = (firstHeaderNorm === 'campo' || secondHeaderNorm === 'valor')
                || (matrix.length >= 4 && matrix[0].length <= 4);

            if (isVertical) {
                for (let i = 0; i < matrix.length; i += 1) {
                    const key = normalizeFichaKey(matrix[i][0]);
                    const val = matrix[i][1];
                    if (key && key !== 'campo' && val !== '' && val != null) {
                        kv[key] = val;
                    }
                }
            } else {
                const headers = matrix[0].map(normalizeFichaKey);
                const dataRow = matrix[1] || [];
                headers.forEach((h, idx) => {
                    if (h && dataRow[idx] !== '' && dataRow[idx] != null) {
                        kv[h] = dataRow[idx];
                    }
                });
            }
        }

        const pick = (...keys) => {
            for (const k of keys) {
                if (kv[k] !== undefined && kv[k] !== '') return kv[k];
            }
            return '';
        };

        let filled = 0;
        const setVal = (id, val) => {
            const el = document.getElementById(id);
            if (!el || val === '' || val == null) return false;
            el.value = String(val).trim();
            filled += 1;
            return true;
        };

        const rutVal = pick('rut_trabajador', 'rut', 'rut_empleado');
        if (setVal('admin-rem-rut', rutVal)) {
            window.formatAndValidateWorkerRutInput(true);
        }

        const nombresVal = pick('nombres', 'nombre');
        const apPatVal = pick('apellido_paterno', 'paterno');
        const apMatVal = pick('apellido_materno', 'materno');
        const nombreCompletoVal = pick('nombre_completo', 'trabajador', 'nombres_y_apellidos');
        if (nombresVal) {
            setVal('admin-rem-nombre', nombresVal);
            if (apPatVal) setVal('admin-rem-apellido-paterno', apPatVal);
            if (apMatVal) setVal('admin-rem-apellido-materno', apMatVal);
        } else if (nombreCompletoVal) {
            const parts = String(nombreCompletoVal).trim().split(/\s+/);
            if (parts.length >= 3) {
                setVal('admin-rem-nombre', parts.slice(0, -2).join(' '));
                setVal('admin-rem-apellido-paterno', parts[parts.length - 2]);
                setVal('admin-rem-apellido-materno', parts[parts.length - 1]);
            } else {
                setVal('admin-rem-nombre', parts[0] || '');
                if (parts[1]) setVal('admin-rem-apellido-paterno', parts.slice(1).join(' '));
            }
        }

        if (matchSelectOptionFuzzy('admin-rem-sexo', pick('sexo', 'genero'), { m: 'M', masculino: 'M', hombre: 'M', f: 'F', femenino: 'F', mujer: 'F' })) filled += 1;
        const fNac = parseFechaFichaToIso(pick('fecha_nacimiento', 'fecha_de_nacimiento', 'nacimiento'));
        if (fNac) setVal('admin-rem-fecha-nacimiento', fNac);
        if (matchSelectOptionFuzzy('admin-rem-nacionalidad', pick('nacionalidad'), { chilena: 'CHILENA', chileno: 'CHILENA', extranjera: 'EXTRANJERA', extranjero: 'EXTRANJERA' })) filled += 1;
        setVal('admin-rem-direccion', pick('direccion', 'direccion_particular', 'domicilio'));
        setVal('admin-rem-comuna', pick('comuna'));
        setVal('admin-rem-correo', pick('correo', 'email', 'correo_electronico'));

        const fIngreso = parseFechaFichaToIso(pick('fecha_de_ingreso', 'fecha_ingreso', 'ingreso'));
        const fContrato = parseFechaFichaToIso(pick('fecha_de_contrato', 'fecha_contrato', 'contrato'));
        const fTermino = parseFechaFichaToIso(pick('fecha_termino', 'fecha_de_termino', 'termino_contrato'));
        if (fIngreso) setVal('admin-rem-fecha-ingreso', fIngreso);
        if (fContrato) setVal('admin-rem-fecha', fContrato);
        else if (fIngreso) setVal('admin-rem-fecha', fIngreso);
        if (fTermino) setVal('admin-rem-fecha-termino', fTermino);

        if (matchSelectOptionFuzzy('admin-rem-tipo', pick('tipo_contrato', 'tipo_de_contrato'), {
            indefinido: 'INDEFINIDO', plazo_fijo: 'PLAZO_FIJO', fijo: 'PLAZO_FIJO', obra_faena: 'OBRA_FAENA', obra: 'OBRA_FAENA'
        })) filled += 1;

        if (matchSelectOptionFuzzy('admin-rem-jornada', pick('jornada_laboral', 'jornada', 'tipo_jornada'), {
            completa: 'COMPLETA_44', completa_44: 'COMPLETA_44', '44': 'COMPLETA_44', '44_hrs': 'COMPLETA_44',
            completa_42: 'COMPLETA_42', '42': 'COMPLETA_42', '42_hrs': 'COMPLETA_42',
            completa_40: 'COMPLETA_40', '40': 'COMPLETA_40', '40_hrs': 'COMPLETA_40',
            parcial: 'PARCIAL_30', parcial_30: 'PARCIAL_30', '30_hrs': 'PARCIAL_30',
            art_22: 'ART_22', articulo_22: 'ART_22', exento_art_22: 'ART_22'
        })) filled += 1;

        setVal('admin-rem-cargo', pick('cargo', 'cargo_funcion', 'funcion'));

        if (matchSelectOptionFuzzy('admin-rem-gratificacion', pick('tipo_gratificacion', 'gratificacion', 'gratificacion_legal'), {
            art_50_tope: 'ART_50_TOPE', art_50: 'ART_50_TOPE', mensual: 'ART_50_TOPE',
            art_47_anual: 'ART_47_ANUAL', art_47: 'ART_47_ANUAL', anual: 'ART_47_ANUAL',
            sin_gratificacion: 'SIN_GRATIFICACION', no: 'SIN_GRATIFICACION', ninguna: 'SIN_GRATIFICACION'
        })) filled += 1;

        const sueldoRaw = String(pick('sueldo_base', 'sueldo', 'sueldo_base_clp')).replace(/[^\d]/g, '');
        if (sueldoRaw) setVal('admin-rem-sueldo', sueldoRaw);
        const movRaw = String(pick('movilizacion', 'asignacion_movilizacion')).replace(/[^\d]/g, '');
        if (movRaw !== '') setVal('admin-rem-movilizacion', movRaw);
        const colRaw = String(pick('colacion', 'asignacion_colacion')).replace(/[^\d]/g, '');
        if (colRaw !== '') setVal('admin-rem-colacion', colRaw);
        const cargasRaw = String(pick('cargas_familiares', 'cargas')).replace(/[^\d]/g, '');
        if (cargasRaw !== '') setVal('admin-rem-cargas', cargasRaw);

        if (matchSelectOptionFuzzy('admin-rem-tipo-trabajador', pick('tipo_trabajador', 'calidad_previsional'), {
            activo: 'ACTIVO', pensionado_cotiza: 'PENSIONADO_COTIZA', pensionado_no_cotiza: 'PENSIONADO_NO_COTIZA'
        })) filled += 1;

        if (matchSelectOptionFuzzy('admin-rem-afp', pick('afp'))) filled += 1;
        if (matchSelectOptionFuzzy('admin-rem-salud', pick('salud', 'prevision_salud', 'isapre_fonasa'), {
            fonasa: 'FONASA', fonasa_7: 'FONASA', nueva_masvida: 'NUEVAMASVIDA', cruz_blanca: 'CRUZBLANCA'
        })) filled += 1;

        const planRaw = String(pick('plan_isapre_uf', 'plan_isapre', 'plan_uf')).replace(',', '.').replace(/[^0-9.]/g, '');
        if (planRaw !== '') setVal('admin-rem-plan', planRaw);

        setVal('admin-rem-banco', pick('banco'));
        if (matchSelectOptionFuzzy('admin-rem-tipo-cuenta', pick('tipo_de_cuenta', 'tipo_cuenta'), {
            cuenta_rut: 'CUENTA_RUT', cuentarrut: 'CUENTA_RUT', cuenta_vista: 'CUENTA_VISTA', vista: 'CUENTA_VISTA', cuenta_corriente: 'CUENTA_CORRIENTE', corriente: 'CUENTA_CORRIENTE'
        })) filled += 1;
        setVal('admin-rem-numero-cuenta', pick('numero_de_cuenta', 'numero_cuenta', 'n_cuenta'));

        if (statusEl) {
            statusEl.style.display = 'block';
            if (filled > 0) {
                statusEl.style.color = '#4ade80';
                statusEl.innerHTML = `<i class="fas fa-check-circle" style="margin-right: 5px;"></i>Ficha <strong>${escapeDocHtml(file.name)}</strong> cargada (${filled} campos autocompletados). Revisa y haz clic en Guardar Trabajador.`;
            } else {
                statusEl.style.color = '#fbbf24';
                statusEl.innerHTML = `<i class="fas fa-exclamation-triangle" style="margin-right: 5px;"></i>No se reconocieron campos en <strong>${escapeDocHtml(file.name)}</strong>. Usa el botón "Descargar Ficha (.xlsx)" como plantilla.`;
            }
        }
    } catch (err) {
        console.error('Error importando ficha trabajador:', err);
        if (statusEl) {
            statusEl.style.display = 'block';
            statusEl.style.color = '#f87171';
            statusEl.textContent = 'No se pudo leer el archivo seleccionado. Verifica que sea un Excel (.xlsx) o CSV válido.';
        }
    } finally {
        if (event && event.target) event.target.value = '';
    }
};

async function guardarTrabajador() {
    const btn = document.getElementById('btn-guardar-trabajador')
        || (typeof event !== 'undefined' && event && event.target && event.target.closest ? event.target.closest('button') : null);
    const btnText = btn ? btn.innerText : 'Guardar Trabajador';
    
    const rutEmpresa = document.getElementById('admin-rem-empresa').value.trim();
    window.formatAndValidateWorkerRutInput(true);
    const rutTrabajador = document.getElementById('admin-rem-rut').value.trim();
    const nombres = document.getElementById('admin-rem-nombre').value.trim();
    const apellidoPaterno = document.getElementById('admin-rem-apellido-paterno')?.value.trim() || '';
    const apellidoMaterno = document.getElementById('admin-rem-apellido-materno')?.value.trim() || '';
    const nombre = [nombres, apellidoPaterno, apellidoMaterno].filter(Boolean).join(' ');
    const sexo = document.getElementById('admin-rem-sexo')?.value || '';
    const fechaNacimiento = document.getElementById('admin-rem-fecha-nacimiento')?.value || '';
    const nacionalidad = document.getElementById('admin-rem-nacionalidad')?.value || 'CHILENA';
    const direccion = document.getElementById('admin-rem-direccion')?.value.trim() || '';
    const comuna = document.getElementById('admin-rem-comuna')?.value.trim() || '';
    const correo = document.getElementById('admin-rem-correo')?.value.trim() || '';
    const fechaIngreso = document.getElementById('admin-rem-fecha-ingreso')?.value || '';
    const fechaContrato = document.getElementById('admin-rem-fecha').value;
    const fechaTermino = document.getElementById('admin-rem-fecha-termino')?.value || '';
    const tipoContrato = document.getElementById('admin-rem-tipo').value;
    const jornada = document.getElementById('admin-rem-jornada')?.value || 'COMPLETA_44';
    const cargo = document.getElementById('admin-rem-cargo')?.value.trim() || '';
    const tipoGratificacion = document.getElementById('admin-rem-gratificacion')?.value || 'ART_50_TOPE';
    const sueldoBase = document.getElementById('admin-rem-sueldo').value;
    const movilizacion = document.getElementById('admin-rem-movilizacion')?.value || 0;
    const colacion = document.getElementById('admin-rem-colacion')?.value || 0;
    const cargasFamiliares = document.getElementById('admin-rem-cargas').value;
    const tipoTrabajador = document.getElementById('admin-rem-tipo-trabajador')?.value || 'ACTIVO';
    const afp = document.getElementById('admin-rem-afp').value;
    const salud = document.getElementById('admin-rem-salud').value;
    const planIsapre = document.getElementById('admin-rem-plan').value;
    const banco = document.getElementById('admin-rem-banco')?.value.trim() || '';
    const tipoCuenta = document.getElementById('admin-rem-tipo-cuenta')?.value || '';
    const numeroCuenta = document.getElementById('admin-rem-numero-cuenta')?.value.trim() || '';

    if (!rutEmpresa || !rutTrabajador || !nombres) {
        return alert("Por favor complete RUT Empresa, RUT Trabajador y Nombres.");
    }
    if (tipoContrato === 'PLAZO_FIJO' && !fechaTermino) {
        return alert("Para contratos a Plazo Fijo debes indicar la Fecha de Término.");
    }

    if (window.SVClientDirectory && typeof window.SVClientDirectory.validateRutDv === 'function') {
        const rutCheck = window.SVClientDirectory.validateRutDv(rutTrabajador);
        if (!rutCheck.valid) {
            return alert(rutCheck.expectedDv
                ? `RUT del trabajador inválido (Módulo 11). Para ese número el dígito verificador correcto es -${rutCheck.expectedDv}.`
                : `RUT del trabajador inválido: ${rutTrabajador}`);
        }
    }

    if (!confirmWriteAgainstActiveContext(rutEmpresa, '', 'el registro del trabajador')) return;

    try {
        if (btn) {
            btn.disabled = true;
            btn.innerText = "Guardando...";
        }
        
        const res = await fetch(`${API_BASE_URL}/remuneraciones/trabajadores/guardar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                clienteId: window.currentClientRut || rutEmpresa,
                rutEmpresa,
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
                fechaIngreso: fechaIngreso || fechaContrato,
                fechaContrato: fechaContrato || fechaIngreso,
                fechaTermino,
                tipoContrato,
                jornada,
                cargo,
                tipoGratificacion,
                sueldoBase,
                movilizacion,
                colacion,
                cargasFamiliares,
                tipoTrabajador,
                afp,
                salud,
                planIsapre,
                banco,
                tipoCuenta,
                numeroCuenta
            })
        });
        
        const data = await res.json();
        
        if (data.success) {
            alert("Trabajador registrado exitosamente.");
            [
                'admin-rem-rut', 'admin-rem-nombre', 'admin-rem-apellido-paterno', 'admin-rem-apellido-materno',
                'admin-rem-fecha-nacimiento', 'admin-rem-direccion', 'admin-rem-comuna', 'admin-rem-correo',
                'admin-rem-fecha-ingreso', 'admin-rem-fecha', 'admin-rem-fecha-termino', 'admin-rem-cargo',
                'admin-rem-sueldo', 'admin-rem-banco', 'admin-rem-numero-cuenta'
            ].forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
            ['admin-rem-movilizacion', 'admin-rem-colacion', 'admin-rem-cargas', 'admin-rem-plan'].forEach(id => {
                const el = document.getElementById(id); if (el) el.value = '0';
            });
            const statusEl = document.getElementById('admin-rem-ficha-status');
            if (statusEl) { statusEl.style.display = 'none'; statusEl.textContent = ''; }
            window.formatAndValidateWorkerRutInput(false);
            window.closeNuevoTrabajadorModal();
            if (typeof loadAdminRemuneraciones === 'function') loadAdminRemuneraciones();
        } else {
            alert(safeAdminError(data.error, 'No se pudo guardar el trabajador.', res.status));
        }
    } catch (e) {
        console.error('Error guardando trabajador:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'save_worker_error');
        alert(safeAdminError(e, 'Error de conexión al guardar trabajador.'));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerText = btnText;
        }
    }
}

function openVariablesModal(idx) {
    const t = window.adminTrabajadores[idx];
    if (!t) return;

    document.getElementById('var-trabajador-idx').value = idx;
    document.getElementById('var-cliente-id').value = t.clienteId || '';
    document.getElementById('var-trabajador-id').value = t.id || '';
    document.getElementById('var-trabajador-nombre').value = `${t.NOMBRES || ''} ${t.APELLIDO_PATERNO || ''}`.trim();

    // Período actual por defecto
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    document.getElementById('var-periodo').value = `${now.getFullYear()}-${mm}`;

    // Resetear campos
    document.getElementById('var-dias').value = 30;
    document.getElementById('var-he').value = 0;
    document.getElementById('var-bonos').value = 0;
    document.getElementById('var-anticipos').value = 0;
    document.getElementById('var-licencia').value = 'NO';

    document.getElementById('modal-variables-nomina').style.display = 'flex';

    // Si el cliente envió variables para este trabajador y período, precargarlas automáticamente
    const periodoActualVal = document.getElementById('var-periodo').value;
    if (t.clienteId && t.id && periodoActualVal) {
        fetch(`${API_BASE_URL}/admin/variables-cliente?clienteId=${encodeURIComponent(t.clienteId)}&periodo=${encodeURIComponent(periodoActualVal)}&rutTrabajador=${encodeURIComponent(t.id)}`)
            .then(r => r.json())
            .then(res => {
                if (res.success && Array.isArray(res.data) && res.data.length > 0) {
                    const v = res.data[0];
                    document.getElementById('var-dias').value = Math.max(0, 30 - (Number(v.ausencias) || 0));
                    document.getElementById('var-he').value = Number(v.horas_extras) || 0;
                    document.getElementById('var-bonos').value = Number(v.bonos) || 0;
                    document.getElementById('var-anticipos').value = Number(v.anticipos) || 0;
                }
            })
            .catch(() => {});
    }
}

async function previewNomina() {
    const btn = document.getElementById('btn-calcular-preview');
    if (!btn) return;
    btn.disabled = true;
    btn.innerText = '⏳ Calculando...';

    const clienteId = document.getElementById('var-cliente-id').value;
    const trabajadorId = document.getElementById('var-trabajador-id').value;
    const periodo = document.getElementById('var-periodo').value;
    const diasTrabajados = Number(document.getElementById('var-dias').value);

    const variables = {
        DIAS_AUSENTES: 30 - diasTrabajados,
        HORAS_EXTRAS: Number(document.getElementById('var-he').value),
        BONOS: Number(document.getElementById('var-bonos').value),
        ANTICIPOS: Number(document.getElementById('var-anticipos').value),
        LICENCIA: document.getElementById('var-licencia').value
    };

    try {
        const response = await fetch('/api/remuneraciones/preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ clienteId, trabajadorId, variables, periodo })
        });

        const result = await response.json();

        if (!result.success) {
            alert(safeAdminError(result.error, 'No se pudo calcular la liquidación.', response.status));
            return;
        }

        // Guardar para usar en generarPDFFinal (incluye variables para recálculo autoritativo en servidor)
        window.currentPreviewData = {
            clienteId,
            trabajadorId,
            periodo,
            variables,
            liquidacion: result.liquidacion,
            trabajadorNombre: result.trabajador?.nombre || trabajadorId,
            parametrosUsados: result.parametrosUsados
        };

        // Cerrar modal de variables y abrir preview
        document.getElementById('modal-variables-nomina').style.display = 'none';
        renderPreview(result);

    } catch (error) {
        console.error('Error en preview:', error);
        alert('❌ Error de conexión al calcular el preview.');
    } finally {
        btn.disabled = false;
        btn.innerText = '🔍 Calcular (Preview)';
    }
}

function renderPreview(result) {
    const liq = result.liquidacion || {};
    const trab = result.trabajador || {};
    const params = result.parametrosUsados || {};
    let calcMeta = {};
    try {
        calcMeta = typeof liq.parametrosUsados === 'string'
            ? JSON.parse(liq.parametrosUsados)
            : (liq.parametrosUsados && typeof liq.parametrosUsados === 'object' ? liq.parametrosUsados : {});
    } catch (_) {
        calcMeta = {};
    }

    const fmt = n => '$' + Math.round(Number(n || 0)).toLocaleString('es-CL');
    const row = (label, value, { bold = false, muted = false } = {}) => `
        <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; padding:7px 10px; border-bottom:1px solid #f1f5f9; ${bold ? 'background:#f8fafc; border-top:1px solid #e2e8f0; border-bottom:1px solid #e2e8f0; margin-top:2px;' : ''}">
            <span style="color:${bold ? '#111827' : (muted ? '#64748b' : '#334155')}; font-weight:${bold ? '700' : '500'}; font-size:${bold ? '13px' : '13px'};">${label}</span>
            <span style="font-weight:${bold ? '700' : '600'}; color:${bold ? '#111827' : '#1e293b'}; font-size:13px; font-variant-numeric:tabular-nums; white-space:nowrap;">${value}</span>
        </div>`;

    const afpLabel = calcMeta.nombreAfpAplicada
        ? `AFP ${calcMeta.nombreAfpAplicada}${Number(calcMeta.tasaAfpAplicada) > 0 ? ` (${Number(calcMeta.tasaAfpAplicada).toFixed(2)}%)` : ''}`
        : 'Cotización AFP';
    const saludLabel = trab.SISTEMA_SALUD || trab.sistemaSalud || 'FONASA / ISAPRE';
    const totalHaberes = Number(liq.total_haberes) || (Number(liq.total_imponible || 0) + Number(liq.haberes_no_imponibles || 0) + Number(liq.asignacion_familiar || 0));
    const totalDescuentosLegales = Number(liq.desc_afp || 0) + Number(liq.desc_salud || 0) + Number(liq.desc_cesantia || 0) + Number(liq.impuesto_unico || 0);
    const totalDescuentos = totalDescuentosLegales + Number(liq.anticipos || 0);
    const hasNoImponibles = (Number(liq.movilizacion || 0) > 0) || (Number(liq.colacion || 0) > 0) || (Number(liq.asignacion_familiar || 0) > 0);
    const diasTrabajados = liq.dias_trabajados != null ? liq.dias_trabajados : 30;
    const trabajadorFallback = window.currentPreviewData?.trabajadorNombre || window.currentPreviewData?.trabajadorId || '-';

    const html = `
        <!-- Antecedentes Trabajador y Período -->
        <div style="background:#f8fafc; border:1px solid #e2e8f0; border-left:4px solid #9c02ba; border-radius:10px; padding:14px 16px; margin-bottom:16px;">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
                <span style="font-size:11.5px; font-weight:700; color:#7e22ce; text-transform:uppercase; letter-spacing:0.4px;">Período ${window.currentPreviewData?.periodo || '-'}</span>
                <span style="font-size:11.5px; color:#475569; font-weight:600;">Días trabajados: ${diasTrabajados}</span>
            </div>
            <div style="font-size:16px; font-weight:700; color:#111827;">${trab?.nombre || trabajadorFallback}</div>
            <div style="font-size:12px; color:#475569; margin-top:4px; line-height:1.5;">
                RUT: <strong style="color:#1e293b;">${trab?.rut || liq.rut_trabajador || '-'}</strong>
                · Previsión: <strong style="color:#1e293b;">${calcMeta.nombreAfpAplicada || 'AFP'} / ${saludLabel}</strong><br>
                UF: <strong style="color:#1e293b;">$${Number(params.uf || 0).toLocaleString('es-CL')}</strong>
                · UTM: <strong style="color:#1e293b;">$${Number(params.utm || 0).toLocaleString('es-CL')}</strong>
            </div>
        </div>

        <!-- Haberes -->
        <div style="border:1px solid #e2e8f0; border-radius:10px; overflow:hidden; margin-bottom:12px; background:#ffffff;">
            <div style="background:#f1f5f9; border-bottom:1px solid #e2e8f0; padding:7px 10px; font-size:11px; font-weight:700; color:#166534; letter-spacing:0.8px;">HABERES IMPONIBLES</div>
            ${row('Sueldo Base Proporcional', fmt(liq.sueldo_base_prop))}
            ${Number(liq.monto_horas_extras) > 0 ? row('Horas Extras', fmt(liq.monto_horas_extras)) : ''}
            ${Number(liq.bonos) > 0 ? row('Bonos / Comisiones', fmt(liq.bonos)) : ''}
            ${Number(liq.gratificacion) > 0 ? row('Gratificación Legal', fmt(liq.gratificacion)) : ''}
            ${row('TOTAL IMPONIBLE', fmt(liq.total_imponible), { bold: true })}
            ${hasNoImponibles ? `
                <div style="background:#f8fafc; border-bottom:1px solid #e2e8f0; padding:6px 10px; font-size:10.5px; font-weight:700; color:#475569; letter-spacing:0.6px;">HABERES NO IMPONIBLES</div>
                ${Number(liq.movilizacion) > 0 ? row('Asignación de Movilización', fmt(liq.movilizacion)) : ''}
                ${Number(liq.colacion) > 0 ? row('Asignación de Colación', fmt(liq.colacion)) : ''}
                ${Number(liq.asignacion_familiar) > 0 ? row(`Asignación Familiar (${liq.cargas_familiares || 0} carga/s)`, fmt(liq.asignacion_familiar)) : ''}
                ${row('TOTAL HABERES', fmt(totalHaberes), { bold: true })}
            ` : ''}
        </div>

        <!-- Descuentos -->
        <div style="border:1px solid #e2e8f0; border-radius:10px; overflow:hidden; margin-bottom:14px; background:#ffffff;">
            <div style="background:#f1f5f9; border-bottom:1px solid #e2e8f0; padding:7px 10px; font-size:11px; font-weight:700; color:#991b1b; letter-spacing:0.8px;">DESCUENTOS LEGALES Y OTROS</div>
            ${row(afpLabel, fmt(liq.desc_afp))}
            ${row(`Salud (${saludLabel})`, fmt(liq.desc_salud))}
            ${Number(liq.adicional_isapre) > 0 ? row('↳ Adicional Pactado Isapre (incluido en Salud)', fmt(liq.adicional_isapre), { muted: true }) : ''}
            ${Number(liq.desc_cesantia) > 0 ? row('Seguro de Cesantía (AFC)', fmt(liq.desc_cesantia)) : ''}
            ${Number(liq.impuesto_unico) > 0 ? row('Impuesto Único 2ª Categoría', fmt(liq.impuesto_unico)) : ''}
            ${Number(liq.anticipos) > 0 ? row('Anticipos de Sueldo', fmt(liq.anticipos)) : ''}
            ${row('TOTAL DESCUENTOS', fmt(totalDescuentos), { bold: true })}
        </div>

        <!-- Resumen tributable -->
        <div style="display:flex; justify-content:space-between; font-size:12px; color:#475569; padding:0 4px 10px 4px; gap:10px; flex-wrap:wrap;">
            <span>Base Tributable: <strong style="color:#1e293b;">${fmt(liq.base_tributable)}</strong></span>
            <span>Total Haberes: <strong style="color:#166534;">${fmt(totalHaberes)}</strong></span>
            <span>Total Descuentos: <strong style="color:#b91c1c;">-${fmt(totalDescuentos)}</strong></span>
        </div>

        <!-- Líquido a Pagar -->
        <div style="background:#faf5ff; border:1.5px solid #9c02ba; border-radius:10px; padding:15px 18px; display:flex; justify-content:space-between; align-items:center; gap:12px;">
            <div>
                <div style="font-size:11px; font-weight:700; color:#7e22ce; letter-spacing:0.6px; text-transform:uppercase;">Alcance Líquido</div>
                <div style="font-size:15px; font-weight:700; color:#111827;">LÍQUIDO A PAGAR</div>
            </div>
            <span style="font-size:23px; font-weight:800; color:#9c02ba; font-variant-numeric:tabular-nums;">${fmt(liq.liquido_pago)}</span>
        </div>
        <div style="font-size:11.5px; color:#64748b; margin-top:10px; text-align:center; line-height:1.4;">
            Cálculo provisional sujeto a confirmación. Al emitir, el PDF oficial conforme al Art. 54 del Código del Trabajo quedará respaldado y contabilizado.
        </div>
    `;

    document.getElementById('preview-contenido').innerHTML = html;
    document.getElementById('modal-preview-nomina').style.display = 'flex';
}

function cerrarPreview() {
    document.getElementById('modal-preview-nomina').style.display = 'none';
    // Reabrir modal de variables conservando los valores actuales en edición
    document.getElementById('modal-variables-nomina').style.display = 'flex';
}

async function generarPDFFinal() {
    const btn = document.getElementById('btn-generar-pdf-final');
    if (!btn) return;
    btn.disabled = true;
    btn.innerText = '⏳ Generando PDF...';

    if (!window.currentPreviewData) {
        alert('Error: no hay datos de preview disponibles.');
        btn.disabled = false;
        btn.innerText = '✅ Confirmar y Generar PDF';
        return;
    }

    try {
        const response = await fetch('/api/remuneraciones/generar-pdf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify(window.currentPreviewData)
        });

        const result = await response.json();

        if (!result.success) {
            alert(safeAdminError(result.error, 'No se pudo generar el PDF.', response.status));
            return;
        }

        // Cerrar ambos modales
        document.getElementById('modal-preview-nomina').style.display = 'none';
        document.getElementById('modal-variables-nomina').style.display = 'none';

        // Caso 1: Storage disponible → usar Signed URL
        if (result.urlPDF) {
            alert('✅ ¡Liquidación generada y guardada en la nube!\n\nDescargando PDF...');
            descargarPDF(result.urlPDF, window.currentPreviewData.clienteId);

        // Caso 2: Sin Storage nube (plan Spark / modo local) → descarga directa desde base64
        } else if (result.pdfBase64) {
            alert('✅ ¡Liquidación generada exitosamente!\n\nEl PDF se descargará ahora y quedó respaldado en el sistema.');
            const byteChars = atob(result.pdfBase64);
            const byteNums = new Array(byteChars.length);
            for (let i = 0; i < byteChars.length; i++) byteNums[i] = byteChars.charCodeAt(i);
            const blob = new Blob([new Uint8Array(byteNums)], { type: 'application/pdf' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = result.filename || `liquidacion_${window.currentPreviewData.periodo}_${window.currentPreviewData.trabajadorId}.pdf`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        }

        // Recargar tabla de liquidaciones
        loadLiquidaciones();
        window.currentPreviewData = null;

    } catch (error) {
        console.error('Error generando PDF:', error);
        alert('❌ Error de conexión al generar el PDF.');
    } finally {
        btn.disabled = false;
        btn.innerText = '✅ Confirmar y Generar PDF';
    }
}

async function loadLiquidaciones() {
    const tbody = document.getElementById('table-liquidaciones-body');
    if (!tbody) return;
    const selectedClient = document.getElementById('admin-rem-filter-cliente')?.value || document.getElementById('admin-rem-empresa')?.value || '';
    if (!selectedClient) {
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:15px; color:#888;">Selecciona un cliente para ver sus liquidaciones.</td></tr>`;
        return;
    }
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:15px; color:#888;">Cargando liquidaciones de ${escapeDocHtml(selectedClient)}...</td></tr>`;

    try {
        const res = await fetch(`${API_BASE_URL}/remuneraciones/lista-liquidaciones`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clienteId: selectedClient })
        });
        const data = await res.json();
        const allLiqs = (data.success && Array.isArray(data.data)) ? data.data : [];

        if (allLiqs.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:15px; color:#888;">No hay liquidaciones generadas aún.</td></tr>`;
            return;
        }

        tbody.innerHTML = '';
        allLiqs.forEach(liq => {
            const fecha = liq.generadoEn?._seconds ? new Date(liq.generadoEn._seconds * 1000).toLocaleDateString('es-CL') : '-';
            const liquido = liq.liquidacion?.liquido_pago ? '$' + Number(liq.liquidacion.liquido_pago).toLocaleString('es-CL') : '-';
            
            let btnDescarga = '<span style="color:#555; font-size:12px;">N/A</span>';
            if (liq.urlPDF) {
                btnDescarga = `<button onclick="descargarPDF('${liq.urlPDF}','${liq.clienteId}')" style="padding:5px 12px; background:rgba(233,30,140,0.15); border:1px solid rgba(233,30,140,0.4); border-radius:6px; color:#e91e8c; font-size:12px; cursor:pointer;">📥 PDF</button>`;
            } else if (liq.pdfBase64) {
                btnDescarga = `<button onclick="descargarPDFBase64('${liq.pdfBase64}','liquidacion_${liq.periodo}_${liq.trabajadorId}.pdf')" style="padding:5px 12px; background:rgba(2,186,156,0.15); border:1px solid rgba(2,186,156,0.4); border-radius:6px; color:#02ba9c; font-size:12px; cursor:pointer;">📥 Descargar</button>`;
            }

            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td><span class="badge" style="background:rgba(233,30,140,0.15);color:#e91e8c;border:1px solid rgba(233,30,140,0.3);">${liq.periodo || '-'}</span></td>
                <td style="font-weight:500;">${liq.trabajadorNombre || liq.trabajadorId || '-'}</td>
                <td style="color:#02ba9c; font-weight:700;">${liquido}</td>
                <td style="color:#888; font-size:12px;">${fecha}</td>
                <td>
                    ${btnDescarga}
                </td>
            `;
            tbody.appendChild(tr);
        });

    } catch (error) {
        console.error('Error cargando liquidaciones:', error);
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:15px; color:#ff6b6b;">Error al cargar liquidaciones.</td></tr>`;
    }
}

async function descargarPDF(filePath, clienteId) {
    try {
        const authHeaders = await adminAuthHeaders();

        const response = await fetch('/api/remuneraciones/descargar-pdf', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...authHeaders
            },
            body: JSON.stringify({ filePath, clienteId })
        });

        const result = await response.json();

        if (!response.ok || !result.success || (!result.url && !result.pdfBase64)) {
            alert(safeAdminError(result.error, 'No se pudo generar el enlace de descarga.', response.status));
            return;
        }

        if (result.url) {
            window.open(result.url, '_blank');
        } else if (result.pdfBase64) {
            descargarPDFBase64(result.pdfBase64, result.filename || 'liquidacion.pdf');
        }

    } catch (error) {
        console.error('Error descargando PDF:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(error) : 'download_pdf_error');
        alert(safeAdminError(error, 'Error de conexión al descargar el PDF.'));
    }
}

function descargarPDFBase64(base64Data, filename) {
    try {
        const byteChars = atob(base64Data);
        const byteNums = new Array(byteChars.length);
        for (let i = 0; i < byteChars.length; i++) byteNums[i] = byteChars.charCodeAt(i);
        const blob = new Blob([new Uint8Array(byteNums)], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
    } catch (e) {
        console.error('Error finalizando conciliación:', e);
        alert('Error al finalizar la conciliación.');
    }
}

let isAdminDocumentDeleteInFlight = false;

window.onAdminDeleteModeChange = function() {
    const selected = document.querySelector('input[name="admin-delete-doc-mode"]:checked');
    const mode = selected ? selected.value : 'portal_only';
    const warningBox = document.getElementById('admin-delete-drive-warning');
    const driveConfirm = document.getElementById('admin-delete-drive-confirm');
    const confirmBtn = document.getElementById('btn-confirm-admin-delete-doc');

    if (mode === 'trash_drive') {
        if (warningBox) warningBox.style.display = 'block';
        if (confirmBtn) {
            confirmBtn.textContent = 'Eliminar y mover a papelera Drive';
            confirmBtn.disabled = !(driveConfirm && driveConfirm.checked);
        }
    } else {
        if (warningBox) warningBox.style.display = 'none';
        if (driveConfirm) driveConfirm.checked = false;
        if (confirmBtn) {
            confirmBtn.textContent = 'Eliminar del portal';
            confirmBtn.disabled = false;
        }
    }
};

window.closeAdminDeleteDocModal = function() {
    const modal = document.getElementById('admin-delete-doc-modal');
    if (modal) modal.style.display = 'none';
    const idInput = document.getElementById('admin-delete-doc-id');
    const clientInput = document.getElementById('admin-delete-doc-client-id');
    const driveConfirm = document.getElementById('admin-delete-drive-confirm');
    const portalRadio = document.querySelector('input[name="admin-delete-doc-mode"][value="portal_only"]');
    if (idInput) idInput.value = '';
    if (clientInput) clientInput.value = '';
    if (driveConfirm) driveConfirm.checked = false;
    if (portalRadio) portalRadio.checked = true;
    window.onAdminDeleteModeChange();
};

window.deleteDocumentAdmin = function(documentoId) {
    if (!documentoId) return;
    const modal = document.getElementById('admin-delete-doc-modal');
    const doc = (window.documentosGlobalesCache || []).find(item => item.id === documentoId) || null;

    if (!modal) {
        if (!confirm('¿Eliminar este documento solo del portal? (Se mantendrá el respaldo en Google Drive)')) return;
        executeAdminDocumentDeleteRequest(documentoId, doc ? doc.clienteId : null, 'portal_only');
        return;
    }

    const nameEl = document.getElementById('admin-delete-doc-name');
    const clientEl = document.getElementById('admin-delete-doc-client');
    const idInput = document.getElementById('admin-delete-doc-id');
    const clientInput = document.getElementById('admin-delete-doc-client-id');
    const portalRadio = document.querySelector('input[name="admin-delete-doc-mode"][value="portal_only"]');
    const driveConfirm = document.getElementById('admin-delete-drive-confirm');

    if (nameEl) nameEl.textContent = (doc && doc.nombreArchivo) ? doc.nombreArchivo : documentoId;
    if (clientEl) clientEl.textContent = (doc && (doc.clienteNombre || doc.clienteId)) ? `${doc.clienteNombre || ''} ${doc.clienteId ? `(${doc.clienteId})` : ''}`.trim() : 'Cliente asociado';
    if (idInput) idInput.value = documentoId;
    if (clientInput) clientInput.value = (doc && doc.clienteId) ? doc.clienteId : '';
    if (portalRadio) portalRadio.checked = true;
    if (driveConfirm) driveConfirm.checked = false;
    window.onAdminDeleteModeChange();
    modal.style.display = 'flex';
};

window.confirmAdminDeleteDocument = async function() {
    if (isAdminDocumentDeleteInFlight) return;
    const documentoId = document.getElementById('admin-delete-doc-id')?.value || '';
    const clienteId = document.getElementById('admin-delete-doc-client-id')?.value || null;
    const selected = document.querySelector('input[name="admin-delete-doc-mode"]:checked');
    const mode = selected ? selected.value : 'portal_only';
    const driveConfirm = document.getElementById('admin-delete-drive-confirm');

    if (!documentoId) return;
    if (mode === 'trash_drive' && !(driveConfirm && driveConfirm.checked)) {
        alert('Debes confirmar explícitamente que deseas mover el respaldo de Google Drive a la papelera.');
        return;
    }

    await executeAdminDocumentDeleteRequest(documentoId, clienteId, mode);
};

async function executeAdminDocumentDeleteRequest(documentoId, clienteId, mode) {
    if (isAdminDocumentDeleteInFlight) return;
    const cachedDoc = (window.documentosGlobalesCache || []).find(item => item.id === documentoId) || null;
    const resolvedClientId = clienteId || (cachedDoc && cachedDoc.clienteId) || '';
    const resolvedClientName = (cachedDoc && cachedDoc.clienteNombre) || '';
    const deleteActionLabel = mode === 'trash_drive'
        ? 'la eliminación del documento (portal y papelera Drive)'
        : 'la eliminación del documento del portal';

    if (resolvedClientId && !confirmWriteAgainstActiveContext(resolvedClientId, resolvedClientName, deleteActionLabel)) {
        return;
    }

    const confirmBtn = document.getElementById('btn-confirm-admin-delete-doc');
    isAdminDocumentDeleteInFlight = true;
    if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.textContent = 'Eliminando...';
    }

    try {
        const authHeaders = await adminAuthHeaders();
        const res = await fetch(`${API_BASE_URL}/documentos/${encodeURIComponent(documentoId)}`, {
            method: 'DELETE',
            headers: {
                'Content-Type': 'application/json',
                ...authHeaders
            },
            body: JSON.stringify({
                mode: mode === 'trash_drive' ? 'trash_drive' : 'portal_only',
                deleteFromDrive: mode === 'trash_drive',
                ...(clienteId ? { clienteId } : {})
            })
        });

        const data = await res.json().catch(() => null);
        if (!data) {
            alert('Error: El servidor no respondió correctamente. Verifica que el backend esté reiniciado y en ejecución.');
            return;
        }

        if (res.ok && data.success) {
            window.closeAdminDeleteDocModal();
            if (document.getElementById('view-documental')?.style.display !== 'none') {
                loadDocumentosGlobales();
            }
            if (document.getElementById('view-bandeja')?.style.display !== 'none') {
                loadBandejaPendientes();
            }
            if (data.partialFailure || data.driveAction === 'failed') {
                alert(`⚠️ ${data.warning || data.message || 'Eliminado del portal, pero falló el envío a la papelera en Google Drive.'}`);
            } else if (data.driveAction === 'trashed') {
                alert('✅ Documento eliminado del portal y enviado a la papelera de Google Drive.');
            }
            return;
        }

        alert(formatAdminDocumentError(data, res.status, 'No se pudo eliminar el documento.'));
    } catch (e) {
        console.error('Error eliminando documento:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'delete_doc_error');
        alert(safeAdminError(e, 'Error de conexión con el servidor al intentar eliminar.'));
    } finally {
        isAdminDocumentDeleteInFlight = false;
        window.onAdminDeleteModeChange();
    }
}




// ==========================================
// GENERADORES DE ENTREGABLES (FASE 3)
// ==========================================

function formatMesAnoExport(val) {
    if (!val) return "-";
    const strVal = String(val);
    if (strVal.includes('T')) {
        return strVal.split('T')[0].substring(0, 7); // De "2026-06-01T..." a "2026-06"
    }
    return strVal;
}

async function fetchLiquidaciones() {
    try {
        const response = await fetch(`${API_BASE_URL}/get-liquidaciones`);
        const result = await response.json();
        if (result.success && result.data && result.data.length > 0) {
            return result.data;
        }
        alert("No hay liquidaciones procesadas para generar archivos. Procesa la nómina primero.");
        return null;
    } catch (e) {
        console.error(e);
        alert("Error al conectar con el servidor para obtener liquidaciones.");
        return null;
    }
}

async function generateLibroRemuneraciones() {
    const data = await fetchLiquidaciones();
    if (!data) return;

    // Formatear data para Excel
    const worksheetData = data.map(row => ({
        "RUT Empresa": row.RUT_EMPRESA,
        "Mes/Año": formatMesAnoExport(row.MES_AÑO),
        "RUT Trabajador": row.RUT_TRABAJADOR,
        "Días Trabajados": row.DIAS_TRABAJADOS,
        "Sueldo Base Proporcional": row.SUELDO_BASE_PROP,
        "Horas Extras": row.HORAS_EXTRAS,
        "Gratificación": row.GRATIFICACION,
        "Bonos": row.BONOS,
        "Total Imponible": row.TOTAL_IMPONIBLE,
        "Descuento AFP": row.DESC_AFP,
        "Descuento Salud": row.DESC_SALUD,
        "Descuento Cesantía": row.DESC_CESANTIA,
        "Impuesto Único": row.IMPUESTO_UNICO,
        "Anticipos": row.ANTICIPOS,
        "Líquido a Pago": row.LIQUIDO_PAGO
    }));

    if (!isSheetJSLoaded()) {
        return;
    }

    const worksheet = window.XLSX.utils.json_to_sheet(worksheetData);
    const workbook = window.XLSX.utils.book_new();
    window.XLSX.utils.book_append_sheet(workbook, worksheet, "Libro de Remuneraciones");
    
    // Descargar
    window.XLSX.writeFile(workbook, `Libro_Remuneraciones_${new Date().getTime()}.xlsx`);
}

async function generatePreviredCSV() {
    const clienteId = document.getElementById('admin-rem-filter-cliente')?.value || currentClientRut || '';
    const periodo = document.getElementById('var-periodo')?.value || new Date().toISOString().slice(0, 7);
    if (!clienteId) {
        alert('Selecciona un cliente de 1ª Categoría en Remuneraciones para exportar el archivo Previred.');
        return;
    }
    try {
        const response = await fetch(`/api/remuneraciones/previred?clienteId=${encodeURIComponent(clienteId)}&periodo=${encodeURIComponent(periodo)}`, {
            headers: await adminAuthHeaders()
        });
        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            alert(safeAdminError(errData.error, 'No se pudo generar el archivo plano Previred (105 campos).', response.status));
            return;
        }
        const csvText = await response.text();
        const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
        const link = document.createElement('a');
        const url = URL.createObjectURL(blob);
        link.setAttribute('href', url);
        link.setAttribute('download', `Previred_${clienteId.replace(/[^0-9kK]/g, '')}_${periodo}.csv`);
        link.style.visibility = 'hidden';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        alert(`Archivo plano Previred (105 campos) descargado para ${periodo}.`);
    } catch (error) {
        alert(safeAdminError(error, 'Error de conexión al exportar archivo Previred.'));
    }
}

async function generatePDFLiquidaciones() {
    const data = await fetchLiquidaciones();
    if (!data) return;

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    
    data.forEach((row, index) => {
        if (index > 0) {
            doc.addPage();
        }

        // Diseño clásico de Liquidación de Sueldo
        doc.setFontSize(16);
        doc.setFont("helvetica", "bold");
        doc.text("LIQUIDACIÓN DE SUELDO", 105, 20, { align: "center" });

        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        doc.text(`Empresa: RUT ${row.RUT_EMPRESA}`, 14, 35);
        doc.text(`Período: ${formatMesAnoExport(row.MES_AÑO)}`, 14, 42);
        
        doc.text(`Trabajador: RUT ${row.RUT_TRABAJADOR}`, 120, 35);
        doc.text(`Días Trabajados: ${row.DIAS_TRABAJADOS}`, 120, 42);

        doc.line(14, 48, 196, 48);

        // Haberes
        doc.setFont("helvetica", "bold");
        doc.text("HABERES", 14, 55);
        doc.setFont("helvetica", "normal");
        doc.text("Sueldo Base Proporcional:", 14, 65); doc.text(`$${row.SUELDO_BASE_PROP.toLocaleString('es-CL')}`, 90, 65, { align: "right" });
        doc.text("Horas Extras:", 14, 72); doc.text(`$${row.HORAS_EXTRAS.toLocaleString('es-CL')}`, 90, 72, { align: "right" });
        doc.text("Gratificación Legal:", 14, 79); doc.text(`$${row.GRATIFICACION.toLocaleString('es-CL')}`, 90, 79, { align: "right" });
        doc.text("Bonos:", 14, 86); doc.text(`$${row.BONOS.toLocaleString('es-CL')}`, 90, 86, { align: "right" });
        
        doc.setFont("helvetica", "bold");
        doc.text("Total Imponible:", 14, 95); doc.text(`$${row.TOTAL_IMPONIBLE.toLocaleString('es-CL')}`, 90, 95, { align: "right" });

        // Descuentos
        doc.text("DESCUENTOS LEGALES", 120, 55);
        doc.setFont("helvetica", "normal");
        doc.text("AFP:", 120, 65); doc.text(`$${row.DESC_AFP.toLocaleString('es-CL')}`, 196, 65, { align: "right" });
        doc.text("Salud:", 120, 72); doc.text(`$${row.DESC_SALUD.toLocaleString('es-CL')}`, 196, 72, { align: "right" });
        doc.text("Seguro Cesantía:", 120, 79); doc.text(`$${row.DESC_CESANTIA.toLocaleString('es-CL')}`, 196, 79, { align: "right" });
        doc.text("Impuesto Único:", 120, 86); doc.text(`$${row.IMPUESTO_UNICO.toLocaleString('es-CL')}`, 196, 86, { align: "right" });
        doc.text("Anticipos:", 120, 93); doc.text(`$${row.ANTICIPOS.toLocaleString('es-CL')}`, 196, 93, { align: "right" });

        const totalDescuentos = row.DESC_AFP + row.DESC_SALUD + row.DESC_CESANTIA + row.IMPUESTO_UNICO + row.ANTICIPOS;
        doc.setFont("helvetica", "bold");
        doc.text("Total Descuentos:", 120, 102); doc.text(`$${totalDescuentos.toLocaleString('es-CL')}`, 196, 102, { align: "right" });

        doc.line(14, 110, 196, 110);

        // Líquido a Pagar
        doc.setFontSize(14);
        doc.text("LÍQUIDO A PAGAR:", 100, 125, { align: "right" });
        doc.text(`$${row.LIQUIDO_PAGO.toLocaleString('es-CL')}`, 110, 125);

        // Firmas
        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        doc.line(40, 180, 90, 180);
        doc.text("Firma Empleador", 65, 185, { align: "center" });
        
        doc.line(120, 180, 170, 180);
        doc.text("Firma Trabajador", 145, 185, { align: "center" });
        
        doc.setFontSize(8);
        doc.setTextColor(150);
        doc.text("Generado automáticamente por Motor de Nómina SV Contabilidades", 105, 280, { align: "center" });
        doc.setTextColor(0);
    });

    doc.save(`Liquidaciones_${new Date().getTime()}.pdf`);
}

// ==========================================
// MÓDULO DE IMPUESTOS (FASE 1)
// ==========================================

window.facturasDTE = []; // Almacena facturas antes de enviarlas

document.addEventListener('DOMContentLoaded', () => {
    const btnLoadTaxProfile = document.getElementById('btn-load-tax-profile');
    if (btnLoadTaxProfile) {
        btnLoadTaxProfile.addEventListener('click', loadTaxProfile);
    }

    const btnManualDte = document.getElementById('btn-manual-dte');
    if (btnManualDte) btnManualDte.addEventListener('click', () => document.getElementById('modal-manual-dte').style.display='flex');

    const btnSaveManual = document.getElementById('btn-save-manual');
    if (btnSaveManual) btnSaveManual.addEventListener('click', saveManualDte);

    const csvVentas = document.getElementById('csv-ventas');
    if (csvVentas) csvVentas.addEventListener('change', (e) => handleCsvDte(e, 'VENTA'));

    const csvCompras = document.getElementById('csv-compras');
    if (csvCompras) csvCompras.addEventListener('change', (e) => handleCsvDte(e, 'COMPRA'));

    const btnLoadClientDte = document.getElementById('btn-load-client-dte');
    if (btnLoadClientDte) btnLoadClientDte.addEventListener('click', loadPendingClientDTEs);

    const btnProcessEngine = document.getElementById('btn-process-engine');
    if (btnProcessEngine) btnProcessEngine.addEventListener('click', processMotorCentral);
});

async function loadPendingClientDTEs() {
    if (!currentClientRut) {
        alert("Primero selecciona un cliente desde el Directorio.");
        return;
    }

    const btn = document.getElementById('btn-load-client-dte');
    btn.innerText = "⏳ Cargando...";
    btn.disabled = true;

    try {
        const response = await fetch(`${API_BASE_URL}/get-facturas-pendientes`);
        const result = await response.json();

        if (result.success && result.data) {
            // Filtrar facturas de este cliente
            const facturasCliente = result.data.filter(f => f.RUT_EMPRESA === currentClientRut);
            
            if (facturasCliente.length === 0) {
                alert("No hay facturas pendientes enviadas por este cliente.");
            } else {
                // Setear el mes (usando el de la primera factura)
                if(facturasCliente[0].MES_AÑO) {
                    document.getElementById('dte-mes').value = facturasCliente[0].MES_AÑO;
                }

                // Transformar y pushear al arreglo
                facturasCliente.forEach(f => {
                    window.facturasDTE.push({
                        tipoReg: f.TIPO_REG,
                        fecha: f.FECHA,
                        rut: f.RUT_CLI_PROV,
                        razon: f.RAZON,
                        folio: f.FOLIO,
                        tipoDoc: f.TIPO_DOC,
                        neto: Number(f.NETO) || 0,
                        iva: Number(f.IVA) || 0,
                        total: Number(f.TOTAL) || 0,
                        categoria: f.TIPO_REG === 'VENTA' ? 'Ingreso por Ventas' : 'Gasto General',
                        _rowIndex: f._rowIndex // Importante para luego marcarla como procesada
                    });
                });
                renderDteTable();
                alert(`Se han cargado ${facturasCliente.length} facturas enviadas por el cliente.`);
            }
        } else {
            alert("Error al cargar facturas.");
        }
    } catch (error) {
        console.error(error);
        alert("Error de red al cargar facturas pendientes.");
    } finally {
        btn.innerText = "📥 Cargar Enviadas por Cliente";
        btn.disabled = false;
    }
}

function renderDteTable() {
    const tbody = document.querySelector('#table-dte-preview tbody');
    tbody.innerHTML = '';
    
    if (window.facturasDTE.length === 0) {
        tbody.innerHTML = '<tr id="row-empty-dte"><td colspan="8" style="text-align: center; color: #888; font-style: italic;">Sube un CSV o ingresa manualmente para comenzar a clasificar.</td></tr>';
        document.getElementById('lbl-total-ventas').innerText = `$0`;
        document.getElementById('lbl-total-compras').innerText = `$0`;
        return;
    }

    let totVentas = 0;
    let totCompras = 0;

    window.facturasDTE.forEach((f, idx) => {
        if(f.tipoReg === 'VENTA') totVentas += f.neto;
        if(f.tipoReg === 'COMPRA') totCompras += f.neto;

        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><span style="font-size:11px; padding:2px 6px; border-radius:4px; background:${f.tipoReg==='VENTA'?'rgba(74,222,128,0.2)':'rgba(255,107,107,0.2)'}; color:${f.tipoReg==='VENTA'?'#4ade80':'#ff6b6b'}">${f.tipoReg}</span></td>
            <td>${f.fecha}</td>
            <td>${f.rut}</td>
            <td style="max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;" title="${f.razon}">${f.razon}</td>
            <td>${f.folio}</td>
            <td>$${f.total.toLocaleString('es-CL')}</td>
            <td>
                <select class="form-input dte-category-select" data-idx="${idx}" style="padding:4px; font-size:11px; background:rgba(0,0,0,0.5); color:white;">
                    <option value="Mercadería/Costo" style="color:black;" ${f.categoria==='Mercadería/Costo'?'selected':''}>Mercadería/Costo</option>
                    <option value="Gasto Operacional" style="color:black;" ${f.categoria==='Gasto Operacional'?'selected':''}>Gasto Operacional</option>
                    <option value="Activo Fijo" style="color:black;" ${f.categoria==='Activo Fijo'?'selected':''}>Activo Fijo</option>
                    <option value="Ingreso del Giro" style="color:black;" ${f.categoria==='Ingreso del Giro'?'selected':''}>Ingreso del Giro</option>
                    <option value="Honorarios" style="color:black;" ${f.categoria==='Honorarios'?'selected':''}>Honorarios</option>
                    <option value="Remuneraciones" style="color:black;" ${f.categoria==='Remuneraciones'?'selected':''}>Remuneraciones</option>
                    <option value="Otros" style="color:black;" ${f.categoria==='Otros'?'selected':''}>Otros</option>
                </select>
            </td>
            <td><button class="btn-secondary" onclick="removeDte(${idx})" style="padding:4px 8px; font-size:11px; color:#ff6b6b; border:1px solid #ff6b6b; background:transparent;">X</button></td>
        `;
        tbody.appendChild(tr);
    });

    document.querySelectorAll('.dte-category-select').forEach(sel => {
        sel.addEventListener('change', (e) => {
            const idx = e.target.getAttribute('data-idx');
            window.facturasDTE[idx].categoria = e.target.value;
        });
    });

    document.getElementById('lbl-total-ventas').innerText = `$${totVentas.toLocaleString('es-CL')}`;
    document.getElementById('lbl-total-compras').innerText = `$${totCompras.toLocaleString('es-CL')}`;
}

window.removeDte = function(idx) {
    window.facturasDTE.splice(idx, 1);
    renderDteTable();
};

function saveManualDte() {
    const f = {
        tipoReg: document.getElementById('man-tipo-reg').value,
        tipoDoc: document.getElementById('man-tipo-doc').value,
        fecha: document.getElementById('man-fecha').value,
        folio: document.getElementById('man-folio').value,
        rut: document.getElementById('man-rut').value,
        razon: document.getElementById('man-razon').value,
        neto: Number(document.getElementById('man-neto').value),
        iva: Number(document.getElementById('man-iva').value),
        total: Number(document.getElementById('man-total').value),
        categoria: document.getElementById('man-tipo-reg').value === 'VENTA' ? 'Ingreso del Giro' : 'Gasto Operacional'
    };
    if(!f.fecha || !f.rut || !f.total) return alert("Complete al menos fecha, rut y total");
    
    window.facturasDTE.push(f);
    document.getElementById('modal-manual-dte').style.display='none';
    renderDteTable();
}

function handleCsvDte(event, tipoReg) {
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

        if (idxNeto === -1 || idxTotal === -1) return alert("No se encontraron columnas de Montos en el CSV.");

        let procesados = 0;
        for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(sep).map(c => c.replace(/"/g, '').trim());
            if (cols.length > idxNeto) {
                const f = {
                    tipoReg: tipoReg,
                    tipoDoc: idxTipoDoc > -1 ? cols[idxTipoDoc] : '33',
                    fecha: idxFecha > -1 ? cols[idxFecha] : new Date().toISOString().split('T')[0],
                    folio: idxFolio > -1 ? cols[idxFolio] : 'S/N',
                    rut: idxRut > -1 ? cols[idxRut] : '0-0',
                    razon: idxRazon > -1 ? cols[idxRazon] : 'Proveedor/Cliente Genérico',
                    neto: Number(cols[idxNeto]) || 0,
                    iva: idxIva > -1 ? Number(cols[idxIva]) : 0,
                    total: Number(cols[idxTotal]) || 0,
                    categoria: tipoReg === 'VENTA' ? 'Ingreso del Giro' : 'Mercadería/Costo'
                };
                
                // Auto-clasificación básica IA (heurística)
                const rz = f.razon.toLowerCase();
                if(rz.includes('entel') || rz.includes('movistar') || rz.includes('wom') || rz.includes('aguas') || rz.includes('enel') || rz.includes('cge')) f.categoria = 'Gasto Operacional';
                if(rz.includes('sodimac') || rz.includes('easy') || rz.includes('construmart')) f.categoria = 'Mercadería/Costo';

                if(f.neto > 0 || f.total > 0) {
                    window.facturasDTE.push(f);
                    procesados++;
                }
            }
        }
        renderDteTable();
        alert(`CSV procesado. Se cargaron ${procesados} facturas en la tabla de clasificación.`);
    };
    reader.readAsText(file);
}

async function processMotorCentral() {
    const rut = document.getElementById('imp-rut-cliente').value;
    const mes = document.getElementById('dte-mes').value;
    const remanente = document.getElementById('dte-remanente').value;
    const tasaStr = document.getElementById('lbl-tasa-ppm').innerText;
    
    if(!rut || !mes) return alert("Debe seleccionar RUT y Mes/Año");
    if(window.facturasDTE.length === 0) return alert("No hay facturas para procesar.");

    const tasaPPM = parseFloat(tasaStr.replace('%', '')) / 100;

    const btn = document.getElementById('btn-process-engine');
    btn.disabled = true;
    btn.innerText = "🚀 Enviando al Motor...";

    try {
        const payload = {
            rutEmpresa: rut,
            mesAno: mes,
            remanenteAnterior: Number(remanente) || 0,
            tasaPPM: tasaPPM || 0,
            facturas: window.facturasDTE,
            rowIndexes: window.facturasDTE.map(f => f._rowIndex).filter(i => i)
        };

        const response = await fetch(`${API_BASE_URL}/procesar-facturas`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify(payload)
        });

        const result = await response.json();

        if (result.success) {
            alert("¡Éxito! Los DTE quedaron guardados, se generaron los asientos contables y el F29. El portal cliente verá los datos al actualizar sus módulos.");
            window.facturasDTE = [];
            renderDteTable();
            
            // Refrescar perfil para ver nuevo remanente si hubiese
            loadTaxProfile();
        } else {
            alert(safeAdminError(result.error, 'No se pudieron procesar los DTEs.', response.status));
        }
    } catch(e) {
        console.error('Error procesando DTEs:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'motor_error');
        alert(safeAdminError(e, 'Error de conexión al servidor.'));
    } finally {
        btn.disabled = false;
        btn.innerHTML = "🚀 Procesar al Motor Central";
    }
}

window.currentF29Calculation = null;

function formatF29Money(value) {
    const num = Math.round(Number(value) || 0);
    return num < 0 ? `-$${Math.abs(num).toLocaleString('es-CL')}` : `$${num.toLocaleString('es-CL')}`;
}

function readPropuestaSiiInputs() {
    const propuesta = {};
    document.querySelectorAll('.f29-sii-input').forEach(input => {
        const code = input.getAttribute('data-code');
        const val = input.value.trim();
        if (code && val !== '') {
            propuesta[code] = Number(val);
        }
    });
    return propuesta;
}

window.recalcularContrasteSiiEnVivo = function() {
    if (!window.currentF29Calculation || !window.currentF29Calculation.calculado) return;
    const calc = window.currentF29Calculation.calculado;
    const codigos = calc.codigos || {};
    let hasAny = false;
    let diffs = 0;

    document.querySelectorAll('.f29-sii-input').forEach(input => {
        const code = input.getAttribute('data-code');
        const svVal = Math.round(Number(codigos[code]?.monto) || 0);
        const raw = input.value.trim();
        const diffCell = document.getElementById(`f29-diff-${code}`);
        const statusCell = document.getElementById(`f29-status-${code}`);

        if (raw === '') {
            if (diffCell) { diffCell.textContent = '—'; diffCell.style.color = '#888'; }
            if (statusCell) { statusCell.innerHTML = '<span style="color:#888; font-size:12px;">Sin contrastar</span>'; }
            return;
        }

        hasAny = true;
        const siiVal = Math.round(Number(raw) || 0);
        const diff = svVal - siiVal;
        const cuadra = Math.abs(diff) <= 10;
        if (!cuadra) diffs++;

        if (diffCell) {
            diffCell.textContent = formatF29Money(diff);
            diffCell.style.color = cuadra ? '#4ade80' : '#f87171';
            diffCell.style.fontWeight = '700';
        }
        if (statusCell) {
            statusCell.innerHTML = cuadra
                ? '<span class="badge" style="background:rgba(74,222,128,0.18); color:#4ade80;">Cuadra con SII</span>'
                : `<span class="badge" style="background:rgba(248,113,113,0.2); color:#f87171;">Diferencia (${diff > 0 ? 'SV > SII' : 'SII > SV'})</span>`;
        }
    });

    const badge = document.getElementById('f29-contraste-badge');
    if (badge) {
        if (!hasAny) {
            badge.style.background = 'rgba(255,255,255,0.08)';
            badge.style.color = '#cbd5e1';
            badge.textContent = 'Sin propuesta SII ingresada';
        } else if (diffs === 0) {
            badge.style.background = 'rgba(74,222,128,0.2)';
            badge.style.color = '#4ade80';
            badge.textContent = '✅ Cuadrado con propuesta SII';
        } else {
            badge.style.background = 'rgba(248,113,113,0.22)';
            badge.style.color = '#f87171';
            badge.textContent = `⚠️ ${diffs} diferencia(s) con propuesta SII`;
        }
    }
};

window.copiarCalculoSvAPropuestaSii = function() {
    if (!window.currentF29Calculation || !window.currentF29Calculation.calculado) return;
    const codigos = window.currentF29Calculation.calculado.codigos || {};
    document.querySelectorAll('.f29-sii-input').forEach(input => {
        const code = input.getAttribute('data-code');
        if (codigos[code] !== undefined) {
            input.value = Math.round(Number(codigos[code].monto) || 0);
        }
    });
    recalcularContrasteSiiEnVivo();
};

window.limpiarPropuestaSii = function() {
    document.querySelectorAll('.f29-sii-input').forEach(input => { input.value = ''; });
    recalcularContrasteSiiEnVivo();
};

window.calcularF29DesdeRegistros = async function(useCustomParams = false) {
    const rut = document.getElementById('imp-rut-cliente')?.value;
    const periodoInput = document.getElementById('f29-periodo');
    if (periodoInput && !periodoInput.value) {
        periodoInput.value = new Date().toISOString().slice(0, 7);
    }
    const periodo = periodoInput?.value;

    if (!rut) {
        alert('Selecciona un cliente para calcular el F29.');
        return;
    }

    const btn = document.getElementById('btn-load-tax-profile');
    const originalHtml = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Calculando...';
    }

    const body = { rutCliente: rut, periodo };
    if (useCustomParams) {
        const ppmVal = document.getElementById('f29-param-ppm')?.value;
        const remVal = document.getElementById('f29-param-remanente')?.value;
        const impUnicoVal = document.getElementById('f29-param-imp-unico')?.value;
        const honVal = document.getElementById('f29-param-honorarios')?.value;
        const utmVal = document.getElementById('f29-param-utm')?.value;
        const usoComunVal = document.getElementById('f29-param-uso-comun')?.value;
        if (ppmVal !== '' && ppmVal !== undefined) body.tasaPPM = Number(ppmVal) / 100;
        if (remVal !== '' && remVal !== undefined) {
            body.remanenteAnterior = Number(remVal);
            body.remanenteEsManual = true;
        }
        if (impUnicoVal !== '' && impUnicoVal !== undefined) body.impuestoUnicoManual = Number(impUnicoVal);
        if (honVal !== '' && honVal !== undefined) body.retencionHonorariosManual = Number(honVal);
        if (utmVal !== '' && utmVal !== undefined) body.utmActual = Number(utmVal);
        if (usoComunVal !== '' && usoComunVal !== undefined) body.factorUsoComun = Number(usoComunVal) / 100;
        body.propuestaSii = readPropuestaSiiInputs();
    }

    try {
        const response = await fetch(`${API_BASE_URL}/admin/f29/calcular`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify(body)
        });
        const rawText = await response.text();
        let data = null;
        try { data = JSON.parse(rawText); } catch (_) {}

        if (!data || !response.ok || !data.success) {
            alert(safeAdminError(data && data.error, 'No se pudo calcular el F29.', response.status));
            return;
        }

        window.currentF29Calculation = data;
        renderF29Workspace(data, useCustomParams);
        cargarHistorialF29Admin(rut);
    } catch (e) {
        console.error('Error calculando F29:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'calc_f29_error');
        alert(safeAdminError(e, 'Error de conexión al calcular el F29.'));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = originalHtml;
        }
    }
};

function renderF29Workspace(data, preserveParamInputs = false) {
    const container = document.getElementById('tax-profile-container');
    const workspace = document.getElementById('f29-workspace');
    const dteProcessor = document.getElementById('dte-processor');
    if (container) container.style.display = 'block';
    if (workspace) workspace.style.display = 'block';
    if (dteProcessor) dteProcessor.style.display = 'block';

    const cli = data.cliente || {};
    const calc = data.calculado || {};
    const resDocs = calc.resumenDocumentos || {};

    document.getElementById('lbl-regimen').textContent = cli.regimenTributario || 'Pro Pyme General (14 D3)';
    document.getElementById('lbl-afecto-iva').textContent = cli.afectoIVA ? 'Sí' : 'No (Exento)';
    document.getElementById('lbl-tasa-ppm').textContent = `${((Number(calc.tasaPPM) || 0) * 100).toFixed(2)}%`;
    const docsCountEl = document.getElementById('f29-lbl-docs-count');
    if (docsCountEl) {
        docsCountEl.textContent = `${resDocs.cantidadVentas || 0} ventas · ${resDocs.cantidadCompras || 0} compras · ${resDocs.cantidadLiquidaciones || 0} liq.`;
    }

    if (!preserveParamInputs) {
        const panelCuad = document.getElementById('f29-cuadratura-panel');
        if (panelCuad) { panelCuad.style.display = 'none'; panelCuad.innerHTML = ''; }
        const chkPpm = document.getElementById('f29-check-ppm');
        const chkRem = document.getElementById('f29-check-remanente');
        if (chkPpm) chkPpm.checked = false;
        if (chkRem) chkRem.checked = false;
        document.getElementById('f29-param-ppm').value = ((Number(calc.tasaPPM) || 0) * 100).toFixed(2);
        document.getElementById('f29-param-remanente').value = Math.round(Number(calc.remanenteAnterior) || 0);
        document.getElementById('f29-param-imp-unico').value = Math.round(Number(calc.impuestoUnico) || 0);
        document.getElementById('f29-param-honorarios').value = Math.round(Number(calc.retencionHonorarios) || 0);
        document.getElementById('f29-param-utm').value = calc.utmActual ? Math.round(Number(calc.utmActual)) : '';
    }

    const estadoPeriodo = String(data.estadoPeriodo || 'ABIERTO').toUpperCase();
    const lockBadge = document.getElementById('f29-periodo-lock-badge');
    const btnCerrar = document.getElementById('btn-f29-cerrar-periodo');
    const btnReabrir = document.getElementById('btn-f29-reabrir-periodo');
    const isLocked = estadoPeriodo === 'CERRADO' || estadoPeriodo === 'DECLARADO';
    const isClosed = isLocked;
    if (lockBadge) {
        lockBadge.textContent = isLocked ? `🔒 Período ${estadoPeriodo}` : 'Período ABIERTO';
        lockBadge.style.background = isLocked ? 'rgba(248,113,113,0.2)' : 'rgba(74,222,128,0.18)';
        lockBadge.style.color = isLocked ? '#f87171' : '#4ade80';
    }
    if (btnCerrar) btnCerrar.style.display = isLocked ? 'none' : 'inline-block';
    if (btnReabrir) btnReabrir.style.display = isLocked ? 'inline-block' : 'none';

    const estadoBadge = document.getElementById('f29-estado-actual-badge');
    if (estadoBadge) {
        const saved = data.registroGuardado;
        estadoBadge.textContent = saved ? `Guardado: ${saved.estado.toUpperCase()}${saved.folioSii ? ` · Folio ${saved.folioSii}` : ''}` : 'Borrador (aún sin guardar)';
        estadoBadge.style.background = saved && ['declarado', 'pagado'].includes(saved.estado) ? 'rgba(74,222,128,0.2)' : 'rgba(255,193,7,0.18)';
        estadoBadge.style.color = saved && ['declarado', 'pagado'].includes(saved.estado) ? '#4ade80' : '#ffc107';
    }
    if (data.registroGuardado && !preserveParamInputs) {
        document.getElementById('f29-save-estado').value = data.registroGuardado.estado || 'borrador';
        document.getElementById('f29-save-folio').value = data.registroGuardado.folioSii || '';
        document.getElementById('f29-save-obs').value = data.registroGuardado.observaciones || '';
    } else if (!preserveParamInputs) {
        document.getElementById('f29-save-estado').value = 'borrador';
        document.getElementById('f29-save-folio').value = '';
        document.getElementById('f29-save-obs').value = '';
    }

    // Advertencias
    const advBox = document.getElementById('f29-advertencias');
    if (advBox) {
        const advs = calc.advertencias || [];
        if (advs.length > 0) {
            advBox.style.display = 'block';
            advBox.innerHTML = `<div style="background:rgba(245,158,11,0.14); border:1px solid rgba(245,158,11,0.4); color:#fcd34d; padding:12px 14px; border-radius:8px; font-size:13px;">${advs.map(a => `<div>⚠️ ${escapeDocHtml(a)}</div>`).join('')}</div>`;
        } else {
            advBox.style.display = 'none';
            advBox.innerHTML = '';
        }
    }

    // KPIs
    document.getElementById('f29-kpi-debito').textContent = formatF29Money(calc.ivaVentas);
    document.getElementById('f29-kpi-ventas-netas').textContent = `Ventas netas: ${formatF29Money(calc.ventasNetas)}${calc.ventasExentas ? ` · Exentas: ${formatF29Money(calc.ventasExentas)}` : ''}`;
    document.getElementById('f29-kpi-credito').textContent = formatF29Money(calc.creditoFiscalTotal);
    document.getElementById('f29-kpi-compras-netas').textContent = `Compras netas: ${formatF29Money(calc.comprasNetas)} · Rem. ant.: ${formatF29Money(calc.remanenteAnterior)}`;
    document.getElementById('f29-kpi-iva').textContent = formatF29Money(calc.ivaAPagar);
    document.getElementById('f29-kpi-remanente-sig').textContent = `Remanente sig.: ${formatF29Money(calc.remanenteSiguiente)}${calc.remanenteSiguienteUtm ? ` (${calc.remanenteSiguienteUtm} UTM)` : ''}`;
    document.getElementById('f29-kpi-ppm').textContent = formatF29Money((calc.ppm || 0) + (calc.impuestoUnico || 0) + (calc.retencionHonorarios || 0));
    document.getElementById('f29-kpi-retenciones').textContent = `PPM: ${formatF29Money(calc.ppm)} · Imp. Único: ${formatF29Money(calc.impuestoUnico)} · Hon.: ${formatF29Money(calc.retencionHonorarios)}`;
    document.getElementById('f29-kpi-total').textContent = formatF29Money(calc.totalPagarF29);

    // Tabla de Contraste SII
    const tbodyContraste = document.getElementById('f29-contraste-body');
    if (tbodyContraste) {
        const lineas = (data.contrasteSii && data.contrasteSii.lineas) || [];
        tbodyContraste.innerHTML = '';
        lineas.forEach(line => {
            const tr = document.createElement('tr');
            const isTotal = line.codigo === '91';
            if (isTotal) tr.style.background = 'rgba(245,158,11,0.08)';
            const siiValStr = line.sii !== null && line.sii !== undefined ? String(line.sii) : '';
            tr.innerHTML = `
                <td style="font-weight:700; color:#60a5fa;">Cód. ${escapeDocHtml(line.codigo)}</td>
                <td style="${isTotal ? 'font-weight:700; color:#fde047;' : 'color:white;'}">${escapeDocHtml(line.nombre)}</td>
                <td style="text-align:right; font-weight:700; color:${isTotal ? '#fde047' : 'white'};">${formatF29Money(line.sistema)}</td>
                <td style="text-align:right;">
                    <input type="number" class="form-input f29-sii-input" data-code="${escapeDocHtml(line.codigo)}" value="${escapeDocHtml(siiValStr)}" placeholder="Monto SII" oninput="recalcularContrasteSiiEnVivo()" style="width:140px; text-align:right; padding:6px 8px;">
                </td>
                <td id="f29-diff-${escapeDocHtml(line.codigo)}" style="text-align:right;">—</td>
                <td id="f29-status-${escapeDocHtml(line.codigo)}"></td>
            `;
            tbodyContraste.appendChild(tr);
        });
        recalcularContrasteSiiEnVivo();
    }

    // Tabla Documentos considerados (con selector de tratamiento IVA RCV en compras)
    const tbodyDocs = document.getElementById('f29-docs-body');
    if (tbodyDocs) {
        const docs = calc.documentosIncluidos || [];
        if (docs.length === 0) {
            tbodyDocs.innerHTML = '<tr><td colspan="9" style="text-align:center; color:#888; padding:16px;">No hay DTEs registrados en este período.</td></tr>';
        } else {
            tbodyDocs.innerHTML = '';
            const cliIdEsc = escapeDocHtml(cli.id || cli.rut || '');
            docs.forEach(d => {
                const tr = document.createElement('tr');
                const badgeColor = d.tipo === 'VENTA' ? '#4ade80' : (d.tipo === 'COMPRA' ? '#fbbf24' : '#c084fc');
                const tratActual = d.tratamientoIva || 'credito_fiscal';
                const tratCell = d.tipo === 'COMPRA' && d.id
                    ? `<select class="form-input" style="padding:4px 6px; font-size:12px;" onchange="cambiarTratamientoIvaCompra('${cliIdEsc}', '${escapeDocHtml(d.id)}', this.value)" ${isClosed ? 'disabled' : ''}>
                            <option value="credito_fiscal" ${tratActual === 'credito_fiscal' ? 'selected' : ''}>Crédito Fiscal</option>
                            <option value="iva_no_recuperable" ${tratActual === 'iva_no_recuperable' ? 'selected' : ''}>IVA No Recuperable</option>
                            <option value="uso_comun" ${tratActual === 'uso_comun' ? 'selected' : ''}>Uso Común</option>
                            <option value="no_incluir" ${tratActual === 'no_incluir' ? 'selected' : ''}>No Incluir RCV</option>
                       </select>`
                    : '<span style="color:#888; font-size:12px;">N/A</span>';
                tr.innerHTML = `
                    <td style="white-space:nowrap;"><span class="badge" style="background:rgba(255,255,255,0.08); color:${badgeColor};">${escapeDocHtml(d.tipo)}</span></td>
                    <td class="num-cell" style="white-space:nowrap;">${escapeDocHtml(d.tipoDoc)}</td>
                    <td class="num-cell" style="white-space:nowrap;">${escapeDocHtml(d.folio)}</td>
                    <td class="date-cell" style="white-space:nowrap;">${escapeDocHtml(d.fecha)}</td>
                    <td style="min-width:220px;">${escapeDocHtml(d.razonSocial)}</td>
                    <td style="white-space:nowrap;">${tratCell}</td>
                    <td class="num-cell" style="text-align:right; white-space:nowrap;">${formatF29Money(d.neto)}</td>
                    <td class="num-cell" style="text-align:right; white-space:nowrap;">${formatF29Money(d.iva)}</td>
                    <td class="num-cell" style="text-align:right; white-space:nowrap; font-weight:600;">${formatF29Money(d.total)}</td>
                `;
                tbodyDocs.appendChild(tr);
            });
        }
    }
}

window.cambiarTratamientoIvaCompra = async function(clienteId, facturaId, tratamientoIva) {
    const factorPct = Number(document.getElementById('f29-param-uso-comun')?.value);
    const factorUsoComun = Number.isFinite(factorPct) ? factorPct / 100 : 1;
    try {
        const res = await fetch(`${API_BASE_URL}/admin/facturas/${encodeURIComponent(clienteId)}/${encodeURIComponent(facturaId)}/tratamiento-iva`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ tratamientoIva, factorUsoComun })
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudo actualizar el tratamiento IVA.', res.status));
        }
        await calcularF29DesdeRegistros(true);
    } catch (e) {
        console.error('Error actualizando tratamiento IVA:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'iva_error');
        alert(safeAdminError(e, 'Error de conexión al actualizar el tratamiento IVA.'));
    }
};

window.cerrarPeriodoContable = async function() {
    const rut = document.getElementById('imp-rut-cliente')?.value;
    const periodo = document.getElementById('f29-periodo')?.value;
    if (!rut || !periodo) return;
    if (!confirm(`¿Cerrar formalmente el período ${periodo}? Se bloquearán creaciones y ediciones de DTEs, asientos y conciliaciones.`)) return;
    const motivo = prompt('Motivo o nota de cierre (opcional):', 'F29 revisado y cerrado.') ?? '';
    try {
        const res = await fetch(`${API_BASE_URL}/admin/periodos/cerrar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ rutCliente: rut, periodo, motivo })
        });
        const result = await res.json();
        if (res.ok && result.success) {
            alert(result.message || 'Período cerrado.');
            await calcularF29DesdeRegistros(true);
        } else {
            alert(safeAdminError(result.error, 'No se pudo cerrar el período.', res.status));
        }
    } catch (e) {
        alert(safeAdminError(e, 'Error de conexión al cerrar período.'));
    }
};

window.openReabrirPeriodoModal = function({ rutCliente, periodo, origin = 'f29' } = {}) {
    if (!rutCliente || !periodo) return;
    const modal = document.getElementById('modal-reabrir-periodo');
    if (!modal) {
        const motivo = prompt(`Motivo OBLIGATORIO de auditoría para reabrir el período cerrado ${periodo}:`, '');
        if (motivo === null) return;
        if (motivo.trim().length < 5) {
            alert('Debes ingresar un motivo de al menos 5 caracteres para auditar la reapertura.');
            return;
        }
        return executePeriodReopenRequest({ rutCliente, periodo, motivo: motivo.trim(), origin });
    }

    const cliName = typeof findAdminClientDisplayName === 'function' ? findAdminClientDisplayName(rutCliente) : '';
    const modLabel = origin === 'honorarios' ? 'Honorarios (2ª Categoría)' : 'Impuestos / F29';
    const metaEl = document.getElementById('reopen-period-meta');
    if (metaEl) {
        metaEl.textContent = `${cliName ? `${cliName} (${rutCliente})` : rutCliente} · Período ${periodo} · ${modLabel}`;
    }

    const rutInput = document.getElementById('reopen-period-rut');
    const ymInput = document.getElementById('reopen-period-ym');
    const originInput = document.getElementById('reopen-period-origin');
    const motivoInput = document.getElementById('reopen-period-motivo');
    if (rutInput) rutInput.value = rutCliente;
    if (ymInput) ymInput.value = periodo;
    if (originInput) originInput.value = origin;
    if (motivoInput) motivoInput.value = '';
    window.updateReopenMotivoHint();
    modal.style.display = 'flex';
    if (motivoInput) motivoInput.focus();
};

window.closeReabrirPeriodoModal = function() {
    const modal = document.getElementById('modal-reabrir-periodo');
    if (modal) modal.style.display = 'none';
};

window.applyReopenReasonSuggestion = function(suggestion) {
    const input = document.getElementById('reopen-period-motivo');
    if (!input) return;
    const presets = (window.SVTaxParameters && Array.isArray(window.SVTaxParameters.PERIOD_REOPEN_SUGGESTIONS))
        ? window.SVTaxParameters.PERIOD_REOPEN_SUGGESTIONS
        : [
            'Rectificatoria SII por NC tardía',
            'Ajuste remuneraciones',
            'Corrección DTE/honorarios',
            'Ajuste remanente crédito fiscal (Cód. 77)'
        ];
    const current = input.value.trim();
    if (!current || presets.includes(current)) {
        input.value = suggestion;
    } else if (!current.toLowerCase().includes(suggestion.toLowerCase())) {
        input.value = `${suggestion} — ${current}`;
    }
    window.updateReopenMotivoHint();
    input.focus();
};

window.updateReopenMotivoHint = function() {
    const input = document.getElementById('reopen-period-motivo');
    const hint = document.getElementById('reopen-motivo-hint');
    const btn = document.getElementById('btn-confirm-reopen-period');
    const len = input ? input.value.trim().length : 0;
    const valid = len >= 5;
    if (hint) {
        hint.textContent = valid
            ? `Listo para registrar en auditoriaPeriodos (${len} caracteres).`
            : `Faltan ${Math.max(0, 5 - len)} caracter(es) para cumplir el mínimo obligatorio de auditoría.`;
        hint.style.color = valid ? '#4ade80' : '#fbbf24';
    }
    if (btn) btn.disabled = !valid;
};

async function executePeriodReopenRequest({ rutCliente, periodo, motivo, origin = 'f29' }) {
    const btn = document.getElementById('btn-confirm-reopen-period');
    const prevHtml = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Reabriendo...';
    }
    try {
        const res = await fetch(`${API_BASE_URL}/admin/periodos/reabrir`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ rutCliente, periodo, motivo })
        });
        const result = await res.json();
        if (res.ok && result.success) {
            window.closeReabrirPeriodoModal();
            alert(result.message || 'Período reabierto con registro de auditoría.');
            if (origin === 'honorarios' && typeof loadHonorariosAdmin === 'function') {
                await loadHonorariosAdmin();
            } else if (typeof calcularF29DesdeRegistros === 'function') {
                await calcularF29DesdeRegistros(true);
            }
        } else {
            alert(safeAdminError(result.error, 'No se pudo reabrir el período.', res.status));
        }
    } catch (e) {
        alert(safeAdminError(e, 'Error de conexión al reabrir período.'));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = prevHtml;
        }
    }
}

window.submitReabrirPeriodoModal = async function() {
    const rutCliente = document.getElementById('reopen-period-rut')?.value || '';
    const periodo = document.getElementById('reopen-period-ym')?.value || '';
    const origin = document.getElementById('reopen-period-origin')?.value || 'f29';
    const motivo = (document.getElementById('reopen-period-motivo')?.value || '').trim();
    if (!rutCliente || !periodo) return;
    if (motivo.length < 5) {
        alert('Debes ingresar un motivo de al menos 5 caracteres para auditar la reapertura.');
        return;
    }
    await executePeriodReopenRequest({ rutCliente, periodo, motivo, origin });
};

window.reabrirPeriodoContable = async function() {
    const rut = document.getElementById('imp-rut-cliente')?.value;
    const periodo = document.getElementById('f29-periodo')?.value;
    if (!rut || !periodo) return;
    window.openReabrirPeriodoModal({ rutCliente: rut, periodo, origin: 'f29' });
};

window.openDeclararF29Modal = function() {
    if (!window.currentF29Calculation || !window.currentF29Calculation.calculado) {
        alert('Primero selecciona un cliente y período, y presiona "Calcular F29" para revisar los montos antes de guardar o declarar.');
        return;
    }

    const modal = document.getElementById('modal-declarar-f29');
    if (!modal) return;

    const calc = window.currentF29Calculation.calculado || {};
    const cli = window.currentF29Calculation.cliente || {};
    const rut = document.getElementById('imp-rut-cliente')?.value || cli.rut || cli.id || '';
    const periodo = document.getElementById('f29-periodo')?.value || '';
    const cliName = cli.razonSocial || (typeof findAdminClientDisplayName === 'function' ? findAdminClientDisplayName(rut) : '') || rut;

    const metaEl = document.getElementById('f29-modal-context-meta');
    if (metaEl) {
        metaEl.textContent = `${cliName}${rut && cliName !== rut ? ` (${rut})` : ''} · Período ${periodo || '-'}`;
    }

    const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
    };

    setTxt('f29-modal-sum-iva', formatF29Money(calc.ivaAPagar));
    setTxt(
        'f29-modal-sum-rem',
        `Remanente sig.: ${formatF29Money(calc.remanenteSiguiente)}${calc.remanenteSiguienteUtm ? ` (${calc.remanenteSiguienteUtm} UTM)` : ''}`
    );
    setTxt('f29-modal-sum-ppm', formatF29Money(calc.ppm));
    setTxt('f29-modal-sum-c48', formatF29Money(calc.impuestoUnico));
    setTxt('f29-modal-sum-c151', formatF29Money(calc.retencionHonorarios));
    setTxt('f29-modal-sum-total', formatF29Money(calc.totalPagarF29));

    // Reflejar estado actual del contraste SII desde la tabla principal
    const srcContraste = document.getElementById('f29-contraste-badge');
    const dstContraste = document.getElementById('f29-modal-contraste-status');
    if (srcContraste && dstContraste) {
        dstContraste.textContent = srcContraste.textContent;
        dstContraste.style.background = srcContraste.style.background || 'rgba(255,255,255,0.08)';
        dstContraste.style.color = srcContraste.style.color || '#cbd5e1';
    }

    modal.style.display = 'flex';
};

window.closeDeclararF29Modal = function() {
    const modal = document.getElementById('modal-declarar-f29');
    if (modal) modal.style.display = 'none';
};

window.guardarF29Admin = async function() {
    if (!window.currentF29Calculation || !window.currentF29Calculation.calculado) {
        alert('Primero calcula el F29 de un cliente y período.');
        return;
    }

    const rut = document.getElementById('imp-rut-cliente')?.value;
    const periodo = document.getElementById('f29-periodo')?.value;
    const estado = document.getElementById('f29-save-estado')?.value || 'borrador';
    const folioSii = document.getElementById('f29-save-folio')?.value.trim() || '';
    const observaciones = document.getElementById('f29-save-obs')?.value.trim() || '';
    const ppmValidado = Boolean(document.getElementById('f29-check-ppm')?.checked);
    const remanenteValidado = Boolean(document.getElementById('f29-check-remanente')?.checked);
    const notificarCliente = Boolean(document.getElementById('f29-save-notificar')?.checked);
    const propuestaSii = readPropuestaSiiInputs();

    if (['revisado', 'declarado', 'pagado'].includes(estado) && (!ppmValidado || !remanenteValidado)) {
        alert('Antes de marcar el F29 como revisado/declarado/pagado debes confirmar ambas casillas de validación (PPM y Remanente anterior).');
        return;
    }

    let confirmarDiferenciasSii = false;
    const contrasteBadgeText = String(document.getElementById('f29-contraste-badge')?.textContent || '');
    if (['declarado', 'pagado'].includes(estado) && contrasteBadgeText.toLowerCase().includes('diferencia')) {
        const proceedDiff = confirm(
            `⚠️ El contraste con la Propuesta F29 del SII presenta diferencias (${contrasteBadgeText}).\n\n` +
            `¿Deseas declarar el período de todas formas? (Recomendado: dejar constancia en Observaciones).`
        );
        if (!proceedDiff) return;
        confirmarDiferenciasSii = true;
    }

    if (rut && typeof confirmWriteAgainstActiveContext === 'function' && !confirmWriteAgainstActiveContext(rut, '', 'el guardado/declaración del F29')) {
        return;
    }

    const btn = document.getElementById('btn-guardar-f29');
    const origHtml = btn ? btn.innerHTML : '';
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Guardando...';
    }

    try {
        const res = await fetch(`${API_BASE_URL}/admin/f29/guardar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({
                rutCliente: rut,
                periodo,
                calculado: window.currentF29Calculation.calculado,
                propuestaSii,
                estado,
                folioSii,
                observaciones,
                ppmValidado,
                remanenteValidado,
                confirmarDiferenciasSii,
                notificarCliente
            })
        });
        const result = await res.json();
        if (res.ok && result.success) {
            window.closeDeclararF29Modal();
            alert(result.message || 'F29 guardado correctamente.');
            await calcularF29DesdeRegistros(true);
        } else {
            alert(safeAdminError(result.error, 'No se pudo guardar el F29.', res.status));
        }
    } catch (e) {
        console.error('Error guardando F29:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'save_f29_error');
        alert(safeAdminError(e, 'Error de conexión al guardar el F29.'));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = origHtml;
        }
    }
};

window.ejecutarCuadraturaIntegral = async function() {
    const rut = document.getElementById('imp-rut-cliente')?.value;
    const periodo = document.getElementById('f29-periodo')?.value;
    const panel = document.getElementById('f29-cuadratura-panel');
    if (!rut || !periodo || !panel) return;

    panel.style.display = 'block';
    panel.innerHTML = '<div style="color:#93c5fd; font-size:13px;">⏳ Ejecutando cuadratura transversal...</div>';

    const ppmVal = document.getElementById('f29-param-ppm')?.value;
    const remVal = document.getElementById('f29-param-remanente')?.value;
    const utmVal = document.getElementById('f29-param-utm')?.value;
    const usoVal = document.getElementById('f29-param-uso-comun')?.value;
    try {
        const res = await fetch(`${API_BASE_URL}/admin/cuadratura`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({
                rutCliente: rut,
                periodo,
                tasaPPM: ppmVal !== '' ? Number(ppmVal) / 100 : undefined,
                remanenteAnterior: remVal !== '' ? Number(remVal) : undefined,
                remanenteEsManual: remVal !== '',
                utmActual: utmVal !== '' ? Number(utmVal) : undefined,
                factorUsoComun: usoVal !== '' ? Number(usoVal) / 100 : 1
            })
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
            panel.innerHTML = `<div style="color:#f87171;">${escapeDocHtml(safeAdminError(result.error, 'No se pudo ejecutar la cuadratura.', res.status))}</div>`;
            return;
        }
        const q = result.data;
        const rowsHtml = (q.checks || []).map(c => {
            const ok = c.estado === 'OK';
            return `<tr style="border-bottom:1px solid rgba(255,255,255,0.06);">
                <td style="padding:8px; font-weight:600; color:white;">${escapeDocHtml(c.nombre)}</td>
                <td style="padding:8px;"><span class="badge" style="background:${ok ? 'rgba(74,222,128,0.18)' : 'rgba(248,113,113,0.2)'}; color:${ok ? '#4ade80' : '#f87171'};">${escapeDocHtml(c.estado)}</span></td>
                <td style="padding:8px; text-align:right; color:${c.diferencia === 0 ? '#4ade80' : '#f87171'};">${formatF29Money(c.diferencia)}</td>
                <td style="padding:8px; font-size:12px; color:#cbd5e1;">${escapeDocHtml(c.mensaje)}</td>
            </tr>`;
        }).join('');
        panel.innerHTML = `
            <div style="background:rgba(0,0,0,0.28); border:1px solid ${q.estadoGlobal === 'OK' ? 'rgba(74,222,128,0.35)' : 'rgba(248,113,113,0.4)'}; border-radius:8px; padding:12px;">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
                    <strong style="color:white;">Cuadratura Integral (${escapeDocHtml(q.periodo)})</strong>
                    <span class="badge" style="background:${q.estadoGlobal === 'OK' ? 'rgba(74,222,128,0.2)' : 'rgba(248,113,113,0.22)'}; color:${q.estadoGlobal === 'OK' ? '#4ade80' : '#f87171'};">Estado Global: ${escapeDocHtml(q.estadoGlobal)}</span>
                </div>
                <table style="width:100%; border-collapse:collapse; font-size:13px;">
                    <thead><tr><th style="text-align:left; padding:6px; color:#888;">Bloque</th><th style="text-align:left; padding:6px; color:#888;">Estado</th><th style="text-align:right; padding:6px; color:#888;">Diferencia</th><th style="text-align:left; padding:6px; color:#888;">Detalle</th></tr></thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
            </div>`;
    } catch (e) {
        panel.innerHTML = `<div style="color:#f87171;">Error de conexión al ejecutar cuadratura.</div>`;
    }
};

async function cargarHistorialF29Admin(rutCliente) {
    const tbody = document.getElementById('f29-historial-body');
    if (!tbody || !rutCliente) return;
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:#888; padding:16px;">Cargando historial...</td></tr>';
    try {
        const res = await fetch(`${API_BASE_URL}/admin/f29/historial?rutCliente=${encodeURIComponent(rutCliente)}`);
        const result = await res.json();
        if (!res.ok || !result.success || !Array.isArray(result.data) || result.data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:#888; padding:16px;">Sin declaraciones F29 guardadas aún para este cliente.</td></tr>';
            return;
        }
        tbody.innerHTML = '';
        result.data.forEach(item => {
            const tr = document.createElement('tr');
            const cEstado = item.contrasteEstado === 'CUADRADO'
                ? '<span class="badge" style="background:rgba(74,222,128,0.18); color:#4ade80;">Cuadrado</span>'
                : item.contrasteEstado === 'CON_DIFERENCIAS'
                    ? `<span class="badge" style="background:rgba(248,113,113,0.2); color:#f87171;">${item.contrasteDiferencias || 1} dif.</span>`
                    : '<span style="color:#888; font-size:12px;">Sin contraste</span>';
            const estadoLabel = escapeDocHtml((item.estado || 'borrador').toUpperCase());
            tr.innerHTML = `
                <td style="font-weight:600;">${escapeDocHtml(item.mesAno || item.id)}</td>
                <td style="text-align:right;">${formatF29Money(item.ventasNetas)}</td>
                <td style="text-align:right;">${formatF29Money(item.comprasNetas)}</td>
                <td style="text-align:right;">${formatF29Money(item.ivaAPagar)}</td>
                <td style="text-align:right; color:#60a5fa;">${formatF29Money(item.remanenteSiguiente)}</td>
                <td style="text-align:right;">${formatF29Money(item.ppm)}</td>
                <td style="text-align:right; font-weight:700; color:#fde047;">${formatF29Money(item.totalPagarF29)}</td>
                <td>${cEstado}</td>
                <td><span class="badge" style="background:rgba(255,255,255,0.08); color:white;">${estadoLabel}</span></td>
            `;
            tbody.appendChild(tr);
        });
    } catch (e) {
        console.error('Error cargando historial F29:', e);
        tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:#f87171; padding:16px;">Error cargando historial.</td></tr>';
    }
}

async function loadTaxProfile() {
    return calcularF29DesdeRegistros(false);
}

// ==========================================
// FORMULARIO 22 (F22 — RENTA ANUAL)
// ==========================================
let currentImpuestosTab = 'f29';
let currentF22Data = null;
let currentF22PropuestaSii = {};

window.switchImpuestosTab = function(tab) {
    const target = tab === 'f22' ? 'f22' : 'f29';
    currentImpuestosTab = target;
    const panelF29 = document.getElementById('imp-tab-f29');
    const panelF22 = document.getElementById('imp-tab-f22');
    const btnDeclF29 = document.getElementById('btn-open-declarar-f29');
    if (panelF29) panelF29.style.display = target === 'f29' ? 'block' : 'none';
    if (panelF22) panelF22.style.display = target === 'f22' ? 'block' : 'none';
    if (btnDeclF29) btnDeclF29.style.display = target === 'f29' ? '' : 'none';

    document.querySelectorAll('[data-imp-tab]').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.impTab === target);
    });

    const activeRut = (document.getElementById('f22-rut-cliente')?.value || document.getElementById('imp-rut-cliente')?.value || currentClientRut || '').trim();
    if (target === 'f22' && activeRut) {
        const f22Sel = document.getElementById('f22-rut-cliente');
        if (f22Sel && f22Sel.value !== activeRut && Array.from(f22Sel.options).some(o => o.value === activeRut)) {
            f22Sel.value = activeRut;
        }
        calcularF22DesdeRegistros(false);
    } else if (target === 'f29' && activeRut) {
        calcularF29DesdeRegistros(false);
    }
};

function readF22AjustesFromUi(useParamInputs) {
    if (!useParamInputs) return {};
    const numVal = (id) => {
        const el = document.getElementById(id);
        if (!el || String(el.value).trim() === '') return undefined;
        const n = Number(el.value);
        return Number.isFinite(n) ? n : undefined;
    };
    const tipoGastoEl = document.getElementById('f22-param-tipo-gasto');
    const ppmPrimera = numVal('f22-param-ppm-adicional');
    const ppmSegunda = numVal('f22-param-ppm-vol');
    const isSegunda = document.getElementById('f22-params-segunda')?.style.display !== 'none';
    const ajustes = {};
    const setIfDef = (key, val) => { if (val !== undefined) ajustes[key] = val; };

    setIfDef('tasaIdpc', numVal('f22-param-tasa-idpc'));
    setIfDef('agregadosGastosRechazados', numVal('f22-param-agregados'));
    setIfDef('deduccionesTributarias', numVal('f22-param-deducciones'));
    setIfDef('perdidaTributariaArrastre', numVal('f22-param-perdida-arrastre'));
    setIfDef('creditoActivoFijo', numVal('f22-param-credito-af'));
    setIfDef('otrosCreditos', numVal('f22-param-otros-creditos'));
    setIfDef('ppmAdicional', isSegunda ? ppmSegunda : ppmPrimera);
    setIfDef('gastosEfectivosHonorarios', numVal('f22-param-gastos-efectivos'));
    setIfDef('utmDiciembre', numVal('f22-param-utm-dic'));
    if (tipoGastoEl && tipoGastoEl.value) ajustes.tipoGastoHonorarios = tipoGastoEl.value;
    return ajustes;
}

window.calcularF22DesdeRegistros = async function(useParamInputs = false) {
    const rutSel = document.getElementById('f22-rut-cliente');
    const rut = (rutSel?.value || document.getElementById('imp-rut-cliente')?.value || currentClientRut || '').trim();
    const anioEl = document.getElementById('f22-anio-comercial');
    const regimenEl = document.getElementById('f22-regimen');
    if (!rut) {
        const ws = document.getElementById('f22-workspace');
        const bar = document.getElementById('f22-profile-bar');
        if (ws) ws.style.display = 'none';
        if (bar) bar.style.display = 'none';
        return;
    }
    const anioComercial = Number(anioEl?.value) || (new Date().getFullYear() - 1);
    if (anioEl && !anioEl.value) anioEl.value = String(anioComercial);

    const btn = document.getElementById('btn-calcular-f22');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Calculando...';
    }

    try {
        const ajustes = readF22AjustesFromUi(useParamInputs);
        const datos14A = useParamInputs ? readF22Datos14AFromUi() : null;
        const payload = {
            rutCliente: rut,
            anioComercial,
            regimenOverride: regimenEl?.value || '',
            ajustes,
            propuestaSii: useParamInputs ? currentF22PropuestaSii : {},
            ...(useParamInputs && Array.isArray(window.currentF22Propietarios) ? { propietarios: window.currentF22Propietarios } : {}),
            ...(datos14A ? { datos14A } : {})
        };
        const res = await fetch(`${API_BASE_URL}/admin/f22/calcular`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify(payload)
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
            throw new Error(result.error || 'No se pudo calcular el F22.');
        }

        currentF22Data = result.data;
        const guardado = result.guardado || null;
        if (!useParamInputs) {
            currentF22PropuestaSii = (guardado && guardado.propuestaSii && typeof guardado.propuestaSii === 'object')
                ? { ...guardado.propuestaSii }
                : {};
            const dj = result.data && result.data.dj1947;
            window.currentF22Propietarios = (dj && dj.aplica && !dj.pendienteConfigurar && Array.isArray(dj.propietarios))
                ? dj.propietarios.map(p => ({ rut: p.rut || '', nombre: p.nombre || '', porcentajeParticipacion: Number(p.porcentajeParticipacion) || 0 }))
                : [];
            const r14a = result.data && result.data.regimen14A;
            window.currentF22Retiros14A = (r14a && r14a.aplica && r14a.dj1948 && Array.isArray(r14a.dj1948.retiros))
                ? r14a.dj1948.retiros.map(r => ({ rut: r.rut || '', nombre: r.nombre || '', montoRetiro: Number(r.montoRetiro) || 0 }))
                : [];
        }

        renderF22Result(result.data, guardado, useParamInputs);
        cargarHistorialF22Admin(rut);
    } catch (error) {
        console.error('Error calculando F22:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(error) : 'calc_f22_error');
        alert(safeAdminError(error, 'No se pudo calcular el Formulario 22.'));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fas fa-calculator"></i> Calcular F22';
        }
    }
};

function renderF22Result(data, guardado, preserveInputs) {
    if (!data) return;
    const bar = document.getElementById('f22-profile-bar');
    const ws = document.getElementById('f22-workspace');
    if (bar) bar.style.display = 'block';
    if (ws) ws.style.display = 'block';

    const reg = data.regimen || {};
    const calc = data.calculo || {};
    const params = data.parametrosAplicados || {};
    const fuentes = data.resumenFuentes || {};

    const setText = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
    setText('f22-lbl-at', `AT ${data.anioTributario} (AC ${data.anioComercial})`);
    setText('f22-lbl-regimen', reg.etiqueta || reg.codigo || '-');
    setText('f22-lbl-fuente', data.fuenteIngresos === 'CONTABILIDAD' ? 'Contabilidad (Asientos)' : (data.fuenteIngresos === 'HONORARIOS' ? 'Boletas de Honorarios' : 'RCV / DTEs (Referencial)'));
    setText('f22-lbl-f29-meses', `${fuentes.f29 ? fuentes.f29.mesesDeclaradosCount : 0}/12`);

    const badge = document.getElementById('f22-estado-actual-badge');
    if (badge) {
        const st = guardado ? String(guardado.estado || 'BORRADOR').toUpperCase() : 'SIN GUARDAR';
        badge.textContent = guardado ? `${st}${guardado.folioSii ? ` · Folio ${guardado.folioSii}` : ''}` : 'Sin guardar';
        badge.style.background = st === 'DECLARADO' ? 'rgba(74,222,128,0.18)' : (st === 'LISTO_PARA_DECLARAR' ? 'rgba(96,165,250,0.2)' : 'rgba(255,255,255,0.08)');
        badge.style.color = st === 'DECLARADO' ? '#4ade80' : (st === 'LISTO_PARA_DECLARAR' ? '#93c5fd' : '#cbd5e1');
    }

    const isSegunda = reg.codigo === 'SEGUNDA_CATEGORIA_HONORARIOS';
    const p1 = document.getElementById('f22-params-primera');
    const p2 = document.getElementById('f22-params-segunda');
    if (p1) p1.style.display = isSegunda ? 'none' : 'grid';
    if (p2) p2.style.display = isSegunda ? 'grid' : 'none';
    const tasaInput = document.getElementById('f22-param-tasa-idpc');
    if (tasaInput) {
        tasaInput.disabled = Boolean(reg.exentoIdpc);
        if (reg.exentoIdpc) tasaInput.value = '0';
    }

    if (!preserveInputs) {
        const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
        setVal('f22-param-tasa-idpc', reg.exentoIdpc ? 0 : (params.tasaIdpc ?? 12.5));
        setVal('f22-param-agregados', calc.agregadosGastosRechazados ?? 0);
        setVal('f22-param-deducciones', calc.deduccionesTributarias ?? 0);
        setVal('f22-param-perdida-arrastre', calc.perdidaTributariaArrastre ?? 0);
        setVal('f22-param-credito-af', calc.creditoActivoFijo ?? 0);
        setVal('f22-param-otros-creditos', calc.otrosCreditos ?? 0);
        setVal('f22-param-ppm-adicional', calc.ppmAdicional ?? 0);
        setVal('f22-param-ppm-vol', calc.ppmAdicional ?? 0);
        setVal('f22-param-utm-dic', params.utmDiciembre ?? '');
        setVal('f22-param-tipo-gasto', params.tipoGastoHonorarios || 'PRESUNTO_30');
        setVal('f22-param-gastos-efectivos', guardado?.ajustes?.gastosEfectivosHonorarios ?? 0);

        if (guardado) {
            setVal('f22-save-estado', guardado.estado || 'BORRADOR');
            setVal('f22-save-folio', guardado.folioSii || '');
            setVal('f22-save-obs', guardado.observaciones || '');
        } else {
            setVal('f22-save-estado', 'BORRADOR');
            setVal('f22-save-folio', '');
            setVal('f22-save-obs', '');
        }
    }

    // Alertas de auditoría
    const alertasDiv = document.getElementById('f22-alertas');
    if (alertasDiv) {
        const alertas = Array.isArray(data.alertas) ? data.alertas : [];
        if (alertas.length === 0) {
            alertasDiv.style.display = 'none';
            alertasDiv.innerHTML = '';
        } else {
            alertasDiv.style.display = 'block';
            alertasDiv.innerHTML = alertas.map(a => {
                const isWarn = a.nivel === 'warning';
                const bg = isWarn ? 'rgba(245,158,11,0.12)' : 'rgba(96,165,250,0.10)';
                const border = isWarn ? 'rgba(245,158,11,0.4)' : 'rgba(96,165,250,0.35)';
                const color = isWarn ? '#fde68a' : '#bfdbfe';
                const icon = isWarn ? 'fa-exclamation-triangle' : 'fa-info-circle';
                return `<div style="background:${bg}; border:1px solid ${border}; color:${color}; padding:10px 14px; border-radius:8px; font-size:12.5px; margin-bottom:8px; display:flex; gap:10px; align-items:flex-start;"><i class="fas ${icon}" style="margin-top:2px;"></i><span>${escapeDocHtml(a.mensaje)}</span></div>`;
            }).join('');
        }
    }

    // KPIs
    setText('f22-kpi-ingresos', formatF29Money(calc.ingresosTributarios));
    setText('f22-kpi-egresos', `${isSegunda ? 'Gastos deducidos' : 'Egresos'}: ${formatF29Money(calc.egresosTributarios)}`);
    setText('f22-kpi-base', formatF29Money(calc.baseImponibleRli));
    setText('f22-kpi-perdida', calc.perdidaTributariaEjercicio > 0
        ? `Pérdida ejercicio: ${formatF29Money(calc.perdidaTributariaEjercicio)}`
        : (calc.baseAsignableSocios > 0 ? `Asignable socios (DJ 1947): ${formatF29Money(calc.baseAsignableSocios)}` : 'Sin pérdida del ejercicio'));
    setText('f22-kpi-impuesto-label', isSegunda ? 'IGC Determinado (Art. 52)' : 'IDPC Determinado');
    setText('f22-kpi-impuesto', formatF29Money(calc.impuestoDeterminado));
    setText('f22-kpi-tasa', isSegunda
        ? (calc.igcDetalle ? `Tramo ${calc.igcDetalle.tramoAplicado} · ${(calc.igcDetalle.factor * 100).toFixed(1)}%` : 'IGC Anual')
        : (reg.exentoIdpc ? 'Exento IDPC (0%)' : `Tasa IDPC: ${calc.tasaIdpc}%`));
    setText('f22-kpi-creditos', formatF29Money(calc.totalCreditos));
    setText('f22-kpi-ppm-sub', isSegunda
        ? `Retenciones BHE: ${formatF29Money(calc.retencionesHonorarios || 0)} · PPM: ${formatF29Money(calc.totalPpm || 0)}`
        : `PPM F29: ${formatF29Money(calc.ppmF29 || 0)} · Adic.: ${formatF29Money(calc.ppmAdicional || 0)}`);

    const resBox = document.getElementById('f22-kpi-resultado-box');
    const resVal = document.getElementById('f22-kpi-resultado');
    if (calc.devolucionSolicitada > 0) {
        setText('f22-kpi-resultado-label', 'Devolución F22 (Cód. 87)');
        setText('f22-kpi-resultado', formatF29Money(calc.devolucionSolicitada));
        setText('f22-kpi-resultado-sub', 'Saldo a favor del contribuyente');
        if (resBox) { resBox.style.background = 'rgba(34,197,94,0.12)'; resBox.style.borderColor = 'rgba(34,197,94,0.45)'; }
        if (resVal) resVal.style.color = '#4ade80';
    } else if (calc.impuestoAPagar > 0) {
        setText('f22-kpi-resultado-label', 'Impuesto a Pagar (Cód. 90)');
        setText('f22-kpi-resultado', formatF29Money(calc.impuestoAPagar));
        setText('f22-kpi-resultado-sub', 'Saldo por enterar en arcas fiscales');
        if (resBox) { resBox.style.background = 'rgba(245,158,11,0.12)'; resBox.style.borderColor = 'rgba(245,158,11,0.45)'; }
        if (resVal) resVal.style.color = '#fde047';
    } else {
        setText('f22-kpi-resultado-label', 'Resultado Final F22');
        setText('f22-kpi-resultado', '$0');
        setText('f22-kpi-resultado-sub', 'Sin pago ni devolución');
        if (resBox) { resBox.style.background = 'rgba(255,255,255,0.05)'; resBox.style.borderColor = 'rgba(255,255,255,0.15)'; }
        if (resVal) resVal.style.color = '#e2e8f0';
    }

    renderF22Dj1947Card(data);
    renderF22Regimen14ACard(data, guardado, preserveInputs);
    renderF22ContrasteTable();
}

function renderF22Dj1947Card(data) {
    const card = document.getElementById('f22-dj1947-card');
    const tbody = document.getElementById('f22-dj1947-body');
    const pctBadge = document.getElementById('f22-dj1947-pct-badge');
    if (!card || !tbody) return;

    const dj = data && data.dj1947;
    if (!dj || !dj.aplica) {
        card.style.display = 'none';
        tbody.innerHTML = '';
        return;
    }
    card.style.display = 'block';

    const rows = Array.isArray(window.currentF22Propietarios) && window.currentF22Propietarios.length > 0
        ? window.currentF22Propietarios.map((p, idx) => {
            const calcRow = (dj.propietarios && dj.propietarios[idx]) || {};
            return {
                rut: p.rut || '',
                nombre: p.nombre || '',
                porcentajeParticipacion: Number(p.porcentajeParticipacion) || 0,
                baseImponibleAsignada: calcRow.baseImponibleAsignada ?? 0,
                ppmAsignado: calcRow.ppmAsignado ?? 0
            };
        })
        : (Array.isArray(dj.propietarios) ? dj.propietarios : []);

    const totalPct = Number(rows.reduce((acc, r) => acc + (Number(r.porcentajeParticipacion) || 0), 0).toFixed(2));
    const okPct = Math.abs(totalPct - 100) <= 0.01;
    if (pctBadge) {
        pctBadge.textContent = `Total: ${totalPct}%${okPct ? ' ✓' : ' (debe sumar 100%)'}`;
        pctBadge.style.cssText = okPct
            ? 'background: #ccfbf1; color: #0f766e; border: 1px solid #5eead4; padding: 6px 10px; font-weight: 700;'
            : 'background: #fef3c7; color: #b45309; border: 1px solid #fcd34d; padding: 6px 10px; font-weight: 700;';
    }

    const isPlaceholder = dj.pendienteConfigurar && (!Array.isArray(window.currentF22Propietarios) || window.currentF22Propietarios.length === 0);
    if (isPlaceholder) {
        const r = rows[0] || { porcentajeParticipacion: 100, baseImponibleAsignada: 0, ppmAsignado: 0 };
        tbody.innerHTML = `
            <tr>
                <td colspan="2" style="color:#64748b; font-style:italic;">Sin propietarios configurados aún — haz clic en "+ Agregar Propietario" para registrar RUT y % de cada socio.</td>
                <td style="text-align:right; font-weight:700;">${r.porcentajeParticipacion}%</td>
                <td class="num-cell" style="text-align:right; font-weight:700; color:#0f766e;">${formatF29Money(r.baseImponibleAsignada)}</td>
                <td class="num-cell" style="text-align:right; font-weight:700;">${formatF29Money(r.ppmAsignado)}</td>
                <td style="text-align:center;">—</td>
            </tr>`;
        return;
    }

    tbody.innerHTML = rows.map((r, idx) => `
        <tr>
            <td><input type="text" class="form-input" value="${escapeDocHtml(r.rut)}" placeholder="12.345.678-9" style="width:100%; height:32px; padding:0 8px;" onchange="actualizarPropietarioDj1947(${idx}, 'rut', this.value)"></td>
            <td><input type="text" class="form-input" value="${escapeDocHtml(r.nombre)}" placeholder="Nombre completo del socio" style="width:100%; height:32px; padding:0 8px;" onchange="actualizarPropietarioDj1947(${idx}, 'nombre', this.value)"></td>
            <td><input type="number" step="0.01" min="0" max="100" class="form-input" value="${r.porcentajeParticipacion}" style="width:100%; height:32px; padding:0 8px; text-align:right;" onchange="actualizarPropietarioDj1947(${idx}, 'porcentajeParticipacion', this.value)"></td>
            <td class="num-cell" style="text-align:right; font-weight:700; color:#0f766e;">${formatF29Money(r.baseImponibleAsignada)}</td>
            <td class="num-cell" style="text-align:right; font-weight:600;">${formatF29Money(r.ppmAsignado)}</td>
            <td style="text-align:center;"><button type="button" class="btn-secondary" style="padding:4px 8px; font-size:11px; color:#dc2626; border-color:#fecaca;" onclick="eliminarPropietarioDj1947(${idx})" title="Eliminar propietario"><i class="fas fa-trash"></i></button></td>
        </tr>
    `).join('') + `
        <tr style="background:#f8fafc; font-weight:700; border-top:2px solid #e2e8f0;">
            <td colspan="2">TOTAL ATRIBUIDO DJ 1947</td>
            <td style="text-align:right;">${totalPct}%</td>
            <td class="num-cell" style="text-align:right; color:#0f766e;">${formatF29Money(dj.totalBaseAsignada)}</td>
            <td class="num-cell" style="text-align:right;">${formatF29Money(dj.totalPpmAsignado)}</td>
            <td></td>
        </tr>`;
}

window.agregarPropietarioDj1947 = function() {
    if (!Array.isArray(window.currentF22Propietarios)) window.currentF22Propietarios = [];
    const currentSum = window.currentF22Propietarios.reduce((acc, p) => acc + (Number(p.porcentajeParticipacion) || 0), 0);
    const remaining = Math.max(0, Number((100 - currentSum).toFixed(2)));
    window.currentF22Propietarios.push({ rut: '', nombre: '', porcentajeParticipacion: remaining > 0 ? remaining : 0 });
    if (currentF22Data) renderF22Dj1947Card(currentF22Data);
};

window.actualizarPropietarioDj1947 = function(idx, field, val) {
    if (!Array.isArray(window.currentF22Propietarios) || !window.currentF22Propietarios[idx]) return;
    window.currentF22Propietarios[idx][field] = field === 'porcentajeParticipacion' ? (Number(val) || 0) : String(val || '').trim();
    if (currentF22Data) renderF22Dj1947Card(currentF22Data);
};

window.eliminarPropietarioDj1947 = function(idx) {
    if (!Array.isArray(window.currentF22Propietarios)) return;
    window.currentF22Propietarios.splice(idx, 1);
    if (currentF22Data) calcularF22DesdeRegistros(true);
};

window.exportarDj1947Csv = function() {
    if (!currentF22Data || !currentF22Data.dj1947 || !currentF22Data.dj1947.aplica) {
        return alert('No hay datos de DJ 1947 disponibles para exportar.');
    }
    const dj = currentF22Data.dj1947;
    const rut = (document.getElementById('f22-rut-cliente')?.value || 'cliente').replace(/[^0-9kK-]/g, '');
    const lines = [
        ['RUT_PROPIETARIO', 'NOMBRE_PROPIETARIO', 'PORCENTAJE_PARTICIPACION', 'BASE_IMPONIBLE_ASIGNADA_CLP', 'CREDITO_PPM_ASIGNADO_CLP'].join(';'),
        ...(dj.propietarios || []).map(p => [
            String(p.rut || '').replace(/;/g, ''),
            String(p.nombre || '').replace(/;/g, ' '),
            Number(p.porcentajeParticipacion || 0),
            Math.round(Number(p.baseImponibleAsignada || 0)),
            Math.round(Number(p.ppmAsignado || 0))
        ].join(';'))
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `DJ1947_${rut}_AT${currentF22Data.anioTributario}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
};

function readF22Datos14AFromUi() {
    const card = document.getElementById('f22-14a-card');
    if (!card || card.style.display === 'none') return null;
    const num = (id) => Number(document.getElementById(id)?.value) || 0;
    return {
        factorIpc: num('f22-14a-ipc'),
        correccionMonetariaNeta: num('f22-14a-cm'),
        cptInicial: num('f22-14a-cpt-inicial'),
        capitalPagadoInicial: num('f22-14a-cap-pagado'),
        aumentosCapital: num('f22-14a-aumentos-cap'),
        ddanInicial: num('f22-14a-ddan-inicial'),
        ddanEjercicio: num('f22-14a-ddan-ej'),
        rexInicial: num('f22-14a-rex-inicial'),
        rexEjercicio: num('f22-14a-rex-ej'),
        sacInicial: num('f22-14a-sac-inicial'),
        retiros14A: Array.isArray(window.currentF22Retiros14A) ? window.currentF22Retiros14A : []
    };
}

function renderF22Regimen14ACard(data, guardado, preserveInputs) {
    const card = document.getElementById('f22-14a-card');
    const tbody = document.getElementById('f22-dj1948-body');
    if (!card || !tbody) return;

    const r14 = data && data.regimen14A;
    if (!r14 || !r14.aplica) {
        card.style.display = 'none';
        tbody.innerHTML = '';
        return;
    }
    card.style.display = 'block';

    if (!preserveInputs) {
        const saved14A = (guardado && guardado.datos14A && typeof guardado.datos14A === 'object') ? guardado.datos14A : {};
        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = String(Number(v) || 0); };
        setVal('f22-14a-ipc', saved14A.factorIpc ?? r14.factorIpc ?? 0);
        setVal('f22-14a-cm', saved14A.correccionMonetariaNeta ?? r14.correccionMonetariaNeta ?? 0);
        setVal('f22-14a-cpt-inicial', saved14A.cptInicial ?? r14.cpt?.cptInicial ?? 0);
        setVal('f22-14a-cap-pagado', saved14A.capitalPagadoInicial ?? r14.cpt?.capitalPagadoInicial ?? 0);
        setVal('f22-14a-aumentos-cap', saved14A.aumentosCapital ?? r14.cpt?.aumentosCapital ?? 0);
        setVal('f22-14a-ddan-inicial', saved14A.ddanInicial ?? 0);
        setVal('f22-14a-ddan-ej', saved14A.ddanEjercicio ?? 0);
        setVal('f22-14a-rex-inicial', saved14A.rexInicial ?? 0);
        setVal('f22-14a-rex-ej', saved14A.rexEjercicio ?? 0);
        setVal('f22-14a-sac-inicial', saved14A.sacInicial ?? r14.rre?.sacInicial ?? 0);
    }

    const setText = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    setText('f22-14a-out-cpt', formatF29Money(r14.cpt?.cptFinal || 0));
    setText('f22-14a-out-rai', formatF29Money(r14.rre?.rai || 0));
    setText('f22-14a-out-ddan', formatF29Money(r14.rre?.ddan || 0));
    setText('f22-14a-out-rex', formatF29Money(r14.rre?.rex || 0));
    setText('f22-14a-out-sac', formatF29Money(r14.rre?.sacFinal || 0));

    const dj = r14.dj1948 || { retiros: [], totalRetiros: 0, totalCreditoIdpc: 0, totalRestitucion35: 0, totalCreditoNeto65: 0 };
    const rows = Array.isArray(window.currentF22Retiros14A) && window.currentF22Retiros14A.length > 0
        ? window.currentF22Retiros14A.map((r, idx) => {
            const calcRow = (dj.retiros && dj.retiros[idx]) || {};
            return {
                rut: r.rut || '',
                nombre: r.nombre || '',
                montoRetiro: Number(r.montoRetiro) || 0,
                creditoIdpcConRestitucion: calcRow.creditoIdpcConRestitucion ?? 0,
                debitoRestitucion35: calcRow.debitoRestitucion35 ?? 0,
                creditoNetoEfectivo65: calcRow.creditoNetoEfectivo65 ?? 0
            };
        })
        : [];

    if (rows.length === 0) {
        tbody.innerHTML = `
            <tr>
                <td colspan="7" style="color:#64748b; font-style:italic; text-align:center; padding:14px;">
                    Sin retiros ni dividendos registrados en el ejercicio. Usa "+ Agregar Retiro / Dividendo" si hubo distribuciones para DJ 1948.
                </td>
            </tr>`;
        return;
    }

    tbody.innerHTML = rows.map((r, idx) => `
        <tr>
            <td><input type="text" class="form-input" value="${escapeDocHtml(r.rut)}" placeholder="12.345.678-9" style="width:100%; height:32px; padding:0 8px;" onchange="actualizarRetiroDj1948(${idx}, 'rut', this.value)"></td>
            <td><input type="text" class="form-input" value="${escapeDocHtml(r.nombre)}" placeholder="Nombre del socio / accionista" style="width:100%; height:32px; padding:0 8px;" onchange="actualizarRetiroDj1948(${idx}, 'nombre', this.value)"></td>
            <td><input type="number" step="1" min="0" class="form-input" value="${r.montoRetiro}" style="width:100%; height:32px; padding:0 8px; text-align:right;" onchange="actualizarRetiroDj1948(${idx}, 'montoRetiro', this.value)"></td>
            <td class="num-cell" style="text-align:right; font-weight:600;">${formatF29Money(r.creditoIdpcConRestitucion)}</td>
            <td class="num-cell" style="text-align:right; color:#b45309;">${formatF29Money(r.debitoRestitucion35)}</td>
            <td class="num-cell" style="text-align:right; font-weight:700; color:#047857;">${formatF29Money(r.creditoNetoEfectivo65)}</td>
            <td style="text-align:center;"><button type="button" class="btn-secondary" style="padding:4px 8px; font-size:11px; color:#dc2626; border-color:#fecaca;" onclick="eliminarRetiroDj1948(${idx})" title="Eliminar retiro"><i class="fas fa-trash"></i></button></td>
        </tr>
    `).join('') + `
        <tr style="background:#fffbeb; font-weight:700; border-top:2px solid #fcd34d;">
            <td colspan="2">TOTAL DISTRIBUIDO DJ 1948</td>
            <td class="num-cell" style="text-align:right;">${formatF29Money(dj.totalRetiros)}</td>
            <td class="num-cell" style="text-align:right;">${formatF29Money(dj.totalCreditoIdpc)}</td>
            <td class="num-cell" style="text-align:right; color:#b45309;">${formatF29Money(dj.totalRestitucion35)}</td>
            <td class="num-cell" style="text-align:right; color:#047857;">${formatF29Money(dj.totalCreditoNeto65)}</td>
            <td></td>
        </tr>`;
}

window.agregarRetiroDj1948 = function() {
    if (!Array.isArray(window.currentF22Retiros14A)) window.currentF22Retiros14A = [];
    window.currentF22Retiros14A.push({ rut: '', nombre: '', montoRetiro: 0 });
    if (currentF22Data) renderF22Regimen14ACard(currentF22Data, null, true);
};

window.actualizarRetiroDj1948 = function(idx, field, val) {
    if (!Array.isArray(window.currentF22Retiros14A) || !window.currentF22Retiros14A[idx]) return;
    window.currentF22Retiros14A[idx][field] = field === 'montoRetiro' ? (Math.max(0, Math.round(Number(val) || 0))) : String(val || '').trim();
    if (currentF22Data) renderF22Regimen14ACard(currentF22Data, null, true);
};

window.eliminarRetiroDj1948 = function(idx) {
    if (!Array.isArray(window.currentF22Retiros14A)) return;
    window.currentF22Retiros14A.splice(idx, 1);
    if (currentF22Data) calcularF22DesdeRegistros(true);
};

window.exportarDj1948Csv = function() {
    if (!currentF22Data || !currentF22Data.regimen14A || !currentF22Data.regimen14A.aplica) {
        return alert('No hay datos de Régimen 14 A / DJ 1948 disponibles para exportar.');
    }
    const dj = currentF22Data.regimen14A.dj1948 || {};
    const rut = (document.getElementById('f22-rut-cliente')?.value || 'cliente').replace(/[^0-9kK-]/g, '');
    const lines = [
        ['RUT_SOCIO', 'NOMBRE_SOCIO', 'MONTO_RETIRO_CLP', 'CREDITO_IDPC_27_73_CLP', 'DEBITO_RESTITUCION_35_CLP', 'CREDITO_NETO_65_CLP'].join(';'),
        ...(dj.retiros || []).map(r => [
            String(r.rut || '').replace(/;/g, ''),
            String(r.nombre || '').replace(/;/g, ' '),
            Math.round(Number(r.montoRetiro || 0)),
            Math.round(Number(r.creditoIdpcConRestitucion || 0)),
            Math.round(Number(r.debitoRestitucion35 || 0)),
            Math.round(Number(r.creditoNetoEfectivo65 || 0))
        ].join(';'))
    ];
    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `DJ1948_${rut}_AT${currentF22Data.anioTributario}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
};

function renderF22ContrasteTable() {
    const tbody = document.getElementById('f22-contraste-body');
    if (!tbody || !currentF22Data) return;
    const lineas = Array.isArray(currentF22Data.lineasF22) ? currentF22Data.lineasF22 : [];
    let conPropuesta = 0;
    let diferencias = 0;

    tbody.innerHTML = lineas.map(linea => {
        const code = String(linea.codigo);
        const rawSii = currentF22PropuestaSii[code];
        const hasSii = rawSii !== undefined && rawSii !== null && String(rawSii).trim() !== '';
        const valSii = hasSii ? Math.round(Number(rawSii) || 0) : null;
        const diff = hasSii ? (Math.round(Number(linea.montoSv) || 0) - valSii) : null;
        if (hasSii) {
            conPropuesta += 1;
            if (diff !== 0) diferencias += 1;
        }
        const estadoBadge = !hasSii
            ? '<span style="color:#64748b; font-size:12px;">Sin dato SII</span>'
            : (diff === 0
                ? '<span class="badge" style="background:rgba(74,222,128,0.18); color:#4ade80;">Cuadrado</span>'
                : '<span class="badge" style="background:rgba(248,113,113,0.2); color:#f87171;">Diferencia</span>');
        const rowStyle = linea.destacado ? 'background: rgba(156,2,186,0.08); font-weight: 700;' : '';
        const diffColor = !hasSii ? '#64748b' : (diff === 0 ? '#4ade80' : '#f87171');
        return `
            <tr style="${rowStyle}">
                <td style="font-weight:700; color:#c084fc;">${escapeDocHtml(code)}</td>
                <td>${escapeDocHtml(linea.concepto)}</td>
                <td class="num-cell">${formatF29Money(linea.montoSv)}</td>
                <td style="text-align:right;">
                    <input type="number" class="form-input" value="${hasSii ? valSii : ''}" placeholder="Propuesta SII" style="width:145px; height:32px; text-align:right; padding:0 8px;" oninput="onF22PropuestaInput('${escapeDocHtml(code)}', this.value)">
                </td>
                <td class="num-cell" style="color:${diffColor};">${hasSii ? formatF29Money(diff) : '—'}</td>
                <td>${estadoBadge}</td>
            </tr>`;
    }).join('');

    const badge = document.getElementById('f22-contraste-badge');
    if (badge) {
        if (conPropuesta === 0) {
            badge.textContent = 'Sin propuesta SII ingresada';
            badge.style.background = 'rgba(255,255,255,0.08)';
            badge.style.color = '#cbd5e1';
        } else if (diferencias === 0) {
            badge.textContent = `Cuadrado (${conPropuesta} códigos)`;
            badge.style.background = 'rgba(74,222,128,0.18)';
            badge.style.color = '#4ade80';
        } else {
            badge.textContent = `${diferencias} diferencia(s) detectada(s)`;
            badge.style.background = 'rgba(248,113,113,0.2)';
            badge.style.color = '#f87171';
        }
    }
}

window.onF22PropuestaInput = function(codigo, value) {
    if (String(value).trim() === '') {
        delete currentF22PropuestaSii[codigo];
    } else {
        currentF22PropuestaSii[codigo] = Math.round(Number(value) || 0);
    }
    renderF22ContrasteTable();
};

window.copiarCalculoF22APropuestaSii = function() {
    if (!currentF22Data || !Array.isArray(currentF22Data.lineasF22)) return;
    currentF22PropuestaSii = {};
    currentF22Data.lineasF22.forEach(l => {
        currentF22PropuestaSii[String(l.codigo)] = Math.round(Number(l.montoSv) || 0);
    });
    renderF22ContrasteTable();
};

window.limpiarPropuestaF22Sii = function() {
    currentF22PropuestaSii = {};
    renderF22ContrasteTable();
};

window.guardarF22Admin = async function() {
    const rut = (document.getElementById('f22-rut-cliente')?.value || currentClientRut || '').trim();
    if (!rut) return alert('Selecciona un cliente primero.');
    if (typeof confirmWriteAgainstActiveContext === 'function' && !confirmWriteAgainstActiveContext(rut, '', 'guardar/declarar el F22 anual')) {
        return;
    }
    const anioComercial = Number(document.getElementById('f22-anio-comercial')?.value) || (new Date().getFullYear() - 1);
    const regimenOverride = document.getElementById('f22-regimen')?.value || '';
    const estado = document.getElementById('f22-save-estado')?.value || 'BORRADOR';
    const folioSii = (document.getElementById('f22-save-folio')?.value || '').trim();
    const observaciones = (document.getElementById('f22-save-obs')?.value || '').trim();
    const notificarCliente = Boolean(document.getElementById('f22-save-notificar')?.checked);
    const ajustes = readF22AjustesFromUi(true);

    const btn = document.getElementById('btn-guardar-f22');
    if (btn) {
        btn.disabled = true;
        btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Guardando...';
    }
    try {
        const res = await fetch(`${API_BASE_URL}/admin/f22/guardar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({
                rutCliente: rut,
                anioComercial,
                regimenOverride,
                ajustes,
                propuestaSii: currentF22PropuestaSii,
                ...(Array.isArray(window.currentF22Propietarios) ? { propietarios: window.currentF22Propietarios } : {}),
                ...(readF22Datos14AFromUi() ? { datos14A: readF22Datos14AFromUi() } : {}),
                estado,
                folioSii,
                observaciones,
                notificarCliente
            })
        });
        const result = await res.json();
        if (!res.ok || !result.success) throw new Error(result.error || 'Error guardando F22.');
        alert(result.message || 'F22 guardado correctamente.');
        await calcularF22DesdeRegistros(true);
    } catch (error) {
        console.error('Error guardando F22:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(error) : 'save_f22_error');
        alert(safeAdminError(error, 'No se pudo guardar el Formulario 22.'));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerHTML = '<i class="fas fa-save"></i> Guardar F22 Anual';
        }
    }
};

async function cargarHistorialF22Admin(rutCliente) {
    const tbody = document.getElementById('f22-historial-body');
    if (!tbody || !rutCliente) return;
    tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:#888; padding:16px;">Cargando historial F22...</td></tr>';
    try {
        const res = await fetch(`${API_BASE_URL}/admin/f22/historial?rutCliente=${encodeURIComponent(rutCliente)}`, {
            headers: await adminAuthHeaders()
        });
        const result = await res.json();
        if (!res.ok || !result.success || !Array.isArray(result.data) || result.data.length === 0) {
            tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:#888; padding:16px;">Sin declaraciones F22 guardadas aún para este cliente.</td></tr>';
            return;
        }
        tbody.innerHTML = result.data.map(item => {
            const montoFinal = Number(item.devolucionSolicitada || 0) > 0
                ? `<span style="color:#4ade80;">Dev. ${formatF29Money(item.devolucionSolicitada)}</span>`
                : (Number(item.impuestoAPagar || 0) > 0
                    ? `<span style="color:#fde047;">Pagar ${formatF29Money(item.impuestoAPagar)}</span>`
                    : '$0');
            const st = String(item.estado || 'BORRADOR').toUpperCase();
            const stBg = st === 'DECLARADO' ? 'rgba(74,222,128,0.18)' : 'rgba(255,255,255,0.08)';
            const stCol = st === 'DECLARADO' ? '#4ade80' : '#ffffff';
            return `
                <tr>
                    <td style="font-weight:700;">AT ${escapeDocHtml(String(item.anioTributario || ''))} <span style="color:#94a3b8; font-weight:400;">(AC ${escapeDocHtml(String(item.anioComercial || ''))})</span></td>
                    <td style="font-size:12px;">${escapeDocHtml(item.regimenEtiqueta || item.regimenCodigo || '-')}</td>
                    <td class="num-cell">${formatF29Money(item.ingresosTributarios)}</td>
                    <td class="num-cell">${formatF29Money(item.baseImponibleRli)}</td>
                    <td class="num-cell">${formatF29Money(item.impuestoDeterminado)}</td>
                    <td class="num-cell">${formatF29Money(item.totalCreditos ?? item.totalPpm)}</td>
                    <td class="num-cell" style="font-weight:700;">${montoFinal}</td>
                    <td>${escapeDocHtml(item.folioSii || '—')}</td>
                    <td><span class="badge" style="background:${stBg}; color:${stCol};">${escapeDocHtml(st)}</span></td>
                </tr>`;
        }).join('');
    } catch (error) {
        console.error('Error cargando historial F22:', error);
        tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; color:#f87171; padding:16px;">Error cargando historial F22.</td></tr>';
    }
}

window.exportarF22Csv = function() {
    if (!currentF22Data || !Array.isArray(currentF22Data.lineasF22)) {
        return alert('Calcula un F22 primero.');
    }
    const rut = (document.getElementById('f22-rut-cliente')?.value || 'cliente').replace(/[^0-9kK-]/g, '');
    const header = ['Codigo_SII', 'Concepto', 'Calculo_SV_CLP', 'Propuesta_SII_CLP', 'Diferencia_CLP'];
    const rows = currentF22Data.lineasF22.map(l => {
        const code = String(l.codigo);
        const sii = currentF22PropuestaSii[code];
        const hasSii = sii !== undefined && sii !== null && String(sii).trim() !== '';
        const diff = hasSii ? (Math.round(Number(l.montoSv) || 0) - Math.round(Number(sii) || 0)) : '';
        return [code, `"${String(l.concepto || '').replace(/"/g, '""')}"`, Math.round(Number(l.montoSv) || 0), hasSii ? Math.round(Number(sii) || 0) : '', diff].join(';');
    });
    const csv = '\uFEFF' + [header.join(';'), ...rows].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `F22_AT${currentF22Data.anioTributario}_${rut}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
};

// ==========================================
// DRAG & DROP UI FEEDBACK PARA ADMIN
// ==========================================
function setupAdminDropZones() {
    const zones = [
        { drop: 'admin-drop-zone-cartola', input: 'admin-file-upload-cartola' },
        { drop: 'admin-drop-zone-remun', input: 'admin-file-upload-remun' },
        { drop: 'global-drop-zone-cartola', input: 'global-file-upload-cartola' }
    ];

    zones.forEach(z => {
        const dropZone = document.getElementById(z.drop);
        const fileInput = document.getElementById(z.input);

        if (dropZone && fileInput) {
            dropZone.addEventListener('click', () => fileInput.click());

            dropZone.addEventListener('dragover', (e) => {
                e.preventDefault();
                dropZone.style.background = 'rgba(156,2,186,0.15)';
            });

            dropZone.addEventListener('dragleave', () => {
                dropZone.style.background = 'rgba(156,2,186,0.05)';
            });

            dropZone.addEventListener('drop', (e) => {
                e.preventDefault();
                dropZone.style.background = 'rgba(156,2,186,0.05)';
                if (e.dataTransfer.files.length) {
                    fileInput.files = e.dataTransfer.files;
                    if (z.drop === 'global-drop-zone-cartola') {
                        handleGlobalCartolaPreview(e.dataTransfer.files[0]);
                    } else {
                        alert('Archivo cargado en memoria listo para ser procesado.');
                    }
                }
            });

            fileInput.addEventListener('change', (e) => {
                if (e.target.files.length) {
                    if (z.drop === 'global-drop-zone-cartola') {
                        handleGlobalCartolaPreview(e.target.files[0]);
                    } else {
                        alert('Archivo cargado en memoria listo para ser procesado.');
                    }
                }
            });
        }
    });
}

document.addEventListener('DOMContentLoaded', () => {
    setupAdminDropZones();
});

// ==========================================
// VISTAS GLOBALES / TRANSVERSALES
// ==========================================

async function loadVencimientosGlobales() {
    const tbodyAtrasados = document.getElementById('table-vencimientos-atrasados-body');
    const tbodyProximos = document.getElementById('table-vencimientos-proximos-body');
    if(!tbodyAtrasados || !tbodyProximos) return;
    
    tbodyAtrasados.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">Cargando atrasados...</td></tr>';
    tbodyProximos.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">Cargando próximos...</td></tr>';

    try {
        const res = await fetch(`${API_BASE_URL}/get-vencimientos-globales`);
        const json = await res.json();
        
        if(json.success && json.data.length > 0) {
            tbodyAtrasados.innerHTML = '';
            tbodyProximos.innerHTML = '';
            
            const hoy = new Date();
            hoy.setHours(0,0,0,0);
            const en15Dias = new Date(hoy);
            en15Dias.setDate(en15Dias.getDate() + 15);

            let countAtrasados = 0;
            let countProximos = 0;

            json.data.forEach(v => {
                const fechaVenc = new Date(v.fecha);
                fechaVenc.setHours(23,59,59,999); // Final del día de vencimiento
                
                const esAtrasado = (fechaVenc < hoy) && v.estado === 'pendiente';
                const esProximo = (fechaVenc >= hoy && fechaVenc <= en15Dias);

                if (!esAtrasado && !esProximo) return; // Ignorar otros

                const tr = document.createElement('tr');
                tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';
                let estadoBadge = v.estado === 'pendiente' 
                    ? (esAtrasado ? '<span class="badge" style="background: rgba(255,107,107,0.2); color: #ff6b6b;">Atrasado</span>' : '<span class="badge" style="background: rgba(255,193,7,0.2); color: #ffc107;">Pendiente</span>')
                    : '<span class="badge" style="background: rgba(74,222,128,0.2); color: #4ade80;">Completado</span>';
                
                tr.innerHTML = `
                    <td style="padding: 15px;">${v.clienteNombre}</td>
                    <td style="padding: 15px; font-weight: 500;">${v.tipo.toUpperCase()}</td>
                    <td style="padding: 15px;">${v.periodo}</td>
                    <td style="padding: 15px;">${new Date(v.fecha).toLocaleDateString('es-CL')}</td>
                    <td style="padding: 15px;">${estadoBadge}</td>
                `;
                
                if (esAtrasado) {
                    tbodyAtrasados.appendChild(tr);
                    countAtrasados++;
                } else if (esProximo) {
                    tbodyProximos.appendChild(tr);
                    countProximos++;
                }
            });

            if(countAtrasados === 0) tbodyAtrasados.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #888;">No hay trámites atrasados. ¡Excelente!</td></tr>';
            if(countProximos === 0) tbodyProximos.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #888;">No hay trámites próximos en los siguientes 15 días.</td></tr>';
            
        } else {
            tbodyAtrasados.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">No hay vencimientos globales.</td></tr>';
            tbodyProximos.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">No hay vencimientos globales.</td></tr>';
        }
    } catch (e) {
        console.error(e);
        tbodyAtrasados.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: red;">Error al cargar calendario.</td></tr>';
        tbodyProximos.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: red;">Error al cargar calendario.</td></tr>';
    }
}

// --- SINCRONIZACIÓN DE CONTEXTO GLOBAL Y GUARDA ANTI-ERROR EN ESCRITURAS ---
function findAdminClientDisplayName(rut) {
    if (!rut) return '';
    const list = Array.isArray(window.clientesData) ? window.clientesData : [];
    const match = list.find(c => {
        const candidate = c && (c.rut || c.RUT_EMPRESA || c.rut_empresa || c.id);
        if (!candidate) return false;
        return window.SVClientDirectory
            ? window.SVClientDirectory.isSameClientRut(candidate, rut)
            : String(candidate).trim() === String(rut).trim();
    });
    if (!match) return '';
    return String(match.razonSocial || match.razon_social || match.nombre || match.NOMBRE_EMPRESA || '').trim();
}

function getActiveGlobalClientContext() {
    if (window.adminTenantContext) {
        const state = window.adminTenantContext.getState();
        const clientId = state.activeClientId || '';
        const clientName = (state.activeClient && (state.activeClient.razonSocial || state.activeClient.nombre))
            || findAdminClientDisplayName(clientId);
        return { clientId, clientName };
    }
    const sel = document.getElementById('global-active-client-select');
    const clientId = sel ? String(sel.value || '').trim() : '';
    return { clientId, clientName: findAdminClientDisplayName(clientId) };
}

function evaluateAdminContextMismatch(targetClientId, targetClientName, actionLabel) {
    const active = getActiveGlobalClientContext();
    const resolvedTargetName = String(targetClientName || '').trim() || findAdminClientDisplayName(targetClientId);
    if (window.SVClientDirectory && typeof window.SVClientDirectory.detectClientContextMismatch === 'function') {
        return window.SVClientDirectory.detectClientContextMismatch({
            activeClientId: active.clientId,
            activeClientName: active.clientName,
            targetClientId,
            targetClientName: resolvedTargetName,
            actionLabel
        });
    }
    const cleanActive = String(active.clientId || '').trim();
    const cleanTarget = String(targetClientId || '').trim();
    if (!cleanActive || !cleanTarget || cleanActive === cleanTarget) {
        return { mismatch: false, bannerText: '', confirmMessage: '' };
    }
    const activeLabel = active.clientName ? `${active.clientName} (${cleanActive})` : cleanActive;
    const targetLabel = resolvedTargetName ? `${resolvedTargetName} (${cleanTarget})` : cleanTarget;
    return {
        mismatch: true,
        activeLabel,
        targetLabel,
        bannerText: `Viendo filtro de ${targetLabel} · Contexto global: ${activeLabel}`,
        confirmMessage: `⚠️ Desfase de cliente detectado\n\nTu contexto activo es ${activeLabel}, pero ${actionLabel || 'esta acción'} afectará a ${targetLabel}.\n\n¿Deseas continuar de todas formas?`
    };
}

function confirmWriteAgainstActiveContext(targetClientId, targetClientName, actionLabel) {
    const check = evaluateAdminContextMismatch(targetClientId, targetClientName, actionLabel);
    if (!check.mismatch) return true;
    return window.confirm(check.confirmMessage);
}
window.confirmWriteAgainstActiveContext = confirmWriteAgainstActiveContext;

function selectOptionByClientRut(selectEl, targetRut) {
    if (!selectEl) return false;
    if (!targetRut) {
        selectEl.value = '';
        return true;
    }
    const opts = Array.from(selectEl.options);
    const matched = opts.find(o => {
        if (!o.value) return false;
        return window.SVClientDirectory
            ? window.SVClientDirectory.isSameClientRut(o.value, targetRut)
            : o.value === targetRut;
    });
    if (matched) {
        selectEl.value = matched.value;
        return true;
    }
    return false;
}

function updateDocumentalContextMismatchBanner() {
    const banner = document.getElementById('doc-context-mismatch-banner');
    const textEl = document.getElementById('doc-context-mismatch-text');
    const filterSel = document.getElementById('filtro-doc-cliente');
    if (!banner || !textEl || !filterSel) return;

    const localRut = String(filterSel.value || '').trim();
    if (!localRut) {
        banner.style.display = 'none';
        textEl.textContent = '';
        return;
    }

    const check = evaluateAdminContextMismatch(localRut, '', 'el filtro documental');
    if (check.mismatch) {
        textEl.textContent = check.bannerText;
        banner.style.display = 'flex';
    } else {
        banner.style.display = 'none';
        textEl.textContent = '';
    }
}
window.updateDocumentalContextMismatchBanner = updateDocumentalContextMismatchBanner;

window.syncDocFilterToGlobalContext = function() {
    const filterSel = document.getElementById('filtro-doc-cliente');
    if (!filterSel) return;
    const active = getActiveGlobalClientContext();
    if (active.clientId) {
        selectOptionByClientRut(filterSel, active.clientId);
    } else {
        filterSel.value = '';
    }
    updateDocumentalContextMismatchBanner();
    loadDocumentosGlobales();
};

window.clearDocClientFilter = function() {
    const filterSel = document.getElementById('filtro-doc-cliente');
    if (!filterSel) return;
    filterSel.value = '';
    updateDocumentalContextMismatchBanner();
    loadDocumentosGlobales();
};

window.updateAdminUploadContextNotice = function() {
    const notice = document.getElementById('admin-upload-context-notice');
    const selectModal = document.getElementById('admin-upload-cliente');
    if (!notice || !selectModal) return;
    const targetRut = String(selectModal.value || '').trim();
    const check = evaluateAdminContextMismatch(targetRut, '', 'esta subida');
    if (check.mismatch) {
        notice.textContent = `⚠️ Contexto global activo: ${check.activeLabel}. El documento se subirá a ${check.targetLabel} (se pedirá confirmación al guardar).`;
        notice.style.display = 'block';
    } else {
        notice.style.display = 'none';
        notice.textContent = '';
    }
};

// --- SUBIDA DE DOCUMENTOS (ADMIN) ---
function openAdminUploadModal() {
    const modal = document.getElementById('admin-upload-modal');
    if(modal) {
        // Clonar las opciones del filtro de clientes al select del modal (saltando el "Todos")
        const selectFiltro = document.getElementById('filtro-doc-cliente');
        const selectModal = document.getElementById('admin-upload-cliente');
        if(selectFiltro && selectModal) {
            selectModal.innerHTML = '';
            Array.from(selectFiltro.options).forEach((opt, idx) => {
                if(idx > 0) { // Omitir "Todos los Clientes"
                    const newOpt = document.createElement('option');
                    newOpt.value = opt.value;
                    newOpt.text = opt.text;
                    selectModal.appendChild(newOpt);
                }
            });
            const active = getActiveGlobalClientContext();
            if (active.clientId) {
                selectOptionByClientRut(selectModal, active.clientId);
            } else if (selectFiltro.value) {
                selectOptionByClientRut(selectModal, selectFiltro.value);
            }
        }
        updateAdminUploadContextNotice();
        modal.style.display = 'flex';
    }
}

let isAdminDocumentUploadInFlight = false;
let pendingAdminUploadAttemptKey = null;
let pendingAdminUploadFingerprint = '';

function createAdminUploadIdempotencyKey() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return `adm-${crypto.randomUUID()}`;
    }
    return `adm-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
        reader.onabort = () => reject(new Error('La lectura del archivo fue cancelada.'));
        reader.readAsDataURL(file);
    });
}

function formatAdminDocumentError(data, httpStatus, fallback) {
    const code = data && typeof data.code === 'string' ? data.code : '';
    const serverMsg = data && typeof data.error === 'string' ? data.error : '';
    if (httpStatus === 413 || code === 'FILE_TOO_LARGE') {
        return safeAdminError(serverMsg || 'El archivo excede el tamaño máximo permitido (10 MB).', 'El archivo excede el tamaño máximo permitido (10 MB).', 413);
    }
    if (code === 'SUSPICIOUS_DOUBLE_EXTENSION') {
        return safeAdminError(serverMsg || 'Nombre de archivo rechazado por doble extensión sospechosa.', 'Nombre de archivo rechazado por doble extensión sospechosa.', 415);
    }
    if (code === 'INVALID_FILE_SIGNATURE') {
        return safeAdminError(serverMsg || 'El contenido real del archivo está dañado o no corresponde al formato declarado.', 'El contenido real del archivo está dañado o no corresponde al formato declarado.', 415);
    }
    if (httpStatus === 415 || code === 'UNSUPPORTED_FILE_TYPE' || code === 'INVALID_MIME_TYPE') {
        return safeAdminError(serverMsg || 'Tipo de archivo no permitido. Verifica los formatos habilitados (PDF por defecto).', 'Tipo de archivo no permitido. Verifica los formatos habilitados (PDF por defecto).', 415);
    }
    if (httpStatus === 403 || code === 'ACCESS_DENIED') {
        return safeAdminError(serverMsg || 'No tienes permiso para realizar esta acción sobre el documento.', 'No tienes permiso para realizar esta acción sobre el documento.', 403);
    }
    if (httpStatus === 404 || code === 'DOCUMENT_NOT_FOUND') {
        return safeAdminError(serverMsg || 'El documento solicitado no está disponible.', 'El documento solicitado no está disponible.', 404);
    }
    if (httpStatus === 409 || code === 'UPLOAD_IN_PROGRESS') {
        return safeAdminError(serverMsg || 'Ya hay una subida en curso para este documento. Espera unos segundos.', 'Ya hay una subida en curso para este documento. Espera unos segundos.', 409);
    }
    return safeAdminError(serverMsg, fallback || 'No se pudo completar la operación documental.', httpStatus);
}

function closeAdminUploadModal() {
    const modal = document.getElementById('admin-upload-modal');
    if (modal) modal.style.display = 'none';

    // Limpiar input, categoría y clave de intento al cerrar
    const fileInput = document.getElementById('admin-upload-file');
    if (fileInput) fileInput.value = '';
    const categoriaSelect = document.getElementById('admin-upload-categoria');
    if (categoriaSelect) categoriaSelect.value = 'documentos';
    pendingAdminUploadAttemptKey = null;
    pendingAdminUploadFingerprint = '';
}

async function uploadDocumentAsAdmin() {
    if (isAdminDocumentUploadInFlight) {
        return;
    }

    const fileInput = document.getElementById('admin-upload-file');
    const clienteId = document.getElementById('admin-upload-cliente').value;
    const categoriaEl = document.getElementById('admin-upload-categoria');
    const categoria = categoriaEl ? String(categoriaEl.value || 'documentos').trim() : 'documentos';
    const btn = document.getElementById('btn-admin-upload');

    if (!clienteId) {
        alert('Selecciona un cliente destino.');
        return;
    }

    if (!fileInput.files || fileInput.files.length === 0) {
        alert('Selecciona un archivo para subir.');
        return;
    }

    const file = fileInput.files[0];
    const maxAdminUploadBytes = 10 * 1024 * 1024;
    if (!file || file.size === 0) {
        alert('El archivo seleccionado está vacío.');
        return;
    }
    if (file.size > maxAdminUploadBytes) {
        alert('El archivo excede el tamaño máximo permitido (10 MB).');
        return;
    }
    const nameParts = String(file.name || '').toLowerCase().split('.').filter(Boolean);
    const suspiciousIntermediateExts = new Set(['exe', 'bat', 'cmd', 'js', 'mjs', 'php', 'sh', 'ps1', 'html', 'htm', 'svg', 'vbs', 'dll', 'msi', 'scr']);
    if (nameParts.length > 2 && nameParts.slice(1, -1).some(ext => suspiciousIntermediateExts.has(ext))) {
        alert('Nombre de archivo rechazado por doble extensión sospechosa.');
        return;
    }

    if (!confirmWriteAgainstActiveContext(clienteId, '', 'la subida de documento')) {
        return;
    }

    const fingerprint = `${clienteId}::${categoria}::${file.name}::${file.size}::${file.lastModified}`;
    if (!pendingAdminUploadAttemptKey || pendingAdminUploadFingerprint !== fingerprint) {
        pendingAdminUploadAttemptKey = createAdminUploadIdempotencyKey();
        pendingAdminUploadFingerprint = fingerprint;
    }

    isAdminDocumentUploadInFlight = true;
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Subiendo...';

    try {
        const base64 = await readFileAsDataUrl(file);
        const authHeaders = await adminAuthHeaders();

        const res = await fetch(`${API_BASE_URL}/admin/documentos/upload`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Idempotency-Key': pendingAdminUploadAttemptKey,
                ...authHeaders
            },
            body: JSON.stringify({
                fileBase64: base64,
                filename: file.name,
                mimeType: file.type,
                clienteId: clienteId,
                categoria: categoria,
                idempotencyKey: pendingAdminUploadAttemptKey
            })
        });

        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
            pendingAdminUploadAttemptKey = null;
            pendingAdminUploadFingerprint = '';
            if (data.posibleDuplicado) {
                alert('⚠️ Documento subido, pero se detectó un posible duplicado con un archivo anterior de este cliente.');
            }
            closeAdminUploadModal();
            loadDocumentosGlobales(); // Refrescar la tabla
            if (typeof loadBandejaPendientes === 'function') loadBandejaPendientes();
            return;
        }

        if (data.estadoConciliacion === 'pendiente_conciliacion') {
            pendingAdminUploadAttemptKey = null;
            pendingAdminUploadFingerprint = '';
            const incidentRef = data.incidentId ? ` (Ref: ${data.incidentId})` : '';
            alert(
                safeAdminError(
                    data.error,
                    'El archivo se cargó pero quedó pendiente de conciliación. Reporta esta referencia al equipo técnico.',
                    res.status
                ) + incidentRef
            );
            return;
        }

        alert(formatAdminDocumentError(data, res.status, 'No se pudo subir el documento.'));
    } catch (uploadErr) {
        console.error('Error subiendo documento admin:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(uploadErr) : 'admin_upload_error');
        alert(safeAdminError(uploadErr, 'No se pudo subir el documento.'));
    } finally {
        isAdminDocumentUploadInFlight = false;
        btn.disabled = false;
        btn.innerHTML = '<i class="fas fa-cloud-upload-alt"></i> Subir Documento';
    }
}

window.documentosGlobalesCache = [];
let currentClassifyDocMode = 'dte';

function escapeDocHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function renderDocumentStatusBadge(d) {
    const estado = String(d.estado || 'sin_clasificar').toLowerCase();
    const styles = {
        sin_clasificar: { bg: 'rgba(255,193,7,0.2)', color: '#ffc107', label: 'Sin Clasificar' },
        registrado: {
            bg: 'rgba(74,222,128,0.2)',
            color: '#4ade80',
            label: d.duplicado ? 'Registrado (sin duplicar)' : 'Registrado'
        },
        clasificado: { bg: 'rgba(96,165,250,0.2)', color: '#60a5fa', label: 'Clasificado' },
        duplicado: { bg: 'rgba(245,158,11,0.25)', color: '#fbbf24', label: 'Duplicado' },
        observado: { bg: 'rgba(248,113,113,0.22)', color: '#f87171', label: 'Observado' }
    };
    const info = styles[estado] || styles.sin_clasificar;
    let html = `<span class="badge" style="background: ${info.bg}; color: ${info.color};">${info.label}</span>`;
    if (d.posibleDuplicado && estado === 'sin_clasificar') {
        html += `<div style="margin-top: 4px;"><span class="badge" style="background: rgba(245,158,11,0.18); color: #fcd34d; font-size: 11px;"><i class="fas fa-exclamation-triangle"></i> Posible duplicado</span></div>`;
    }
    return html;
}

function formatDocObservationForDisplay(rawObs) {
    const full = String(rawObs || '').trim();
    if (!full) return '';
    // Acorta hashes técnicos largos (p.ej. dte-216a0f38f8cb3a3a...) para mantener lectura limpia
    return full.replace(/\b([a-z]{2,6}-[a-f0-9]{10})[a-f0-9]{8,}\b/gi, '$1…');
}

function formatDocClassificationSummary(d) {
    const parts = [];
    if (d.clasificacion) {
        parts.push(`<strong style="color: #e2e8f0; display: block; line-height: 1.3;">${escapeDocHtml(String(d.clasificacion).replace(/_/g, ' '))}</strong>`);
    }
    if (d.observacion) {
        const fullObs = String(d.observacion).trim();
        const shortObs = formatDocObservationForDisplay(fullObs);
        parts.push(
            `<div title="${escapeDocHtml(fullObs)}" style="color: #9ca3af; font-size: 12px; line-height: 1.35; margin-top: 3px; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; word-break: break-word;">${escapeDocHtml(shortObs)}</div>`
        );
    }
    if (d.asientoId) {
        const fullAsiento = String(d.asientoId).trim();
        parts.push(`<div title="${escapeDocHtml(fullAsiento)}" style="color: #60a5fa; font-size: 11px; margin-top: 3px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">Asiento: ${escapeDocHtml(fullAsiento.slice(0, 14))}</div>`);
    }
    return parts.length ? parts.join('') : '<span style="color: #666; font-size: 12px;">Sin observación</span>';
}

async function loadDocumentosGlobales() {
    updateDocumentalContextMismatchBanner();
    const tbody = document.getElementById('table-documentos-body');
    if(!tbody) return;
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding: 20px;">Cargando documentos...</td></tr>';

    // Leer filtros
    const filtroCliente = document.getElementById('filtro-doc-cliente')?.value;
    const filtroEstado = document.getElementById('filtro-doc-estado')?.value;
    const filtroSubido = document.getElementById('filtro-doc-subido')?.value;
    const filtroDesde = document.getElementById('filtro-doc-desde')?.value;
    const filtroHasta = document.getElementById('filtro-doc-hasta')?.value;

    try {
        const res = await fetch(`${API_BASE_URL}/get-documentos-globales`);
        const json = await res.json();
        
        if(json.success && json.data.length > 0) {
            window.documentosGlobalesCache = json.data;
            let filteredData = json.data;

            // Aplicar filtros
            if (filtroCliente) {
                filteredData = filteredData.filter(d => (
                    window.SVClientDirectory
                        ? window.SVClientDirectory.isSameClientRut(d.clienteId, filtroCliente)
                        : d.clienteId === filtroCliente
                ));
            }
            if (filtroEstado) {
                filteredData = filteredData.filter(d => d.estado === filtroEstado);
            }
            if (filtroSubido) {
                filteredData = filteredData.filter(d => d.subidoPor === filtroSubido);
            }
            if (filtroDesde) {
                const dateDesde = new Date(filtroDesde);
                filteredData = filteredData.filter(d => new Date(d.fechaSubida) >= dateDesde);
            }
            if (filtroHasta) {
                const dateHasta = new Date(filtroHasta);
                dateHasta.setHours(23, 59, 59, 999);
                filteredData = filteredData.filter(d => new Date(d.fechaSubida) <= dateHasta);
            }

            if (filteredData.length === 0) {
                tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding: 20px;">No se encontraron documentos con estos filtros.</td></tr>';
                return;
            }

            tbody.innerHTML = '';
            filteredData.forEach(d => {
                const tr = document.createElement('tr');
                tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';
                const docIdEsc = escapeDocHtml(d.id);
                const classifyLabel = d.estado === 'sin_clasificar' ? 'Clasificar' : 'Editar';
                
                tr.innerHTML = `
                    <td style="padding: 14px 12px; white-space: nowrap;">${escapeDocHtml(d.clienteNombre || d.clienteId || 'Desconocido')}</td>
                    <td style="padding: 14px 12px; font-weight: 500; max-width: 240px; overflow-wrap: anywhere;">📄 ${escapeDocHtml(d.nombreArchivo || 'Documento')}</td>
                    <td style="padding: 14px 12px; white-space: nowrap;">${escapeDocHtml(d.subidoPor || '-')}</td>
                    <td class="date-cell" style="padding: 14px 12px; white-space: nowrap;">${new Date(d.fechaSubida).toLocaleDateString()}</td>
                    <td style="padding: 14px 12px; white-space: nowrap;">${renderDocumentStatusBadge(d)}</td>
                    <td style="padding: 14px 16px 14px 12px; max-width: 290px; width: 290px; overflow: hidden; white-space: normal; overflow-wrap: anywhere;">${formatDocClassificationSummary(d)}</td>
                    <td style="padding: 14px 12px; white-space: nowrap; width: 1%;">
                        <div style="display: flex; gap: 8px; flex-wrap: nowrap; align-items: center;">
                            <button class="btn-secondary" onclick="viewDocument('${docIdEsc}')" style="background: transparent; border: 1px solid #555; padding: 5px 10px; border-radius: 6px; color: white; font-size: 12px;">Ver</button>
                            <button class="btn-primary" onclick="openClassifyDocumentModal('${docIdEsc}')" style="padding: 5px 11px; border-radius: 6px; font-size: 12px;">${classifyLabel}</button>
                            <button class="btn-secondary" onclick="deleteDocumentAdmin('${docIdEsc}')" style="background: transparent; border: 1px solid #ff4444; padding: 5px 9px; border-radius: 6px; color: #ff4444; font-size: 12px;" title="Eliminar"><i class="fas fa-trash"></i></button>
                        </div>
                    </td>
                `;
                tbody.appendChild(tr);
            });
        } else {
            window.documentosGlobalesCache = [];
            tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding: 20px;">No hay documentos.</td></tr>';
        }
    } catch (e) {
        console.error(e);
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding: 20px; color: red;">Error al cargar documentos.</td></tr>';
    }
}

// Sobrescribir (o extender) switchView si es necesario, pero es más fácil
// agregarlo a los onClick en HTML o interceptar
document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-view]');
    if (target) {
        const viewId = target.getAttribute('data-view');
        if (viewId === 'view-calendario') loadVencimientosGlobales();
        if (viewId === 'view-documental') loadDocumentosGlobales();
        if (viewId === 'view-bandeja') loadBandejaPendientes();
    }
});

async function loadBandejaPendientes() {
    const tbody = document.getElementById('table-bandeja-body');
    if(!tbody) return;
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px;">Cargando bandeja de entrada...</td></tr>';

    const elPendientes = document.getElementById('bandeja-kpi-pendientes');
    const elClasificadosHoy = document.getElementById('bandeja-kpi-clasificados-hoy');
    const elClientes = document.getElementById('bandeja-kpi-clientes');

    try {
        const res = await fetch(`${API_BASE_URL}/get-documentos-globales`);
        const json = await res.json();
        if(json.success && Array.isArray(json.data)) {
            window.documentosGlobalesCache = json.data;
            const pendientes = json.data.filter(d => d.estado === 'sin_clasificar');
            const todayKey = new Date().toLocaleDateString('sv-SE');
            const clasificadosHoy = json.data.filter(d => {
                if (!d.estado || d.estado === 'sin_clasificar') return false;
                const refDate = d.clasificadoEn || d.fechaSubida;
                if (!refDate) return false;
                return new Date(refDate).toLocaleDateString('sv-SE') === todayKey;
            }).length;
            const clientesConPendientes = new Set(pendientes.map(d => d.clienteId).filter(Boolean)).size;

            if (elPendientes) elPendientes.textContent = String(pendientes.length);
            if (elClasificadosHoy) elClasificadosHoy.textContent = String(clasificadosHoy);
            if (elClientes) elClientes.textContent = String(clientesConPendientes);

            tbody.innerHTML = '';
            if (pendientes.length === 0) {
                tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px;">No hay documentos pendientes por clasificar.</td></tr>';
                return;
            }

            pendientes.forEach(d => {
                const tr = document.createElement('tr');
                tr.style.borderBottom = '1px solid #222';
                const nombreArchivo = d.nombreArchivo || 'Documento';
                const docIdEsc = escapeDocHtml(d.id);
                
                let icon = '<i class="far fa-file" style="font-size: 20px; color: #aaa;"></i>';
                if (nombreArchivo.toLowerCase().endsWith('.pdf')) icon = '<i class="far fa-file-pdf" style="font-size: 20px; color: #ff6b6b;"></i>';
                if (nombreArchivo.toLowerCase().match(/\.(jpg|jpeg|png)$/)) icon = '<i class="far fa-image" style="font-size: 20px; color: #4ade80;"></i>';
                const duplicateTag = d.posibleDuplicado
                    ? '<span class="badge" style="background: rgba(245,158,11,0.2); color: #fcd34d; font-size: 11px; margin-left: 8px;"><i class="fas fa-exclamation-triangle"></i> Posible duplicado</span>'
                    : '';
                
                tr.innerHTML = `
                    <td style="color: white; font-weight: 600; padding: 15px 0;">
                        <div style="display: flex; align-items: center; gap: 12px; flex-wrap: wrap;">
                            ${icon} <span>${escapeDocHtml(nombreArchivo)}</span>${duplicateTag}
                        </div>
                        ${d.observacion ? `<div style="color: #fbbf24; font-size: 12px; font-weight: 400; margin-top: 4px;">${escapeDocHtml(d.observacion)}</div>` : ''}
                    </td>
                    <td style="color: #ccc; padding: 15px 0;">${escapeDocHtml(d.clienteNombre || 'Desconocido')}</td>
                    <td style="color: #ccc; padding: 15px 0;">${new Date(d.fechaSubida).toLocaleDateString()}</td>
                    <td style="padding: 15px 0; display: flex; gap: 10px; flex-wrap: wrap;">
                        <button class="btn-secondary" onclick="viewDocument('${docIdEsc}')" style="background: transparent; border: 1px solid #555; padding: 6px 14px; border-radius: 8px; color: white;"><i class="fas fa-eye"></i> Ver</button>
                        <button class="btn-primary" onclick="openClassifyDocumentModal('${docIdEsc}')" style="padding: 6px 14px; border-radius: 8px;">Clasificar</button>
                        <button class="btn-secondary" onclick="deleteDocumentAdmin('${docIdEsc}')" style="background: transparent; border: 1px solid #ff4444; padding: 6px 14px; border-radius: 8px; color: #ff4444;"><i class="fas fa-trash"></i> Eliminar</button>
                    </td>
                `;
                tbody.appendChild(tr);
            });
        } else {
            tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px;">No hay documentos pendientes.</td></tr>';
        }
    } catch (e) {
        console.error(e);
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px; color: red;">Error al cargar bandeja.</td></tr>';
    }
}

window.openClassifyDocumentModal = function(documentoId) {
    const doc = (window.documentosGlobalesCache || []).find(item => item.id === documentoId);
    if (!doc) {
        alert('No se encontró el documento seleccionado. Recarga la lista e intenta nuevamente.');
        return;
    }

    document.getElementById('cls-doc-id').value = doc.id;
    document.getElementById('cls-doc-meta').textContent = `${doc.clienteNombre || doc.clienteId || 'Cliente'} · ${doc.nombreArchivo || 'Documento'}`;

    const verBtn = document.getElementById('btn-cls-ver-doc');
    if (verBtn) verBtn.onclick = () => viewDocument(doc.id);

    const dupAlert = document.getElementById('cls-doc-duplicate-alert');
    if (dupAlert) {
        if (doc.posibleDuplicado || doc.duplicado) {
            dupAlert.style.display = 'block';
            dupAlert.textContent = doc.duplicado
                ? '⚠️ Este documento ya está marcado como duplicado o asociado a un DTE existente.'
                : '⚠️ Posible duplicado detectado automáticamente (archivo con mismo contenido o nombre que una carga previa). Puedes marcarlo como Registrado o Duplicado sin crear un nuevo DTE.';
        } else {
            dupAlert.style.display = 'none';
            dupAlert.textContent = '';
        }
    }

    const today = new Date().toISOString().slice(0, 10);
    document.getElementById('cls-dte-tipo-reg').value = doc.clasificacion === 'VENTA' ? 'VENTA' : 'COMPRA';
    document.getElementById('cls-dte-tipo-doc').value = '33';
    document.getElementById('cls-dte-categoria').value = 'Costo de Ventas';
    document.getElementById('cls-dte-fecha').value = today;
    document.getElementById('cls-dte-periodo').value = today.slice(0, 7);
    document.getElementById('cls-dte-folio').value = '';
    document.getElementById('cls-dte-rut').value = '';
    document.getElementById('cls-dte-razon').value = '';
    document.getElementById('cls-dte-neto').value = '';
    document.getElementById('cls-dte-iva').value = '';
    document.getElementById('cls-dte-total').value = '';

    document.getElementById('cls-estado-select').value =
        doc.posibleDuplicado ? 'duplicado' : (doc.estado && doc.estado !== 'sin_clasificar' ? doc.estado : 'registrado');
    document.getElementById('cls-categoria-select').value =
        doc.clasificacion || 'DTE_YA_REGISTRADO';
    document.getElementById('cls-doc-observacion').value = doc.observacion || '';

    toggleClassifyCategoryField();
    switchClassifyDocMode(doc.posibleDuplicado || (doc.estado && doc.estado !== 'sin_clasificar') ? 'estado' : 'dte');

    document.getElementById('modal-clasificar-documento').style.display = 'flex';
};

window.closeClassifyDocumentModal = function() {
    const modal = document.getElementById('modal-clasificar-documento');
    if (modal) modal.style.display = 'none';
};

window.switchClassifyDocMode = function(mode) {
    currentClassifyDocMode = mode === 'estado' ? 'estado' : 'dte';
    const panelDte = document.getElementById('cls-panel-dte');
    const panelEstado = document.getElementById('cls-panel-estado');
    const btnDte = document.getElementById('btn-cls-mode-dte');
    const btnEstado = document.getElementById('btn-cls-mode-estado');

    if (panelDte) panelDte.style.display = currentClassifyDocMode === 'dte' ? 'block' : 'none';
    if (panelEstado) panelEstado.style.display = currentClassifyDocMode === 'estado' ? 'block' : 'none';
    if (btnDte) btnDte.className = currentClassifyDocMode === 'dte' ? 'btn-primary' : 'btn-secondary';
    if (btnEstado) btnEstado.className = currentClassifyDocMode === 'estado' ? 'btn-primary' : 'btn-secondary';
};

window.toggleClassifyCategoryField = function() {
    const tipoReg = document.getElementById('cls-dte-tipo-reg')?.value;
    const wrap = document.getElementById('cls-dte-categoria-wrap');
    if (wrap) wrap.style.display = tipoReg === 'COMPRA' ? 'block' : 'none';
};

window.syncClassifyPeriodFromDate = function() {
    const fecha = document.getElementById('cls-dte-fecha')?.value;
    const periodo = document.getElementById('cls-dte-periodo');
    if (fecha && fecha.length >= 7 && periodo) {
        periodo.value = fecha.slice(0, 7);
    }
};

window.onClassifyDocTypeChange = function() {
    const tipoDoc = document.getElementById('cls-dte-tipo-doc')?.value;
    const bhHint = document.getElementById('cls-dte-bh-hint');
    const ivaTrat = document.getElementById('cls-dte-tratamiento-iva');
    if (bhHint) bhHint.style.display = tipoDoc === 'BH' ? 'block' : 'none';
    if (tipoDoc === 'BH' && ivaTrat) {
        ivaTrat.value = 'no_incluir';
    }
    window.recalcClassifyDteTotals();
};

window.recalcClassifyDteTotals = function() {
    const neto = Number(document.getElementById('cls-dte-neto')?.value) || 0;
    const tipoDoc = document.getElementById('cls-dte-tipo-doc')?.value;
    const iva = ['34', 'BH'].includes(tipoDoc) ? 0 : Math.round(neto * 0.19);
    document.getElementById('cls-dte-iva').value = iva;
    document.getElementById('cls-dte-total').value = Math.round(neto + iva);
};

window.recalcClassifyDteTotalOnly = function() {
    const neto = Number(document.getElementById('cls-dte-neto')?.value) || 0;
    const iva = Number(document.getElementById('cls-dte-iva')?.value) || 0;
    document.getElementById('cls-dte-total').value = Math.round(neto + iva);
};

window.applyQuickDocObservation = function(text, estado, clasificacion) {
    if (estado) document.getElementById('cls-estado-select').value = estado;
    if (clasificacion) document.getElementById('cls-categoria-select').value = clasificacion;
    document.getElementById('cls-doc-observacion').value = text;
};

window.guardarClasificacionDocumento = async function() {
    const documentoId = document.getElementById('cls-doc-id').value;
    if (!documentoId) return;

    const observacion = document.getElementById('cls-doc-observacion').value.trim();
    const btn = document.getElementById('btn-save-classify-doc');
    const originalText = btn ? btn.textContent : 'Guardar Clasificación';

    let payload;
    if (currentClassifyDocMode === 'dte') {
        const tipoReg = document.getElementById('cls-dte-tipo-reg').value;
        const factura = {
            tipoRegistro: tipoReg.toLowerCase(),
            tipoDoc: document.getElementById('cls-dte-tipo-doc').value,
            categoria: tipoReg === 'COMPRA' ? document.getElementById('cls-dte-categoria').value : undefined,
            tratamientoIva: tipoReg === 'COMPRA' ? (document.getElementById('cls-dte-tratamiento-iva')?.value || 'credito_fiscal') : 'credito_fiscal',
            facturaReferenciaFolio: document.getElementById('cls-dte-ref-folio')?.value.trim() || '',
            fecha: document.getElementById('cls-dte-fecha').value,
            periodo: document.getElementById('cls-dte-periodo').value,
            folio: document.getElementById('cls-dte-folio').value.trim(),
            rut: document.getElementById('cls-dte-rut').value.trim(),
            razonSocial: document.getElementById('cls-dte-razon').value.trim(),
            neto: Number(document.getElementById('cls-dte-neto').value) || 0,
            iva: Number(document.getElementById('cls-dte-iva').value) || 0,
            total: Number(document.getElementById('cls-dte-total').value) || 0,
            estado: 'Vigente'
        };

        if (!factura.fecha || !factura.periodo || !factura.folio || !factura.rut || factura.total <= 0) {
            alert('Completa Fecha, Período, Folio, RUT y Total mayor a cero para registrar el DTE.');
            return;
        }
        payload = { modo: 'dte', factura, observacion };
    } else {
        const estado = document.getElementById('cls-estado-select').value;
        const clasificacion = document.getElementById('cls-categoria-select').value;
        if (estado === 'observado' && !observacion) {
            alert('Ingresa una observación para explicar al cliente o al equipo qué requiere revisión.');
            return;
        }
        payload = {
            modo: 'estado',
            estado,
            clasificacion,
            observacion,
            duplicado: estado === 'duplicado'
        };
    }

    const docObj = (window.documentosGlobalesCache || []).find(item => item.id === documentoId) || null;
    if (docObj && docObj.clienteId) {
        const classifyActionLabel = currentClassifyDocMode === 'dte'
            ? 'el registro contable/DTE del documento'
            : 'la clasificación/observación del documento';
        if (!confirmWriteAgainstActiveContext(docObj.clienteId, docObj.clienteNombre || '', classifyActionLabel)) {
            return;
        }
    }

    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Guardando...';
    }

    try {
        const response = await fetch(`${API_BASE_URL}/admin/documentos/${encodeURIComponent(documentoId)}/clasificar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify(payload)
        });
        const rawText = await response.text();
        let result = null;
        try { result = JSON.parse(rawText); } catch (_) {}

        if (!result) {
            alert(response.status === 404
                ? 'El servidor backend todavía no tiene cargado el nuevo endpoint de clasificación (HTTP 404). Reinicia el servidor (node legacy/server.js) y vuelve a intentar.'
                : `El servidor respondió con error HTTP ${response.status} al clasificar el documento.`);
            return;
        }

        if (response.ok && result.success) {
            alert(result.message || 'Documento clasificado correctamente.');
            closeClassifyDocumentModal();
            await Promise.all([loadDocumentosGlobales(), loadBandejaPendientes()]);
            if (typeof loadGlobalInvoicesData === 'function' && globalRcvRut) {
                loadGlobalInvoicesData();
            }
            if (typeof loadGlobalContabilidadData === 'function' && globalContabilidadRut) {
                loadGlobalContabilidadData();
            }
        } else {
            alert(safeAdminError(result.error, 'No se pudo clasificar el documento.', response.status));
        }
    } catch (e) {
        console.error('Error clasificando documento:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'classify_error');
        alert(safeAdminError(e, 'Error de conexión al clasificar el documento.'));
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.textContent = originalText;
        }
    }
};

window.viewDocument = async function(documentoId) {
    if (!documentoId) {
        alert("ID de documento inválido.");
        return;
    }
    
    try {
        const authHeaders = await adminAuthHeaders();
        const res = await fetch(`${API_BASE_URL}/documentos/ver/${encodeURIComponent(documentoId)}`, {
            method: 'GET',
            headers: { 
                ...authHeaders
            }
        });
        
        if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            alert(formatAdminDocumentError(errData, res.status, 'No se pudo abrir el documento.'));
            return;
        }
        
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        window.open(blobUrl, '_blank');
        
    } catch(e) {
        console.error('Error abriendo documento:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'view_doc_error');
        alert(safeAdminError(e, 'Error de conexión al abrir el documento.'));
    }
}

// ==========================================
// PARÁMETROS LEGALES (ART. 43 LIR) Y APERTURA DE EJERCICIO ANUAL
// ==========================================

window.currentLegalParamsState = null;
window.isLegalParamsEditing = false;

function getFallbackLegalParamsForYear(anio) {
    if (window.SVTaxParameters && typeof window.SVTaxParameters.getDefaultLegalParameters === 'function') {
        return window.SVTaxParameters.getDefaultLegalParameters(anio);
    }
    return {
        anio: Number(anio) || new Date().getFullYear(),
        tasasAFP: { Capital: 11.44, Cuprum: 11.44, Habitat: 11.27, Modelo: 10.58, PlanVital: 11.16, ProVida: 11.45, Uno: 10.49 },
        topeImponibleUF: 90.0,
        tasaSalud: 7.0,
        tasaCesantiaIndefinido: 0.6,
        tasaCesantiaPlazoFijo: 3.0,
        tablaImpuestoUnico: [
            { desdeUTM: 0, hastaUTM: 13.5, factor: 0, rebajaUTM: 0 },
            { desdeUTM: 13.5, hastaUTM: 30, factor: 0.04, rebajaUTM: 0.54 },
            { desdeUTM: 30, hastaUTM: 50, factor: 0.08, rebajaUTM: 1.74 },
            { desdeUTM: 50, hastaUTM: 70, factor: 0.135, rebajaUTM: 4.49 },
            { desdeUTM: 70, hastaUTM: 90, factor: 0.23, rebajaUTM: 11.14 },
            { desdeUTM: 90, hastaUTM: 120, factor: 0.304, rebajaUTM: 17.80 },
            { desdeUTM: 120, hastaUTM: 310, factor: 0.35, rebajaUTM: 23.32 },
            { desdeUTM: 310, hastaUTM: null, factor: 0.40, rebajaUTM: 38.82 }
        ],
        source: 'default_art43'
    };
}

function renderTablaImpuestoUnico(tramos, editable) {
    const tbody = document.getElementById('table-impuesto-body');
    if (!tbody) return;
    const rows = Array.isArray(tramos) && tramos.length > 0
        ? tramos
        : getFallbackLegalParamsForYear(document.getElementById('config-anio')?.value).tablaImpuestoUnico;

    tbody.innerHTML = '';
    rows.forEach((tramo, idx) => {
        const tr = document.createElement('tr');
        const hastaVal = (tramo.hastaUTM === null || tramo.hastaUTM === undefined || Number(tramo.hastaUTM) >= 90000)
            ? ''
            : String(tramo.hastaUTM);
        const disabledAttr = editable ? '' : 'disabled';
        const removeBtn = editable
            ? `<button type="button" class="btn-secondary" style="padding: 4px 8px; font-size: 11px; color: #f87171; border-color: rgba(248,113,113,0.35);" onclick="removeTramoImpuesto(${idx})"><i class="fas fa-trash"></i></button>`
            : `<span style="font-size: 11px; color: #94a3b8;">${idx === 0 ? 'Exento' : `Tramo ${idx + 1}`}</span>`;

        tr.innerHTML = `
            <td><input type="number" step="0.01" min="0" class="form-input iu-desde" value="${Number(tramo.desdeUTM) || 0}" ${disabledAttr} style="width: 100%; min-width: 85px; padding: 6px 8px;"></td>
            <td><input type="number" step="0.01" min="0" class="form-input iu-hasta" value="${hastaVal}" placeholder="En adelante" ${disabledAttr} style="width: 100%; min-width: 95px; padding: 6px 8px;"></td>
            <td><input type="number" step="0.001" min="0" max="0.6" class="form-input iu-factor" value="${Number(tramo.factor) || 0}" ${disabledAttr} style="width: 100%; min-width: 80px; padding: 6px 8px;"></td>
            <td><input type="number" step="0.01" min="0" class="form-input iu-rebaja" value="${Number(tramo.rebajaUTM) || 0}" ${disabledAttr} style="width: 100%; min-width: 85px; padding: 6px 8px;"></td>
            <td>${removeBtn}</td>
        `;
        tbody.appendChild(tr);
    });
}

function setLegalParamsEditMode(editable) {
    window.isLegalParamsEditing = Boolean(editable);
    const inputIds = [
        'afp-Capital', 'afp-Cuprum', 'afp-Habitat', 'afp-Modelo', 'afp-PlanVital', 'afp-ProVida', 'afp-Uno',
        'param-topeImponibleUF', 'param-tasaSalud', 'param-cesantiaIndefinido', 'param-cesantiaFijo'
    ];
    inputIds.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.disabled = !editable;
    });
    const btnEdit = document.getElementById('btn-edit-params');
    const btnSave = document.getElementById('btn-save-params');
    const btnAdd = document.getElementById('btn-add-tramo');
    const btnReset = document.getElementById('btn-reset-tramos');
    if (btnEdit) btnEdit.style.display = editable ? 'none' : 'inline-block';
    if (btnSave) btnSave.style.display = editable ? 'inline-block' : 'none';
    if (btnAdd) btnAdd.style.display = editable ? 'inline-block' : 'none';
    if (btnReset) btnReset.style.display = editable ? 'inline-block' : 'none';
}

function renderParametrosLegales(params, editable = false) {
    const anio = document.getElementById('config-anio')?.value || (params && params.anio) || new Date().getFullYear();
    const norm = (window.SVTaxParameters && typeof window.SVTaxParameters.normalizeLegalParameters === 'function')
        ? window.SVTaxParameters.normalizeLegalParameters(params, anio)
        : (params || getFallbackLegalParamsForYear(anio));
    window.currentLegalParamsState = norm;

    const afpMap = norm.tasasAFP || {};
    ['Capital', 'Cuprum', 'Habitat', 'Modelo', 'PlanVital', 'ProVida', 'Uno'].forEach(name => {
        const el = document.getElementById(`afp-${name}`);
        if (el) el.value = afpMap[name] !== undefined ? afpMap[name] : '';
    });

    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val !== undefined && val !== null ? val : '';
    };
    setVal('param-topeImponibleUF', norm.topeImponibleUF);
    setVal('param-tasaSalud', norm.tasaSalud);
    setVal('param-cesantiaIndefinido', norm.tasaCesantiaIndefinido);
    setVal('param-cesantiaFijo', norm.tasaCesantiaPlazoFijo);

    const badge = document.getElementById('impuesto-unico-vigencia-badge');
    if (badge) {
        const label = (window.SVTaxParameters && typeof window.SVTaxParameters.buildVigenciaBadgeText === 'function')
            ? window.SVTaxParameters.buildVigenciaBadgeText({ anio: norm.anio, source: norm.source, actualizadoEn: norm.actualizadoEn })
            : `Art. 43 LIR · Año ${norm.anio} (Tramos legales en UTM)`;
        badge.innerHTML = `<i class="fas fa-check-circle"></i> ${escapeDocHtml(label)}`;
    }

    setLegalParamsEditMode(editable);
    renderTablaImpuestoUnico(norm.tablaImpuestoUnico, editable);
}

window.loadParametrosLegales = async function() {
    const anio = document.getElementById('config-anio')?.value || new Date().getFullYear();
    // Render inmediato determinista para que la tabla nunca aparezca vacía
    renderParametrosLegales(getFallbackLegalParamsForYear(anio), false);

    try {
        const headers = await adminAuthHeaders();
        const res = await fetch(`${API_BASE_URL}/admin/parametros-legales?anio=${encodeURIComponent(anio)}`, { headers });
        const json = await res.json().catch(() => null);
        if (res.ok && json && json.success && json.data) {
            renderParametrosLegales(json.data, false);
        }
    } catch (err) {
        console.warn('No se pudieron cargar parámetros legales desde API; usando respaldo Art. 43 LIR.');
    }
};

window.unlockParametrosLegales = function() {
    const state = window.currentLegalParamsState || getFallbackLegalParamsForYear(document.getElementById('config-anio')?.value);
    renderParametrosLegales(state, true);
};

function readTramosFromTable() {
    const rows = Array.from(document.querySelectorAll('#table-impuesto-body tr'));
    return rows.map(tr => {
        const desde = Number(tr.querySelector('.iu-desde')?.value);
        const hastaRaw = String(tr.querySelector('.iu-hasta')?.value ?? '').trim();
        const factor = Number(tr.querySelector('.iu-factor')?.value);
        const rebaja = Number(tr.querySelector('.iu-rebaja')?.value);
        return {
            desdeUTM: Number.isFinite(desde) ? desde : 0,
            hastaUTM: hastaRaw === '' ? null : Number(hastaRaw),
            factor: Number.isFinite(factor) ? factor : 0,
            rebajaUTM: Number.isFinite(rebaja) ? rebaja : 0
        };
    });
}

window.addTramoImpuesto = function() {
    const tramos = readTramosFromTable();
    const last = tramos[tramos.length - 1];
    const nextDesde = last && last.hastaUTM ? Number(last.hastaUTM) : (last ? Number(last.desdeUTM) + 10 : 0);
    tramos.push({ desdeUTM: nextDesde, hastaUTM: null, factor: 0.4, rebajaUTM: 0 });
    renderTablaImpuestoUnico(tramos, true);
};

window.removeTramoImpuesto = function(index) {
    const tramos = readTramosFromTable();
    if (tramos.length <= 2) {
        alert('La tabla de Impuesto Único debe conservar al menos 2 tramos.');
        return;
    }
    tramos.splice(index, 1);
    renderTablaImpuestoUnico(tramos, true);
};

window.resetTramosImpuestoArt43 = function() {
    const anio = document.getElementById('config-anio')?.value || new Date().getFullYear();
    const def = getFallbackLegalParamsForYear(anio);
    renderTablaImpuestoUnico(def.tablaImpuestoUnico, true);
};

window.saveParametrosLegales = async function() {
    const anio = document.getElementById('config-anio')?.value || new Date().getFullYear();
    const tasasAFP = {};
    ['Capital', 'Cuprum', 'Habitat', 'Modelo', 'PlanVital', 'ProVida', 'Uno'].forEach(name => {
        tasasAFP[name] = Number(document.getElementById(`afp-${name}`)?.value);
    });

    const payload = {
        anio: Number(anio),
        tasasAFP,
        topeImponibleUF: Number(document.getElementById('param-topeImponibleUF')?.value),
        tasaSalud: Number(document.getElementById('param-tasaSalud')?.value),
        tasaCesantiaIndefinido: Number(document.getElementById('param-cesantiaIndefinido')?.value),
        tasaCesantiaPlazoFijo: Number(document.getElementById('param-cesantiaFijo')?.value),
        tablaImpuestoUnico: readTramosFromTable()
    };

    if (window.SVTaxParameters && typeof window.SVTaxParameters.validateLegalParametersPayload === 'function') {
        const check = window.SVTaxParameters.validateLegalParametersPayload(payload, anio);
        if (!check.valid) {
            alert(check.error);
            return;
        }
    }

    const btn = document.getElementById('btn-save-params');
    const prevTxt = btn ? btn.textContent : 'Guardar Parámetros';
    if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }

    try {
        const res = await fetch(`${API_BASE_URL}/admin/parametros-legales/${encodeURIComponent(anio)}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify(payload)
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
            alert(safeAdminError(json.error, 'No se pudieron guardar los parámetros legales.', res.status));
            return;
        }
        renderParametrosLegales(json.data, false);
        alert(json.message || 'Parámetros legales guardados correctamente.');
    } catch (err) {
        console.error('Error guardando parámetros legales:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(err) : 'save_params_error');
        alert(safeAdminError(err, 'Error de conexión al guardar parámetros legales.'));
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = prevTxt; }
    }
};

window.currentEjercicioVigencia = null;

function renderEjercicioVigenciaBanner(vigencia) {
    const banner = document.getElementById('ej-vigencia-banner');
    const anioEl = document.getElementById('ej-vigencia-anio');
    const retEl = document.getElementById('ej-vigencia-retencion');
    const origenEl = document.getElementById('ej-vigencia-origen');
    const warnRow = document.getElementById('ej-vigencia-warning-row');
    const warnTxt = document.getElementById('ej-vigencia-warning-text');
    const confirmChk = document.getElementById('ej-confirm-default-params');
    const confirmLbl = document.getElementById('ej-confirm-default-label');
    if (!banner || !vigencia) return;

    window.currentEjercicioVigencia = vigencia;
    if (anioEl) anioEl.textContent = `${vigencia.anio} (AT ${vigencia.anioTributario})`;
    if (retEl) retEl.textContent = `${Number(vigencia.tasaRetencionHonorariosPct || 0).toFixed(2)}%`;
    if (origenEl) origenEl.textContent = vigencia.origenLabel || (vigencia.parametrosConfirmadosEnFirestore ? 'Guardado en Firestore' : 'Respaldo por defecto');

    if (vigencia.requiereConfirmacionExplicita) {
        banner.style.background = 'rgba(245, 158, 11, 0.10)';
        banner.style.borderColor = 'rgba(245, 158, 11, 0.35)';
        banner.style.color = '#fde68a';
        if (warnRow) warnRow.style.display = 'flex';
        if (warnTxt) warnTxt.textContent = vigencia.advertencia || `Los parámetros legales del año ${vigencia.anio} aún no están confirmados en Firestore.`;
        if (confirmLbl) confirmLbl.textContent = `Confirmo abrir el ejercicio ${vigencia.anio} usando parámetros legales por defecto (respaldo Art. 43 LIR)`;
        if (confirmChk) confirmChk.checked = false;
    } else {
        banner.style.background = 'rgba(74, 222, 128, 0.08)';
        banner.style.borderColor = 'rgba(74, 222, 128, 0.30)';
        banner.style.color = '#bbf7d0';
        if (warnRow) warnRow.style.display = 'none';
        if (confirmChk) confirmChk.checked = false;
    }
}

window.loadEjerciciosAnualesAdmin = async function() {
    const cliSel = document.getElementById('ej-cliente-select');
    const anioSel = document.getElementById('ej-anio-select');
    const badge = document.getElementById('ej-status-badge');
    const info = document.getElementById('ej-status-info');
    const tbody = document.getElementById('table-ejercicios-body');
    if (!cliSel || !anioSel) return;

    const anio = Number(anioSel.value || new Date().getFullYear());
    if (window.SVTaxParameters && typeof window.SVTaxParameters.evaluateFiscalYearParametersStatus === 'function') {
        const localVigencia = window.SVTaxParameters.evaluateFiscalYearParametersStatus({ anioDestino: anio, parametrosLegalesDoc: null });
        renderEjercicioVigenciaBanner(localVigencia);
        const honEl = document.getElementById('ej-tasa-honorarios');
        if (honEl) honEl.value = localVigencia.tasaRetencionHonorariosPct.toFixed(2);
    }

    if (!cliSel.value) {
        const active = typeof getActiveGlobalClientContext === 'function' ? getActiveGlobalClientContext() : { clientId: '' };
        if (active.clientId && typeof selectOptionByClientRut === 'function') {
            selectOptionByClientRut(cliSel, active.clientId);
        }
    }

    const rutCliente = String(cliSel.value || '').trim();
    if (!rutCliente) {
        if (badge) { badge.textContent = 'Selecciona cliente'; badge.style.background = 'rgba(148,163,184,0.16)'; badge.style.color = '#cbd5e1'; }
        if (info) info.textContent = 'Selecciona un cliente para consultar sus ejercicios y previsualizar el arrastre.';
        if (tbody) tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:#888; padding:14px;">Selecciona un cliente para consultar sus ejercicios abiertos.</td></tr>';
        return;
    }

    try {
        const res = await fetch(`${API_BASE_URL}/admin/ejercicios?rutCliente=${encodeURIComponent(rutCliente)}&anio=${encodeURIComponent(anio)}`, {
            headers: await adminAuthHeaders()
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
            if (info) info.textContent = safeAdminError(json.error, 'No se pudieron consultar los ejercicios anuales.', res.status);
            return;
        }

        if (json.vigenciaAnual) {
            renderEjercicioVigenciaBanner(json.vigenciaAnual);
        }

        const src = json.ejercicioExistente || json.sugerenciaApertura || {};
        const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v; };
        setVal('ej-remanente-inicial', Math.round(Number(src.remanenteCreditoFiscalInicial) || 0));
        setVal('ej-tasa-ppm', Number(((Number(src.tasaPPM) || 0) * 100).toFixed(2)));
        setVal('ej-tasa-honorarios', Number(((Number(src.tasaRetencionHonorarios) || 0) * 100).toFixed(2)));
        setVal('ej-utm-apertura', Math.round(Number(src.utmApertura) || 0));
        setVal('ej-saldo-banco', Math.round(Number(src.saldosIniciales?.banco) || 0));
        setVal('ej-saldo-clientes', Math.round(Number(src.saldosIniciales?.clientesPorCobrar) || 0));
        setVal('ej-saldo-proveedores', Math.round(Number(src.saldosIniciales?.proveedoresPorPagar) || 0));
        setVal('ej-perdida-arrastre', Math.round(Number(src.saldosIniciales?.perdidaTributariaArrastre) || 0));

        if (badge) {
            if (json.ejercicioExistente) {
                badge.textContent = `Ejercicio ${anio}: ABIERTO`;
                badge.style.background = 'rgba(74,222,128,0.18)';
                badge.style.color = '#4ade80';
            } else {
                badge.textContent = `Ejercicio ${anio}: Pendiente apertura`;
                badge.style.background = 'rgba(245,158,11,0.18)';
                badge.style.color = '#fbbf24';
            }
        }
        if (info) {
            info.textContent = json.ejercicioExistente
                ? `Ejercicio ${anio} ya abierto el ${String(json.ejercicioExistente.abiertoEn || '').slice(0, 10)}. Actualizarlo requerirá motivo de auditoría.`
                : `Sugerencia calculada desde cierre ${anio - 1}-12 (${src.origenRemanente || 'sin remanente previo'}).`;
        }

        if (tbody) {
            const list = Array.isArray(json.ejercicios) ? json.ejercicios : [];
            if (list.length === 0) {
                tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; color:#888; padding:14px;">Sin ejercicios abiertos aún para este cliente.</td></tr>';
            } else {
                tbody.innerHTML = list.map(e => `
                    <tr>
                        <td style="font-weight:700;">${escapeDocHtml(e.anio || e.id)}</td>
                        <td>AT ${escapeDocHtml(e.anioTributario || (Number(e.anio) + 1))}</td>
                        <td><span class="badge badge-success">${escapeDocHtml(e.estado || 'ABIERTO')}</span></td>
                        <td style="text-align:right;">$${Math.round(Number(e.remanenteCreditoFiscalInicial) || 0).toLocaleString('es-CL')}</td>
                        <td style="text-align:right;">${((Number(e.tasaPPM) || 0) * 100).toFixed(2)}%</td>
                        <td style="text-align:right;">${((Number(e.tasaRetencionHonorarios) || 0) * 100).toFixed(2)}%</td>
                        <td style="font-size:12px; color:#94a3b8;">${escapeDocHtml(String(e.actualizadoEn || e.abiertoEn || '').slice(0, 10))}</td>
                    </tr>
                `).join('');
            }
        }
    } catch (err) {
        console.error('Error cargando ejercicios:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(err) : 'load_ejercicios_error');
    }
};

window.abrirEjercicioAnualAdmin = async function(extra = {}) {
    const rutCliente = String(document.getElementById('ej-cliente-select')?.value || '').trim();
    const anioDestino = Number(document.getElementById('ej-anio-select')?.value || 0);
    if (!rutCliente || !anioDestino) {
        alert('Selecciona un cliente y un año comercial destino.');
        return;
    }

    const confirmDefaultChk = document.getElementById('ej-confirm-default-params');
    const requiereConfirmacion = Boolean(window.currentEjercicioVigencia && window.currentEjercicioVigencia.requiereConfirmacionExplicita);
    let confirmarParametrosPorDefecto = Boolean(extra.confirmarParametrosPorDefecto || (confirmDefaultChk && confirmDefaultChk.checked));
    if (requiereConfirmacion && !confirmarParametrosPorDefecto) {
        alert(
            `⚠️ Los parámetros legales del año ${anioDestino} no están guardados/confirmados en Firestore.\n\n` +
            `Guárdalos primero en "Parámetros Legales" o marca la casilla de confirmación explícita para continuar con el respaldo por defecto.`
        );
        if (confirmDefaultChk) confirmDefaultChk.focus();
        return;
    }

    if (typeof confirmWriteAgainstActiveContext === 'function' && !confirmWriteAgainstActiveContext(rutCliente, '', `la apertura del ejercicio ${anioDestino}`)) {
        return;
    }

    const payload = {
        rutCliente,
        anioDestino,
        remanenteCreditoFiscalInicial: Number(document.getElementById('ej-remanente-inicial')?.value) || 0,
        tasaPPM: Number(document.getElementById('ej-tasa-ppm')?.value) || 0,
        tasaRetencionHonorarios: Number(document.getElementById('ej-tasa-honorarios')?.value) || 0,
        utmApertura: Number(document.getElementById('ej-utm-apertura')?.value) || 0,
        saldosIniciales: {
            banco: Number(document.getElementById('ej-saldo-banco')?.value) || 0,
            clientesPorCobrar: Number(document.getElementById('ej-saldo-clientes')?.value) || 0,
            proveedoresPorPagar: Number(document.getElementById('ej-saldo-proveedores')?.value) || 0,
            perdidaTributariaArrastre: Number(document.getElementById('ej-perdida-arrastre')?.value) || 0
        },
        forceUpdate: Boolean(extra.forceUpdate),
        confirmarParametrosPorDefecto,
        motivo: extra.motivo || ''
    };

    const btn = document.getElementById('btn-abrir-ejercicio');
    const prevHtml = btn ? btn.innerHTML : '';
    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Guardando...'; }

    try {
        const res = await fetch(`${API_BASE_URL}/admin/ejercicios/abrir`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify(payload)
        });
        const json = await res.json().catch(() => ({}));
        if (res.status === 428 && json.code === 'LEGAL_PARAMS_CONFIRMATION_REQUIRED' && !confirmarParametrosPorDefecto) {
            if (json.vigenciaAnual) renderEjercicioVigenciaBanner(json.vigenciaAnual);
            const ok = confirm(`${json.error}\n\n¿Confirmas explícitamente abrir el ejercicio ${anioDestino} usando parámetros por defecto?`);
            if (!ok) return;
            if (confirmDefaultChk) confirmDefaultChk.checked = true;
            if (btn) { btn.disabled = false; btn.innerHTML = prevHtml; }
            return window.abrirEjercicioAnualAdmin({ ...extra, confirmarParametrosPorDefecto: true });
        }
        if (res.status === 409 && json.code === 'EXERCISE_ALREADY_OPEN' && !extra.forceUpdate) {
            const motivo = prompt(
                `El ejercicio ${anioDestino} ya está abierto para este cliente.\n` +
                `Si deseas actualizar los saldos/parámetros de apertura, ingresa un motivo de auditoría (mín. 5 caracteres):`,
                ''
            );
            if (motivo === null) return;
            if (motivo.trim().length < 5) {
                alert('Debes ingresar un motivo de al menos 5 caracteres.');
                return;
            }
            if (btn) { btn.disabled = false; btn.innerHTML = prevHtml; }
            return window.abrirEjercicioAnualAdmin({ ...extra, forceUpdate: true, confirmarParametrosPorDefecto, motivo: motivo.trim() });
        }
        if (!res.ok || !json.success) {
            alert(safeAdminError(json.error, 'No se pudo abrir el ejercicio anual.', res.status));
            return;
        }
        alert(json.message || `Ejercicio ${anioDestino} abierto correctamente.`);
        await window.loadEjerciciosAnualesAdmin();
    } catch (err) {
        console.error('Error abriendo ejercicio:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(err) : 'open_ejercicio_error');
        alert(safeAdminError(err, 'Error de conexión al abrir el ejercicio anual.'));
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = prevHtml; }
    }
};

// Sembrar inmediatamente tramos Art. 43 LIR en UI al cargar el DOM para nunca mostrar tabla vacía
document.addEventListener('DOMContentLoaded', () => {
    const tbody = document.getElementById('table-impuesto-body');
    if (tbody && tbody.children.length === 0) {
        const anio = document.getElementById('config-anio')?.value || new Date().getFullYear();
        renderParametrosLegales(getFallbackLegalParamsForYear(anio), false);
    }
});

// ==========================================
// MAESTRO DE CUENTAS (PLAN DE CUENTAS)
// ==========================================

async function loadMaestroCuentas() {
    try {
        const res = await fetch(`${API_BASE_URL}/cuentas`);
        const json = await res.json();
        if (json.success) {
            window.maestroCuentas = json.data;
            renderMaestroCuentas();
        }
    } catch(e) {
        console.error("Error al cargar cuentas:", e);
    }
}

function renderMaestroCuentas() {
    const tbody = document.getElementById('table-cuentas-body');
    if (!tbody) return; // Si no estamos en la vista de configuración

    if (window.maestroCuentas.length === 0) {
        tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: #888;">No hay cuentas definidas.</td></tr>`;
        return;
    }

    let html = '';
    window.maestroCuentas.forEach(c => {
        const badgeColor = c.activa ? '#4ade80' : '#ef4444';
        const badgeText = c.activa ? 'Activa' : 'Inactiva';
        const actionBtn = c.activa 
            ? `<button class="btn-secondary" style="padding: 3px 6px; font-size: 10px; white-space: nowrap; color: #ef4444; border-color: rgba(239, 68, 68, 0.3);" onclick="toggleCuentaActiva('${c.id}', false)">Desactivar</button>`
            : `<button class="btn-secondary" style="padding: 3px 6px; font-size: 10px; white-space: nowrap; color: #4ade80; border-color: rgba(74, 222, 128, 0.3);" onclick="toggleCuentaActiva('${c.id}', true)">Activar</button>`;
        
        const editBtn = `<button class="btn-secondary" style="padding: 3px 6px; font-size: 10px; white-space: nowrap;" onclick='editarCuenta(${JSON.stringify(c)})'>Editar</button>`;

        html += `
            <tr style="opacity: ${c.activa ? '1' : '0.5'}">
                <td>${c.codigo}</td>
                <td>${c.nombre}</td>
                <td>${c.tipo}</td>
                <td>${c.subtipo || ''}</td>
                <td><span style="display: inline-block; white-space: nowrap; font-size: 11px; background: ${badgeColor}20; color: ${badgeColor}; padding: 2px 6px; border-radius: 4px; border: 1px solid ${badgeColor}40;">${badgeText}</span></td>
                <td>
                    <div style="display: flex; gap: 5px;">
                        ${c.esEditable ? editBtn : ''}
                        ${actionBtn}
                    </div>
                </td>
            </tr>
        `;
    });
    tbody.innerHTML = html;
}

function abrirModalCuenta() {
    document.getElementById('modal-cuenta-id').value = '';
    document.getElementById('modal-cuenta-codigo').value = '';
    document.getElementById('modal-cuenta-nombre').value = '';
    document.getElementById('modal-cuenta-tipo').value = 'Activo';
    document.getElementById('modal-cuenta-subtipo').value = '';
    document.getElementById('modal-cuenta-title').innerText = "Agregar Cuenta";
    document.getElementById('modal-cuenta').style.display = 'flex';
}

function editarCuenta(cuenta) {
    document.getElementById('modal-cuenta-id').value = cuenta.id;
    document.getElementById('modal-cuenta-codigo').value = cuenta.codigo;
    document.getElementById('modal-cuenta-nombre').value = cuenta.nombre;
    document.getElementById('modal-cuenta-tipo').value = cuenta.tipo;
    document.getElementById('modal-cuenta-subtipo').value = cuenta.subtipo || '';
    document.getElementById('modal-cuenta-title').innerText = "Editar Cuenta";
    document.getElementById('modal-cuenta').style.display = 'flex';
}

function cerrarModalCuenta() {
    document.getElementById('modal-cuenta').style.display = 'none';
}

async function guardarCuenta() {
    const id = document.getElementById('modal-cuenta-id').value;
    const payload = {
        codigo: document.getElementById('modal-cuenta-codigo').value.trim(),
        nombre: document.getElementById('modal-cuenta-nombre').value.trim(),
        tipo: document.getElementById('modal-cuenta-tipo').value,
        subtipo: document.getElementById('modal-cuenta-subtipo').value.trim()
    };

    if (!payload.codigo || !payload.nombre) return alert('Código y nombre son requeridos');

    try {
        let url = `${API_BASE_URL}/cuentas`;
        let method = 'POST';
        if (id) {
            url += `/${id}`;
            method = 'PUT';
        }

        const res = await fetch(url, {
            method: method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        
        if (res.ok) {
            cerrarModalCuenta();
            await loadMaestroCuentas();
        } else {
            alert('Error al guardar la cuenta');
        }
    } catch(e) {
        console.error(e);
        alert('Error de red');
    }
}

async function toggleCuentaActiva(id, activar) {
    if (!confirm(`¿Estás seguro de ${activar ? 'activar' : 'desactivar'} esta cuenta?`)) return;
    try {
        const res = await fetch(`${API_BASE_URL}/cuentas/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ activa: activar })
        });
        if (res.ok) {
            await loadMaestroCuentas();
        } else {
            alert('Error al cambiar el estado');
        }
    } catch(e) {
        console.error(e);
        alert('Error de red');
    }
}

// Al cargar admin.js, cargar las cuentas globalmente
document.addEventListener('DOMContentLoaded', () => {
    loadMaestroCuentas();
    bindOperationalShortcutSelectors();
});

// ==========================================
// CONTEXTO GLOBAL DE CLIENTE (TENANT ACTIVO POR PESTAÑA)
// ==========================================

window.adminTenantContext = window.SVTenantContext
    ? window.SVTenantContext.createTenantContextManager()
    : null;
window.currentHonorariosData = null;

function clearOperationalTenantTablesAndForms() {
    adminDataCache = [];
    currentClientRut = '';
    if (typeof globalRcvRut !== 'undefined') globalRcvRut = '';
    if (typeof globalContabilidadRut !== 'undefined') globalContabilidadRut = '';
    if (typeof globalConciliacionRut !== 'undefined') globalConciliacionRut = '';
    currentGlobalCartolaFile = null;
    currentGlobalCartolaCsv = '';
    currentGlobalCartolaRows = [];
    window.adminTrabajadores = [];
    window.currentF29Calculation = null;
    window.currentHonorariosData = null;
    window.facturasDTE = [];

    const emptyTables = [
        ['global-table-ventas-body', 8, 'Selecciona un cliente para ver sus ventas.'],
        ['global-table-compras-body', 9, 'Selecciona un cliente para ver sus compras.'],
        ['global-table-contabilidad-body', 6, 'Selecciona un cliente para ver sus asientos.'],
        ['global-table-conciliacion-body', 6, 'Selecciona un cliente para ver su cartola bancaria.'],
        ['table-admin-trabajadores-body', 7, 'Selecciona un cliente para ver su nómina.'],
        ['table-honorarios-body', 9, 'Selecciona un cliente para consultar sus boletas de honorarios.'],
        ['f29-historial-body', 6, 'Selecciona un cliente para ver su historial F29.']
    ];
    emptyTables.forEach(([id, cols, msg]) => {
        const el = document.getElementById(id);
        if (el) el.innerHTML = `<tr><td colspan="${cols}" style="text-align:center; padding:18px; color:#888;">${msg}</td></tr>`;
    });

    const f29Panel = document.getElementById('f29-cuadratura-panel');
    if (f29Panel) { f29Panel.style.display = 'none'; f29Panel.innerHTML = ''; }
    const cartolaPreview = document.getElementById('admin-cartola-preview-container');
    if (cartolaPreview) cartolaPreview.style.display = 'none';

    ['hon-folio', 'hon-rut-receptor', 'hon-nombre-receptor', 'hon-bruto', 'hon-comprobante', 'hon-nota-interna'].forEach(id => {
        const input = document.getElementById(id);
        if (input) input.value = '';
    });
    const honCobrado = document.getElementById('hon-cobrado');
    if (honCobrado) honCobrado.value = '0';
    const honAprobada = document.getElementById('hon-aprobada');
    if (honAprobada) honAprobada.checked = false;
}

if (window.adminTenantContext) {
    window.adminTenantContext.onClearState(() => {
        clearOperationalTenantTablesAndForms();
    });
    window.adminTenantContext.onChange(({ activeClientId, activeClient }) => {
        syncAllShortcutSelectValues(activeClientId);
        renderGlobalTenantHeader(activeClient);
    });
}

if (window.SVErrorSanitizer) {
    window.SVErrorSanitizer.registerTenantStateCleaner(() => {
        if (window.adminTenantContext) window.adminTenantContext.reset();
        clearOperationalTenantTablesAndForms();
    });
}

function syncAllShortcutSelectValues(rut) {
    const ids = [
        'global-active-client-select',
        'admin-conciliacion-rut',
        'admin-rcv-rut',
        'imp-rut-cliente',
        'f22-rut-cliente',
        'admin-contabilidad-rut',
        'admin-rem-filter-cliente',
        'admin-rem-empresa',
        'admin-honorarios-rut',
        'ej-cliente-select'
    ];
    ids.forEach(id => {
        const el = document.getElementById(id);
        if (!el) return;
        if (!rut) {
            el.value = '';
        } else if (Array.from(el.options).some(o => o.value === rut)) {
            el.value = rut;
        } else {
            el.value = '';
        }
    });
    currentClientRut = rut || '';
    if (typeof globalRcvRut !== 'undefined') globalRcvRut = rut || '';
    if (typeof globalContabilidadRut !== 'undefined') globalContabilidadRut = rut || '';
    if (typeof globalConciliacionRut !== 'undefined') globalConciliacionRut = rut || '';
}

function renderGlobalTenantHeader(activeClient) {
    const badge = document.getElementById('global-active-client-regime-badge');
    const select = document.getElementById('global-active-client-select');
    const regimen = activeClient ? activeClient.regimenTributario : null;

    if (select && activeClient) {
        const key = activeClient.rut || activeClient.id || '';
        if (Array.from(select.options).some(o => o.value === key)) {
            select.value = key;
        }
    } else if (select && !activeClient) {
        select.value = '';
    }

    if (badge) {
        if (!activeClient) {
            badge.textContent = 'CARTERA';
            badge.style.cssText = 'background: #f1f5f9; color: #475569; border: 1px solid #cbd5e1; font-size: 10.5px; font-weight: 700; white-space: nowrap;';
        } else if (regimen === 'SEGUNDA_CATEGORIA_HONORARIOS') {
            badge.textContent = formatRegimenLabel(regimen);
            badge.title = regimen;
            badge.style.cssText = 'background: #f3e8ff; color: #7e22ce; border: 1px solid #d8b4fe; font-size: 10.5px; font-weight: 700; white-space: nowrap;';
        } else if (regimen === 'PRO_PYME_TRANSPARENTE') {
            badge.textContent = formatRegimenLabel(regimen);
            badge.title = regimen;
            badge.style.cssText = 'background: #ccfbf1; color: #0f766e; border: 1px solid #5eead4; font-size: 10.5px; font-weight: 700; white-space: nowrap;';
        } else if (regimen === 'REGIMEN_GENERAL') {
            badge.textContent = formatRegimenLabel(regimen);
            badge.title = regimen;
            badge.style.cssText = 'background: #fef3c7; color: #b45309; border: 1px solid #fcd34d; font-size: 10.5px; font-weight: 700; white-space: nowrap;';
        } else {
            badge.textContent = formatRegimenLabel(regimen);
            badge.title = regimen;
            badge.style.cssText = 'background: #dbeafe; color: #1d4ed8; border: 1px solid #93c5fd; font-size: 10.5px; font-weight: 700; white-space: nowrap;';
        }
    }

    // Mantener todos los módulos visibles en el sidebar del contador: cada módulo filtra sus propios clientes según régimen.
    ['view-rcv-global', 'view-impuestos', 'view-remuneraciones', 'view-honorarios'].forEach(viewId => {
        const link = document.querySelector(`.menu-item[data-view="${viewId}"]`);
        if (!link) return;
        link.style.opacity = '1';
        link.style.display = 'flex';
    });
}

window.initAdminTenantContextWithClients = function(clientes) {
    if (!window.adminTenantContext) return;
    const state = window.adminTenantContext.setClients(clientes);
    syncAllShortcutSelectValues(state.activeClientId);
    renderGlobalTenantHeader(state.activeClient);
    updateDocumentalContextMismatchBanner();
    if (typeof renderClientesTable === 'function') {
        renderClientesTable(window.currentFilter);
    }
    if (window.currentAdminViewId && window.SVTenantContext.isOperationalView(window.currentAdminViewId)) {
        window.syncActiveTenantIntoView(window.currentAdminViewId);
    }
};

window.markTenantFormDirty = function(key) {
    if (window.adminTenantContext) window.adminTenantContext.markDirty(key || 'form');
};

window.clearTenantFormDirty = function(key) {
    if (window.adminTenantContext) window.adminTenantContext.clearDirty(key);
};

window.requireValidActiveClient = function(explicitRut) {
    if (!window.adminTenantContext) {
        const rut = explicitRut || currentClientRut || '';
        return rut ? { allowed: true, clientId: rut } : { allowed: false, error: 'Selecciona un cliente válido primero.' };
    }
    return window.adminTenantContext.requireActiveTenant(explicitRut);
};

window.canOpenViewForActiveTenant = function() {
    // El contador puede abrir cualquier módulo libremente; cada selector filtra los clientes según su régimen.
    return true;
};

window.handleGlobalTenantSelectChange = function(nextRut, opts = {}) {
    if (!window.adminTenantContext) return;
    const prevState = window.adminTenantContext.getState();
    const res = window.adminTenantContext.switchTenant(nextRut, {
        fallbackClient: opts.fallbackClient,
        skipConfirm: Boolean(opts.skipConfirm)
    });
    if (!res.switched) {
        if (res.reason === 'cancelled_unsaved') {
            syncAllShortcutSelectValues(prevState.activeClientId);
        } else if (res.error) {
            alert(res.error);
            syncAllShortcutSelectValues(prevState.activeClientId);
        }
        return;
    }

    if (typeof renderClientesTable === 'function') {
        renderClientesTable(window.currentFilter);
    }

    // Sincronizar filtro local de Gestión Documental si estaba en modo individual
    const docFilterSel = document.getElementById('filtro-doc-cliente');
    let docFilterSynced = false;
    if (docFilterSel) {
        const prevDocVal = String(docFilterSel.value || '').trim();
        const syncedVal = (window.SVClientDirectory && typeof window.SVClientDirectory.resolveSyncedDocFilterValue === 'function')
            ? window.SVClientDirectory.resolveSyncedDocFilterValue(prevDocVal, res.activeClientId || '')
            : (prevDocVal ? (res.activeClientId || '') : '');
        if (syncedVal !== prevDocVal) {
            if (syncedVal) {
                selectOptionByClientRut(docFilterSel, syncedVal);
            } else {
                docFilterSel.value = '';
            }
            docFilterSynced = true;
        }
    }

    // Sincronizar selector del modal de subida si está cerrado (o actualizar aviso si está abierto)
    const uploadModal = document.getElementById('admin-upload-modal');
    const uploadClientSel = document.getElementById('admin-upload-cliente');
    if (uploadClientSel && res.activeClientId && (!uploadModal || uploadModal.style.display === 'none')) {
        selectOptionByClientRut(uploadClientSel, res.activeClientId);
    }
    updateDocumentalContextMismatchBanner();
    updateAdminUploadContextNotice();

    if (opts.skipViewReload) return;

    const currentView = window.currentAdminViewId || 'view-gestion-central';
    if (currentView === 'view-documental' && docFilterSynced && typeof loadDocumentosGlobales === 'function') {
        loadDocumentosGlobales();
        return;
    }

    if (window.SVTenantContext.isOperationalView(currentView)) {
        window.syncActiveTenantIntoView(currentView);
    }
};

window.handleShortcutTenantSelectChange = function(nextRut) {
    window.handleGlobalTenantSelectChange(nextRut);
};

function bindOperationalShortcutSelectors() {
    ['admin-conciliacion-rut', 'admin-rcv-rut', 'imp-rut-cliente', 'f22-rut-cliente', 'admin-contabilidad-rut', 'admin-rem-filter-cliente'].forEach(id => {
        const sel = document.getElementById(id);
        if (!sel || sel.dataset.svTenantBound === 'true') return;
        sel.dataset.svTenantBound = 'true';
        sel.addEventListener('change', () => {
            if (!window.adminTenantContext) return;
            const currentActive = window.adminTenantContext.getState().activeClientId;
            if (sel.value !== currentActive) {
                window.handleGlobalTenantSelectChange(sel.value);
            }
        });
    });
}

window.syncActiveTenantIntoView = function(viewId) {
    const state = window.adminTenantContext ? window.adminTenantContext.getState() : { activeClientId: currentClientRut };
    const rut = state.activeClientId || '';
    syncAllShortcutSelectValues(rut);
    if (!rut) return;

    const hasSelectedIn = (selectId) => {
        const el = document.getElementById(selectId);
        return Boolean(el && el.value);
    };

    if (viewId === 'view-conciliacion' && typeof loadGlobalReconciliationData === 'function') {
        loadGlobalReconciliationData();
    } else if (viewId === 'view-rcv-global' && typeof loadGlobalInvoicesData === 'function') {
        if (!hasSelectedIn('admin-rcv-rut')) { clearOperationalTenantTablesAndForms(); return; }
        loadGlobalInvoicesData();
    } else if (viewId === 'view-impuestos') {
        if (currentImpuestosTab === 'f22' && typeof calcularF22DesdeRegistros === 'function') {
            calcularF22DesdeRegistros(false);
        } else if (typeof calcularF29DesdeRegistros === 'function') {
            if (!hasSelectedIn('imp-rut-cliente')) { clearOperationalTenantTablesAndForms(); return; }
            calcularF29DesdeRegistros(false);
        }
    } else if (viewId === 'view-contabilidad-global' && typeof loadGlobalContabilidadData === 'function') {
        loadGlobalContabilidadData();
    } else if (viewId === 'view-remuneraciones' && typeof loadAdminRemuneraciones === 'function') {
        if (!hasSelectedIn('admin-rem-filter-cliente')) { clearOperationalTenantTablesAndForms(); return; }
        loadAdminRemuneraciones();
    } else if (viewId === 'view-honorarios') {
        if (!hasSelectedIn('admin-honorarios-rut')) { clearOperationalTenantTablesAndForms(); return; }
        loadHonorariosAdmin();
    }
};

window.guardarRegimenDesdeDetalle = async function() {
    const check = window.requireValidActiveClient(currentClientRut);
    if (!check.allowed) return alert(check.error);
    const select = document.getElementById('detail-regimen-select');
    if (!select) return;
    if (!confirmWriteAgainstActiveContext(check.clientId, '', 'el cambio de régimen tributario')) return;
    const nuevoRegimen = select.value;

    try {
        const res = await fetch(`${API_BASE_URL}/admin/clientes/${encodeURIComponent(check.clientId)}/regimen`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ regimenTributario: nuevoRegimen })
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudo actualizar el régimen tributario.', res.status));
            return;
        }
        const label = document.getElementById('detail-regimen');
        if (label) label.textContent = result.regimenTributario;
        alert(result.message || 'Régimen actualizado.');
        await loadClientes();
    } catch (e) {
        console.error('Error guardando régimen:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'regimen_error');
        alert(safeAdminError(e, 'No se pudo actualizar el régimen tributario.'));
    }
};

// ==========================================
// MÓDULO HONORARIOS (2ª CATEGORÍA) — PORTAL CONTADOR
// ==========================================

function formatHonMoney(n) {
    const val = Math.round(Number(n) || 0);
    return val < 0 ? `-$${Math.abs(val).toLocaleString('es-CL')}` : `$${val.toLocaleString('es-CL')}`;
}

window.actualizarPreviewBoletaHonorarios = function() {
    const fechaVal = String(document.getElementById('hon-fecha')?.value || '').trim();
    const tasaEl = document.getElementById('hon-tasa');
    // Sincronizar tasa legal Ley 21.133 cuando cambia el año de #hon-fecha
    if (tasaEl && /^\d{4}-\d{2}-\d{2}$/.test(fechaVal)) {
        const fechaYear = fechaVal.slice(0, 4);
        if (tasaEl.dataset.syncedYear !== fechaYear) {
            const statutoryRate = window.SVHonorariosDomain
                ? window.SVHonorariosDomain.getDefaultRetentionRate(Number(fechaYear))
                : (window.SVTaxParameters ? window.SVTaxParameters.getStatutoryHonorariosRate(Number(fechaYear)) : 0.1525);
            tasaEl.value = String(Number((statutoryRate * 100).toFixed(2)));
            tasaEl.dataset.syncedYear = fechaYear;
        }
    }

    const bruto = Number(document.getElementById('hon-bruto')?.value) || 0;
    const tasaPct = Number(tasaEl?.value);
    const estado = document.getElementById('hon-estado')?.value || 'PENDIENTE';
    const preview = document.getElementById('hon-preview-calc');
    const tasaDecimal = Number.isFinite(tasaPct) ? (tasaPct > 1 ? tasaPct / 100 : tasaPct) : 0.1525;
    const calc = window.SVHonorariosDomain
        ? window.SVHonorariosDomain.computeBoletaAmounts(bruto, tasaDecimal)
        : { montoRetencion: Math.round(bruto * tasaDecimal), montoLiquido: bruto - Math.round(bruto * tasaDecimal) };

    if (estado === 'COBRADO') {
        const cobEl = document.getElementById('hon-cobrado');
        if (cobEl) cobEl.value = String(calc.montoLiquido);
    }
    if (preview) {
        preview.innerHTML = `Retención: <strong>${formatHonMoney(calc.montoRetencion)}</strong> · Líquido a pagar: <strong style="color:#4ade80;">${formatHonMoney(calc.montoLiquido)}</strong>`;
    }
};

window.loadHonorariosAdmin = async function() {
    const tbody = document.getElementById('table-honorarios-body');
    const rutSel = document.getElementById('admin-honorarios-rut')?.value || (window.adminTenantContext ? window.adminTenantContext.getState().activeClientId : '');
    const periodoInput = document.getElementById('hon-periodo');
    const anioSelect = document.getElementById('hon-anio');

    if (periodoInput && !periodoInput.value) {
        periodoInput.value = new Date().toISOString().slice(0, 7);
    }
    const periodo = periodoInput ? periodoInput.value : new Date().toISOString().slice(0, 7);
    const anio = anioSelect ? anioSelect.value : periodo.slice(0, 4);

    if (!rutSel) {
        if (tbody) tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:20px; color:#888;">Selecciona un cliente activo para gestionar Honorarios (2ª Categoría).</td></tr>';
        return;
    }

    if (tbody) tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:20px;">Cargando boletas de honorarios...</td></tr>';

    try {
        const res = await fetch(`${API_BASE_URL}/admin/honorarios?rutCliente=${encodeURIComponent(rutSel)}&periodo=${encodeURIComponent(periodo)}&anio=${encodeURIComponent(anio)}`, {
            headers: { ...await adminAuthHeaders() }
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
            if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:20px; color:#f87171;">${escapeDocHtml(safeAdminError(result.error, 'No se pudieron cargar los honorarios.', res.status))}</td></tr>`;
            return;
        }

        window.currentHonorariosData = result;
        renderHonorariosWorkspace(result);
    } catch (e) {
        console.error('Error cargando honorarios:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'hon_load_error');
        if (tbody) tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:20px; color:#f87171;">${escapeDocHtml(safeAdminError(e, 'Error de conexión al cargar honorarios.'))}</td></tr>`;
    }
};

function renderHonorariosWorkspace(data) {
    const estadoPer = String(data.estadoPeriodo || 'ABIERTO').toUpperCase();
    const isClosed = estadoPer === 'CERRADO' || estadoPer === 'DECLARADO';
    const badge = document.getElementById('hon-periodo-estado-badge');
    const btnCerrar = document.getElementById('btn-hon-cerrar-periodo');
    const btnReabrir = document.getElementById('btn-hon-reabrir-periodo');
    const btnGuardar = document.getElementById('btn-hon-guardar');
    const tasaInfo = document.getElementById('hon-tasa-legal-info');
    const tasaInput = document.getElementById('hon-tasa');

    if (badge) {
        badge.textContent = isClosed ? `PERÍODO ${data.periodo} ${estadoPer}` : `PERÍODO ${data.periodo} ABIERTO`;
        badge.className = isClosed ? 'badge badge-warning' : 'badge badge-success';
    }
    if (btnCerrar) btnCerrar.style.display = isClosed ? 'none' : 'inline-flex';
    if (btnReabrir) btnReabrir.style.display = isClosed ? 'inline-flex' : 'none';
    if (btnGuardar) btnGuardar.disabled = isClosed;

    const anioCom = Number(data.anioComercial || String(data.periodo || '').slice(0, 4)) || new Date().getFullYear();
    const anioTrib = Number(data.anioTributario || (anioCom + 1));
    const tasaPct = Number(((Number(data.tasaLegalAnio) || 0.1525) * 100).toFixed(2));
    if (tasaInfo) tasaInfo.textContent = `Tasa retención legal Año ${anioCom} (AT ${anioTrib}): ${tasaPct}%`;
    if (tasaInput && (!window.adminTenantContext || !window.adminTenantContext.hasUnsavedChanges())) {
        tasaInput.value = String(tasaPct);
        tasaInput.dataset.syncedYear = String(anioCom);
    }

    const m = data.resumen?.mensual || {};
    const a = data.resumen?.anual || {};
    const setTxt = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    setTxt('hon-kpi-bruto-mes', formatHonMoney(m.bruto));
    setTxt('hon-kpi-bruto-anio', `Anual ${anioCom} (AT ${anioTrib}): ${formatHonMoney(a.bruto)} · Percibido: ${formatHonMoney(a.percibido?.bruto)}`);
    setTxt('hon-kpi-ret-mes', formatHonMoney(m.retencion));
    setTxt('hon-kpi-ret-anio', `Anual ${anioCom}: ${formatHonMoney(a.retencion)} · Percibida: ${formatHonMoney(a.percibido?.retencion)}`);
    setTxt('hon-kpi-liq-mes', formatHonMoney(m.liquido));
    setTxt('hon-kpi-liq-anio', `Anual ${anioCom}: ${formatHonMoney(a.liquido)} · Cobrado: ${formatHonMoney(a.percibido?.liquido)}`);
    setTxt('hon-kpi-caja-mes', formatHonMoney(m.abonosConciliadosBanco));
    const diffEl = document.getElementById('hon-kpi-diff-mes');
    if (diffEl) {
        const diff = Number(m.diferenciaCajaVsLiquido) || 0;
        diffEl.textContent = diff === 0 ? 'Caja cuadrada con líquido ($0)' : `Diferencia caja vs líquido: ${formatHonMoney(diff)}`;
        diffEl.style.color = diff === 0 ? '#4ade80' : '#fbbf24';
    }

    const tbody = document.getElementById('table-honorarios-body');
    if (!tbody) return;
    const rows = Array.isArray(data.boletas) ? data.boletas : [];
    if (rows.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align:center; padding:20px; color:#888;">No hay boletas de honorarios registradas para ${escapeDocHtml(data.periodo)}.</td></tr>`;
        return;
    }

    tbody.replaceChildren();
    rows.forEach(b => {
        const tr = document.createElement('tr');
        const tasaLabel = `${(Number(b.tasaRetencion || 0) * 100).toFixed(2)}%${b.excepcionRetencion ? ' (Excepción)' : ''}`;
        const estadoStyle = b.estado === 'COBRADO'
            ? 'background:rgba(74,222,128,0.18);color:#4ade80;'
            : (b.estado === 'PARCIAL' ? 'background:rgba(251,191,36,0.18);color:#fbbf24;' : 'background:rgba(248,113,113,0.18);color:#f87171;');

        tr.innerHTML = `
            <td><div style="font-weight:600;color:white;">Folio ${escapeDocHtml(b.folio)}</div><div style="font-size:11px;color:#94a3b8;">${escapeDocHtml(b.fecha)}</div></td>
            <td><div style="color:white;">${escapeDocHtml(b.nombreReceptor || 'Sin razón social')}</div><div style="font-size:11px;color:#94a3b8;">${escapeDocHtml(b.rutReceptor)}</div></td>
            <td style="font-weight:600;">${formatHonMoney(b.montoBruto)}</td>
            <td><div>${formatHonMoney(b.montoRetencion)}</div><div style="font-size:11px;color:#fbbf24;">${escapeDocHtml(tasaLabel)}</div></td>
            <td style="font-weight:700;color:#4ade80;">${formatHonMoney(b.montoLiquido)}</td>
            <td><div style="color:#cbd5e1;">Cobrado: ${formatHonMoney(b.montoCobrado)}</div><div style="font-size:11px;color:${Number(b.saldoPendiente) > 0 ? '#fbbf24' : '#4ade80'};">Pendiente: ${formatHonMoney(b.saldoPendiente)}</div></td>
            <td><span class="badge" style="${estadoStyle}">${escapeDocHtml(b.estado)}</span></td>
            <td><span class="badge" style="${b.aprobada ? 'background:rgba(74,222,128,0.18);color:#4ade80;' : 'background:rgba(148,163,184,0.16);color:#cbd5e1;'}">${b.aprobada ? 'Aprobada' : 'Borrador interno'}</span></td>
            <td style="text-align:right; white-space:nowrap;">
                <button type="button" class="btn-secondary" style="padding:4px 8px;font-size:11px;margin-right:4px;" ${isClosed || b.estado === 'COBRADO' ? 'disabled' : ''} onclick="conciliarAbonoHonorarios('${escapeDocHtml(b.id)}', ${Number(b.saldoPendiente) || 0})">Abono</button>
                <button type="button" class="btn-secondary" style="padding:4px 8px;font-size:11px;margin-right:4px;" ${isClosed ? 'disabled' : ''} onclick="toggleAprobarBoletaHonorarios('${escapeDocHtml(b.id)}', ${Boolean(b.aprobada)})">${b.aprobada ? 'Ocultar' : 'Aprobar'}</button>
                <button type="button" class="btn-secondary" style="padding:4px 8px;font-size:11px;color:#f87171;border-color:rgba(248,113,113,0.4);" ${isClosed ? 'disabled' : ''} onclick="eliminarBoletaHonorarios('${escapeDocHtml(b.id)}')">Eliminar</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

window.guardarBoletaHonorarios = async function() {
    const check = window.requireValidActiveClient(document.getElementById('admin-honorarios-rut')?.value);
    if (!check.allowed) return alert(check.error);

    const payload = {
        rutCliente: check.clientId,
        boleta: {
            fecha: document.getElementById('hon-fecha')?.value,
            folio: document.getElementById('hon-folio')?.value.trim(),
            rutReceptor: document.getElementById('hon-rut-receptor')?.value.trim(),
            nombreReceptor: document.getElementById('hon-nombre-receptor')?.value.trim(),
            montoBruto: Number(document.getElementById('hon-bruto')?.value),
            tasaRetencion: Number(document.getElementById('hon-tasa')?.value),
            estado: document.getElementById('hon-estado')?.value,
            montoCobrado: Number(document.getElementById('hon-cobrado')?.value) || 0,
            comprobanteRef: document.getElementById('hon-comprobante')?.value.trim(),
            notaInterna: document.getElementById('hon-nota-interna')?.value.trim(),
            aprobada: Boolean(document.getElementById('hon-aprobada')?.checked)
        }
    };

    try {
        const res = await fetch(`${API_BASE_URL}/admin/honorarios/boleta`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify(payload)
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudo registrar la boleta de honorarios.', res.status));
            return;
        }
        window.clearTenantFormDirty('honorarios-form');
        ['hon-folio', 'hon-rut-receptor', 'hon-nombre-receptor', 'hon-bruto', 'hon-comprobante', 'hon-nota-interna'].forEach(id => {
            const el = document.getElementById(id);
            if (el) el.value = '';
        });
        const cob = document.getElementById('hon-cobrado');
        if (cob) cob.value = '0';
        alert(result.message || 'Boleta registrada.');
        await loadHonorariosAdmin();
    } catch (e) {
        console.error('Error guardando boleta honorarios:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'hon_save_error');
        alert(safeAdminError(e, 'No se pudo registrar la boleta de honorarios.'));
    }
};

window.importarCsvHonorarios = async function(event) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    const check = window.requireValidActiveClient(document.getElementById('admin-honorarios-rut')?.value);
    if (!check.allowed) {
        event.target.value = '';
        return alert(check.error);
    }

    try {
        const csvText = await file.text();
        const res = await fetch(`${API_BASE_URL}/admin/honorarios/boleta`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ rutCliente: check.clientId, csvText })
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudo importar el CSV de honorarios.', res.status));
            return;
        }
        alert(result.message || 'CSV importado correctamente.');
        await loadHonorariosAdmin();
    } catch (e) {
        console.error('Error importando CSV honorarios:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'hon_csv_error');
        alert(safeAdminError(e, 'No se pudo importar el archivo CSV de honorarios.'));
    } finally {
        event.target.value = '';
    }
};

window.conciliarAbonoHonorarios = async function(boletaId, saldoPendiente) {
    const check = window.requireValidActiveClient(document.getElementById('admin-honorarios-rut')?.value);
    if (!check.allowed) return alert(check.error);
    const montoStr = prompt(`Monto del abono bancario a aplicar (saldo pendiente ${formatHonMoney(saldoPendiente)}):`, String(saldoPendiente || ''));
    if (montoStr === null) return;
    const montoAbono = Number(montoStr);
    if (!Number.isFinite(montoAbono) || montoAbono <= 0) return alert('Ingresa un monto válido mayor a 0.');

    try {
        const res = await fetch(`${API_BASE_URL}/admin/honorarios/conciliar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ rutCliente: check.clientId, boletaId, montoAbono })
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudo conciliar el abono.', res.status));
            return;
        }
        alert(result.message || 'Abono conciliado.');
        await loadHonorariosAdmin();
    } catch (e) {
        alert(safeAdminError(e, 'Error de conexión al conciliar abono.'));
    }
};

window.toggleAprobarBoletaHonorarios = async function(boletaId, aprobadaActual) {
    const check = window.requireValidActiveClient(document.getElementById('admin-honorarios-rut')?.value);
    if (!check.allowed) return alert(check.error);

    try {
        const res = await fetch(`${API_BASE_URL}/admin/honorarios/boleta/${encodeURIComponent(boletaId)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ rutCliente: check.clientId, aprobada: !aprobadaActual })
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudo actualizar la boleta.', res.status));
            return;
        }
        await loadHonorariosAdmin();
    } catch (e) {
        alert(safeAdminError(e, 'Error de conexión al actualizar la boleta.'));
    }
};

window.eliminarBoletaHonorarios = async function(boletaId) {
    const check = window.requireValidActiveClient(document.getElementById('admin-honorarios-rut')?.value);
    if (!check.allowed) return alert(check.error);
    if (!confirm('¿Eliminar esta boleta de honorarios?')) return;

    try {
        const res = await fetch(`${API_BASE_URL}/admin/honorarios/boleta/${encodeURIComponent(boletaId)}?rutCliente=${encodeURIComponent(check.clientId)}`, {
            method: 'DELETE',
            headers: { ...await adminAuthHeaders() }
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudo eliminar la boleta.', res.status));
            return;
        }
        await loadHonorariosAdmin();
    } catch (e) {
        alert(safeAdminError(e, 'Error de conexión al eliminar la boleta.'));
    }
};

window.cerrarPeriodoHonorarios = async function() {
    const check = window.requireValidActiveClient(document.getElementById('admin-honorarios-rut')?.value);
    if (!check.allowed) return alert(check.error);
    const periodo = document.getElementById('hon-periodo')?.value;
    if (!periodo) return;
    if (!confirm(`¿Cerrar formalmente el período ${periodo}? Se bloquearán altas, ediciones y conciliaciones de honorarios.`)) return;
    const motivo = prompt('Motivo de cierre (opcional):', 'Cierre mensual de Honorarios 2ª Categoría.') ?? '';

    try {
        const res = await fetch(`${API_BASE_URL}/admin/periodos/cerrar`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ rutCliente: check.clientId, periodo, motivo })
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudo cerrar el período.', res.status));
            return;
        }
        alert(result.message || 'Período cerrado.');
        await loadHonorariosAdmin();
    } catch (e) {
        alert(safeAdminError(e, 'Error de conexión al cerrar período.'));
    }
};

window.reabrirPeriodoHonorarios = async function() {
    const check = window.requireValidActiveClient(document.getElementById('admin-honorarios-rut')?.value);
    if (!check.allowed) return alert(check.error);
    const periodo = document.getElementById('hon-periodo')?.value;
    if (!periodo) return;
    window.openReabrirPeriodoModal({ rutCliente: check.clientId, periodo, origin: 'honorarios' });
};

// ==========================================
// INDICADORES ECONÓMICOS (UF DIARIA / UTM MENSUAL + RESPALDO MANUAL)
// ==========================================

window.loadAdminIndicadores = async function(forceSync = false) {
    const btnSync = document.getElementById('btn-sync-indicadores');
    const warningBanner = document.getElementById('ind-warning-banner');
    const warningText = document.getElementById('ind-warning-text');

    if (btnSync) {
        btnSync.disabled = true;
        btnSync.innerHTML = forceSync
            ? '<i class="fas fa-spinner fa-spin"></i> Sincronizando...'
            : '<i class="fas fa-sync-alt"></i> Sincronizar desde fuente';
    }

    try {
        const qs = forceSync ? '?forceSync=true' : '';
        const res = await fetch(`${API_BASE_URL}/admin/indicadores${qs}`, {
            headers: { ...await adminAuthHeaders() }
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
            if (warningBanner && warningText) {
                warningText.textContent = safeAdminError(result.error, 'Indicador pendiente de confirmación manual', res.status);
                warningBanner.style.display = 'block';
            }
            return;
        }

        renderAdminIndicadoresPanel(result.data, result.historicos || []);
    } catch (e) {
        console.error('Error consultando indicadores:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'ind_load_error');
        if (warningBanner && warningText) {
            warningText.textContent = 'Indicador pendiente de confirmación manual';
            warningBanner.style.display = 'block';
        }
    } finally {
        if (btnSync) {
            btnSync.disabled = false;
            btnSync.innerHTML = '<i class="fas fa-sync-alt"></i> Sincronizar desde fuente';
        }
    }
};

function renderAdminIndicadoresPanel(ind, historicos) {
    const fmtClp = (v) => (v !== null && v !== undefined && Number(v) > 0)
        ? `$${Number(v).toLocaleString('es-CL', { maximumFractionDigits: 2 })}`
        : 'Pendiente';

    const ufValEl = document.getElementById('ind-uf-valor');
    const ufMetaEl = document.getElementById('ind-uf-meta');
    const utmValEl = document.getElementById('ind-utm-valor');
    const utmMetaEl = document.getElementById('ind-utm-meta');
    const origenBadge = document.getElementById('ind-origen-badge');
    const auditMeta = document.getElementById('ind-audit-meta');
    const warningBanner = document.getElementById('ind-warning-banner');
    const warningText = document.getElementById('ind-warning-text');

    if (ufValEl) ufValEl.textContent = fmtClp(ind && ind.uf);
    if (ufMetaEl) {
        ufMetaEl.textContent = `Fecha consulta: ${(ind && ind.fechaConsultaUf) || 'Sin fecha'} · Origen: ${(ind && ind.origenUf) || 'automatico'}`;
    }
    if (utmValEl) utmValEl.textContent = fmtClp(ind && ind.utm);
    if (utmMetaEl) {
        utmMetaEl.textContent = `Período UTM: ${(ind && ind.periodoUtm) || 'Sin período'} · Origen: ${(ind && ind.origenUtm) || 'automatico'}`;
    }

    if (origenBadge) {
        const isManual = ind && ind.origen === 'manual';
        origenBadge.innerHTML = isManual
            ? '<span class="badge badge-warning">MANUAL (PREVALECE EN CICLO)</span>'
            : '<span class="badge badge-success">AUTOMÁTICO</span>';
    }
    if (auditMeta) {
        const fechaTxt = ind && ind.fechaActualizacion ? new Date(ind.fechaActualizacion).toLocaleString('es-CL') : 'Sin fecha';
        const userTxt = (ind && ind.actualizadoPor) || 'sistema';
        const motivoTxt = ind && ind.motivo ? ` · ${ind.motivo}` : '';
        auditMeta.textContent = `Actualizado por ${userTxt} (${fechaTxt})${motivoTxt}`;
    }

    if (warningBanner && warningText) {
        if (ind && ind.pendienteConfirmacionManual) {
            warningText.textContent = ind.aviso || 'Indicador pendiente de confirmación manual';
            warningBanner.style.display = 'block';
        } else {
            warningBanner.style.display = 'none';
        }
    }

    const fechaInput = document.getElementById('ind-manual-fecha');
    const periodoInput = document.getElementById('ind-manual-periodo');
    if (fechaInput && !fechaInput.value) fechaInput.value = new Date().toISOString().slice(0, 10);
    if (periodoInput && !periodoInput.value) periodoInput.value = new Date().toISOString().slice(0, 7);

    const tbody = document.getElementById('ind-historicos-body');
    if (tbody) {
        if (!Array.isArray(historicos) || historicos.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color:#888;">Sin snapshots históricos.</td></tr>';
        } else {
            tbody.replaceChildren();
            historicos.forEach(h => {
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td style="font-weight:600; color:white;">${escapeDocHtml(h.id)}</td>
                    <td>${escapeDocHtml(fmtClp(h.uf))}</td>
                    <td>${escapeDocHtml(fmtClp(h.utm))}</td>
                    <td><span class="badge ${h.origen === 'manual' ? 'badge-warning' : 'badge-success'}">${escapeDocHtml(h.origen || 'automatico')}</span></td>
                    <td style="font-size:12px; color:#94a3b8;">${escapeDocHtml([h.actualizadoPor, h.motivo].filter(Boolean).join(' — ') || 'Snapshot preservado')}</td>
                `;
                tbody.appendChild(tr);
            });
        }
    }
}

window.guardarIndicadoresManuales = async function() {
    const btn = document.getElementById('btn-guardar-ind-manual');
    const ufRaw = document.getElementById('ind-manual-uf')?.value.trim();
    const utmRaw = document.getElementById('ind-manual-utm')?.value.trim();
    const fecha = document.getElementById('ind-manual-fecha')?.value.trim();
    const periodo = document.getElementById('ind-manual-periodo')?.value.trim();
    const motivo = document.getElementById('ind-manual-motivo')?.value.trim();

    if (!ufRaw && !utmRaw) {
        return alert('Ingresa al menos un valor de UF o UTM para guardar manualmente.');
    }

    if (btn) btn.disabled = true;
    try {
        const res = await fetch(`${API_BASE_URL}/admin/indicadores/manual`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({
                uf: ufRaw ? Number(ufRaw) : undefined,
                utm: utmRaw ? Number(utmRaw) : undefined,
                fecha: fecha || undefined,
                periodo: periodo || undefined,
                motivo: motivo || ''
            })
        });
        const result = await res.json();
        if (!res.ok || !result.success) {
            alert(safeAdminError(result.error, 'No se pudieron guardar los indicadores manuales.', res.status));
            return;
        }

        alert(result.message || 'Indicadores guardados manualmente.');
        const ufEl = document.getElementById('ind-manual-uf');
        const utmEl = document.getElementById('ind-manual-utm');
        const motEl = document.getElementById('ind-manual-motivo');
        if (ufEl) ufEl.value = '';
        if (utmEl) utmEl.value = '';
        if (motEl) motEl.value = '';
        await loadAdminIndicadores(false);
    } catch (e) {
        console.error('Error guardando indicadores manuales:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(e) : 'ind_manual_error');
        alert(safeAdminError(e, 'Error de conexión al guardar indicadores manuales.'));
    } finally {
        if (btn) btn.disabled = false;
    }
};

// ==========================================
// MI NEGOCIO / INGRESOS POR HONORARIOS DEL ESTUDIO
// ==========================================

window.miNegocioState = {
    periodo: '',
    kpis: null,
    filas: [],
    clientes: []
};

function formatMiNegocioClp(value) {
    const num = Math.round(Number(value) || 0);
    return `$${num.toLocaleString('es-CL')}`;
}

function getDefaultMiNegocioPeriodo() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function computeClientDueDateFrontend(periodo, diaCobro) {
    const safePeriodo = /^\d{4}-\d{2}$/.test(String(periodo || '')) ? periodo : getDefaultMiNegocioPeriodo();
    const [yStr, mStr] = safePeriodo.split('-');
    const lastDay = new Date(Number(yStr), Number(mStr), 0).getDate();
    const dayNum = Math.round(Number(diaCobro));
    const safeDay = Number.isInteger(dayNum) && dayNum >= 1 ? Math.min(dayNum, lastDay) : Math.min(5, lastDay);
    return `${yStr}-${mStr}-${String(safeDay).padStart(2, '0')}`;
}

function renderMiNegocioStatusBadge(estado, origen) {
    const st = String(estado || 'pendiente').toLowerCase();
    const map = {
        pagado: { bg: 'rgba(74, 222, 128, 0.18)', color: '#4ade80', label: 'Pagado' },
        pendiente: { bg: 'rgba(251, 191, 36, 0.18)', color: '#fbbf24', label: origen === 'plan' ? 'Pendiente (plan)' : 'Pendiente' },
        parcial: { bg: 'rgba(96, 165, 250, 0.18)', color: '#60a5fa', label: 'Abono parcial' },
        anulado: { bg: 'rgba(148, 163, 184, 0.18)', color: '#94a3b8', label: 'Anulado' }
    };
    const info = map[st] || map.pendiente;
    return `<span class="badge" style="background: ${info.bg}; color: ${info.color}; white-space: nowrap;">${info.label}</span>`;
}

function populateMiNegocioClientesSelect(selectedId = '') {
    const sel = document.getElementById('mn-pago-cliente');
    if (!sel) return;
    const list = Array.isArray(window.miNegocioState.clientes) && window.miNegocioState.clientes.length > 0
        ? window.miNegocioState.clientes
        : (Array.isArray(window.clientesData) ? window.clientesData.map((c) => ({
            id: c.id || c.rut,
            rut: c.rut || c.id,
            razonSocial: c.razonSocial || c.nombre || c.rut || c.id,
            planContratado: c.planContratado || '',
            montoMensualCLP: Number(c.montoMensualCLP) || 0,
            diaCobro: Number(c.diaCobro) || 5,
            metodoPago: c.metodoPago || 'Transferencia bancaria',
            estadoOperativo: c.estado || 'activo'
        })) : []);

    sel.innerHTML = '<option value="">Seleccione un cliente...</option>';
    list.forEach((c) => {
        const opt = document.createElement('option');
        opt.value = c.id;
        const suffix = c.estadoOperativo && c.estadoOperativo !== 'activo' ? ` · [${c.estadoOperativoLabel || c.estadoOperativo}]` : '';
        opt.textContent = `${c.rut || c.id} - ${c.razonSocial || 'Cliente'}${suffix}`;
        sel.appendChild(opt);
    });

    if (selectedId) {
        sel.value = selectedId;
    }
}

window.loadMiNegocio = async function() {
    const periodoInput = document.getElementById('mn-periodo');
    const tbody = document.getElementById('mn-pagos-tbody');
    if (periodoInput && !periodoInput.value) {
        periodoInput.value = getDefaultMiNegocioPeriodo();
    }
    const periodo = (periodoInput && periodoInput.value) || getDefaultMiNegocioPeriodo();

    if (tbody) {
        tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 24px; color: #94a3b8;">Cargando estado de pagos...</td></tr>';
    }

    try {
        const res = await fetch(`${API_BASE_URL}/admin/mi-negocio/resumen?periodo=${encodeURIComponent(periodo)}`, {
            headers: { ...await adminAuthHeaders() }
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success || !json.data) {
            const msg = safeAdminError(json.error, 'No se pudo cargar Mi Negocio.', res.status);
            if (tbody) {
                tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; padding: 24px; color: #fca5a5;">${escapeDocHtml(msg)}</td></tr>`;
            }
            return;
        }

        const data = json.data;
        window.miNegocioState = {
            periodo: data.periodo || periodo,
            kpis: data.kpis || {},
            filas: Array.isArray(data.filas) ? data.filas : [],
            clientes: Array.isArray(data.clientes) ? data.clientes : []
        };

        const kpis = window.miNegocioState.kpis;
        const elActivos = document.getElementById('mn-kpi-clientes-activos');
        const elActivosSub = document.getElementById('mn-kpi-clientes-sub');
        const elFacturado = document.getElementById('mn-kpi-facturado');
        const elCobrado = document.getElementById('mn-kpi-cobrado');
        const elPorCobrar = document.getElementById('mn-kpi-por-cobrar');

        if (elActivos) elActivos.textContent = String(Number(kpis.clientesActivos) || 0);
        if (elActivosSub) {
            const pend = Number(kpis.clientesPendientesCarpeta) || 0;
            elActivosSub.textContent = pend > 0
                ? `+ ${pend} pendiente${pend === 1 ? '' : 's'} de carpeta`
                : 'Clientes operativos en cartera';
        }
        if (elFacturado) elFacturado.textContent = formatMiNegocioClp(kpis.facturadoMes);
        if (elCobrado) elCobrado.textContent = formatMiNegocioClp(kpis.cobradoMes);
        if (elPorCobrar) elPorCobrar.textContent = formatMiNegocioClp(kpis.porCobrarMes);

        populateMiNegocioClientesSelect();

        if (!tbody) return;
        const filas = window.miNegocioState.filas;
        if (filas.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 26px; color: #94a3b8;">No hay pagos registrados ni cuotas proyectadas para este período. Usa <strong>+ Registrar pago</strong> para agregar el primero.</td></tr>';
            return;
        }

        tbody.innerHTML = filas.map((f, idx) => {
            const isProjected = f.origen === 'plan' || !f.id;
            const pagoIdEsc = escapeDocHtml(f.id || '');
            const subMonto = f.estado === 'parcial'
                ? `<div style="font-size: 11px; color: #93c5fd;">Abonado: ${formatMiNegocioClp(f.montoPagado)} · Saldo: ${formatMiNegocioClp(f.saldoPendiente)}</div>`
                : '';
            const subFecha = f.fechaPago
                ? `<div style="font-size: 11px; color: #4ade80;">Pagado: ${escapeDocHtml(f.fechaPago)}</div>`
                : '';
            const subRef = f.referencia
                ? `<div style="font-size: 11px; color: #94a3b8;">Ref: ${escapeDocHtml(f.referencia)}</div>`
                : '';

            let actionsHtml = '';
            if (isProjected) {
                actionsHtml = `<button type="button" class="btn-primary" style="padding: 5px 11px; font-size: 12px;" onclick="openModalRegistrarPagoMiNegocio(${idx})">Registrar pago</button>`;
            } else {
                const markPaidBtn = (f.estado === 'pendiente' || f.estado === 'parcial')
                    ? `<button type="button" class="btn-primary" style="padding: 5px 10px; font-size: 12px;" onclick="marcarPagoMiNegocioPagado('${pagoIdEsc}')">Marcar pagado</button>`
                    : '';
                actionsHtml = `
                    <div style="display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap;">
                        ${markPaidBtn}
                        <button type="button" class="btn-secondary" style="padding: 5px 10px; font-size: 12px;" onclick="openModalRegistrarPagoMiNegocio(${idx})">Editar</button>
                        <button type="button" class="btn-secondary" style="padding: 5px 9px; font-size: 12px; color: #ff6b6b; border-color: rgba(255,107,107,0.35);" onclick="eliminarPagoMiNegocio('${pagoIdEsc}')" title="Eliminar"><i class="fas fa-trash"></i></button>
                    </div>
                `;
            }

            return `
                <tr style="border-bottom: 1px solid rgba(255,255,255,0.06);">
                    <td style="padding: 13px 12px;">
                        <div style="font-weight: 600; color: #fff;">${escapeDocHtml(f.clienteNombre || 'Cliente')}</div>
                        <div style="font-size: 11.5px; color: #94a3b8;">${escapeDocHtml(f.clienteRut || f.clienteId || '')}</div>
                    </td>
                    <td style="padding: 13px 12px; color: #e2e8f0;">
                        <div>${escapeDocHtml(f.plan || 'Honorarios Mensuales')}</div>
                        ${subRef}
                    </td>
                    <td class="num-cell" style="padding: 13px 12px; text-align: right; font-weight: 600; color: #fff;">
                        ${formatMiNegocioClp(f.monto)}
                        ${subMonto}
                    </td>
                    <td style="padding: 13px 12px;">${renderMiNegocioStatusBadge(f.estado, f.origen)}</td>
                    <td class="date-cell" style="padding: 13px 12px; color: #cbd5e1;">
                        ${escapeDocHtml(f.fechaVencimiento || '—')}
                        ${subFecha}
                    </td>
                    <td style="padding: 13px 12px; text-align: right;">${actionsHtml}</td>
                </tr>
            `;
        }).join('');
    } catch (err) {
        console.error('Error cargando Mi Negocio:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(err) : 'mi_negocio_load_error');
        if (tbody) {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align: center; padding: 24px; color: #fca5a5;">Error de conexión al cargar Mi Negocio.</td></tr>';
        }
    }
};

window.toggleMiNegocioParcialField = function() {
    const estado = document.getElementById('mn-pago-estado')?.value || 'pagado';
    const wrap = document.getElementById('mn-pago-parcial-wrap');
    if (wrap) wrap.style.display = estado === 'parcial' ? 'flex' : 'none';
};

window.onMiNegocioClienteChange = function() {
    const clienteId = document.getElementById('mn-pago-cliente')?.value || '';
    if (!clienteId) return;
    const match = (window.miNegocioState.clientes || []).find((c) => c.id === clienteId);
    if (!match) return;

    const periodo = document.getElementById('mn-pago-periodo')?.value || window.miNegocioState.periodo || getDefaultMiNegocioPeriodo();
    const planEl = document.getElementById('mn-pago-plan');
    const montoEl = document.getElementById('mn-pago-monto');
    const venceEl = document.getElementById('mn-pago-vence');
    const metodoEl = document.getElementById('mn-pago-metodo');

    if (planEl && (!planEl.value || planEl.dataset.autofilled === '1')) {
        planEl.value = match.planContratado || 'Honorarios Mensuales';
        planEl.dataset.autofilled = '1';
    }
    if (montoEl && (!montoEl.value || montoEl.dataset.autofilled === '1') && match.montoMensualCLP > 0) {
        montoEl.value = String(match.montoMensualCLP);
        montoEl.dataset.autofilled = '1';
    }
    if (venceEl) {
        venceEl.value = computeClientDueDateFrontend(periodo, match.diaCobro);
    }
    if (metodoEl && match.metodoPago) {
        const hasOpt = Array.from(metodoEl.options).some((o) => o.value === match.metodoPago);
        if (hasOpt) metodoEl.value = match.metodoPago;
    }
};

window.openModalRegistrarPagoMiNegocio = function(rowIndex) {
    const modal = document.getElementById('modal-mi-negocio-pago');
    if (!modal) return;

    const isFromRow = Number.isInteger(rowIndex) && window.miNegocioState.filas[rowIndex];
    const row = isFromRow ? window.miNegocioState.filas[rowIndex] : null;
    const isEditing = Boolean(row && row.id);
    const periodo = document.getElementById('mn-periodo')?.value || window.miNegocioState.periodo || getDefaultMiNegocioPeriodo();
    const todayIso = new Date().toISOString().slice(0, 10);

    populateMiNegocioClientesSelect(row ? row.clienteId : '');

    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    const titleEl = document.getElementById('mn-modal-title');
    if (titleEl) {
        titleEl.innerHTML = isEditing
            ? '<i class="fas fa-edit" style="color: var(--color-primary); margin-right: 8px;"></i>Editar pago de honorarios'
            : '<i class="fas fa-hand-holding-usd" style="color: var(--color-primary); margin-right: 8px;"></i>Registrar pago de honorarios';
    }

    setVal('mn-pago-id', isEditing ? row.id : '');
    setVal('mn-pago-periodo', (row && row.periodo) || periodo);
    const planEl = document.getElementById('mn-pago-plan');
    const montoEl = document.getElementById('mn-pago-monto');
    if (planEl) { planEl.value = (row && row.plan) || ''; planEl.dataset.autofilled = row ? '0' : '1'; }
    if (montoEl) { montoEl.value = (row && row.monto) ? String(row.monto) : ''; montoEl.dataset.autofilled = row ? '0' : '1'; }

    setVal('mn-pago-estado', isEditing ? (row.estado || 'pagado') : 'pagado');
    setVal('mn-pago-monto-pagado', (row && row.estado === 'parcial' && row.montoPagado) ? String(row.montoPagado) : '');
    setVal('mn-pago-vence', (row && row.fechaVencimiento) || computeClientDueDateFrontend(periodo, 5));
    setVal('mn-pago-fecha-pago', (row && row.fechaPago) || todayIso);
    setVal('mn-pago-metodo', (row && row.metodoPago) || 'Transferencia bancaria');
    setVal('mn-pago-referencia', (row && row.referencia) || '');
    setVal('mn-pago-observacion', (row && row.origen === 'pago' ? row.observacion : '') || '');

    const activarChk = document.getElementById('mn-pago-activar-plan');
    if (activarChk) activarChk.checked = true;

    const statusEl = document.getElementById('mn-pago-status');
    if (statusEl) { statusEl.style.display = 'none'; statusEl.textContent = ''; }

    if (!row) {
        const activeCtx = typeof getActiveGlobalClientContext === 'function' ? getActiveGlobalClientContext() : { clientId: '' };
        if (activeCtx.clientId) {
            const matched = (window.miNegocioState.clientes || []).find((c) => (
                c.id === activeCtx.clientId ||
                (window.SVClientDirectory && window.SVClientDirectory.isSameClientRut(c.rut, activeCtx.clientId))
            ));
            if (matched) {
                setVal('mn-pago-cliente', matched.id);
                onMiNegocioClienteChange();
            }
        }
    }

    toggleMiNegocioParcialField();
    modal.style.display = 'flex';
};

window.closeModalRegistrarPagoMiNegocio = function() {
    const modal = document.getElementById('modal-mi-negocio-pago');
    if (modal) modal.style.display = 'none';
};

window.guardarPagoMiNegocio = async function() {
    const pagoId = String(document.getElementById('mn-pago-id')?.value || '').trim();
    const clienteId = String(document.getElementById('mn-pago-cliente')?.value || '').trim();
    const periodo = String(document.getElementById('mn-pago-periodo')?.value || '').trim();
    const plan = String(document.getElementById('mn-pago-plan')?.value || '').trim();
    const monto = Number(document.getElementById('mn-pago-monto')?.value || 0);
    const estado = String(document.getElementById('mn-pago-estado')?.value || 'pagado').trim();
    const montoPagado = Number(document.getElementById('mn-pago-monto-pagado')?.value || 0);
    const fechaVencimiento = String(document.getElementById('mn-pago-vence')?.value || '').trim();
    const fechaPago = String(document.getElementById('mn-pago-fecha-pago')?.value || '').trim();
    const metodoPago = String(document.getElementById('mn-pago-metodo')?.value || 'Transferencia bancaria').trim();
    const referencia = String(document.getElementById('mn-pago-referencia')?.value || '').trim();
    const observacion = String(document.getElementById('mn-pago-observacion')?.value || '').trim();
    const activarPlan = Boolean(document.getElementById('mn-pago-activar-plan')?.checked);

    const statusEl = document.getElementById('mn-pago-status');
    const showStatus = (msg, isError = true) => {
        if (!statusEl) return;
        statusEl.style.display = 'block';
        statusEl.style.background = isError ? 'rgba(239, 68, 68, 0.14)' : 'rgba(74, 222, 128, 0.14)';
        statusEl.style.border = isError ? '1px solid rgba(239, 68, 68, 0.35)' : '1px solid rgba(74, 222, 128, 0.35)';
        statusEl.style.color = isError ? '#fca5a5' : '#86efac';
        statusEl.textContent = msg;
    };

    if (!clienteId) return showStatus('Selecciona un cliente.');
    if (!/^\d{4}-\d{2}$/.test(periodo)) return showStatus('Selecciona un período válido (YYYY-MM).');
    if (!Number.isFinite(monto) || monto <= 0) return showStatus('Ingresa un monto total mayor a $0.');
    if (estado === 'parcial' && (!Number.isFinite(montoPagado) || montoPagado <= 0 || montoPagado >= monto)) {
        return showStatus('Para un abono parcial, el monto abonado debe ser mayor a $0 y menor al monto total.');
    }

    const btn = document.getElementById('btn-mn-guardar-pago');
    const prevTxt = btn ? btn.textContent : 'Guardar Pago';
    if (btn) { btn.disabled = true; btn.textContent = 'Guardando...'; }

    try {
        const isEdit = Boolean(pagoId);
        const url = isEdit
            ? `${API_BASE_URL}/admin/mi-negocio/pagos/${encodeURIComponent(pagoId)}`
            : `${API_BASE_URL}/admin/mi-negocio/pagos`;
        const res = await fetch(url, {
            method: isEdit ? 'PATCH' : 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({
                clienteId,
                periodo,
                plan,
                monto,
                estado,
                montoPagado: estado === 'parcial' ? montoPagado : undefined,
                fechaVencimiento,
                fechaPago,
                metodoPago,
                referencia,
                observacion,
                activarPlan
            })
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
            showStatus(safeAdminError(json.error, 'No se pudo guardar el pago.', res.status));
            return;
        }

        closeModalRegistrarPagoMiNegocio();
        const periodoFilter = document.getElementById('mn-periodo');
        if (periodoFilter && periodoFilter.value !== periodo) {
            periodoFilter.value = periodo;
        }
        await loadMiNegocio();
    } catch (err) {
        console.error('Error guardando pago Mi Negocio:', window.SVErrorSanitizer ? window.SVErrorSanitizer.sanitizeForLog(err) : 'mi_negocio_save_error');
        showStatus(safeAdminError(err, 'Error de conexión al guardar el pago.'));
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = prevTxt; }
    }
};

window.marcarPagoMiNegocioPagado = async function(pagoId) {
    if (!pagoId) return;
    const todayIso = new Date().toISOString().slice(0, 10);
    try {
        const res = await fetch(`${API_BASE_URL}/admin/mi-negocio/pagos/${encodeURIComponent(pagoId)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ estado: 'pagado', fechaPago: todayIso })
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
            alert(safeAdminError(json.error, 'No se pudo actualizar el pago.', res.status));
            return;
        }
        await loadMiNegocio();
    } catch (err) {
        alert(safeAdminError(err, 'Error de conexión al marcar el pago.'));
    }
};

window.eliminarPagoMiNegocio = async function(pagoId) {
    if (!pagoId) return;
    if (!confirm('¿Eliminar este registro de pago de Mi Negocio?')) return;
    try {
        const res = await fetch(`${API_BASE_URL}/admin/mi-negocio/pagos/${encodeURIComponent(pagoId)}`, {
            method: 'DELETE',
            headers: { ...await adminAuthHeaders() }
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json.success) {
            alert(safeAdminError(json.error, 'No se pudo eliminar el pago.', res.status));
            return;
        }
        await loadMiNegocio();
    } catch (err) {
        alert(safeAdminError(err, 'Error de conexión al eliminar el pago.'));
    }
};

// ============================================================================
// SISTEMA DE FIRMA ELECTRÓNICA SIMPLE (LEY N° 19.799) — PANEL ADMIN
// ============================================================================
window.loadAdminFirmas = async function() {
    const tbody = document.getElementById('table-admin-firmas-body');
    const clienteSelect = document.getElementById('admin-firma-cliente');
    const estadoFiltro = document.getElementById('admin-firma-filtro-estado')?.value || 'todos';

    // Poblar selector de clientes si está vacío o refrescar
    if (clienteSelect) {
        try {
            const prevVal = clienteSelect.value;
            const cSnap = await db.collection('clientes').get();
            const clientes = cSnap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }))
                .sort((a, b) => String(a.razonSocial || a.nombre || a.id).localeCompare(String(b.razonSocial || b.nombre || b.id)));
            clienteSelect.innerHTML = '<option value="">Selecciona un cliente...</option>' +
                clientes.map((c) => `<option value="${escapeDocHtml(c.id)}">${escapeDocHtml(c.razonSocial || c.nombre || c.id)} (${escapeDocHtml(c.rut || c.id)})</option>`).join('');
            if (prevVal) clienteSelect.value = prevVal;
        } catch (_) {}
    }

    if (tbody) tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#94a3b8;">Cargando solicitudes de firma...</td></tr>';

    try {
        const res = await fetch(`${API_BASE_URL}/admin/firmas?estado=${encodeURIComponent(estadoFiltro)}`, {
            headers: { ...await adminAuthHeaders() }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            if (tbody) tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:18px; color:#f87171;">${escapeDocHtml(data.error || 'Error cargando firmas.')}</td></tr>`;
            return;
        }
        const items = Array.isArray(data.items) ? data.items : [];
        if (!tbody) return;
        if (items.length === 0) {
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:20px; color:#94a3b8;">No hay solicitudes de firma registradas para este filtro.</td></tr>';
            return;
        }
        tbody.innerHTML = items.map((item) => {
            const isSigned = item.estado === 'firmado';
            const estadoBadge = isSigned
                ? '<span style="background:rgba(34,197,94,0.18); color:#4ade80; padding:3px 9px; border-radius:999px; font-size:11.5px; font-weight:700;">Firmado</span>'
                : '<span style="background:rgba(245,158,11,0.2); color:#fbbf24; padding:3px 9px; border-radius:999px; font-size:11.5px; font-weight:700;">Pendiente</span>';
            const fecha = isSigned && item.firmadoEnIso
                ? new Date(item.firmadoEnIso).toLocaleString('es-CL')
                : (item.creadoEnIso ? new Date(item.creadoEnIso).toLocaleDateString('es-CL') : '-');
            const folio = item.folioVerificacion ? `<div style="font-family:monospace; font-size:11px; color:#c084fc; margin-top:2px;">${escapeDocHtml(item.folioVerificacion)}</div>` : '';
            const safeId = escapeDocHtml(item.id);
            return `
                <tr style="border-bottom: 1px solid rgba(255,255,255,0.06);">
                    <td style="padding:10px;">
                        <div style="font-weight:600; color:#fff;">${escapeDocHtml(item.clienteNombre || item.clienteId)}</div>
                        <div style="font-size:11.5px; color:#94a3b8;">${escapeDocHtml(item.clienteRut || '')}</div>
                    </td>
                    <td style="padding:10px;">
                        <div style="font-weight:600; color:#e2e8f0;">${escapeDocHtml(item.titulo || 'Documento')}</div>
                        <div style="font-size:11.5px; color:#94a3b8;">${escapeDocHtml(item.origen === 'plan_inteligente' ? 'Automático (Plan Inteligente)' : 'Solicitud del equipo')}</div>
                    </td>
                    <td style="padding:10px;">${estadoBadge}</td>
                    <td style="padding:10px; font-size:12px; color:#cbd5e1;">${escapeDocHtml(fecha)}${folio}</td>
                    <td style="padding:10px; text-align:right; white-space:nowrap;">
                        <button type="button" class="btn-secondary" style="padding:5px 10px; font-size:12px; margin-right:6px;" onclick="openAdminSignaturePdf('${safeId}')">
                            <i class="fas fa-file-pdf"></i> PDF
                        </button>
                        ${!isSigned ? `<button type="button" class="btn-secondary" style="padding:5px 10px; font-size:12px; color:#f87171; border-color:rgba(248,113,113,0.35);" onclick="cancelAdminFirmaRequest('${safeId}')"><i class="fas fa-trash"></i></button>` : ''}
                    </td>
                </tr>`;
        }).join('');
    } catch (err) {
        if (tbody) tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:18px; color:#f87171;">Error de conexión al cargar firmas.</td></tr>';
    }
};

window.previewAdminFirmaPlantilla = async function() {
    const clienteId = document.getElementById('admin-firma-cliente')?.value || '';
    const tipoPlantilla = document.getElementById('admin-firma-plantilla')?.value || 'documento_general';
    try {
        const res = await fetch(`${API_BASE_URL}/admin/firmas/plantilla-preview`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ clienteId, tipoPlantilla })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) return;
        const tituloEl = document.getElementById('admin-firma-titulo');
        const descEl = document.getElementById('admin-firma-descripcion');
        const bodyEl = document.getElementById('admin-firma-contenido');
        if (tituloEl) tituloEl.value = data.titulo || '';
        if (descEl) descEl.value = data.descripcion || '';
        if (bodyEl) bodyEl.value = data.contenido || '';
    } catch (_) {}
};

window.submitAdminFirmaRequest = async function() {
    const clienteId = (document.getElementById('admin-firma-cliente')?.value || '').trim();
    const tipoPlantilla = (document.getElementById('admin-firma-plantilla')?.value || 'documento_general').trim();
    const titulo = (document.getElementById('admin-firma-titulo')?.value || '').trim();
    const descripcion = (document.getElementById('admin-firma-descripcion')?.value || '').trim();
    const contenido = (document.getElementById('admin-firma-contenido')?.value || '').trim();
    const btn = document.getElementById('btn-admin-enviar-firma');

    if (!clienteId) return alert('Selecciona un cliente.');
    if (titulo.length < 4) return alert('Ingresa un título para el documento.');
    if (contenido.length < 20) return alert('Ingresa el contenido del documento (o presiona "Cargar borrador de plantilla").');

    if (btn) { btn.disabled = true; btn.innerHTML = '<i class="fas fa-spinner fa-spin" style="margin-right:6px;"></i>Enviando...'; }
    try {
        const res = await fetch(`${API_BASE_URL}/admin/firmas`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...await adminAuthHeaders() },
            body: JSON.stringify({ clienteId, tipoPlantilla, titulo, descripcion, contenido })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(safeAdminError(data.error, 'No se pudo enviar la solicitud de firma.', res.status));
            return;
        }
        alert(data.message || 'Solicitud de firma enviada.');
        await loadAdminFirmas();
    } catch (err) {
        alert(safeAdminError(err, 'Error de conexión al enviar solicitud de firma.'));
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = '<i class="fas fa-paper-plane" style="margin-right:6px;"></i>Enviar Solicitud de Firma'; }
    }
};

window.cancelAdminFirmaRequest = async function(firmaId) {
    if (!firmaId) return;
    if (!confirm('¿Anular esta solicitud de firma pendiente?')) return;
    try {
        const res = await fetch(`${API_BASE_URL}/admin/firmas/${encodeURIComponent(firmaId)}`, {
            method: 'DELETE',
            headers: { ...await adminAuthHeaders() }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(safeAdminError(data.error, 'No se pudo anular la solicitud.', res.status));
            return;
        }
        await loadAdminFirmas();
    } catch (err) {
        alert(safeAdminError(err, 'Error de conexión al anular la solicitud.'));
    }
};

window.openAdminSignaturePdf = async function(firmaId) {
    try {
        const res = await fetch(`${API_BASE_URL}/admin/firmas/${encodeURIComponent(firmaId)}/pdf`, {
            headers: { ...await adminAuthHeaders() }
        });
        if (!res.ok) {
            alert('No se pudo abrir el PDF.');
            return;
        }
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        window.open(url, '_blank', 'noopener');
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (_) {
        alert('Error de conexión al abrir el PDF.');
    }
};



