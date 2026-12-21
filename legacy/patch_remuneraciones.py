import os

with open('js/admin.js', 'r', encoding='utf-8') as f:
    content = f.read()

new_logic = """
async function loadAdminRemuneraciones() {
    const tbody = document.getElementById('table-admin-rem-body');
    if (!tbody) return;

    tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 20px;">⏳ Obteniendo trabajadores...</td></tr>`;

    try {
        const response = await fetch('/api/get-trabajadores');
        const result = await response.json();

        if (!result.success || !result.data || result.data.length === 0) {
            tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 20px; color: #ffc107;">No hay trabajadores registrados.</td></tr>`;
            return;
        }

        window.adminTrabajadores = result.data; // cache for modal

        tbody.innerHTML = '';
        result.data.forEach((row, idx) => {
            const tr = document.createElement('tr');
            tr.innerHTML = `
                <td>${row.RUT_EMPRESA || '-'}</td>
                <td>${row.RUT_TRABAJADOR || '-'}</td>
                <td>${row.NOMBRES} ${row.APELLIDO_PATERNO}</td>
                <td>${row.SUELDO_BASE ? '$' + Number(row.SUELDO_BASE).toLocaleString('es-CL') : '-'}</td>
                <td>${row.TIPO_CONTRATO || '-'}</td>
                <td>
                    <button class="btn-primary" style="padding: 5px 10px; font-size: 12px; border-radius: 6px;" onclick="openVariablesModal(${idx})">
                        Procesar Mes Actual
                    </button>
                </td>
            `;
            tbody.appendChild(tr);
        });

    } catch (error) {
        console.error(error);
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding: 20px; color: #ff6b6b;">Error de conexión con el servidor.</td></tr>`;
    }
}

function openVariablesModal(idx) {
    if (!window.adminTrabajadores || !window.adminTrabajadores[idx]) return;
    const trabajador = window.adminTrabajadores[idx];
    
    // Fill hidden fields
    document.getElementById('var-trabajador-id').value = idx;
    document.getElementById('var-trabajador-rut').value = trabajador.RUT_TRABAJADOR;
    document.getElementById('var-cliente-rut').value = trabajador.RUT_EMPRESA;
    
    // Use current month-year for default period
    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const yyyy = now.getFullYear();
    document.getElementById('var-periodo').value = `${yyyy}-${mm}`;
    
    // Fill visible fields
    document.getElementById('var-trabajador-nombre').value = `${trabajador.NOMBRES} ${trabajador.APELLIDO_PATERNO}`;
    
    // Reset defaults
    document.getElementById('var-dias').value = 30;
    document.getElementById('var-he').value = 0;
    document.getElementById('var-bonos').value = 0;
    document.getElementById('var-anticipos').value = 0;
    document.getElementById('var-licencia').value = "NO";
    
    document.getElementById('modal-variables-nomina').style.display = 'flex';
}

window.currentPreviewData = null;

async function previewNomina() {
    const btn = event.target;
    const originalText = btn.innerText;
    btn.disabled = true;
    btn.innerText = "Calculando...";

    const idx = document.getElementById('var-trabajador-id').value;
    const trabajador = window.adminTrabajadores[idx];
    const variables = {
        RUT_EMPRESA: trabajador.RUT_EMPRESA,
        RUT_TRABAJADOR: trabajador.RUT_TRABAJADOR,
        MES_AÑO: document.getElementById('var-periodo').value,
        DIAS_AUSENTES: 30 - Number(document.getElementById('var-dias').value),
        HORAS_EXTRAS: Number(document.getElementById('var-he').value),
        BONOS: Number(document.getElementById('var-bonos').value),
        ANTICIPOS: Number(document.getElementById('var-anticipos').value),
        LICENCIA: document.getElementById('var-licencia').value
    };

    try {
        const response = await fetch('/api/remuneraciones/preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ 
                trabajador, 
                variables, 
                periodo: variables.MES_AÑO 
            })
        });
        
        const result = await response.json();
        
        if (result.success && result.liquidacion) {
            window.currentPreviewData = {
                rutCliente: trabajador.RUT_EMPRESA,
                trabajadorId: trabajador.RUT_TRABAJADOR,
                periodo: variables.MES_AÑO,
                liquidacion: result.liquidacion,
                parametrosUsados: result.parametrosUsados
            };
            
            // Generate HTML preview
            const liq = result.liquidacion;
            const html = `
                <div style="background: #111; padding: 15px; border-radius: 8px; border: 1px solid #333;">
                    <div style="display: flex; justify-content: space-between; border-bottom: 1px solid #333; padding-bottom: 10px; margin-bottom: 10px;">
                        <div>
                            <div style="color: #888; font-size: 12px;">Trabajador</div>
                            <div style="font-weight: bold;">${liq.NOMBRE_TRABAJADOR}</div>
                        </div>
                        <div style="text-align: right;">
                            <div style="color: #888; font-size: 12px;">RUT</div>
                            <div>${liq.RUT_TRABAJADOR}</div>
                        </div>
                    </div>
                    
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 15px; margin-bottom: 15px;">
                        <div>
                            <div style="color: #27ae60; font-size: 14px; font-weight: bold; margin-bottom: 5px;">Haberes</div>
                            <div style="display: flex; justify-content: space-between; font-size: 13px;"><span>Sueldo Base:</span> <span>$${Number(liq.SUELDO_BASE).toLocaleString('es-CL')}</span></div>
                            <div style="display: flex; justify-content: space-between; font-size: 13px;"><span>Horas Extras:</span> <span>$${Number(liq.HORAS_EXTRAS).toLocaleString('es-CL')}</span></div>
                            <div style="display: flex; justify-content: space-between; font-size: 13px;"><span>Bonos:</span> <span>$${Number(liq.BONOS).toLocaleString('es-CL')}</span></div>
                            <div style="display: flex; justify-content: space-between; font-size: 13px; font-weight: bold; color: #fff; margin-top: 5px;"><span>Imponible:</span> <span>$${Number(liq.SUELDO_IMPONIBLE).toLocaleString('es-CL')}</span></div>
                        </div>
                        <div>
                            <div style="color: #e74c3c; font-size: 14px; font-weight: bold; margin-bottom: 5px;">Descuentos</div>
                            <div style="display: flex; justify-content: space-between; font-size: 13px;"><span>AFP (${liq.AFP}):</span> <span>$${Number(liq.DESC_AFP).toLocaleString('es-CL')}</span></div>
                            <div style="display: flex; justify-content: space-between; font-size: 13px;"><span>Salud:</span> <span>$${Number(liq.DESC_SALUD).toLocaleString('es-CL')}</span></div>
                            <div style="display: flex; justify-content: space-between; font-size: 13px;"><span>Cesantía:</span> <span>$${Number(liq.DESC_CESANTIA).toLocaleString('es-CL')}</span></div>
                            <div style="display: flex; justify-content: space-between; font-size: 13px;"><span>Impuesto Único:</span> <span>$${Number(liq.IMPUESTO_UNICO).toLocaleString('es-CL')}</span></div>
                            <div style="display: flex; justify-content: space-between; font-size: 13px;"><span>Anticipos:</span> <span>$${Number(liq.ANTICIPOS).toLocaleString('es-CL')}</span></div>
                        </div>
                    </div>
                    
                    <div style="background: #222; padding: 15px; border-radius: 8px; display: flex; justify-content: space-between; align-items: center; border: 1px solid #02ba9c;">
                        <span style="font-weight: bold; font-size: 16px;">Líquido a Pagar</span>
                        <span style="font-weight: bold; font-size: 20px; color: #02ba9c;">$${Number(liq.LIQUIDO_A_PAGAR).toLocaleString('es-CL')}</span>
                    </div>
                </div>
            `;
            
            document.getElementById('preview-nomina-content').innerHTML = html;
            document.getElementById('modal-variables-nomina').style.display = 'none';
            document.getElementById('modal-preview-nomina').style.display = 'flex';
        } else {
            alert("Error en el cálculo: " + (result.error || "Desconocido"));
        }
    } catch (e) {
        alert("Error de conexión al servidor.");
    } finally {
        btn.disabled = false;
        btn.innerText = originalText;
    }
}

async function generarYGuardarNomina() {
    if (!window.currentPreviewData) return;
    
    const btn = event.target;
    const originalText = btn.innerText;
    btn.disabled = true;
    btn.innerText = "Guardando...";
    
    try {
        const response = await fetch('/api/remuneraciones/generar-pdf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(window.currentPreviewData)
        });
        
        const result = await response.json();
        
        if (result.success) {
            alert("✅ Liquidación generada y guardada correctamente.");
            document.getElementById('modal-preview-nomina').style.display = 'none';
        } else {
            alert("Error al guardar: " + (result.error || "Desconocido"));
        }
    } catch(e) {
        alert("Error de conexión al servidor.");
    } finally {
        btn.disabled = false;
        btn.innerText = originalText;
    }
}
"""

import re

# We will replace the loadAdminRemuneraciones and executeNomina blocks entirely.
# Finding the block
pattern = re.compile(r'async function loadAdminRemuneraciones\(\) \{[\s\S]*?async function executeNomina\(\) \{[\s\S]*?\}', re.MULTILINE)
if pattern.search(content):
    content = pattern.sub(new_logic, content)
else:
    # If not found by regex, append it (but it should be found)
    content += "\n" + new_logic

with open('js/admin.js', 'w', encoding='utf-8') as f:
    f.write(content)

print("admin.js patched with Remuneraciones logic")
