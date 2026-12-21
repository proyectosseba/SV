// seed-trabajadores.js — Crea trabajadores de prueba en Firestore
// Ejecutar: node seed-trabajadores.js

require('dotenv').config();
const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');

const serviceAccount = require('./serviceAccountKey.json');

admin.initializeApp({
  credential: admin.cert(serviceAccount),
  storageBucket: 'gen-lang-client-0478287028.firebasestorage.app'
});

const db = getFirestore();

// Usando los IDs reales que existen en Firestore
const trabajadores = [
  {
    clienteId: 'cliente1',
    rut: '12.345.678-9',
    datos: {
      NOMBRES: 'Juan Carlos',
      APELLIDO_PATERNO: 'Pérez',
      APELLIDO_MATERNO: 'González',
      SUELDO_BASE: 800000,
      AFP: 'Habitat',
      SALUD: 'FONASA',
      TIPO_CONTRATO: 'INDEFINIDO',
      CARGO: 'Desarrollador Senior',
      PLAN_UF: 0,
      activo: true
    }
  },
  {
    clienteId: 'cliente1',
    rut: '9.876.543-2',
    datos: {
      NOMBRES: 'María Fernanda',
      APELLIDO_PATERNO: 'López',
      APELLIDO_MATERNO: 'Soto',
      SUELDO_BASE: 650000,
      AFP: 'Capital',
      SALUD: 'FONASA',
      TIPO_CONTRATO: 'INDEFINIDO',
      CARGO: 'Diseñadora UX',
      PLAN_UF: 0,
      activo: true
    }
  },
  {
    clienteId: 'cliente2',
    rut: '15.432.876-1',
    datos: {
      NOMBRES: 'Roberto',
      APELLIDO_PATERNO: 'Muñoz',
      APELLIDO_MATERNO: 'Araya',
      SUELDO_BASE: 550000,
      AFP: 'Provida',
      SALUD: 'FONASA',
      TIPO_CONTRATO: 'PLAZO_FIJO',
      CARGO: 'Asistente Administrativo',
      PLAN_UF: 0,
      activo: true
    }
  }
];

async function seedTrabajadores() {
  console.log('🌱 Creando trabajadores de prueba en Firestore...\n');

  for (const t of trabajadores) {
    const docPath = `clientes/${t.clienteId}/trabajadores/${t.rut}`;
    await db.doc(docPath).set(t.datos);
    console.log(`✅ Creado: ${t.datos.NOMBRES} ${t.datos.APELLIDO_PATERNO} (${t.rut}) → ${t.clienteId}`);
  }

  console.log('\n✨ ¡Listo! Recarga Remuneraciones en el portal.');
  process.exit(0);
}

seedTrabajadores().catch(err => {
  console.error('❌ Error:', err.message);
  process.exit(1);
});
