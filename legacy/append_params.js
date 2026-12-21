
// ==========================================
// PARAMETROS LEGALES (REMUNERACIONES)
// ==========================================

const DEFAULT_PARAMETROS = {
    tasasAFP: {
        Capital: 11.44, Cuprum: 11.44, Habitat: 11.27,
        Modelo: 10.58, PlanVital: 11.16, ProVida: 11.45, Uno: 10.49
    },
    topeImponibleUF: 87.8,
    tasaSalud: 7,
    tasaCesantiaIndefinido: 0.6,
    tasaCesantiaPlazoFijo: 3,
    tablaImpuestoUnico: [
        { "desdeUTM": 0, "hastaUTM": 13.5, "factor": 0, "rebajaUTM": 0 },
        { "desdeUTM": 13.5, "hastaUTM": 30, "factor": 0.04, "rebajaUTM": 0.54 },
        { "desdeUTM": 30, "hastaUTM": 50, "factor": 0.08, "rebajaUTM": 1.74 },
        { "desdeUTM": 50, "hastaUTM": 70, "factor": 0.135, "rebajaUTM": 4.49 },
        { "desdeUTM": 70, "hastaUTM": 90, "factor": 0.23, "rebajaUTM": 11.14 },
        { "desdeUTM": 90, "hastaUTM": 120, "factor": 0.304, "rebajaUTM": 17.80 },
        { "desdeUTM": 120, "hastaUTM": 150, "factor": 0.35, "rebajaUTM": 23.32 },
        { "desdeUTM": 150, "hastaUTM": null, "factor": 0.40, "rebajaUTM": 30.82 }
    ]
};

function renderTablaImpuestoUnico(tramos) {
    const tbody = document.getElementById('table-impuesto-body');
    if (!tbody) return;
    tbody.innerHTML = '';
    tramos.forEach(tramo => {
        const tr = document.createElement('tr');
        tr.innerHTML = `
            <td><input type="number" step="0.01" class="form-input tramo-desde" value="${tramo.desdeUTM}" style="width: 80px;"></td>
            <td><input type="number" step="0.01" class="form-input tramo-hasta" value="${tramo.hastaUTM !== null ? tramo.hastaUTM : ''}" placeholder="Sin límite" style="width: 80px;"></td>
            <td><input type="number" step="0.001" class="form-input tramo-factor" value="${tramo.factor}" style="width: 80px;"></td>
            <td><input type="number" step="0.01" class="form-input tramo-rebaja" value="${tramo.rebajaUTM}" style="width: 80px;"></td>
            <td><button class="btn-danger" style="padding: 4px 8px; font-size: 12px;" onclick="this.closest('tr').remove()"><i class="fas fa-trash"></i></button></td>
        `;
        tbody.appendChild(tr);
    });
}

function addTramoImpuesto() {
    const tbody = document.getElementById('table-impuesto-body');
    if (!tbody) return;
    const tr = document.createElement('tr');
    tr.innerHTML = `
        <td><input type="number" step="0.01" class="form-input tramo-desde" value="0" style="width: 80px;"></td>
        <td><input type="number" step="0.01" class="form-input tramo-hasta" placeholder="Sin límite" style="width: 80px;"></td>
        <td><input type="number" step="0.001" class="form-input tramo-factor" value="0" style="width: 80px;"></td>
        <td><input type="number" step="0.01" class="form-input tramo-rebaja" value="0" style="width: 80px;"></td>
        <td><button class="btn-danger" style="padding: 4px 8px; font-size: 12px;" onclick="this.closest('tr').remove()"><i class="fas fa-trash"></i></button></td>
    `;
    tbody.appendChild(tr);
}

async function loadParametrosLegales() {
    const anio = document.getElementById('config-anio') ? document.getElementById('config-anio').value : new Date().getFullYear().toString();
    try {
        const doc = await db.collection('parametrosLegales').doc(anio).get();
        let data = doc.exists ? doc.data() : DEFAULT_PARAMETROS;

        // Rellenar formulario
        const setVal = (id, val) => { if(document.getElementById(id)) document.getElementById(id).value = val; };
        
        setVal('afp-Capital', data.tasasAFP?.Capital || DEFAULT_PARAMETROS.tasasAFP.Capital);
        setVal('afp-Cuprum', data.tasasAFP?.Cuprum || DEFAULT_PARAMETROS.tasasAFP.Cuprum);
        setVal('afp-Habitat', data.tasasAFP?.Habitat || DEFAULT_PARAMETROS.tasasAFP.Habitat);
        setVal('afp-Modelo', data.tasasAFP?.Modelo || DEFAULT_PARAMETROS.tasasAFP.Modelo);
        setVal('afp-PlanVital', data.tasasAFP?.PlanVital || DEFAULT_PARAMETROS.tasasAFP.PlanVital);
        setVal('afp-ProVida', data.tasasAFP?.ProVida || DEFAULT_PARAMETROS.tasasAFP.ProVida);
        setVal('afp-Uno', data.tasasAFP?.Uno || DEFAULT_PARAMETROS.tasasAFP.Uno);

        setVal('param-topeImponibleUF', data.topeImponibleUF || DEFAULT_PARAMETROS.topeImponibleUF);
        setVal('param-tasaSalud', data.tasaSalud || DEFAULT_PARAMETROS.tasaSalud);
        setVal('param-cesantiaIndefinido', data.tasaCesantiaIndefinido || DEFAULT_PARAMETROS.tasaCesantiaIndefinido);
        setVal('param-cesantiaFijo', data.tasaCesantiaPlazoFijo || DEFAULT_PARAMETROS.tasaCesantiaPlazoFijo);

        const tramos = data.tablaImpuestoUnico || DEFAULT_PARAMETROS.tablaImpuestoUnico;
        renderTablaImpuestoUnico(tramos);

    } catch(err) {
        console.error("Error cargando parámetros:", err);
        alert("Hubo un error cargando los parámetros legales.");
    }
}

async function saveParametrosLegales() {
    const anio = document.getElementById('config-anio') ? document.getElementById('config-anio').value : new Date().getFullYear().toString();
    
    // Parsear tabla de impuesto
    const tbody = document.getElementById('table-impuesto-body');
    const trs = tbody.querySelectorAll('tr');
    const tramos = [];
    
    for (let i = 0; i < trs.length; i++) {
        const tr = trs[i];
        const desde = parseFloat(tr.querySelector('.tramo-desde').value) || 0;
        const hastaVal = tr.querySelector('.tramo-hasta').value;
        const hasta = hastaVal.trim() === '' ? null : parseFloat(hastaVal);
        const factor = parseFloat(tr.querySelector('.tramo-factor').value) || 0;
        const rebaja = parseFloat(tr.querySelector('.tramo-rebaja').value) || 0;
        
        tramos.push({
            desdeUTM: desde,
            hastaUTM: hasta,
            factor: factor,
            rebajaUTM: rebaja
        });
    }

    // Validar tabla
    for (let i = 0; i < tramos.length; i++) {
        if (i < tramos.length - 1) {
            const currentHasta = tramos[i].hastaUTM;
            const nextDesde = tramos[i+1].desdeUTM;
            if (currentHasta === null) {
                alert(`Error en el tramo ${i+1}: No puede tener "hasta" vacío si no es el último tramo.`);
                return;
            }
            if (currentHasta !== nextDesde) {
                alert(`Error de continuidad entre tramos: El tramo ${i+1} termina en ${currentHasta} pero el tramo ${i+2} empieza en ${nextDesde}. Deben coincidir exactamente para no dejar huecos.`);
                return;
            }
        }
    }

    try {
        const getVal = (id) => document.getElementById(id) ? Number(document.getElementById(id).value) : 0;
        
        const payload = {
            tasasAFP: {
                Capital: getVal('afp-Capital'),
                Cuprum: getVal('afp-Cuprum'),
                Habitat: getVal('afp-Habitat'),
                Modelo: getVal('afp-Modelo'),
                PlanVital: getVal('afp-PlanVital'),
                ProVida: getVal('afp-ProVida'),
                Uno: getVal('afp-Uno')
            },
            topeImponibleUF: getVal('param-topeImponibleUF'),
            tasaSalud: getVal('param-tasaSalud'),
            tasaCesantiaIndefinido: getVal('param-cesantiaIndefinido'),
            tasaCesantiaPlazoFijo: getVal('param-cesantiaFijo'),
            tablaImpuestoUnico: tramos,
            updatedAt: firebase.firestore.FieldValue.serverTimestamp()
        };

        await db.collection('parametrosLegales').doc(anio).set(payload, { merge: true });
        alert(`Parámetros legales para el año ${anio} guardados exitosamente.`);
    } catch(err) {
        console.error("Error guardando parámetros:", err);
        alert("No se pudo guardar la configuración.");
    }
}

// Ensure the functions are attached to the window so they can be called by HTML onclick handlers
window.addTramoImpuesto = addTramoImpuesto;
window.saveParametrosLegales = saveParametrosLegales;
window.loadParametrosLegales = loadParametrosLegales;

// Hookear a switchView o click para que cargue cuando se abra configuracion
document.addEventListener('click', (e) => {
    const target = e.target.closest('[data-view]');
    if (target) {
        const viewId = target.getAttribute('data-view');
        if (viewId === 'view-configuracion') {
            loadParametrosLegales();
        }
    }
});
