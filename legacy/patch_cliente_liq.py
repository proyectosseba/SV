import re
import os

with open('js/cliente.js', 'r', encoding='utf-8') as f:
    content = f.read()

new_logic = """
async function loadLiquidaciones() {
    const tbody = document.getElementById('table-rem-body');
    if(!tbody) return;

    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center; padding: 20px;">Cargando liquidaciones...</td></tr>';
    const rut = getLoggedRut();

    try {
        const response = await fetch('/api/remuneraciones/lista-liquidaciones', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rutCliente: rut })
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
                        <div style="font-size: 11px; color: #888;">Periodo: ${row.periodo || row.MES_AÑO || '-'}</div>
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
"""

pattern = re.compile(r'async function loadLiquidaciones\(\) \{[\s\S]*?\}\n', re.MULTILINE)
if pattern.search(content):
    content = pattern.sub(new_logic, content)
else:
    content += "\n" + new_logic

with open('js/cliente.js', 'w', encoding='utf-8') as f:
    f.write(content)

print("cliente.js patched for liquidaciones download")
