const fs = require('fs');
const path = require('path');

const rulesPath = path.join(__dirname, 'storage.rules');
const firebaseJsonPath = path.join(__dirname, 'firebase.json');

const rules = fs.readFileSync(rulesPath, 'utf8');
const fbJson = JSON.parse(fs.readFileSync(firebaseJsonPath, 'utf8'));

const checks = [
    {
        name: 'firebase.json referencia storage.rules correctamente',
        ok: Boolean(fbJson && fbJson.storage && fbJson.storage.rules === 'storage.rules')
    },
    {
        name: 'Sin regla abierta (allow read, write: if request.auth != null)',
        ok: !/allow\s+read,\s*write:\s*if\s+request\.auth\s*!=\s*null\s*;/.test(rules)
    },
    {
        name: 'Aislamiento por tenant y período (clientes/{clienteId}/{periodo}/{modulo}/{archivo})',
        ok: /match\s+\/clientes\/\{clienteId\}\/\{periodo\}\/\{modulo\}\/\{archivo\}/.test(rules) &&
            /function\s+isClienteOwner\(clienteId\)/.test(rules)
    },
    {
        name: 'Restricción de extensiones permitidas (.pdf, .png, .jpg, .jpeg, .csv, .xlsx), MIME y tamaño máximo (10 MB)',
        ok: /pdf\|png\|jpg\|jpeg\|csv\|xlsx/.test(rules) &&
            /10\s*\*\s*1024\s*\*\s*1024/.test(rules) &&
            /function\s+isAllowedContentType\(\)/.test(rules)
    },
    {
        name: 'Protección de respaldos/cierres contra sobrescritura y borrado por clientes',
        ok: /match\s+\/respaldos\/\{clienteId\}\/\{periodo\}\/\{archivo\}/.test(rules) &&
            /allow\s+update,\s*delete:\s*if\s+false;/.test(rules)
    },
    {
        name: 'Bloqueo de escrituras en períodos CERRADO (isPeriodClosed)',
        ok: /function\s+isPeriodClosed\(clienteId,\s*periodo\)/.test(rules) &&
            /!isPeriodClosed\(clienteId,\s*periodo\)/.test(rules)
    },
    {
        name: 'Denegación por defecto deny-all (match /{allPaths=**})',
        ok: /match\s+\/\{allPaths=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/.test(rules)
    }
];

let failed = 0;
console.log('=== Verificación de legacy/storage.rules ===');
for (const c of checks) {
    console.log(`${c.ok ? '✅ OK' : '❌ FALLA'} — ${c.name}`);
    if (!c.ok) failed++;
}

if (failed > 0) {
    console.error(`\nFallaron ${failed} verificaciones de seguridad de Storage.`);
    process.exit(1);
}

console.log('\n✅ Reglas de Storage listas para despliegue en producción:');
console.log('   firebase deploy --only storage:rules');
process.exit(0);
