/**
 * @module documentAccessControl
 * @description Control de acceso estricto por rol y propiedad de tenant, auditoría mínima redactada
 *              y cabeceras HTTP seguras para `GET /api/documentos/ver/:documentoId`.
 *
 * Reutiliza la sesión existente basada en Firebase Auth ID Token (`Authorization: Bearer <idToken>`),
 * ya sea resuelta por el middleware global `/api` (`req.authUser`, `req.isAdmin`, `req.clientId`) o
 * validada como respaldo si el handler se invoca directamente.
 *
 * Garantías:
 * - Valida identidad y rol ANTES de consultar Firestore `documentosGlobales` o Google Drive.
 * - Cliente: acceso exclusivo si `clienteId` del documento coincide exactamente con su `clientId` (403 si no).
 * - Admin/contador autorizado: acceso permitido con registro de auditoría mínima (`actor`, `rol`,
 *   `documentoId`, `clienteId`, `resultado`, sin secretos, tokens, rutas absolutas ni PII innecesaria).
 * - 404 limpio sin filtrar `driveFileId` ni rutas internas.
 */

'use strict';

const fileSecurity = require('./fileSecurity.js');

function sanitizeAuditValue(value, fallback = 'none') {
    const cleaned = String(value || '')
        .trim()
        .replace(/[^a-zA-Z0-9._:-]/g, '_')
        .slice(0, 96);
    return cleaned || fallback;
}

function logDocumentAccessAudit(logger, { actorUid, role, documentoId, clienteId, outcome }) {
    if (!logger) return;
    const level = outcome === 'allow' ? 'info' : 'warn';
    const fn = typeof logger[level] === 'function'
        ? logger[level]
        : (typeof logger.log === 'function' ? logger.log : null);
    if (!fn) return;

    const line = `[docAccess] actor=uid:${sanitizeAuditValue(actorUid, 'anonymous')} rol=${sanitizeAuditValue(role, 'unknown')} documentoId=${sanitizeAuditValue(documentoId, 'invalid')} clienteId=${sanitizeAuditValue(clienteId, 'none')} resultado=${sanitizeAuditValue(outcome, 'unknown')}`;
    fn.call(logger, line);
}

/**
 * Resuelve la sesión y la autorización estricta para ver un documento, retornando el descriptor
 * autorizado o una respuesta de error controlada sin filtrar secretos ni existencia de archivos ajenos.
 */
async function authorizeDocumentAccess({
    authUser = null,
    isAdmin = false,
    resolvedClientId = null,
    documentoId,
    resolveClientIdByUid,
    fetchDocumentMetadata,
    logger = console
}) {
    // 1. Verificar sesión válida antes de consultar Firestore o Drive
    const uid = authUser && typeof authUser.uid === 'string' ? authUser.uid.trim() : '';
    if (!uid) {
        logDocumentAccessAudit(logger, {
            actorUid: 'anonymous',
            role: 'unauthenticated',
            documentoId,
            clienteId: 'none',
            outcome: 'deny_401'
        });
        return {
            allowed: false,
            status: 401,
            code: 'SESSION_REQUIRED',
            error: 'Debes iniciar sesión para continuar.'
        };
    }

    // 2. Determinar rol e identidad del solicitante ANTES de buscar el documento
    const role = isAdmin ? 'admin' : 'cliente';
    let requesterClientId = null;

    if (!isAdmin) {
        const preResolved = typeof resolvedClientId === 'string' ? resolvedClientId.trim() : '';
        if (preResolved) {
            requesterClientId = preResolved;
        } else if (typeof resolveClientIdByUid === 'function') {
            const lookedUp = await resolveClientIdByUid(uid);
            requesterClientId = typeof lookedUp === 'string' ? lookedUp.trim() : '';
        }

        if (!requesterClientId) {
            logDocumentAccessAudit(logger, {
                actorUid: uid,
                role: 'cliente',
                documentoId,
                clienteId: 'none',
                outcome: 'deny_403_no_client'
            });
            return {
                allowed: false,
                status: 403,
                code: 'ACCESS_DENIED',
                error: 'No tienes permiso para acceder a este documento.'
            };
        }
    }

    // 3. Validar formato de documentoId antes de consultar Firestore/Drive
    const cleanDocId = typeof documentoId === 'string' ? documentoId.trim() : '';
    if (!fileSecurity.isValidDocumentId(cleanDocId)) {
        logDocumentAccessAudit(logger, {
            actorUid: uid,
            role,
            documentoId: 'invalid',
            clienteId: requesterClientId || 'none',
            outcome: 'deny_400_invalid_id'
        });
        return {
            allowed: false,
            status: 400,
            code: 'INVALID_DOCUMENT_ID',
            error: 'Identificador de documento no válido.'
        };
    }

    // 4. Obtener metadatos del documento
    const docData = await fetchDocumentMetadata(cleanDocId);
    if (!docData) {
        logDocumentAccessAudit(logger, {
            actorUid: uid,
            role,
            documentoId: cleanDocId,
            clienteId: requesterClientId || 'none',
            outcome: 'not_found_404'
        });
        return {
            allowed: false,
            status: 404,
            code: 'DOCUMENT_NOT_FOUND',
            error: 'El documento solicitado no está disponible.'
        };
    }

    const docClienteId = typeof docData.clienteId === 'string' ? docData.clienteId.trim() : '';

    // 5. Autorización estricta por rol / propiedad de clienteId
    if (!isAdmin) {
        if (!docClienteId || requesterClientId !== docClienteId) {
            logDocumentAccessAudit(logger, {
                actorUid: uid,
                role: 'cliente',
                documentoId: cleanDocId,
                clienteId: docClienteId || 'none',
                outcome: 'deny_403_cross_tenant'
            });
            return {
                allowed: false,
                status: 403,
                code: 'ACCESS_DENIED',
                error: 'No tienes permiso para acceder a este documento.'
            };
        }
    }

    logDocumentAccessAudit(logger, {
        actorUid: uid,
        role,
        documentoId: cleanDocId,
        clienteId: docClienteId || 'none',
        outcome: 'allow'
    });

    return {
        allowed: true,
        actorUid: uid,
        role,
        documentoId: cleanDocId,
        clienteId: docClienteId,
        docData
    };
}

module.exports = {
    authorizeDocumentAccess,
    logDocumentAccessAudit
};
