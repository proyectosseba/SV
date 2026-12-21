});

// ==========================================
// PARÁMETROS LEGALES (REMUNERACIONES)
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
        { "desdeUTM": 13.5, "hastaUTM": 30, "factor": 0.04, "rebajaUTM": 0.54 }
    ]
};

async function loadParametrosLegales() {
    const anio = document.getElementById('config-anio').value;
    try {
        const doc = await db.collection('parametrosLegales').doc(anio).get();
        let data = doc.exists ? doc.data() : DEFAULT_PARAMETROS;

        // Rellenar formulario
        document.getElementById('afp-Capital').value = data.tasasAFP?.Capital || DEFAULT_PARAMETROS.tasasAFP.Capital;
        document.getElementById('afp-Cuprum').value = data.tasasAFP?.Cuprum || DEFAULT_PARAMETROS.tasasAFP.Cuprum;
        document.getElementById('afp-Habitat').value = data.tasasAFP?.Habitat || DEFAULT_PARAMETROS.tasasAFP.Habitat;
        document.getElementById('afp-Modelo').value = data.tasasAFP?.Modelo || DEFAULT_PARAMETROS.tasasAFP.Modelo;
        document.getElementById('afp-PlanVital').value = data.tasasAFP?.PlanVital || DEFAULT_PARAMETROS.tasasAFP.PlanVital;
        document.getElementById('afp-ProVida').value = data.tasasAFP?.ProVida || DEFAULT_PARAMETROS.tasasAFP.ProVida;
        document.getElementById('afp-Uno').value = data.tasasAFP?.Uno || DEFAULT_PARAMETROS.tasasAFP.Uno;

        document.getElementById('param-topeImponibleUF').value = data.topeImponibleUF || DEFAULT_PARAMETROS.topeImponibleUF;
        document.getElementById('param-tasaSalud').value = data.tasaSalud || DEFAULT_PARAMETROS.tasaSalud;
        document.getElementById('param-cesantiaIndefinido').value = data.tasaCesantiaIndefinido || DEFAULT_PARAMETROS.tasaCesantiaIndefinido;
        document.getElementById('param-cesantiaFijo').value = data.tasaCesantiaPlazoFijo || DEFAULT_PARAMETROS.tasaCesantiaPlazoFijo;

        document.getElementById('param-tablaImpuesto').value = JSON.stringify(data.tablaImpuestoUnico || DEFAULT_PARAMETROS.tablaImpuestoUnico, null, 2);

    } catch(err) {
        console.error("Error cargando parámetros:", err);
        alert("Hubo un error cargando los parámetros legales.");
    }
}

async function saveParametrosLegales() {
    const anio = document.getElementById('config-anio').value;
    try {
        let tablaParsed;
        try {
            tablaParsed = JSON.parse(document.getElementById('param-tablaImpuesto').value);
        } catch(e) {
            alert("Error de sintaxis en la Tabla de Impuesto Único. Verifica el JSON.");
            return;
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