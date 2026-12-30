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

test('cruza abonos bancarios contra Boletas de Honorarios (pendientes y ya cobradas sin vínculo banco)', () => {
    const movimientos = [
        { id: 'm-bhe42', fecha: '07/12/2026', glosaBanco: 'TEF RECIBIDA INVERSIONES PACIFICO LTDA BHE 42', monto: 1695000, cargoAbono: 'ABONO' },
        { id: 'm-bhe43', fecha: '23/12/2026', glosaBanco: 'TEF RECIBIDA COMERCIAL ANDINA S.A. BHE 43', monto: 1271250, cargoAbono: 'ABONO' },
        { id: 'm-gasto', fecha: '09/12/2026', glosaBanco: 'PAGO AUTOMATICO PAC INTERNET FIBRA OPTICA', monto: 34990, cargoAbono: 'CARGO' }
    ];
    const honorarios = [
        { id: 'bhe-42', folio: '42', fecha: '2026-12-05', nombreReceptor: 'Inversiones Pacífico Ltda', montoLiquido: 1695000, montoCobrado: 1695000, saldoPendiente: 0, estado: 'COBRADO' },
        { id: 'bhe-43', folio: '43', fecha: '2026-12-22', nombreReceptor: 'Comercial Andina S.A', montoLiquido: 1271250, montoCobrado: 0, saldoPendiente: 1271250, estado: 'PENDIENTE' }
    ];

    const { matches, movimientosRestantes } = rec.matchMovementsToHonorarios(movimientos, honorarios);
    assert.equal(matches.length, 2);
    assert.equal(movimientosRestantes.length, 1);
    assert.equal(movimientosRestantes[0].id, 'm-gasto');

    const m42 = matches.find(m => m.movimientoId === 'm-bhe42');
    assert.equal(m42.tipoMatch, 'honorario');
    assert.equal(m42.boletaId, 'bhe-42');
    assert.equal(m42.yaCobrada, true);

    const m43 = matches.find(m => m.movimientoId === 'm-bhe43');
    assert.equal(m43.tipoMatch, 'honorario');
    assert.equal(m43.boletaId, 'bhe-43');
    assert.equal(m43.yaCobrada, false);
});

test('cruza cargos bancarios contra Liquidaciones de Remuneraciones y F29', () => {
    const movimientos = [
        { id: 'm-sueldo', fecha: '30/12/2026', glosaBanco: 'TRANSFERENCIA SUELDO JUAN PEREZ DICIEMBRE', monto: 780000, cargoAbono: 'CARGO' },
        { id: 'm-f29', fecha: '20/12/2026', glosaBanco: 'PAGO TGR FORMULARIO 29 SII', monto: 245000, cargoAbono: 'CARGO' }
    ];
    const liquidaciones = [
        { id: '2026-12_11111111-1', periodo: '2026-12', trabajadorNombre: 'Juan Pérez', liquidacion: { liquido_pago: 780000 } }
    ];
    const impuestos = [
        { id: '2026-11', mesAno: '2026-11', totalPagarF29: 245000 }
    ];

    const liqRes = rec.matchMovementsToLiquidaciones(movimientos, liquidaciones);
    assert.equal(liqRes.matches.length, 1);
    assert.equal(liqRes.matches[0].tipoMatch, 'remuneracion');
    assert.equal(liqRes.matches[0].liquidacionId, '2026-12_11111111-1');

    const f29Res = rec.matchMovementsToF29(liqRes.movimientosRestantes, impuestos);
    assert.equal(f29Res.matches.length, 1);
    assert.equal(f29Res.matches[0].tipoMatch, 'f29');
    assert.equal(f29Res.matches[0].f29Periodo, '2026-11');
    assert.equal(f29Res.movimientosRestantes.length, 0);
});

test('deduplica movimientos bancarios idénticos aunque varíen tildes o puntuación en la glosa', () => {
    const k1 = rec.bankMovementKey({ fecha: '2026-12-07', glosaBanco: 'TEF RECIBIDA INVERSIONES PACÍFICO LTDA - BHE 42', monto: 1695000, cargoAbono: 'ABONO' });
    const k2 = rec.bankMovementKey({ fecha: '2026-12-07', glosaBanco: 'tef recibida inversiones pacifico ltda bhe 42', monto: 1695000, cargoAbono: 'ABONO' });
    assert.equal(k1, k2);
});

test('cruza cargos bancarios contra Boletas de Honorarios RECIBIDAS (2106)', () => {
    const movs = [
        { id: 'm-bhe-rec', fecha: '2026-12-18', glosaBanco: 'TEF PAGO BHE 99 CONSULTORA SUR', monto: 420000, cargoAbono: 'CARGO' }
    ];
    const boletas = [
        { id: 'bhe-99', folio: '99', tipo: 'RECIBIDA', fecha: '2026-12-15', nombreReceptor: 'Consultora Sur', montoLiquido: 420000, saldoPendiente: 420000 }
    ];
    const res = rec.matchMovementsToHonorarios(movs, boletas);
    assert.equal(res.matches.length, 1);
    assert.equal(res.matches[0].tipoMatch, 'honorario');
    assert.equal(res.matches[0].boletaId, 'bhe-99');
    assert.equal(res.movimientosRestantes.length, 0);
});
