const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const uploadTx = require('./documentUploadTransaction.js');
const errorSanitizer = require('./js/errorSanitizer.js');

const FORBIDDEN_LEAK_PATTERN = /GOCSPX-|ya29\.|1\/\/0g|client_secret|refresh_token|access_token|Bearer\s+|C:\\Users\\|\/Users\/|\/home\/|private_key/i;

function createMockLogger() {
    const entries = [];
    return {
        entries,
        info: (m) => entries.push({ level: 'info', msg: String(m) }),
        warn: (m) => entries.push({ level: 'warn', msg: String(m) }),
        error: (m) => entries.push({ level: 'error', msg: String(m) }),
        allText: () => entries.map((e) => e.msg).join('\n')
    };
}

test('1. Flujo exitoso: sube binario, guarda metadatos y confirma sin compensación', async () => {
    const logger = createMockLogger();
    const coordinator = uploadTx.createDocumentUploadCoordinator({ logger });
    let deleteCalls = 0;
    let incidentCalls = 0;

    const outcome = await coordinator.executeUpload({
        clienteId: '76.123.456-7',
        periodo: '2026-12',
        modulo: 'documentos',
        contenidoHash: 'a'.repeat(64),
        nombreArchivo: 'factura.pdf',
        tamanoBytes: 1024,
        origen: 'admin_documentos_upload',
        idempotencyKey: 'adm-happy-0001',
        expectedDocId: 'doc_001',
        persistBinary: async () => ({
            storageProvider: 'google_drive',
            driveFileId: 'drive_file_ok_001',
            storagePath: 'clientes/76.123.456-7/2026-12/documentos/1_factura.pdf',
            nombreArchivoLocal: null
        }),
        persistMetadata: async (persisted) => {
            assert.equal(persisted.driveFileId, 'drive_file_ok_001');
            return { docId: 'doc_001', periodo: '2026-12', posibleDuplicado: false, duplicadoDe: null };
        },
        deleteDriveFile: async () => { deleteCalls += 1; return { deleted: true }; },
        recordReconciliationIncident: async () => { incidentCalls += 1; return { persistedInDb: true }; }
    });

    assert.equal(outcome.ok, true);
    assert.equal(outcome.status, 200);
    assert.equal(outcome.idempotentReplay, false);
    assert.equal(outcome.result.docId, 'doc_001');
    assert.equal(outcome.result.estadoConciliacion, 'confirmado');
    assert.equal(deleteCalls, 0);
    assert.equal(incidentCalls, 0);
});

test('2. Fallo de red en Drive: nunca escribe metadatos apuntando a un fileId inexistente', async () => {
    const logger = createMockLogger();
    const coordinator = uploadTx.createDocumentUploadCoordinator({ logger });
    let metadataCalls = 0;
    let deleteCalls = 0;

    const driveErr = new Error('No se pudo conectar con el servicio de almacenamiento.');
    driveErr.status = 503;
    driveErr.reasonCode = 'network_error';

    const outcome = await coordinator.executeUpload({
        clienteId: '76.123.456-7',
        periodo: '2026-12',
        modulo: 'documentos',
        contenidoHash: 'b'.repeat(64),
        nombreArchivo: 'f29.pdf',
        tamanoBytes: 512,
        persistBinary: async () => { throw driveErr; },
        persistMetadata: async () => { metadataCalls += 1; return { docId: 'should_not_exist' }; },
        deleteDriveFile: async () => { deleteCalls += 1; return { deleted: true }; }
    });

    assert.equal(outcome.ok, false);
    assert.equal(outcome.status, 503);
    assert.equal(outcome.code, 'STORAGE_UPLOAD_FAILED');
    assert.equal(outcome.estadoConciliacion, 'sin_cambios');
    assert.equal(outcome.retryable, true);
    assert.equal(metadataCalls, 0);
    assert.equal(deleteCalls, 0);
});

test('3. Drive responde sin driveFileId válido: bloquea guardado de metadatos inconsistentes', async () => {
    const logger = createMockLogger();
    const coordinator = uploadTx.createDocumentUploadCoordinator({ logger });
    let metadataCalls = 0;

    const outcome = await coordinator.executeUpload({
        clienteId: '76.123.456-7',
        periodo: '2026-12',
        modulo: 'documentos',
        contenidoHash: 'c'.repeat(64),
        nombreArchivo: 'cartola.pdf',
        persistBinary: async () => ({
            storageProvider: 'google_drive',
            driveFileId: '',
            storagePath: 'clientes/76.123.456-7/2026-12/documentos/cartola.pdf',
            nombreArchivoLocal: null
        }),
        persistMetadata: async () => { metadataCalls += 1; return { docId: 'bad_doc' }; }
    });

    assert.equal(outcome.ok, false);
    assert.equal(outcome.status, 502);
    assert.equal(outcome.code, 'STORAGE_INVALID_FILE_ID');
    assert.equal(outcome.estadoConciliacion, 'sin_cambios');
    assert.equal(metadataCalls, 0);
});

test('4. Sube a Drive pero falla Firestore: ejecuta deleteFile (rollback) y registra compensación exitosa', async () => {
    const logger = createMockLogger();
    const coordinator = uploadTx.createDocumentUploadCoordinator({ logger });
    const deletedIds = [];
    let incidentCalls = 0;

    const outcome = await coordinator.executeUpload({
        clienteId: '76.123.456-7',
        periodo: '2026-12',
        modulo: 'documentos',
        contenidoHash: 'd'.repeat(64),
        nombreArchivo: 'balance.pdf',
        tamanoBytes: 4096,
        idempotencyKey: 'adm-rollback-0001',
        persistBinary: async () => ({
            storageProvider: 'google_drive',
            driveFileId: 'drive_orphan_candidate_01',
            storagePath: 'clientes/76.123.456-7/2026-12/documentos/balance.pdf',
            nombreArchivoLocal: null
        }),
        persistMetadata: async () => {
            const err = new Error('Simulated Firestore write failure with client_secret=GOCSPX-secret C:\\Users\\sebas\\secret');
            err.code = 'unavailable';
            throw err;
        },
        deleteDriveFile: async (fileId) => {
            deletedIds.push(fileId);
            return { deleted: true, trashed: false, alreadyMissing: false };
        },
        recordReconciliationIncident: async () => { incidentCalls += 1; return { persistedInDb: true }; }
    });

    assert.equal(outcome.ok, false);
    assert.equal(outcome.status, 500);
    assert.equal(outcome.code, 'METADATA_SAVE_FAILED_ROLLED_BACK');
    assert.equal(outcome.estadoConciliacion, 'revertido');
    assert.equal(outcome.retryable, true);
    assert.deepEqual(deletedIds, ['drive_orphan_candidate_01']);
    assert.equal(incidentCalls, 0);

    const logs = logger.allText();
    assert.ok(logs.includes('op=compensation outcome=compensated action=deleted'));
    assert.ok(logs.includes('driveFileId=drive_orphan_candidate_01'));
    assert.equal(FORBIDDEN_LEAK_PATTERN.test(logs), false, `Logs expusieron información sensible: ${logs}`);
    assert.equal(FORBIDDEN_LEAK_PATTERN.test(JSON.stringify(outcome)), false);
});

test('5. Doble falla (Firestore + rollback Drive): marca incidente como pendiente_conciliacion sin filtrar secretos', async () => {
    const logger = createMockLogger();
    const coordinator = uploadTx.createDocumentUploadCoordinator({ logger, now: () => 1766541600000 });
    const recordedIncidents = [];

    const outcome = await coordinator.executeUpload({
        clienteId: '76.999.888-7',
        periodo: '2026-12',
        modulo: 'documentos',
        contenidoHash: 'e'.repeat(64),
        nombreArchivo: 'declaracion.pdf',
        tamanoBytes: 8192,
        expectedDocId: 'doc_pending_99',
        persistBinary: async () => ({
            storageProvider: 'google_drive',
            driveFileId: 'drive_stuck_file_99',
            storagePath: 'clientes/76.999.888-7/2026-12/documentos/declaracion.pdf',
            nombreArchivoLocal: null
        }),
        persistMetadata: async () => {
            const err = new Error('Firestore down refresh_token=1//0g-secret-rt access_token=ya29.secret-at');
            err.code = 'deadline-exceeded';
            throw err;
        },
        deleteDriveFile: async () => {
            const err = new Error('Drive delete failed Bearer ya29.secret-at client_secret=GOCSPX-abc /Users/sebas/key.json');
            err.reasonCode = 'http_503';
            throw err;
        },
        recordReconciliationIncident: async (incident) => {
            recordedIncidents.push(incident);
            return { persistedInDb: true };
        }
    });

    assert.equal(outcome.ok, false);
    assert.equal(outcome.status, 500);
    assert.equal(outcome.code, 'UPLOAD_RECONCILIATION_PENDING');
    assert.equal(outcome.estadoConciliacion, 'pendiente_conciliacion');
    assert.equal(outcome.retryable, false);
    assert.match(outcome.incidentId, /^rec_1766541600000_[a-f0-9]{8}$/);

    assert.equal(recordedIncidents.length, 1);
    assert.equal(recordedIncidents[0].estado, 'pendiente_conciliacion');
    assert.equal(recordedIncidents[0].driveFileId, 'drive_stuck_file_99');
    assert.equal(recordedIncidents[0].documentoIdEsperado, 'doc_pending_99');
    assert.equal(recordedIncidents[0].motivoErrorMetadatos, 'deadline-exceeded');
    assert.equal(recordedIncidents[0].motivoErrorCompensacion, 'http_503');

    const combined = `${logger.allText()}\n${JSON.stringify(outcome)}\n${JSON.stringify(recordedIncidents)}`;
    assert.ok(logger.allText().includes('estado=pendiente_conciliacion'));
    assert.equal(FORBIDDEN_LEAK_PATTERN.test(combined), false, `Fuga sensible detectada:\n${combined}`);
});

test('6. Si también falla guardar el incidente en Firestore, mantiene log estructurado pendiente_conciliacion', async () => {
    const logger = createMockLogger();
    const coordinator = uploadTx.createDocumentUploadCoordinator({ logger });

    const outcome = await coordinator.executeUpload({
        clienteId: '76.111.222-3',
        periodo: '2026-12',
        modulo: 'documentos',
        contenidoHash: 'f'.repeat(64),
        nombreArchivo: 'respaldo.pdf',
        persistBinary: async () => ({
            storageProvider: 'google_drive',
            driveFileId: 'drive_stuck_db_down',
            storagePath: 'clientes/76.111.222-3/2026-12/documentos/respaldo.pdf',
            nombreArchivoLocal: null
        }),
        persistMetadata: async () => { throw Object.assign(new Error('DB down'), { code: 'unavailable' }); },
        deleteDriveFile: async () => { throw Object.assign(new Error('Drive down'), { reasonCode: 'timeout' }); },
        recordReconciliationIncident: async () => { throw Object.assign(new Error('Still down'), { code: 'unavailable' }); }
    });

    assert.equal(outcome.ok, false);
    assert.equal(outcome.estadoConciliacion, 'pendiente_conciliacion');
    assert.ok(outcome.incidentId);
    assert.ok(logger.allText().includes('op=reconciliation_record outcome=db_write_failed'));
    assert.ok(logger.allText().includes('estado=pendiente_conciliacion'));
    assert.ok(logger.allText().includes('persistidoEnDb=false'));
});

test('7. Modo local: falla Firestore -> revierte archivo local sin dejar huérfanos', async () => {
    const logger = createMockLogger();
    const coordinator = uploadTx.createDocumentUploadCoordinator({ logger });
    const deletedLocal = [];

    const outcome = await coordinator.executeUpload({
        clienteId: '76.123.456-7',
        periodo: '2026-12',
        modulo: 'documentos',
        contenidoHash: '1'.repeat(64),
        nombreArchivo: 'local.pdf',
        persistBinary: async () => ({
            storageProvider: 'local',
            driveFileId: null,
            storagePath: 'clientes/76.123.456-7/2026-12/documentos/local.pdf',
            nombreArchivoLocal: 'uploads/clientes/761234567/2026-12/documentos/local.pdf'
        }),
        persistMetadata: async () => { throw new Error('Batch write failed'); },
        deleteLocalFile: async (relPath) => {
            deletedLocal.push(relPath);
            return { deleted: true, alreadyMissing: false };
        }
    });

    assert.equal(outcome.ok, false);
    assert.equal(outcome.code, 'METADATA_SAVE_FAILED_ROLLED_BACK');
    assert.equal(outcome.estadoConciliacion, 'revertido');
    assert.deepEqual(deletedLocal, ['uploads/clientes/761234567/2026-12/documentos/local.pdf']);
});

test('8. Doble clic concurrente bloqueado (409) y reintento con idempotencyKey evita duplicar en Drive', async () => {
    const logger = createMockLogger();
    let clockMs = 1766541600000;
    const coordinator = uploadTx.createDocumentUploadCoordinator({ logger, now: () => clockMs });

    let releaseUpload;
    const uploadBarrier = new Promise((resolve) => { releaseUpload = resolve; });
    let binaryCalls = 0;

    const firstPromise = coordinator.executeUpload({
        clienteId: '76.123.456-7',
        periodo: '2026-12',
        modulo: 'documentos',
        contenidoHash: '2'.repeat(64),
        nombreArchivo: 'duplicado_click.pdf',
        idempotencyKey: 'adm-idem-key-1234',
        persistBinary: async () => {
            binaryCalls += 1;
            await uploadBarrier;
            return {
                storageProvider: 'google_drive',
                driveFileId: `drive_file_${binaryCalls}`,
                storagePath: 'clientes/76.123.456-7/2026-12/documentos/duplicado_click.pdf',
                nombreArchivoLocal: null
            };
        },
        persistMetadata: async () => ({ docId: 'doc_idem_1', periodo: '2026-12', posibleDuplicado: false, duplicadoDe: null })
    });

    // Segunda petición simultánea (doble clic) mientras la primera está en vuelo -> HTTP 409
    const concurrent = await coordinator.executeUpload({
        clienteId: '76.123.456-7',
        periodo: '2026-12',
        modulo: 'documentos',
        contenidoHash: '2'.repeat(64),
        nombreArchivo: 'duplicado_click.pdf',
        idempotencyKey: 'adm-idem-key-1234',
        persistBinary: async () => { binaryCalls += 1; return {}; },
        persistMetadata: async () => ({ docId: 'should_not_run' })
    });

    assert.equal(concurrent.ok, false);
    assert.equal(concurrent.status, 409);
    assert.equal(concurrent.code, 'UPLOAD_IN_PROGRESS');
    assert.equal(binaryCalls, 1);

    // Liberar la primera subida
    releaseUpload();
    const first = await firstPromise;
    assert.equal(first.ok, true);
    assert.equal(first.result.docId, 'doc_idem_1');
    assert.equal(binaryCalls, 1);

    // Reintento posterior con misma idempotencyKey -> idempotentReplay sin re-subir a Drive
    const replay = await coordinator.executeUpload({
        clienteId: '76.123.456-7',
        periodo: '2026-12',
        modulo: 'documentos',
        contenidoHash: '2'.repeat(64),
        nombreArchivo: 'duplicado_click.pdf',
        idempotencyKey: 'adm-idem-key-1234',
        persistBinary: async () => { binaryCalls += 1; return {}; },
        persistMetadata: async () => ({ docId: 'should_not_run_again' })
    });

    assert.equal(replay.ok, true);
    assert.equal(replay.idempotentReplay, true);
    assert.equal(replay.result.docId, 'doc_idem_1');
    assert.equal(binaryCalls, 1);
});

test('9. Contrato de seguridad: sanitizeForLog redacta secretos OAuth y rutas absolutas, y rutas críticas permanecen intactas', () => {
    const dirty = new Error(
        'OAuth fail client_secret=GOCSPX-xyz123 refresh_token=1//0g-rt99 access_token=ya29.at99 at C:\\Users\\sebas\\OneDrive\\Desktop\\SV\\.env and /home/app/secret.json'
    );
    const cleaned = errorSanitizer.sanitizeForLog(dirty);
    assert.equal(FORBIDDEN_LEAK_PATTERN.test(cleaned), false, `sanitizeForLog no redactó todo: ${cleaned}`);

    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    const adminJsSrc = fs.readFileSync(path.join(__dirname, 'js/admin.js'), 'utf8');

    // Verificar contrato preservado de GET /api/documentos/ver/:documentoId y DRIVE_ROOT_FOLDER_ID
    assert.ok(serverSrc.includes("app.get('/api/documentos/ver/:documentoId'"));
    assert.ok(serverSrc.includes('documentUploadCoordinator.executeUpload'));
    assert.ok(serverSrc.includes('driveStorageAdapter.deleteFile'));
    assert.ok(serverSrc.includes('incidentesConciliacionDocumentos'));
    assert.ok(adminJsSrc.includes('X-Idempotency-Key'));
    assert.ok(adminJsSrc.includes("data.estadoConciliacion === 'pendiente_conciliacion'"));
});
