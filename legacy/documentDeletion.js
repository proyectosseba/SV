/**
 * @module documentDeletion
 * @description Orquestador seguro de eliminación documental para SV Contabilidades.
 *
 * Política de negocio:
 * - Google Drive cumple rol de respaldo documental.
 * - Por defecto (`mode: "portal_only"`, `deleteFromDrive: false`), eliminar un documento quita
 *   únicamente sus registros en Firestore (`documentosGlobales` y `clientes/{clienteId}/documentos`)
 *   sin tocar el respaldo físico en Google Drive (`driveAction: "skipped"`).
 * - Solo cuando el contador solicita explícitamente `mode: "trash_drive"` (o `deleteFromDrive: true`),
 *   el backend envía el archivo en Drive a la papelera (`trashed: true`, preferido frente a borrado permanente).
 * - Si Drive falla o el archivo ya no existe en Drive, nunca oculta el error: responde con estado parcial
 *   (`deletedFromPortal: true`, `driveAction: "failed"`, `partialFailure: true`) y registra log saneado.
 */

'use strict';

const fileSecurity = require('./fileSecurity.js');
const documentAccessControl = require('./documentAccessControl.js');
const { classifySafeReason } = require('./documentUploadTransaction.js');

const ALLOWED_DELETE_MODES = new Set(['portal_only', 'trash_drive']);

function sanitizeToken(value, fallback = 'none') {
    const cleaned = String(value || '')
        .trim()
        .replace(/[^a-zA-Z0-9._:-]/g, '_')
        .slice(0, 96);
    return cleaned || fallback;
}

function logDeleteAudit(logger, { actorUid, role, documentoId, clienteId, mode, deletedFromPortal, driveAction, driveReason = 'none', outcome }) {
    if (!logger) return;
    const isWarn = outcome !== 'ok' || driveAction === 'failed';
    const fn = isWarn
        ? (typeof logger.warn === 'function' ? logger.warn : logger.error)
        : (typeof logger.info === 'function' ? logger.info : logger.log);
    if (typeof fn !== 'function') return;

    fn.call(
        logger,
        `[docDelete] actor=uid:${sanitizeToken(actorUid, 'anonymous')} rol=${sanitizeToken(role, 'unknown')} documentoId=${sanitizeToken(documentoId, 'invalid')} clienteId=${sanitizeToken(clienteId, 'none')} mode=${sanitizeToken(mode, 'portal_only')} deletedFromPortal=${Boolean(deletedFromPortal)} driveAction=${sanitizeToken(driveAction, 'skipped')} driveReason=${sanitizeToken(driveReason, 'none')} resultado=${sanitizeToken(outcome, 'unknown')}`
    );
}

/**
 * Resuelve el modo explícito de eliminación. Por defecto siempre `portal_only`.
 */
function parseDeleteMode({ mode, deleteFromDrive } = {}) {
    if (mode !== undefined && mode !== null && String(mode).trim() !== '') {
        const normalized = String(mode).trim().toLowerCase();
        if (!ALLOWED_DELETE_MODES.has(normalized)) {
            return {
                valid: false,
                status: 400,
                code: 'INVALID_DELETE_MODE',
                error: 'Modo de eliminación no válido. Valores permitidos: portal_only o trash_drive.'
            };
        }
        return { valid: true, mode: normalized, deleteFromDrive: normalized === 'trash_drive' };
    }

    if (deleteFromDrive === true || String(deleteFromDrive || '').trim().toLowerCase() === 'true') {
        return { valid: true, mode: 'trash_drive', deleteFromDrive: true };
    }

    return { valid: true, mode: 'portal_only', deleteFromDrive: false };
}

/**
 * Ejecuta la eliminación validando rol admin, formato de ID, pertenencia de tenant y acción opcional en Drive.
 */
async function executeDocumentDeletion({
    authUser = null,
    isAdmin = false,
    documentoId,
    expectedClienteId = null,
    mode,
    deleteFromDrive,
    findMetadata,
    deletePortalRecords,
    deleteLocalFile = null,
    isDriveEnabled = () => false,
    trashDriveFile = null,
    logger = console
}) {
    const actorUid = authUser && typeof authUser.uid === 'string' ? authUser.uid.trim() : '';

    if (!isAdmin) {
        logDeleteAudit(logger, {
            actorUid,
            role: actorUid ? 'cliente' : 'unauthenticated',
            documentoId,
            clienteId: 'none',
            mode: 'portal_only',
            deletedFromPortal: false,
            driveAction: 'skipped',
            outcome: 'deny_403'
        });
        return {
            httpStatus: 403,
            body: {
                success: false,
                code: 'ACCESS_DENIED',
                error: 'Solo el contador puede eliminar documentos.',
                deletedFromPortal: false,
                driveAction: 'skipped'
            }
        };
    }

    const cleanDocId = typeof documentoId === 'string' ? documentoId.trim() : '';
    if (!fileSecurity.isValidDocumentId(cleanDocId)) {
        return {
            httpStatus: 400,
            body: {
                success: false,
                code: 'INVALID_DOCUMENT_ID',
                error: 'Identificador de documento no válido.',
                deletedFromPortal: false,
                driveAction: 'skipped'
            }
        };
    }

    const parsedMode = parseDeleteMode({ mode, deleteFromDrive });
    if (!parsedMode.valid) {
        return {
            httpStatus: parsedMode.status,
            body: {
                success: false,
                code: parsedMode.code,
                error: parsedMode.error,
                deletedFromPortal: false,
                driveAction: 'skipped'
            }
        };
    }

    const docData = await findMetadata(cleanDocId);
    if (!docData) {
        logDeleteAudit(logger, {
            actorUid,
            role: 'admin',
            documentoId: cleanDocId,
            clienteId: 'none',
            mode: parsedMode.mode,
            deletedFromPortal: false,
            driveAction: 'skipped',
            outcome: 'not_found_404'
        });
        return {
            httpStatus: 404,
            body: {
                success: false,
                code: 'DOCUMENT_NOT_FOUND',
                error: 'El documento solicitado no está disponible.',
                deletedFromPortal: false,
                driveAction: 'skipped'
            }
        };
    }

    const docClienteId = typeof docData.clienteId === 'string' ? docData.clienteId.trim() : '';
    const expectedTenant = typeof expectedClienteId === 'string' ? expectedClienteId.trim() : '';

    // Si el cliente esperado viene especificado, validar pertenencia exacta (normalizada por RUT)
    if (expectedTenant && !documentAccessControl.isSameTenant(expectedTenant, docClienteId)) {
        logDeleteAudit(logger, {
            actorUid,
            role: 'admin',
            documentoId: cleanDocId,
            clienteId: docClienteId || 'none',
            mode: parsedMode.mode,
            deletedFromPortal: false,
            driveAction: 'skipped',
            outcome: 'deny_403_tenant_mismatch'
        });
        return {
            httpStatus: 403,
            body: {
                success: false,
                code: 'TENANT_MISMATCH',
                error: 'El documento no pertenece al cliente indicado.',
                deletedFromPortal: false,
                driveAction: 'skipped'
            }
        };
    }

    // 1. Eliminar registros del portal en Firestore (colección global + subcolección del cliente)
    await deletePortalRecords(cleanDocId, docClienteId);

    // 2. Acción sobre almacenamiento físico (nunca automática en Drive salvo solicitud explícita)
    let driveAction = 'skipped';
    let driveReason = 'none';
    let partialFailure = false;
    let warning = null;

    if (parsedMode.mode === 'trash_drive') {
        const isDriveDoc = docData.storageProvider === 'google_drive' && Boolean(docData.driveFileId);
        if (isDriveDoc) {
            if (!isDriveEnabled() || typeof trashDriveFile !== 'function') {
                driveAction = 'failed';
                driveReason = 'drive_disabled';
                partialFailure = true;
                warning = 'El documento se eliminó del portal, pero Google Drive no está habilitado para mover el respaldo a la papelera.';
            } else {
                try {
                    await trashDriveFile(docData.driveFileId);
                    driveAction = 'trashed';
                } catch (driveErr) {
                    driveAction = 'failed';
                    driveReason = classifySafeReason(driveErr);
                    partialFailure = true;
                    warning = driveReason === 'not_found'
                        ? 'El documento se eliminó del portal, pero el archivo ya no existía en Google Drive.'
                        : 'El documento se eliminó del portal, pero falló el envío a la papelera en Google Drive. Verifica manualmente el respaldo.';
                }
            }
        } else if (docData.nombreArchivoLocal && typeof deleteLocalFile === 'function') {
            try {
                await deleteLocalFile(docData.nombreArchivoLocal);
            } catch (localErr) {
                driveReason = classifySafeReason(localErr);
                partialFailure = true;
                warning = 'El documento se eliminó del portal, pero no se pudo retirar el archivo local.';
            }
            driveAction = 'skipped';
        } else {
            driveAction = 'skipped';
            driveReason = 'no_drive_file';
        }
    }

    logDeleteAudit(logger, {
        actorUid,
        role: 'admin',
        documentoId: cleanDocId,
        clienteId: docClienteId || 'none',
        mode: parsedMode.mode,
        deletedFromPortal: true,
        driveAction,
        driveReason,
        outcome: partialFailure ? 'partial_failure' : 'ok'
    });

    if (partialFailure) {
        return {
            httpStatus: 200,
            body: {
                success: true,
                partialFailure: true,
                code: 'PARTIAL_DELETE_DRIVE_FAILED',
                deletedFromPortal: true,
                mode: parsedMode.mode,
                driveAction,
                driveReason,
                warning,
                message: warning
            }
        };
    }

    const message = driveAction === 'trashed'
        ? 'Documento eliminado del portal y enviado a la papelera de Google Drive.'
        : 'Documento eliminado del portal. El respaldo en Google Drive se mantuvo intacto.';

    return {
        httpStatus: 200,
        body: {
            success: true,
            partialFailure: false,
            deletedFromPortal: true,
            mode: parsedMode.mode,
            driveAction,
            message
        }
    };
}

module.exports = {
    ALLOWED_DELETE_MODES,
    parseDeleteMode,
    executeDocumentDeletion,
    logDeleteAudit
};
