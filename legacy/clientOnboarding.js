/**
 * @module clientOnboarding
 * @description Orquestación backend de registro idempotente y onboarding de clientes en SV Contabilidades.
 *
 * Garantías de seguridad y consistencia:
 * - Validación estricta de RUT chileno (Módulo 11) antes de crear cuentas o documentos.
 * - Rol forzado siempre en servidor a `role: "client"` (inmune a escalamiento desde el payload del cliente).
 * - Estado operativo inicial `estado: "pendiente_carpeta"` y `onboardingCompleted: false`.
 * - Alta idempotente: reintentos del mismo usuario (`authUid`) con el mismo RUT devuelven el perfil
 *   existente sin duplicar registros ni degradar el estado; intentos de reclamar un RUT o correo ajeno -> `409`.
 * - Estructura base en Firestore (`periodos/{YYYY-MM}` y `configuracion/portal`) y carpeta privada en
 *   Google Drive (`{DRIVE_ROOT_FOLDER_ID}/{clienteId}/{YYYY-MM}/documentos/`) si Drive está habilitado.
 * - Finalización idempotente del onboarding (`onboardingCompleted: true` + `onboardingCompletado: true`).
 */
'use strict';

const {
    formatRut,
    validateClientRegistrationInput,
    validateOnboardingCompletion
} = require('./clientRegistration.js');

const FORCED_CLIENT_ROLE = 'client';
const INITIAL_CLIENT_STATUS = 'pendiente_carpeta';
const BASE_DOCUMENT_FOLDERS = Object.freeze(['documentos', 'carpeta_tributaria', 'contratos', 'f29']);

function isClientSelfRegistrationEnabled(env = process.env) {
    const raw = String((env && env.CLIENT_SELF_REGISTRATION_ENABLED) || '').trim().toLowerCase();
    return raw !== 'false';
}

function getCurrentPeriodo(now = new Date()) {
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    return `${year}-${month}`;
}

/**
 * Determina si el cliente completó su onboarding.
 * - Clientes nuevos con `onboardingCompleted: false` o `onboardingCompletado: false` -> `false`.
 * - Clientes que marcaron cualquiera de los dos en `true` -> `true`.
 * - Clientes históricos creados por admin sin ninguno de los dos campos -> `true` (salvo `origenRegistro === 'portal_cliente'`).
 */
function isOnboardingCompleted(clientData) {
    if (!clientData || typeof clientData !== 'object') return false;
    if (typeof clientData.onboardingCompleted === 'boolean') {
        return clientData.onboardingCompleted;
    }
    if (typeof clientData.onboardingCompletado === 'boolean') {
        return clientData.onboardingCompletado;
    }
    if (String(clientData.origenRegistro || '').trim().toLowerCase() === 'portal_cliente') {
        return false;
    }
    return true;
}

function resolveTimestamp(FieldValue, now = new Date()) {
    if (FieldValue && typeof FieldValue.serverTimestamp === 'function') {
        return FieldValue.serverTimestamp();
    }
    return now.toISOString();
}

/**
 * Provisiona de forma idempotente la estructura base del cliente en Firestore
 * y (si está habilitado) su carpeta inicial en Google Drive.
 */
async function provisionClientBaseStructure({
    db,
    driveStorageAdapter = null,
    clienteId,
    periodo = getCurrentPeriodo(),
    FieldValue = null,
    errorSanitizer = null,
    logger = console,
    now = new Date()
}) {
    const timestamp = resolveTimestamp(FieldValue, now);
    const firestoreCollections = [];

    if (db && clienteId) {
        const periodoRef = db.collection(`clientes/${clienteId}/periodos`).doc(periodo);
        const existingPeriodo = await periodoRef.get();
        if (!existingPeriodo.exists) {
            await periodoRef.set({
                periodo,
                estado: 'ABIERTO',
                origen: 'onboarding_inicial',
                creadoEn: timestamp
            }, { merge: true });
        }
        firestoreCollections.push(`periodos/${periodo}`);

        const configRef = db.collection(`clientes/${clienteId}/configuracion`).doc('portal');
        await configRef.set({
            onboardingVersion: 1,
            carpetasBase: [...BASE_DOCUMENT_FOLDERS],
            actualizadoEn: timestamp
        }, { merge: true });
        firestoreCollections.push('configuracion/portal');
    }

    let driveProvisioned = false;
    let driveSkipped = true;

    if (driveStorageAdapter && typeof driveStorageAdapter.isEnabled === 'function' && driveStorageAdapter.isEnabled()) {
        driveSkipped = false;
        try {
            await driveStorageAdapter.ensureFolderHierarchy(clienteId, periodo, 'documentos');
            driveProvisioned = true;
        } catch (driveErr) {
            const safeMsg = errorSanitizer && typeof errorSanitizer.sanitizeForLog === 'function'
                ? errorSanitizer.sanitizeForLog(driveErr)
                : 'drive_provision_error';
            if (logger && typeof logger.warn === 'function') {
                logger.warn(`[onboarding] Aviso al aprovisionar carpeta Drive (no bloqueante): ${safeMsg}`);
            }
        }
    }

    return {
        periodo,
        firestoreCollections,
        driveProvisioned,
        driveSkipped
    };
}

function buildClientSummary(clienteId, data = {}, extra = {}) {
    const regimen = data.regimenTributario || data.regimen || 'PRO_PYME_GENERAL';
    const email = String(data.email || '').trim().toLowerCase();
    const emailContacto = String(data.emailContacto || email || '').trim().toLowerCase() || null;
    return {
        success: true,
        role: FORCED_CLIENT_ROLE,
        clienteId,
        rut: data.rut || clienteId,
        razonSocial: data.razonSocial || '',
        estado: data.estado || INITIAL_CLIENT_STATUS,
        regimen,
        regimenTributario: regimen,
        email: email || null,
        emailContacto,
        onboardingCompleted: isOnboardingCompleted(data),
        ...extra
    };
}

async function ensureContactConsistencyOnResume({ db, clienteId, existingData = {}, registration = {}, authEmail = '', FieldValue = null, now = new Date() }) {
    const fallbackAuthEmail = String(authEmail || existingData.email || registration.email || '').trim().toLowerCase();
    const explicitContact = String(registration.emailContacto || '').trim().toLowerCase();
    const hasDistinctExplicit = Boolean(explicitContact && explicitContact !== fallbackAuthEmail);
    const currentContact = String(existingData.emailContacto || '').trim().toLowerCase();
    const resolvedEmailContacto = hasDistinctExplicit
        ? explicitContact
        : (currentContact || explicitContact || fallbackAuthEmail);

    const patch = {};
    if (resolvedEmailContacto && existingData.emailContacto !== resolvedEmailContacto) {
        patch.emailContacto = resolvedEmailContacto;
    }
    if (fallbackAuthEmail && !existingData.email) {
        patch.email = fallbackAuthEmail;
    }
    const resolvedRegimen = existingData.regimenTributario || existingData.regimen || registration.regimenTributario || 'PRO_PYME_GENERAL';
    if (!existingData.regimen) {
        patch.regimen = resolvedRegimen;
    }
    if (!existingData.regimenTributario) {
        patch.regimenTributario = resolvedRegimen;
    }
    if (!existingData.role) {
        patch.role = FORCED_CLIENT_ROLE;
    }

    if (Object.keys(patch).length > 0 && db && clienteId) {
        patch.actualizadoEn = resolveTimestamp(FieldValue, now);
        await db.collection('clientes').doc(clienteId).set(patch, { merge: true });
    }
    return { ...existingData, ...patch };
}

async function findExistingClientByAuthUid(db, uid) {
    if (!db || !uid) return null;
    const snap = await db.collection('clientes').where('authUid', '==', uid).limit(1).get();
    if (!snap || snap.empty) return null;
    const doc = snap.docs[0];
    return { id: doc.id, data: doc.data() || {} };
}

/**
 * Alta idempotente de cliente:
 * - Si `authUser` está presente (flujo Google / Firebase Auth ya autenticado):
 *   reutiliza `authUser.uid` y `authUser.email`, validando RUT sin requerir contraseña.
 * - Si `authUser` es null (flujo correo + contraseña en `/api/register-client`):
 *   valida contraseña, crea usuario en Firebase Auth y hace rollback si falla Firestore.
 * - Siempre fuerza `role: "client"`, `estado: "pendiente_carpeta"` y `onboardingCompleted: false`.
 */
async function registerOrResumeClient({
    db,
    auth = null,
    driveStorageAdapter = null,
    FieldValue = null,
    errorSanitizer = null,
    logger = console,
    authUser = null,
    isAdmin = false,
    payload = {},
    now = new Date()
}) {
    if (!db) {
        return { status: 503, body: { success: false, code: 'DB_UNAVAILABLE', error: 'El servicio de datos no está disponible temporalmente.' } };
    }

    if (isAdmin) {
        return {
            status: 403,
            body: {
                success: false,
                code: 'ADMIN_CANNOT_SELF_REGISTER_CLIENT',
                error: 'La cuenta de administrador no puede registrarse como cliente.'
            }
        };
    }

    const isAuthenticatedFlow = Boolean(authUser && authUser.uid);
    const safePayload = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};

    // Si es flujo autenticado (Google/Firebase), el correo del token verificado prevalece como `email` de acceso;
    // si el usuario informa un correo distinto en `emailContacto` (o `email`), se preserva como `emailContacto`.
    const authEmail = isAuthenticatedFlow && authUser.email
        ? String(authUser.email).trim().toLowerCase()
        : '';
    const effectiveEmail = authEmail || safePayload.email;
    const rawExplicitContactEmail = typeof safePayload.emailContacto === 'string'
        ? safePayload.emailContacto.trim().toLowerCase()
        : '';
    const payloadAltEmail = isAuthenticatedFlow && typeof safePayload.email === 'string'
        ? safePayload.email.trim().toLowerCase()
        : '';
    const effectiveEmailContacto = rawExplicitContactEmail
        || (payloadAltEmail && payloadAltEmail !== authEmail ? payloadAltEmail : '')
        || effectiveEmail;
    const effectiveContacto = isAuthenticatedFlow && !String(safePayload.contacto || '').trim() && authUser.name
        ? String(authUser.name).trim()
        : safePayload.contacto;

    const validation = validateClientRegistrationInput(
        {
            ...safePayload,
            email: effectiveEmail,
            emailContacto: effectiveEmailContacto,
            contacto: effectiveContacto
        },
        { requirePassword: !isAuthenticatedFlow }
    );

    if (!validation.value) {
        return {
            status: 422,
            body: {
                success: false,
                code: 'INVALID_REGISTRATION_DATA',
                error: validation.error
            }
        };
    }

    const { password, ...registration } = validation.value;
    const periodo = getCurrentPeriodo(now);
    const timestamp = resolveTimestamp(FieldValue, now);
    const clientRef = db.collection('clientes').doc(registration.rut);

    // 1. Flujo autenticado (Google / sesión Firebase ya creada): idempotencia por authUid + rut
    if (isAuthenticatedFlow) {
        const existingByUid = await findExistingClientByAuthUid(db, authUser.uid);
        if (existingByUid) {
            const existingRut = formatRut(existingByUid.data.rut || existingByUid.id);
            if (existingRut !== registration.rut) {
                return {
                    status: 409,
                    body: {
                        success: false,
                        code: 'DUPLICATE_ACCOUNT',
                        error: 'Esta cuenta ya está asociada a otra empresa registrada.'
                    }
                };
            }

            const syncedExisting = await ensureContactConsistencyOnResume({
                db,
                clienteId: existingByUid.id,
                existingData: existingByUid.data,
                registration,
                authEmail,
                FieldValue,
                now
            });
            const storageProvisioned = await provisionClientBaseStructure({
                db,
                driveStorageAdapter,
                clienteId: existingByUid.id,
                periodo,
                FieldValue,
                errorSanitizer,
                logger,
                now
            });
            return {
                status: 200,
                body: buildClientSummary(existingByUid.id, syncedExisting, {
                    idempotent: true,
                    resumed: true,
                    storageProvisioned
                })
            };
        }

        const existingByRutSnap = await clientRef.get();
        if (existingByRutSnap.exists) {
            const existingData = existingByRutSnap.data() || {};
            if (existingData.authUid === authUser.uid) {
                const syncedExisting = await ensureContactConsistencyOnResume({
                    db,
                    clienteId: registration.rut,
                    existingData,
                    registration,
                    authEmail,
                    FieldValue,
                    now
                });
                const storageProvisioned = await provisionClientBaseStructure({
                    db,
                    driveStorageAdapter,
                    clienteId: registration.rut,
                    periodo,
                    FieldValue,
                    errorSanitizer,
                    logger,
                    now
                });
                return {
                    status: 200,
                    body: buildClientSummary(registration.rut, syncedExisting, {
                        idempotent: true,
                        resumed: true,
                        storageProvisioned
                    })
                };
            }
            return {
                status: 409,
                body: {
                    success: false,
                    code: 'DUPLICATE_RUT',
                    error: 'Ya existe una empresa registrada con ese RUT.'
                }
            };
        }

        const provider = (authUser.firebase && authUser.firebase.sign_in_provider) || 'google.com';
        const newClientDoc = {
            rut: registration.rut,
            razonSocial: registration.razonSocial,
            nombreContacto: registration.contacto,
            email: registration.email,
            emailContacto: registration.emailContacto || registration.email,
            telefono: registration.telefono,
            direccion: registration.direccion,
            giro: registration.giro,
            regimen: registration.regimenTributario,
            regimenTributario: registration.regimenTributario,
            authUid: authUser.uid,
            authProvider: provider,
            role: FORCED_CLIENT_ROLE,
            estado: INITIAL_CLIENT_STATUS,
            origenRegistro: 'portal_cliente',
            onboardingCompleted: false,
            onboardingCompletado: false,
            fechaCreacion: timestamp,
            resumenAlertas: {
                tesoreria: 0,
                impuestos: 0,
                remuneraciones: 0,
                documentos: 0,
                honorarios: 0,
                estadoGeneral: INITIAL_CLIENT_STATUS
            }
        };

        try {
            if (typeof clientRef.create === 'function') {
                await clientRef.create(newClientDoc);
            } else {
                await clientRef.set(newClientDoc);
            }
        } catch (err) {
            if (err && (err.code === 6 || err.code === 'already-exists')) {
                const racedSnap = await clientRef.get();
                const racedData = racedSnap.exists ? (racedSnap.data() || {}) : null;
                if (racedData && racedData.authUid === authUser.uid) {
                    const syncedRaced = await ensureContactConsistencyOnResume({
                        db,
                        clienteId: registration.rut,
                        existingData: racedData,
                        registration,
                        authEmail,
                        FieldValue,
                        now
                    });
                    const storageProvisioned = await provisionClientBaseStructure({
                        db,
                        driveStorageAdapter,
                        clienteId: registration.rut,
                        periodo,
                        FieldValue,
                        errorSanitizer,
                        logger,
                        now
                    });
                    return {
                        status: 200,
                        body: buildClientSummary(registration.rut, syncedRaced, {
                            idempotent: true,
                            resumed: true,
                            storageProvisioned
                        })
                    };
                }
                return {
                    status: 409,
                    body: {
                        success: false,
                        code: 'DUPLICATE_RUT',
                        error: 'Ya existe una empresa registrada con ese RUT.'
                    }
                };
            }
            throw err;
        }

        const storageProvisioned = await provisionClientBaseStructure({
            db,
            driveStorageAdapter,
            clienteId: registration.rut,
            periodo,
            FieldValue,
            errorSanitizer,
            logger,
            now
        });

        return {
            status: 201,
            body: buildClientSummary(registration.rut, newClientDoc, {
                idempotent: false,
                resumed: false,
                storageProvisioned
            })
        };
    }

    // 2. Flujo correo + contraseña (público en /api/register-client)
    if (!auth || typeof auth.createUser !== 'function') {
        return {
            status: 503,
            body: {
                success: false,
                code: 'AUTH_UNAVAILABLE',
                error: 'El servicio de autenticación no está disponible temporalmente.'
            }
        };
    }

    const existingSnap = await clientRef.get();
    if (existingSnap.exists) {
        return {
            status: 409,
            body: {
                success: false,
                code: 'DUPLICATE_RUT',
                error: 'Ya existe una empresa registrada con ese RUT.'
            }
        };
    }

    let userRecord = null;
    try {
        userRecord = await auth.createUser({
            email: registration.email,
            password,
            displayName: registration.razonSocial,
            emailVerified: false
        });

        const newClientDoc = {
            rut: registration.rut,
            razonSocial: registration.razonSocial,
            nombreContacto: registration.contacto,
            email: registration.email,
            emailContacto: registration.emailContacto || registration.email,
            telefono: registration.telefono,
            direccion: registration.direccion,
            giro: registration.giro,
            regimen: registration.regimenTributario,
            regimenTributario: registration.regimenTributario,
            authUid: userRecord.uid,
            authProvider: 'password',
            role: FORCED_CLIENT_ROLE,
            estado: INITIAL_CLIENT_STATUS,
            origenRegistro: 'portal_cliente',
            onboardingCompleted: false,
            onboardingCompletado: false,
            fechaCreacion: timestamp,
            resumenAlertas: {
                tesoreria: 0,
                impuestos: 0,
                remuneraciones: 0,
                documentos: 0,
                honorarios: 0,
                estadoGeneral: INITIAL_CLIENT_STATUS
            }
        };

        if (typeof clientRef.create === 'function') {
            await clientRef.create(newClientDoc);
        } else {
            await clientRef.set(newClientDoc);
        }

        const storageProvisioned = await provisionClientBaseStructure({
            db,
            driveStorageAdapter,
            clienteId: registration.rut,
            periodo,
            FieldValue,
            errorSanitizer,
            logger,
            now
        });

        return {
            status: 201,
            body: buildClientSummary(registration.rut, newClientDoc, {
                idempotent: false,
                resumed: false,
                storageProvisioned
            })
        };
    } catch (error) {
        if (userRecord && typeof auth.deleteUser === 'function') {
            try {
                await auth.deleteUser(userRecord.uid);
            } catch (rollbackError) {
                const safeLog = errorSanitizer && typeof errorSanitizer.sanitizeForLog === 'function'
                    ? errorSanitizer.sanitizeForLog(rollbackError)
                    : 'auth_rollback_error';
                if (logger && typeof logger.error === 'function') {
                    logger.error('No se pudo revertir la cuenta Auth tras fallar el registro:', safeLog);
                }
            }
        }
        if (error && error.code === 'auth/email-already-exists') {
            return {
                status: 409,
                body: {
                    success: false,
                    code: 'DUPLICATE_EMAIL',
                    error: 'Ya existe una cuenta con ese correo. Inicia sesión para continuar tu onboarding.'
                }
            };
        }
        if (error && (error.code === 6 || error.code === 'already-exists')) {
            return {
                status: 409,
                body: {
                    success: false,
                    code: 'DUPLICATE_RUT',
                    error: 'Ya existe una empresa registrada con ese RUT.'
                }
            };
        }
        throw error;
    }
}

/**
 * Completa el onboarding del cliente autenticado, persiste su perfil tributario
 * y marca `onboardingCompleted: true` (y `onboardingCompletado: true`) de forma idempotente,
 * forzando siempre `role: "client"` y sin auto-promover cuentas suspendidas.
 */
async function completeClientOnboarding({
    db,
    driveStorageAdapter = null,
    FieldValue = null,
    errorSanitizer = null,
    logger = console,
    clientId,
    clientData = {},
    payload = {},
    now = new Date()
}) {
    if (!db || !clientId) {
        return {
            status: 503,
            body: { success: false, code: 'DB_UNAVAILABLE', error: 'El servicio de datos no está disponible temporalmente.' }
        };
    }

    const validation = validateOnboardingCompletion(payload);
    if (!validation.value) {
        return {
            status: 422,
            body: {
                success: false,
                code: 'INVALID_ONBOARDING_DATA',
                error: validation.error
            }
        };
    }

    const clean = validation.value;
    const alreadyCompleted = isOnboardingCompleted(clientData);
    const timestamp = resolveTimestamp(FieldValue, now);
    const periodo = getCurrentPeriodo(now);
    const currentEstado = String(clientData.estado || INITIAL_CLIENT_STATUS).trim().toLowerCase() || INITIAL_CLIENT_STATUS;

    const resolvedEmailContacto = clean.emailContacto
        || String(clientData.emailContacto || clientData.email || '').trim().toLowerCase();

    const patch = {
        role: FORCED_CLIENT_ROLE,
        estado: currentEstado,
        giro: clean.giro,
        regimen: clean.regimenTributario,
        regimenTributario: clean.regimenTributario,
        afectoIVA: clean.afectoIva,
        onboardingCompleted: true,
        onboardingCompletado: true,
        onboardingCompletedAt: clientData.onboardingCompletedAt || now.toISOString(),
        perfilTributario: {
            estructura: clean.estructura,
            afectoIva: clean.afectoIva,
            tramoVentas: clean.tramoVentas,
            tieneTrabajadores: clean.tieneTrabajadores,
            regimenInferido: clean.regimenTributario,
            configuradoEn: now.toISOString()
        },
        actualizadoEn: timestamp
    };

    if (resolvedEmailContacto) patch.emailContacto = resolvedEmailContacto;
    if (clean.telefono) patch.telefono = clean.telefono;
    if (clean.direccion) patch.direccion = clean.direccion;
    if (clean.contacto) patch.nombreContacto = clean.contacto;

    await db.collection('clientes').doc(clientId).set(patch, { merge: true });

    const storageProvisioned = await provisionClientBaseStructure({
        db,
        driveStorageAdapter,
        clienteId: clientId,
        periodo,
        FieldValue,
        errorSanitizer,
        logger,
        now
    });

    return {
        status: 200,
        body: buildClientSummary(clientId, { ...clientData, ...patch }, {
            alreadyCompleted,
            storageProvisioned
        })
    };
}

module.exports = {
    FORCED_CLIENT_ROLE,
    INITIAL_CLIENT_STATUS,
    BASE_DOCUMENT_FOLDERS,
    isClientSelfRegistrationEnabled,
    getCurrentPeriodo,
    isOnboardingCompleted,
    provisionClientBaseStructure,
    registerOrResumeClient,
    completeClientOnboarding
};
