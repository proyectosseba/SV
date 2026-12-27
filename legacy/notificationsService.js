/**
 * @module notificationsService
 * @description Gestión de tokens FCM por usuario/rol y disparador idempotente de notificaciones push
 *              para la app Android complementaria de SV Contabilidades.
 *
 * Garantías:
 * - Tokens FCM deduplicados por hash SHA-256 en colección `mobileDevices/{deviceId}` (sin exponer el token en IDs ni logs).
 * - Rol (`client` | `admin`) y `uid` siempre derivados desde la sesión verificada en servidor.
 * - Limpieza explícita en `unregisterDeviceToken` y purga automática/interna `purgeInvalidTokens` ante errores 404/410
 *   o códigos permanentes de FCM (`registration-token-not-registered`, `invalid-registration-token`).
 * - Disparador idempotente por `eventKey` (colección `notificationEvents/{eventId}`), controlado por flag de entorno
 *   `FCM_PUSH_ENABLED=true` y con modo mock/no-op en tests para nunca romper escrituras en Firestore o Google Drive.
 */
'use strict';

const crypto = require('crypto');

const ALLOWED_PLATFORMS = Object.freeze(['android']);
const PERMANENT_FCM_ERROR_CODES = new Set([
    'messaging/registration-token-not-registered',
    'messaging/invalid-registration-token',
    'messaging/mismatched-credential',
    'UNREGISTERED',
    'NOT_FOUND'
]);

function hashOpaqueKey(prefix, rawValue) {
    return `${prefix}_${crypto.createHash('sha256').update(String(rawValue || ''), 'utf8').digest('hex').slice(0, 40)}`;
}

function hashDeviceTokenId(token) {
    return hashOpaqueKey('dev', String(token || '').trim());
}

function hashEventKeyId(eventKey) {
    return hashOpaqueKey('evt', String(eventKey || '').trim());
}

function isPushEnabled(env = process.env) {
    const safeEnv = env || {};
    if (String(safeEnv.NODE_ENV || '').trim().toLowerCase() === 'test') {
        return String(safeEnv.FCM_PUSH_FORCE_IN_TEST || '').trim().toLowerCase() === 'true';
    }
    return String(safeEnv.FCM_PUSH_ENABLED || '').trim().toLowerCase() === 'true';
}

function resolveTimestamp(FieldValue, now = new Date()) {
    if (FieldValue && typeof FieldValue.serverTimestamp === 'function') {
        return FieldValue.serverTimestamp();
    }
    return now.toISOString();
}

function validateFcmToken(token) {
    if (typeof token !== 'string') return null;
    const clean = token.trim();
    if (clean.length < 20 || clean.length > 4096) return null;
    if (/[\s\x00-\x1f\x7f]/.test(clean)) return null;
    return clean;
}

function isPermanentInvalidTokenError(err) {
    if (!err) return false;
    const status = Number(err.status || err.statusCode || err.httpStatus || 0);
    if (status === 404 || status === 410) return true;
    const code = String(err.code || err.errorCode || '').trim();
    if (PERMANENT_FCM_ERROR_CODES.has(code)) return true;
    const msg = String(err.message || '');
    return /not[- ]registered|404|410|Requested entity was not found/i.test(msg);
}

/**
 * Registra o actualiza un token FCM deduplicado por dispositivo.
 */
async function registerDeviceToken({
    db,
    uid,
    role,
    clienteId = null,
    payload = {},
    FieldValue = null,
    now = new Date()
}) {
    if (!db) {
        return { status: 503, body: { success: false, code: 'DB_UNAVAILABLE', error: 'El servicio de datos no está disponible temporalmente.' } };
    }
    const cleanUid = String(uid || '').trim();
    const cleanRole = role === 'admin' ? 'admin' : 'client';
    if (!cleanUid) {
        return { status: 401, body: { success: false, code: 'SESSION_REQUIRED', error: 'Debes iniciar sesión para registrar el dispositivo.' } };
    }

    const safeBody = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    const token = validateFcmToken(safeBody.token || safeBody.fcmToken);
    if (!token) {
        return { status: 422, body: { success: false, code: 'INVALID_FCM_TOKEN', error: 'El token FCM proporcionado no es válido.' } };
    }

    const platform = String(safeBody.platform || 'android').trim().toLowerCase();
    if (!ALLOWED_PLATFORMS.includes(platform)) {
        return { status: 422, body: { success: false, code: 'UNSUPPORTED_PLATFORM', error: 'Plataforma no soportada. Usa "android".' } };
    }

    const deviceId = hashDeviceTokenId(token);
    const ref = db.collection('mobileDevices').doc(deviceId);
    const existingSnap = await ref.get();
    const existed = Boolean(existingSnap && existingSnap.exists);
    const existingData = existed ? (existingSnap.data() || {}) : {};
    const timestamp = resolveTimestamp(FieldValue, now);

    const record = {
        deviceId,
        token,
        uid: cleanUid,
        role: cleanRole,
        clienteId: cleanRole === 'client' ? (String(clienteId || '').trim() || null) : null,
        platform,
        active: true,
        invalidReason: null,
        appVersion: String(safeBody.appVersion || '').trim().slice(0, 40) || existingData.appVersion || null,
        deviceLabel: String(safeBody.deviceLabel || '').trim().slice(0, 80) || existingData.deviceLabel || null,
        registeredAt: existingData.registeredAt || now.toISOString(),
        lastSeenAt: now.toISOString(),
        updatedAt: timestamp
    };

    await ref.set(record, { merge: true });

    return {
        status: 200,
        body: {
            success: true,
            deviceId,
            deduplicated: existed && existingData.uid === cleanUid && existingData.active === true,
            role: cleanRole,
            platform,
            active: true
        }
    };
}

/**
 * Desactiva/limpia un token FCM registrado por el usuario (o por un admin).
 */
async function unregisterDeviceToken({
    db,
    uid,
    isAdmin = false,
    payload = {},
    FieldValue = null,
    now = new Date()
}) {
    if (!db) {
        return { status: 503, body: { success: false, code: 'DB_UNAVAILABLE', error: 'El servicio de datos no está disponible temporalmente.' } };
    }
    const cleanUid = String(uid || '').trim();
    if (!cleanUid) {
        return { status: 401, body: { success: false, code: 'SESSION_REQUIRED', error: 'Debes iniciar sesión para continuar.' } };
    }

    const safeBody = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    const rawToken = typeof (safeBody.token || safeBody.fcmToken) === 'string'
        ? (safeBody.token || safeBody.fcmToken).trim()
        : '';
    const rawDeviceId = typeof safeBody.deviceId === 'string' ? safeBody.deviceId.trim() : '';

    let deviceId = '';
    if (rawToken) {
        const validToken = validateFcmToken(rawToken);
        if (!validToken) {
            return { status: 422, body: { success: false, code: 'INVALID_FCM_TOKEN', error: 'El token FCM proporcionado no es válido.' } };
        }
        deviceId = hashDeviceTokenId(validToken);
    } else if (/^dev_[a-f0-9]{40}$/.test(rawDeviceId)) {
        deviceId = rawDeviceId;
    } else {
        return { status: 422, body: { success: false, code: 'INVALID_FCM_TOKEN', error: 'Proporciona token o deviceId válido para desregistrar.' } };
    }

    const ref = db.collection('mobileDevices').doc(deviceId);
    const snap = await ref.get();
    if (!snap || !snap.exists) {
        return {
            status: 200,
            body: {
                success: true,
                deviceId,
                unregistered: false,
                alreadyRemoved: true
            }
        };
    }

    const data = snap.data() || {};
    if (!isAdmin && data.uid && data.uid !== cleanUid) {
        return {
            status: 403,
            body: {
                success: false,
                code: 'FORBIDDEN_DEVICE_UNREGISTER',
                error: 'No tienes permiso para desregistrar este dispositivo.'
            }
        };
    }

    const timestamp = resolveTimestamp(FieldValue, now);
    await ref.set({
        active: false,
        token: null,
        unregisteredAt: now.toISOString(),
        updatedAt: timestamp
    }, { merge: true });

    return {
        status: 200,
        body: {
            success: true,
            deviceId,
            unregistered: true,
            alreadyRemoved: false
        }
    };
}

/**
 * Helper interno para purgar/desactivar tokens FCM inválidos tras respuestas 404/410
 * o códigos permanentes del emisor FCM.
 */
async function purgeInvalidTokens({
    db,
    tokensOrIds = [],
    reason = 'fcm_invalid_token',
    FieldValue = null,
    now = new Date()
}) {
    if (!db || !Array.isArray(tokensOrIds) || tokensOrIds.length === 0) {
        return { purgedCount: 0, purgedIds: [] };
    }

    const uniqueIds = new Set();
    for (const item of tokensOrIds) {
        const str = String(item || '').trim();
        if (!str) continue;
        if (/^dev_[a-f0-9]{40}$/.test(str)) {
            uniqueIds.add(str);
        } else {
            uniqueIds.add(hashDeviceTokenId(str));
        }
    }

    const timestamp = resolveTimestamp(FieldValue, now);
    const purgedIds = [];

    for (const deviceId of uniqueIds) {
        try {
            const ref = db.collection('mobileDevices').doc(deviceId);
            const snap = await ref.get();
            if (!snap || !snap.exists) continue;
            await ref.set({
                active: false,
                token: null,
                invalidReason: String(reason || 'fcm_invalid_token').slice(0, 80),
                purgedAt: now.toISOString(),
                updatedAt: timestamp
            }, { merge: true });
            purgedIds.push(deviceId);
        } catch (_) {
            // Nunca propaga fallos de limpieza al flujo principal
        }
    }

    return { purgedCount: purgedIds.length, purgedIds };
}

function sanitizeNotificationData(rawData = {}) {
    const clean = {};
    if (!rawData || typeof rawData !== 'object') return clean;
    for (const [k, v] of Object.entries(rawData)) {
        if (!/^[a-zA-Z0-9_]{1,40}$/.test(k)) continue;
        if (/token|secret|password|driveFileId|private|cookie/i.test(k)) continue;
        if (v === null || v === undefined) continue;
        clean[k] = String(v).slice(0, 180);
    }
    return clean;
}

async function resolveTargetDevices(db, { targetRole, targetUid = null, targetClienteId = null }) {
    if (!db) return [];
    const snap = await db.collection('mobileDevices').get();
    const devices = [];
    if (!snap || typeof snap.forEach !== 'function') return devices;

    snap.forEach((doc) => {
        const d = doc.data() || {};
        if (d.active !== true || !d.token) return;
        if (d.platform !== 'android') return;
        if (targetRole && d.role !== targetRole) return;
        if (targetUid && d.uid !== targetUid) return;
        if (targetClienteId && d.clienteId !== targetClienteId) return;
        devices.push({ deviceId: doc.id, token: d.token, uid: d.uid, role: d.role, clienteId: d.clienteId || null });
    });
    return devices;
}

/**
 * Disparador idempotente de notificaciones push reutilizando `eventKey`.
 * - Modo `noop` / flag desactivado: registra `eventKey` de forma segura y retorna sin llamadas externas.
 * - Modo `mock`: registra `eventKey`, captura el envío simulado en `mockDispatches` si se entrega y purga tokens con 404/410 simulados.
 * - Modo `live` (`FCM_PUSH_ENABLED=true`): envía vía Firebase Admin Messaging y purga tokens inválidos (404/410).
 * - Nunca lanza excepciones hacia el caller (protege escrituras de Firestore/Drive).
 */
async function dispatchNotification({
    db,
    messaging = null,
    env = process.env,
    mode = null,
    eventKey,
    targetRole = 'client',
    targetUid = null,
    targetClienteId = null,
    title = '',
    body = '',
    data = {},
    FieldValue = null,
    errorSanitizer = null,
    logger = console,
    mockSender = null,
    now = new Date()
}) {
    const cleanEventKey = String(eventKey || '').trim();
    if (!cleanEventKey) {
        return { dispatched: false, deduplicated: false, skipped: true, reason: 'missing_event_key' };
    }

    const effectiveMode = mode || (isPushEnabled(env) ? 'live' : 'noop');
    const eventId = hashEventKeyId(cleanEventKey);
    const timestamp = resolveTimestamp(FieldValue, now);

    // 1. Reserva atómica de eventKey para garantizar idempotencia (sin duplicar avisos)
    if (db) {
        try {
            const eventRef = db.collection('notificationEvents').doc(eventId);
            const eventRecord = {
                eventId,
                eventKey: cleanEventKey.slice(0, 160),
                targetRole,
                targetClienteId: targetClienteId || null,
                mode: effectiveMode,
                createdAt: now.toISOString(),
                timestamp
            };
            if (typeof eventRef.create === 'function') {
                await eventRef.create(eventRecord);
            } else {
                const existing = await eventRef.get();
                if (existing && existing.exists) {
                    return { dispatched: false, deduplicated: true, skipped: false, reason: 'duplicate_event_key', eventKey: cleanEventKey };
                }
                await eventRef.set(eventRecord);
            }
        } catch (err) {
            if (err && (err.code === 6 || err.code === 'already-exists')) {
                return { dispatched: false, deduplicated: true, skipped: false, reason: 'duplicate_event_key', eventKey: cleanEventKey };
            }
            const safeMsg = errorSanitizer && typeof errorSanitizer.sanitizeForLog === 'function'
                ? errorSanitizer.sanitizeForLog(err)
                : 'event_store_error';
            if (logger && typeof logger.warn === 'function') {
                logger.warn(`[notifications] No se pudo reservar eventKey (no bloqueante): ${safeMsg}`);
            }
            return { dispatched: false, deduplicated: false, skipped: true, reason: 'event_store_unavailable', eventKey: cleanEventKey };
        }
    }

    if (effectiveMode === 'noop') {
        return {
            dispatched: false,
            deduplicated: false,
            skipped: true,
            reason: 'push_disabled',
            eventKey: cleanEventKey
        };
    }

    try {
        const devices = await resolveTargetDevices(db, { targetRole, targetUid, targetClienteId });
        if (devices.length === 0) {
            return {
                dispatched: false,
                deduplicated: false,
                skipped: true,
                reason: 'no_active_devices',
                eventKey: cleanEventKey
            };
        }

        const safeData = sanitizeNotificationData({ ...data, eventKey: cleanEventKey });
        const message = {
            tokens: devices.map((d) => d.token),
            notification: {
                title: String(title || 'SV Contabilidades').slice(0, 120),
                body: String(body || '').slice(0, 240)
            },
            data: safeData,
            android: {
                priority: 'high'
            }
        };

        let sendResult = null;
        if (effectiveMode === 'mock') {
            if (typeof mockSender === 'function') {
                sendResult = await mockSender(message, devices);
            } else {
                sendResult = {
                    successCount: devices.length,
                    failureCount: 0,
                    responses: devices.map(() => ({ success: true }))
                };
            }
        } else {
            if (!messaging || typeof messaging.sendEachForMulticast !== 'function') {
                return {
                    dispatched: false,
                    deduplicated: false,
                    skipped: true,
                    reason: 'messaging_unavailable',
                    eventKey: cleanEventKey
                };
            }
            sendResult = await messaging.sendEachForMulticast(message);
        }

        // Purga automática de tokens inválidos (404 / 410 / unregistered)
        const invalidDeviceIds = [];
        const responses = Array.isArray(sendResult && sendResult.responses) ? sendResult.responses : [];
        responses.forEach((resp, idx) => {
            if (resp && resp.success === false && isPermanentInvalidTokenError(resp.error)) {
                const target = devices[idx];
                if (target && target.deviceId) {
                    invalidDeviceIds.push(target.deviceId);
                }
            }
        });

        let purgeResult = { purgedCount: 0, purgedIds: [] };
        if (invalidDeviceIds.length > 0) {
            purgeResult = await purgeInvalidTokens({
                db,
                tokensOrIds: invalidDeviceIds,
                reason: 'fcm_404_410_unregistered',
                FieldValue,
                now
            });
        }

        return {
            dispatched: true,
            deduplicated: false,
            skipped: false,
            eventKey: cleanEventKey,
            targetedDevices: devices.length,
            successCount: Number((sendResult && sendResult.successCount) || 0),
            failureCount: Number((sendResult && sendResult.failureCount) || 0),
            purgedInvalidCount: purgeResult.purgedCount
        };
    } catch (err) {
        const safeMsg = errorSanitizer && typeof errorSanitizer.sanitizeForLog === 'function'
            ? errorSanitizer.sanitizeForLog(err)
            : 'push_dispatch_error';
        if (logger && typeof logger.warn === 'function') {
            logger.warn(`[notifications] Error al despachar notificación push (no bloqueante): ${safeMsg}`);
        }
        return {
            dispatched: false,
            deduplicated: false,
            skipped: true,
            reason: 'dispatch_failed',
            eventKey: cleanEventKey
        };
    }
}

module.exports = {
    ALLOWED_PLATFORMS,
    hashDeviceTokenId,
    hashEventKeyId,
    isPushEnabled,
    validateFcmToken,
    isPermanentInvalidTokenError,
    registerDeviceToken,
    unregisterDeviceToken,
    purgeInvalidTokens,
    dispatchNotification
};
