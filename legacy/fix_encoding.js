const fs = require('fs');
let data = fs.readFileSync('js/admin.js', 'utf8');

data = data.replace(/"Y" Cargar Enviadas/g, '"Cargar Enviadas');

fs.writeFileSync('js/admin.js', data);
