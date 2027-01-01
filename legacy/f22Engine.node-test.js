'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const f22Engine = require('./f22Engine.js');

test('F22 Pro Pyme General (14 D3): calcula RLI desde asientos contabilizados, excluye borradores y rebaja PPM F29', () => {
    const asientos = [
        {
            id: 'a1',
            fecha: '2026-06-15',
            periodo: '2026-06',
            estadoAsiento: 'CONTABILIZADO',
            numeroCorrelativo: '2026-0001',
            movimientos: [
                { cuentaCodigo: '1103', cuentaNombre: 'Clientes', debe: 11900000, haber: 0 },
                { cuentaCodigo: '4101', cuentaNombre: 'Ingresos por Ventas', debe: 0, haber: 10000000 },
                { cuentaCodigo: '2103', cuentaNombre: 'IVA Débito Fiscal', debe: 0, haber: 1900000 }
            ]
        },
        {
            id: 'a2',
            fecha: '2026-07-10',
            periodo: '2026-07',
            estadoAsiento: 'CONTABILIZADO',
            numeroCorrelativo: '2026-0002',
            movimientos: [
                { cuentaCodigo: '5103', cuentaNombre: 'Gastos Generales', debe: 4000000, haber: 0 },
                { cuentaCodigo: '1101', cuentaNombre: 'Banco', debe: 0, haber: 4000000 }
            ]
        },
        {
            id: 'a3-borrador',
            fecha: '2026-08-01',
            periodo: '2026-08',
            estadoAsiento: 'BORRADOR',
            movimientos: [
                { cuentaCodigo: '5103', cuentaNombre: 'Gastos Generales', debe: 9000000, haber: 0 },
                { cuentaCodigo: '1101', cuentaNombre: 'Banco', debe: 0, haber: 9000000 }
            ]
        }
    ];

    const impuestosF29 = [
        { id: '2026-06', mesAno: '2026-06', ppm: 250000, estado: 'declarado' },
        { id: '2026-07', mesAno: '2026-07', ppm: 150000, estado: 'pagado' },
        { id: '2025-12', mesAno: '2025-12', ppm: 999999, estado: 'declarado' } // otro año
    ];

    const res = f22Engine.calculateF22FromRecords({
        anioComercial: 2026,
        regimenTributario: 'PRO_PYME_GENERAL',
        asientos,
        impuestosF29,
        ejercicio: { saldosIniciales: { perdidaTributariaArrastre: 500000 } },
        ajustes: {
            agregadosGastosRechazados: 200000,
            deduccionesTributarias: 100000,
            creditoActivoFijo: 50000,
            ppmAdicional: 100000
        }
    });

    assert.equal(res.anioComercial, 2026);
    assert.equal(res.anioTributario, 2027);
    assert.equal(res.fuenteIngresos, 'CONTABILIDAD');
    assert.equal(res.calculo.ingresosTributarios, 10000000);
    assert.equal(res.calculo.egresosTributarios, 4000000);
    // RLI = 10.000.000 - 4.000.000 + 200.000 - 100.000 - 500.000 = 5.600.000
    assert.equal(res.calculo.baseImponibleRli, 5600000);
    // IDPC 12.5% (Ley 21.578 AC 2026) = 700.000
    assert.equal(res.calculo.tasaIdpc, 12.5);
    assert.equal(res.calculo.impuestoDeterminado, 700000);
    // Crédito AF 50.000 -> IDPC neto 650.000; PPM = 400.000 + 100.000 = 500.000 -> Pagar = 150.000
    assert.equal(res.calculo.totalPpm, 500000);
    assert.equal(res.calculo.impuestoAPagar, 150000);
    assert.equal(res.calculo.devolucionSolicitada, 0);
    assert.ok(res.alertas.some(a => a.codigo === 'ASIENTOS_BORRADOR'));
    assert.ok(res.alertas.some(a => a.codigo === 'F29_INCOMPLETOS_ANIO'));
});

test('F22 Pro Pyme Transparente (14 D8): exento de IDPC, asigna base a socios y devuelve PPM íntegro', () => {
    const res = f22Engine.calculateF22FromRecords({
        anioComercial: 2026,
        regimenTributario: 'Pro Pyme Transparente (14 D8)',
        facturas: [
            { TIPO: 'VENTA', TIPO_DTE: 33, FECHA: '2026-05-10', NETO: 8000000, IVA: 1520000, TOTAL: 9520000 },
            { TIPO: 'COMPRA', TIPO_DTE: 33, FECHA: '2026-05-20', NETO: 3000000, IVA: 570000, TOTAL: 3570000 }
        ],
        impuestosF29: [
            { mesAno: '2026-05', ppm: 180000, estado: 'declarado' }
        ]
    });

    assert.equal(res.regimen.codigo, f22Engine.REGIMEN_PRO_PYME_TRANSPARENTE);
    assert.equal(res.calculo.baseImponibleRli, 5000000);
    assert.equal(res.calculo.baseAsignableSocios, 5000000);
    assert.equal(res.calculo.impuestoDeterminado, 0);
    assert.equal(res.calculo.impuestoAPagar, 0);
    assert.equal(res.calculo.devolucionSolicitada, 180000);
    assert.ok(res.alertas.some(a => a.codigo === 'PRO_PYME_TRANSPARENTE_DJ1947'));
});

test('F22 Régimen General (14 A): tasa 27% y cálculo de pérdida tributaria del ejercicio', () => {
    const res = f22Engine.calculateF22FromRecords({
        anioComercial: 2026,
        regimenTributario: 'REGIMEN_GENERAL',
        facturas: [
            { TIPO: 'VENTA', TIPO_DTE: 33, FECHA: '2026-03-10', NETO: 2000000, IVA: 380000, TOTAL: 2380000 },
            { TIPO: 'COMPRA', TIPO_DTE: 33, FECHA: '2026-03-15', NETO: 3500000, IVA: 665000, TOTAL: 4165000 }
        ],
        impuestosF29: [
            { mesAno: '2026-03', ppm: 90000, estado: 'declarado' }
        ]
    });

    assert.equal(res.calculo.tasaIdpc, 27);
    assert.equal(res.calculo.baseImponibleRli, 0);
    assert.equal(res.calculo.perdidaTributariaEjercicio, 1500000);
    assert.equal(res.calculo.impuestoDeterminado, 0);
    assert.equal(res.calculo.devolucionSolicitada, 90000);
    assert.ok(res.alertas.some(a => a.codigo === 'PERDIDA_TRIBUTARIA_GENERADA'));
});

test('F22 Segunda Categoría (Honorarios): aplica gasto presunto 30% con tope 15 UTA, IGC Art. 52 y retenciones BHE', () => {
    const honorarios = [
        { tipo: 'EMITIDA', fecha: '2026-02-15', montoBruto: 10000000, montoRetencion: 1525000, estado: 'COBRADO' },
        { tipo: 'EMITIDA', fecha: '2026-09-10', montoBruto: 10000000, montoRetencion: 1525000, estado: 'PENDIENTE' },
        { tipo: 'EMITIDA', fecha: '2026-10-01', montoBruto: 5000000, montoRetencion: 762500, estado: 'ANULADA' },
        { tipo: 'RECIBIDA', fecha: '2026-04-01', montoBruto: 2000000, montoRetencion: 305000, estado: 'COBRADO' }
    ];

    // UTM diciembre = 70.000 -> UTA = 840.000 -> 13.5 UTA = 11.340.000 (tramo exento)
    // Bruto = 20.000.000 -> Gasto presunto 30% = 6.000.000 (< 15 UTA = 12.600.000) -> Base = 14.000.000 (Tramo 2: 4% - 0.54 UTA)
    // IGC = 14.000.000 * 0.04 - round(0.54 * 840.000) = 560.000 - 453.600 = 106.400
    // Retenciones = 3.050.000 -> Devolución = 3.050.000 - 106.400 = 2.943.600
    const res = f22Engine.calculateF22FromRecords({
        anioComercial: 2026,
        regimenTributario: 'SEGUNDA_CATEGORIA_HONORARIOS',
        honorarios,
        ajustes: { utmDiciembre: 70000, tipoGastoHonorarios: 'PRESUNTO_30' }
    });

    assert.equal(res.calculo.ingresosTributarios, 20000000);
    assert.equal(res.calculo.egresosTributarios, 6000000);
    assert.equal(res.calculo.baseImponibleRli, 14000000);
    assert.equal(res.calculo.impuestoDeterminado, 106400);
    assert.equal(res.calculo.retencionesHonorarios, 3050000);
    assert.equal(res.calculo.impuestoAPagar, 0);
    assert.equal(res.calculo.devolucionSolicitada, 2943600);
});

test('F22 Contraste SII: detecta CUADRADO y CON_DIFERENCIAS línea por línea', () => {
    const resDiff = f22Engine.calculateF22FromRecords({
        anioComercial: 2026,
        regimenTributario: 'PRO_PYME_GENERAL',
        facturas: [{ TIPO: 'VENTA', TIPO_DTE: 33, FECHA: '2026-06-01', NETO: 1000000, IVA: 190000, TOTAL: 1190000 }],
        propuestaSii: { '1400': 1000000, '18': 100000 } // SV IDPC = 125.000 vs SII 100.000
    });
    assert.equal(resDiff.contrasteEstado, 'CON_DIFERENCIAS');
    assert.equal(resDiff.contrasteDiferencias, 1);

    const resOk = f22Engine.calculateF22FromRecords({
        anioComercial: 2026,
        regimenTributario: 'PRO_PYME_GENERAL',
        facturas: [{ TIPO: 'VENTA', TIPO_DTE: 33, FECHA: '2026-06-01', NETO: 1000000, IVA: 190000, TOTAL: 1190000 }],
        propuestaSii: { '1400': 1000000, '18': 125000 }
    });
    assert.equal(resOk.contrasteEstado, 'CUADRADO');
    assert.equal(resOk.contrasteDiferencias, 0);
});

test('Contrato full-stack F22: endpoints en server.js, pestañas en admin.html y lógica en js/admin.js', () => {
    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    const htmlSrc = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
    const adminJsSrc = fs.readFileSync(path.join(__dirname, 'js', 'admin.js'), 'utf8');

    assert.match(serverSrc, /app\.post\('\/api\/admin\/f22\/calcular'/);
    assert.match(serverSrc, /app\.post\('\/api\/admin\/f22\/guardar'/);
    assert.match(serverSrc, /app\.get\('\/api\/admin\/f22\/historial'/);
    assert.match(htmlSrc, /id="imp-tab-f29"/);
    assert.match(htmlSrc, /id="imp-tab-f22"/);
    assert.match(htmlSrc, /id="f22-contraste-body"/);
    assert.match(adminJsSrc, /window\.switchImpuestosTab\s*=/);
    assert.match(adminJsSrc, /window\.calcularF22DesdeRegistros\s*=/);
    assert.match(adminJsSrc, /window\.guardarF22Admin\s*=/);
    assert.match(htmlSrc, /id="f22-dj1947-card"/);
    assert.match(adminJsSrc, /window\.exportarDj1947Csv\s*=/);
});

test('F22 Pro Pyme Transparente (14 D8) — DJ 1947 distribuye pesos enteros CLP exactos sin descuadre por redondeo', () => {
    const res = f22Engine.calculateF22FromRecords({
        anioComercial: 2026,
        regimenTributario: 'PRO_PYME_TRANSPARENTE',
        facturas: [
            { TIPO: 'VENTA', TIPO_DTE: 33, FECHA: '2026-04-10', NETO: 10000001, IVA: 1900000, TOTAL: 11900001 }
        ],
        impuestosF29: [
            { mesAno: '2026-04', ppm: 100000, estado: 'declarado' }
        ],
        propietarios: [
            { rut: '11.111.111-1', nombre: 'Socio A', porcentajeParticipacion: 33.33 },
            { rut: '22.222.222-2', nombre: 'Socio B', porcentajeParticipacion: 33.33 },
            { rut: '33.333.333-3', nombre: 'Socio C', porcentajeParticipacion: 33.34 }
        ]
    });

    assert.equal(res.dj1947.aplica, true);
    assert.equal(res.dj1947.pendienteConfigurar, false);
    assert.equal(res.dj1947.cuadradoPorcentaje, true);
    assert.equal(res.dj1947.propietarios.length, 3);
    assert.equal(res.dj1947.totalBaseAsignada, 10000001);
    assert.equal(res.dj1947.totalPpmAsignado, 100000);
    // Verifica que la suma real de filas individuales cuadra al peso exacto
    const sumBase = res.dj1947.propietarios.reduce((acc, p) => acc + p.baseImponibleAsignada, 0);
    const sumPpm = res.dj1947.propietarios.reduce((acc, p) => acc + p.ppmAsignado, 0);
    assert.equal(sumBase, 10000001);
    assert.equal(sumPpm, 100000);
});

test('F22 Pro Pyme Transparente (14 D8) — DJ 1947 alerta si porcentajes no suman 100% o faltan socios', () => {
    const resSinSocios = f22Engine.calculateF22FromRecords({
        anioComercial: 2026,
        regimenTributario: 'PRO_PYME_TRANSPARENTE',
        facturas: [{ TIPO: 'VENTA', TIPO_DTE: 33, FECHA: '2026-06-01', NETO: 4000000, IVA: 760000, TOTAL: 4760000 }]
    });
    assert.equal(resSinSocios.dj1947.pendienteConfigurar, true);
    assert.ok(resSinSocios.alertas.some(a => a.codigo === 'DJ1947_SIN_PROPIETARIOS'));

    const resIncompleto = f22Engine.calculateF22FromRecords({
        anioComercial: 2026,
        regimenTributario: 'PRO_PYME_TRANSPARENTE',
        facturas: [{ TIPO: 'VENTA', TIPO_DTE: 33, FECHA: '2026-06-01', NETO: 4000000, IVA: 760000, TOTAL: 4760000 }],
        propietarios: [{ rut: '11.111.111-1', nombre: 'Socio Único Incompleto', porcentajeParticipacion: 60 }]
    });
    assert.equal(resIncompleto.dj1947.cuadradoPorcentaje, false);
    assert.ok(resIncompleto.alertas.some(a => a.codigo === 'DJ1947_PORCENTAJE_INCOMPLETO'));
});

test('F22 Régimen General Semi-Integrado (Art. 14 A) — Corrección Monetaria Art. 41, CPT, RRE (RAI/SAC) y DJ 1948 con restitución 35%', () => {
    const res = f22Engine.calculateF22FromRecords({
        anioComercial: 2026,
        regimenTributario: 'REGIMEN_GENERAL',
        facturas: [
            { TIPO: 'VENTA', TIPO_DTE: 33, FECHA: '2026-05-10', NETO: 20000000, IVA: 3800000, TOTAL: 23800000 },
            { TIPO: 'COMPRA', TIPO_DTE: 33, FECHA: '2026-06-15', NETO: 8000000, IVA: 1520000, TOTAL: 9520000 }
        ],
        impuestosF29: [
            { mesAno: '2026-05', ppm: 200000, estado: 'declarado' }
        ],
        datos14A: {
            factorIpc: 4.0,
            correccionMonetariaNeta: -500000,
            cptInicial: 10000000,
            capitalPagadoInicial: 10000000,
            aumentosCapital: 0,
            sacInicial: 1000000,
            retiros14A: [
                { rut: '11.111.111-1', nombre: 'Socio Uno', montoRetiro: 3000000 },
                { rut: '22.222.222-2', nombre: 'Socio Dos', montoRetiro: 2000000 }
            ]
        }
    });

    assert.equal(res.regimen.codigo, 'REGIMEN_GENERAL');
    assert.equal(res.calculo.tasaIdpc, 27);
    // RLI = 20M - 8M - 500k (CM Art. 41) = 11.500.000
    assert.equal(res.calculo.baseImponibleRli, 11500000);
    assert.equal(res.calculo.impuestoDeterminado, Math.round(11500000 * 0.27));
    assert.ok(res.lineasF22.some(l => l.codigo === '1668' && l.montoSv === -500000));

    assert.ok(res.regimen14A && res.regimen14A.aplica === true);
    assert.equal(res.regimen14A.factorIpc, 4);
    assert.equal(res.regimen14A.correccionMonetariaNeta, -500000);
    assert.equal(res.regimen14A.cpt.reajusteCpt, 400000);
    assert.equal(res.regimen14A.dj1948.totalRetiros, 5000000);
    assert.equal(res.regimen14A.dj1948.retiros.length, 2);

    // Verifica cuadratura exacta al peso CLP en retiros DJ 1948
    const sumCred = res.regimen14A.dj1948.retiros.reduce((acc, r) => acc + r.creditoIdpcConRestitucion, 0);
    const sumRest = res.regimen14A.dj1948.retiros.reduce((acc, r) => acc + r.debitoRestitucion35, 0);
    const sumNeto = res.regimen14A.dj1948.retiros.reduce((acc, r) => acc + r.creditoNetoEfectivo65, 0);
    assert.equal(sumCred, res.regimen14A.dj1948.totalCreditoIdpc);
    assert.equal(sumRest, res.regimen14A.dj1948.totalRestitucion35);
    assert.equal(sumNeto, res.regimen14A.dj1948.totalCreditoNeto65);
    assert.equal(sumRest + sumNeto, sumCred);

    const htmlSrc = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
    const adminJsSrc = fs.readFileSync(path.join(__dirname, 'js', 'admin.js'), 'utf8');
    assert.match(htmlSrc, /id="f22-14a-card"/);
    assert.match(adminJsSrc, /window\.exportarDj1948Csv\s*=/);
});
