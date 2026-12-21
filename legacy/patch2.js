        document.getElementById('param-topeImponibleUF').value = data.topeImponibleUF || DEFAULT_PARAMETROS.topeImponibleUF;
        document.getElementById('param-tasaSalud').value = data.tasaSalud || DEFAULT_PARAMETROS.tasaSalud;
        document.getElementById('param-cesantiaIndefinido').value = data.tasaCesantiaIndefinido || DEFAULT_PARAMETROS.tasaCesantiaIndefinido;
        document.getElementById('param-cesantiaFijo').value = data.tasaCesantiaPlazoFijo || DEFAULT_PARAMETROS.tasaCesantiaPlazoFijo;

        const tabla = data.tablaImpuestoUnico || DEFAULT_PARAMETROS.tablaImpuestoUnico;
        const tbody = document.getElementById('table-impuesto-body');
        tbody.innerHTML = '';
        tabla.forEach(tramo => {
            addTramoImpuesto(tramo.desdeUTM, tramo.hastaUTM, tramo.factor, tramo.rebajaUTM);
        });

    } catch(err) {
        console.error("Error cargando parámetros:", err);
        alert("Hubo un error cargando los parámetros legales.");
    }
}

function addTramoImpuesto(desde = 0, hasta = '', factor = 0, rebaja = 0) {
    const tbody = document.getElementById('table-impuesto-body');
    const tr = document.createElement('tr');
    tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';
    tr.innerHTML = `
        <td style="padding: 10px;"><input type="number" step="0.01" class="form-input" style="width: 80px;" value="${desde}"></td>
        <td style="padding: 10px;"><input type="number" step="0.01" class="form-input" style="width: 80px;" value="${hasta !== null ? hasta : ''}" placeholder="∞"></td>
        <td style="padding: 10px;"><input type="number" step="0.001" class="form-input" style="width: 80px;" value="${factor}"></td>
        <td style="padding: 10px;"><input type="number" step="0.01" class="form-input" style="width: 80px;" value="${rebaja}"></td>
        <td style="padding: 10px;">
            <button class="btn-secondary" onclick="this.closest('tr').remove()" style="background: transparent; border: 1px solid rgba(255,107,107,0.3); color: #ff6b6b; padding: 4px 8px; border-radius: 6px;"><i class="fas fa-trash"></i></button>
        </td>
    `;
    tbody.appendChild(tr);
}

async function saveParametrosLegales() {
    const anio = document.getElementById('config-anio').value;
    try {
        let tablaParsed = [];
        const rows = document.querySelectorAll('#table-impuesto-body tr');
        let previoHasta = null;

        for (let i = 0; i < rows.length; i++) {
            const inputs = rows[i].querySelectorAll('input');
            const desde = Number(inputs[0].value);
            const hastaVal = inputs[1].value;
            const factor = Number(inputs[2].value);
            const rebaja = Number(inputs[3].value);
            
            // Validación de huecos/superposición
            if (i > 0 && previoHasta !== null && desde !== previoHasta) {
                alert(`Error en el Tramo ${i+1}: El valor "Desde" (${desde}) debe ser exactamente igual al "Hasta" del tramo anterior (${previoHasta}).`);
                return;
            }
            
            const hasta = hastaVal.trim() === '' ? null : Number(hastaVal);
            previoHasta = hasta;

            if (hasta !== null && desde >= hasta) {
                alert(`Error en el Tramo ${i+1}: "Desde" (${desde}) debe ser menor que "Hasta" (${hasta}).`);
                return;
            }

            tablaParsed.push({
                desdeUTM: desde,
                hastaUTM: hasta,
                factor: factor,
                rebajaUTM: rebaja
            });
        }

        const payload = {
            tasasAFP: {
                Capital: Number(document.getElementById('afp-Capital').value),
                Cuprum: Number(document.getElementById('afp-Cuprum').value),
                Habitat: Number(document.getElementById('afp-Habitat').value),
                Modelo: Number(document.getElementById('afp-Modelo').value),
                PlanVital: Number(document.getElementById('afp-PlanVital').value),
                ProVida: Number(document.getElementById('afp-ProVida').value),
                Uno: Number(document.getElementById('afp-Uno').value)
            },
            topeImponibleUF: Number(document.getElementById('param-topeImponibleUF').value),
            tasaSalud: Number(document.getElementById('param-tasaSalud').value),
            tasaCesantiaIndefinido: Number(document.getElementById('param-cesantiaIndefinido').value),
            tasaCesantiaPlazoFijo: Number(document.getElementById('param-cesantiaFijo').value),
            tablaImpuestoUnico: tablaParsed,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        };

        await db.collection('parametrosLegales').doc(anio).set(payload, { merge: true });
        alert(`Parámetros legales para el año ${anio} guardados exitosamente.`);
    } catch(err) {
        console.error("Error guardando parámetros:", err);
        alert("No se pudo guardar la configuración.");
    }
}

// Hookear a switchView para que cargue cuando se abra
document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-view]');
    if (target) {
        const viewId = target.getAttribute('data-view');
        if (viewId === 'view-configuracion') loadParametrosLegales();
    }
});