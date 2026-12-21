const fs = require('fs');
let code = fs.readFileSync('js/cliente.js', 'utf8').split('\n');
let insertIdx = -1;
for(let i=0; i<code.length; i++) {
    if(code[i].includes('// INTEGRACIÓN IA: MOTOR CENTRAL')) {
        insertIdx = i;
        break;
    }
}
if (insertIdx !== -1) {
    const newCode = `    // Escuchar cambios en los selectores
    if (selectEmpresa) selectEmpresa.addEventListener('change', checkContext);
    if (selectBanco) selectBanco.addEventListener('change', checkContext);
    if (selectCuenta) selectCuenta.addEventListener('change', checkContext);

    // Estado inicial
    if (btnAddRow) btnAddRow.style.display = 'none';
    if (btnSend) btnSend.innerText = 'Enviar Cartola al Contador';
    if (tableBody) tableBody.innerHTML = '';

    if (btnAddRow) {
        btnAddRow.addEventListener('click', () => {
            if (typeof addRow === 'function' && tableBody) addRow(tableBody);
        });
    }

    if (btnSend) {
        btnSend.addEventListener('click', async () => {
            if (!selectEmpresa || !selectBanco || !selectCuenta || !selectEmpresa.value || !selectBanco.value || !selectCuenta.value) {
                alert('Por favor, seleccione la Empresa, Banco y Cuenta Bancaria antes de enviar.');
                return;
            }
            if (typeof sendToGoogleSheets === 'function') {
                await sendToGoogleSheets(currentTipoRegistro, selectEmpresa.value, selectBanco.value, selectCuenta.value);
            }
        });
    }
`;
    code.splice(insertIdx, 0, ...newCode.split('\n'));
    fs.writeFileSync('js/cliente.js', code.join('\n'));
    console.log('Inserted');
}
