const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const accessControl = require('./documentAccessControl.js');
const fileSecurity = require('./fileSecurity.js');

const FORBIDDEN_LOG_SECRETS = /GOCSPX-|ya29\.|1\/\/0g|client_secret|refresh_token|access_token|Bearer\s+|drive_file_|C:\\Users\\|\/Users\/|@svcontabilidades\.cl/i;

function createAuditLogger() {
    const lines = [];
    return {
        lines,
        info: (m) => lines.push(String(m)),
        warn: (m) => lines.push(String(m)),
        error: (m) => lines.push(String(m)),
        text: () => lines.join('\n')
    };
}

test('1. Sin sesión válida retorna 401 sin consultar Firestore ni Drive', async () => {
    const logger = createAuditLogger();
    let dbLookups = 0;

    const result = await accessControl.authorizeDocumentAccess({
        authUser: null,
        isAdmin: false,
        documentoId: 'doc_abc_1234',
        fetchDocumentMetadata: async () => { dbLookups += 1; return {}; },
        logger
    });

    assert.equal(result.allowed, false);
    assert.equal(result.status, 401);
    assert.equal(result.code, 'SESSION_REQUIRED');
    assert.equal(dbLookups, 0);
});

test('2. Cliente sin tenant asociado recibe 403 antes de consultar documentosGlobales', async () => {
    const logger = createAuditLogger();
    let docLookups = 0;

    const result = await accessControl.authorizeDocumentAccess({
        authUser: { uid: 'uid_sin_cliente', email: 'anon@svcontabilidades.cl' },
        isAdmin: false,
        resolvedClientId: null,
        documentoId: 'doc_abc_1234',
        resolveClientIdByUid: async () => null,
        fetchDocumentMetadata: async () => { docLookups += 1; return { clienteId: '76.111.111-1' }; },
        logger
    });

    assert.equal(result.allowed, false);
    assert.equal(result.status, 403);
    assert.equal(result.code, 'ACCESS_DENIED');
    assert.equal(docLookups, 0);
    assert.ok(logger.text().includes('resultado=deny_403_no_client'));
    assert.equal(FORBIDDEN_LOG_SECRETS.test(logger.text()), false);
});

test('3. Acceso cruzado entre clientes retorna 403 Forbidden y registra auditoría sin fugas', async () => {
    const logger = createAuditLogger();

    const result = await accessControl.authorizeDocumentAccess({
        authUser: { uid: 'uid_cliente_A', email: 'clienteA@svcontabilidades.cl' },
        isAdmin: false,
        resolvedClientId: '76.111.111-1',
        documentoId: 'doc_cliente_B_001',
        fetchDocumentMetadata: async (docId) => ({
            id: docId,
            clienteId: '76.222.222-2',
            storageProvider: 'google_drive',
            driveFileId: 'drive_file_secret_B',
            mimeType: 'application/pdf',
            nombreArchivo: 'balance_B.pdf'
        }),
        logger
    });

    assert.equal(result.allowed, false);
    assert.equal(result.status, 403);
    assert.equal(result.code, 'ACCESS_DENIED');
    assert.equal(result.docData, undefined);

    const logs = logger.text();
    assert.ok(logs.includes('[docAccess] actor=uid:uid_cliente_A rol=cliente documentoId=doc_cliente_B_001 clienteId=76.222.222-2 resultado=deny_403_cross_tenant'));
    assert.equal(FORBIDDEN_LOG_SECRETS.test(logs), false);
    assert.equal(FORBIDDEN_LOG_SECRETS.test(JSON.stringify(result)), false);
});

test('4. Documento inexistente retorna 404 sin filtrar rutas internas ni driveFileId', async () => {
    const logger = createAuditLogger();

    const result = await accessControl.authorizeDocumentAccess({
        authUser: { uid: 'uid_cliente_A' },
        isAdmin: false,
        resolvedClientId: '76.111.111-1',
        documentoId: 'doc_inexistente_999',
        fetchDocumentMetadata: async () => null,
        logger
    });

    assert.equal(result.allowed, false);
    assert.equal(result.status, 404);
    assert.equal(result.code, 'DOCUMENT_NOT_FOUND');
    assert.equal(/driveFileId|uploads|C:\\|\/Users\//i.test(JSON.stringify(result)), false);
    assert.ok(logger.text().includes('resultado=not_found_404'));
});

test('5. documentoId malformado retorna 400 sin consultar Firestore', async () => {
    const logger = createAuditLogger();
    let docLookups = 0;

    const result = await accessControl.authorizeDocumentAccess({
        authUser: { uid: 'uid_admin_01' },
        isAdmin: true,
        documentoId: '../../secret',
        fetchDocumentMetadata: async () => { docLookups += 1; return null; },
        logger
    });

    assert.equal(result.allowed, false);
    assert.equal(result.status, 400);
    assert.equal(result.code, 'INVALID_DOCUMENT_ID');
    assert.equal(docLookups, 0);
});

test('6. Cliente dueño del documento obtiene acceso autorizado (200) y headers seguros', async () => {
    const logger = createAuditLogger();

    const result = await accessControl.authorizeDocumentAccess({
        authUser: { uid: 'uid_cliente_A' },
        isAdmin: false,
        resolvedClientId: '76.111.111-1',
        documentoId: 'doc_cliente_A_001',
        fetchDocumentMetadata: async (docId) => ({
            id: docId,
            clienteId: '76.111.111-1',
            storageProvider: 'google_drive',
            driveFileId: 'drive_file_owner_A',
            mimeType: 'application/pdf',
            nombreArchivo: 'F29_diciembre.pdf'
        }),
        logger
    });

    assert.equal(result.allowed, true);
    assert.equal(result.role, 'cliente');
    assert.equal(result.clienteId, '76.111.111-1');
    assert.equal(result.docData.driveFileId, 'drive_file_owner_A');
    assert.ok(logger.text().includes('[docAccess] actor=uid:uid_cliente_A rol=cliente documentoId=doc_cliente_A_001 clienteId=76.111.111-1 resultado=allow'));
    assert.equal(FORBIDDEN_LOG_SECRETS.test(logger.text()), false);

    const headers = fileSecurity.buildSafeDocumentResponseHeaders({
        mimeType: result.docData.mimeType,
        filename: result.docData.nombreArchivo,
        forceDownload: false
    });
    assert.equal(headers['Content-Type'], 'application/pdf');
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(headers['Cache-Control'], 'private, no-store, no-cache, must-revalidate');
    assert.equal(headers['X-Frame-Options'], 'DENY');
    assert.ok(headers['Content-Disposition'].includes('inline; filename="F29_diciembre.pdf"'));
});

test('7. Admin/contador autorizado accede al documento de un cliente con auditoría mínima sin PII ni secretos', async () => {
    const logger = createAuditLogger();

    const result = await accessControl.authorizeDocumentAccess({
        authUser: { uid: 'uid_contador_master', email: 'contador@svcontabilidades.cl' },
        isAdmin: true,
        resolvedClientId: null,
        documentoId: 'doc_cliente_B_002',
        fetchDocumentMetadata: async (docId) => ({
            id: docId,
            clienteId: '76.222.222-2',
            storageProvider: 'google_drive',
            driveFileId: 'drive_file_client_B_02',
            mimeType: 'application/pdf',
            nombreArchivo: 'estado_resultados.pdf'
        }),
        logger
    });

    assert.equal(result.allowed, true);
    assert.equal(result.role, 'admin');
    assert.equal(result.clienteId, '76.222.222-2');

    const logs = logger.text();
    assert.ok(logs.includes('[docAccess] actor=uid:uid_contador_master rol=admin documentoId=doc_cliente_B_002 clienteId=76.222.222-2 resultado=allow'));
    assert.equal(FORBIDDEN_LOG_SECRETS.test(logs), false);
});

test('8. Auditoría de integración estática: server.js aplica política de subida y control de acceso en /ver/:documentoId', () => {
    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');

    assert.ok(serverSrc.includes("require('./documentAccessControl.js')"));
    assert.ok(serverSrc.includes('fileSecurity.resolveDocumentUploadPolicy(process.env)'));
    assert.ok(serverSrc.includes('documentAccessControl.authorizeDocumentAccess'));
    assert.ok(serverSrc.includes('documentAccessControl.findDocumentMetadataById'));
    assert.ok(serverSrc.includes('fileSecurity.buildSafeDocumentResponseHeaders'));
    assert.ok(serverSrc.includes("estadoConciliacion: 'sin_cambios'"));
    assert.ok(serverSrc.includes("docData.storageProvider === 'google_drive' && docData.driveFileId"));
    assert.ok(serverSrc.includes('...d,\n                id: doc.id') || serverSrc.includes('...d,\r\n                id: doc.id'));
});

test('9. Fallback a subcolección clientes/{clienteId}/documentos detecta acceso cruzado (403 deny_403_cross_tenant) en vez de 404', async () => {
    const logger = createAuditLogger();
    const subDocsByClient = {
        '77.777.777-9': {
            aXrcsQLhIykbJoCor9pa: {
                clienteId: '77.777.777-9',
                storageProvider: 'google_drive',
                driveFileId: 'drive_file_michisfun_01',
                mimeType: 'application/pdf',
                nombreArchivo: 'Factura_Michisfun.pdf'
            }
        },
        '77.756.756-8': {}
    };

    const fakeDb = {
        collection(name) {
            if (name === 'documentosGlobales') {
                return { doc: () => ({ get: async () => ({ exists: false }) }) };
            }
            if (name === 'clientes') {
                return {
                    listDocuments: async () => Object.keys(subDocsByClient).map((cid) => ({
                        id: cid,
                        collection: (sub) => ({
                            doc: (did) => ({
                                get: async () => {
                                    const found = sub === 'documentos' ? subDocsByClient[cid][did] : null;
                                    return found ? { exists: true, id: did, data: () => found } : { exists: false };
                                }
                            })
                        })
                    }))
                };
            }
            const m = name.match(/^clientes\/([^/]+)\/documentos$/);
            if (m) {
                const cid = m[1];
                return {
                    doc: (did) => ({
                        get: async () => {
                            const found = (subDocsByClient[cid] || {})[did];
                            return found ? { exists: true, id: did, data: () => found } : { exists: false };
                        }
                    })
                };
            }
            throw new Error(`Unexpected collection: ${name}`);
        }
    };

    // Cliente 77.756.756-8 intenta ver documento de 77.777.777-9 -> 403 deny_403_cross_tenant (NO 404)
    const crossDenied = await accessControl.authorizeDocumentAccess({
        authUser: { uid: 'uid_dogsfun' },
        isAdmin: false,
        resolvedClientId: '77.756.756-8',
        documentoId: 'aXrcsQLhIykbJoCor9pa',
        fetchDocumentMetadata: (docId, opts) => accessControl.findDocumentMetadataById(fakeDb, docId, opts),
        logger
    });
    assert.equal(crossDenied.allowed, false);
    assert.equal(crossDenied.status, 403);
    assert.equal(crossDenied.code, 'ACCESS_DENIED');
    assert.ok(logger.text().includes('[docAccess] actor=uid:uid_dogsfun rol=cliente documentoId=aXrcsQLhIykbJoCor9pa clienteId=77.777.777-9 resultado=deny_403_cross_tenant'));

    // Admin sí puede ver el mismo documento -> allow
    const adminAllowed = await accessControl.authorizeDocumentAccess({
        authUser: { uid: 'uid_admin' },
        isAdmin: true,
        documentoId: 'aXrcsQLhIykbJoCor9pa',
        fetchDocumentMetadata: (docId, opts) => accessControl.findDocumentMetadataById(fakeDb, docId, opts),
        logger
    });
    assert.equal(adminAllowed.allowed, true);
    assert.equal(adminAllowed.clienteId, '77.777.777-9');

    // ID realmente inexistente -> 404 con clienteId=none y resultado=not_found_404
    const notFound = await accessControl.authorizeDocumentAccess({
        authUser: { uid: 'uid_dogsfun' },
        isAdmin: false,
        resolvedClientId: '77.756.756-8',
        documentoId: 'aXrcsQLhYkbiJoCor9pa',
        fetchDocumentMetadata: (docId, opts) => accessControl.findDocumentMetadataById(fakeDb, docId, opts),
        logger
    });
    assert.equal(notFound.allowed, false);
    assert.equal(notFound.status, 404);
    assert.equal(notFound.code, 'DOCUMENT_NOT_FOUND');
    assert.ok(logger.text().includes('[docAccess] actor=uid:uid_dogsfun rol=cliente documentoId=aXrcsQLhYkbiJoCor9pa clienteId=none resultado=not_found_404'));
});

test('10. Normalización de RUT en propiedad de tenant: dueño con formato distinto pasa y otro RUT recibe 403', async () => {
    const logger = createAuditLogger();
    const docMeta = {
        id: 'doc_rut_norm_01',
        clienteId: '77777777-9',
        storageProvider: 'google_drive',
        driveFileId: 'drive_file_norm_01',
        mimeType: 'application/pdf',
        nombreArchivo: 'f29.pdf'
    };

    const ownerAllowed = await accessControl.authorizeDocumentAccess({
        authUser: { uid: 'uid_michisfun' },
        isAdmin: false,
        resolvedClientId: '77.777.777-9',
        documentoId: 'doc_rut_norm_01',
        fetchDocumentMetadata: async () => docMeta,
        logger
    });
    assert.equal(ownerAllowed.allowed, true);

    const otherDenied = await accessControl.authorizeDocumentAccess({
        authUser: { uid: 'uid_dogsfun' },
        isAdmin: false,
        resolvedClientId: '77.756.756-8',
        documentoId: 'doc_rut_norm_01',
        fetchDocumentMetadata: async () => docMeta,
        logger
    });
    assert.equal(otherDenied.allowed, false);
    assert.equal(otherDenied.status, 403);
    assert.equal(otherDenied.code, 'ACCESS_DENIED');
});
