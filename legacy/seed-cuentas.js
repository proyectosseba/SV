const { initializeApp, cert } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const fs = require('fs');

// Verifica si existe el archivo de credenciales
if (!fs.existsSync('./serviceAccountKey.json')) {
    console.error("Error: No se encontró serviceAccountKey.json");
    process.exit(1);
}

const serviceAccount = require('./serviceAccountKey.json');
initializeApp({
    credential: cert(serviceAccount)
});

const db = getFirestore();

const cuentas = [
  { codigo: '1101', nombre: 'Caja', tipo: 'Activo', subtipo: 'Activo Circulante' },
  { codigo: '1102', nombre: 'Banco', tipo: 'Activo', subtipo: 'Activo Circulante' },
  { codigo: '1103', nombre: 'Clientes por Cobrar', tipo: 'Activo', subtipo: 'Activo Circulante' },
  { codigo: '1104', nombre: 'Existencias / Inventario', tipo: 'Activo', subtipo: 'Activo Circulante' },
  { codigo: '1105', nombre: 'IVA Crédito Fiscal', tipo: 'Activo', subtipo: 'Activo Circulante' },
  { codigo: '1201', nombre: 'Activo Fijo', tipo: 'Activo', subtipo: 'Activo Fijo' },
  { codigo: '1202', nombre: 'Depreciación Acumulada', tipo: 'Activo', subtipo: 'Activo Fijo' },
  
  { codigo: '2101', nombre: 'Proveedores por Pagar', tipo: 'Pasivo', subtipo: 'Pasivo Circulante' },
  { codigo: '2102', nombre: 'Préstamos Bancarios a Corto Plazo', tipo: 'Pasivo', subtipo: 'Pasivo Circulante' },
  { codigo: '2103', nombre: 'IVA Débito Fiscal', tipo: 'Pasivo', subtipo: 'Pasivo Circulante' },
  { codigo: '2104', nombre: 'Remuneraciones por Pagar', tipo: 'Pasivo', subtipo: 'Pasivo Circulante' },
  { codigo: '2105', nombre: 'Retenciones y Cotizaciones por Pagar (AFP/Salud/Cesantía)', tipo: 'Pasivo', subtipo: 'Pasivo Circulante' },
  
  { codigo: '3101', nombre: 'Capital Social', tipo: 'Patrimonio', subtipo: 'Patrimonio' },
  { codigo: '3102', nombre: 'Utilidades Acumuladas', tipo: 'Patrimonio', subtipo: 'Patrimonio' },
  
  { codigo: '4101', nombre: 'Ingresos por Ventas', tipo: 'Ingreso', subtipo: 'Ingreso Operacional' },
  
  { codigo: '5101', nombre: 'Costo de Ventas', tipo: 'Gasto', subtipo: 'Costo Directo' },
  { codigo: '5102', nombre: 'Gastos de Remuneraciones', tipo: 'Gasto', subtipo: 'Gasto Operacional' },
  { codigo: '5103', nombre: 'Gastos Generales', tipo: 'Gasto', subtipo: 'Gasto Operacional' }
];

async function seed() {
  const batch = db.batch();
  cuentas.forEach(c => {
    const docRef = db.collection('maestroCuentas').doc();
    batch.set(docRef, {
      ...c,
      esEditable: false, // Las cuentas base no son editables
      activa: true
    });
  });
  
  try {
      await batch.commit();
      console.log('Seeded ' + cuentas.length + ' cuentas exitosamente al Plan de Cuentas base!');
      process.exit(0);
  } catch (error) {
      console.error("Error al sembrar la base de datos. Verifica tus credenciales de Firebase:", error.message);
      process.exit(1);
  }
}

seed();
