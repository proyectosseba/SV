const http = require('http');

const body = JSON.stringify({
  clienteId: 'cliente1',
  trabajadorId: '12.345.678-9',
  periodo: '2026-06',
  trabajadorNombre: 'Juan Test',
  liquidacion: {
    rut_trabajador: '12.345.678-9',
    dias_trabajados: 30,
    sueldo_base_prop: 800000,
    monto_horas_extras: 0,
    bonos: 0,
    gratificacion: 125000,
    total_imponible: 925000,
    desc_afp: 96344,
    desc_salud: 64750,
    desc_cesantia: 5550,
    impuesto_unico: 0,
    anticipos: 0,
    liquido_pago: 758356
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
    console.log('urlPDF:', r.urlPDF);
    console.log('hasBase64:', !!r.pdfBase64);
    console.log('error:', r.error);
    process.exit(0);
  });
});

req.on('error', e => { console.error('Request error:', e.message); process.exit(1); });
req.write(body);
req.end();
