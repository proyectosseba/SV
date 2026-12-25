/**
 * @module documentAccessControl
 * @description Control de acceso estricto por rol y propiedad de tenant, resolución consistente
 *              de metadatos (`documentosGlobales` + fallback `clientes/{clienteId}/documentos`),
 *              auditoría mínima redactada y cabeceras HTTP seguras para `GET /api/documentos/ver/:documentoId`.
 *
 * Política explícita de respuesta ante acceso cruzado:
 * - Si el documento existe pero pertenece a otro cliente: responde HTTP `403` (`ACCESS_DENIED`)
 *   y registra auditoría `[docAccess] ... resultado=deny_403_cross_tenant`.
 * - Si el documento no existe en `documentosGlobales` ni en ninguna subcolección `clientes/{clienteId}/documentos`:
 *   responde HTTP `404` (`DOCUMENT_NOT_FOUND`) y registra `[docAccess] ... clienteId=none resultado=not_found_404`.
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

/**
 * Normaliza identificadores de cliente/RUT para comparaciones de pertenencia consistentes
 * (p. ej. `77.777.777-9`, `77777777-9` y `777777779` representan el mismo tenant).
 */
function normalizeTenantIdentifier(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const cleanedRut = raw.replace(/[^0-9kK]/g, '').toUpperCase();
    if (/^\d{7,8}[0-9K]$/.test(cleanedRut)) {
        return cleanedRut;
    }
    return raw.toLowerCase();
}

function isSameTenant(requesterIds, docClienteId) {
    const targetNorm = normalizeTenantIdentifier(docClienteId);
    if (!targetNorm) return false;
    const candidates = Array.isArray(requesterIds) ? requesterIds : [requesterIds];
    return candidates.some((candidate) => {
        const norm = normalizeTenantIdentifier(candidate);
        return Boolean(norm && norm === targetNorm);
    });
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
 * Busca metadatos del documento de forma consistente entre `documentosGlobales` y las
 * subcolecciones `clientes/{clienteId}/documentos`, evitando falsos 404 cuando el documento
 * solo existe en la subcolección del cliente y permitiendo auditar `deny_403_cross_tenant`.
 */
async function findDocumentMetadataById(db, docId, { requesterClientId = null } = {}) {
    if (!db || !docId) return null;

    // 1. Consulta principal en documentosGlobales (usada por la bandeja/visor del contador)
    const globalSnap = await db.collection('documentosGlobales').doc(docId).get();
    if (globalSnap && globalSnap.exists) {
        const data = globalSnap.data() || {};
        return {
            ...data,
            id: globalSnap.id
        };
    }

    // 2. Fallback rápido en la subcolección del cliente solicitante (usada por /api/mis-documentos)
    const cleanRequester = typeof requesterClientId === 'string' ? requesterClientId.trim() : '';
    if (cleanRequester) {
        const ownSnap = await db.collection(`clientes/${cleanRequester}/documentos`).doc(docId).get();
        if (ownSnap && ownSnap.exists) {
            const data = ownSnap.data() || {};
            return {
                ...data,
                id: ownSnap.id,
                clienteId: data.clienteId || cleanRequester
            };
        }
    }

    // 3. Fallback acotado en subcolecciones de clientes para detectar documentos existentes de otro tenant
    const clientesCol = db.collection('clientes');
    let clientRefs = [];
    if (typeof clientesCol.listDocuments === 'function') {
        clientRefs = await clientesCol.listDocuments();
    } else if (typeof clientesCol.get === 'function') {
        const snap = await clientesCol.get();
        clientRefs = (snap && Array.isArray(snap.docs)) ? snap.docs.map((d) => d.ref) : [];
    }

    const otherRefs = clientRefs.filter((ref) => ref && ref.id && ref.id !== cleanRequester);
    if (otherRefs.length === 0) return null;

    const checks = await Promise.all(
        otherRefs.map(async (clientRef) => {
            const subSnap = await clientRef.collection('documentos').doc(docId).get();
            if (!subSnap || !subSnap.exists) return null;
            const data = subSnap.data() || {};
            return {
                ...data,
                id: subSnap.id,
                clienteId: data.clienteId || clientRef.id
            };
        })
    );

    return checks.find(Boolean) || null;
}

/**
 * Resuelve la sesión y la autorización estricta para ver un documento, retornando el descriptor
 * autorizado o una respuesta de error controlada sin filtrar secretos ni rutas internas.
 */
async function authorizeDocumentAccess({
    authUser = null,
    isAdmin = false,
    resolvedClientId = null,
    resolvedClientRut = null,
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
            clienteId: 'none',
            outcome: 'deny_400_invalid_id'
        });
        return {
            allowed: false,
            status: 400,
            code: 'INVALID_DOCUMENT_ID',
            error: 'Identificador de documento no válido.'
        };
    }

    // 4. Obtener metadatos del documento (documentosGlobales + fallback subcolecciones)
    const docData = await fetchDocumentMetadata(cleanDocId, { requesterClientId });
    if (!docData) {
        logDocumentAccessAudit(logger, {
            actorUid: uid,
            role,
            documentoId: cleanDocId,
            clienteId: 'none',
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

    // 5. Autorización estricta por rol / propiedad normalizada de clienteId (403 explícito cross-tenant)
    if (!isAdmin) {
        const ownerMatch = isSameTenant([requesterClientId, resolvedClientRut], docClienteId);
        if (!ownerMatch) {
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
    normalizeTenantIdentifier,
    isSameTenant,
    findDocumentMetadataById,
    authorizeDocumentAccess,
    logDocumentAccessAudit
};
