const fs = require('fs');
const path = require('path');

const rulesPath = path.join(__dirname, 'firestore.rules');
const content = fs.readFileSync(rulesPath, 'utf8');

const checks = [
    {
        name: 'Sin regla abierta de prueba (allow read, write: if request.auth != null)',
        ok: !/allow\s+read,\s*write:\s*if\s+request\.auth\s*!=\s*null\s*;/.test(content)
    },
    {
        name: 'Aislamiento estricto por tenant con isClienteOwner(clienteId)',
        ok: /function\s+isClienteOwner\(clienteId\)/.test(content) && /allow\s+read:\s*if\s+isContador\(\)\s*\|\|\s*isClienteOwner\(clienteId\)/.test(content)
    },
    {
        name: 'F29 / impuestos oculta borradores al cliente (solo revisado, declarado, pagado)',
        ok: /resource\.data\.estado\s+in\s+\["revisado",\s*"declarado",\s*"pagado"\]/.test(content)
    },
    {
        name: 'Honorarios (2ª Categoría) aísla borradores (solo aprobada == true) y bloquea períodos CERRADO',
        ok: /match\s+\/honorarios\/\{docId\}/.test(content) && /resource\.data\.aprobada\s*==\s*true/.test(content) && /!isPeriodClosed\(clienteId,\s*request\.resource\.data\.periodo\)/.test(content)
    },
    {
        name: 'Bloqueo de escritura en períodos CERRADO con isPeriodClosed',
        ok: /function\s+isPeriodClosed\(clienteId,\s*periodo\)/.test(content) && /!isPeriodClosed\(/.test(content)
    },
    {
        name: 'Bloqueo por defecto deny-all (allow read, write: if false)',
        ok: /match\s+\/\{document=\*\*\}\s*\{\s*allow\s+read,\s*write:\s*if\s+false;\s*\}/.test(content)
    }
];

let failed = 0;
console.log('=== Verificación de legacy/firestore.rules ===');
for (const c of checks) {
    console.log(`${c.ok ? '✅ OK' : '❌ FALLA'} — ${c.name}`);
    if (!c.ok) failed++;
}

if (failed > 0) {
    console.error(`\nFallaron ${failed} verificaciones de seguridad.`);
    process.exit(1);
}

console.log('\n✅ Reglas listas para despliegue en producción:');
console.log('   firebase deploy --only firestore:rules');
process.exit(0);
