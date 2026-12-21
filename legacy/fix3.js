const fs = require('fs');
let code = fs.readFileSync('js/cliente.js', 'utf8').split('\n');

const newCode = `    // Función para validar si los 3 selectores tienen valor
    const checkContext = () => {
        if (selectEmpresa && selectBanco && selectCuenta && selectEmpresa.value && selectBanco.value && selectCuenta.value) {
            if (gridToolbar) gridToolbar.style.opacity = "1";
            if (gridContainer) gridContainer.style.opacity = "1";
        } else {
            if (gridToolbar) gridToolbar.style.opacity = "0.5";
            if (gridContainer) gridContainer.style.opacity = "0.5";
        }
    };
`;

code.splice(166, 0, ...newCode.split('\n'));
fs.writeFileSync('js/cliente.js', code.join('\n'));
