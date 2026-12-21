const API_BASE_URL = 'http://localhost:3000/api';

let adminDataCache = [];
let currentAdminTab = 'pendientes';
let currentClientRut = '';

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

// Al cargar la página
document.addEventListener('DOMContentLoaded', () => {
    loadClientes();

    const btnRefreshClientes = document.getElementById('btn-refresh-clientes');
    if (btnRefreshClientes) {
        btnRefreshClientes.addEventListener('click', loadClientes);
    }

    const btnExecuteMatch = document.getElementById('btn-execute-match');
    if (btnExecuteMatch) {
        btnExecuteMatch.addEventListener('click', executeReconciliation);
    }

    const btnExportAdmin = document.getElementById('btn-export-admin');
    if (btnExportAdmin) {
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

async function loadClientes() {
    const tbody = document.getElementById('table-clientes-body');
    if (!tbody) return;

    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">Cargando directorio de clientes...</td></tr>';

    try {
        const response = await fetch(`${API_BASE_URL}/get-clientes`);
        const result = await response.json();

        // Ahora usamos la data real del backend que trae los rollups listos
        if (result && result.success && result.data) {
            window.clientesData = result.data;
        } else {
            console.warn("No se encontraron clientes o el backend falló.");
            window.clientesData = [];
        }

        updateDashboardSummary(window.clientesData);
        renderClientesTable(window.currentFilter);

    } catch (error) {
        console.error("Error al cargar clientes:", error);
        // Fallback a mock data en caso de error de red
        const mockData = [{
                rut: "76.123.456-7",
                razon_social: "TechSolutions SpA",
                resumenAlertas: {
                    tesoreria: 12,
                    impuestos: 0,
                    remuneraciones: 0,
                    estadoGeneral: 'requiere_accion'
                }
            },
            {
                rut: "77.888.999-3",
                razon_social: "Constructora Innova Ltda",
                resumenAlertas: {
                    tesoreria: 46,
                    impuestos: 2,
                    remuneraciones: 1,
                    estadoGeneral: 'requiere_accion'
                }
            },
            {
                rut: "78.456.789-0",
                razon_social: "Estudio Jurídico Silva",
                resumenAlertas: {
                    tesoreria: 0,
                    impuestos: 0,
                    remuneraciones: 0,
                    estadoGeneral: 'sin_movimientos'
                }
            },
            {
                rut: "79.111.222-1",
                razon_social: "Agencia Creativa Digital",
                resumenAlertas: {
                    tesoreria: 0,
                    impuestos: 15,
                    remuneraciones: 0,
                    estadoGeneral: 'requiere_accion'
                }
            }
        ];
        window.clientesData = mockData;
        updateDashboardSummary(window.clientesData);
        renderClientesTable(window.currentFilter);
    }

    // Configurar el botón de actualizar
    const btnRefresh = document.getElementById('btn-refresh-clientes');
    if (btnRefresh) {
        btnRefresh.onclick = loadClientes;
    }
}

function updateDashboardSummary(clientes) {
    let countTesoreria = 0;
    let countImpuestos = 0;
    let countRemuneraciones = 0;

    clientes.forEach(cliente => {
        const resumen = cliente.resumenAlertas || {};
        const alertasTesoreria = resumen.tesoreria || 0;
        const alertasImpuestos = resumen.impuestos || 0;
        const alertasRemuneraciones = resumen.remuneraciones || 0;

        if (alertasTesoreria > 0) countTesoreria++;
        if (alertasImpuestos > 0) countImpuestos++;
        if (alertasRemuneraciones > 0) countRemuneraciones++;
    });

    const elTesoreria = document.getElementById('count-tesoreria');
    const elImpuestos = document.getElementById('count-impuestos');
    const elRemuneraciones = document.getElementById('count-remuneraciones');

    if (elTesoreria) elTesoreria.innerText = countTesoreria;
    if (elImpuestos) elImpuestos.innerText = countImpuestos;
    if (elRemuneraciones) elRemuneraciones.innerText = countRemuneraciones;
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

    if (cardTeso) cardTeso.onclick = () => setFilter('tesoreria', 'Tesorería');
    if (cardImpu) cardImpu.onclick = () => setFilter('impuestos', 'Impuestos');
    if (cardRemu) cardRemu.onclick = () => setFilter('remuneraciones', 'Remuneraciones');
    if (btnClear) btnClear.onclick = () => setFilter(null, '');
});

function renderClientesTable(filter) {
    const tbody = document.getElementById('table-clientes-body');
    if (!tbody) return;
    tbody.innerHTML = '';

    if (!window.clientesData || window.clientesData.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">No hay clientes registrados.</td></tr>';
        return;
    }

    // Clonar para ordenar
    let clientesToShow = [...window.clientesData];

    // Aplicar Filtro
    if (filter === 'tesoreria') {
        clientesToShow = clientesToShow.filter(c => c.resumenAlertas?.tesoreria > 0);
    } else if (filter === 'impuestos') {
        clientesToShow = clientesToShow.filter(c => c.resumenAlertas?.impuestos > 0);
    } else if (filter === 'remuneraciones') {
        clientesToShow = clientesToShow.filter(c => c.resumenAlertas?.remuneraciones > 0);
    }

    if (clientesToShow.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">No hay clientes con alertas en este módulo.</td></tr>';
        return;
    }

    // Ordenar: Los que requieren acción primero
    clientesToShow.sort((a, b) => {
        const aT = a.resumenAlertas?.tesoreria || 0;
        const aI = a.resumenAlertas?.impuestos || 0;
        const aR = a.resumenAlertas?.remuneraciones || 0;
        const alertasA = aT + aI + aR;

        const bT = b.resumenAlertas?.tesoreria || 0;
        const bI = b.resumenAlertas?.impuestos || 0;
        const bR = b.resumenAlertas?.remuneraciones || 0;
        const alertasB = bT + bI + bR;

        // Descending order (highest alerts first)
        return alertasB - alertasA;
    });

    clientesToShow.forEach(cliente => {
        const tr = document.createElement('tr');

        const resumen = cliente.resumenAlertas || {};
        const alertasTesoreria = resumen.tesoreria || 0;
        const alertasImpuestos = resumen.impuestos || 0;
        const alertasRemuneraciones = resumen.remuneraciones || 0;

        let estadoGeneral = 'Al Día';
        let estadoClass = 'badge-success';

        if (resumen.estadoGeneral === 'requiere_accion') {
            estadoGeneral = 'Requiere Acción';
            estadoClass = 'badge-warning';
        } else if (resumen.estadoGeneral === 'sin_movimientos') {
            estadoGeneral = 'Sin Movimientos';
            estadoClass = 'badge-info';
        }

        let modulosHtml = '';

        if (alertasTesoreria > 0) {
            modulosHtml += `<span class="badge" style="background: rgba(255,193,7,0.2); color: #ffc107; border: 1px solid #ffc107; margin-right: 5px;">💰 Tesorería: ${alertasTesoreria} alertas</span>`;
        } else {
            modulosHtml += `<span class="badge" style="background: rgba(74,222,128,0.2); color: #4ade80; border: 1px solid #4ade80; margin-right: 5px;">💰 Tesorería: Sin alertas</span>`;
        }

        if (alertasImpuestos > 0) {
            modulosHtml += `<span class="badge" style="background: rgba(255,193,7,0.2); color: #ffc107; border: 1px solid #ffc107; margin-right: 5px;">📄 Impuestos: ${alertasImpuestos} alertas</span>`;
        } else {
            modulosHtml += `<span class="badge" style="background: rgba(74,222,128,0.2); color: #4ade80; border: 1px solid #4ade80; margin-right: 5px;">📄 Impuestos: Sin alertas</span>`;
        }

        if (alertasRemuneraciones > 0) {
            modulosHtml += `<span class="badge" style="background: rgba(255,193,7,0.2); color: #ffc107; border: 1px solid #ffc107; margin-right: 5px;">👥 Remuneraciones: ${alertasRemuneraciones} alertas</span>`;
        } else {
            modulosHtml += `<span class="badge" style="background: rgba(74,222,128,0.2); color: #4ade80; border: 1px solid #4ade80; margin-right: 5px;">👥 Remuneraciones: Sin alertas</span>`;
        }

        const clienteRut = cliente.rut || cliente.RUT_EMPRESA || 'Desconocido';
        const clienteNombre = cliente.razon_social || cliente.nombre || cliente.NOMBRE_EMPRESA || cliente.nombre_empresa || 'Empresa Desconocida';

        tr.innerHTML = `
            <td style="font-weight: 600;">${clienteRut}<br><span style="font-size: 11px; color: #888; font-weight: 400;">${clienteNombre}</span></td>
            <td><span class="badge ${estadoClass}">${estadoGeneral}</span></td>
            <td style="max-width: 450px;">
                <div style="display: flex; flex-wrap: wrap; gap: 8px; line-height: 1.5;">
                    ${modulosHtml}
                </div>
            </td>
            <td style="text-align: right;">
                <button class="btn-primary" onclick="openClientDetail('${clienteRut}', '${clienteNombre}')" style="font-size: 13px; padding: 8px 12px; white-space: nowrap;">Ver Detalle</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
}

// 2. ABRIR DETALLE DEL CLIENTE
async function openClientDetail(rut, nombre) {
    currentClientRut = rut;
    document.getElementById('detail-rut').innerText = rut;
    document.getElementById('detail-nombre').innerText = nombre || 'Desconocido';
    switchView('view-client-detail');
    switchClientTab('tesoreria'); // Por defecto al abrir el detalle
    // await loadClientDashboard(); // Desactivado temporalmente mientras se maqueta
}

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
        if (tabName === 'tesoreria') {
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
}

// 3. CARGAR DASHBOARD DEL CLIENTE (MAESTRO)
async function loadClientDashboard() {
    const tbody = document.getElementById('table-admin-detail-body');
    if (!tbody) return;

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
    } catch (error) {
        console.error(error);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #ff6b6b;">Error de conexión con el servidor.</td></tr>';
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
            if (origen === 'BANCO') {
                kpiConciliado += monto;
            }
        } else {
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
    if (!tbody) return;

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
        let emptyMsg = currentAdminTab === 'pendientes' ?
            "¡Todo está conciliado y al día para este cliente! No hay pendientes." :
            "No hay movimientos para mostrar en esta pestaña.";
        tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 20px; color: ${currentAdminTab === 'pendientes' ? '#4ade80' : 'var(--color-text-muted)'};">${emptyMsg}</td></tr>`;
    } else {
        tbody.innerHTML = rowsHtml;
    }
}

// 4. EJECUTAR CONCILIACION
async function executeReconciliation() {
    const btnExecuteMatch = document.getElementById('btn-execute-match');
    if (!currentClientRut) return;

    btnExecuteMatch.disabled = true;
    btnExecuteMatch.innerText = "Ejecutando Motor...";

    try {
        const response = await fetch(`${API_BASE_URL}/execute-reconciliation`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                rut_empresa: currentClientRut
            })
        });

        const result = await response.json();

        if (result.status === "exito") {
            alert("¡Cruce finalizado!\n\n" + result.msg);
            // Recargar dashboard
            await loadClientDashboard();
        } else {
            alert("Error del motor: " + (result.error || result.msg));
        }
    } catch (error) {
        console.error(error);
        alert("Ocurrió un error de red al intentar ejecutar el motor.");
    } finally {
        btnExecuteMatch.disabled = false;
        btnExecuteMatch.innerText = "⚡ Ejecutar Motor de Cruce";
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

    if (pendientes.length === 0) pendientes.push({
        "Aviso": "No hay movimientos pendientes"
    });
    if (sistema.length === 0) sistema.push({
        "Aviso": "No hay movimientos conciliados (SISTEMA)"
    });
    if (banco.length === 0) banco.push({
        "Aviso": "No hay movimientos conciliados (BANCO)"
    });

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
    return new Intl.NumberFormat('es-CL', {
        style: 'currency',
        currency: 'CLP'
    }).format(valor);
}

function formatearFecha(fechaStr) {
    if (!fechaStr) return '';
    try {
        const date = new Date(fechaStr);
        if (isNaN(date.getTime())) return fechaStr;
        return date.toLocaleDateString('es-CL');
    } catch (e) {
        return fechaStr;
    }
}

async function loadAdminRemuneraciones() {
    const tbody = document.getElementById('table-admin-rem-body');
    if (!tbody) return;

    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 20px;">⏳ Obteniendo variables de los clientes...</td></tr>`;

    try {
        const response = await fetch('http://localhost:3000/api/get-variables');
        const result = await response.json();

        if (!result.success || !result.data || result.data.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 20px; color: #ffc107;">No hay variables recibidas este mes.</td></tr>`;
            return;
        }

        tbody.innerHTML = '';
        result.data.reverse().forEach(row => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${row.RUT_EMPRESA || '-'}</td>
                <td>${row.RUT_TRABAJADOR || '-'}</td>
                <td><span class="badge badge-warning">${formatMesAnoExport(row['MES_AÑO'] || row.MES_AÑO)}</span></td>
                <td>${row.DIAS_AUSENTES || '0'}</td>
                <td>${row.HORAS_EXTRAS || '0'}</td>
                <td>${new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(row.BONOS || 0)}</td>
                <td>${new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(row.ANTICIPOS || 0)}</td>
            `;
            tbody.appendChild(tr);
        });

    } catch (error) {
        console.error(error);
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 20px; color: #ff6b6b;">Error de conexión con el servidor.</td></tr>`;
    }
}

async function executeNomina() {
    const btn = document.getElementById('btn-execute-nomina');
    if (!btn) return;

    btn.disabled = true;
    btn.innerText = "Calculando...";

    try {
        const response = await fetch('http://localhost:3000/api/execute-nomina', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            }
        });

        const result = await response.json();

        if (result.success) {
            alert("✅ ¡Nómina Procesada con Éxito!\n\nSe han calculado todas las liquidaciones y se han guardado en la hoja 'LIQUIDACIONES' de Google Sheets.");
        } else {
            alert("Error: " + (result.error || "Ocurrió un error al procesar."));
        }
    } catch (error) {
        console.error("Error al procesar nómina:", error);
        alert("Ocurrió un error de red o de servidor.");
    } finally {
        btn.disabled = false;
        btn.innerText = "⚡ Procesar Nómina";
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
        const response = await fetch('http://localhost:3000/api/get-liquidaciones');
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

    const worksheet = XLSX.utils.json_to_sheet(worksheetData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "Libro de Remuneraciones");

    // Descargar
    XLSX.writeFile(workbook, `Libro_Remuneraciones_${new Date().getTime()}.xlsx`);
}

async function generatePreviredCSV() {
    const data = await fetchLiquidaciones();
    if (!data) return;

    // Versión simplificada de PreviRed (Formato 105 columnas)
    // Aquí generaremos un CSV delimitado por punto y coma (;) con las columnas básicas

    let csvContent = "";

    data.forEach(row => {
        // Estructura muy básica de ejemplo. PreviRed real requiere largos fijos o delimitadores específicos y códigos numéricos.
        // RUT Trabajador sin guion
        const rutCompleto = String(row.RUT_TRABAJADOR).replace(/\./g, '');
        const rutNum = rutCompleto.split('-')[0];
        const rutDv = rutCompleto.split('-')[1];

        // Rellenar con punto y coma (ejemplo didáctico simplificado)
        const linea = [
            rutNum, // 1. RUT
            rutDv, // 2. DV
            "", "", "", // Nombres y Apellidos (Ideal traerlos del maestro, los dejaremos vacíos para que PreviRed los tome de su base si existen)
            row.TOTAL_IMPONIBLE, // Renta Imponible AFP
            row.DESC_AFP, // Cotización Obligatoria AFP
            row.TOTAL_IMPONIBLE, // Renta Imponible Salud
            row.DESC_SALUD, // Cotización Salud
            row.TOTAL_IMPONIBLE, // Renta Imponible Seguro Cesantía
            row.DESC_CESANTIA // Cotización Seguro Cesantía
        ].join(';');

        csvContent += linea + "\r\n";
    });

    const blob = new Blob([csvContent], {
        type: 'text/csv;charset=utf-8;'
    });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", `Previred_${new Date().getTime()}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
}

async function generatePDFLiquidaciones() {
    const data = await fetchLiquidaciones();
    if (!data) return;

    const {
        jsPDF
    } = window.jspdf;
    const doc = new jsPDF();

    data.forEach((row, index) => {
        if (index > 0) {
            doc.addPage();
        }

        // Diseño clásico de Liquidación de Sueldo
        doc.setFontSize(16);
        doc.setFont("helvetica", "bold");
        doc.text("LIQUIDACIÓN DE SUELDO", 105, 20, {
            align: "center"
        });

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
        doc.text("Sueldo Base Proporcional:", 14, 65);
        doc.text(`$${row.SUELDO_BASE_PROP.toLocaleString('es-CL')}`, 90, 65, {
            align: "right"
        });
        doc.text("Horas Extras:", 14, 72);
        doc.text(`$${row.HORAS_EXTRAS.toLocaleString('es-CL')}`, 90, 72, {
            align: "right"
        });
        doc.text("Gratificación Legal:", 14, 79);
        doc.text(`$${row.GRATIFICACION.toLocaleString('es-CL')}`, 90, 79, {
            align: "right"
        });
        doc.text("Bonos:", 14, 86);
        doc.text(`$${row.BONOS.toLocaleString('es-CL')}`, 90, 86, {
            align: "right"
        });

        doc.setFont("helvetica", "bold");
        doc.text("Total Imponible:", 14, 95);
        doc.text(`$${row.TOTAL_IMPONIBLE.toLocaleString('es-CL')}`, 90, 95, {
            align: "right"
        });

        // Descuentos
        doc.text("DESCUENTOS LEGALES", 120, 55);
        doc.setFont("helvetica", "normal");
        doc.text("AFP:", 120, 65);
        doc.text(`$${row.DESC_AFP.toLocaleString('es-CL')}`, 196, 65, {
            align: "right"
        });
        doc.text("Salud:", 120, 72);
        doc.text(`$${row.DESC_SALUD.toLocaleString('es-CL')}`, 196, 72, {
            align: "right"
        });
        doc.text("Seguro Cesantía:", 120, 79);
        doc.text(`$${row.DESC_CESANTIA.toLocaleString('es-CL')}`, 196, 79, {
            align: "right"
        });
        doc.text("Impuesto Único:", 120, 86);
        doc.text(`$${row.IMPUESTO_UNICO.toLocaleString('es-CL')}`, 196, 86, {
            align: "right"
        });
        doc.text("Anticipos:", 120, 93);
        doc.text(`$${row.ANTICIPOS.toLocaleString('es-CL')}`, 196, 93, {
            align: "right"
        });

        const totalDescuentos = row.DESC_AFP + row.DESC_SALUD + row.DESC_CESANTIA + row.IMPUESTO_UNICO + row.ANTICIPOS;
        doc.setFont("helvetica", "bold");
        doc.text("Total Descuentos:", 120, 102);
        doc.text(`$${totalDescuentos.toLocaleString('es-CL')}`, 196, 102, {
            align: "right"
        });

        doc.line(14, 110, 196, 110);

        // Líquido a Pagar
        doc.setFontSize(14);
        doc.text("LÍQUIDO A PAGAR:", 100, 125, {
            align: "right"
        });
        doc.text(`$${row.LIQUIDO_PAGO.toLocaleString('es-CL')}`, 110, 125);

        // Firmas
        doc.setFontSize(10);
        doc.setFont("helvetica", "normal");
        doc.line(40, 180, 90, 180);
        doc.text("Firma Empleador", 65, 185, {
            align: "center"
        });

        doc.line(120, 180, 170, 180);
        doc.text("Firma Trabajador", 145, 185, {
            align: "center"
        });

        doc.setFontSize(8);
        doc.setTextColor(150);
        doc.text("Generado automáticamente por Motor de Nómina SV Contabilidades", 105, 280, {
            align: "center"
        });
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
    if (btnManualDte) btnManualDte.addEventListener('click', () => document.getElementById('modal-manual-dte').style.display = 'flex');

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
                if (facturasCliente[0].MES_AÑO) {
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
        if (f.tipoReg === 'VENTA') totVentas += f.neto;
        if (f.tipoReg === 'COMPRA') totCompras += f.neto;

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
    if (!f.fecha || !f.rut || !f.total) return alert("Complete al menos fecha, rut y total");

    window.facturasDTE.push(f);
    document.getElementById('modal-manual-dte').style.display = 'none';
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
                if (rz.includes('entel') || rz.includes('movistar') || rz.includes('wom') || rz.includes('aguas') || rz.includes('enel') || rz.includes('cge')) f.categoria = 'Gasto Operacional';
                if (rz.includes('sodimac') || rz.includes('easy') || rz.includes('construmart')) f.categoria = 'Mercadería/Costo';

                if (f.neto > 0 || f.total > 0) {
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

    if (!rut || !mes) return alert("Debe seleccionar RUT y Mes/Año");
    if (window.facturasDTE.length === 0) return alert("No hay facturas para procesar.");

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

        const response = await fetch('http://localhost:3000/api/procesar-facturas', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(payload)
        });

        const result = await response.json();

        if (result.success) {
            alert("¡Éxito! El Motor Contable Central procesó las facturas, generó el F29 y envió a Conciliación Bancaria.");
            window.facturasDTE = [];
            renderDteTable();

            // Refrescar perfil para ver nuevo remanente si hubiese
            loadTaxProfile();
        } else {
            alert("Error del motor: " + (result.error || "Desconocido"));
        }
    } catch (e) {
        console.error(e);
        alert("Error de conexión al servidor");
    } finally {
        btn.disabled = false;
        btn.innerHTML = "🚀 Procesar al Motor Central";
    }
}

async function loadTaxProfile() {
    const rut = document.getElementById('imp-rut-cliente').value;
    const btn = document.getElementById('btn-load-tax-profile');
    const container = document.getElementById('tax-profile-container');
    const dteProcessor = document.getElementById('dte-processor');

    if (!rut) return alert("Ingresa un RUT de cliente válido");

    btn.disabled = true;
    btn.innerText = "Cargando...";

    try {
        const response = await fetch('http://localhost:3000/api/get-clientes');
        const data = await response.json();

        let client = null;
        if (data.data) {
            client = data.data.find(c => c.RUT_EMPRESA === rut);
        }

        if (client && client.REGIMEN_TRIBUTARIO) {
            document.getElementById('lbl-regimen').innerText = client.REGIMEN_TRIBUTARIO;
            document.getElementById('lbl-tasa-ppm').innerText = `${client.TASA_PPM * 100}%`;
            document.getElementById('lbl-afecto-iva').innerText = client.AFECTO_IVA;

            try {
                const cal = JSON.parse(client.CALENDARIO);
                const calHtml = cal.map(c => `<li style="margin-bottom: 5px;">✅ ${c.obligacion}: <b>${c.vencimiento}</b> (${c.frecuencia})</li>`).join('');
                document.getElementById('lbl-calendario').innerHTML = `<ul style="margin:0; padding-left: 20px;">${calHtml}</ul>`;
            } catch (e) {
                document.getElementById('lbl-calendario').innerText = client.CALENDARIO;
            }

            container.style.display = 'block';
            if (dteProcessor) dteProcessor.style.display = 'block';
        } else {
            alert("No se encontró configuración tributaria para este cliente. Probablemente no ha completado el Onboarding en su Portal Cliente.");
            container.style.display = 'none';
            if (dteProcessor) dteProcessor.style.display = 'none';
        }
    } catch (e) {
        console.error(e);
        alert("Error al cargar perfil tributario");
    } finally {
        btn.disabled = false;
        btn.innerText = "Cargar Perfil";
    }
}

// ==========================================
// DRAG & DROP UI FEEDBACK PARA ADMIN
// ==========================================
function setupAdminDropZones() {
    const zones = [{
            drop: 'admin-drop-zone-cartola',
            input: 'admin-file-upload-cartola'
        },
        {
            drop: 'admin-drop-zone-remun',
            input: 'admin-file-upload-remun'
        }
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
                    alert('Archivo cargado en memoria listo para ser procesado.');
                }
            });

            fileInput.addEventListener('change', (e) => {
                if (e.target.files.length) {
                    alert('Archivo cargado en memoria listo para ser procesado.');
                }
            });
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
                        if (rz.includes('entel') || rz.includes('movistar') || rz.includes('wom') || rz.includes('aguas') || rz.includes('enel') || rz.includes('cge')) f.categoria = 'Gasto Operacional';
                        if (rz.includes('sodimac') || rz.includes('easy') || rz.includes('construmart')) f.categoria = 'Mercadería/Costo';

                        if (f.neto > 0 || f.total > 0) {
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

            if (!rut || !mes) return alert("Debe seleccionar RUT y Mes/Año");
            if (window.facturasDTE.length === 0) return alert("No hay facturas para procesar.");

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

                const response = await fetch('http://localhost:3000/api/procesar-facturas', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify(payload)
                });

                const result = await response.json();

                if (result.success) {
                    alert("¡Éxito! El Motor Contable Central procesó las facturas, generó el F29 y envió a Conciliación Bancaria.");
                    window.facturasDTE = [];
                    renderDteTable();

                    // Refrescar perfil para ver nuevo remanente si hubiese
                    loadTaxProfile();
                } else {
                    alert("Error del motor: " + (result.error || "Desconocido"));
                }
            } catch (e) {
                console.error(e);
                alert("Error de conexión al servidor");
            } finally {
                btn.disabled = false;
                btn.innerHTML = "🚀 Procesar al Motor Central";
            }
        }

        async function loadTaxProfile() {
            const rut = document.getElementById('imp-rut-cliente').value;
            const btn = document.getElementById('btn-load-tax-profile');
            const container = document.getElementById('tax-profile-container');
            const dteProcessor = document.getElementById('dte-processor');

            if (!rut) return alert("Ingresa un RUT de cliente válido");

            btn.disabled = true;
            btn.innerText = "Cargando...";

            try {
                const response = await fetch('http://localhost:3000/api/get-clientes');
                const data = await response.json();

                let client = null;
                if (data.data) {
                    client = data.data.find(c => c.RUT_EMPRESA === rut);
                }

                if (client && client.REGIMEN_TRIBUTARIO) {
                    document.getElementById('lbl-regimen').innerText = client.REGIMEN_TRIBUTARIO;
                    document.getElementById('lbl-tasa-ppm').innerText = `${client.TASA_PPM * 100}%`;
                    document.getElementById('lbl-afecto-iva').innerText = client.AFECTO_IVA;

                    try {
                        const cal = JSON.parse(client.CALENDARIO);
                        const calHtml = cal.map(c => `<li style="margin-bottom: 5px;">✅ ${c.obligacion}: <b>${c.vencimiento}</b> (${c.frecuencia})</li>`).join('');
                        document.getElementById('lbl-calendario').innerHTML = `<ul style="margin:0; padding-left: 20px;">${calHtml}</ul>`;
                    } catch (e) {
                        document.getElementById('lbl-calendario').innerText = client.CALENDARIO;
                    }

                    container.style.display = 'block';
                    if (dteProcessor) dteProcessor.style.display = 'block';
                } else {
                    alert("No se encontró configuración tributaria para este cliente. Probablemente no ha completado el Onboarding en su Portal Cliente.");
                    container.style.display = 'none';
                    if (dteProcessor) dteProcessor.style.display = 'none';
                }
            } catch (e) {
                console.error(e);
                alert("Error al cargar perfil tributario");
            } finally {
                btn.disabled = false;
                btn.innerText = "Cargar Perfil";
            }
        }

        // ==========================================
        // DRAG & DROP UI FEEDBACK PARA ADMIN
        // ==========================================
        function setupAdminDropZones() {
            const zones = [{
                    drop: 'admin-drop-zone-cartola',
                    input: 'admin-file-upload-cartola'
                },
                {
                    drop: 'admin-drop-zone-remun',
                    input: 'admin-file-upload-remun'
                }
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
                            alert('Archivo cargado en memoria listo para ser procesado.');
                        }
                    });

                    fileInput.addEventListener('change', (e) => {
                        if (e.target.files.length) {
                            alert('Archivo cargado en memoria listo para ser procesado.');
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
            const tbody = document.getElementById('table-vencimientos-body');
            if (!tbody) return;
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">Cargando calendario...</td></tr>';

            try {
                const res = await fetch(`${API_BASE_URL}/get-vencimientos-globales`);
                const json = await res.json();
                if (json.success && json.data.length > 0) {
                    tbody.innerHTML = '';
                    json.data.forEach(v => {
                        const tr = document.createElement('tr');
                        tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';
                        let estadoBadge = v.estado === 'pendiente' ? '<span class="badge" style="background: rgba(255,193,7,0.2); color: #ffc107;">Pendiente</span>' : '<span class="badge" style="background: rgba(74,222,128,0.2); color: #4ade80;">Completado</span>';

                        tr.innerHTML = `
                    <td style="padding: 15px;">${v.clienteNombre}</td>
                    <td style="padding: 15px; font-weight: 500;">${v.tipo.toUpperCase()}</td>
                    <td style="padding: 15px;">${v.periodo}</td>
                    <td style="padding: 15px;">${new Date(v.fecha).toLocaleDateString()}</td>
                    <td style="padding: 15px;">${estadoBadge}</td>
                `;
                        tbody.appendChild(tr);
                    });
                } else {
                    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">No hay vencimientos globales.</td></tr>';
                }
            } catch (e) {
                console.error(e);
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: red;">Error al cargar calendario.</td></tr>';
            }
        }

        async function loadDocumentosGlobales() {
            const tbody = document.getElementById('table-documentos-body');
            if (!tbody) return;
            tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">Cargando documentos...</td></tr>';

            try {
                const res = await fetch(`${API_BASE_URL}/get-documentos-globales`);
                const json = await res.json();
                if (json.success && json.data.length > 0) {
                    tbody.innerHTML = '';
                    json.data.forEach(d => {
                        const tr = document.createElement('tr');
                        tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';
                        let estadoBadge = d.estado === 'sin_clasificar' ? '<span class="badge" style="background: rgba(255,193,7,0.2); color: #ffc107;">Sin Clasificar</span>' : '<span class="badge" style="background: rgba(74,222,128,0.2); color: #4ade80;">Clasificado</span>';

                        tr.innerHTML = `
                    <td style="padding: 15px;">${d.clienteNombre}</td>
                    <td style="padding: 15px; font-weight: 500;">📄 ${d.nombreArchivo}</td>
                    <td style="padding: 15px;">${d.subidoPor}</td>
                    <td style="padding: 15px;">${new Date(d.fechaSubida).toLocaleDateString()}</td>
                    <td style="padding: 15px;">${estadoBadge}</td>
                `;
                        tbody.appendChild(tr);
                    });
                } else {
                    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">No hay documentos.</td></tr>';
                }
            } catch (e) {
                console.error(e);
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: red;">Error al cargar documentos.</td></tr>';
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
            }
        });
    });