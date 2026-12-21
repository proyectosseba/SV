const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const serviceAccount = require('./serviceAccountKey.json');

initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();

async function run() {
    try {
        const clientesSnap = await db.collection('clientes').get();
        let totalUpdated = 0;
        
        for (const clienteDoc of clientesSnap.docs) {
            const facturasSnap = await db.collection(`clientes/${clienteDoc.id}/facturas`).get();
            const batch = db.batch();
            let updates = 0;

            facturasSnap.forEach(facturaDoc => {
                const data = facturaDoc.data();
                const updateData = {};

                // Asegurar tipoRegistro
                if (!data.tipoRegistro) {
                    if (data.TIPO) {
                        updateData.tipoRegistro = data.TIPO.toLowerCase() === 'venta' ? 'venta' : 'compra';
                    } else if (data.tipoReg) {
                        updateData.tipoRegistro = data.tipoReg.toLowerCase() === 'venta' ? 'venta' : 'compra';
                    } else {
                        // asume venta por defecto si no hay nada
                        updateData.tipoRegistro = 'venta';
                    }
                }

                // Asignar periodo (YYYY-MM) si no existe
                if (!data.periodo) {
                    if (data.fecha) {
                        // extraer YYYY-MM
                        const f = new Date(data.fecha);
                        if (!isNaN(f.getTime())) {
                            updateData.periodo = `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, '0')}`;
                        } else {
                            updateData.periodo = "2024-01"; // fallback genérico si la fecha es inválida
                        }
                    } else if (data.MES_AÑO) {
                        updateData.periodo = data.MES_AÑO;
                    } else {
                        updateData.periodo = "2024-01";
                    }
                }

                // Estado por defecto
                if (!data.estado) {
                    updateData.estado = 'Vigente';
                }

                if (Object.keys(updateData).length > 0) {
                    batch.update(facturaDoc.ref, updateData);
                    updates++;
                    totalUpdated++;
                }
            });

            if (updates > 0) {
                await batch.commit();
                console.log(`Cliente ${clienteDoc.id}: ${updates} DTEs actualizados.`);
            }
        }
        
        console.log(`Finalizado. Total de DTEs actualizados: ${totalUpdated}`);
        process.exit(0);
    } catch (e) {
        console.error("Error:", e);
        process.exit(1);
    }
}

run();
