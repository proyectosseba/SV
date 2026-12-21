import re
import os

with open('server.js', 'r', encoding='utf-8') as f:
    content = f.read()

# Fix duplicate PDFDocument
content = re.sub(r'const PDFDocument = require\(\'pdfkit\'\);\nconst PDFDocument = require\(\'pdfkit\'\);', r"const PDFDocument = require('pdfkit');", content)

# Remove the broken admin.initializeApp from inside model.startChat
content = re.sub(r'admin\.initializeApp\(\{[\s\S]*?\}\);    \},', r'}', content)

# Add admin initialization at the top after app.use
init_code = """
// Inicializar Firebase Admin
const fs = require('fs');
const path = require('path');
let db = null;
try {
    const serviceAccountPath = path.join(__dirname, 'serviceAccountKey.json');
    if (fs.existsSync(serviceAccountPath)) {
        const serviceAccount = require(serviceAccountPath);
        admin.initializeApp({
            credential: admin.cert(serviceAccount),
            storageBucket: "gen-lang-client-0478287028.firebasestorage.app"
        });
        db = getFirestore();
        console.log("🔥 Firebase Admin inicializado correctamente.");
    } else {
        console.warn("⚠️ No se encontró serviceAccountKey.json. Firebase Admin no está inicializado.");
    }
} catch (e) {
    console.error("Error al inicializar Firebase Admin:", e);
}
"""

if "Firebase Admin inicializado" not in content:
    content = content.replace("app.use(express.static(__dirname)); // Sirve los archivos HTML, CSS y JS", "app.use(express.static(__dirname)); // Sirve los archivos HTML, CSS y JS\n" + init_code)

with open('server.js', 'w', encoding='utf-8') as f:
    f.write(content)
