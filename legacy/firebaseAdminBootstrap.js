/**
 * @module firebaseAdminBootstrap
 * @description Inicialización compartida y perezosa de Firebase Admin SDK para SV Contabilidades.
 *
 * Compatible tanto con `firebase-admin` modular v14+ (`admin.getApps()` / `getFirestore(app)` / `getAuth(app)`)
 * como con el formato clásico (`admin.apps` / `admin.auth(app)`).
 *
 * Soporta en orden de prioridad:
 * 1. Reutilización de instancia ya inicializada (`getApps()` / `admin.apps`).
 * 2. Emulador local (`FIRESTORE_EMULATOR_HOST`).
 * 3. `FIREBASE_SERVICE_ACCOUNT_JSON` / `FIREBASE_SERVICE_ACCOUNT_BASE64` / `FIREBASE_SERVICE_ACCOUNT`
 *    (acepta JSON crudo, JSON envuelto en comillas, JSON con saltos de línea literales en `private_key`,
 *    base64 o ruta a archivo JSON en disco).
 * 4. Variables individuales `FIREBASE_PROJECT_ID` + `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY`.
 * 5. `GOOGLE_APPLICATION_CREDENTIALS` (ruta a archivo JSON — p. ej. Render Secret File — o JSON/base64).
 * 6. Archivo secreto estándar de Render (`/etc/secrets/serviceAccountKey.json`) si existe.
 * 7. Archivo local `legacy/serviceAccountKey.json` (desarrollo local).
 *
 * Seguridad: nunca imprime `private_key`, JSON de credenciales, correos ni rutas absolutas en logs.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_STORAGE_BUCKET = 'gen-lang-client-0478287028.firebasestorage.app';
const RENDER_SECRET_FILE_PATH = '/etc/secrets/serviceAccountKey.json';

function stripWrappingQuotes(value) {
    const trimmed = String(value || '').trim();
    if (
        (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
        (trimmed.startsWith("'") && trimmed.endsWith("'"))
    ) {
        return trimmed.slice(1, -1).trim();
    }
    return trimmed;
}

function parseJsonTolerant(rawText) {
    const clean = stripWrappingQuotes(rawText);
    try {
        return JSON.parse(clean);
    } catch (_) {
        // Tolera saltos de línea literales dentro de cadenas JSON (común al pegar JSON en paneles web)
        let inString = false;
        let escaped = false;
        let fixed = '';
        for (let i = 0; i < clean.length; i++) {
            const ch = clean[i];
            if (escaped) {
                fixed += ch;
                escaped = false;
                continue;
            }
            if (ch === '\\') {
                fixed += ch;
                escaped = true;
                continue;
            }
            if (ch === '"') {
                inString = !inString;
                fixed += ch;
                continue;
            }
            if (inString && ch === '\n') {
                fixed += '\\n';
                continue;
            }
            if (inString && ch === '\r') {
                continue;
            }
            fixed += ch;
        }
        return JSON.parse(fixed);
    }
}

function normalizeServiceAccountObject(parsed) {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return null;
    }
    const projectId = String(parsed.project_id || parsed.projectId || '').trim();
    const clientEmail = String(parsed.client_email || parsed.clientEmail || '').trim();
    const rawPrivateKey = String(parsed.private_key || parsed.privateKey || '').trim();
    if (!projectId || !clientEmail || !rawPrivateKey) {
        return null;
    }
    const privateKey = stripWrappingQuotes(rawPrivateKey).replace(/\\n/g, '\n');
    if (!privateKey.includes('BEGIN') || !privateKey.includes('PRIVATE KEY')) {
        return null;
    }
    return {
        ...parsed,
        project_id: projectId,
        client_email: clientEmail,
        private_key: privateKey
    };
}

function parseInlineOrFileServiceAccount(rawValue, sourceName) {
    const cleaned = stripWrappingQuotes(rawValue);
    if (!cleaned) return null;

    // 1. Si comienza con `{`, intentar JSON directo
    if (cleaned.startsWith('{')) {
        try {
            const parsed = parseJsonTolerant(cleaned);
            const normalized = normalizeServiceAccountObject(parsed);
            if (!normalized) {
                return { ok: false, reason: 'incomplete_service_account', source: sourceName };
            }
            return { ok: true, serviceAccount: normalized, source: sourceName };
        } catch (_) {
            return { ok: false, reason: 'invalid_json_env', source: sourceName };
        }
    }

    // 2. Si parece una ruta de archivo existente en disco, leer el archivo
    const looksLikePath = cleaned.endsWith('.json') || cleaned.includes('/') || cleaned.includes('\\');
    if (looksLikePath && fs.existsSync(cleaned)) {
        try {
            const fileContent = fs.readFileSync(cleaned, 'utf8');
            const parsed = parseJsonTolerant(fileContent);
            const normalized = normalizeServiceAccountObject(parsed);
            if (!normalized) {
                return { ok: false, reason: 'incomplete_service_account', source: sourceName };
            }
            return { ok: true, serviceAccount: normalized, source: sourceName };
        } catch (_) {
            return { ok: false, reason: 'invalid_credentials_file', source: sourceName };
        }
    }

    // 3. Intentar decodificación Base64 de JSON
    try {
        const decoded = Buffer.from(cleaned, 'base64').toString('utf8').trim();
        if (decoded.startsWith('{')) {
            const parsed = parseJsonTolerant(decoded);
            const normalized = normalizeServiceAccountObject(parsed);
            if (!normalized) {
                return { ok: false, reason: 'incomplete_service_account', source: sourceName };
            }
            return { ok: true, serviceAccount: normalized, source: sourceName };
        }
    } catch (_) {
        // continúa a reporte de error
    }

    return {
        ok: false,
        reason: looksLikePath ? 'credentials_file_missing' : 'invalid_json_env',
        source: sourceName
    };
}

function resolveFirebaseServiceAccount(env = process.env, baseDir = __dirname) {
    const safeEnv = env || {};

    // 1. JSON / Base64 / Path en variables dedicadas de Firebase Admin
    for (const varName of ['FIREBASE_SERVICE_ACCOUNT_JSON', 'FIREBASE_SERVICE_ACCOUNT_BASE64', 'FIREBASE_SERVICE_ACCOUNT']) {
        const raw = String(safeEnv[varName] || '').trim();
        if (raw) {
            return parseInlineOrFileServiceAccount(raw, varName);
        }
    }

    // 2. Trío de variables individuales
    const projectId = stripWrappingQuotes(safeEnv.FIREBASE_PROJECT_ID || '');
    const clientEmail = stripWrappingQuotes(safeEnv.FIREBASE_CLIENT_EMAIL || '');
    const privateKey = stripWrappingQuotes(safeEnv.FIREBASE_PRIVATE_KEY || '');
    if (projectId || clientEmail || privateKey) {
        const normalized = normalizeServiceAccountObject({
            project_id: projectId,
            client_email: clientEmail,
            private_key: privateKey
        });
        if (!normalized) {
            return { ok: false, reason: 'incomplete_service_account', source: 'FIREBASE_INDIVIDUAL_VARS' };
        }
        return { ok: true, serviceAccount: normalized, source: 'FIREBASE_INDIVIDUAL_VARS' };
    }

    // 3. GOOGLE_APPLICATION_CREDENTIALS (archivo o JSON/base64)
    const gac = String(safeEnv.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
    if (gac) {
        return parseInlineOrFileServiceAccount(gac, 'GOOGLE_APPLICATION_CREDENTIALS');
    }

    // 4. Archivo secreto estándar de Render (/etc/secrets/serviceAccountKey.json)
    if (fs.existsSync(RENDER_SECRET_FILE_PATH)) {
        return parseInlineOrFileServiceAccount(RENDER_SECRET_FILE_PATH, 'render_secret_file');
    }

    // 5. Archivo local de desarrollo (legacy/serviceAccountKey.json)
    if (baseDir) {
        const localPath = path.join(baseDir, 'serviceAccountKey.json');
        if (fs.existsSync(localPath)) {
            return parseInlineOrFileServiceAccount(localPath, 'local_service_account_file');
        }
    }

    return { ok: false, reason: 'missing_credentials', source: 'none' };
}

function getExistingFirebaseApp(admin) {
    if (!admin) return null;
    if (typeof admin.getApps === 'function') {
        try {
            const apps = admin.getApps();
            if (Array.isArray(apps) && apps.length > 0) {
                return apps[0];
            }
        } catch (_) { /* noop */ }
    }
    if (Array.isArray(admin.apps) && admin.apps.length > 0) {
        return admin.apps[0];
    }
    if (typeof admin.getApp === 'function') {
        try {
            return admin.getApp();
        } catch (_) { /* noop */ }
    }
    return null;
}

function createFirebaseAdminManager({
    admin,
    getFirestore,
    getAuth = null,
    env = process.env,
    baseDir = __dirname,
    errorSanitizer = null,
    logger = console
}) {
    let cachedApp = null;
    let cachedDb = null;
    let cachedSource = null;
    let lastReason = null;
    let lastLoggedUnavailableKey = null;

    function resolveFirestoreInstance(appInstance) {
        if (typeof getFirestore !== 'function') return null;
        return appInstance ? getFirestore(appInstance) : getFirestore();
    }

    function resolveAuthInstance(appInstance) {
        if (typeof getAuth === 'function') {
            return appInstance ? getAuth(appInstance) : getAuth();
        }
        if (admin && typeof admin.auth === 'function') {
            return appInstance ? admin.auth(appInstance) : admin.auth();
        }
        if (appInstance && typeof appInstance.auth === 'function') {
            return appInstance.auth();
        }
        return null;
    }

    function logSafeError(prefix, err) {
        const code = err && typeof err.code === 'string' ? err.code : 'unknown';
        const safeMsg = errorSanitizer && typeof errorSanitizer.sanitizeForLog === 'function'
            ? errorSanitizer.sanitizeForLog(err)
            : 'firebase_admin_init_error';
        if (logger && typeof logger.error === 'function') {
            logger.error(`${prefix} code=${code} detail=${safeMsg}`);
        }
    }

    function buildReadyState(appInstance, source) {
        cachedApp = appInstance || cachedApp || getExistingFirebaseApp(admin);
        if (!cachedDb) {
            cachedDb = resolveFirestoreInstance(cachedApp);
        }
        const authInstance = resolveAuthInstance(cachedApp);
        cachedSource = source || cachedSource || 'existing_app';
        lastReason = null;
        lastLoggedUnavailableKey = null;
        return {
            ready: Boolean(cachedApp || cachedDb),
            app: cachedApp,
            db: cachedDb,
            auth: authInstance,
            source: cachedSource,
            reason: null
        };
    }

    function ensureInitialized() {
        const currentEnv = env || process.env;

        const existingApp = cachedApp || getExistingFirebaseApp(admin);
        if (existingApp) {
            return buildReadyState(existingApp, cachedSource || 'existing_app');
        }

        const storageBucket = String(currentEnv.FIREBASE_STORAGE_BUCKET || DEFAULT_STORAGE_BUCKET).trim();

        try {
            if (currentEnv.FIRESTORE_EMULATOR_HOST) {
                const projectId = currentEnv.FIREBASE_EMULATOR_PROJECT_ID || 'demo-sv-local';
                const createdApp = admin.initializeApp({
                    projectId,
                    storageBucket: `${projectId}.firebasestorage.app`
                });
                const state = buildReadyState(createdApp || getExistingFirebaseApp(admin), 'emulator');
                if (logger && typeof logger.log === 'function') {
                    logger.log(`[firebaseAdmin] status=ready source=emulator projectId=${projectId}`);
                }
                return state;
            }

            const resolved = resolveFirebaseServiceAccount(currentEnv, baseDir);
            if (!resolved.ok) {
                lastReason = resolved.reason;
                const dedupKey = `${resolved.reason}:${resolved.source}`;
                if (lastLoggedUnavailableKey !== dedupKey && logger && typeof logger.warn === 'function') {
                    lastLoggedUnavailableKey = dedupKey;
                    logger.warn(`[firebaseAdmin] status=unavailable reason=${resolved.reason} source=${resolved.source}`);
                }
                return { ready: false, app: null, db: null, auth: null, source: resolved.source, reason: resolved.reason };
            }

            const createdApp = admin.initializeApp({
                credential: admin.cert(resolved.serviceAccount),
                storageBucket
            });
            const state = buildReadyState(createdApp || getExistingFirebaseApp(admin), resolved.source);
            if (logger && typeof logger.log === 'function') {
                logger.log(`[firebaseAdmin] status=ready source=${resolved.source}`);
            }
            return state;
        } catch (err) {
            // Recuperación segura si otra ruta inicializó la app por defecto previamente
            const recoveredApp = getExistingFirebaseApp(admin);
            if (recoveredApp) {
                return buildReadyState(recoveredApp, cachedSource || 'existing_app');
            }
            lastReason = (err && typeof err.code === 'string' && err.code) || 'init_exception';
            logSafeError('[firebaseAdmin] status=error reason=init_exception', err);
            return { ready: false, app: null, db: null, auth: null, source: 'exception', reason: lastReason };
        }
    }

    return {
        ensureInitialized,
        getApp() {
            return ensureInitialized().app;
        },
        getDb() {
            return ensureInitialized().db;
        },
        getAuth() {
            return ensureInitialized().auth;
        },
        isReady() {
            return ensureInitialized().ready;
        },
        getLastReason() {
            return lastReason;
        }
    };
}

module.exports = {
    DEFAULT_STORAGE_BUCKET,
    RENDER_SECRET_FILE_PATH,
    stripWrappingQuotes,
    parseJsonTolerant,
    normalizeServiceAccountObject,
    resolveFirebaseServiceAccount,
    getExistingFirebaseApp,
    createFirebaseAdminManager
};
