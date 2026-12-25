const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const dir = require('./js/clientDirectory.js');

test('1. Normalización y validación RUT/DV (módulo 11) y coincidencia de cliente activo', () => {
    // 76.123.456-K -> validar cálculo real con computeRutDv
    const expectedDv = dir.computeRutDv('76123456');
    const validCheck = dir.validateRutDv(`76.123.456-${expectedDv}`);
    assert.equal(validCheck.valid, true);
    assert.equal(validCheck.status, 'valido');
    assert.equal(validCheck.formatted, `76.123.456-${expectedDv}`);

    // DV incorrecto detectado explícitamente
    const wrongDv = expectedDv === '0' ? '1' : '0';
    const invalidCheck = dir.validateRutDv(`76.123.456-${wrongDv}`);
    assert.equal(invalidCheck.valid, false);
    assert.equal(invalidCheck.status, 'dv_invalido');
    assert.equal(invalidCheck.expectedDv, expectedDv);

    // RUT pendiente / placeholder
    assert.equal(dir.validateRutDv('').status, 'pendiente');
    assert.equal(dir.validateRutDv('RUT Cliente Actual').status, 'pendiente');

    // Sincronización de cliente activo por RUT normalizado (con o sin puntos/guión)
    assert.equal(dir.isSameClientRut('77.756.756-8', '777567568'), true);
    assert.equal(dir.isSameClientRut('77.756.756-8', '77756756-8'), true);
    assert.equal(dir.isSameClientRut('77.756.756-8', '77.777.777-9'), false);
});

test('2. Semáforo honesto: sin movimientos NO muestra chips verdes de "Sin alertas" ni cierre aprobado', () => {
    const clienteSinDatos = {
        id: '77.756.756-8',
        rut: '77.756.756-8',
        razonSocial: 'dogsfun',
        estado: 'activo',
        regimenTributario: 'PRO_PYME_GENERAL',
        resumenAlertas: {
            tesoreria: 0,
            impuestos: 0,
            remuneraciones: 0,
            estadoGeneral: 'sin_movimientos'
        }
    };

    const health = dir.evaluateClientHealth(clienteSinDatos);
    assert.equal(health.operationalStatus.code, 'activo');
    assert.equal(health.general.code, 'pendiente_carga');
    assert.equal(health.general.tone, 'neutral');
    assert.ok(health.general.label.includes('Sin datos'));
    assert.equal(health.modules.some((m) => m.tone === 'success'), false, 'No debe pintar módulos en verde sin datos');
    assert.equal(health.modules.every((m) => m.state === 'no_data'), true);
});

test('3. Semáforo honesto: diferencia alertas (rojo/ámbar), al día real (verde), suspendido y 2ª Categoría', () => {
    // Caso A: Con alertas -> requiere_accion + módulos en warning/danger
    const conAlertas = dir.evaluateClientHealth({
        rut: '77.777.777-9',
        estado: 'activo',
        regimenTributario: 'PRO_PYME_GENERAL',
        resumenAlertas: { tesoreria: 3, impuestos: 1, remuneraciones: 0, estadoGeneral: 'requiere_accion' }
    });
    assert.equal(conAlertas.general.code, 'requiere_accion');
    assert.equal(conAlertas.general.tone, 'danger');
    assert.equal(conAlertas.modules[0].tone, 'danger'); // tesoreria 3 alertas
    assert.equal(conAlertas.modules[1].tone, 'warning'); // impuestos 1 alerta
    assert.equal(conAlertas.modules[2].tone, 'neutral'); // remuneraciones sin datos verificados de al_dia

    // Caso B: Al día verificado -> verde
    const alDia = dir.evaluateClientHealth({
        rut: '77.777.777-9',
        estado: 'activo',
        regimenTributario: 'PRO_PYME_GENERAL',
        resumenAlertas: { tesoreria: 0, impuestos: 0, remuneraciones: 0, estadoGeneral: 'al_dia' }
    });
    assert.equal(alDia.general.code, 'al_dia');
    assert.equal(alDia.general.tone, 'success');
    assert.equal(alDia.modules.every((m) => m.tone === 'success'), true);

    // Caso C: Suspendido -> estado operativo suspendido y nunca verde
    const suspendido = dir.evaluateClientHealth({
        rut: '77.777.777-9',
        estado: 'suspendido',
        resumenAlertas: { estadoGeneral: 'al_dia' }
    });
    assert.equal(suspendido.operationalStatus.code, 'suspendido');
    assert.equal(suspendido.general.code, 'suspendido');
    assert.equal(suspendido.general.tone, 'danger');

    // Caso D: Segunda Categoría Honorarios -> Impuestos IVA y Remuneraciones marcan "No aplica"
    const honorarios = dir.evaluateClientHealth({
        rut: '12.345.678-5',
        estado: 'activo',
        regimenTributario: 'SEGUNDA_CATEGORIA_HONORARIOS',
        resumenAlertas: { tesoreria: 0, honorarios: 0, estadoGeneral: 'sin_movimientos' }
    });
    assert.equal(honorarios.modules.find((m) => m.key === 'impuestos').state, 'not_applicable');
    assert.equal(honorarios.modules.find((m) => m.key === 'remuneraciones').state, 'not_applicable');
    assert.ok(honorarios.modules.find((m) => m.key === 'honorarios'));
});

test('4. Búsqueda por RUT (con o sin formato) o razón social y filtros por régimen y estado de carpeta', () => {
    const sample = [
        {
            id: '77.756.756-8',
            rut: '77.756.756-8',
            razonSocial: 'dogsfun',
            estado: 'activo',
            regimenTributario: 'PRO_PYME_GENERAL',
            resumenAlertas: { estadoGeneral: 'sin_movimientos' }
        },
        {
            id: '77.777.777-9',
            rut: '77.777.777-9',
            razonSocial: 'MICHISFUN',
            estado: 'pendiente_carpeta',
            regimenTributario: 'SEGUNDA_CATEGORIA_HONORARIOS',
            resumenAlertas: { tesoreria: 2, estadoGeneral: 'requiere_accion' }
        }
    ];

    assert.equal(dir.filterDirectoryClients(sample, { search: '77756756' }).length, 1);
    assert.equal(dir.filterDirectoryClients(sample, { search: 'michis' })[0].id, '77.777.777-9');
    assert.equal(dir.filterDirectoryClients(sample, { regimen: 'PRO_PYME_GENERAL' }).length, 1);
    assert.equal(dir.filterDirectoryClients(sample, { estado: 'pendiente_carpeta' })[0].id, '77.777.777-9');
    assert.equal(dir.filterDirectoryClients(sample, { estado: 'pendiente_carga' })[0].id, '77.756.756-8');
});

test('5. Validación de edición de cliente y contrato en server.js / admin.html / admin.js', () => {
    const ok = dir.validateClientUpdatePayload({
        razonSocial: 'Dogsfun SpA',
        nombreContacto: 'Camila Soto',
        email: 'CAMILA@DOGSFUN.CL',
        regimenTributario: 'SEGUNDA_CATEGORIA_HONORARIOS',
        estado: 'suspendido'
    });
    assert.equal(ok.valid, true);
    assert.equal(ok.value.email, 'camila@dogsfun.cl');
    assert.equal(ok.value.afectoIVA, false);
    assert.equal(ok.value.tieneTrabajadores, false);
    assert.equal(ok.value.estado, 'suspendido');

    const badEmail = dir.validateClientUpdatePayload({ email: 'correo-malo' });
    assert.equal(badEmail.valid, false);
    assert.equal(badEmail.status, 422);

    const badEstado = dir.validateClientUpdatePayload({ estado: 'borrado_total' });
    assert.equal(badEstado.valid, false);
    assert.equal(badEstado.status, 422);

    // Integración estática
    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    const adminHtml = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
    const adminJs = fs.readFileSync(path.join(__dirname, 'js/admin.js'), 'utf8');

    assert.ok(serverSrc.includes("app.patch('/api/admin/clientes/:clienteId'"));
    assert.ok(adminHtml.includes('./js/clientDirectory.js'));
    assert.ok(adminHtml.includes('id="dir-search-input"'));
    assert.ok(adminHtml.includes('id="dir-filter-regimen"'));
    assert.ok(adminHtml.includes('id="dir-filter-estado"'));
    assert.ok(adminHtml.includes('id="modal-edit-client"'));
    assert.ok(adminHtml.includes('id="btn-new-client"'));
    assert.ok(adminJs.includes('openEditClientModal'));
    assert.ok(adminJs.includes('saveEditedClient'));
    assert.ok(adminJs.includes('sv-active-client-row'));
});

test('6. describeRutBadge: DV observado usa tono discreto con tooltip técnico y RUT vacío/incompleto mantiene aviso claro', () => {
    // RUT con formato completo pero DV observado (ej. datos de prueba 77.756.756-8 y 77.777.777-9)
    const obsDogsfun = dir.describeRutBadge('77.756.756-8');
    assert.equal(obsDogsfun.tone, 'muted');
    assert.equal(obsDogsfun.label, 'DV observado');
    assert.ok(obsDogsfun.tooltip.includes('módulo 11'));
    assert.ok(obsDogsfun.tooltip.includes(`esperado: ${dir.computeRutDv('77756756')}`));

    // RUT vacío -> aviso claro warning
    const emptyBadge = dir.describeRutBadge('');
    assert.equal(emptyBadge.tone, 'warning');
    assert.equal(emptyBadge.label, '⚠ Sin RUT');

    // RUT incompleto -> aviso claro warning
    const shortBadge = dir.describeRutBadge('12345');
    assert.equal(shortBadge.tone, 'warning');
    assert.equal(shortBadge.label, '⚠ RUT incompleto');

    // RUT válido -> indicador sutil
    const validDv = dir.computeRutDv('76123456');
    const okBadge = dir.describeRutBadge(`76.123.456-${validDv}`);
    assert.equal(okBadge.tone, 'subtle_ok');
    assert.equal(okBadge.status, 'valido');
});

test('7. Ciclo de vida (baja no destructiva, reactivación, conteos y eliminación restringida de prueba)', () => {
    // 7a. Dar de baja genera fechaBaja y guarda motivoBaja
    const suspendPatch = dir.validateClientUpdatePayload({
        estado: 'suspendido',
        motivoBaja: 'Término de contrato'
    });
    assert.equal(suspendPatch.valid, true);
    assert.equal(suspendPatch.value.estado, 'suspendido');
    assert.equal(suspendPatch.value.motivoBaja, 'Término de contrato');
    assert.ok(suspendPatch.value.fechaBaja);

    // 7b. Reactivar genera reactivadoEn
    const reactivatePatch = dir.validateClientUpdatePayload({ estado: 'activo', motivoBaja: '' });
    assert.equal(reactivatePatch.valid, true);
    assert.equal(reactivatePatch.value.estado, 'activo');
    assert.ok(reactivatePatch.value.reactivadoEn);

    // 7c. Conteos y filtro activos_y_pendientes
    const roster = [
        { id: '1', rut: '76.111.111-1', estado: 'activo' },
        { id: '2', rut: '76.222.222-2', estado: 'pendiente_carpeta' },
        { id: '3', rut: '76.333.333-3', estado: 'suspendido' }
    ];
    assert.deepEqual(dir.summarizeDirectoryCounts(roster), {
        total: 3,
        activos: 1,
        pendientesCarpeta: 1,
        suspendidos: 1
    });
    assert.equal(dir.filterDirectoryClients(roster, { estado: 'activos_y_pendientes' }).length, 2);
    assert.equal(dir.filterDirectoryClients(roster, { estado: 'suspendido' }).length, 1);

    // 7d. Eliminación definitiva solo permitida si NO hay documentos, facturas ni asientos
    assert.equal(dir.evaluateClientDeletionEligibility({ documentos: 0, facturas: 0, asientos: 0 }).allowed, true);
    const blocked = dir.evaluateClientDeletionEligibility({ documentos: 1, facturas: 0, asientos: 0 });
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.code, 'CLIENT_HAS_HISTORY');

    // 7e. Contrato estático UI + backend (sin confusión Activar vs Estado operativo)
    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    const adminHtml = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
    const adminJs = fs.readFileSync(path.join(__dirname, 'js/admin.js'), 'utf8');

    assert.ok(serverSrc.includes("app.delete('/api/admin/clientes/:clienteId'"));
    assert.ok(adminHtml.includes('id="modal-client-lifecycle"'));
    assert.ok(adminHtml.includes('id="btn-detail-lifecycle-toggle"'));
    assert.ok(adminHtml.includes('Eliminar registro de prueba'));
    assert.ok(adminJs.includes("'✓ Seleccionado'"));
    assert.ok(adminJs.includes("'Seleccionar'"));
    assert.ok(adminJs.includes("'En uso'"));
    assert.ok(adminJs.includes('openClientLifecycleModal'));
});

test('8. Sincronización de contexto global y guardas anti-error en escrituras', () => {
    // 8a. Formato de etiqueta legible
    assert.equal(dir.formatClientContextLabel('77.756.756-8', 'dogsfun'), 'dogsfun (77.756.756-8)');
    assert.equal(dir.formatClientContextLabel('77.756.756-8', ''), '77.756.756-8');
    assert.equal(dir.formatClientContextLabel('77.756.756-8', '777567568'), '77.756.756-8');

    // 8b. Mismo RUT con distinto formato -> sin desfase
    const sameRut = dir.detectClientContextMismatch({
        activeClientId: '77.756.756-8',
        activeClientName: 'dogsfun',
        targetClientId: '77756756-8',
        targetClientName: 'dogsfun'
    });
    assert.equal(sameRut.mismatch, false);

    // 8c. Sin contexto activo o sin objetivo -> sin desfase
    assert.equal(dir.detectClientContextMismatch({ activeClientId: '', targetClientId: '77.777.777-9' }).mismatch, false);
    assert.equal(dir.detectClientContextMismatch({ activeClientId: '77.756.756-8', targetClientId: '' }).mismatch, false);

    // 8d. Clientes distintos -> desfase detectado con ambos nombres/RUTs
    const diff = dir.detectClientContextMismatch({
        activeClientId: '77.756.756-8',
        activeClientName: 'dogsfun',
        targetClientId: '77.777.777-9',
        targetClientName: 'MICHISFUN',
        actionLabel: 'la subida de documento'
    });
    assert.equal(diff.mismatch, true);
    assert.ok(diff.bannerText.includes('MICHISFUN (77.777.777-9)'));
    assert.ok(diff.bannerText.includes('dogsfun (77.756.756-8)'));
    assert.ok(diff.confirmMessage.includes('dogsfun (77.756.756-8)'));
    assert.ok(diff.confirmMessage.includes('MICHISFUN (77.777.777-9)'));
    assert.ok(diff.confirmMessage.includes('la subida de documento'));

    // 8e. Sincronización de filtro documental: transversal "" se conserva; individual se actualiza
    assert.equal(dir.resolveSyncedDocFilterValue('', '77.777.777-9'), '');
    assert.equal(dir.resolveSyncedDocFilterValue('77.756.756-8', '77.777.777-9'), '77.777.777-9');
    assert.equal(dir.resolveSyncedDocFilterValue('77.756.756-8', ''), '');

    // 8f. Verificación estática en admin.html y admin.js
    const adminHtml = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
    const adminJs = fs.readFileSync(path.join(__dirname, 'js/admin.js'), 'utf8');

    assert.ok(adminHtml.includes('id="global-tenant-context-label"'));
    assert.ok(adminHtml.includes('>Contexto:<'));
    assert.ok(adminHtml.includes('id="doc-context-mismatch-banner"'));
    assert.ok(adminHtml.includes('onclick="syncDocFilterToGlobalContext()"'));
    assert.ok(adminHtml.includes('id="admin-upload-context-notice"'));
    assert.ok(adminJs.includes('function confirmWriteAgainstActiveContext'));
    assert.ok(adminJs.includes('function updateDocumentalContextMismatchBanner'));
    assert.ok(adminJs.includes('window.syncDocFilterToGlobalContext'));
    assert.ok(adminJs.includes('resolveSyncedDocFilterValue'));
});

test('9. Modales operativos (Nuevo Trabajador y Declarar F29) preservan IDs y mesa de trabajo', () => {
    const adminHtml = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
    const adminJs = fs.readFileSync(path.join(__dirname, 'js/admin.js'), 'utf8');

    // Modal Nuevo Trabajador + IDs preservados
    assert.ok(adminHtml.includes('id="modal-nuevo-trabajador"'));
    assert.ok(adminHtml.includes('id="btn-open-nuevo-trabajador"'));
    assert.ok(adminHtml.includes('id="modal-trabajador-employer-context"'));
    [
        'admin-rem-empresa', 'admin-rem-rut', 'admin-rem-nombre', 'admin-rem-fecha',
        'admin-rem-tipo', 'admin-rem-sueldo', 'admin-rem-cargas', 'admin-rem-afp',
        'admin-rem-salud', 'admin-rem-plan', 'btn-guardar-trabajador'
    ].forEach((id) => {
        assert.ok(adminHtml.includes(`id="${id}"`), `Falta id="${id}" en admin.html`);
    });

    // Modal Declarar F29 + resumen códigos + IDs preservados
    assert.ok(adminHtml.includes('id="modal-declarar-f29"'));
    assert.ok(adminHtml.includes('id="btn-open-declarar-f29"'));
    [
        'f29-modal-context-meta', 'f29-modal-contraste-status',
        'f29-modal-sum-iva', 'f29-modal-sum-rem', 'f29-modal-sum-ppm',
        'f29-modal-sum-c48', 'f29-modal-sum-c151', 'f29-modal-sum-total',
        'f29-save-estado', 'f29-save-folio', 'f29-save-obs',
        'f29-check-ppm', 'f29-check-remanente', 'f29-save-notificar',
        'btn-guardar-f29', 'f29-contraste-body'
    ].forEach((id) => {
        assert.ok(adminHtml.includes(`id="${id}"`), `Falta id="${id}" en admin.html`);
    });

    // Tabla de contraste SII permanece en vista principal
    assert.ok(adminHtml.includes('Contraste con Propuesta F29 del SII'));

    // Helpers de modales conectados en admin.js
    [
        'window.openNuevoTrabajadorModal',
        'window.closeNuevoTrabajadorModal',
        'window.updateNuevoTrabajadorEmployerContext',
        'window.openDeclararF29Modal',
        'window.closeDeclararF29Modal'
    ].forEach((fn) => {
        assert.ok(adminJs.includes(fn), `Falta ${fn} en admin.js`);
    });
});
