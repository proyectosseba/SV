const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const serviceAccount = require('./serviceAccountKey.json');

initializeApp({ credential: cert(serviceAccount) });
const db = getFirestore();

async function run() {
    try {
        const clientesSnap = await db.collection('clientes').get();
        const batch = db.batch();
        let updates = 0;
        
        for (const clienteDoc of clientesSnap.docs) {
            const facturasSnap = await db.collection(`clientes/${clienteDoc.id}/facturas`)
                .where('folio', 'in', ['1005', '3344'])
                .get();

            facturasSnap.forEach(facturaDoc => {
                batch.update(facturaDoc.ref, { estado: 'Anulada' });
                updates++;
            });
        }
        
        if (updates > 0) {
            await batch.commit();
        }
        console.log(`Finalizado. Total de DTEs actualizados a Anulada: ${updates}`);
        process.exit(0);
    } catch (e) {
        console.error("Error:", e);
        process.exit(1);
    }
}

run();
