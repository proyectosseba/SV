const test = require('node:test');
const assert = require('node:assert/strict');
const rec = require('./reconciliationEngine');

test('normaliza fechas chilenas DD/MM/YYYY y montos desde vista previa de cartola', () => {
    const movVenta = rec.normalizeBankMovement({
        fecha: '22/12/2026',
        descripcion: 'Transferencia pago Factura N° 000142',
        monto: 178500,
        tipo: 'INGRESO'
    });
    const movCompra = rec.normalizeBankMovement({
        fecha: '22/12/2026',
        descripcion: 'Pago proveedor factura 2385',
        monto: -142800,
        tipo: 'EGRESO'
    });

    assert.deepEqual(movVenta, {
        fecha: '2026-12-22',
        glosaBanco: 'Transferencia pago Factura N° 000142',
        monto: 178500,
        cargoAbono: 'ABONO'
    });
    assert.deepEqual(movCompra, {
        fecha: '2026-12-22',
        glosaBanco: 'Pago proveedor factura 2385',
        monto: 142800,
        cargoAbono: 'CARGO'
    });
});

test('concilia automáticamente movimientos con DTEs en mayúscula por folio, monto y fecha DD/MM/YYYY', () => {
    const movimientos = [
        { id: 'm1', fecha: '22/12/2026', glosaBanco: 'Transferencia Factura N° 000142', monto: 178500, cargoAbono: 'ABONO' },
        { id: 'm2', fecha: '22/12/2026', glosaBanco: 'Pago proveedor 2385', monto: 142800, cargoAbono: 'CARGO' }
    ];
    const facturas = [
        rec.normalizePendingInvoice('f-venta', {
            TIPO: 'VENTA',
            FOLIO: '142',
            TOTAL: 178500,
            FECHA_EMISION: '2026-12-22',
            RAZON_SOCIAL_RECEPTOR: 'Cliente Demo SpA'
        }),
        rec.normalizePendingInvoice('f-compra', {
            TIPO: 'COMPRA',
            FOLIO: '2385',
            TOTAL: 142800,
            FECHA_EMISION: '2026-12-22',
            RAZON_SOCIAL_EMISOR: 'Proveedor Demo Ltda'
        })
    ];

    const { matches, movimientosRestantes } = rec.matchMovementsToInvoices(movimientos, facturas);

    assert.equal(matches.length, 2);
    assert.equal(movimientosRestantes.length, 0);
    assert.equal(matches.find(m => m.movimientoId === 'm1').facturaId, 'f-venta');
    assert.equal(matches.find(m => m.movimientoId === 'm1').confianza, 'alta');
    assert.equal(matches.find(m => m.movimientoId === 'm2').facturaId, 'f-compra');
    assert.equal(matches.find(m => m.movimientoId === 'm2').confianza, 'alta');
});

test('evita falsos duplicados y genera clave estable de movimiento bancario', () => {
    const keyA = rec.bankMovementKey({ fecha: '22/12/2026', descripcion: 'Pago 2385', monto: -142800, tipo: 'EGRESO' });
    const keyB = rec.bankMovementKey({ fecha: '2026-12-22', glosaBanco: 'pago 2385', monto: 142800, cargoAbono: 'CARGO' });
    const keyC = rec.bankMovementKey({ fecha: '2026-12-22', glosaBanco: 'pago 2385', monto: 142800, cargoAbono: 'ABONO' });

    assert.equal(keyA, keyB);
    assert.notEqual(keyA, keyC);
});
