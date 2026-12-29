'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const serviceCatalog = require('./serviceCatalog');

test('DEFAULT_SERVICE_CATALOG incluye los 4 módulos operativos y datos bancarios configurados', () => {
    const catalog = serviceCatalog.normalizeServiceCatalog(null);
    assert.equal(catalog.modulos.length, 4);
    assert.deepEqual(
        catalog.modulos.map((m) => m.id),
        ['f29_rcv', 'contabilidad_conciliacion', 'remuneraciones', 'honorarios']
    );
    assert.deepEqual(catalog.datosPago.diasCobroPermitidos, [30, 1, 5]);
    assert.equal(catalog.datosPago.correoComprobante, 'sv.contabilidades2026@gmail.com');
    assert.equal(catalog.datosPago.numeroCuenta, '777919232835');
});

test('Pyme sin trabajadores recibe solo F29+RCV y Contabilidad/Conciliación', () => {
    const rec = serviceCatalog.getRecommendedModulesForClient({
        regimenTributario: 'PRO_PYME_GENERAL',
        afectoIVA: true,
        tieneTrabajadores: false
    });
    assert.deepEqual(
        rec.modulosRecomendados.map((m) => m.id),
        ['f29_rcv', 'contabilidad_conciliacion']
    );
});

test('Pyme con trabajadores recibe los 3 módulos correspondientes (sin Honorarios)', () => {
    const rec = serviceCatalog.getRecommendedModulesForClient({
        regimenTributario: 'PRO_PYME_GENERAL',
        afectoIVA: true,
        tieneTrabajadores: true
    });
    assert.deepEqual(
        rec.modulosRecomendados.map((m) => m.id),
        ['f29_rcv', 'contabilidad_conciliacion', 'remuneraciones']
    );
});

test('Segunda Categoría recibe Honorarios y Contabilidad/Conciliación (sin F29 ni Remuneraciones)', () => {
    const rec = serviceCatalog.getRecommendedModulesForClient({
        regimenTributario: 'SEGUNDA_CATEGORIA_HONORARIOS',
        afectoIVA: false,
        tieneTrabajadores: false
    });
    assert.deepEqual(
        rec.modulosRecomendados.map((m) => m.id),
        ['honorarios', 'contabilidad_conciliacion']
    );
});

test('validatePlanSelection calcula el precio en servidor y bloquea módulos no elegibles', () => {
    const clientProfile = {
        regimenTributario: 'PRO_PYME_GENERAL',
        afectoIVA: true,
        tieneTrabajadores: true
    };

    const ok = serviceCatalog.validatePlanSelection({
        clientProfile,
        selectedModuleIds: ['f29_rcv', 'remuneraciones'],
        diaCobro: 5,
        politicasAceptadas: true
    });
    assert.equal(ok.valid, true);
    assert.equal(ok.value.montoMensualCLP, 39990 + 29990);
    assert.equal(ok.value.diaCobro, 5);
    assert.equal(ok.value.estadoPlan, 'pendiente_activacion');
    assert.equal(ok.value.politicasAceptadas, true);
    assert.ok(ok.value.planContratado.includes('Plan Inteligente'));

    const rejectedModule = serviceCatalog.validatePlanSelection({
        clientProfile,
        selectedModuleIds: ['honorarios'],
        diaCobro: 1,
        politicasAceptadas: true
    });
    assert.equal(rejectedModule.valid, false);
    assert.equal(rejectedModule.status, 422);

    const rejectedDay = serviceCatalog.validatePlanSelection({
        clientProfile,
        selectedModuleIds: ['f29_rcv'],
        diaCobro: 15,
        politicasAceptadas: true
    });
    assert.equal(rejectedDay.valid, false);

    const rejectedPolicies = serviceCatalog.validatePlanSelection({
        clientProfile,
        selectedModuleIds: ['f29_rcv'],
        diaCobro: 30,
        politicasAceptadas: false
    });
    assert.equal(rejectedPolicies.valid, false);
});

test('validateAdminPlanUpdate permite activar plan y editar módulos/monto manualmente', () => {
    const res = serviceCatalog.validateAdminPlanUpdate({
        estadoPlan: 'activo',
        modulosContratados: ['f29_rcv', 'contabilidad_conciliacion'],
        montoMensualCLP: 64980,
        diaCobro: 1,
        fechaInicioContrato: '2026-12-29'
    });
    assert.equal(res.valid, true);
    assert.equal(res.value.estadoPlan, 'activo');
    assert.equal(res.value.montoMensualCLP, 64980);
    assert.equal(res.value.diaCobro, 1);
    assert.ok(res.value.planActivadoAt);
});
