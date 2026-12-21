const admin = require('firebase-admin');
const { getAuth } = require('firebase-admin/auth');
const path = require('path');
const fs = require('fs');

const serviceAccountPath = path.join(__dirname, 'serviceAccountKey.json');
if (fs.existsSync(serviceAccountPath)) {
    const serviceAccount = require(serviceAccountPath);
    const app = admin.initializeApp({
        credential: admin.cert(serviceAccount)
    });
    console.log("Firebase Admin inicializado.");
    
    // Crear el usuario admin
    getAuth(app).createUser({
        email: 'admin@svcontabilidades.cl',
        password: 'adminpassword123',
        displayName: 'Administrador SV'
    })
    .then((userRecord) => {
        console.log('✅ Cuenta de administrador creada exitosamente:');
        console.log('Email:', userRecord.email);
        console.log('Contraseña: adminpassword123');
        console.log('UID:', userRecord.uid);
        process.exit(0);
    })
    .catch((error) => {
        if (error.code === 'auth/email-already-exists') {
            console.log('⚠️ El usuario admin@svcontabilidades.cl ya existe.');
        } else {
            console.error('Error creando el nuevo usuario:', error);
        }
        process.exit(1);
    });
} else {
    console.error("No se encontró serviceAccountKey.json");
    process.exit(1);
}
