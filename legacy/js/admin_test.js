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

async function loadClientes() {
    const tbody = document.getElementById('table-clientes-body');
    if(!tbody) return;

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
        const mockData = [
            {
                rut: "76.123.456-7",
                razon_social: "TechSolutions SpA",
                resumenAlertas: { tesoreria: 12, impuestos: 0, remuneraciones: 0, estadoGeneral: 'requiere_accion' }
            },
            {
                rut: "77.888.999-3",
                razon_social: "Constructora Innova Ltda",
                resumenAlertas: { tesoreria: 46, impuestos: 2, remuneraciones: 1, estadoGeneral: 'requiere_accion' }
            },
            {
                rut: "78.456.789-0",
                razon_social: "Estudio Jurídico Silva",
                resumenAlertas: { tesoreria: 0, impuestos: 0, remuneraciones: 0, estadoGeneral: 'sin_movimientos' }
            },
            {
                rut: "79.111.222-1",
                razon_social: "Agencia Creativa Digital",
                resumenAlertas: { tesoreria: 0, impuestos: 15, remuneraciones: 0, estadoGeneral: 'requiere_accion' }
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

    if(cardTeso) cardTeso.onclick = () => setFilter('tesoreria', 'Tesorería');
    if(cardImpu) cardImpu.onclick = () => setFilter('impuestos', 'Impuestos');
    if(cardRemu) cardRemu.onclick = () => setFilter('remuneraciones', 'Remuneraciones');
    if(btnClear) btnClear.onclick = () => setFilter(null, '');
});

function renderClientesTable(filter) {
    const tbody = document.getElementById('table-clientes-body');
    if(!tbody) return;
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
        
        if(resumen.estadoGeneral === 'requiere_accion') {
            estadoGeneral = 'Requiere Acción';
            estadoClass = 'badge-warning';
        } else if(resumen.estadoGeneral === 'sin_movimientos') {
            estadoGeneral = 'Sin Movimientos';
            estadoClass = 'badge-info';
        }

        let modulosHtml = '';
        
        if(alertasTesoreria > 0) {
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

// 4. EJECUTAR CONCILIACION
async function executeReconciliation() {
    const btnExecuteMatch = document.getElementById('btn-execute-match');
    if (!currentClientRut) return;

    btnExecuteMatch.disabled = true;
    btnExecuteMatch.innerText = "Ejecutando Motor...";

    try {
        const response = await fetch(`${API_BASE_URL}/execute-reconciliation`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rut_empresa: currentClientRut })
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
            headers: { 'Content-Type': 'application/json' }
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
            rutNum,             // 1. RUT
            rutDv,              // 2. DV
            "", "", "",         // Nombres y Apellidos (Ideal traerlos del maestro, los dejaremos vacíos para que PreviRed los tome de su base si existen)
            row.TOTAL_IMPONIBLE, // Renta Imponible AFP
            row.DESC_AFP,       // Cotización Obligatoria AFP
            row.TOTAL_IMPONIBLE, // Renta Imponible Salud
            row.DESC_SALUD,     // Cotización Salud
            row.TOTAL_IMPONIBLE, // Renta Imponible Seguro Cesantía
            row.DESC_CESANTIA   // Cotización Seguro Cesantía
        ].join(';');

        csvContent += linea + "\r\n";
    });

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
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
