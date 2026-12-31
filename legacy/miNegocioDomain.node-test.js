'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const miNegocio = require('./miNegocioDomain');

test('1. Cuenta clientes activos reales y proyecta cuotas pendientes de clientes con plan', () => {
    const resumen = miNegocio.buildMiNegocioResumen({
        periodo: '2026-12',
        clientes: [
            { id: '13.707.520-2', rut: '13.707.520-2', razonSocial: 'subliman', estado: 'activo', planContratado: 'Plan Inteligente (F29 + RCV)', montoMensualCLP: 39990, diaCobro: 30 },
            { id: '76.111.222-3', rut: '76.111.222-3', razonSocial: 'Pyme Activa', estado: 'activo', planContratado: 'Plan Full', montoMensualCLP: 64980, diaCobro: 5 },
            { id: '77.222.333-4', rut: '77.222.333-4', razonSocial: 'Pendiente Carpeta', estado: 'pendiente_carpeta', montoMensualCLP: 39990 },
            { id: '78.333.444-5', rut: '78.333.444-5', razonSocial: 'Suspendido SpA', estado: 'suspendido', montoMensualCLP: 39990 }
        ],
        pagos: [
            { id: 'p1', clienteId: '76.111.222-3', periodo: '2026-12', plan: 'Plan Full', monto: 64980, estado: 'pagado', fechaVencimiento: '2026-12-05', fechaPago: '2026-12-04' }
        ]
    });

    assert.equal(resumen.kpis.clientesActivos, 2);
    assert.equal(resumen.kpis.clientesPendientesCarpeta, 1);
    assert.equal(resumen.kpis.facturadoMes, 104970);
    assert.equal(resumen.kpis.cobradoMes, 64980);
    assert.equal(resumen.kpis.porCobrarMes, 39990);
    assert.equal(resumen.filas.length, 2);
    assert.equal(resumen.filas[0].origen, 'plan');
    assert.equal(resumen.filas[0].clienteId, '13.707.520-2');
    assert.equal(resumen.filas[0].fechaVencimiento, '2026-12-30');
    assert.equal(resumen.filas[1].origen, 'pago');
    assert.equal(resumen.filas[1].estado, 'pagado');
});

test('2. Valida pagos parciales, vencimientos en febrero y rechaza payloads inválidos', () => {
    assert.equal(miNegocio.computeDueDateForPeriod('2026-02', 30), '2026-02-28');

    const badMonto = miNegocio.validatePaymentPayload({ clienteId: 'c1', periodo: '2026-12', monto: 0, estado: 'pagado' });
    assert.equal(badMonto.valid, false);

    const badParcial = miNegocio.validatePaymentPayload({ clienteId: 'c1', periodo: '2026-12', monto: 50000, montoPagado: 50000, estado: 'parcial' });
    assert.equal(badParcial.valid, false);

    const okParcial = miNegocio.validatePaymentPayload(
        { clienteId: '13.707.520-2', periodo: '2026-12', monto: 50000, montoPagado: 20000, estado: 'parcial' },
        { id: '13.707.520-2', rut: '13.707.520-2', razonSocial: 'subliman', diaCobro: 30 }
    );
    assert.equal(okParcial.valid, true);
    assert.equal(okParcial.value.montoPagado, 20000);
    assert.equal(okParcial.value.saldoPendiente, 30000);
    assert.equal(okParcial.value.fechaVencimiento, '2026-12-30');
});

test('3. Contrato full-stack de Mi Negocio en server.js, admin.html y js/admin.js', () => {
    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    const htmlSrc = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
    const jsSrc = fs.readFileSync(path.join(__dirname, 'js', 'admin.js'), 'utf8');

    assert.match(serverSrc, /app\.get\('\/api\/admin\/mi-negocio\/resumen',\s*httpSecurity\.requireAdmin/);
    assert.match(serverSrc, /app\.post\('\/api\/admin\/mi-negocio\/pagos',\s*httpSecurity\.requireAdmin/);
    assert.match(serverSrc, /app\.patch\('\/api\/admin\/mi-negocio\/pagos\/:pagoId',\s*httpSecurity\.requireAdmin/);
    assert.match(serverSrc, /app\.delete\('\/api\/admin\/mi-negocio\/pagos\/:pagoId',\s*httpSecurity\.requireAdmin/);

    assert.match(htmlSrc, /id="btn-mn-registrar-pago"[^>]*onclick="openModalRegistrarPagoMiNegocio\(\)"/);
    assert.match(htmlSrc, /id="mn-kpi-clientes-activos"/);
    assert.match(htmlSrc, /id="modal-mi-negocio-pago"/);
    assert.match(htmlSrc, /viewId === 'view-mi-negocio'[\s\S]*loadMiNegocio\(\)/);

    assert.match(jsSrc, /window\.loadMiNegocio\s*=/);
    assert.match(jsSrc, /window\.openModalRegistrarPagoMiNegocio\s*=/);
    assert.match(jsSrc, /window\.guardarPagoMiNegocio\s*=/);
});
