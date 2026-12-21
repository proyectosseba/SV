import { initChatbot } from './modules/chatbot.js';

window.getLoggedRut = function() {
    // Si no hay RUT guardado, usar uno de prueba por defecto o pedirlo
    let rut = localStorage.getItem('rutCliente');
    if (!rut) {
        rut = '76.123.456-7';
        localStorage.setItem('rutCliente', rut);
    }
    return rut;
};

const GOOGLE_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbz6wInpopMFnEzAhN4QmamGUIxJOR2xJTYqz9OOMHXZiCkGJJU1c1aFLKuiPOAW_qjU/exec";
const ID_SESION_FICTICIO = "SESION_" + Math.floor(Math.random() * 1000000);

let dashboardDataCache = [];
let currentDashboardTab = 'pendientes';

document.addEventListener('DOMContentLoaded', () => {
    // Inicializar Chatbot
    initChatbot();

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
                if (targetId === 'view-ventas') loadVentas();
                if (targetId === 'view-compras') loadCompras();
                if (targetId === 'view-contabilidad') loadContabilidad();
                if (targetId === 'view-remuneraciones') loadRemuneracionesCliente();
                if (targetId === 'view-documentos') loadMisDocumentos();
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
});

async function loadDashboardData() {
    const tbody = document.getElementById('table-dashboard-pendientes');
    const kpiConciliado = document.getElementById('kpi-conciliado');
    const kpiCargos = document.getElementById('kpi-cargos');
    const kpiAbonos = document.getElementById('kpi-abonos');
    
    // NATIVE KPIS - Dashboard Cards
    try {
        const kpiRes = await fetch(`/api/cliente/dashboard-metrics?rutCliente=${getLoggedRut()}`);
        const kpiData = await kpiRes.json();
        if(kpiData.success) {
            const data = kpiData.data;
            const el = id => document.getElementById(id);
            if(el('dash-ventas-neto')) el('dash-ventas-neto').innerText = `$${Number(data.totalVentas || 0).toLocaleString('es-CL')}`;
            if(el('dash-compras-neto')) el('dash-compras-neto').innerText = `$${Number(data.totalCompras || 0).toLocaleString('es-CL')}`;
            if(el('dash-iva-pagar')) el('dash-iva-pagar').innerText = `$${Number((data.totalVentas*0.19) - (data.totalCompras*0.19) || 0).toLocaleString('es-CL')}`;
            if(el('dash-sueldos-liquidos')) el('dash-sueldos-liquidos').innerText = `$${Number(data.totalSueldosLiquidos || 0).toLocaleString('es-CL')}`;
            
            // Get worker count (we need a separate call for this, or just fetch them if not included)
            const wRes = await fetch(`/api/remuneraciones/lista-liquidaciones`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ clienteId: getLoggedRut() })
            });
            const wData = await wRes.json();
            if(wData.success && el('dash-trabajadores')) {
                el('dash-trabajadores').innerText = wData.data.length || 0;
            }
        }
    } catch(e) {
        console.warn('Could not load KPIs', e);
    }
    
    if (!tbody || !kpiConciliado) return;
    
    tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 20px; color: var(--color-text-muted);">⏳ Conectando con tu Google Sheets para traer los resultados...</td></tr>`;
    
    try {
        const rutCliente = getLoggedRut();
        if (!rutCliente) throw new Error("No RUT");
        
        const response = await fetch(`/api/movimientos-cartola?rutCliente=${rutCliente}`);
        const result = await response.json();
        
        if (!result.success || !result.movimientos || result.movimientos.length === 0) {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 20px; color: #ffc107;">No hay movimientos bancarios. Tu contador aún no ha subido cartolas.</td></tr>`;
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
        
        const kpiPendientes = document.getElementById('dash-kpi-mvts-pendientes');
        if (kpiPendientes) kpiPendientes.innerText = countPendientes + ' Mvts';

        renderDashboardTable();
        
    } catch (error) {
        console.error("Error cargando cartola:", error);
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
        alert("Ocurrió un error al generar el Excel. Asegúrate de tener conexión a internet para cargar la librería SheetJS.");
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
                id_sesion: ID_SESION_FICTICIO,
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
            id_sesion: ID_SESION_FICTICIO,
            rows: data,
            saldo_inicial: null,
            saldo_final: null
        };

        await fetch('http://localhost:3000/api/bulk-insert', {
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
        const response = await fetch('http://localhost:3000/api/format-cartola', {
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
                    <td><input type="date" class="input-fecha" value="${dateForInput}" ${readonlyAttr} style="${styleInput}"></td>
                    <td><input type="text" class="input-desc" placeholder="Descripción" value="${row.descripcion || ''}" ${readonlyAttr} style="${styleInput}"></td>
                    <td><input type="number" class="input-monto" placeholder="Monto" step="0.01" value="${montoAbs}" ${readonlyAttr} style="${styleInput}"></td>
                    <td>
                        <select class="input-tipo" ${disabledAttr} style="${styleInput}">
                            <option value="INGRESO" ${tipo === 'INGRESO' ? 'selected' : ''}>INGRESO</option>
                            <option value="EGRESO" ${tipo === 'EGRESO' ? 'selected' : ''}>EGRESO</option>
                        </select>
                    </td>
                    <td><input type="text" class="input-doc" placeholder="N° Documento" value="${row.numero_documento || row.documento || ''}" ${readonlyAttr} style="${styleInput}"></td>
                    <td><input type="text" class="input-cliente" placeholder="ID Cliente/Proveedor" value="${row.rut_asociado || row.clienteProveedor || ''}" ${readonlyAttr} style="${styleInput}"></td>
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
        alert("Ocurrió un error al procesar el archivo con IA. Revisa la consola.");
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

        const token = await auth.currentUser.getIdToken();
        await fetch('http://localhost:3000/api/cliente/guardar-trabajador', {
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
        console.error(e);
        msg.innerText = "Error al guardar trabajador.";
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
        
        const response = await fetch('http://localhost:3000/api/get-trabajadores');
        const result = await response.json();
        
        if (!result.success || !result.data || result.data.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; color: #ffc107;">No hay trabajadores activos.</td></tr>`;
            return;
        }
        
        tbody.innerHTML = '';
        result.data.forEach(worker => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${worker.RUT_TRABAJADOR}</td>
                <td>${worker.NOMBRE}</td>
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

        const token = await auth.currentUser.getIdToken();
        await fetch('http://localhost:3000/api/cliente/guardar-variables', {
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
        console.error(e);
        msg.innerText = "Error al enviar variables.";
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

    // Revisar si ya hizo onboarding
    if (!localStorage.getItem('onboarding_tributario_done')) {
        if (modalOnboarding) modalOnboarding.style.display = 'flex';
    } else {
        // Cargar perfil tributario en el dashboard
        cargarPerfilTributario();
    }

    async function cargarPerfilTributario() {
        try {
            const rutEmpresa = getLoggedRut();
            const response = await fetch('/api/get-clientes');
            const data = await response.json();
            
            if (data.success && data.data) {
                const client = data.data.find(c => c.RUT_EMPRESA === rutEmpresa || c.rut === rutEmpresa);
                if (client && (client.REGIMEN_TRIBUTARIO || client.perfilTributario)) {
                    
                    const regimen = client.perfilTributario ? client.perfilTributario.regimenInferido : client.REGIMEN_TRIBUTARIO;
                    const ppm = client.perfilTributario ? (client.perfilTributario.regimenInferido === 'Pro Pyme Transparente' ? '1.5%' : '0.25%') : `${client.TASA_PPM * 100}%`;
                    const iva = client.perfilTributario ? (client.perfilTributario.afectoIva ? 'Sí' : 'No') : client.AFECTO_IVA;
                    
                    if (document.getElementById('dash-regimen')) document.getElementById('dash-regimen').innerText = regimen || "No configurado";
                    if (document.getElementById('dash-ppm')) document.getElementById('dash-ppm').innerText = ppm;
                    if (document.getElementById('dash-iva')) document.getElementById('dash-iva').innerText = iva;

                    try {
                        let calHtml = '';
                        if (client.CALENDARIO) {
                            const cal = JSON.parse(client.CALENDARIO);
                            calHtml = cal.map(c => `<li style="margin-bottom: 5px;">✅ ${c.obligacion}: <b>${c.vencimiento}</b> (${c.frecuencia})</li>`).join('');
                        } else {
                            calHtml = `
                                <li><span style="color: #ffc107;">12 del Mes</span> - Pago PreviRed</li>
                                <li><span style="color: #4ade80;">20 del Mes</span> - Declaración F29</li>
                                <li><span style="color: #aaa;">30 Abril</span> - Operación Renta</li>
                            `;
                        }
                        if (document.getElementById('dash-calendario')) document.getElementById('dash-calendario').innerHTML = calHtml;
                    } catch(e) {
                        if (document.getElementById('dash-calendario')) document.getElementById('dash-calendario').innerHTML = `<li>${client.CALENDARIO || 'Calendario Estándar'}</li>`;
                    }
                } else {
                    if (document.getElementById('dash-regimen')) document.getElementById('dash-regimen').innerText = "No configurado";
                    if (document.getElementById('dash-calendario')) document.getElementById('dash-calendario').innerHTML = `<li>Completa tu onboarding.</li>`;
                    // Forzar mostrar el modal si no hay datos en la DB (aunque localStorage diga que sí)
                    if (modalOnboarding) modalOnboarding.style.display = 'flex';
                }
            }
        } catch(e) {
            console.error("Error al cargar el perfil en el dashboard", e);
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
                    localStorage.setItem('onboarding_tributario_done', 'true');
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
    tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">Cargando...</td></tr>';
    const rut = getLoggedRut();

    try {
        const response = await fetch(`/api/cliente/f29?rutCliente=${rut}`);
        const data = await response.json();

        if (data.success && data.data && data.data.length > 0) {
            tbody.innerHTML = '';
            data.data.forEach(f29 => {
                let fechaDisplay = f29.mesAno;
                
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td>${fechaDisplay}</td>
                    <td>$${Number(f29.ventasNetas).toLocaleString('es-CL')}</td>
                    <td>$${Number(f29.comprasNetas).toLocaleString('es-CL')}</td>
                    <td>$${Number(f29.ivaVentas - f29.ivaCompras).toLocaleString('es-CL')}</td>
                    <td>$${Number(f29.ppm).toLocaleString('es-CL')}</td>
                    <td style="font-weight: bold; color: #ffeb3b;">$${Number(f29.totalPagarF29).toLocaleString('es-CL')}</td>
                `;
                tbody.appendChild(tr);
            });
        } else {
            tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">No hay F29 registrados</td></tr>';
        }
    } catch (error) {
        console.warn("Error cargando impuestos:", error);
        tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;">Error al cargar datos</td></tr>';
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
    // Harcoded for demo purposes (real system uses session)
    const activeClientRut = "76.123.456-7"; 

    if(!mes) return alert("Debe seleccionar Mes/Ao");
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

        const response = await fetch('http://localhost:3000/api/upload-facturas-pendientes', {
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
            alert("Error del servidor: " + (result.msg || result.error));
        }
    } catch (error) {
        console.error(error);
        alert("Error de conexión al enviar las facturas.");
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
    
    try {
        const response = await fetch(`/api/cliente/dte?rutCliente=${getLoggedRut()}`);
        const result = await response.json();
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
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; color:#ff6b6b;">Error de conexión</td></tr>';
    }
};

window.loadCompras = async function() {
    const tbody = document.getElementById('table-compras-body');
    if (!tbody) return;
    
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;">Cargando compras...</td></tr>';
    
    try {
        const response = await fetch(`/api/cliente/dte?rutCliente=${getLoggedRut()}`);
        const result = await response.json();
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
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; color:#ff6b6b;">Error de conexión</td></tr>';
    }
};

window.loadContabilidad = function() {
    const tbody = document.getElementById('contabilidad-movimientos-body');
    if (!tbody) return;
    
    const mockContabilidad = [
        { fecha: "12 jun", desc: "Venta a cliente Pérez", monto: 180000, tipo: "ingreso" },
        { fecha: "10 jun", desc: "Pago arriendo local", monto: -320000, tipo: "gasto" },
        { fecha: "05 jun", desc: "Sueldo trabajador", monto: -450000, tipo: "gasto" }
    ];
    
    let html = '';
    mockContabilidad.forEach(m => {
        let color = m.tipo === 'ingreso' ? '#4ade80' : 'white';
        let signo = m.monto > 0 ? '+' : '';
        html += `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                <td style="color: #bbb; width: 100px; padding: 15px 10px; font-weight: 500;">${m.fecha}</td>
                <td style="padding: 15px 10px; color: white;">${m.desc}</td>
                <td style="text-align: right; color: ${color}; font-weight: 600; padding: 15px 10px;">${signo}$${Math.abs(m.monto).toLocaleString('es-CL')}</td>
            </tr>
        `;
    });
    tbody.innerHTML = html;
};

window.loadRemuneracionesCliente = function() {
    loadLiquidaciones();
};

// Update dashboard profile
document.addEventListener('DOMContentLoaded', () => {
    const dashRegimen = document.getElementById('dash-regimen');
    const dashPpm = document.getElementById('dash-ppm');
    const dashIva = document.getElementById('dash-iva');
    const dashCalendario = document.getElementById('dash-calendario');
    
    if (dashRegimen) dashRegimen.innerText = "Pro Pyme Transparente";
    if (dashPpm) dashPpm.innerText = "1.5%";
    if (dashIva) dashIva.innerText = "Sí";
    
    if (dashCalendario) {
        dashCalendario.innerHTML = `
            <li><span style="color: #ffc107;">12 Jun</span> - Pago PreviRed</li>
            <li><span style="color: #4ade80;">20 Jun</span> - Declaración F29</li>
            <li><span style="color: #aaa;">30 Jun</span> - Cierre Mes Contable</li>
        `;
    }
});


async function loadLiquidaciones() {
    const tbody = document.getElementById('table-rem-body');
    if(!tbody) return;

    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px;">Cargando liquidaciones...</td></tr>';
    const rut = getLoggedRut();

    try {
        const response = await fetch('/api/remuneraciones/lista-liquidaciones', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ clienteId: rut })
        });
        const result = await response.json();

        if (result.success && result.data && result.data.length > 0) {
            tbody.innerHTML = '';
            
            // Fix table header if needed
            const thead = tbody.parentElement.querySelector('thead tr');
            if (thead && thead.children.length === 3) {
                const th = document.createElement('th');
                th.innerText = "ACCIÓN";
                thead.appendChild(th);
            }

            result.data.forEach(row => {
                const tr = document.createElement('tr');
                tr.innerHTML = `
                    <td>
                        <div style="font-weight: 500;">${row.NOMBRE_TRABAJADOR || '-'}</div>
                        <div style="font-size: 11px; color: #888;">Periodo: ${row.periodo || row.MES_AO || '-'}</div>
                    </td>
                    <td style="font-weight: 500;">$${Number(row.LIQUIDO_A_PAGAR || 0).toLocaleString('es-CL')}</td>
                    <td><span class="badge badge-success">Generada</span></td>
                    <td>
                        <button class="btn-primary" style="padding: 5px 10px; font-size: 12px; background: transparent; border: 1px solid #02ba9c; color: #02ba9c;" onclick="descargarPDF('${row.urlPDF}')">
                            <i class="fas fa-download"></i> Descargar
                        </button>
                    </td>
                `;
                tbody.appendChild(tr);
            });
        } else {
            tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px;">No hay liquidaciones generadas para este período.</td></tr>';
        }
    } catch (error) {
        console.error("Error al cargar liquidaciones:", error);
        tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px; color: #ff6b6b;">Error de conexión con el servidor.</td></tr>';
    }
}


window.descargarPDF = async function(filePath) {
    if (!filePath || filePath === 'undefined') {
        alert("El archivo PDF no está disponible.");
        return;
    }
    
    try {
        const response = await fetch('/api/remuneraciones/descargar-pdf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filePath })
        });
        
        const result = await response.json();
        
        if (result.success && result.url) {
            window.open(result.url, '_blank');
        } else {
            alert("Error al obtener el enlace de descarga: " + (result.error || "Desconocido"));
        }
    } catch (e) {
        alert("Error de conexión al servidor.");
    }
}

// MÓDULO DE SUBIDA DE DOCUMENTOS (CLIENTE)
// ==========================================
let currentFileToUpload = null;

window.handleFileSelect = function(event) {
    const file = event.target.files[0];
    const display = document.getElementById('file-name-display');
    const btn = document.getElementById('btn-upload-doc');
    
    if (file) {
        if (file.size > 10 * 1024 * 1024) {
            alert("El archivo excede el límite de 10MB");
            event.target.value = '';
            currentFileToUpload = null;
            display.innerText = "Ningún archivo seleccionado (Max 10MB)";
            btn.style.display = 'none';
            return;
        }
        currentFileToUpload = file;
        display.innerText = file.name;
        btn.style.display = 'inline-block';
    } else {
        currentFileToUpload = null;
        display.innerText = "Ningún archivo seleccionado (Max 10MB)";
        btn.style.display = 'none';
    }
}

window.uploadClientDocument = async function() {
    if (!currentFileToUpload) return;
    
    const btn = document.getElementById('btn-upload-doc');
    const display = document.getElementById('file-name-display');
    const fileInput = document.getElementById('client-doc-upload');
    
    btn.disabled = true;
    btn.innerText = "Subiendo...";
    
    try {
        // Convert file to Base64
        const reader = new FileReader();
        reader.readAsDataURL(currentFileToUpload);
        
        reader.onload = async function() {
            const base64 = reader.result;
            
            const payload = {
                fileBase64: base64,
                filename: currentFileToUpload.name,
                mimeType: currentFileToUpload.type
            };
            
            const token = await auth.currentUser.getIdToken();
            const response = await fetch('http://localhost:3000/api/documentos/upload', {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${token}`
                },
                body: JSON.stringify(payload)
            });
            
            const result = await response.json();
            if (result.success) {
                alert("✅ Documento subido con éxito y enviado al contador.");
                // Reset form
                currentFileToUpload = null;
                fileInput.value = '';
                display.innerText = "Ningún archivo seleccionado (Max 10MB)";
                btn.style.display = 'none';
                btn.disabled = false;
                btn.innerText = "Subir Archivo";
                
                // Recargar tabla de documentos
                if (typeof loadMisDocumentos === 'function') {
                    loadMisDocumentos();
                }
            } else {
                alert("Error al subir documento: " + (result.error || "Desconocido"));
                btn.disabled = false;
                btn.innerText = "Subir Archivo";
            }
        };
        
        reader.onerror = function() {
            alert("Error al leer el archivo localmente.");
            btn.disabled = false;
            btn.innerText = "Subir Archivo";
        };
        
    } catch (e) {
        console.error(e);
        alert("Error de conexión al subir.");
        btn.disabled = false;
        btn.innerText = "Subir Archivo";
    }
}

window.loadMisDocumentos = async function() {
    const tbody = document.getElementById('mis-documentos-body');
    if (!tbody) return;
    
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">Cargando tus documentos...</td></tr>';
    
    try {
        const token = await auth.currentUser.getIdToken();
        const response = await fetch('http://localhost:3000/api/mis-documentos', {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const result = await response.json();
        
        if (result.success) {
            tbody.innerHTML = '';
            if (result.data.length === 0) {
                tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px;">No hay documentos subidos aún.</td></tr>';
                return;
            }
            
            result.data.forEach(doc => {
                const tr = document.createElement('tr');
                tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';
                
                const f = doc.fechaSubida ? new Date(doc.fechaSubida).toLocaleDateString() : '-';
                const subidoPor = doc.subidoPor === 'contador' ? '<span style="color:#4ade80; font-weight:600;"><i class="fas fa-user-tie"></i> Contador</span>' : '<span style="color:#aaa;"><i class="fas fa-user"></i> Tú</span>';
                
                tr.innerHTML = `
                    <td style="padding: 15px;">
                        <div style="display:flex; align-items:center; gap:10px;">
                            <i class="fas fa-file-pdf" style="color: #e74c3c; font-size: 20px;"></i>
                            <div>
                                <div style="font-weight: 500;">${doc.nombre || 'Documento'}</div>
                                <div style="font-size: 11px; color: #888;">ID: ${doc.id.substring(0,6)}</div>
                            </div>
                        </div>
                    </td>
                    <td style="padding: 15px;">${subidoPor}</td>
                    <td style="padding: 15px; color: #bbb;">${f}</td>
                    <td style="padding: 15px;">
                        <span style="background: rgba(255,255,255,0.1); padding: 4px 8px; border-radius: 4px; font-size: 12px; color: #fff;">
                            ${doc.estado || 'Recibido'}
                        </span>
                    </td>
                    <td style="padding: 15px;">
                        <button onclick="viewClientDocument('${doc.id}')" style="background: var(--color-primary); color: white; border: none; padding: 6px 12px; border-radius: 6px; cursor: pointer;">
                            <i class="fas fa-eye"></i> Ver
                        </button>
                    </td>
                `;
                tbody.appendChild(tr);
            });
        } else {
            tbody.innerHTML = `<tr><td colspan="5" style="text-align:center; padding: 20px; color: #ff6b6b;">Error: ${result.error}</td></tr>`;
        }
    } catch (e) {
        console.error("Error al cargar documentos:", e);
        tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding: 20px; color: #ff6b6b;">Error de conexión.</td></tr>';
    }
};

window.viewClientDocument = async function(documentoId) {
    if (!documentoId) {
        alert("ID de documento inválido.");
        return;
    }
    
    try {
        const token = await auth.currentUser.getIdToken();
        // Mostrar un pequeño indicador de carga si se desea (opcional)
        
        const response = await fetch(`http://localhost:3000/api/documentos/ver/${documentoId}`, {
            method: 'GET',
            headers: { 
                'Authorization': `Bearer ${token}` 
            }
        });
        
        if (!response.ok) {
            let errorMsg = "Error al abrir documento";
            try {
                const errData = await response.json();
                errorMsg = errData.error || errorMsg;
            } catch (e) {}
            alert("Error: " + errorMsg);
            return;
        }
        
        // Convertir la respuesta a un Blob (archivo binario)
        const blob = await response.blob();
        
        // Crear una URL local temporal para ese Blob
        const blobUrl = URL.createObjectURL(blob);
        
        // Abrir en nueva pestaña
        window.open(blobUrl, '_blank');
        
        // Nota: El blobUrl permanece en memoria. Idealmente, la nueva pestaña lo libera al cerrarse, 
        // o podríamos usar URL.revokeObjectURL(blobUrl) después de un tiempo si fuera descarga directa.
    } catch (e) {
        console.error("Error al solicitar el documento:", e);
        alert("Error de conexión al intentar ver el documento.");
    }
};
