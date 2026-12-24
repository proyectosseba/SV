const test = require('node:test');
const assert = require('node:assert/strict');
const f29 = require('./f29Engine');

test('calcula F29 con ventas, compras, notas de crédito, remanente, PPM e impuesto único', () => {
    const result = f29.calculateF29FromRecords({
        periodo: '2026-12',
        cliente: { regimenTributario: '14 D N3 - Pro Pyme General', afectoIVA: true },
        facturas: [
            { id: 'v1', TIPO: 'VENTA', TIPO_DTE: '33', FOLIO: '142', FECHA: '2026-12-22', 'MES_AÑO': '2026-12', NETO: 150000, IVA: 28500, TOTAL: 178500 },
            { id: 'nc1', TIPO: 'VENTA', TIPO_DTE: '61', FOLIO: '15', FECHA: '2026-12-23', 'MES_AÑO': '2026-12', NETO: 50000, IVA: 9500, TOTAL: 59500 },
            { id: 'c1', TIPO: 'COMPRA', TIPO_DTE: '33', FOLIO: '2385', FECHA: '2026-12-22', 'MES_AÑO': '2026-12', NETO: 120000, IVA: 22800, TOTAL: 142800 },
            { id: 'anulada', TIPO: 'VENTA', TIPO_DTE: '33', FOLIO: '999', FECHA: '2026-12-20', 'MES_AÑO': '2026-12', NETO: 999999, IVA: 190000, TOTAL: 1189999, estado: 'Anulada' },
            { id: 'otro-mes', TIPO: 'VENTA', TIPO_DTE: '33', FOLIO: '10', FECHA: '2026-11-10', 'MES_AÑO': '2026-11', NETO: 500000, IVA: 95000, TOTAL: 595000 }
        ],
        liquidaciones: [
            { periodo: '2026-12', liquidacion: { impuesto_unico: 12500 } }
        ],
        remanenteAnterior: 10000,
        tasaPPM: 0.0025,
        utmActual: 68000
    });

    assert.equal(result.success, true);
    const v = result.value;
    // Ventas netas = 150.000 - 50.000 = 100.000; Débito = 28.500 - 9.500 = 19.000
    assert.equal(v.ventasNetas, 100000);
    assert.equal(v.ivaVentas, 19000);
    // Compras netas = 120.000; Crédito mes = 22.800 + Remanente 10.000 = 32.800
    assert.equal(v.comprasNetas, 120000);
    assert.equal(v.creditoFiscalTotal, 32800);
    // IVA a pagar = 0, Remanente siguiente = 32.800 - 19.000 = 13.800
    assert.equal(v.ivaAPagar, 0);
    assert.equal(v.remanenteSiguiente, 13800);
    // PPM = 100.000 * 0.0025 = 250; Impuesto único = 12.500; Total = 12.750
    assert.equal(v.ppm, 250);
    assert.equal(v.impuestoUnico, 12500);
    assert.equal(v.totalPagarF29, 12750);
    assert.equal(v.resumenDocumentos.omitidosAnulados, 1);
});

test('contrasta cálculo SV contra propuesta SII detectando cuadratura y diferencias', () => {
    const calc = f29.calculateF29FromRecords({
        periodo: '2026-12',
        facturas: [
            { id: 'v1', TIPO: 'VENTA', TIPO_DTE: '33', FOLIO: '142', FECHA: '2026-12-22', 'MES_AÑO': '2026-12', NETO: 150000, IVA: 28500, TOTAL: 178500 },
            { id: 'c1', TIPO: 'COMPRA', TIPO_DTE: '33', FOLIO: '2385', FECHA: '2026-12-22', 'MES_AÑO': '2026-12', NETO: 120000, IVA: 22800, TOTAL: 142800 }
        ],
        tasaPPM: 0.0025
    }).value;

    const exact = f29.contrastWithSiiProposal(calc, {
        538: 28500,
        504: 0,
        537: 22800,
        89: 5700,
        77: 0,
        62: 375,
        48: 0,
        151: 0,
        91: 6075
    });
    assert.equal(exact.estadoGlobal, 'CUADRADO');
    assert.equal(exact.diferenciasCount, 0);

    const diff = f29.contrastWithSiiProposal(calc, {
        538: 30000,
        537: 22800,
        91: 7575
    });
    assert.equal(diff.estadoGlobal, 'CON_DIFERENCIAS');
    assert.equal(diff.diferenciasCount, 2);
    assert.equal(diff.lineas.find(l => l.codigo === '538').diferencia, -1500);
    assert.equal(diff.lineas.find(l => l.codigo === '538').estado, 'DIFERENCIA');
});

test('calcula período anterior correctamente incluyendo cambio de año', () => {
    assert.equal(f29.previousPeriodo('2026-12'), '2026-11');
    assert.equal(f29.previousPeriodo('2026-01'), '2025-12');
});
