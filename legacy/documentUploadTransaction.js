/**
 * @module documentUploadTransaction
 * @description Orquestador transaccional con compensación automática (patrón Saga) e idempotencia
 *              para la carga documental entre almacenamiento binario (Google Drive / local) y Firestore.
 *
 * Garantías:
 * 1. Nunca persiste metadatos apuntando a un `driveFileId` inexistente o si falla la subida binaria.
 * 2. Si la subida binaria tiene éxito pero falla el guardado de metadatos en Firestore, ejecuta
 *    compensación automática (`deleteDriveFile` o borrado seguro local) y registra el resultado.
 * 3. Si la compensación también falla, registra el incidente con estado `pendiente_conciliacion`
 *    en Firestore (best-effort) y siempre en logs estructurados redactados.
 * 4. Evita subidas duplicadas concurrentes por doble clic o reintentos con la misma `idempotencyKey`.
 * 5. Nunca imprime `client_secret`, `refresh_token`, `access_token`, credenciales ni rutas absolutas en logs.
 */

'use strict';

const crypto = require('crypto');

const DEFAULT_IDEMPOTENCY_TTL_MS = 2 * 60 * 1000; // 2 minutos
const SAFE_DRIVE_FILE_ID_REGEX = /^[a-zA-Z0-9_-]{4,128}$/;
const SAFE_IDEMPOTENCY_KEY_REGEX = /^[a-zA-Z0-9._:-]{8,128}$/;
const SAFE_ERROR_CODE_REGEX = /^[a-zA-Z0-9_./-]{2,64}$/;

function isValidDriveFileId(value) {
    return typeof value === 'string' && SAFE_DRIVE_FILE_ID_REGEX.test(value.trim());
}

function sanitizeIdempotencyKey(rawKey) {
    const cleaned = String(rawKey || '').trim();
    if (!cleaned || !SAFE_IDEMPOTENCY_KEY_REGEX.test(cleaned)) {
        return '';
    }
    return cleaned;
}

function sanitizeLogToken(value, fallback = 'unknown') {
    const cleaned = String(value || '')
        .trim()
        .replace(/[^a-zA-Z0-9._:/-]/g, '_')
        .slice(0, 96);
    return cleaned || fallback;
}

/**
 * Extrae únicamente un código simbólico seguro del error para logs e incidentes.
 * Nunca propaga `err.message` crudo (que podría contener tokens, secretos o rutas del SO).
 */
function classifySafeReason(err) {
    if (!err) return 'unknown_error';
    if (typeof err.reasonCode === 'string' && SAFE_ERROR_CODE_REGEX.test(err.reasonCode.trim())) {
        return err.reasonCode.trim();
    }
    if (typeof err.code === 'string' && SAFE_ERROR_CODE_REGEX.test(err.code.trim())) {
        return err.code.trim().toLowerCase();
    }
    if (typeof err.code === 'number' && Number.isInteger(err.code)) {
        return `grpc_${err.code}`;
    }
    const name = String(err.name || '');
    const msg = String(err.message || '');
    if (name === 'AbortError' || name === 'TimeoutError' || /timeout|aborted|etimedout/i.test(msg)) {
        return 'timeout';
    }
    if (/econnrefused|econnreset|enotfound|network|socket/i.test(msg)) {
        return 'network_error';
    }
    const httpMatch = msg.match(/(?:drive_http_|http_)(\d{3})/);
    if (httpMatch) {
        return `http_${httpMatch[1]}`;
    }
    if (Number.isInteger(err.status) && err.status >= 400) {
        return `http_${err.status}`;
    }
    return 'internal_error';
}

function writeLog(logger, level, message) {
    if (!logger) return;
    const fn = typeof logger[level] === 'function'
        ? logger[level]
        : (typeof logger.error === 'function' ? logger.error : null);
    if (fn) {
        fn.call(logger, message);
    }
}

function createDocumentUploadCoordinator(options = {}) {
    const logger = options.logger || console;
    const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();
    const idempotencyTtlMs = Number(options.idempotencyTtlMs) > 0
        ? Number(options.idempotencyTtlMs)
        : DEFAULT_IDEMPOTENCY_TTL_MS;

    const inFlightKeys = new Set();
    const completedIdempotency = new Map();

    function pruneExpiredIdempotency(nowMs) {
        for (const [key, entry] of completedIdempotency.entries()) {
            if (entry.expiresAt <= nowMs) {
                completedIdempotency.delete(key);
            }
        }
    }

    /**
     * Ejecuta subida binaria + guardado de metadatos con compensación automática y control de concurrencia.
     */
    async function executeUpload({
        clienteId,
        periodo,
        modulo = 'documentos',
        contenidoHash,
        nombreArchivo,
        tamanoBytes = 0,
        origen = 'admin_documentos_upload',
        idempotencyKey = '',
        expectedDocId = null,
        persistBinary,
        persistMetadata,
        deleteDriveFile,
        deleteLocalFile,
        recordReconciliationIncident
    }) {
        const nowMs = nowFn();
        pruneExpiredIdempotency(nowMs);

        const safeClienteId = sanitizeLogToken(clienteId, 'unknown_client');
        const safePeriodo = sanitizeLogToken(periodo, 'unknown_period');
        const safeModulo = sanitizeLogToken(modulo, 'documentos');
        const safeOrigen = sanitizeLogToken(origen, 'documentos_upload');
        const cleanIdemKey = sanitizeIdempotencyKey(idempotencyKey);

        const idemCacheKey = cleanIdemKey ? `idem::${safeClienteId}::${cleanIdemKey}` : '';
        const flightHashKey = contenidoHash
            ? `hash::${safeClienteId}::${safePeriodo}::${safeModulo}::${String(contenidoHash).slice(0, 64)}`
            : '';

        if (idemCacheKey && completedIdempotency.has(idemCacheKey)) {
            const cached = completedIdempotency.get(idemCacheKey);
            writeLog(
                logger,
                'info',
                `[docUpload] op=upload outcome=idempotent_replay origen=${safeOrigen} clienteId=${safeClienteId} periodo=${safePeriodo}`
            );
            return {
                ok: true,
                status: 200,
                idempotentReplay: true,
                result: cached.result
            };
        }

        if ((idemCacheKey && inFlightKeys.has(idemCacheKey)) || (flightHashKey && inFlightKeys.has(flightHashKey))) {
            writeLog(
                logger,
                'warn',
                `[docUpload] op=upload outcome=in_flight_conflict origen=${safeOrigen} clienteId=${safeClienteId} periodo=${safePeriodo}`
            );
            return {
                ok: false,
                status: 409,
                code: 'UPLOAD_IN_PROGRESS',
                error: 'Ya hay una carga en curso para este documento. Espera unos segundos antes de reintentar.',
                estadoConciliacion: 'en_curso',
                retryable: true
            };
        }

        if (idemCacheKey) inFlightKeys.add(idemCacheKey);
        if (flightHashKey) inFlightKeys.add(flightHashKey);

        let persisted = null;
        try {
            // Fase 1: Subir binario al proveedor de almacenamiento
            try {
                persisted = await persistBinary();
            } catch (uploadErr) {
                const status = Number(uploadErr && uploadErr.status) || 502;
                const reason = classifySafeReason(uploadErr);
                writeLog(
                    logger,
                    'error',
                    `[docUpload] op=storage_upload outcome=failed origen=${safeOrigen} clienteId=${safeClienteId} periodo=${safePeriodo} motivo=${reason}`
                );
                return {
                    ok: false,
                    status,
                    code: 'STORAGE_UPLOAD_FAILED',
                    error: uploadErr && uploadErr.status && uploadErr.message
                        ? uploadErr.message
                        : 'No se pudo almacenar el documento en este momento. Intenta nuevamente.',
                    estadoConciliacion: 'sin_cambios',
                    retryable: true
                };
            }

            // Verificar contrato del archivo almacenado antes de crear metadatos
            if (!persisted || !persisted.storageProvider) {
                writeLog(
                    logger,
                    'error',
                    `[docUpload] op=storage_upload outcome=invalid_result origen=${safeOrigen} clienteId=${safeClienteId} periodo=${safePeriodo}`
                );
                return {
                    ok: false,
                    status: 502,
                    code: 'STORAGE_INVALID_RESULT',
                    error: 'No se pudo confirmar el almacenamiento del archivo. Intenta nuevamente.',
                    estadoConciliacion: 'sin_cambios',
                    retryable: true
                };
            }

            if (persisted.storageProvider === 'google_drive' && !isValidDriveFileId(persisted.driveFileId)) {
                writeLog(
                    logger,
                    'error',
                    `[docUpload] op=storage_upload outcome=missing_drive_file_id origen=${safeOrigen} clienteId=${safeClienteId} periodo=${safePeriodo}`
                );
                return {
                    ok: false,
                    status: 502,
                    code: 'STORAGE_INVALID_FILE_ID',
                    error: 'No se pudo confirmar el identificador del archivo en Drive. Intenta nuevamente.',
                    estadoConciliacion: 'sin_cambios',
                    retryable: true
                };
            }

            if (persisted.storageProvider === 'local' && !persisted.nombreArchivoLocal) {
                writeLog(
                    logger,
                    'error',
                    `[docUpload] op=storage_upload outcome=missing_local_file origen=${safeOrigen} clienteId=${safeClienteId} periodo=${safePeriodo}`
                );
                return {
                    ok: false,
                    status: 500,
                    code: 'STORAGE_INVALID_RESULT',
                    error: 'No se pudo confirmar el almacenamiento local del archivo. Intenta nuevamente.',
                    estadoConciliacion: 'sin_cambios',
                    retryable: true
                };
            }

            // Fase 2: Guardar metadatos en Firestore
            try {
                const metadataResult = await persistMetadata(persisted);
                const resultPayload = {
                    ...metadataResult,
                    storageProvider: persisted.storageProvider,
                    estadoConciliacion: 'confirmado'
                };
                if (idemCacheKey) {
                    completedIdempotency.set(idemCacheKey, {
                        result: resultPayload,
                        expiresAt: nowFn() + idempotencyTtlMs
                    });
                }
                return {
                    ok: true,
                    status: 200,
                    idempotentReplay: false,
                    persisted,
                    result: resultPayload
                };
            } catch (metadataErr) {
                // Fase 3: Compensación automática (rollback del binario ya creado)
                const metadataReason = classifySafeReason(metadataErr);
                const safeDriveId = persisted.driveFileId ? sanitizeLogToken(persisted.driveFileId, 'invalid') : 'none';
                writeLog(
                    logger,
                    'error',
                    `[docUpload] op=metadata_persist outcome=failed origen=${safeOrigen} clienteId=${safeClienteId} periodo=${safePeriodo} storageProvider=${sanitizeLogToken(persisted.storageProvider)} driveFileId=${safeDriveId} motivo=${metadataReason}`
                );

                try {
                    let rollbackInfo = null;
                    if (persisted.storageProvider === 'google_drive' && persisted.driveFileId) {
                        if (typeof deleteDriveFile !== 'function') {
                            const noHandlerErr = new Error('missing_delete_handler');
                            noHandlerErr.reasonCode = 'missing_delete_handler';
                            throw noHandlerErr;
                        }
                        rollbackInfo = await deleteDriveFile(persisted.driveFileId);
                    } else if (persisted.storageProvider === 'local' && persisted.nombreArchivoLocal) {
                        if (typeof deleteLocalFile !== 'function') {
                            const noHandlerErr = new Error('missing_local_delete_handler');
                            noHandlerErr.reasonCode = 'missing_local_delete_handler';
                            throw noHandlerErr;
                        }
                        rollbackInfo = await deleteLocalFile(persisted.nombreArchivoLocal);
                    } else {
                        const unsupportedErr = new Error('unsupported_provider');
                        unsupportedErr.reasonCode = 'unsupported_provider';
                        throw unsupportedErr;
                    }

                    if (!rollbackInfo || rollbackInfo.deleted !== true) {
                        const unconfirmedErr = new Error('rollback_not_confirmed');
                        unconfirmedErr.reasonCode = (rollbackInfo && rollbackInfo.reason) || 'rollback_not_confirmed';
                        throw unconfirmedErr;
                    }

                    const rollbackAction = rollbackInfo.alreadyMissing
                        ? 'already_missing'
                        : rollbackInfo.trashed
                            ? 'trashed'
                            : 'deleted';

                    writeLog(
                        logger,
                        'warn',
                        `[docUpload] op=compensation outcome=compensated action=${rollbackAction} origen=${safeOrigen} clienteId=${safeClienteId} periodo=${safePeriodo} storageProvider=${sanitizeLogToken(persisted.storageProvider)} driveFileId=${safeDriveId}`
                    );

                    return {
                        ok: false,
                        status: 500,
                        code: 'METADATA_SAVE_FAILED_ROLLED_BACK',
                        error: 'No se pudo registrar el documento en el portal. Se revirtió el archivo automáticamente; intenta nuevamente.',
                        estadoConciliacion: 'revertido',
                        retryable: true
                    };
                } catch (rollbackErr) {
                    // Fase 4: Falló también la compensación -> registrar incidente pendiente_conciliacion
                    const rollbackReason = classifySafeReason(rollbackErr);
                    const incidentNow = nowFn();
                    const incidentId = `rec_${incidentNow}_${crypto.randomBytes(4).toString('hex')}`;
                    const incident = {
                        id: incidentId,
                        estado: 'pendiente_conciliacion',
                        origen: safeOrigen,
                        storageProvider: persisted.storageProvider,
                        driveFileId: persisted.driveFileId || null,
                        storagePath: persisted.storagePath || null,
                        clienteId: String(clienteId || ''),
                        periodo: String(periodo || ''),
                        modulo: String(modulo || 'documentos'),
                        nombreArchivo: String(nombreArchivo || ''),
                        contenidoHash: String(contenidoHash || ''),
                        tamanoBytes: Number(tamanoBytes) || 0,
                        documentoIdEsperado: expectedDocId || null,
                        motivoErrorMetadatos: metadataReason,
                        motivoErrorCompensacion: rollbackReason,
                        creadoEn: new Date(incidentNow).toISOString()
                    };

                    let persistedInDb = false;
                    if (typeof recordReconciliationIncident === 'function') {
                        try {
                            const recResult = await recordReconciliationIncident(incident);
                            persistedInDb = Boolean(recResult && recResult.persistedInDb !== false);
                        } catch (incidentErr) {
                            writeLog(
                                logger,
                                'error',
                                `[docUpload] op=reconciliation_record outcome=db_write_failed incidentId=${incidentId} motivo=${classifySafeReason(incidentErr)}`
                            );
                        }
                    }

                    writeLog(
                        logger,
                        'error',
                        `[docUpload] op=compensation outcome=failed estado=pendiente_conciliacion incidentId=${incidentId} origen=${safeOrigen} clienteId=${safeClienteId} periodo=${safePeriodo} storageProvider=${sanitizeLogToken(persisted.storageProvider)} driveFileId=${safeDriveId} motivoMetadatos=${metadataReason} motivoCompensacion=${rollbackReason} persistidoEnDb=${persistedInDb}`
                    );

                    return {
                        ok: false,
                        status: 500,
                        code: 'UPLOAD_RECONCILIATION_PENDING',
                        error: 'El archivo se cargó, pero no se pudo finalizar su registro en el portal. Se generó un incidente interno para conciliación.',
                        estadoConciliacion: 'pendiente_conciliacion',
                        incidentId,
                        retryable: false
                    };
                }
            }
        } finally {
            if (idemCacheKey) inFlightKeys.delete(idemCacheKey);
            if (flightHashKey) inFlightKeys.delete(flightHashKey);
        }
    }

    function clearState() {
        inFlightKeys.clear();
        completedIdempotency.clear();
    }

    return {
        executeUpload,
        clearState
    };
}

module.exports = {
    createDocumentUploadCoordinator,
    isValidDriveFileId,
    sanitizeIdempotencyKey,
    classifySafeReason
};
