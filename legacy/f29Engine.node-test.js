const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const f29 = require('./f29Engine');
const cuadratura = require('./cuadraturaEngine');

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

test('Regresión 1: Factor de Uso Común explícito del período prevalece sobre rawDoc.factorUsoComun=1', () => {
    const compraUsoComunConDefault = {
        id: 'c-uc',
        TIPO: 'COMPRA',
        TIPO_DTE: '33',
        FOLIO: '501',
        FECHA: '2026-12-10',
        'MES_AÑO': '2026-12',
        NETO: 100000,
        IVA: 19000,
        TOTAL: 119000,
        tratamientoIva: 'uso_comun',
        factorUsoComun: 1
    };

    const res = f29.calculateF29FromRecords({
        periodo: '2026-12',
        facturas: [compraUsoComunConDefault],
        factorUsoComun: 0.6
    });
    assert.equal(res.success, true);
    // 19.000 * 0.60 = 11.400 crédito; 7.600 no recuperable
    assert.equal(res.value.ivaCompras, 11400);
    assert.equal(res.value.ivaUsoComun, 11400);
    assert.equal(res.value.ivaNoRecuperable, 7600);
});

test('Regresión 2: Remanente Cód. 504 prioriza UTM sin doble reajuste y cuadra con cuadraturaEngine', () => {
    // Primera carga: arrastre desde cierre previo con remanenteSiguienteUtm = 1.50 UTM y utmActual = 70.000 => $105.000
    const first = f29.calculateF29FromRecords({
        periodo: '2026-12',
        facturas: [],
        remanenteAnterior: 100000,
        remanenteAnteriorUtm: 1.5,
        utmAnterior: 68000,
        utmActual: 70000,
        remanenteEsManual: false
    });
    assert.equal(first.value.remanenteAnterior, 105000);

    // Recálculo con monto ya reajustado en input (remanenteEsManual=true) => NO vuelve a reajustar
    const recalc = f29.calculateF29FromRecords({
        periodo: '2026-12',
        facturas: [],
        remanenteAnterior: 105000,
        remanenteAnteriorUtm: 1.5,
        utmAnterior: 68000,
        utmActual: 70000,
        remanenteEsManual: true
    });
    assert.equal(recalc.value.remanenteAnterior, 105000);

    // Sin UTM => no divide por 0, conserva pesos
    const sinUtm = f29.calculateF29FromRecords({
        periodo: '2026-12',
        facturas: [],
        remanenteAnterior: 100000,
        utmAnterior: 0,
        utmActual: 0,
        remanenteEsManual: false
    });
    assert.equal(sinUtm.value.remanenteAnterior, 100000);
    assert.equal(sinUtm.value.remanenteSiguienteUtm, 0);

    // cuadraturaEngine alinea diffRemanente usando el mismo reajuste UTM
    const cuad = cuadratura.evaluateClientPeriodCuadratura({
        clienteId: '77.777.777-9',
        cliente: { rut: '77.777.777-9', tasaPPM: 0.0025 },
        periodo: '2026-12',
        f29Previo: { mesAno: '2026-11', remanenteSiguiente: 100000, remanenteSiguienteUtm: 1.5, utmActual: 68000 },
        f29Guardado: { mesAno: '2026-12', remanenteAnterior: 105000, utmActual: 70000, totalPagarF29: 0, estado: 'borrador' },
        utmActual: 70000,
        utmAnterior: 68000
    });
    assert.equal(cuad.success, true);
    const checkRem = cuad.value.checks.find(c => c.nombre.includes('PPM/Remanente'));
    assert.equal(checkRem.estado, 'OK');
    assert.equal(checkRem.diferencia, 0);
});

test('Regresión 3: SEGUNDA_CATEGORIA_HONORARIOS no calcula IVA ni PPM y server.js bloquea con 422', () => {
    const cliHon = { regimenTributario: 'SEGUNDA_CATEGORIA_HONORARIOS', afectoIVA: false };
    assert.equal(f29.inferDefaultPpmRate(cliHon), 0);

    const res = f29.calculateF29FromRecords({
        periodo: '2026-12',
        cliente: cliHon,
        facturas: [
            { id: 'v1', TIPO: 'VENTA', TIPO_DTE: '33', FOLIO: '10', FECHA: '2026-12-10', 'MES_AÑO': '2026-12', NETO: 100000, IVA: 19000, TOTAL: 119000 },
            { id: 'c1', TIPO: 'COMPRA', TIPO_DTE: '33', FOLIO: '20', FECHA: '2026-12-10', 'MES_AÑO': '2026-12', NETO: 50000, IVA: 9500, TOTAL: 59500 }
        ],
        remanenteAnterior: 50000
    });
    assert.equal(res.success, true);
    assert.equal(res.value.ivaVentas, 0);
    assert.equal(res.value.ivaCompras, 0);
    assert.equal(res.value.creditoFiscalTotal, 0);
    assert.equal(res.value.ppm, 0);
    assert.equal(res.value.tasaPPM, 0);
    assert.ok(res.value.advertencias.some(a => a.includes('SEGUNDA_CATEGORIA_HONORARIOS')));

    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    assert.ok(serverSrc.includes('F29_NOT_APPLICABLE_HONORARIOS'));
    assert.ok(serverSrc.includes('f29Engine.isSegundaCategoriaHonorarios(client.data)'));
});

test('Regresión 4: Cód. 151 usa escala Ley 21.133 por año solo en BH COMPRA, excluye borradores/rechazados y advierte exceso NC', () => {
    // Año 2027 => Ley 21.133 tasa 16%
    const res = f29.calculateF29FromRecords({
        periodo: '2027-03',
        cliente: { regimenTributario: 'PRO_PYME_GENERAL', afectoIVA: true },
        facturas: [
            // BH recibida (COMPRA) sin IVA explícito => 16% de $100.000 = $16.000
            { id: 'bh-comp', TIPO: 'COMPRA', TIPO_DTE: 'BH', FOLIO: '1', FECHA: '2027-03-05', 'MES_AÑO': '2027-03', NETO: 100000, IVA: 0, TOTAL: 100000 },
            // BH emitida (VENTA) => NO debe sumar a Cód. 151
            { id: 'bh-vent', TIPO: 'VENTA', TIPO_DTE: 'BH', FOLIO: '2', FECHA: '2027-03-06', 'MES_AÑO': '2027-03', NETO: 200000, IVA: 32000, TOTAL: 200000 },
            // Factura en borrador y rechazada => excluidas
            { id: 'borr', TIPO: 'VENTA', TIPO_DTE: '33', FOLIO: '3', FECHA: '2027-03-07', 'MES_AÑO': '2027-03', NETO: 500000, IVA: 95000, TOTAL: 595000, estado: 'borrador' },
            { id: 'rech', TIPO: 'COMPRA', TIPO_DTE: '33', FOLIO: '4', FECHA: '2027-03-08', 'MES_AÑO': '2027-03', NETO: 500000, IVA: 95000, TOTAL: 595000, estado: 'rechazado' },
            // NC de venta superior a ventas del mes => genera advertencia
            { id: 'nc-ex', TIPO: 'VENTA', TIPO_DTE: '61', FOLIO: '5', FECHA: '2027-03-10', 'MES_AÑO': '2027-03', NETO: 50000, IVA: 9500, TOTAL: 59500 }
        ],
        liquidaciones: [
            { periodo: '2027-03', estado: 'emitida', liquidacion: { impuesto_unico: 15000 } },
            { periodo: '2027-03', estado: 'borrador', liquidacion: { impuesto_unico: 99000 } },
            { periodo: '2027-03', estado: 'anulada', liquidacion: { impuesto_unico: 88000 } }
        ]
    });

    assert.equal(res.success, true);
    assert.equal(res.value.retencionHonorarios, 16000);
    assert.equal(res.value.codigos[151].monto, 16000);
    assert.equal(res.value.impuestoUnico, 15000);
    assert.equal(res.value.codigos[48].monto, 15000);
    assert.equal(res.value.ivaVentas, 0);
    assert.equal(res.value.resumenDocumentos.omitidosAnulados, 2);
    assert.ok(res.value.advertencias.some(a => a.includes('Notas de Crédito de venta superan')));
});

test('Pro Pyme Transparente (Art. 14 D N° 8): tasa PPM 0.2% (<=50k UF), 0.5% (>50k UF) y aviso DJ 1947', () => {
    const cli14D8 = { regimenTributario: 'PRO_PYME_TRANSPARENTE', afectoIVA: true };
    assert.equal(f29.inferDefaultPpmRate(cli14D8), 0.002);
    assert.equal(f29.inferDefaultPpmRate({ ...cli14D8, ingresosAnioAnteriorUf: 55000 }), 0.005);

    const res = f29.calculateF29FromRecords({
        periodo: '2026-08',
        cliente: cli14D8,
        facturas: [
            { id: 'v1', TIPO: 'VENTA', TIPO_DTE: '33', FOLIO: '101', FECHA: '2026-08-10', 'MES_AÑO': '2026-08', NETO: 5000000, IVA: 950000, TOTAL: 5950000 }
        ]
    });
    assert.equal(res.success, true);
    assert.equal(res.value.tasaPPM, 0.002);
    assert.equal(res.value.ppm, 10000);
    assert.equal(res.value.ivaAPagar, 950000);
    assert.ok(res.value.advertencias.some(a => a.includes('Pro Pyme Transparente') && a.includes('DJ 1947')));
});

test('Régimen General Semi-Integrado (Art. 14 A): tasa PPM por defecto 1.0% y nota Art. 84 letra a)', () => {
    const cli14A = { regimenTributario: 'REGIMEN_GENERAL', afectoIVA: true };
    assert.equal(f29.inferDefaultPpmRate(cli14A), 0.01);

    const res = f29.calculateF29FromRecords({
        periodo: '2026-09',
        cliente: cli14A,
        facturas: [
            { id: 'v1', TIPO: 'VENTA', TIPO_DTE: '33', FOLIO: '201', FECHA: '2026-09-10', 'MES_AÑO': '2026-09', NETO: 10000000, IVA: 1900000, TOTAL: 11900000 }
        ]
    });
    assert.equal(res.success, true);
    assert.equal(res.value.tasaPPM, 0.01);
    assert.equal(res.value.ppm, 100000);
    assert.ok(res.value.advertencias.some(a => a.includes('14 A') && a.includes('Art. 84')));
});
