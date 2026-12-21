// diagnose-firestore.js — verifica qué colecciones hay y los documentos creados
require('dotenv').config();
const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');

const serviceAccount = require('./serviceAccountKey.json');

admin.initializeApp({
  credential: admin.cert(serviceAccount),
  storageBucket: 'gen-lang-client-0478287028.firebasestorage.app'
});

const db = getFirestore();

async function diagnose() {
  console.log('🔍 Verificando colecciones en Firestore...\n');

  // Listar colecciones raíz
  const collections = await db.listCollections();
  console.log('Colecciones raíz encontradas:');
  for (const col of collections) {
    console.log(`  📁 ${col.id}`);
  }

  console.log('\n--- Buscando trabajadores bajo "clientes" ---');
  try {
    const clientesSnap = await db.collection('clientes').get();
    console.log(`Documentos en "clientes": ${clientesSnap.size}`);
    for (const doc of clientesSnap.docs) {
      console.log(`  Cliente: ${doc.id}`);
      const tSnap = await db.collection(`clientes/${doc.id}/trabajadores`).get();
      console.log(`    Trabajadores: ${tSnap.size}`);
      tSnap.forEach(t => console.log(`      - ${t.id}: ${JSON.stringify(t.data()).substring(0,80)}`));
    }
  } catch(e) {
    console.error('Error:', e.message);
  }

  process.exit(0);
}

diagnose().catch(err => {
  console.error('❌', err.message);
  process.exit(1);
});
