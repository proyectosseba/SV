'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { procesarNomina } = require('./remuneraciones');
const taxParameters = require('./taxParametersDomain');
const f29Engine = require('./f29Engine');

test('1. Trabajador sin campo RUT_TRABAJADOR (solo id) aplica variables mensuales (ausencias, HE, bonos, anticipos)', () => {
    const trabajadorSoloId = {
        id: '15.123.456-7',
        SUELDO_BASE: 900000,
        AFP: 'Habitat',
        SALUD: 'FONASA',
        TIPO_CONTRATO: 'INDEFINIDO'
    };
    const variables = [{
        RUT_TRABAJADOR: '15123456-7', // formato sin puntos para validar normalización
        DIAS_AUSENTES: 5,
        HORAS_EXTRAS: 4,
        BONOS: 100000,
        ANTICIPOS: 50000
    }];
    const [liq] = procesarNomina([trabajadorSoloId], variables, { anio: 2026 }, { uf: 39000, utm: 70000 });

    assert.equal(liq.rut_trabajador, '15.123.456-7');
    assert.equal(liq.dias_trabajados, 25);
    assert.equal(liq.sueldo_base_prop, 750000);
    assert.ok(liq.monto_horas_extras > 0);
    assert.equal(liq.bonos, 100000);
    assert.equal(liq.anticipos, 50000);
});

test('2. Isapre lee PLAN_ISAPRE_UF, aplica tope legal 7% en base tributable y cuadra con Cód. 48 F29', () => {
    const indicadores = { uf: 39000, utm: 70000 };
    const trabajadorIsapre = {
        id: '16.222.333-4',
        SUELDO_BASE: 2500000,
        AFP: 'Habitat',
        SALUD: 'COLMENA',
        PLAN_ISAPRE_UF: 8, // 8 * 39.000 = $312.000 (supera el 7% legal)
        TIPO_CONTRATO: 'INDEFINIDO'
    };

    const [liq] = procesarNomina([trabajadorIsapre], [], { anio: 2026 }, indicadores);
    const minimoLegal7 = Math.round(liq.total_imponible * 0.07);
    const planPesos = Math.round(8 * indicadores.uf);

    assert.equal(liq.desc_salud, planPesos);
    assert.equal(liq.salud_legal_rebajable, minimoLegal7);
    assert.equal(liq.adicional_isapre, planPesos - minimoLegal7);
    assert.ok(liq.adicional_isapre > 0);

    // Base tributable solo rebaja hasta el 7% legal (no el adicional Isapre)
    const expectedBaseTrib = liq.total_imponible - liq.desc_afp - minimoLegal7 - liq.desc_cesantia;
    assert.equal(liq.base_tributable, expectedBaseTrib);
    assert.equal(liq.impuesto_unico, taxParameters.calculateImpuestoUnico(expectedBaseTrib, indicadores.utm));

    // Líquido a pagar SÍ descuenta el plan Isapre completo
    const expectedLiquido = liq.total_haberes - (liq.desc_afp + liq.desc_salud + liq.desc_cesantia + liq.impuesto_unico);
    assert.equal(liq.liquido_pago, expectedLiquido);

    // Cuadratura exacta con Cód. 48 F29
    const f29Res = f29Engine.calculateF29FromRecords({
        periodo: '2026-12',
        cliente: { rut: '77.777.777-9' },
        facturas: [],
        liquidaciones: [{ periodo: '2026-12', estado: 'emitida', liquidacion: liq }]
    });
    assert.equal(f29Res.value.codigos[48].monto, liq.impuesto_unico);
});

test('3. Contrato PLAZO_FIJO descuenta 0 AFC y CARGAS_FAMILIARES suma Asignación Familiar no imponible', () => {
    const indicadores = { uf: 39000, utm: 70000 };
    const trabajador = {
        id: '17.333.444-5',
        SUELDO_BASE: 550000,
        AFP: 'Modelo',
        SALUD: 'FONASA',
        TIPO_CONTRATO: 'PLAZO_FIJO',
        CARGAS_FAMILIARES: 2
    };

    const [liq] = procesarNomina([trabajador], [], { anio: 2026 }, indicadores);
    assert.equal(liq.desc_cesantia, 0);
    assert.equal(liq.cargas_familiares, 2);
    assert.ok(liq.asignacion_familiar > 0, 'Debe calcular asignación familiar para 2 cargas en tramo B');
    assert.equal(liq.haberes_no_imponibles, liq.asignacion_familiar);
    assert.equal(liq.total_haberes, liq.total_imponible + liq.asignacion_familiar);
    // Asignación familiar no entra en base tributable ni en descuentos AFP/Salud
    assert.equal(liq.base_tributable, liq.total_imponible - liq.desc_afp - liq.salud_legal_rebajable);
});

test('4. UF = 0 no colapsa topes ni cotizaciones previsionales a $0', () => {
    const trabajador = {
        id: '18.444.555-6',
        SUELDO_BASE: 1000000,
        AFP: 'Capital',
        SALUD: 'FONASA',
        TIPO_CONTRATO: 'INDEFINIDO'
    };

    const [liq] = procesarNomina([trabajador], [], { anio: 2026 }, { uf: 0, utm: 70000 });
    assert.ok(liq.desc_afp > 0, 'AFP no debe colapsar a $0 si UF=0');
    assert.ok(liq.desc_salud > 0, 'Salud no debe colapsar a $0 si UF=0');
    assert.ok(liq.desc_cesantia > 0, 'AFC no debe colapsar a $0 si UF=0');
    const snapshot = JSON.parse(liq.parametrosUsados);
    assert.equal(snapshot.ufSinTopeFallback, true);
});

test('5. Verificación estática de seguridad en server.js y fix cerrarPreview en admin.js', () => {
    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    const adminJs = fs.readFileSync(path.join(__dirname, 'js/admin.js'), 'utf8');

    assert.ok(serverSrc.includes('RUT_TRABAJADOR: rutTrabajador'));
    assert.ok(serverSrc.includes("code: 'WORKER_NOT_APPROVED'"));
    assert.ok(serverSrc.includes("estado: 'emitida'"));

    const cerrarMatch = adminJs.match(/function cerrarPreview\(\)\s*\{[\s\S]*?\n\}/);
    assert.ok(cerrarMatch, 'Debe existir function cerrarPreview() en admin.js');
    assert.ok(!cerrarMatch[0].includes('t.clienteId'), 'No debe quedar ReferenceError por variable t en cerrarPreview()');
});

test('6. Ley 40 Horas (JORNADA), Art. 22, Tipo Gratificación, Colación/Movilización no imponibles y Pensionado', () => {
    const indicadores = { uf: 39000, utm: 70000 };
    const trabajador44 = {
        RUT_TRABAJADOR: '18.642.310-0',
        SUELDO_BASE: 880000,
        JORNADA: 'COMPLETA_44',
        TIPO_GRATIFICACION: 'ART_50_TOPE',
        MOVILIZACION: 40000,
        COLACION: 35000,
        TIPO_CONTRATO: 'INDEFINIDO',
        TIPO_TRABAJADOR: 'ACTIVO',
        AFP: 'Modelo',
        SALUD: 'FONASA'
    };
    const trabajadorArt22 = {
        ...trabajador44,
        RUT_TRABAJADOR: '19.111.222-3',
        JORNADA: 'ART_22',
        TIPO_GRATIFICACION: 'SIN_GRATIFICACION',
        TIPO_TRABAJADOR: 'PENSIONADO_NO_COTIZA'
    };
    const vars = [
        { RUT_TRABAJADOR: '18.642.310-0', HORAS_EXTRAS: 5 },
        { RUT_TRABAJADOR: '19.111.222-3', HORAS_EXTRAS: 5 }
    ];

    const [liq44, liqArt22] = procesarNomina([trabajador44, trabajadorArt22], vars, { anio: 2026 }, indicadores);

    // Divisor 176 para 44 hrs: (880000 / 30) * 28 / 176 * 1.5 * 5
    const expectedHe44 = Math.round((((880000 / 30) * 28) / 176) * 1.5 * 5);
    assert.equal(liq44.monto_horas_extras, expectedHe44);
    assert.equal(liq44.movilizacion, 40000);
    assert.equal(liq44.colacion, 35000);
    assert.equal(liq44.haberes_no_imponibles, 75000);
    assert.equal(liq44.total_haberes, liq44.total_imponible + 75000);

    // Art. 22 sin HE, sin gratificación mensual, pensionado no cotiza AFP ni AFC
    assert.equal(liqArt22.monto_horas_extras, 0);
    assert.equal(liqArt22.gratificacion, 0);
    assert.equal(liqArt22.desc_afp, 0);
    assert.equal(liqArt22.desc_cesantia, 0);
});
