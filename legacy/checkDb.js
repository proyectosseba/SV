const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const serviceAccount = require('./serviceAccountKey.json');

initializeApp({
  credential: cert(serviceAccount)
});

const db = getFirestore();

async function check() {
    const snapshot = await db.collection('clientes').get();
    console.log('Total clients:', snapshot.size);
    snapshot.forEach(doc => {
        const data = doc.data();
        console.log(doc.id, '-> RUT:', data.rut, '| Nombre:', data.nombre, '| authUid:', data.authUid);
    });
    process.exit(0);
}
check();
