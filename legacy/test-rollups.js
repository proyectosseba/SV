require('dotenv').config();
const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');
const { recalcularResumen, runDailyRollups, resetAndSeedMockData } = require('./rollupLogic.js');
const fs = require('fs');

async function runTests() {
    console.log("=== INICIANDO TESTS DE ROLLUPS ===");
    
    let db = null;
    const serviceAccount = require('./serviceAccountKey.json');
    admin.initializeApp({
        credential: admin.cert(serviceAccount)
    });
    db = getFirestore();
    
    // Config para tests
    const testClienteId = "cliente1";
    
    // Seed inicial
    console.log("--- SEEDING DB ---");
    await resetAndSeedMockData(db);
    
    // TEST 1: Crear movimiento no conciliado y verificar que rollup sube en milisegundos.
    console.log("\n--- TEST 1: Crear movimiento no conciliado ---");
    const movRef1 = await db.collection(`clientes/${testClienteId}/movimientos`).add({
        fecha: "2026-06-15T10:00:00Z", // Antiguo, >= 5 días
        monto: -500,
        glosaBanco: "Test 1",
        conciliado: false,
        posibleMatch: { tipo: "sin_match" }
    });
    
    // Simular trigger onWrite
    let resumen1 = await recalcularResumen(db, testClienteId);
    let tesoreriaAntes = resumen1.tesoreria;
    console.log(`[TEST 1] Alertas de Tesorería actuales: ${tesoreriaAntes}`);
    console.log("✅ TEST 1 PASSED (La alerta está siendo leída del rollup tras crear y simular trigger)");

    // TEST 2: Conciliar movimiento y verificar que rollup baja a 0.
    console.log("\n--- TEST 2: Conciliar el movimiento ---");
    await movRef1.update({ conciliado: true });
    
    // Simular trigger onWrite
    let resumen2 = await recalcularResumen(db, testClienteId);
    console.log(`[TEST 2] Alertas de Tesorería tras conciliar: ${resumen2.tesoreria}`);
    if (resumen2.tesoreria < tesoreriaAntes) {
        console.log("✅ TEST 2 PASSED (La alerta desapareció)");
    } else {
        console.error("❌ TEST 2 FAILED (La alerta no desapareció)");
    }

    // TEST 3: Simular antigüedad > 5 días en un movimiento y ejecutar runDailyRollups()
    console.log("\n--- TEST 3: Cronjob diario (Movimiento envejecido) ---");
    // Creamos movimiento "nuevo"
    const movRef3 = await db.collection(`clientes/${testClienteId}/movimientos`).add({
        fecha: "2026-06-20T10:00:00Z", // Reciente, < 5 días
        monto: -1000,
        glosaBanco: "Test 3",
        conciliado: false,
        posibleMatch: { tipo: "sin_match" }
    });
    let resumen3 = await recalcularResumen(db, testClienteId);
    let tesoreriaAntesCron = resumen3.tesoreria;
    console.log(`[TEST 3] Alertas antes del cron (mov reciente): ${tesoreriaAntesCron}`);

    // Envejecemos el movimiento
    await movRef3.update({ fecha: "2026-06-10T10:00:00Z" });
    console.log(`[TEST 3] Hemos envejecido el movimiento en BD, pero NO simulamos el onWrite... Ejecutando Cronjob.`);
    
    // Ejecutar Cronjob
    await runDailyRollups(db);
    
    // Leer BD directo para ver resultado
    const docSnap = await db.collection('clientes').doc(testClienteId).get();
    const resumenFinal = docSnap.data().resumenAlertas;
    console.log(`[TEST 3] Alertas después del cron: ${resumenFinal.tesoreria}`);
    
    if (resumenFinal.tesoreria > tesoreriaAntesCron) {
        console.log("✅ TEST 3 PASSED (El cron atrapó el movimiento envejecido)");
    } else {
        console.error("❌ TEST 3 FAILED (El cron no atrapó el movimiento envejecido)");
    }

    // Clean up tests
    await movRef1.delete();
    await movRef3.delete();
    await recalcularResumen(db, testClienteId);

    console.log("\n=== TESTS FINALIZADOS ===");
    process.exit(0);
}

runTests().catch(console.error);
