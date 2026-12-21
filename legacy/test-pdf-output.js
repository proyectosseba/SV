const http = require('http');
const fs = require('fs');

const body = JSON.stringify({
  clienteId: 'cliente1',
  trabajadorId: '12.345.678-9',
  periodo: '2026-06',
  trabajadorNombre: 'Juan Carlos Pérez',
  liquidacion: {
    rut_trabajador: '12.345.678-9',
    dias_trabajados: 30,
    sueldo_base_prop: 800000,
    monto_horas_extras: 45000,
    bonos: 50000,
    gratificacion: 125000,
    total_imponible: 1020000,
    desc_afp: 106000,
    desc_salud: 71400,
    desc_cesantia: 6120,
    impuesto_unico: 5000,
    anticipos: 100000,
    liquido_pago: 737480
  }
});

const req = http.request({
  hostname: 'localhost',
  port: 3000,
  path: '/api/remuneraciones/generar-pdf',
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
}, res => {
  let data = '';
  res.on('data', chunk => data += chunk);
  res.on('end', () => {
    const r = JSON.parse(data);
    console.log('success:', r.success);
    if (r.pdfBase64) {
      fs.writeFileSync('liquidacion_test.pdf', Buffer.from(r.pdfBase64, 'base64'));
      console.log('PDF saved as liquidacion_test.pdf');
    } else {
      console.log('No base64 returned:', r);
    }
    process.exit(0);
  });
});

req.on('error', e => { console.error('Request error:', e.message); process.exit(1); });
req.write(body);
req.end();
