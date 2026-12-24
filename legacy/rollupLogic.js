const admin = require('firebase-admin');
const { FieldValue } = require('firebase-admin/firestore');

function getDiasAntiguedad(fechaISO, asOfDate = new Date()) {
    const fechaDoc = new Date(fechaISO);
    const fechaReferencia = new Date(asOfDate);
    if (!Number.isFinite(fechaDoc.getTime()) || !Number.isFinite(fechaReferencia.getTime())) return null;

    const diaDoc = Date.UTC(fechaDoc.getUTCFullYear(), fechaDoc.getUTCMonth(), fechaDoc.getUTCDate());
    const diaReferencia = Date.UTC(fechaReferencia.getUTCFullYear(), fechaReferencia.getUTCMonth(), fechaReferencia.getUTCDate());
    return Math.floor((diaReferencia - diaDoc) / (1000 * 60 * 60 * 24));
}

function periodoActual(fecha = new Date()) {
    const referencia = new Date(fecha);
    if (!Number.isFinite(referencia.getTime())) throw new Error('La fecha de referencia no es válida.');
    return `${referencia.getUTCFullYear()}-${String(referencia.getUTCMonth() + 1).padStart(2, '0')}`;
}

function fechaVencimientoDelMes(fecha, dia) {
    const referencia = new Date(fecha);
    if (!Number.isFinite(referencia.getTime())) throw new Error('La fecha de referencia no es válida.');
    return new Date(Date.UTC(
        referencia.getUTCFullYear(),
        referencia.getUTCMonth(),
        dia,
        23,
        59,
        59
    )).toISOString();
}

/**
 * Función pura que recalcula el resumen de alertas para un cliente específico.
 * Simula el comportamiento de una Cloud Function onWrite.
 */
async function recalcularResumen(db, clienteId, asOfDate = new Date()) {
    const fechaReferencia = new Date(asOfDate);
    if (!Number.isFinite(fechaReferencia.getTime())) throw new Error('La fecha de referencia no es válida.');
    let alertas = {
        tesoreria: 0,
        impuestos: 0,
        remuneraciones: 0,
        documentos: 0,
        honorarios: 0
    };

    let hasMovementsThisMonth = false;

    // 1. Tesorería: movimientos sin conciliar con >= 5 días
    const movsSnapshot = await db.collection(`clientes/${clienteId}/movimientos`).get();
    movsSnapshot.forEach(doc => {
        const mov = doc.data();
        const dias = getDiasAntiguedad(mov.fecha, fechaReferencia);
        if (dias !== null && dias >= 0 && dias <= 30) hasMovementsThisMonth = true;

        if (mov.conciliado === false && dias !== null && dias >= 5) {
            alertas.tesoreria++;
        }
    });

    // 2. Impuestos: F29 vencidos y pendientes
    const f29Snapshot = await db.collection(`clientes/${clienteId}/f29`).get();
    f29Snapshot.forEach(doc => {
        const f29 = doc.data();
        const vencimiento = new Date(f29.fechaVencimiento);
        if (f29.estado === 'pendiente' && Number.isFinite(vencimiento.getTime()) && vencimiento < fechaReferencia) {
            alertas.impuestos++;
        }
    });

    // 3. Remuneraciones: Liquidaciones pendientes
    const liqSnapshot = await db.collection(`clientes/${clienteId}/liquidaciones`).get();
    liqSnapshot.forEach(doc => {
        const liq = doc.data();
        if (liq.estado === 'pendiente') {
            alertas.remuneraciones++;
        }
    });

    // 4. Documentos: Sin clasificar >= 3 días
    const docsSnapshot = await db.collection(`clientes/${clienteId}/documentos`).get();
    docsSnapshot.forEach(doc => {
        const d = doc.data();
        const dias = getDiasAntiguedad(d.fechaSubida, fechaReferencia);
        if (d.estado === 'sin_clasificar' && dias !== null && dias >= 3) {
            alertas.documentos++;
        }
    });

    // 5. Honorarios: Atrasados
    const honSnapshot = await db.collection(`clientes/${clienteId}/honorarios`).get();
    honSnapshot.forEach(doc => {
        const h = doc.data();
        if (h.estado === 'atrasado') {
            alertas.honorarios++;
        }
    });

    const totalAlertas = alertas.tesoreria + alertas.impuestos + alertas.remuneraciones + alertas.documentos + alertas.honorarios;
    
    let estadoGeneral = "sin_movimientos";
    if (totalAlertas >= 1) {
        estadoGeneral = "requiere_accion";
    } else if (hasMovementsThisMonth) {
        estadoGeneral = "al_dia";
    }

    const resumenAlertas = {
        tesoreria: alertas.tesoreria,
        impuestos: alertas.impuestos,
        remuneraciones: alertas.remuneraciones,
        documentos: alertas.documentos,
        honorarios: alertas.honorarios,
        estadoGeneral: estadoGeneral,
        ultimaActualizacion: FieldValue.serverTimestamp()
    };

    // Actualizar documento del cliente
    await db.collection('clientes').doc(clienteId).update({
        resumenAlertas: resumenAlertas
    });

    // Calcular severidad dinámica y poblar colección global 'alertas'
    let tiposActivos = 0;
    if (alertas.tesoreria > 0) tiposActivos++;
    if (alertas.impuestos > 0) tiposActivos++;
    if (alertas.remuneraciones > 0) tiposActivos++;
    if (alertas.documentos > 0) tiposActivos++;
    if (alertas.honorarios > 0) tiposActivos++;

    const severidadGlobal = tiposActivos >= 2 ? 'alta' : 'media';
    const batch = db.batch();
    
    const clienteSnap = await db.collection('clientes').doc(clienteId).get();
    const clienteNombre = clienteSnap.exists ? (clienteSnap.data().razonSocial || clienteSnap.data().nombre || clienteId) : clienteId;

    const modulos = ['tesoreria', 'impuestos', 'remuneraciones', 'documentos', 'honorarios'];
    for (const modulo of modulos) {
        const docRef = db.collection('alertas').doc(`${clienteId}_${modulo}`);
        if (alertas[modulo] > 0) {
            batch.set(docRef, {
                clienteId: clienteId,
                clienteNombre: clienteNombre,
                tipo: modulo,
                severidad: severidadGlobal,
                mensaje: `Hay ${alertas[modulo]} alertas activas en ${modulo}`,
                fechaCreada: FieldValue.serverTimestamp(),
                leida: false,
                resuelta: false
            }, { merge: true });
        } else {
            // Si baja a 0, la marcamos como resuelta (o podríamos borrarla, según tu flujo, pero la marcamos resuelta)
            batch.set(docRef, {
                resuelta: true
            }, { merge: true });
        }
    }
    await batch.commit();

    console.log(`[Rollup] Resumen recalculado para ${clienteId}: ${totalAlertas} alertas activas.`);
    return resumenAlertas;
}

async function generarVencimientos(db, clienteId, clienteData, asOfDate = new Date()) {
    const referencia = new Date(asOfDate);
    if (!Number.isFinite(referencia.getTime())) throw new Error('La fecha de referencia no es válida.');
    const periodo = periodoActual(referencia);
    const batch = db.batch();
    
    // F29: día 12
    const clienteNombreRaw = clienteData.razonSocial || clienteData.razon_social || clienteData.nombre || clienteData.NOMBRE_EMPRESA || clienteData.nombre_empresa;
    const cName = clienteNombreRaw ? clienteNombreRaw : `Empresa Desconocida (RUT: ${clienteId})`;
    const f29Id = `${periodo}_f29`;
    const f29Ref = db.collection(`clientes/${clienteId}/vencimientos`).doc(f29Id);
    const f29Data = { tipo: "f29", fecha: fechaVencimientoDelMes(referencia, 12), estado: "pendiente", periodo };
    batch.set(f29Ref, f29Data, { merge: true });
    batch.set(db.collection('vencimientosGlobales').doc(`${clienteId}_${f29Id}`), {
        clienteId, clienteNombre: cName, ...f29Data
    }, { merge: true });

    // Cotizaciones: día 13 (si tiene trabajadores)
    if (clienteData.trabajadores === "Sí" || clienteData.trabajadores === true) {
        const cotizId = `${periodo}_cotiz`;
        const cotizRef = db.collection(`clientes/${clienteId}/vencimientos`).doc(cotizId);
        const cotizData = { tipo: "cotizaciones", fecha: fechaVencimientoDelMes(referencia, 13), estado: "pendiente", periodo };
        batch.set(cotizRef, cotizData, { merge: true });
        batch.set(db.collection('vencimientosGlobales').doc(`${clienteId}_${cotizId}`), {
            clienteId, clienteNombre: cName, ...cotizData
        }, { merge: true });
    }
    
    await batch.commit();
}

/**
 * Fetch a mindicador.cl y guardar en Firestore
 */
async function fetchAndStoreIndicadores(db) {
    try {
        console.log("[Cronjob] Obteniendo indicadores económicos de mindicador.cl...");
        const response = await fetch('https://mindicador.cl/api', { timeout: 10000 });
        if (!response.ok) throw new Error(`HTTP Error: ${response.status}`);
        const data = await response.json();
        
        const uf = data.uf.valor;
        const utm = data.utm.valor;
        const fechaConsulta = new Date();
        const fechaStr = fechaConsulta.toISOString().split('T')[0];
        
        const payload = {
            uf: uf,
            utm: utm,
            fechaConsulta: fechaConsulta
        };

        // Guardar histórico
        await db.collection('indicadoresEconomicos').doc(fechaStr).set(payload);
        // Guardar/Sobrescribir actual
        await db.collection('indicadoresEconomicos').doc('actual').set(payload);
        console.log(`[Cronjob] Indicadores actualizados exitosamente: UF=${uf}, UTM=${utm}`);
    } catch (err) {
        console.error("[Cronjob] Error al obtener mindicador.cl:", err);
        // Manejo de fallas: registrar en errorLogs y no sobrescribir 'actual'
        const fechaFallo = new Date().toISOString();
        await db.collection('errorLogs').add({
            fechaFallo: new Date(),
            servicio: "mindicador",
            mensaje: err.message,
            stack: err.stack
        }).catch(e => console.error("No se pudo guardar el error en errorLogs:", e));
    }
}

/**
 * Función que simula un Cronjob Diario (Pub/Sub)
 */
async function runDailyRollups(db, asOfDate = new Date()) {
    console.log("[Cronjob] Iniciando recalculo masivo de rollups y generación de vencimientos...");
    
    // Ejecutar obtención de UF y UTM al inicio del día
    await fetchAndStoreIndicadores(db);

    const clientesSnapshot = await db.collection('clientes').get();
    let promises = [];
    clientesSnapshot.forEach(doc => {
        const clienteData = doc.data();
        promises.push(
            generarVencimientos(db, doc.id, clienteData, asOfDate).then(() => recalcularResumen(db, doc.id, asOfDate))
        );
    });
    await Promise.all(promises);
    console.log("[Cronjob] Recalculo masivo y vencimientos finalizados.");
}

module.exports = {
    getDiasAntiguedad,
    periodoActual,
    fechaVencimientoDelMes,
    recalcularResumen,
    runDailyRollups
};
