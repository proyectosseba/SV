const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const dir = require('./js/clientDirectory.js');

test('1. Cliente suspendido mantiene modo solo lectura (reads OK, writes -> 403 CLIENT_SUSPENDED_READ_ONLY)', () => {
    const suspendedClient = { id: '77.756.756-8', rut: '77.756.756-8', estado: 'suspendido' };

    // Lecturas y descargas históricas permitidas
    for (const [method, apiPath] of [
        ['GET', '/api/cliente/perfil'],
        ['GET', '/api/cliente/dashboard-metrics'],
        ['GET', '/api/mis-documentos'],
        ['GET', '/api/documentos/ver/doc_hist_01'],
        ['POST', '/api/remuneraciones/lista-liquidaciones'],
        ['POST', '/api/remuneraciones/descargar-pdf'],
        ['POST', '/api/cliente/notificaciones/leer-todas']
    ]) {
        const res = dir.evaluateClientPortalAccess({ clientData: suspendedClient, method, apiPath });
        assert.equal(res.allowed, true, `Debe permitir ${method} ${apiPath} en modo solo lectura`);
        assert.equal(res.readOnly, true);
    }

    // Escrituras y cargas nuevas bloqueadas con 403 claro (sin 500)
    for (const writePath of [
        '/api/documentos/upload',
        '/api/cliente/solicitudes',
        '/api/cliente/guardar-trabajador',
        '/api/cliente/guardar-variables',
        '/api/onboarding-tributario',
        '/api/format-cartola'
    ]) {
        const res = dir.evaluateClientPortalAccess({ clientData: suspendedClient, method: 'POST', apiPath: writePath });
        assert.equal(res.allowed, false, `Debe bloquear POST ${writePath} si el cliente está suspendido`);
        assert.equal(res.status, 403);
        assert.equal(res.code, 'CLIENT_SUSPENDED_READ_ONLY');
        assert.equal(res.readOnly, true);
    }
});

test('2. Cliente activo y pendiente_carpeta mantienen operaciones de subida/solicitud habilitadas', () => {
    for (const estado of ['activo', 'pendiente_carpeta', 'pendiente_revision']) {
        const res = dir.evaluateClientPortalAccess({
            clientData: { id: '77.777.777-9', rut: '77.777.777-9', estado },
            method: 'POST',
            apiPath: '/api/documentos/upload'
        });
        assert.equal(res.allowed, true);
        assert.equal(res.readOnly, false);
    }
});

test('3. Auditoría estática del portal cliente: cero acciones de admin, cero borrado en Drive y estado honesto', () => {
    const clienteHtml = fs.readFileSync(path.join(__dirname, 'cliente.html'), 'utf8');
    const clienteJs = fs.readFileSync(path.join(__dirname, 'js/cliente.js'), 'utf8');
    const serverJs = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');

    // Sin endpoints admin ni eliminación documental en el portal cliente
    assert.equal(clienteHtml.includes('/api/admin/'), false);
    assert.equal(clienteJs.includes('/api/admin/'), false);
    assert.equal(clienteJs.includes("method: 'DELETE'"), false);
    assert.equal(clienteJs.includes('method: "DELETE"'), false);
    assert.equal(clienteHtml.includes('global-active-client-select'), false);
    assert.equal(clienteHtml.includes('admin-delete-doc-modal'), false);

    // Coherencia visual con estado operativo y semáforo honesto
    assert.ok(clienteHtml.includes('./js/clientDirectory.js'));
    assert.ok(clienteHtml.includes('id="client-operational-banner"'));
    assert.ok(clienteHtml.includes('id="client-connection-status"'));
    assert.ok(clienteJs.includes('window.applyClientOperationalState'));
    assert.equal(clienteJs.includes('Todo al día · Sin avisos nuevos'), false);

    // Backend aplica política solo lectura y expone estadoOperativo/readOnly
    assert.ok(serverJs.includes('clientDirectory.evaluateClientPortalAccess'));
    assert.ok(serverJs.includes('estadoOperativo:'));
    assert.ok(serverJs.includes('readOnly:'));
});
