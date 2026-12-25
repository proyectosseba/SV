const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const documentDeletion = require('./documentDeletion.js');

const FORBIDDEN_LEAKS = /GOCSPX-|ya29\.|1\/\/0g|client_secret|refresh_token|access_token|Bearer\s+|C:\\Users\\|\/Users\/|\/home\//i;

function createLogger() {
    const lines = [];
    return {
        lines,
        info: (m) => lines.push(String(m)),
        warn: (m) => lines.push(String(m)),
        error: (m) => lines.push(String(m)),
        text: () => lines.join('\n')
    };
}

test('1. Por defecto (portal_only / sin parámetros) elimina solo del portal y NO toca Google Drive', async () => {
    const logger = createLogger();
    let portalDeleted = null;
    let driveTrashCalls = 0;

    const res = await documentDeletion.executeDocumentDeletion({
        authUser: { uid: 'uid_admin_01' },
        isAdmin: true,
        documentoId: 'doc_drive_0001',
        expectedClienteId: '77.777.777-9',
        findMetadata: async () => ({
            id: 'doc_drive_0001',
            clienteId: '77.777.777-9',
            storageProvider: 'google_drive',
            driveFileId: 'drive_file_backup_01',
            nombreArchivo: 'F29_diciembre.pdf'
        }),
        deletePortalRecords: async (docId, clienteId) => { portalDeleted = { docId, clienteId }; },
        isDriveEnabled: () => true,
        trashDriveFile: async () => { driveTrashCalls += 1; return { trashed: true }; },
        logger
    });

    assert.equal(res.httpStatus, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.deletedFromPortal, true);
    assert.equal(res.body.mode, 'portal_only');
    assert.equal(res.body.driveAction, 'skipped');
    assert.equal(res.body.partialFailure, false);
    assert.deepEqual(portalDeleted, { docId: 'doc_drive_0001', clienteId: '77.777.777-9' });
    assert.equal(driveTrashCalls, 0);
    assert.ok(logger.text().includes('mode=portal_only deletedFromPortal=true driveAction=skipped'));
});

test('2. Con mode="trash_drive" explícito elimina del portal y mueve el respaldo a papelera en Drive', async () => {
    const logger = createLogger();
    const trashedIds = [];

    const res = await documentDeletion.executeDocumentDeletion({
        authUser: { uid: 'uid_admin_01' },
        isAdmin: true,
        documentoId: 'doc_drive_0002',
        expectedClienteId: '77777777-9', // formato distinto del mismo RUT -> válido
        mode: 'trash_drive',
        findMetadata: async () => ({
            id: 'doc_drive_0002',
            clienteId: '77.777.777-9',
            storageProvider: 'google_drive',
            driveFileId: 'drive_file_trash_02',
            nombreArchivo: 'factura.pdf'
        }),
        deletePortalRecords: async () => {},
        isDriveEnabled: () => true,
        trashDriveFile: async (fid) => { trashedIds.push(fid); return { trashed: true }; },
        logger
    });

    assert.equal(res.httpStatus, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.deletedFromPortal, true);
    assert.equal(res.body.mode, 'trash_drive');
    assert.equal(res.body.driveAction, 'trashed');
    assert.equal(res.body.partialFailure, false);
    assert.deepEqual(trashedIds, ['drive_file_trash_02']);
    assert.ok(logger.text().includes('mode=trash_drive deletedFromPortal=true driveAction=trashed'));
});

test('3. Estado parcial: si Drive falla o el archivo ya no existe (404), NO oculta el error ni filtra secretos', async () => {
    const logger = createLogger();

    const notFoundErr = new Error('El archivo no existe Bearer ya29.secret C:\\Users\\sebas\\secret');
    notFoundErr.status = 404;
    notFoundErr.reasonCode = 'not_found';

    const res404 = await documentDeletion.executeDocumentDeletion({
        authUser: { uid: 'uid_admin_01' },
        isAdmin: true,
        documentoId: 'doc_drive_missing',
        deleteFromDrive: true,
        findMetadata: async () => ({
            id: 'doc_drive_missing',
            clienteId: '77.777.777-9',
            storageProvider: 'google_drive',
            driveFileId: 'drive_file_gone_03'
        }),
        deletePortalRecords: async () => {},
        isDriveEnabled: () => true,
        trashDriveFile: async () => { throw notFoundErr; },
        logger
    });

    assert.equal(res404.httpStatus, 200);
    assert.equal(res404.body.deletedFromPortal, true);
    assert.equal(res404.body.driveAction, 'failed');
    assert.equal(res404.body.partialFailure, true);
    assert.equal(res404.body.driveReason, 'not_found');
    assert.equal(res404.body.code, 'PARTIAL_DELETE_DRIVE_FAILED');
    assert.ok(res404.body.warning.includes('ya no existía en Google Drive'));

    const combined = `${logger.text()}\n${JSON.stringify(res404.body)}`;
    assert.ok(logger.text().includes('driveAction=failed driveReason=not_found resultado=partial_failure'));
    assert.equal(FORBIDDEN_LEAKS.test(combined), false, `Fuga sensible detectada: ${combined}`);
});

test('4. Rechaza usuario no-admin (403), modo inválido (400), tenant incompatible (403) y doc inexistente (404)', async () => {
    const logger = createLogger();
    let deleteCalls = 0;

    // 4a. No admin -> 403
    const nonAdmin = await documentDeletion.executeDocumentDeletion({
        authUser: { uid: 'uid_cliente' },
        isAdmin: false,
        documentoId: 'doc_any_1234',
        findMetadata: async () => ({ clienteId: '77.777.777-9' }),
        deletePortalRecords: async () => { deleteCalls += 1; },
        logger
    });
    assert.equal(nonAdmin.httpStatus, 403);
    assert.equal(nonAdmin.body.deletedFromPortal, false);

    // 4b. Modo inválido -> 400
    const badMode = await documentDeletion.executeDocumentDeletion({
        authUser: { uid: 'uid_admin' },
        isAdmin: true,
        documentoId: 'doc_any_1234',
        mode: 'wipe_everything',
        findMetadata: async () => ({ clienteId: '77.777.777-9' }),
        deletePortalRecords: async () => { deleteCalls += 1; },
        logger
    });
    assert.equal(badMode.httpStatus, 400);
    assert.equal(badMode.body.code, 'INVALID_DELETE_MODE');

    // 4c. Tenant mismatch -> 403 sin borrar nada
    const tenantMismatch = await documentDeletion.executeDocumentDeletion({
        authUser: { uid: 'uid_admin' },
        isAdmin: true,
        documentoId: 'doc_michisfun_1',
        expectedClienteId: '77.756.756-8',
        findMetadata: async () => ({ clienteId: '77.777.777-9', storageProvider: 'google_drive', driveFileId: 'fid_1' }),
        deletePortalRecords: async () => { deleteCalls += 1; },
        logger
    });
    assert.equal(tenantMismatch.httpStatus, 403);
    assert.equal(tenantMismatch.body.code, 'TENANT_MISMATCH');

    // 4d. Documento inexistente -> 404
    const notFound = await documentDeletion.executeDocumentDeletion({
        authUser: { uid: 'uid_admin' },
        isAdmin: true,
        documentoId: 'doc_missing_999',
        findMetadata: async () => null,
        deletePortalRecords: async () => { deleteCalls += 1; },
        logger
    });
    assert.equal(notFound.httpStatus, 404);
    assert.equal(notFound.body.code, 'DOCUMENT_NOT_FOUND');

    assert.equal(deleteCalls, 0);
});

test('5. Integración estática: server.js, admin.html y admin.js exponen borrado opcional en Drive', () => {
    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    const adminHtml = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
    const adminJs = fs.readFileSync(path.join(__dirname, 'js/admin.js'), 'utf8');

    assert.ok(serverSrc.includes("require('./documentDeletion.js')"));
    assert.ok(serverSrc.includes('documentDeletion.executeDocumentDeletion'));
    assert.ok(serverSrc.includes('driveStorageAdapter.trashFile'));

    assert.ok(adminHtml.includes('id="admin-delete-doc-modal"'));
    assert.ok(adminHtml.includes('value="portal_only"'));
    assert.ok(adminHtml.includes('value="trash_drive"'));
    assert.ok(adminHtml.includes('id="admin-delete-drive-confirm"'));

    assert.ok(adminJs.includes('confirmAdminDeleteDocument'));
    assert.ok(adminJs.includes("mode === 'trash_drive'"));
    assert.ok(adminJs.includes("data.driveAction === 'failed'"));
});
