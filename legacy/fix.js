const fs = require('fs');
let code = fs.readFileSync('js/cliente.js', 'utf8').split('\n');

const newCode = `
window.descargarPDF = async function(filePath) {
    if (!filePath || filePath === 'undefined') {
        alert("El archivo PDF no está disponible.");
        return;
    }
    
    try {
        const response = await fetch('/api/remuneraciones/descargar-pdf', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ filePath })
        });
        
        const result = await response.json();
        
        if (result.success && result.url) {
            window.open(result.url, '_blank');
        } else {
            alert("Error al obtener el enlace de descarga: " + (result.error || "Desconocido"));
        }
    } catch (e) {
        alert("Error de conexión al servidor.");
    }
}
`;

code.splice(1380, 0, ...newCode.split('\n'));
fs.writeFileSync('js/cliente.js', code.join('\n'));
console.log('Fixed');
