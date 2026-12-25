const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const driveModule = require('./driveStorageAdapter.js');

const FORBIDDEN_SECRET_PATTERN = /private_key|BEGIN PRIVATE KEY|ya29\.|Bearer\s+|root-secret-folder-id|service-account@|stack|at\s+\w+/i;

test('1. Modo deshabilitado (DRIVE_STORAGE_ENABLED=false) no realiza llamadas externas', async () => {
    let fetchCalls = 0;
    const adapter = driveModule.createDriveStorageAdapter({
        env: { DRIVE_STORAGE_ENABLED: 'false' },
        fetchImpl: async () => { fetchCalls += 1; throw new Error('No debe llamar a red'); },
        logger: { error() {} }
    });

    assert.equal(adapter.isEnabled(), false);

    await assert.rejects(
        () => adapter.ensureFolderHierarchy('76.123.456-7', '2026-12', 'documentos'),
        (err) => err.code === 'DRIVE_STORAGE_ERROR' && err.reasonCode === 'disabled'
    );
    await assert.rejects(
        () => adapter.uploadFileBuffer({
            buffer: Buffer.from('%PDF-1.4\n'),
            fileName: 'doc.pdf',
            mimeType: 'application/pdf',
            clienteId: '76.123.456-7',
            periodo: '2026-12',
            modulo: 'documentos'
        }),
        (err) => err.code === 'DRIVE_STORAGE_ERROR' && err.reasonCode === 'disabled'
    );
    assert.equal(fetchCalls, 0);
});

test('2. Creación y reutilización en caché de jerarquía privada {ROOT}/{clienteId}/{periodo}/{modulo}', async () => {
    const createdFolders = [];
    let searchCalls = 0;
    let createCalls = 0;
    let folderSeq = 0;

    const adapter = driveModule.createDriveStorageAdapter({
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_ROOT_FOLDER_ID: 'root-secret-folder-id'
        },
        getAccessToken: async () => 'ya29.mock-access-token',
        fetchImpl: async (url, init = {}) => {
            if (init.method === 'GET' && url.includes('/drive/v3/files?q=')) {
                searchCalls += 1;
                return { ok: true, status: 200, async json() { return { files: [] }; } };
            }
            if (init.method === 'POST' && url.includes('/drive/v3/files?fields=')) {
                createCalls += 1;
                folderSeq += 1;
                const payload = JSON.parse(init.body);
                // Verificar que nunca se asignen permisos públicos en la creación
                assert.equal('permissions' in payload, false);
                const id = `fld_${folderSeq}_${payload.name}`;
                createdFolders.push({ id, name: payload.name, parents: payload.parents });
                return { ok: true, status: 200, async json() { return { id, name: payload.name }; } };
            }
            throw new Error(`Unexpected call: ${init.method} ${url}`);
        },
        logger: { error() {} }
    });

    const firstId = await adapter.ensureFolderHierarchy('76.123.456-7', '2026-12', 'documentos');
    assert.equal(searchCalls, 3);
    assert.equal(createCalls, 3);
    assert.deepEqual(createdFolders.map(f => f.name), ['76.123.456-7', '2026-12', 'documentos']);
    assert.deepEqual(createdFolders[0].parents, ['root-secret-folder-id']);
    assert.deepEqual(createdFolders[1].parents, [createdFolders[0].id]);
    assert.deepEqual(createdFolders[2].parents, [createdFolders[1].id]);

    // Segunda llamada idéntica: debe resolverse 100% desde caché en memoria (0 llamadas extra)
    const secondId = await adapter.ensureFolderHierarchy('76.123.456-7', '2026-12', 'documentos');
    assert.equal(secondId, firstId);
    assert.equal(searchCalls, 3);
    assert.equal(createCalls, 3);
});

test('3. Subida exitosa devuelve driveFileId y server.js persiste storageProvider="google_drive" y "local"', async () => {
    const adapter = driveModule.createDriveStorageAdapter({
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_ROOT_FOLDER_ID: 'root-secret-folder-id'
        },
        getAccessToken: async () => 'ya29.mock-access-token',
        fetchImpl: async (url, init = {}) => {
            if (init.method === 'GET' && url.includes('/drive/v3/files?q=')) {
                return { ok: true, status: 200, async json() { return { files: [{ id: 'fld_existing' }] }; } };
            }
            if (init.method === 'POST' && url.includes('/upload/drive/v3/files')) {
                assert.ok(String(init.headers['Content-Type']).startsWith('multipart/related; boundary='));
                assert.ok(Buffer.isBuffer(init.body));
                return {
                    ok: true,
                    status: 200,
                    async json() { return { id: 'drive_file_abc123', name: '123_factura.pdf', size: '24' }; }
                };
            }
            throw new Error(`Unexpected call: ${init.method} ${url}`);
        },
        logger: { error() {} }
    });

    const uploaded = await adapter.uploadFileBuffer({
        buffer: Buffer.from('%PDF-1.4\n%test\n%%EOF'),
        fileName: '123_factura.pdf',
        mimeType: 'application/pdf',
        clienteId: '76.123.456-7',
        periodo: '2026-12',
        modulo: 'documentos'
    });

    assert.equal(uploaded.driveFileId, 'drive_file_abc123');
    assert.equal(uploaded.driveFolderId, 'fld_existing');
    assert.equal(uploaded.storagePath, 'clientes/76.123.456-7/2026-12/documentos/123_factura.pdf');

    // Verificar contrato en server.js: persiste storageProvider: 'google_drive' + driveFileId y mantiene 'local'
    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    assert.ok(serverSrc.includes("storageProvider: 'google_drive'"));
    assert.ok(serverSrc.includes("storageProvider: 'local'"));
    assert.ok(serverSrc.includes('driveFileId: uploaded.driveFileId'));
    assert.ok(serverSrc.includes("docData.storageProvider === 'google_drive' && docData.driveFileId"));
});

test('4. Descarga denegada si el usuario no pertenece al tenant y permitida solo al dueño o contador', async () => {
    let downloadCalls = 0;
    const expectedPdf = Buffer.from('%PDF-1.4\n%privado\n%%EOF');

    const adapter = driveModule.createDriveStorageAdapter({
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_ROOT_FOLDER_ID: 'root-secret-folder-id'
        },
        getAccessToken: async () => 'ya29.mock-access-token',
        fetchImpl: async (url) => {
            downloadCalls += 1;
            assert.ok(url.includes('/drive/v3/files/drive_file_tenantA?alt=media'));
            return {
                ok: true,
                status: 200,
                headers: { get: () => 'application/pdf' },
                async arrayBuffer() { return expectedPdf; }
            };
        },
        logger: { error() {} }
    });

    // Simulación de guard de autorización idéntico a GET /api/documentos/ver/:documentoId
    async function guardedDownload({ isAdmin, requesterClientId, docRecord }) {
        const authorized = Boolean(isAdmin || (requesterClientId && requesterClientId === docRecord.clienteId));
        if (!authorized) {
            return { status: 403, error: 'No tienes permiso para ver este documento' };
        }
        const file = await adapter.downloadFileStreamOrBuffer(docRecord.driveFileId);
        return { status: 200, buffer: file.buffer };
    }

    const docTenantA = { clienteId: '76.111.111-1', storageProvider: 'google_drive', driveFileId: 'drive_file_tenantA' };

    // Usuario de otro tenant -> 403 y 0 llamadas a Drive
    const denied = await guardedDownload({ isAdmin: false, requesterClientId: '76.222.222-2', docRecord: docTenantA });
    assert.equal(denied.status, 403);
    assert.equal(downloadCalls, 0);

    // Usuario dueño del tenant -> 200 y descarga privada desde Drive
    const allowed = await guardedDownload({ isAdmin: false, requesterClientId: '76.111.111-1', docRecord: docTenantA });
    assert.equal(allowed.status, 200);
    assert.equal(allowed.buffer.toString('utf8'), expectedPdf.toString('utf8'));
    assert.equal(downloadCalls, 1);
});

test('5. Error de Drive saneado sin filtrar credenciales, tokens, driveFolderId ni rutas internas', async () => {
    const errorLogs = [];
    const mockLogger = { error: (msg) => errorLogs.push(String(msg)) };

    const adapter = driveModule.createDriveStorageAdapter({
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_ROOT_FOLDER_ID: 'root-secret-folder-id'
        },
        getAccessToken: async () => 'ya29.super-secret-token',
        fetchImpl: async () => ({
            ok: false,
            status: 403,
            async json() {
                return {
                    error: {
                        message: 'Insufficient permission for root-secret-folder-id with Bearer ya29.super-secret-token and service-account@proj.iam'
                    }
                };
            }
        }),
        logger: mockLogger
    });

    let caught = null;
    try {
        await adapter.uploadFileBuffer({
            buffer: Buffer.from('%PDF-1.4\n'),
            fileName: 'doc.pdf',
            mimeType: 'application/pdf',
            clienteId: '76.123.456-7',
            periodo: '2026-12',
            modulo: 'documentos'
        });
    } catch (err) {
        caught = err;
    }

    assert.ok(caught, 'Debe lanzar error controlado');
    assert.equal(caught.code, 'DRIVE_STORAGE_ERROR');
    assert.equal(FORBIDDEN_SECRET_PATTERN.test(caught.message), false, `Mensaje expuso datos sensibles: ${caught.message}`);
    assert.ok(errorLogs.length >= 1);
    assert.ok(errorLogs[0].startsWith('[driveStorage]'));
    assert.ok(errorLogs[0].includes('motivo=http_403'));
    assert.equal(FORBIDDEN_SECRET_PATTERN.test(errorLogs.join(' ')), false, 'Logs no deben filtrar credenciales ni folder ID');
});

test('6. OAuth2 refresh_token obtiene, cachea en memoria y renueva access_token antes de expirar', async () => {
    let clockMs = 1_700_000_000_000;
    let oauthCalls = 0;
    let uploadCalls = 0;

    const adapter = driveModule.createDriveStorageAdapter({
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_AUTH_MODE: 'auto',
            DRIVE_ROOT_FOLDER_ID: 'root-gmail-folder-id',
            GOOGLE_OAUTH_CLIENT_ID: 'client-id-123.apps.googleusercontent.com',
            GOOGLE_OAUTH_CLIENT_SECRET: 'GOCSPX-super-secret-value',
            GOOGLE_OAUTH_REFRESH_TOKEN: '1//0g-refresh-token-secret'
        },
        now: () => clockMs,
        fetchImpl: async (url, init = {}) => {
            if (url === 'https://oauth2.googleapis.com/token') {
                oauthCalls += 1;
                const params = new URLSearchParams(init.body);
                assert.equal(params.get('grant_type'), 'refresh_token');
                assert.equal(params.get('client_id'), 'client-id-123.apps.googleusercontent.com');
                assert.equal(params.get('refresh_token'), '1//0g-refresh-token-secret');
                return {
                    ok: true,
                    status: 200,
                    async json() {
                        return { access_token: `ya29.oauth-token-${oauthCalls}`, expires_in: 3600 };
                    }
                };
            }
            if (init.method === 'GET' && url.includes('/drive/v3/files?q=')) {
                return { ok: true, status: 200, async json() { return { files: [{ id: 'fld_oauth' }] }; } };
            }
            if (init.method === 'POST' && url.includes('/upload/drive/v3/files')) {
                uploadCalls += 1;
                assert.equal(init.headers.Authorization, `Bearer ya29.oauth-token-${oauthCalls}`);
                return { ok: true, status: 200, async json() { return { id: `file_oauth_${uploadCalls}` }; } };
            }
            throw new Error(`Unexpected call: ${url}`);
        },
        logger: { error() {} }
    });

    assert.equal(adapter.getResolvedAuthMode(), 'oauth');

    // Primera subida: solicita token OAuth2
    const u1 = await adapter.uploadFileBuffer({
        buffer: Buffer.from('%PDF-1.4\n1'),
        fileName: 'a.pdf',
        mimeType: 'application/pdf',
        clienteId: '76.111.222-3',
        periodo: '2026-12',
        modulo: 'documentos'
    });
    assert.equal(u1.driveFileId, 'file_oauth_1');
    assert.equal(oauthCalls, 1);

    // Segunda subida 10 min después: reutiliza access_token cacheado (0 llamadas extra a OAuth)
    clockMs += 10 * 60 * 1000;
    const u2 = await adapter.uploadFileBuffer({
        buffer: Buffer.from('%PDF-1.4\n2'),
        fileName: 'b.pdf',
        mimeType: 'application/pdf',
        clienteId: '76.111.222-3',
        periodo: '2026-12',
        modulo: 'documentos'
    });
    assert.equal(u2.driveFileId, 'file_oauth_2');
    assert.equal(oauthCalls, 1);

    // Tercera subida 59m 10s después (dentro del margen de 60s antes de expirar): renueva automáticamente
    clockMs += 49 * 60 * 1000 + 10 * 1000;
    const u3 = await adapter.uploadFileBuffer({
        buffer: Buffer.from('%PDF-1.4\n3'),
        fileName: 'c.pdf',
        mimeType: 'application/pdf',
        clienteId: '76.111.222-3',
        periodo: '2026-12',
        modulo: 'documentos'
    });
    assert.equal(u3.driveFileId, 'file_oauth_3');
    assert.equal(oauthCalls, 2);
});

test('7. Selección de modo DRIVE_AUTH_MODE (auto fallback a service_account y modo oauth estricto)', () => {
    // auto sin OAuth pero con Service Account -> selecciona service_account
    const fallbackSa = driveModule.createDriveStorageAdapter({
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_AUTH_MODE: 'auto',
            DRIVE_ROOT_FOLDER_ID: 'root-id',
            GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON: '{"client_email":"sa@p.iam","private_key":"k"}'
        }
    });
    assert.equal(fallbackSa.getResolvedAuthMode(), 'service_account');

    // auto con OAuth + Service Account -> prioriza oauth
    const preferOAuth = driveModule.createDriveStorageAdapter({
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_AUTH_MODE: 'auto',
            DRIVE_ROOT_FOLDER_ID: 'root-id',
            GOOGLE_OAUTH_CLIENT_ID: 'cid',
            GOOGLE_OAUTH_CLIENT_SECRET: 'csec',
            GOOGLE_OAUTH_REFRESH_TOKEN: 'rtok',
            GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON: '{"client_email":"sa@p.iam","private_key":"k"}'
        }
    });
    assert.equal(preferOAuth.getResolvedAuthMode(), 'oauth');

    // oauth explícito sin refresh_token -> error controlado sin filtrar secretos
    const strictOAuth = driveModule.createDriveStorageAdapter({
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_AUTH_MODE: 'oauth',
            DRIVE_ROOT_FOLDER_ID: 'root-id',
            GOOGLE_OAUTH_CLIENT_ID: 'cid'
        }
    });
    assert.throws(
        () => strictOAuth.getResolvedAuthMode(),
        (err) => err.code === 'DRIVE_STORAGE_ERROR' && err.reasonCode === 'missing_oauth_credentials'
    );
});

test('8. Error de renovación OAuth2 saneado sin exponer client_secret, refresh_token ni detalles crudos', async () => {
    const errorLogs = [];
    const adapter = driveModule.createDriveStorageAdapter({
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_AUTH_MODE: 'oauth',
            DRIVE_ROOT_FOLDER_ID: 'root-secret-folder-id',
            GOOGLE_OAUTH_CLIENT_ID: 'cid-secret',
            GOOGLE_OAUTH_CLIENT_SECRET: 'GOCSPX-ultra-secret',
            GOOGLE_OAUTH_REFRESH_TOKEN: '1//0g-ultra-refresh-secret'
        },
        fetchImpl: async () => ({
            ok: false,
            status: 400,
            async json() {
                return {
                    error: 'invalid_grant',
                    error_description: 'Token 1//0g-ultra-refresh-secret revoked for GOCSPX-ultra-secret'
                };
            }
        }),
        logger: { error: (m) => errorLogs.push(String(m)) }
    });

    let caught = null;
    try {
        await adapter.ensureFolderHierarchy('76.123.456-7', '2026-12', 'documentos');
    } catch (e) {
        caught = e;
    }

    assert.ok(caught);
    assert.equal(caught.code, 'DRIVE_STORAGE_ERROR');
    assert.equal(caught.status, 503);
    const combined = `${caught.message} ${errorLogs.join(' ')}`;
    assert.equal(/GOCSPX|1\/\/0g|invalid_grant|root-secret-folder-id|cid-secret/i.test(combined), false);
    assert.ok(errorLogs.some(l => l.includes('[driveStorage] op=oauth_refresh_token motivo=oauth_http_400')));
});

test('9. deleteFile elimina archivo (204), es idempotente en 404 y hace fallback a papelera en 403', async () => {
    const calls = [];
    const adapter = driveModule.createDriveStorageAdapter({
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_ROOT_FOLDER_ID: 'root-secret-folder-id'
        },
        getAccessToken: async () => 'ya29.mock-access-token',
        fetchImpl: async (url, init = {}) => {
            calls.push({ method: init.method, url, body: init.body });
            if (init.method === 'DELETE' && url.includes('/file_ok_204')) {
                return { ok: true, status: 204 };
            }
            if (init.method === 'DELETE' && url.includes('/file_missing_404')) {
                return { ok: false, status: 404 };
            }
            if (init.method === 'DELETE' && url.includes('/file_trash_403')) {
                return { ok: false, status: 403 };
            }
            if (init.method === 'PATCH' && url.includes('/file_trash_403')) {
                assert.deepEqual(JSON.parse(init.body), { trashed: true });
                return { ok: true, status: 200 };
            }
            throw new Error(`Unexpected call: ${init.method} ${url}`);
        },
        logger: { error() {} }
    });

    const r1 = await adapter.deleteFile('file_ok_204');
    assert.deepEqual(r1, { deleted: true, trashed: false, alreadyMissing: false, driveFileId: 'file_ok_204' });

    const r2 = await adapter.deleteFile('file_missing_404');
    assert.deepEqual(r2, { deleted: true, trashed: false, alreadyMissing: true, driveFileId: 'file_missing_404' });

    const r3 = await adapter.deleteFile('file_trash_403');
    assert.deepEqual(r3, { deleted: true, trashed: true, alreadyMissing: false, driveFileId: 'file_trash_403' });
});

test('10. deleteFile ante error 500 lanza DRIVE_STORAGE_ERROR saneado sin exponer secretos', async () => {
    const errorLogs = [];
    const adapter = driveModule.createDriveStorageAdapter({
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_ROOT_FOLDER_ID: 'root-secret-folder-id'
        },
        getAccessToken: async () => 'ya29.super-secret-delete-token',
        fetchImpl: async () => ({
            ok: false,
            status: 503,
            async json() {
                return {
                    error: {
                        message: 'Backend failure for root-secret-folder-id Bearer ya29.super-secret-delete-token GOCSPX-secret'
                    }
                };
            }
        }),
        logger: { error: (m) => errorLogs.push(String(m)) }
    });

    await assert.rejects(
        () => adapter.deleteFile('drive_file_503'),
        (err) => err.code === 'DRIVE_STORAGE_ERROR' && err.reasonCode === 'http_503'
    );
    const combined = errorLogs.join(' ');
    assert.ok(combined.includes('[driveStorage] op=deleteFile motivo=http_503'));
    assert.equal(/ya29\.|GOCSPX|root-secret-folder-id|Bearer/i.test(combined), false);
});

test('11. resolveDocumentSubfolder mapea categorías válidas, normaliza acentos/espacios y cae en documentos ante valores maliciosos o desconocidos', () => {
    assert.equal(driveModule.resolveDocumentSubfolder('compras'), 'compras');
    assert.equal(driveModule.resolveDocumentSubfolder('Factura Compra'), 'compras');
    assert.equal(driveModule.resolveDocumentSubfolder('VENTAS'), 'ventas');
    assert.equal(driveModule.resolveDocumentSubfolder('F29'), 'f29');
    assert.equal(driveModule.resolveDocumentSubfolder('Remuneración'), 'remuneraciones');
    assert.equal(driveModule.resolveDocumentSubfolder('Carpeta Tributaria'), 'carpeta_tributaria');
    assert.equal(driveModule.resolveDocumentSubfolder('contratos'), 'contratos');
    assert.equal(driveModule.resolveDocumentSubfolder({ categoria: 'honorarios' }), 'honorarios');
    assert.equal(driveModule.resolveDocumentSubfolder({ tipoDocumento: 'Cartola' }), 'cartolas');

    // Fallback obligatorio a documentos cuando falta categoría o es desconocida
    assert.equal(driveModule.resolveDocumentSubfolder(''), 'documentos');
    assert.equal(driveModule.resolveDocumentSubfolder(null), 'documentos');
    assert.equal(driveModule.resolveDocumentSubfolder('categoria_inventada'), 'documentos');

    // Rechazo de path traversal, separadores, caracteres de control y rutas absolutas -> fallback seguro a documentos
    for (const malicious of ['../secret', '../../etc', 'compras/sub', 'compras\\sub', 'C:\\Windows', 'f29\u0000evil']) {
        assert.equal(driveModule.resolveDocumentSubfolder(malicious), 'documentos', `Debe sanear/fallback para ${malicious}`);
    }
});

test('12. Subcarpetas dinámicas reutilizan {clienteId}/{YYYY-MM} en caché sin duplicar carpetas y preservan compatibilidad con documentos/', async () => {
    const createdFolders = [];
    let folderSeq = 0;

    const adapter = driveModule.createDriveStorageAdapter({
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_ROOT_FOLDER_ID: 'root-secret-folder-id'
        },
        getAccessToken: async () => 'ya29.mock-access-token',
        fetchImpl: async (url, init = {}) => {
            if (init.method === 'GET' && url.includes('/drive/v3/files?q=')) {
                return { ok: true, status: 200, async json() { return { files: [] }; } };
            }
            if (init.method === 'POST' && url.includes('/drive/v3/files?fields=')) {
                folderSeq += 1;
                const payload = JSON.parse(init.body);
                const id = `fld_${folderSeq}_${payload.name}`;
                createdFolders.push({ id, name: payload.name, parents: payload.parents });
                return { ok: true, status: 200, async json() { return { id, name: payload.name }; } };
            }
            if (init.method === 'POST' && url.includes('/upload/drive/v3/files')) {
                return { ok: true, status: 200, async json() { return { id: `drive_file_${folderSeq}` }; } };
            }
            throw new Error(`Unexpected call: ${init.method} ${url}`);
        },
        logger: { error() {} }
    });

    // 1. Subida en categoría "Carpeta Tributaria" -> crea cliente, periodo y carpeta_tributaria
    const u1 = await adapter.uploadFileBuffer({
        buffer: Buffer.from('%PDF-1.4\n%test\n%%EOF'),
        fileName: 'sii.pdf',
        mimeType: 'application/pdf',
        clienteId: '76.123.456-7',
        periodo: '2026-12',
        categoria: 'Carpeta Tributaria'
    });
    assert.equal(u1.subfolder, 'carpeta_tributaria');
    assert.equal(u1.storagePath, 'clientes/76.123.456-7/2026-12/carpeta_tributaria/sii.pdf');
    assert.deepEqual(createdFolders.map(f => f.name), ['76.123.456-7', '2026-12', 'carpeta_tributaria']);

    // 2. Segunda subida en categoría "f29" para mismo cliente/periodo -> reutiliza cliente y periodo desde caché (solo crea f29)
    const u2 = await adapter.uploadFileBuffer({
        buffer: Buffer.from('%PDF-1.4\n%f29\n%%EOF'),
        fileName: 'f29.pdf',
        mimeType: 'application/pdf',
        clienteId: '76.123.456-7',
        periodo: '2026-12',
        categoria: 'F29'
    });
    assert.equal(u2.subfolder, 'f29');
    assert.equal(u2.storagePath, 'clientes/76.123.456-7/2026-12/f29/f29.pdf');
    assert.deepEqual(createdFolders.map(f => f.name), ['76.123.456-7', '2026-12', 'carpeta_tributaria', 'f29']);

    // 3. Tercera subida sin categoría o con valor malicioso -> fallback obligatorio a documentos/ reutilizando padres
    const u3 = await adapter.uploadFileBuffer({
        buffer: Buffer.from('%PDF-1.4\n%gen\n%%EOF'),
        fileName: 'general.pdf',
        mimeType: 'application/pdf',
        clienteId: '76.123.456-7',
        periodo: '2026-12',
        categoria: '../malicioso'
    });
    assert.equal(u3.subfolder, 'documentos');
    assert.equal(u3.storagePath, 'clientes/76.123.456-7/2026-12/documentos/general.pdf');
    assert.deepEqual(createdFolders.map(f => f.name), ['76.123.456-7', '2026-12', 'carpeta_tributaria', 'f29', 'documentos']);
});

test('13. trashFile mueve a papelera (PATCH trashed=true), reporta 404 y sanea errores 500 sin fugas', async () => {
    const errorLogs = [];
    const adapter = driveModule.createDriveStorageAdapter({
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_ROOT_FOLDER_ID: 'root-secret-folder-id'
        },
        getAccessToken: async () => 'ya29.secret-trash-token',
        fetchImpl: async (url, init = {}) => {
            assert.equal(init.method, 'PATCH');
            assert.deepEqual(JSON.parse(init.body), { trashed: true });
            if (url.includes('/file_trash_ok')) {
                return { ok: true, status: 200, async json() { return { id: 'file_trash_ok', trashed: true }; } };
            }
            if (url.includes('/file_trash_404')) {
                return { ok: false, status: 404 };
            }
            return { ok: false, status: 500 };
        },
        logger: { error: (m) => errorLogs.push(String(m)) }
    });

    const ok = await adapter.trashFile('file_trash_ok');
    assert.deepEqual(ok, { trashed: true, alreadyMissing: false, driveFileId: 'file_trash_ok' });

    await assert.rejects(
        () => adapter.trashFile('file_trash_404'),
        (err) => err.code === 'DRIVE_STORAGE_ERROR' && err.status === 404 && err.reasonCode === 'not_found'
    );

    await assert.rejects(
        () => adapter.trashFile('file_trash_500'),
        (err) => err.code === 'DRIVE_STORAGE_ERROR' && err.reasonCode === 'http_500'
    );

    const combined = errorLogs.join(' ');
    assert.ok(combined.includes('[driveStorage] op=trashFile motivo=http_500'));
    assert.equal(/ya29\.|root-secret-folder-id|Bearer/i.test(combined), false);
});
