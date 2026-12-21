const fs = require('fs');
let log = fs.readFileSync('C:\\Users\\sebas\\.gemini\\antigravity\\brain\\1d78b998-baa8-40fd-afd2-6f5fc535157e\\.system_generated\\tasks\\task-2895.log', 'utf8');
let newLines = [];
let lines = log.split('\n');
let inDiff = false;
for(let line of lines) {
    if (line.startsWith('+++ b/js/admin.js')) {
        inDiff = true;
        continue;
    }
    if (!inDiff) continue;
    if (line.startsWith('@@')) continue;
    if (line.startsWith('+')) {
        newLines.push(line.substring(1));
    } else if (line.startsWith(' ')) {
        newLines.push(line.substring(1));
    } else if (line === '') {
        newLines.push('');
    }
}
newLines.push('    function showStatus(text, type) {');
newLines.push('        statusMessage.innerHTML = text;');
newLines.push('        statusMessage.className = `status-box status-${type}`;');
newLines.push('    }');
newLines.push('});');
let code = newLines.join('\n');
code = code.replace(/\uFFFD/g, '');
code = code.replace(/MES_A'O/g, 'MES_AÑO');
code = code.replace(/LIQUIDACI"N/g, 'LIQUIDACIÓN');
code = code.replace(/A'o/g, 'Año');
code = code.replace(/a'o/g, 'año');
code = code.replace(/Dise'o/g, 'Diseño');
code = code.replace(/"Y" Cargar Enviadas/g, '"Cargar Enviadas');
code = code.replace(/Y"" \$/g, '" $');
fs.writeFileSync('js/admin.js', code);
console.log('Restored js/admin.js successfully');
