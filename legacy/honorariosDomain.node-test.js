const test = require('node:test');
const assert = require('node:assert/strict');
const honorarios = require('./honorariosDomain.js');
const periodLock = require('./periodLock.js');

test('Calcula bruto, retención por año tributario y líquido con soporte de excepción por boleta', () => {
    // Año tributario 2026: tasa legal 15.25%
    const b2026 = honorarios.normalizeBoletaHonorarios({
        fecha: '2026-12-10',
        folio: '101',
        rutReceptor: '76.543.210-8',
        nombreReceptor: 'Consultora Norte SpA',
        montoBruto: 1000000
    });
    assert.equal(b2026.success, true);
    assert.equal(b2026.value.tasaRetencion, 0.1525);
    assert.equal(b2026.value.montoRetencion, 152500);
    assert.equal(b2026.value.montoLiquido, 847500);
    assert.equal(b2026.value.excepcionRetencion, false);
    assert.equal(b2026.value.estado, 'PENDIENTE');
    assert.equal(b2026.value.saldoPendiente, 847500);

    // Excepción editable por boleta (ej. retención 0% o tasa distinta)
    const bExcepcion = honorarios.normalizeBoletaHonorarios({
        fecha: '2026-12-12',
        folio: '102',
        rutReceptor: '12.345.678-5',
        nombreReceptor: 'Persona Natural',
        montoBruto: 500000,
        tasaRetencion: 0
    });
    assert.equal(bExcepcion.success, true);
    assert.equal(bExcepcion.value.excepcionRetencion, true);
    assert.equal(bExcepcion.value.montoRetencion, 0);
    assert.equal(bExcepcion.value.montoLiquido, 500000);

    // Año 2025: 14.5% | Año 2027: 16%
    assert.equal(honorarios.getDefaultRetentionRate(2025), 0.145);
    assert.equal(honorarios.getDefaultRetentionRate(2027), 0.16);
});

test('Cruce con abono bancario (PARCIAL y COBRADO) y acumulados mensual/anual con diferencia de caja', () => {
    const b1 = honorarios.normalizeBoletaHonorarios({
        fecha: '2026-12-05',
        folio: '201',
        rutReceptor: '76.111.222-3',
        nombreReceptor: 'Pagador Uno SpA',
        montoBruto: 1000000,
        aprobada: true,
        comprobanteRef: 'OP-9001',
        notaInterna: 'Revisión interna back-office (no mostrar a cliente)'
    }).value;

    // Abono parcial de $500.000 sobre líquido de $847.500 -> PARCIAL con saldo $347.500
    const parcial = honorarios.applyBankAbonoToBoleta(b1, {
        monto: 500000,
        movimientoId: 'mov-1',
        fecha: '2026-12-08',
        glosa: 'Abono parcial boleta 201'
    });
    assert.equal(parcial.success, true);
    assert.equal(parcial.value.estado, 'PARCIAL');
    assert.equal(parcial.value.montoCobrado, 500000);
    assert.equal(parcial.value.saldoPendiente, 347500);

    // Segundo abono por $347.500 -> COBRADO con saldo $0
    const cobrado = honorarios.applyBankAbonoToBoleta(parcial.value, {
        monto: 347500,
        movimientoId: 'mov-2',
        fecha: '2026-12-15',
        glosa: 'Saldo final boleta 201'
    });
    assert.equal(cobrado.success, true);
    assert.equal(cobrado.value.estado, 'COBRADO');
    assert.equal(cobrado.value.montoCobrado, 847500);
    assert.equal(cobrado.value.saldoPendiente, 0);

    // Otra boleta en noviembre 2026 para validar acumulado mensual vs anual
    const bNov = honorarios.normalizeBoletaHonorarios({
        fecha: '2026-11-20',
        folio: '199',
        rutReceptor: '76.111.222-3',
        montoBruto: 200000,
        estado: 'COBRADO',
        aprobada: false
    }).value;

    const movimientosBanco = [
        { fecha: '2026-12-08', periodo: '2026-12', abono: 500000, conciliado: true, matchHonorarios: true },
        { fecha: '2026-12-15', periodo: '2026-12', abono: 300000, conciliado: true, matchHonorarios: true } // $47.500 menos que el líquido
    ];

    const resumen = honorarios.calculateHonorariosSummary({
        boletas: [cobrado.value, bNov],
        movimientosBanco,
        periodo: '2026-12',
        anioTributario: 2026
    });

    assert.equal(resumen.mensual.bruto, 1000000);
    assert.equal(resumen.mensual.retencion, 152500);
    assert.equal(resumen.mensual.liquido, 847500);
    assert.equal(resumen.mensual.abonosConciliadosBanco, 800000);
    assert.equal(resumen.mensual.diferenciaCajaVsLiquido, -47500);
    assert.equal(resumen.mensual.cuadradoCaja, false);

    assert.equal(resumen.anual.cantidad, 2);
    assert.equal(resumen.anual.bruto, 1200000);
    assert.equal(resumen.anual.retencion, 183000);
    assert.equal(resumen.anual.liquido, 1017000);

    // Sanitización para Portal Cliente: solo boletas aprobadas y SIN notaInterna
    const clientVisible = [cobrado.value, bNov].map(honorarios.sanitizeBoletaForClient).filter(Boolean);
    assert.equal(clientVisible.length, 1);
    assert.equal(clientVisible[0].folio, '201');
    assert.equal('notaInterna' in clientVisible[0], false);
    assert.equal(clientVisible[0].comprobanteRef, 'OP-9001');
});

test('Importación CSV de honorarios y bloqueo HTTP 423 en período CERRADO con reapertura auditada', () => {
    const csv = [
        'fecha;folio;rut_receptor;nombre_receptor;monto_bruto;estado',
        '2026-12-02;301;77.123.456-7;Empresa Alfa;400000;COBRADO',
        '2026-12-18;302;77.987.654-3;Empresa Beta;600000;PENDIENTE'
    ].join('\n');

    const parsed = honorarios.parseHonorariosCsv(csv);
    assert.equal(parsed.success, true);
    assert.equal(parsed.boletas.length, 2);
    assert.equal(parsed.boletas[0].estado, 'COBRADO');
    assert.equal(parsed.boletas[0].montoLiquido, 339000);
    assert.equal(parsed.boletas[1].estado, 'PENDIENTE');

    // Candado de período CERRADO -> bloquea con HTTP 423
    const cierre = periodLock.buildPeriodClosePatch({
        periodo: '2026-12',
        usuario: 'contador@sv.cl',
        motivo: 'Cierre mensual Honorarios 2ª Categoría'
    });
    assert.equal(cierre.success, true);

    const blocked = periodLock.assertPeriodEditable(cierre.value, '2026-12');
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.status, 423);

    // Reapertura exige motivo obligatorio y habilita edición nuevamente
    const reopenFail = periodLock.buildPeriodReopenPatch({ periodo: '2026-12', usuario: 'contador@sv.cl', motivo: '' });
    assert.equal(reopenFail.success, false);

    const reopenOk = periodLock.buildPeriodReopenPatch({
        periodo: '2026-12',
        usuario: 'contador@sv.cl',
        motivo: 'Ajuste de boleta folio 302 observada'
    });
    assert.equal(reopenOk.success, true);
    const allowedAgain = periodLock.assertPeriodEditable(reopenOk.value, '2026-12');
    assert.equal(allowedAgain.allowed, true);
});
