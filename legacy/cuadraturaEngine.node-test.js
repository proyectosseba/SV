const test = require('node:test');
const assert = require('node:assert/strict');
const accounting = require('./accountingDomain');
const cuadratura = require('./cuadraturaEngine');

test('cuadratura integral OK cuando Cartola, RCV, Mayor, F29, Saldos a Favor y Nómina coinciden', () => {
    const cliente = { id: '75.546.123-6', rut: '75.546.123-6', razonSocial: 'Empresa Test Efímera', regimenTributario: '14 D3' };
    const v1 = { id: 'v1', TIPO: 'VENTA', TIPO_DTE: '33', FOLIO: '142', FECHA: '2026-12-22', 'MES_AÑO': '2026-12', RUT_RECEPTOR: '77.888.999-K', NETO: 150000, IVA: 28500, TOTAL: 178500, montoPagado: 178500, saldoPendiente: 0, estado: 'CONCILIADO' };
    const c1 = { id: 'c1', TIPO: 'COMPRA', TIPO_DTE: '33', FOLIO: '2385', FECHA: '2026-12-22', 'MES_AÑO': '2026-12', RUT_EMISOR: '76.543.210-8', NETO: 120000, IVA: 22800, TOTAL: 142800, montoPagado: 142800, saldoPendiente: 0, estado: 'CONCILIADO' };
    const nc1 = { id: 'nc1', TIPO: 'COMPRA', TIPO_DTE: '61', FOLIO: '55', facturaReferenciaFolio: '2385', FECHA: '2026-12-22', 'MES_AÑO': '2026-12', RUT_EMISOR: '76.543.210-8', NETO: 10000, IVA: 1900, TOTAL: 11900 };

    const asientos = [v1, c1, nc1].map(f => ({
        id: `as-${f.id}`,
        ...accounting.buildInvoiceAsiento({ clienteId: cliente.id, cliente, factura: { ...f, _firestoreId: f.id }, periodo: '2026-12', accounts: [] }).value
    }));

    const movimientos = [
        { id: 'm1', fecha: '2026-12-22', numeroOperacion: '8845120', glosaBanco: 'Pago Fact 142', monto: 178500, cargoAbono: 'ABONO', conciliado: true },
        { id: 'm2', fecha: '2026-12-22', numeroOperacion: '8845394', glosaBanco: 'Pago Fact 2385', monto: 142800, cargoAbono: 'CARGO', conciliado: true }
    ];
    const cartolas = [{ periodo: '2026-12', saldoInicial: 500000, saldoFinal: 535700 }];
    const saldosFavor = [{ id: 'sf-1', tipoContraparte: 'PROVEEDOR', saldoDisponible: 11900, estado: 'DISPONIBLE' }];
    const liquidaciones = [{ clienteId: cliente.id, trabajadorId: '18.111.111-1', periodo: '2026-12', liquidacion: { liquido_pago: 650000, impuesto_unico: 0 } }];

    const res = cuadratura.evaluateClientPeriodCuadratura({
        clienteId: cliente.id,
        cliente,
        periodo: '2026-12',
        facturas: [v1, c1, nc1],
        asientos,
        movimientos,
        cartolas,
        liquidaciones,
        saldosFavor,
        tasaPPM: 0.0025,
        remanenteAnterior: 0
    });

    assert.equal(res.success, true);
    assert.equal(res.value.estadoGlobal, 'OK');
    assert.equal(res.value.checks.every(c => c.estado === 'OK'), true);
    assert.equal(res.value.checks[1].detalle.f29CreditoMes, 20900);
    assert.equal(res.value.checks[1].detalle.mayorIvaCredito, 20900);
    assert.equal(res.value.checks[2].detalle.totalSaldosFavor, 11900);
});

test('cuadratura integral detecta FALLA si hay descuadre de cartola, DTE sin asiento o liquidación duplicada', () => {
    const cliente = { id: '75.546.123-6', rut: '75.546.123-6', razonSocial: 'Empresa Test' };
    const v1 = { id: 'v1', TIPO: 'VENTA', TIPO_DTE: '33', FOLIO: '142', FECHA: '2026-12-22', 'MES_AÑO': '2026-12', RUT_RECEPTOR: '77.888.999-K', NETO: 150000, IVA: 28500, TOTAL: 178500 };

    const res = cuadratura.evaluateClientPeriodCuadratura({
        clienteId: cliente.id,
        cliente,
        periodo: '2026-12',
        facturas: [v1],
        asientos: [], // DTE sin asiento!
        movimientos: [{ id: 'm1', fecha: '2026-12-22', glosaBanco: 'Abono', monto: 178500, cargoAbono: 'ABONO', conciliado: false }],
        cartolas: [{ periodo: '2026-12', saldoInicial: 500000, saldoFinal: 535700 }], // Descuadrado!
        liquidaciones: [
            { clienteId: cliente.id, trabajadorId: '18.111.111-1', periodo: '2026-12', liquidacion: { liquido_pago: 650000, impuesto_unico: 0 } },
            { clienteId: cliente.id, trabajadorId: '18.111.111-1', periodo: '2026-12', liquidacion: { liquido_pago: 650000, impuesto_unico: 0 } } // Duplicada!
        ],
        tasaPPM: 0
    });

    assert.equal(res.value.estadoGlobal, 'FALLA');
    assert.equal(res.value.checks[0].estado, 'FALLA'); // Cartola
    assert.equal(res.value.checks[1].estado, 'FALLA'); // RCV vs Mayor
    assert.equal(res.value.checks[3].estado, 'FALLA'); // Nómina duplicada
});
