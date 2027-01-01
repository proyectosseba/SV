const test = require('node:test');
const assert = require('node:assert/strict');
const tenantContext = require('./js/tenantContext.js');

function createMemoryStorage() {
    const map = new Map();
    return {
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        setItem(k, v) { map.set(k, String(v)); },
        removeItem(k) { map.delete(k); },
        dump() { return Object.fromEntries(map.entries()); }
    };
}

const EPHEMERAL_CLIENTS = [
    { id: '11.111.111-1', rut: '11.111.111-1', razonSocial: 'Pyme Uno SpA', regimenTributario: 'PRO_PYME_GENERAL' },
    { id: '22.222.222-2', rut: '22.222.222-2', razonSocial: 'Profesional Dos', regimenTributario: 'SEGUNDA_CATEGORIA_HONORARIOS' }
];

test('Cambio de contexto global persiste en sessionStorage por pestaña y limpia estado entre tenants', () => {
    const storage = createMemoryStorage();
    const mgr = tenantContext.createTenantContextManager({ storage });

    let tenantCache = { rows: ['residuo-tenant-anterior'], filtros: { mes: '2026-11' } };
    let clearCalls = 0;

    mgr.onClearState(() => {
        clearCalls += 1;
        tenantCache = { rows: [], filtros: {} };
    });

    mgr.setClients(EPHEMERAL_CLIENTS);

    // Sin selección inicial fija en BD
    assert.equal(mgr.getState().activeClientId, '');
    assert.equal(mgr.requireActiveTenant().allowed, false);

    // Activar tenant 1 (Pro Pyme)
    const sw1 = mgr.switchTenant('11.111.111-1');
    assert.equal(sw1.switched, true);
    assert.equal(sw1.activeClientId, '11.111.111-1');
    assert.equal(sw1.activeClient.regimenTributario, 'PRO_PYME_GENERAL');
    assert.equal(storage.getItem(tenantContext.STORAGE_KEY), '11.111.111-1');
    assert.equal(clearCalls, 1);
    assert.deepEqual(tenantCache.rows, []);

    // Cargar datos en caché del tenant 1 y cambiar a tenant 2 (Honorarios)
    tenantCache.rows = ['factura-tenant-1'];
    const sw2 = mgr.switchTenant('22.222.222-2');
    assert.equal(sw2.switched, true);
    assert.equal(sw2.activeClientId, '22.222.222-2');
    assert.equal(sw2.activeClient.regimenTributario, 'SEGUNDA_CATEGORIA_HONORARIOS');
    assert.equal(storage.getItem(tenantContext.STORAGE_KEY), '22.222.222-2');
    assert.equal(clearCalls, 2);
    assert.deepEqual(tenantCache.rows, [], 'Debe limpiar completamente caché y filtros del tenant anterior');
});

test('Pide confirmación antes de cambiar de cliente si hay cambios sin guardar', () => {
    const storage = createMemoryStorage();
    const mgr = tenantContext.createTenantContextManager({ storage });
    mgr.setClients(EPHEMERAL_CLIENTS);
    mgr.switchTenant('11.111.111-1');
    mgr.markDirty('f29-borrador');

    let confirmCount = 0;
    const declined = mgr.switchTenant('22.222.222-2', {
        confirmFn: () => { confirmCount += 1; return false; }
    });
    assert.equal(confirmCount, 1);
    assert.equal(declined.switched, false);
    assert.equal(declined.reason, 'cancelled_unsaved');
    assert.equal(mgr.getState().activeClientId, '11.111.111-1');
    assert.equal(mgr.hasUnsavedChanges(), true);

    const accepted = mgr.switchTenant('22.222.222-2', {
        confirmFn: () => { confirmCount += 1; return true; }
    });
    assert.equal(confirmCount, 2);
    assert.equal(accepted.switched, true);
    assert.equal(mgr.getState().activeClientId, '22.222.222-2');
    assert.equal(mgr.hasUnsavedChanges(), false);
});

test('Bloquea acciones de escritura sin cliente válido y oculta módulos no aplicables en 2ª Categoría', () => {
    const storage = createMemoryStorage();
    const mgr = tenantContext.createTenantContextManager({ storage });
    mgr.setClients(EPHEMERAL_CLIENTS);

    // Bloqueo sin cliente seleccionado o cliente inexistente
    assert.equal(mgr.requireActiveTenant().allowed, false);
    assert.equal(mgr.requireActiveTenant('99.999.999-9').allowed, false);

    // Vistas consolidadas permanecen de cartera
    assert.equal(tenantContext.isConsolidatedView('view-gestion-central'), true);
    assert.equal(tenantContext.isConsolidatedView('view-alertas'), true);
    assert.equal(tenantContext.isConsolidatedView('view-calendario'), true);
    assert.equal(tenantContext.isOperationalView('view-honorarios'), true);

    // Visibilidad de módulos para SEGUNDA_CATEGORIA_HONORARIOS
    const visHon = tenantContext.getModuleVisibilityForRegimen('SEGUNDA_CATEGORIA_HONORARIOS');
    assert.equal(visHon.honorariosEnabled, true);
    assert.ok(visHon.adminHiddenViews.includes('view-rcv-global'));
    assert.ok(visHon.adminHiddenViews.includes('view-impuestos'));
    assert.ok(visHon.adminHiddenViews.includes('view-remuneraciones'));
    assert.ok(visHon.clientHiddenViews.includes('view-ventas'));
    assert.ok(visHon.clientHiddenViews.includes('view-compras'));
    assert.ok(visHon.clientHiddenViews.includes('view-impuestos'));
    assert.ok(visHon.clientHiddenViews.includes('view-remuneraciones'));

    // Visibilidad de módulos para PRO_PYME_GENERAL
    const visPyme = tenantContext.getModuleVisibilityForRegimen('PRO_PYME_GENERAL');
    assert.equal(visPyme.adminHiddenViews.length, 0);
    assert.ok(visPyme.clientHiddenViews.includes('view-honorarios-cliente'));
});

test('Filtra clientes elegibles por régimen en selectores de módulos sin redirigir de vista', () => {
    const remun = tenantContext.filterClientsForSelector('admin-rem-filter-cliente', EPHEMERAL_CLIENTS);
    assert.deepEqual(remun.map(c => c.rut), ['11.111.111-1']);

    const rcv = tenantContext.filterClientsForSelector('admin-rcv-rut', EPHEMERAL_CLIENTS);
    assert.deepEqual(rcv.map(c => c.rut), ['11.111.111-1']);

    const f29 = tenantContext.filterClientsForSelector('imp-rut-cliente', EPHEMERAL_CLIENTS);
    assert.deepEqual(f29.map(c => c.rut), ['11.111.111-1']);

    const hon = tenantContext.filterClientsForSelector('admin-honorarios-rut', EPHEMERAL_CLIENTS);
    assert.deepEqual(hon.map(c => c.rut), ['22.222.222-2']);

    // Selectores transversales (global, F22, tesorería, contabilidad) mantienen ambos regímenes
    assert.equal(tenantContext.filterClientsForSelector('global-active-client-select', EPHEMERAL_CLIENTS).length, 2);
    assert.equal(tenantContext.filterClientsForSelector('f22-rut-cliente', EPHEMERAL_CLIENTS).length, 2);
    assert.equal(tenantContext.filterClientsForSelector('admin-conciliacion-rut', EPHEMERAL_CLIENTS).length, 2);
});

test('Preserva PRO_PYME_TRANSPARENTE como 1ª Categoría elegible en RCV/F29/Remuneraciones y excluida de Honorarios', () => {
    assert.equal(tenantContext.normalizeRegimen('PRO_PYME_TRANSPARENTE'), 'PRO_PYME_TRANSPARENTE');
    assert.equal(tenantContext.normalizeRegimen('Art. 14 D N° 8 Transparente'), 'PRO_PYME_TRANSPARENTE');

    const clientesMixtos = [
        ...EPHEMERAL_CLIENTS,
        { id: 'c3', rut: '33.333.333-3', nombre: 'Transparente SpA', regimenTributario: 'PRO_PYME_TRANSPARENTE' }
    ];
    assert.deepEqual(
        tenantContext.filterClientsForSelector('admin-rem-filter-cliente', clientesMixtos).map(c => c.rut),
        ['11.111.111-1', '33.333.333-3']
    );
    assert.deepEqual(
        tenantContext.filterClientsForSelector('imp-rut-cliente', clientesMixtos).map(c => c.rut),
        ['11.111.111-1', '33.333.333-3']
    );
    assert.deepEqual(
        tenantContext.filterClientsForSelector('admin-honorarios-rut', clientesMixtos).map(c => c.rut),
        ['22.222.222-2']
    );
});

test('Preserva REGIMEN_GENERAL (Art. 14 A) como 1ª Categoría elegible en RCV/F29/Remuneraciones y excluida de Honorarios', () => {
    assert.equal(tenantContext.normalizeRegimen('REGIMEN_GENERAL'), 'REGIMEN_GENERAL');
    assert.equal(tenantContext.normalizeRegimen('Régimen General Semi-Integrado (Art. 14 A)'), 'REGIMEN_GENERAL');

    const clientesCon14A = [
        ...EPHEMERAL_CLIENTS,
        { id: 'c4', rut: '44.444.444-4', nombre: 'Inversiones 14A S.A.', regimenTributario: 'REGIMEN_GENERAL' }
    ];
    assert.deepEqual(
        tenantContext.filterClientsForSelector('admin-rem-filter-cliente', clientesCon14A).map(c => c.rut),
        ['11.111.111-1', '44.444.444-4']
    );
    assert.deepEqual(
        tenantContext.filterClientsForSelector('imp-rut-cliente', clientesCon14A).map(c => c.rut),
        ['11.111.111-1', '44.444.444-4']
    );
    assert.deepEqual(
        tenantContext.filterClientsForSelector('admin-honorarios-rut', clientesCon14A).map(c => c.rut),
        ['22.222.222-2']
    );
});
