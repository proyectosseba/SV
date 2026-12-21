const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');
const serviceAccount = require('./serviceAccountKey.json');
admin.initializeApp({
  credential: admin.cert(serviceAccount)
});
const db = getFirestore();

async function cleanClients() {
  const snapshot = await db.collection('clientes').get();
  const toDelete = ['cli_1782963843109', 'cli_1782450989939', 'cli_1782961358847', 'cliente1', 'cliente2', 'cliente3', 'QEFU2EqfeQsbFPSUiBID', 'hEK5wZIniOzoynEvcqsd'];
  const batch = db.batch();
  let count = 0;
  snapshot.forEach(doc => {
    if (toDelete.includes(doc.id) || doc.id.startsWith('cli_')) {
      batch.delete(doc.ref);
      count++;
    }
  });
  if(count > 0) {
      await batch.commit();
      console.log('Deleted ' + count + ' orphaned documents');
  } else {
      console.log('No orphaned documents found');
  }
}
cleanClients().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
