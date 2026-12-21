const admin = require('firebase-admin');
const { FieldValue } = require('firebase-admin/firestore');

/**
 * Calcula la diferencia en días entre una fecha y hoy.
 */
function getDiasAntiguedad(fechaISO) {
    const hoy = new Date('2026-06-22T00:00:00Z'); // Forzamos fecha base para entorno de test 2026
    const fechaDoc = new Date(fechaISO);
    const diffTime = Math.abs(hoy - fechaDoc);
    return Math.floor(diffTime / (1000 * 60 * 60 * 24));
}

/**
 * Función pura que recalcula el resumen de alertas para un cliente específico.
 * Simula el comportamiento de una Cloud Function onWrite.
 */
async function recalcularResumen(db, clienteId) {
    let alertas = {
        tesoreria: 0,
        impuestos: 0,
        remuneraciones: 0,
        documentos: 0,
        honorarios: 0
    };

    const hoy = new Date('2026-06-22T00:00:00Z'); // Fecha base de test
    let hasMovementsThisMonth = false;

    // 1. Tesorería: movimientos sin conciliar con >= 5 días
    const movsSnapshot = await db.collection(`clientes/${clienteId}/movimientos`).get();
    movsSnapshot.forEach(doc => {
        const mov = doc.data();
        const dias = getDiasAntiguedad(mov.fecha);
        if (dias <= 30) hasMovementsThisMonth = true;

        if (mov.conciliado === false && dias >= 5) {
            alertas.tesoreria++;
        }
    });

    // 2. Impuestos: F29 vencidos y pendientes
    const f29Snapshot = await db.collection(`clientes/${clienteId}/f29`).get();
    f29Snapshot.forEach(doc => {
        const f29 = doc.data();
        const vencimiento = new Date(f29.fechaVencimiento);
        if (f29.estado === 'pendiente' && vencimiento < hoy) {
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
        const dias = getDiasAntiguedad(d.fechaSubida);
        if (d.estado === 'sin_clasificar' && dias >= 3) {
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

async function generarVencimientos(db, clienteId, clienteData) {
    const periodoActual = "2026-06";
    const batch = db.batch();
    
    // F29: día 12
    const clienteNombreRaw = clienteData.razonSocial || clienteData.razon_social || clienteData.nombre || clienteData.NOMBRE_EMPRESA || clienteData.nombre_empresa;
    const cName = clienteNombreRaw ? clienteNombreRaw : `Empresa Desconocida (RUT: ${clienteId})`;
    const f29Id = `${periodoActual}_f29`;
    const f29Ref = db.collection(`clientes/${clienteId}/vencimientos`).doc(f29Id);
    const f29Data = { tipo: "f29", fecha: "2026-06-12T23:59:59Z", estado: "pendiente", periodo: periodoActual };
    batch.set(f29Ref, f29Data, { merge: true });
    batch.set(db.collection('vencimientosGlobales').doc(`${clienteId}_${f29Id}`), {
        clienteId, clienteNombre: cName, ...f29Data
    }, { merge: true });

    // Cotizaciones: día 13 (si tiene trabajadores)
    if (clienteData.trabajadores === "Sí" || clienteData.trabajadores === true) {
        const cotizId = `${periodoActual}_cotiz`;
        const cotizRef = db.collection(`clientes/${clienteId}/vencimientos`).doc(cotizId);
        const cotizData = { tipo: "cotizaciones", fecha: "2026-06-13T23:59:59Z", estado: "pendiente", periodo: periodoActual };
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
async function runDailyRollups(db) {
    console.log("[Cronjob] Iniciando recalculo masivo de rollups y generación de vencimientos...");
    
    // Ejecutar obtención de UF y UTM al inicio del día
    await fetchAndStoreIndicadores(db);

    const clientesSnapshot = await db.collection('clientes').get();
    let promises = [];
    clientesSnapshot.forEach(doc => {
        const clienteData = doc.data();
        promises.push(
            generarVencimientos(db, doc.id, clienteData).then(() => recalcularResumen(db, doc.id))
        );
    });
    await Promise.all(promises);
    console.log("[Cronjob] Recalculo masivo y vencimientos finalizados.");
}

/**
 * Script interno para wipear la BD y cargar el Mock Data estructurado.
 */
async function resetAndSeedMockData(db) {
    console.log("[Seed] Limpiando colecciones base...");
    
    // Función auxiliar muy básica para limpiar colecciones raíz
    async function cleanCol(name) {
        const snapshot = await db.collection(name).get();
        const batch = db.batch();
        snapshot.forEach(doc => batch.delete(doc.ref));
        await batch.commit();
    }
    
    await cleanCol('clientes');
    await cleanCol('documentosGlobales');
    await cleanCol('vencimientosGlobales');
    await cleanCol('alertas');
    
    console.log("[Seed] Insertando clientes y subcolecciones mock...");

    const clienteTech = {
        rut: "76.123.456-7",
        razonSocial: "TechSolutions SpA",
        giro: "Desarrollo de Software",
        regimenTributario: "Pro Pyme General",
        afectoIVA: true,
        trabajadores: "Sí",
        plan: { nombre: "Full", monto: 100000, modulosIncluidos: ["Tesoreria", "Impuestos", "Remuneraciones"] },
        resumenAlertas: {
            tesoreria: 0, impuestos: 0, remuneraciones: 0, documentos: 0, honorarios: 0,
            estadoGeneral: "sin_movimientos",
            ultimaActualizacion: FieldValue.serverTimestamp()
        }
    };

    const c1Ref = db.collection('clientes').doc('cliente1');
    await c1Ref.set(clienteTech);

    // Movimientos (Tesoreria)
    // 1. Reciente (no dispara alerta, dias < 5) - fecha: 2026-06-20
    await c1Ref.collection('movimientos').add({
        fecha: "2026-06-20T10:00:00Z",
        monto: -50000,
        glosaBanco: "Suscripcion AWS",
        conciliado: false,
        posibleMatch: { tipo: "sin_match" }
    });
    // 2. Antiguo (SI dispara alerta, dias >= 5) - fecha: 2026-06-10
    await c1Ref.collection('movimientos').add({
        fecha: "2026-06-10T10:00:00Z",
        monto: -150000,
        glosaBanco: "Honorarios Asesoría",
        conciliado: false,
        posibleMatch: { tipo: "sin_match" }
    });

    const clienteInnova = {
        rut: "77.888.999-3",
        razonSocial: "Constructora Innova Ltda",
        giro: "Construcción",
        regimenTributario: "Pro Pyme General",
        afectoIVA: true,
        trabajadores: "Sí",
        resumenAlertas: {
            tesoreria: 0, impuestos: 0, remuneraciones: 0, documentos: 0, honorarios: 0,
            estadoGeneral: "sin_movimientos",
            ultimaActualizacion: FieldValue.serverTimestamp()
        }
    };
    const c2Ref = db.collection('clientes').doc('cliente2');
    await c2Ref.set(clienteInnova);

    // F29 (Impuestos) - Vencido (SI dispara alerta)
    await c2Ref.collection('f29').add({
        periodo: "2026-05",
        estado: "pendiente",
        fechaVencimiento: "2026-06-12T23:59:59Z", // Ya venció respecto a 2026-06-22
        totalAPagar: 450000
    });

    // Remuneraciones - Pendiente (SI dispara alerta)
    await c2Ref.collection('liquidaciones').add({
        periodo: "2026-05",
        trabajadorId: "trabajador_xyz",
        estado: "pendiente",
        sueldoLiquido: 500000
    });

    const clienteSilva = {
        rut: "78.456.789-0",
        razonSocial: "Estudio Jurídico Silva",
        giro: "Servicios Legales",
        regimenTributario: "Pro Pyme Transparente",
        afectoIVA: false,
        trabajadores: "No",
        resumenAlertas: {
            tesoreria: 0, impuestos: 0, remuneraciones: 0, documentos: 0, honorarios: 0,
            estadoGeneral: "sin_movimientos",
            ultimaActualizacion: FieldValue.serverTimestamp()
        }
    };
    const c3Ref = db.collection('clientes').doc('cliente3');
    await c3Ref.set(clienteSilva);

    // Movimiento conciliado - No dispara alerta
    await c3Ref.collection('movimientos').add({
        fecha: "2026-06-05T10:00:00Z",
        monto: 500000,
        glosaBanco: "Pago cliente honorarios",
        conciliado: true,
        posibleMatch: { tipo: "exacto" }
    });

    // Documentos Transversales
    const docData = {
        nombreArchivo: "factura_proveedor.pdf",
        subidoPor: "cliente",
        fechaSubida: "2026-06-18T10:00:00Z", // 4 días atrás -> dispara alerta
        estado: "sin_clasificar"
    };
    const doc1 = await c3Ref.collection('documentos').add(docData);
    await db.collection('documentosGlobales').doc(doc1.id).set({
        clienteId: 'cliente3',
        clienteNombre: clienteSilva.razonSocial,
        ...docData
    });

    // Actividad en tiempo real (Feed)
    await c3Ref.collection('eventos').add({
        tipo: "documento_subido",
        autor: "cliente",
        mensaje: "El cliente subió factura_proveedor.pdf",
        fecha: FieldValue.serverTimestamp()
    });

    // Correr rollups iniciales
    await runDailyRollups(db);
    console.log("[Seed] Proceso completado exitosamente.");
}

module.exports = {
    recalcularResumen,
    runDailyRollups,
    resetAndSeedMockData
};
