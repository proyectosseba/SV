const API_BASE_URL = 'http://localhost:3000/api';

let adminDataCache = [];
let currentAdminTab = 'pendientes';
let currentClientRut = '';
window.maestroCuentas = [];
let currentGlobalCartolaFile = null;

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
        populateClientSelects(window.clientesData);
        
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
        populateClientSelects(window.clientesData);
    }

    // Configurar el botón de actualizar
    const btnRefresh = document.getElementById('btn-refresh-clientes');
    if (btnRefresh) {
        btnRefresh.onclick = loadClientes;
    }
}

function populateClientSelects(clientes) {
    const selects = [
        document.getElementById('admin-rem-empresa'),
        document.getElementById('admin-conciliacion-rut'),
        document.getElementById('imp-rut-cliente'),
        document.getElementById('admin-rcv-rut'),
        document.getElementById('admin-contabilidad-rut'),
        document.getElementById('filtro-doc-cliente')
    ];

    selects.forEach(select => {
        if (!select) return;
        
        // Mantener la opción por defecto
        const defaultOption = select.querySelector('option[value=""]') || new Option("Seleccione un cliente...", "");
        select.innerHTML = '';
        select.appendChild(defaultOption);

        clientes.forEach(c => {
            const rut = c.rut || c.RUT_EMPRESA || c.rut_empresa || c.id;
            const nombre = c.razonSocial || c.razon_social || c.nombre || c.NOMBRE_EMPRESA || c.nombre_empresa || 'Empresa Desconocida';
            if (rut) {
                const opt = new Option(`${rut} - ${nombre}`, rut);
                select.appendChild(opt);
            }
        });
    });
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
    if(cardRemu) cardRemu.onclick = () => { if(typeof switchView === 'function') switchView('view-remuneraciones'); };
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

        const clienteRut = cliente.rut || cliente.RUT_EMPRESA || cliente.rut_empresa || 'Desconocido';
        const clienteNombre = cliente.razonSocial || cliente.razon_social || cliente.nombre || cliente.NOMBRE_EMPRESA || cliente.nombre_empresa || 'Empresa Desconocida';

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
            
            // Filtrar solo los NO conciliados
            const sinConciliar = movimientos.filter(m => !m.conciliado).sort((a,b) => new Date(a.fecha) - new Date(b.fecha));
            
            if (sinConciliar.length === 0) {
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #888;">No hay movimientos bancarios pendientes de conciliar.</td></tr>';
                return;
            }

            tbody.innerHTML = '';
            sinConciliar.forEach(mov => {
                let matchHtml = '<span class="badge" style="background: transparent; border: 1px solid #555; color: #888;">Sin match</span>';
                let actionsHtml = '-';

                if (mov.posibleMatch && mov.posibleMatch.facturaId) {
                    const factura = facturas.find(f => f.id === mov.posibleMatch.facturaId);
                    if (factura) {
                        const icon = mov.posibleMatch.confianza === 'alta' ? '🔥' : '🤔';
                        const color = mov.posibleMatch.confianza === 'alta' ? '#4ade80' : '#ffc107';
                        matchHtml = `<span class="badge" style="background: rgba(255,255,255,0.05); color: ${color}; border: 1px solid ${color};">
                            ${icon} Match IA: ${factura.tipo || 'Fac'} N°${factura.folio || ''}
                        </span>`;
                        
                        actionsHtml = `
                            <button class="btn btn-sm btn-success" title="Confirmar" onclick="confirmMatch('${mov.id}', '${factura.id}', 'confirm')"><i class="fas fa-check"></i></button>
                            <button class="btn btn-sm btn-danger" title="Rechazar" onclick="confirmMatch('${mov.id}', '${factura.id}', 'reject')"><i class="fas fa-times"></i></button>
                        `;
                    }
                }

                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td style="color: #aaa;">${mov.fecha || '-'}</td>
                    <td style="color: white; font-weight: 500;">${mov.glosaBanco || '-'}</td>
                    <td style="color: white; text-align: right; font-weight: 600;">$${Number(mov.monto).toLocaleString('es-CL')}</td>
                    <td>${matchHtml}</td>
                    <td style="text-align: right;">${actionsHtml}</td>
                `;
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
            alert("Error al guardar: " + result.error);
        }
    } catch (e) {
        console.error(e);
        alert("Error de red");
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
                tbody.innerHTML = '';
                list.forEach(f => {
                    const tr = document.createElement('tr');
                    const folioStr = f.folio || f.FOLIO || '-';
                    const contraparteStr = f.nombre || f.razonSocial || f.RAZON_SOCIAL || f.razon_social || f.razon_social_contraparte || 'Desconocido';
                    const totalNum = Number(f.total || f.TOTAL || f.monto_total || f.MONTO_TOTAL || 0);
                    const estadoStr = f.ESTADO || f.estado || 'PENDIENTE';
                    const colorEstado = estadoStr === 'CONCILIADO' ? '#4ade80' : '#ffc107';
                    
                    tr.innerHTML = `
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

            tbody.innerHTML = '';
            procesados.forEach(m => {
                const tr = document.createElement('tr');
                
                let clasificacionTexto = '';
                if (m.conciliado && m.facturaConciliadaId) {
                    clasificacionTexto = `<span style="color: #4ade80;">Cruce Factura (${m.facturaConciliadaId})</span>`;
                } else if (m.clasificacionManual) {
                    clasificacionTexto = `<span style="color: #c432f5;">Manual: ${m.clasificacionManual}</span>`;
                }
                
                // Determinar si es Cargo (egreso) o Abono (ingreso)
                // Usamos la regla básica o lo que diga el objeto
                let esAbono = m.cargosAbonos === 'ABONO' || Number(m.monto) > 0;
                let cargoStr = esAbono ? '-' : `$${Math.abs(Number(m.monto)).toLocaleString('es-CL')}`;
                let abonoStr = esAbono ? `$${Math.abs(Number(m.monto)).toLocaleString('es-CL')}` : '-';

                tr.innerHTML = `
                    <td style="color: #aaa;">${m.fecha || '-'}</td>
                    <td style="color: white; font-weight: 500;">${m.glosaBanco || '-'}</td>
                    <td>${clasificacionTexto}</td>
                    <td style="color: #ff6b6b; text-align: right;">${cargoStr}</td>
                    <td style="color: #4ade80; text-align: right;">${abonoStr}</td>
                `;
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
        
        tbody.innerHTML = '';
        trabajadoresDelCliente.forEach(t => {
            const nombre = `${t.NOMBRES || ''} ${t.APELLIDO_PATERNO || ''}`.trim() || '-';
            const sueldo = t.SUELDO_BASE ? '$' + Number(t.SUELDO_BASE).toLocaleString('es-CL') : '-';
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td style="font-size:13px; font-weight: 600;">${t.id || '-'}</td>
                <td style="font-weight:600;">${nombre}</td>
                <td>${t.TIPO_CONTRATO || 'INDEFINIDO'}</td>
                <td>${sueldo}</td>
                <td><span class="badge" style="background: rgba(52, 152, 219, 0.15); color: #3498db; border: 1px solid rgba(52, 152, 219, 0.3);">${t.AFP || '-'} / ${t.SALUD || '-'}</span></td>
                <td>
                    <button class="btn btn-primary" style="background: rgba(255,255,255,0.05); color: #ccc; border: 1px solid rgba(255,255,255,0.1); padding: 4px 10px; font-size: 12px; border-radius: 6px;">Ver ficha</button>
                </td>
            `;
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
        estado: document.getElementById('man-estado').value
    };

    if (!factura.fecha || !factura.folio || !factura.rut || !factura.total || !factura.periodo) {
        return alert("Por favor complete todos los campos obligatorios (Fecha, Período, Folio, RUT, Total).");
    }

    try {
        const response = await fetch(`${API_BASE_URL}/facturas/manual`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rutEmpresa: globalRcvRut, factura })
        });
        const result = await response.json();
        if (result.success) {
            alert("DTE agregado exitosamente.");
            document.getElementById('modal-manual-dte').style.display = 'none';
            loadGlobalInvoicesData();
        } else {
            alert("Error: " + result.error);
        }
    } catch (e) {
        console.error(e);
        alert("Error de red.");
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
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ rutEmpresa: globalRcvRut, facturas })
            });
            const result = await response.json();
            if (result.success) {
                alert(`CSV importado: ${result.insertados} importados, ${result.omitidos} ya existían, ${errores} con errores.`);
                loadGlobalInvoicesData();
            } else {
                alert("Error: " + result.error);
            }
        } catch (error) {
            console.error(error);
            alert("Error importando CSV.");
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
                            <td>${sysDte.tipoDoc}</td>
                            <td>${sysDte.folio}</td>
                            <td>${sysDte.rut}</td>
                            <td>${sysDte.razonSocial || '-'}</td>
                            <td>$${(sysDte.total || 0).toLocaleString()}</td>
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
                            <td>${siiDte.tipoDoc}</td>
                            <td>${siiDte.folio}</td>
                            <td>${siiDte.rut}</td>
                            <td>${siiDte.razonSocial}</td>
                            <td>$${siiDte.total.toLocaleString()}</td>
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

async function loadGlobalContabilidadData() {
    const rutInput = document.getElementById('admin-contabilidad-rut').value;
    if (!rutInput) {
        document.getElementById('global-contabilidad-content').style.display = 'none';
        return;
    }
    globalContabilidadRut = rutInput;
    document.getElementById('global-contabilidad-content').style.display = 'block';

    const tbody = document.getElementById('global-table-contabilidad-body');
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: 20px; color: #888;">Cargando registros contables...</td></tr>';

    // Obtener periodo seleccionado
    const periodoInput = document.getElementById('contabilidad-periodo');
    let periodoSeleccionado = periodoInput.value; // Formato YYYY-MM

    try {
        const asientosUrl = `${API_BASE_URL}/asientos?rutCliente=${globalContabilidadRut}${periodoSeleccionado ? `&periodo=${periodoSeleccionado}` : ''}`;
        const asientosResponse = await fetch(asientosUrl);
        const asientosResult = await asientosResponse.json();

        if (asientosResult.success && Array.isArray(asientosResult.data) && asientosResult.data.length > 0) {
            tbody.innerHTML = '';
            let totalDebe = 0;
            let totalHaber = 0;

            asientosResult.data.forEach(asiento => {
                (asiento.movimientos || []).forEach(mov => {
                    const debe = Number(mov.debe) || 0;
                    const haber = Number(mov.haber) || 0;
                    totalDebe += debe;
                    totalHaber += haber;

                    const tr = document.createElement('tr');
                    tr.innerHTML = `
                        <td style="color: #aaa;">${asiento.fecha || '-'}</td>
                        <td style="color: white; font-weight: 500;">${asiento.glosa || mov.glosa || '-'}</td>
                        <td><span style="color: #60a5fa;">${mov.cuenta?.codigo || ''} ${mov.cuenta?.nombre || ''}</span></td>
                        <td style="color: #ff6b6b; text-align: right;">${debe > 0 ? `$${debe.toLocaleString('es-CL')}` : '-'}</td>
                        <td style="color: #4ade80; text-align: right;">${haber > 0 ? `$${haber.toLocaleString('es-CL')}` : '-'}</td>
                        <td style="color: white; text-align: right; font-weight: bold;">${asiento.origen || 'ASIENTO'}</td>
                    `;
                    tbody.appendChild(tr);
                });
            });

            document.getElementById('contabilidad-total-cargo').innerText = `$${totalDebe.toLocaleString('es-CL')}`;
            document.getElementById('contabilidad-total-abono').innerText = `$${totalHaber.toLocaleString('es-CL')}`;
            const diff = totalDebe - totalHaber;
            const diffElem = document.getElementById('contabilidad-diferencia');
            diffElem.innerText = diff < 0 ? `-$${Math.abs(diff).toLocaleString('es-CL')}` : `$${diff.toLocaleString('es-CL')}`;
            diffElem.style.color = diff === 0 ? '#4ade80' : '#ff6b6b';
            return;
        }

        const response = await fetch(`${API_BASE_URL}/movimientos-cartola?rutCliente=${globalContabilidadRut}`);
        const result = await response.json();
        
        if (result.success) {
            let movimientos = result.movimientos || [];
            let procesados = movimientos.filter(m => String(m.conciliado) === 'true' || m.conciliado === true || m.clasificacionManual);
            
            if (procesados.length === 0) {
                tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: 20px; color: #888;">No hay registros contables aún. Clasifica movimientos en Tesorería.</td></tr>';
                return;
            }

            // Filtrar por período si está seleccionado, sino, tomar el mes del movimiento más reciente
            // Parse dates to sort chronologically
            procesados.forEach(m => {
                let dateParts = [];
                let year, month, day;
                if (m.fecha && m.fecha.includes('-')) {
                    dateParts = m.fecha.split('-');
                } else if (m.fecha && m.fecha.includes('/')) {
                    dateParts = m.fecha.split('/');
                }
                
                if (dateParts.length === 3) {
                    // Check if YYYY-MM-DD or DD-MM-YYYY
                    if (dateParts[0].length === 4) {
                        year = parseInt(dateParts[0]);
                        month = parseInt(dateParts[1]);
                        day = parseInt(dateParts[2]);
                    } else {
                        year = parseInt(dateParts[2]);
                        month = parseInt(dateParts[1]);
                        day = parseInt(dateParts[0]);
                    }
                    m._fechaObj = new Date(year, month - 1, day);
                    m._yyyy_mm = `${year}-${String(month).padStart(2, '0')}`;
                } else {
                    m._fechaObj = new Date(0);
                    m._yyyy_mm = '';
                }
            });

            // Orden cronológico estricto
            procesados.sort((a, b) => a._fechaObj - b._fechaObj);

            // Auto-seleccionar el periodo más reciente si no hay nada en el input
            if (!periodoSeleccionado && procesados.length > 0) {
                const ultimos = procesados[procesados.length - 1];
                periodoSeleccionado = ultimos._yyyy_mm;
                if(periodoSeleccionado) periodoInput.value = periodoSeleccionado;
            }

            // Aplicar filtro de mes
            if (periodoSeleccionado) {
                procesados = procesados.filter(m => m._yyyy_mm === periodoSeleccionado);
            }

            if (procesados.length === 0) {
                tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: 20px; color: #888;">No hay registros para el período seleccionado.</td></tr>';
                document.getElementById('contabilidad-total-cargo').innerText = '$0';
                document.getElementById('contabilidad-total-abono').innerText = '$0';
                document.getElementById('contabilidad-diferencia').innerText = '$0';
                return;
            }

            tbody.innerHTML = '';
            let saldoAcumulado = 0;
            let totalCargo = 0;
            let totalAbono = 0;

            procesados.forEach(m => {
                const tr = document.createElement('tr');
                
                let clasificacionTexto = 'Sin clasificar';
                if (m.cuentaNombre) {
                    clasificacionTexto = `<span style="color: #60a5fa;">${m.cuentaNombre}</span>`;
                } else if (m.conciliado && m.facturaConciliadaId) {
                    clasificacionTexto = `<span style="color: #4ade80;">Match: Factura N° ${m.facturaConciliadaId}</span>`;
                } else if (m.clasificacionManual) {
                    clasificacionTexto = `<span style="color: #c432f5;">Manual: ${m.clasificacionManual}</span>`;
                }
                
                let montoRaw = Number(m.monto) || 0;
                let esAbono = true;
                let flag = m.cargoAbono || m.cargosAbonos || '';
                if (montoRaw < 0) esAbono = false;
                else if (String(flag).toUpperCase() === 'CARGO') esAbono = false;
                else if (String(flag).toUpperCase() === 'ABONO') esAbono = true;

                let valCargo = esAbono ? 0 : Math.abs(montoRaw);
                let valAbono = esAbono ? Math.abs(montoRaw) : 0;
                
                saldoAcumulado = saldoAcumulado + valAbono - valCargo;
                totalCargo += valCargo;
                totalAbono += valAbono;

                let cargoStr = valCargo > 0 ? `$${valCargo.toLocaleString('es-CL')}` : '-';
                let abonoStr = valAbono > 0 ? `$${valAbono.toLocaleString('es-CL')}` : '-';
                let saldoStr = saldoAcumulado < 0 ? `-$${Math.abs(saldoAcumulado).toLocaleString('es-CL')}` : `$${saldoAcumulado.toLocaleString('es-CL')}`;

                tr.innerHTML = `
                    <td style="color: #aaa;">${m.fecha || '-'}</td>
                    <td style="color: white; font-weight: 500;">${m.glosaBanco || '-'}</td>
                    <td>${clasificacionTexto}</td>
                    <td style="color: #ff6b6b; text-align: right;">${cargoStr}</td>
                    <td style="color: #4ade80; text-align: right;">${abonoStr}</td>
                    <td style="color: white; text-align: right; font-weight: bold;">${saldoStr}</td>
                `;
                tbody.appendChild(tr);
            });

            document.getElementById('contabilidad-total-cargo').innerText = `$${totalCargo.toLocaleString('es-CL')}`;
            document.getElementById('contabilidad-total-abono').innerText = `$${totalAbono.toLocaleString('es-CL')}`;
            const diff = totalAbono - totalCargo;
            const diffElem = document.getElementById('contabilidad-diferencia');
            diffElem.innerText = diff < 0 ? `-$${Math.abs(diff).toLocaleString('es-CL')}` : `$${diff.toLocaleString('es-CL')}`;
            diffElem.style.color = diff < 0 ? '#ff6b6b' : (diff > 0 ? '#4ade80' : 'white');

        } else {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color: #ff6b6b;">Error al cargar datos.</td></tr>';
        }
    } catch(e) {
        console.error(e);
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; color: #ff6b6b;">Error de red</td></tr>';
    }
}

function exportToExcel() {
    const sel = document.getElementById('admin-contabilidad-rut');
    const clientName = sel.options[sel.selectedIndex].text;
    const periodo = document.getElementById('contabilidad-periodo').value || 'Histórico';
    
    const table = document.getElementById('table-contabilidad-excel');
    
    // Convert html table to sheet
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.table_to_sheet(table);

    // Ajustar anchos de columna (aproximados)
    ws['!cols'] = [
        { wch: 12 }, // Fecha
        { wch: 40 }, // Glosa
        { wch: 30 }, // Cuenta
        { wch: 15 }, // Cargo
        { wch: 15 }, // Abono
        { wch: 20 }  // Saldo
    ];

    // Crear un array of arrays para la cabecera customizada
    const headerRow = [
        [`Contabilidad: ${clientName}`],
        [`Período: ${periodo}`],
        []
    ];
    XLSX.utils.sheet_add_aoa(ws, headerRow, { origin: "A1" });
    
    // Como table_to_sheet extrae la tabla desde A1, necesitamos mover todo 3 filas hacia abajo
    const tableWs = XLSX.utils.table_to_sheet(table);
    XLSX.utils.sheet_add_json(ws, XLSX.utils.sheet_to_json(tableWs, {header: 1}), {skipHeader: true, origin: "A4"});

    XLSX.utils.book_append_sheet(wb, ws, 'Libro Mayor');
    
    XLSX.writeFile(wb, `Libro_Mayor_${clientName}_${periodo}.xlsx`);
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

    await loadGlobalReconciliationData();
}

async function executeGlobalReconciliation() {
    const btnExecuteMatch = document.getElementById('btn-global-execute-match');
    if (!globalConciliacionRut) return;
    
    const file = currentGlobalCartolaFile;
    if (!file) {
        return alert("Por favor, sube una cartola bancaria primero.");
    }

    btnExecuteMatch.disabled = true;
    btnExecuteMatch.innerText = "Ejecutando IA...";

    try {
        const reader = new FileReader();
        reader.onload = async (e) => {
            const csvText = e.target.result;
            
            try {
                const response = await fetch(`${API_BASE_URL}/ai-reconciliation`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ 
                        rutEmpresa: globalConciliacionRut,
                        cartolaText: csvText 
                    })
                });
                
                const result = await response.json();
        
                if (result.success) {
                    const insertadosMsg = result.procesados > 0 ? `Se insertaron ${result.procesados} movimientos bancarios nuevos.` : 'No se insertaron movimientos nuevos (eran duplicados).';
                    const matchesMsg = result.matchesEncontrados > 0 ? `¡La IA encontró ${result.matchesEncontrados} sugerencias de match!` : 'La IA no encontró matches seguros.';
                    alert(`¡Análisis Finalizado!\n${insertadosMsg}\n${matchesMsg}`);
                    currentGlobalCartolaFile = null; // Limpiar
                    await loadGlobalReconciliationData();
                } else {
                    alert('Error en el análisis: ' + result.error);
                }
            } catch(e) {
                alert('Hubo un error de conexión con la IA.');
            } finally {
                btnExecuteMatch.disabled = false;
                btnExecuteMatch.innerText = "⚡ Ejecutar IA de Cruce";
            }
        };
        reader.readAsText(file);
    } catch(e) {
        alert('Error al leer el archivo.');
        btnExecuteMatch.disabled = false;
        btnExecuteMatch.innerText = "⚡ Ejecutar IA de Cruce";
    }
}

async function handleGlobalCartolaPreview(file) {
    if (!globalConciliacionRut) return alert("Por favor carga un cliente primero.");
    
    currentGlobalCartolaFile = file;
    
    const dropZone = document.getElementById('global-drop-zone-cartola');
    const originalHtml = dropZone.innerHTML;
    
    try {
        dropZone.innerHTML = `<div style="font-size: 24px; margin-bottom: 5px;">⏳</div>
                              <div style="font-weight: 600; font-size: 14px; color: white;">Leyendo archivo...</div>`;
        
        if (!isSheetJSLoaded()) {
            dropZone.innerHTML = originalHtml;
            return;
        }

        // Leer con SheetJS
        const data = await file.arrayBuffer();
        const workbook = window.XLSX.read(data);
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        
        // Convertir a CSV (limpio)
        const csvData = window.XLSX.utils.sheet_to_csv(worksheet, { strip: true, blankrows: false });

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
                    empresa: globalConciliacionRut, // o el nombre de empresa si lo tuviéramos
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
            
            dropZone.innerHTML = `<div style="font-size: 24px; margin-bottom: 5px;">✅</div>
                                  <div style="font-weight: 600; font-size: 14px; color: #4ade80;">Cartola procesada correctamente.</div>
                                  <div style="font-size: 12px; color: #aaa; margin-top: 5px;">Revisa la vista previa y haz clic en Aprobar y Conciliar.</div>`;
        } else {
            throw new Error(result.error || "Formato irreconocible.");
        }

    } catch (err) {
        console.error("Error procesando cartola:", err);
        alert(err.message);
        dropZone.innerHTML = originalHtml;
    }
}

async function loadGlobalReconciliationData() {
    const tbody = document.getElementById('global-table-reconciliation-body');
    if (!tbody || !globalConciliacionRut) return;

    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; color: #888; padding: 20px;">Cargando movimientos...</td></tr>';

    try {
        const response = await fetch(`${API_BASE_URL}/movimientos-cartola?rutCliente=${globalConciliacionRut}`);
        const result = await response.json();
        
        if (result.success) {
            const movimientos = result.movimientos || [];
            const facturas = result.facturas || [];
            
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
                        const contraparteStr = f.nombre || f.razonSocial || f.RAZON_SOCIAL || f.razon_social || f.razon_social_contraparte || 'Desconocido';
                        const totalNum = Number(f.total || f.TOTAL || f.monto_total || f.MONTO_TOTAL || 0);
                        const estadoStr = f.ESTADO || f.estado || 'PENDIENTE';
                        
                        tr.innerHTML = `
                            <td style="color: #aaa;">${tipoStr}</td>
                            <td style="color: white; font-weight: 500;">${folioStr}</td>
                            <td style="color: white;">${contraparteStr}</td>
                            <td style="color: white; text-align: right; font-weight: 600;">$${totalNum.toLocaleString('es-CL')}</td>
                            <td><span class="badge" style="background: rgba(255,193,7,0.1); color: #ffc107; border: 1px solid #ffc107;">${estadoStr}</span></td>
                        `;
                        tbodyFacturas.appendChild(tr);
                    });
                }
            }

            // Filtrar solo los NO conciliados (Movimientos Bancarios)
            const sinConciliar = movimientos.filter(m => !m.conciliado).sort((a,b) => new Date(a.fecha) - new Date(b.fecha));
            
            if (sinConciliar.length === 0) {
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #888;">No hay movimientos bancarios pendientes de conciliar.</td></tr>';
                return;
            }

            tbody.innerHTML = '';
            sinConciliar.forEach(mov => {
                let matchHtml = '<span class="badge" style="background: transparent; border: 1px solid #555; color: #888;">Sin match</span>';
                let actionsHtml = '-';

                if (mov.posibleMatch) {
                    if (mov.posibleMatch.tipoMatch === 'regla' || mov.posibleMatch.cuentaId) {
                        const icon = mov.posibleMatch.confianza === 'alta' ? '🔥' : '🤔';
                        const color = mov.posibleMatch.confianza === 'alta' ? '#8b5cf6' : '#c084fc'; // Purple tone for rules
                        const ctaCodigo = mov.posibleMatch.cuentaCodigo || '';
                        const ctaNombre = mov.posibleMatch.cuentaNombre || '';
                        
                        matchHtml = `<span class="badge" style="background: rgba(139, 92, 246, 0.1); color: ${color}; border: 1px solid ${color};">
                            ${icon} Regla IA: ${ctaCodigo} - ${ctaNombre}
                        </span>`;
                        
                        actionsHtml = `
                            <button class="btn btn-sm btn-success" title="Confirmar" onclick="confirmMatchGlobal('${mov.id}', '${mov.posibleMatch.cuentaId}', 'confirm', 'regla', '${ctaNombre}')"><i class="fas fa-check"></i></button>
                            <button class="btn btn-sm btn-danger" title="Rechazar" onclick="confirmMatchGlobal('${mov.id}', '${mov.posibleMatch.cuentaId}', 'reject', 'regla')"><i class="fas fa-times"></i></button>
                        `;
                    } else if (mov.posibleMatch.facturaId || mov.posibleMatch.tipoMatch === 'factura') {
                        const factura = facturas.find(f => f.id === mov.posibleMatch.facturaId);
                        if (factura) {
                            const icon = mov.posibleMatch.confianza === 'alta' ? '🔥' : '🤔';
                            const color = mov.posibleMatch.confianza === 'alta' ? '#4ade80' : '#ffc107';
                            const facFolio = factura.folio || factura.FOLIO || '';
                            matchHtml = `<span class="badge" style="background: rgba(255,255,255,0.05); color: ${color}; border: 1px solid ${color};">
                                ${icon} Match IA: ${factura.tipo || factura.TIPO || 'Fac'} N°${facFolio}
                            </span>`;
                            
                            actionsHtml = `
                                <button class="btn btn-sm btn-success" title="Confirmar" onclick="confirmMatchGlobal('${mov.id}', '${factura.id}', 'confirm', 'factura')"><i class="fas fa-check"></i></button>
                                <button class="btn btn-sm btn-danger" title="Rechazar" onclick="confirmMatchGlobal('${mov.id}', '${factura.id}', 'reject', 'factura')"><i class="fas fa-times"></i></button>
                            `;
                        }
                    }
                }
                
                if (actionsHtml === '-') {
                    // Manual classification for unmatched movements
                    const montoVal = Number(mov.monto || 0);
                    const esIngreso = montoVal > 0;
                    
                    let opcionesHtml = '<option value="">Seleccione cuenta...</option>';
                    if (window.maestroCuentas && window.maestroCuentas.length > 0) {
                        window.maestroCuentas.filter(c => c.activa).forEach(c => {
                            // Filtro básico inteligente:
                            // Si es abono (monto > 0) -> sugerir Ingreso, Activo o Pasivo
                            // Si es cargo (monto < 0) -> sugerir Gasto, Activo o Pasivo
                            let sugerido = false;
                            if (esIngreso && (c.tipo === 'Ingreso' || c.tipo === 'Activo' || c.tipo === 'Pasivo')) sugerido = true;
                            if (!esIngreso && (c.tipo === 'Gasto' || c.tipo === 'Activo' || c.tipo === 'Pasivo')) sugerido = true;
                            
                            // Permitir todas las cuentas igual, pero podríamos darles un hint o separarlas
                            opcionesHtml += `<option value="${c.id}" data-nombre="${c.nombre}">${c.codigo} - ${c.nombre} (${c.tipo})</option>`;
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
                    <td style="color: #aaa;">${mov.fecha || '-'}</td>
                    <td style="color: white; font-weight: 500;">${mov.glosaBanco || '-'}</td>
                    <td style="color: white; text-align: right; font-weight: 600;">$${Number(mov.monto).toLocaleString('es-CL')}</td>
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
        let payload = { rutEmpresa: globalConciliacionRut, movimientoId, action };

        if (tipoMatch === 'factura') {
            payload.facturaId = targetId;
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
                // If rejecting a rule, we just use confirm-reconciliation with action='reject' and ignore facturaId
                // The backend just nulls the posibleMatch.
                payload.facturaId = 'dummy'; // to pass backend validation in confirm-reconciliation
            }
        }

        const response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const result = await response.json();
        
        if (result.success) {
            alert(action === 'confirm' ? '¡Match confirmado y conciliado!' : 'Sugerencia rechazada.');
            await loadGlobalReconciliationData();
        } else {
            alert("Error al guardar: " + result.error);
        }
    } catch (e) {
        console.error(e);
        alert("Error de red");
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
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rutEmpresa: globalConciliacionRut, movimientoId, categoria: cuentaNombre, cuentaId, cuentaNombre })
        });
        const result = await response.json();
        
        if (result.success) {
            alert('¡Movimiento clasificado y conciliado exitosamente!');
            await loadGlobalReconciliationData();
        } else {
            alert("Error al clasificar: " + result.error);
        }
    } catch (e) {
        console.error(e);
        alert("Error de red");
    }
}
async function addInvoice(tipo) {
    if (!currentClientRut) return alert("Primero selecciona un cliente.");
    
    const folio = document.getElementById(`test-fac-folio-${tipo}`).value;
    const nombre = document.getElementById(`test-fac-nombre-${tipo}`).value;
    const monto = document.getElementById(`test-fac-monto-${tipo}`).value;
    
    if (!monto) return alert("Debe ingresar un monto.");
    
    try {
        const response = await fetch(`${API_BASE_URL}/test-invoice`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rutEmpresa: currentClientRut, tipo, folio, nombre, monto })
        });
        const result = await response.json();
        
        if (result.success) {
            alert(`Factura de ${tipo} ingresada exitosamente (Folio: ${folio || 'Auto'})`);
            document.getElementById(`test-fac-folio-${tipo}`).value = '';
            document.getElementById(`test-fac-nombre-${tipo}`).value = '';
            document.getElementById(`test-fac-monto-${tipo}`).value = '';
            
            // Recargar tabla de ventas o compras
            loadInvoicesData();
        } else {
            alert("Error: " + result.error);
        }
    } catch(e) {
        console.error(e);
        alert("Error de red");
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

// ==========================================
// MÓDULO REMUNERACIONES - FLUJO COMPLETO
// ==========================================

window.adminTrabajadores = [];   // cache de trabajadores
window.currentPreviewData = null; // datos del preview actual

async function loadAdminRemuneraciones() {
    const tbody = document.getElementById('table-admin-rem-body');
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 20px;">⏳ Cargando trabajadores...</td></tr>`;

    try {
        const response = await fetch(`${API_BASE_URL}/remuneraciones/trabajadores`);
        const result = await response.json();

        if (!result.success || !result.data || result.data.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 20px; color: #ffc107;">No hay trabajadores registrados en Firestore.<br><small style="color:#666;">Registra trabajadores en la subcolección clientes/{id}/trabajadores</small></td></tr>`;
            return;
        }

        window.adminTrabajadores = result.data;
        tbody.innerHTML = '';

        result.data.forEach((t, idx) => {
            const nombre = `${t.NOMBRES || ''} ${t.APELLIDO_PATERNO || ''}`.trim() || '-';
            const sueldo = t.SUELDO_BASE ? '$' + Number(t.SUELDO_BASE).toLocaleString('es-CL') : '-';
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td style="font-size:13px; font-weight: 600;">${t.rutEmpresa || '-'}</td>
                <td style="font-size:13px;">${t.id || '-'}</td>
                <td style="font-weight:600;">${nombre}</td>
                <td>${sueldo}</td>
                <td><span class="badge" style="background:rgba(2,186,156,0.15);color:#02ba9c;border:1px solid rgba(2,186,156,0.3);">${t.TIPO_CONTRATO || '-'}</span></td>
                <td>
                    <button onclick="openVariablesModal(${idx})" style="padding:6px 14px; background:linear-gradient(135deg,#02ba9c,#018570); border:none; border-radius:6px; color:white; font-size:12px; font-weight:600; cursor:pointer;">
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
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 20px; color: #ff6b6b;">Error de conexión con el servidor.</td></tr>`;
    }
}

async function guardarTrabajador() {
    const btn = event.target;
    const btnText = btn.innerText;
    
    const rutEmpresa = document.getElementById('admin-rem-empresa').value.trim();
    const rutTrabajador = document.getElementById('admin-rem-rut').value.trim();
    const nombre = document.getElementById('admin-rem-nombre').value.trim();
    const fechaContrato = document.getElementById('admin-rem-fecha').value;
    const tipoContrato = document.getElementById('admin-rem-tipo').value;
    const sueldoBase = document.getElementById('admin-rem-sueldo').value;
    const cargasFamiliares = document.getElementById('admin-rem-cargas').value;
    const afp = document.getElementById('admin-rem-afp').value;
    const salud = document.getElementById('admin-rem-salud').value;
    const planIsapre = document.getElementById('admin-rem-plan').value;

    if (!rutEmpresa || !rutTrabajador || !nombre) {
        return alert("Por favor complete RUT Empresa, RUT Trabajador y Nombre.");
    }

    try {
        btn.disabled = true;
        btn.innerText = "Guardando...";
        
        const res = await fetch('http://localhost:3000/api/remuneraciones/trabajadores/guardar', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                clienteId: window.currentClientRut || rutEmpresa, // Send current client context or the entered RUT
                rutEmpresa,
                rutTrabajador,
                nombre,
                fechaContrato,
                tipoContrato,
                sueldoBase,
                cargasFamiliares,
                afp,
                salud,
                planIsapre
            })
        });
        
        const data = await res.json();
        
        if (data.success) {
            alert("Trabajador registrado exitosamente.");
            // Limpiar formulario
            document.getElementById('admin-rem-rut').value = '';
            document.getElementById('admin-rem-nombre').value = '';
            document.getElementById('admin-rem-sueldo').value = '';
            // Recargar tabla
            if (typeof loadAdminRemuneraciones === 'function') loadAdminRemuneraciones();
        } else {
            alert("Error al guardar trabajador: " + data.error);
        }
    } catch (e) {
        console.error(e);
        alert("Error de conexión al guardar trabajador.");
    } finally {
        btn.disabled = false;
        btn.innerText = btnText;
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
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clienteId, trabajadorId, variables, periodo })
        });

        const result = await response.json();

        if (!result.success) {
            alert('❌ Error al calcular: ' + (result.error || 'Error desconocido'));
            return;
        }

        // Guardar para usar en generarPDFFinal
        window.currentPreviewData = {
            clienteId,
            trabajadorId,
            periodo,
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
    const liq = result.liquidacion;
    const trab = result.trabajador;
    const params = result.parametrosUsados || {};

    const fmt = n => '$' + Number(n || 0).toLocaleString('es-CL');
    const row = (label, value, accent) => `
        <div style="display:flex; justify-content:space-between; padding:8px 0; border-bottom:1px solid rgba(255,255,255,0.05);">
            <span style="color:${accent ? '#02ba9c' : '#aaa'}; font-weight:${accent ? '700' : '400'}; font-size:13px;">${label}</span>
            <span style="font-weight:${accent ? '700' : '500'}; color:${accent ? '#02ba9c' : '#eee'}; font-size:13px;">${value}</span>
        </div>`;

    const html = `
        <!-- Trabajador info -->
        <div style="background:rgba(2,186,156,0.07); border:1px solid rgba(2,186,156,0.2); border-radius:10px; padding:14px; margin-bottom:18px;">
            <div style="font-size:12px; color:#888; margin-bottom:4px;">Trabajador · Período ${window.currentPreviewData?.periodo || '-'}</div>
            <div style="font-size:16px; font-weight:700; color:white;">${trab?.nombre || trabajadorId}</div>
            <div style="font-size:12px; color:#aaa;">RUT: ${trab?.rut || '-'} · UF ${params.uf || '-'} · UTM ${params.utm || '-'}</div>
        </div>

        <!-- Haberes -->
        <div style="margin-bottom:14px;">
            <div style="font-size:11px; font-weight:700; color:#27ae60; letter-spacing:1px; margin-bottom:6px;">▸ HABERES</div>
            ${row('Sueldo Base Proporcional', fmt(liq.sueldo_base_prop))}
            ${liq.monto_horas_extras > 0 ? row('Horas Extras', fmt(liq.monto_horas_extras)) : ''}
            ${liq.bonos > 0 ? row('Bonos / Comisiones', fmt(liq.bonos)) : ''}
            ${liq.gratificacion > 0 ? row('Gratificación Legal', fmt(liq.gratificacion)) : ''}
            ${row('TOTAL IMPONIBLE', fmt(liq.total_imponible), true)}
        </div>

        <!-- Descuentos -->
        <div style="margin-bottom:14px;">
            <div style="font-size:11px; font-weight:700; color:#e74c3c; letter-spacing:1px; margin-bottom:6px;">▸ DESCUENTOS LEGALES</div>
            ${row('AFP', fmt(liq.desc_afp))}
            ${row('Salud (FONASA / ISAPRE)', fmt(liq.desc_salud))}
            ${liq.desc_cesantia > 0 ? row('Seguro de Cesantía', fmt(liq.desc_cesantia)) : ''}
            ${liq.impuesto_unico > 0 ? row('Impuesto Único 2ª Cat.', fmt(liq.impuesto_unico)) : ''}
        </div>

        ${liq.anticipos > 0 ? `
        <div style="margin-bottom:14px;">
            <div style="font-size:11px; font-weight:700; color:#e67e22; letter-spacing:1px; margin-bottom:6px;">▸ OTROS DESCUENTOS</div>
            ${row('Anticipos entregados', fmt(liq.anticipos))}
        </div>` : ''}

        <!-- Líquido -->
        <div style="background:linear-gradient(135deg,#0f1219,#1a1a2e); border:1px solid rgba(2,186,156,0.4); border-radius:10px; padding:18px; display:flex; justify-content:space-between; align-items:center; margin-top:8px;">
            <span style="font-size:15px; font-weight:700; color:#fff;">💰 LÍQUIDO A PAGAR</span>
            <span style="font-size:22px; font-weight:800; color:#02ba9c;">${fmt(liq.liquido_pago)}</span>
        </div>
        <div style="font-size:11px; color:#666; margin-top:10px; text-align:center;">
            ⚠️ Este es un cálculo provisional. Al confirmar, el PDF quedará guardado en Firebase y no podrá modificarse.
        </div>
    `;

    document.getElementById('preview-contenido').innerHTML = html;
    document.getElementById('modal-preview-nomina').style.display = 'flex';
}

function cerrarPreview() {
    document.getElementById('modal-preview-nomina').style.display = 'none';
    // Reabrir modal de variables para poder editar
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
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(window.currentPreviewData)
        });

        const result = await response.json();

        if (!result.success) {
            alert('❌ Error al generar el PDF: ' + (result.error || 'Error desconocido'));
            return;
        }

        // Cerrar ambos modales
        document.getElementById('modal-preview-nomina').style.display = 'none';
        document.getElementById('modal-variables-nomina').style.display = 'none';

        // Caso 1: Storage disponible → usar Signed URL
        if (result.urlPDF) {
            alert('✅ ¡Liquidación generada y guardada en Firebase Storage!\n\nDescargando PDF...');
            descargarPDF(result.urlPDF, window.currentPreviewData.clienteId);

        // Caso 2: Sin Storage → descarga directa desde base64
        } else if (result.pdfBase64) {
            alert('✅ ¡Liquidación generada exitosamente!\n\nEl PDF se descargará ahora.\n\n(Nota: Firebase Storage no está activo — el PDF no se guardó en la nube, pero los metadatos sí quedaron en Firestore)');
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
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:15px; color:#888;">Cargando liquidaciones...</td></tr>`;

    try {
        // Cargar liquidaciones de todos los clientes que tenemos en cache
        const clienteIds = [...new Set((window.adminTrabajadores || []).map(t => t.clienteId).filter(Boolean))];

        if (clienteIds.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding:15px; color:#888;">No hay clientes con trabajadores registrados.</td></tr>`;
            return;
        }

        const allLiqs = [];
        for (const clienteId of clienteIds) {
            const res = await fetch('/api/remuneraciones/lista-liquidaciones', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ clienteId })
            });
            const data = await res.json();
            if (data.success && data.data) allLiqs.push(...data.data);
        }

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
        // Obtener token Firebase Auth del usuario actual
        let token = '';
        if (typeof firebase !== 'undefined' && firebase.auth && firebase.auth().currentUser) {
            token = await firebase.auth().currentUser.getIdToken();
        }

        const response = await fetch('/api/remuneraciones/descargar-pdf', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': token ? `Bearer ${token}` : ''
            },
            body: JSON.stringify({ filePath, clienteId })
        });

        const result = await response.json();

        if (!result.success || !result.url) {
            alert('❌ Error al generar el enlace de descarga: ' + (result.error || 'Sin respuesta'));
            return;
        }

        // Abrir la URL firmada en una pestaña nueva
        window.open(result.url, '_blank');

    } catch (error) {
        console.error('Error descargando PDF:', error);
        alert('❌ Error de conexión al descargar el PDF.');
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

window.deleteDocumentAdmin = async function(documentoId) {
    if(!documentoId) return;
    if(!confirm('¿Estás seguro de que quieres eliminar este documento de forma permanente?')) return;
    
    try {
        const res = await fetch(`${API_BASE_URL}/documentos/${documentoId}`, {
            method: 'DELETE'
        });
        
        let data;
        try {
            data = await res.json();
        } catch (jsonErr) {
            alert('Error: El servidor no respondió correctamente. ¿Estás seguro de que reiniciaste el servidor (node server.js)?');
            return;
        }
        
        if(data.success) {
            // Recargar vistas
            if (document.getElementById('view-documentos-global')?.style.display !== 'none') {
                loadDocumentosGlobales();
            }
            if (document.getElementById('view-bandeja')?.style.display !== 'none') {
                loadBandejaEntrada();
            }
        } else {
            alert('Error al eliminar: ' + data.error);
        }
    } catch(e) {
        console.error(e);
        alert('Error de conexión con el servidor al intentar eliminar.');
    }
};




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

        const response = await fetch('http://localhost:3000/api/procesar-facturas', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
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
    } catch(e) {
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

    if(!rut) return alert("Ingresa un RUT de cliente válido");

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
            } catch(e) {
                document.getElementById('lbl-calendario').innerText = client.CALENDARIO;
            }

            container.style.display = 'block';
            if(dteProcessor) dteProcessor.style.display = 'block';
        } else {
            alert("No se encontró configuración tributaria para este cliente. Probablemente no ha completado el Onboarding en su Portal Cliente.");
            container.style.display = 'none';
            if(dteProcessor) dteProcessor.style.display = 'none';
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
        }
        modal.style.display = 'flex';
    }
}

function closeAdminUploadModal() {
    const modal = document.getElementById('admin-upload-modal');
    if(modal) modal.style.display = 'none';
    
    // Limpiar input
    const fileInput = document.getElementById('admin-upload-file');
    if(fileInput) fileInput.value = '';
}

async function uploadDocumentAsAdmin() {
    const fileInput = document.getElementById('admin-upload-file');
    const clienteId = document.getElementById('admin-upload-cliente').value;
    const btn = document.getElementById('btn-admin-upload');
    
    if (!clienteId) {
        alert("Selecciona un cliente destino.");
        return;
    }
    
    if (!fileInput.files || fileInput.files.length === 0) {
        alert("Selecciona un archivo para subir.");
        return;
    }
    
    const file = fileInput.files[0];
    btn.disabled = true;
    btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Subiendo...';
    
    try {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        
        reader.onload = async function() {
            const base64 = reader.result;
            const token = await auth.currentUser.getIdToken();
            
            const res = await fetch(`${API_BASE_URL}/admin/documentos/upload`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + token
                },
                body: JSON.stringify({
                    fileBase64: base64,
                    filename: file.name,
                    mimeType: file.type,
                    clienteId: clienteId
                })
            });
            
            const data = await res.json();
            if (data.success) {
                closeAdminUploadModal();
                loadDocumentosGlobales(); // Refrescar la tabla
            } else {
                alert("Error al subir el documento: " + data.error);
            }
        };
    } catch (e) {
        console.error(e);
        alert("Error: " + e.message);
    } finally {
        setTimeout(() => {
            btn.disabled = false;
            btn.innerHTML = '<i class="fas fa-cloud-upload-alt"></i> Subir Documento';
        }, 1000); // Dar tiempo para que el onload termine si falla rápido
    }
}

async function loadDocumentosGlobales() {
    const tbody = document.getElementById('table-documentos-body');
    if(!tbody) return;
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: 20px;">Cargando documentos...</td></tr>';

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
            let filteredData = json.data;

            // Aplicar filtros
            if (filtroCliente) {
                filteredData = filteredData.filter(d => d.clienteId === filtroCliente);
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
                tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: 20px;">No se encontraron documentos con estos filtros.</td></tr>';
                return;
            }

            tbody.innerHTML = '';
            filteredData.forEach(d => {
                const tr = document.createElement('tr');
                tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';
                let estadoBadge = d.estado === 'sin_clasificar' ? '<span class="badge" style="background: rgba(255,193,7,0.2); color: #ffc107;">Sin Clasificar</span>' : '<span class="badge" style="background: rgba(74,222,128,0.2); color: #4ade80;">Clasificado</span>';
                
                tr.innerHTML = `
                    <td style="padding: 15px;">${d.clienteNombre}</td>
                    <td style="padding: 15px; font-weight: 500;">📄 ${d.nombreArchivo}</td>
                    <td style="padding: 15px;">${d.subidoPor}</td>
                    <td style="padding: 15px;">${new Date(d.fechaSubida).toLocaleDateString()}</td>
                    <td style="padding: 15px;">${estadoBadge}</td>
                    <td style="padding: 15px;">
                        <div style="display: flex; gap: 8px;">
                            <button class="btn-secondary" onclick="viewDocument('${d.id}')" style="background: transparent; border: 1px solid #555; padding: 4px 12px; border-radius: 6px; color: white; font-size: 12px;">Ver</button>
                            <button class="btn-secondary" onclick="deleteDocumentAdmin('${d.id}')" style="background: transparent; border: 1px solid #ff4444; padding: 4px 12px; border-radius: 6px; color: #ff4444; font-size: 12px;"><i class="fas fa-trash"></i></button>
                        </div>
                    </td>
                `;
                tbody.appendChild(tr);
            });
        } else {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: 20px;">No hay documentos.</td></tr>';
        }
    } catch (e) {
        console.error(e);
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center; padding: 20px; color: red;">Error al cargar documentos.</td></tr>';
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

    try {
        const res = await fetch(`${API_BASE_URL}/get-documentos-globales`);
        const json = await res.json();
        if(json.success && json.data.length > 0) {
            tbody.innerHTML = '';
            // Solo documentos sin clasificar
            const pendientes = json.data.filter(d => d.estado === 'sin_clasificar');
            
            if (pendientes.length === 0) {
                tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px;">No hay documentos pendientes por clasificar.</td></tr>';
                return;
            }

            pendientes.forEach(d => {
                const tr = document.createElement('tr');
                tr.style.borderBottom = '1px solid #222';
                
                let icon = '<i class="far fa-file" style="font-size: 20px; color: #aaa;"></i>';
                if (d.nombreArchivo.toLowerCase().endsWith('.pdf')) icon = '<i class="far fa-file-pdf" style="font-size: 20px; color: #ff6b6b;"></i>';
                if (d.nombreArchivo.toLowerCase().match(/\.(jpg|jpeg|png)$/)) icon = '<i class="far fa-image" style="font-size: 20px; color: #4ade80;"></i>';
                
                tr.innerHTML = `
                    <td style="color: white; font-weight: 600; padding: 15px 0; display: flex; align-items: center; gap: 15px;">
                        ${icon} ${d.nombreArchivo}
                    </td>
                    <td style="color: #ccc; padding: 15px 0;">${d.clienteNombre || 'Desconocido'}</td>
                    <td style="color: #ccc; padding: 15px 0;">${new Date(d.fechaSubida).toLocaleDateString()}</td>
                    <td style="padding: 15px 0; display: flex; gap: 10px;">
                        <button class="btn-secondary" onclick="viewDocument('${d.id}')" style="background: transparent; border: 1px solid #555; padding: 6px 16px; border-radius: 8px; color: white;"><i class="fas fa-eye"></i> Ver</button>
                        <button class="btn-primary" onclick="alert('Funcionalidad de clasificación en desarrollo')" style="padding: 6px 16px; border-radius: 8px;">Clasificar</button>
                        <button class="btn-secondary" onclick="deleteDocumentAdmin('${d.id}')" style="background: transparent; border: 1px solid #ff4444; padding: 6px 16px; border-radius: 8px; color: #ff4444;"><i class="fas fa-trash"></i> Eliminar</button>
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

window.viewDocument = async function(documentoId) {
    if (!documentoId) {
        alert("ID de documento inválido.");
        return;
    }
    
    try {
        const token = await auth.currentUser.getIdToken();
        const res = await fetch(`http://localhost:3000/api/documentos/ver/${documentoId}`, {
            method: 'GET',
            headers: { 
                'Authorization': `Bearer ${token}`
            }
        });
        
        if (!res.ok) {
            let errorMsg = "Error al abrir documento";
            try {
                const errData = await res.json();
                errorMsg = errData.error || errorMsg;
            } catch (e) {}
            alert("Error: " + errorMsg);
            return;
        }
        
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        window.open(blobUrl, '_blank');
        
    } catch(e) {
        console.error(e);
        alert('Error de red al intentar ver el documento');
    }
}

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
});


