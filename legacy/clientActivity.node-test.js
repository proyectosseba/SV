const test = require('node:test');
const assert = require('node:assert/strict');
const activity = require('./clientActivity');

test('construye solicitudes de cliente para reportes, facturas y otros módulos con destino correcto', () => {
    const reqReport = activity.buildClientRequest({
        clienteId: '99.999.999-9',
        clienteNombre: 'Michisfun',
        categoria: 'reportes',
        asunto: 'Balance general 2026',
        detalle: 'Necesito balance firmado para banco.',
        prioridad: 'alta',
        periodo: '2026-12'
    });
    assert.equal(reqReport.success, true);
    assert.equal(reqReport.value.tipoAlerta, 'reportes');
    assert.equal(reqReport.value.destinoVista, 'view-reportes');
    assert.equal(reqReport.value.estado, 'pendiente');

    const reqFacturas = activity.buildClientRequest({
        clienteId: '99.999.999-9',
        clienteNombre: 'Michisfun',
        categoria: 'facturas',
        asunto: 'Falta factura de compra folio 991',
        detalle: 'Cargué el PDF en documentos pero no aparece en compras.'
    });
    assert.equal(reqFacturas.success, true);
    assert.equal(reqFacturas.value.tipoAlerta, 'impuestos');
    assert.equal(reqFacturas.value.destinoVista, 'view-rcv-global');
});

test('rechaza solicitudes incompletas o con categoría inválida', () => {
    assert.equal(activity.buildClientRequest({
        clienteId: '99.999.999-9',
        categoria: 'invalida',
        asunto: 'Hola',
        detalle: 'Detalle largo'
    }).success, false);

    assert.equal(activity.buildClientRequest({
        clienteId: '99.999.999-9',
        categoria: 'reportes',
        asunto: 'ab',
        detalle: 'corto'
    }).success, false);
});

test('crea borrador de trabajador enviado por cliente en estado pendiente_validacion (no activo)', () => {
    const draft = activity.buildWorkerDraft({
        rutTrabajador: '18.555.444-3',
        nombre: 'Sofía González Pérez',
        fechaContrato: '2026-12-01',
        tipoContrato: 'Indefinido',
        sueldoBase: 750000,
        afp: 'habitat',
        salud: 'fonasa',
        planUf: 0,
        cargas: 2
    });

    assert.equal(draft.success, true);
    assert.equal(draft.value.ACTIVO, false);
    assert.equal(draft.value.estadoValidacion, 'pendiente_validacion');
    assert.equal(draft.value.solicitadoPorCliente, true);
    assert.equal(draft.value.NOMBRES, 'Sofía');
    assert.equal(draft.value.APELLIDO_PATERNO, 'González Pérez');
    assert.equal(draft.value.AFP, 'HABITAT');
});

test('valida variables mensuales de nómina enviadas por cliente', () => {
    const okVars = activity.buildMonthlyVariablesPayload({
        mesAno: '2026-12',
        rows: [{ rut_trabajador: '18.555.444-3', ausencias: 1, horas_extras: 4, bonos: 50000, anticipos: 0 }]
    });
    assert.equal(okVars.success, true);
    assert.equal(okVars.value.rows[0].estado, 'pendiente_revision');

    const badPeriod = activity.buildMonthlyVariablesPayload({
        mesAno: '12-2026',
        rows: [{ rut_trabajador: '18.555.444-3' }]
    });
    assert.equal(badPeriod.success, false);
});

test('crea alertas normalizadas con destino de módulo para cualquier actividad', () => {
    const alert = activity.buildClientAlert({
        clienteId: '99.999.999-9',
        clienteNombre: 'Michisfun',
        tipo: 'documentos',
        severidad: 'alta',
        titulo: 'Nuevo documento subido',
        mensaje: 'El cliente subió Factura_33.pdf'
    });
    assert.equal(alert.success, true);
    assert.equal(alert.value.destinoVista, 'view-bandeja');
    assert.equal(alert.value.resuelta, false);
    assert.equal(alert.value.leida, false);
});

test('construye notificaciones dirigidas al portal cliente con vista destino y adjunto opcional', () => {
    const notif = activity.buildClientNotification({
        clienteId: '99.999.999-9',
        tipo: 'documentos',
        severidad: 'alta',
        titulo: 'Documento observado',
        mensaje: 'La factura está borrosa, favor volver a subir.',
        documentoId: 'doc-99',
        documentoNombre: 'Factura.pdf'
    });
    assert.equal(notif.success, true);
    assert.equal(notif.value.destinoVista, 'view-documentos');
    assert.equal(notif.value.leida, false);
    assert.equal(notif.value.documentoId, 'doc-99');
    assert.equal(notif.value.documentoNombre, 'Factura.pdf');

    assert.equal(activity.buildClientNotification({ clienteId: '', mensaje: 'hola' }).success, false);
});
