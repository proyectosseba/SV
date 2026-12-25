/**
 * @module driveStorageAdapter
 * @description Adaptador opcional y desacoplado de Google Drive API v3 (cero dependencias externas)
 *              para almacenar y servir archivos privados de SV Contabilidades bajo plan Firebase Spark.
 *
 * Activación por feature flag (variables de entorno):
 * - `DRIVE_STORAGE_ENABLED=true` (por defecto `false`, conservando el flujo local en `legacy/uploads/`).
 * - `DRIVE_ROOT_FOLDER_ID`: ID de la carpeta raíz privada en Google Drive.
 * - `DRIVE_AUTH_MODE=auto` (`auto` | `oauth` | `service_account`).
 * - Modo OAuth2 (cuenta Gmail dedicada): `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REFRESH_TOKEN`.
 * - Modo Service Account (Google Workspace / Shared Drive): `GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON` o `GOOGLE_APPLICATION_CREDENTIALS`.
 *
 * Garantías de seguridad:
 * - Estructura jerárquica privada `{ROOT}/{clienteId}/{periodo}/{modulo}` sin enlaces públicos ni permisos `anyone`.
 * - Caché en memoria de carpetas para minimizar llamadas a Drive API.
 * - Errores saneados: nunca expone tokens, `private_key`, `driveFolderId`, stack traces ni `error.message` crudos
 *   al cliente; solo registra códigos redactados (`[driveStorage] ...`) en logs del servidor.
 */

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
const OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const DRIVE_FILES_API_URL = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD_API_URL = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME_TYPE = 'application/vnd.google-apps.folder';
const DEFAULT_TIMEOUT_MS = 10000;
const DEFAULT_DOCUMENT_SUBFOLDER = 'documentos';

const DOCUMENT_SUBFOLDER_ALIASES = Object.freeze({
    documentos: 'documentos',
    documento: 'documentos',
    general: 'documentos',
    otros: 'documentos',
    otro: 'documentos',
    compras: 'compras',
    compra: 'compras',
    factura_compra: 'compras',
    facturas_compra: 'compras',
    rcv_compras: 'compras',
    proveedores: 'compras',
    ventas: 'ventas',
    venta: 'ventas',
    factura_venta: 'ventas',
    facturas_venta: 'ventas',
    boleta: 'ventas',
    boletas: 'ventas',
    rcv_ventas: 'ventas',
    f29: 'f29',
    iva: 'f29',
    impuestos: 'f29',
    impuesto: 'f29',
    declaracion_f29: 'f29',
    tributario: 'f29',
    remuneraciones: 'remuneraciones',
    remuneracion: 'remuneraciones',
    liquidacion: 'remuneraciones',
    liquidaciones: 'remuneraciones',
    nomina: 'remuneraciones',
    sueldos: 'remuneraciones',
    previred: 'remuneraciones',
    carpeta_tributaria: 'carpeta_tributaria',
    carpeta_sii: 'carpeta_tributaria',
    sii: 'carpeta_tributaria',
    certificado_sii: 'carpeta_tributaria',
    contratos: 'contratos',
    contrato: 'contratos',
    anexo: 'contratos',
    anexos: 'contratos',
    escritura: 'contratos',
    escrituras: 'contratos',
    honorarios: 'honorarios',
    honorario: 'honorarios',
    boleta_honorarios: 'honorarios',
    boletas_honorarios: 'honorarios',
    segunda_categoria: 'honorarios',
    cartolas: 'cartolas',
    cartola: 'cartolas',
    banco: 'cartolas',
    bancos: 'cartolas',
    tesoreria: 'cartolas',
    extracto: 'cartolas',
    extractos: 'cartolas',
    comprobantes: 'comprobantes',
    comprobante: 'comprobantes',
    pago: 'comprobantes',
    pagos: 'comprobantes',
    respaldo: 'comprobantes',
    respaldos: 'comprobantes',
    solicitudes: 'solicitudes',
    solicitud: 'solicitudes'
});

const ALLOWED_DOCUMENT_SUBFOLDERS = Object.freeze(
    Array.from(new Set(Object.values(DOCUMENT_SUBFOLDER_ALIASES)))
);

/**
 * Resuelve de forma segura y determinista la subcarpeta de destino dentro de `{clienteId}/{YYYY-MM}/`.
 * Rechaza path traversal, caracteres de control o valores fuera de la lista blanca y cae siempre en `documentos`.
 */
function resolveDocumentSubfolder(input) {
    let raw = '';
    if (typeof input === 'string') {
        raw = input;
    } else if (input && typeof input === 'object') {
        raw = input.categoria || input.tipoDocumento || input.subcarpeta || input.modulo || '';
    }

    const trimmed = String(raw || '').trim();
    if (!trimmed) return DEFAULT_DOCUMENT_SUBFOLDER;

    // Rechazar cualquier intento de path traversal, separadores de ruta, drive Windows o caracteres de control
    if (/[\x00-\x1f\x7f]/.test(trimmed) || /[\\/]/.test(trimmed) || trimmed.includes('..') || /^[a-zA-Z]:/.test(trimmed)) {
        return DEFAULT_DOCUMENT_SUBFOLDER;
    }

    const normalized = trimmed
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[\s-]+/g, '_')
        .replace(/[^a-z0-9_]/g, '')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '');

    if (!normalized || !Object.prototype.hasOwnProperty.call(DOCUMENT_SUBFOLDER_ALIASES, normalized)) {
        return DEFAULT_DOCUMENT_SUBFOLDER;
    }
    return DOCUMENT_SUBFOLDER_ALIASES[normalized];
}

function sanitizePathSegment(value, fallback = 'general') {
    const cleaned = String(value || '')
        .trim()
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .replace(/\.{2,}/g, '.')
        .replace(/^\.+/, '');
    return cleaned || fallback;
}

function escapeDriveQueryLiteral(value) {
    return String(value || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function classifyDriveError(err) {
    if (!err) return 'unknown_error';
    if (typeof err.reasonCode === 'string' && err.reasonCode) return err.reasonCode;
    const name = String(err.name || '');
    const msg = String(err.message || '');
    if (name === 'AbortError' || name === 'TimeoutError' || /timeout|aborted/i.test(msg)) return 'timeout';
    const httpMatch = msg.match(/drive_http_(\d{3})/);
    if (httpMatch) return `http_${httpMatch[1]}`;
    return 'network_error';
}

function buildSafeDriveError(publicMessage, status = 502, reasonCode = 'drive_error') {
    const err = new Error(publicMessage || 'El servicio de almacenamiento de documentos no está disponible temporalmente.');
    err.status = status;
    err.code = 'DRIVE_STORAGE_ERROR';
    err.reasonCode = reasonCode;
    return err;
}

function loadOAuthConfigFromEnv(env = process.env) {
    const clientId = String(env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
    const clientSecret = String(env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
    const refreshToken = String(env.GOOGLE_OAUTH_REFRESH_TOKEN || '').trim();
    if (!clientId || !clientSecret || !refreshToken) {
        return null;
    }
    return { clientId, clientSecret, refreshToken };
}

function resolveConfiguredAuthMode(env = process.env, explicitServiceAccount = null) {
    const rawMode = String(env.DRIVE_AUTH_MODE || 'auto').trim().toLowerCase();
    const oauthConfig = loadOAuthConfigFromEnv(env);

    if (rawMode === 'oauth') {
        if (!oauthConfig) {
            throw buildSafeDriveError('Configuración de autenticación OAuth incompleta.', 503, 'missing_oauth_credentials');
        }
        return { mode: 'oauth', oauthConfig };
    }

    if (rawMode === 'service_account') {
        return { mode: 'service_account', oauthConfig: null };
    }

    // Modo 'auto': prioriza OAuth2 si están las 3 variables completas; de lo contrario usa Service Account
    if (oauthConfig) {
        return { mode: 'oauth', oauthConfig };
    }
    if (explicitServiceAccount || env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON || env.GOOGLE_APPLICATION_CREDENTIALS) {
        return { mode: 'service_account', oauthConfig: null };
    }
    throw buildSafeDriveError('Configuración de almacenamiento incompleta.', 503, 'missing_credentials');
}

function loadServiceAccountFromEnv(env = process.env) {
    const rawJsonOrPath = String(env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON || '').trim();
    const gacPath = String(env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();

    let parsed = null;
    if (rawJsonOrPath) {
        if (rawJsonOrPath.startsWith('{')) {
            try {
                parsed = JSON.parse(rawJsonOrPath);
            } catch (_) {
                throw buildSafeDriveError('Configuración de almacenamiento no válida.', 503, 'invalid_credentials_json');
            }
        } else {
            const resolved = path.resolve(rawJsonOrPath);
            if (!fs.existsSync(resolved)) {
                throw buildSafeDriveError('Configuración de almacenamiento no disponible.', 503, 'credentials_file_missing');
            }
            try {
                parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
            } catch (_) {
                throw buildSafeDriveError('Configuración de almacenamiento no válida.', 503, 'invalid_credentials_file');
            }
        }
    } else if (gacPath) {
        const resolved = path.resolve(gacPath);
        if (!fs.existsSync(resolved)) {
            throw buildSafeDriveError('Configuración de almacenamiento no disponible.', 503, 'credentials_file_missing');
        }
        try {
            parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
        } catch (_) {
            throw buildSafeDriveError('Configuración de almacenamiento no válida.', 503, 'invalid_credentials_file');
        }
    }

    if (!parsed || !parsed.client_email || !parsed.private_key) {
        throw buildSafeDriveError('Configuración de almacenamiento incompleta.', 503, 'missing_credentials');
    }

    return {
        client_email: String(parsed.client_email).trim(),
        private_key: String(parsed.private_key).replace(/\\n/g, '\n')
    };
}

function createSignedJwtAssertion(serviceAccount, nowSec = Math.floor(Date.now() / 1000)) {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claim = Buffer.from(JSON.stringify({
        iss: serviceAccount.client_email,
        scope: DRIVE_SCOPE,
        aud: OAUTH_TOKEN_URL,
        iat: nowSec,
        exp: nowSec + 3600
    })).toString('base64url');

    const signingInput = `${header}.${claim}`;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(signingInput);
    signer.end();
    const signature = signer.sign(serviceAccount.private_key, 'base64url');
    return `${signingInput}.${signature}`;
}

function buildMultipartRelatedBody(metadataObj, buffer, mimeType) {
    const boundary = `sv_drive_boundary_${crypto.randomBytes(12).toString('hex')}`;
    const metaPart = Buffer.from(
        `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${JSON.stringify(metadataObj)}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: ${mimeType || 'application/octet-stream'}\r\n\r\n`,
        'utf8'
    );
    const closingPart = Buffer.from(`\r\n--${boundary}--`, 'utf8');
    return {
        boundary,
        body: Buffer.concat([metaPart, buffer, closingPart])
    };
}

function createDriveStorageAdapter(options = {}) {
    const env = options.env || process.env;
    const fetchImpl = options.fetchImpl || fetch;
    const logger = options.logger || console;
    const timeoutMs = Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS;
    const customTokenProvider = typeof options.getAccessToken === 'function' ? options.getAccessToken : null;
    const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();

    // Caché en memoria por instancia: evita recrear/reconsultar carpetas repetidas
    const folderCache = new Map();
    let tokenCache = { accessToken: '', expiresAtMs: 0, mode: '' };

    function isEnabled() {
        return String(env.DRIVE_STORAGE_ENABLED || 'false').trim().toLowerCase() === 'true';
    }

    function getRootFolderId() {
        const rootId = String(env.DRIVE_ROOT_FOLDER_ID || '').trim();
        if (!rootId) {
            throw buildSafeDriveError('Configuración de almacenamiento incompleta.', 503, 'missing_root_folder');
        }
        return rootId;
    }

    function assertEnabled() {
        if (!isEnabled()) {
            throw buildSafeDriveError('El almacenamiento externo no está habilitado.', 503, 'disabled');
        }
        getRootFolderId();
    }

    function logSafeError(op, err) {
        if (logger && typeof logger.error === 'function') {
            logger.error(`[driveStorage] op=${op} motivo=${classifyDriveError(err)}`);
        }
    }

    async function fetchWithTimeout(url, init = {}) {
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
        try {
            return await fetchImpl(url, {
                ...init,
                signal: controller ? controller.signal : undefined
            });
        } finally {
            if (timer) clearTimeout(timer);
        }
    }

    async function requestOAuthRefreshToken(oauthConfig, nowMs) {
        const formBody = new URLSearchParams({
            client_id: oauthConfig.clientId,
            client_secret: oauthConfig.clientSecret,
            refresh_token: oauthConfig.refreshToken,
            grant_type: 'refresh_token'
        });

        let res;
        try {
            res = await fetchWithTimeout(OAUTH_TOKEN_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: formBody.toString()
            });
        } catch (netErr) {
            logSafeError('oauth_refresh_token', netErr);
            throw buildSafeDriveError('No se pudo conectar con el servicio de almacenamiento.', 503, classifyDriveError(netErr));
        }

        if (!res.ok) {
            const err = { reasonCode: `oauth_http_${res.status}` };
            logSafeError('oauth_refresh_token', err);
            throw buildSafeDriveError('No se pudo autenticar con el servicio de almacenamiento.', 503, err.reasonCode);
        }

        const data = await res.json().catch(() => null);
        if (!data || !data.access_token) {
            logSafeError('oauth_refresh_token', { reasonCode: 'oauth_invalid_response' });
            throw buildSafeDriveError('No se pudo autenticar con el servicio de almacenamiento.', 503, 'oauth_invalid_response');
        }

        const ttlSec = Number(data.expires_in) || 3500;
        tokenCache = {
            accessToken: String(data.access_token),
            expiresAtMs: nowMs + ttlSec * 1000,
            mode: 'oauth'
        };
        return tokenCache.accessToken;
    }

    async function requestServiceAccountToken(nowMs) {
        const serviceAccount = options.serviceAccount || loadServiceAccountFromEnv(env);
        let assertion;
        try {
            assertion = createSignedJwtAssertion(serviceAccount, Math.floor(nowMs / 1000));
        } catch (_) {
            logSafeError('jwt_sign', { reasonCode: 'jwt_sign_failed' });
            throw buildSafeDriveError('No se pudo autenticar con el servicio de almacenamiento.', 503, 'jwt_sign_failed');
        }

        const formBody = new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion
        });

        let res;
        try {
            res = await fetchWithTimeout(OAUTH_TOKEN_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: formBody.toString()
            });
        } catch (netErr) {
            logSafeError('oauth_token', netErr);
            throw buildSafeDriveError('No se pudo conectar con el servicio de almacenamiento.', 503, classifyDriveError(netErr));
        }

        if (!res.ok) {
            const err = { reasonCode: `oauth_http_${res.status}` };
            logSafeError('oauth_token', err);
            throw buildSafeDriveError('No se pudo autenticar con el servicio de almacenamiento.', 503, err.reasonCode);
        }

        const data = await res.json().catch(() => null);
        if (!data || !data.access_token) {
            logSafeError('oauth_token', { reasonCode: 'oauth_invalid_response' });
            throw buildSafeDriveError('No se pudo autenticar con el servicio de almacenamiento.', 503, 'oauth_invalid_response');
        }

        const ttlSec = Number(data.expires_in) || 3500;
        tokenCache = {
            accessToken: String(data.access_token),
            expiresAtMs: nowMs + ttlSec * 1000,
            mode: 'service_account'
        };
        return tokenCache.accessToken;
    }

    async function getAccessToken() {
        if (customTokenProvider) {
            return customTokenProvider();
        }
        const nowMs = nowFn();
        const { mode, oauthConfig } = resolveConfiguredAuthMode(env, options.serviceAccount);

        if (tokenCache.accessToken && tokenCache.mode === mode && tokenCache.expiresAtMs > nowMs + 60_000) {
            return tokenCache.accessToken;
        }

        if (mode === 'oauth') {
            return requestOAuthRefreshToken(oauthConfig, nowMs);
        }
        return requestServiceAccountToken(nowMs);
    }

    function getResolvedAuthMode() {
        return resolveConfiguredAuthMode(env, options.serviceAccount).mode;
    }

    async function findOrCreateChildFolder(parentId, folderName, accessToken) {
        const cacheKey = `${parentId}::${folderName}`;
        if (folderCache.has(cacheKey)) {
            return folderCache.get(cacheKey);
        }

        const safeName = escapeDriveQueryLiteral(folderName);
        const safeParent = escapeDriveQueryLiteral(parentId);
        const q = `name = '${safeName}' and '${safeParent}' in parents and mimeType = '${FOLDER_MIME_TYPE}' and trashed = false`;
        const searchUrl = `${DRIVE_FILES_API_URL}?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1&supportsAllDrives=true&includeItemsFromAllDrives=true`;

        const searchRes = await fetchWithTimeout(searchUrl, {
            method: 'GET',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                Accept: 'application/json'
            }
        });
        if (!searchRes.ok) {
            const err = new Error(`drive_http_${searchRes.status}`);
            err.reasonCode = `http_${searchRes.status}`;
            throw err;
        }

        const searchData = await searchRes.json().catch(() => ({}));
        if (Array.isArray(searchData.files) && searchData.files.length > 0 && searchData.files[0].id) {
            const existingId = String(searchData.files[0].id);
            folderCache.set(cacheKey, existingId);
            return existingId;
        }

        // Crear carpeta privada sin permisos públicos
        const createRes = await fetchWithTimeout(`${DRIVE_FILES_API_URL}?fields=id,name&supportsAllDrives=true`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${accessToken}`,
                'Content-Type': 'application/json',
                Accept: 'application/json'
            },
            body: JSON.stringify({
                name: folderName,
                mimeType: FOLDER_MIME_TYPE,
                parents: [parentId]
            })
        });
        if (!createRes.ok) {
            const err = new Error(`drive_http_${createRes.status}`);
            err.reasonCode = `http_${createRes.status}`;
            throw err;
        }

        const created = await createRes.json().catch(() => null);
        if (!created || !created.id) {
            const err = new Error('drive_invalid_folder_response');
            err.reasonCode = 'parse_error';
            throw err;
        }

        const createdId = String(created.id);
        folderCache.set(cacheKey, createdId);
        return createdId;
    }

    /**
     * Crea o reutiliza en caché la jerarquía privada `{ROOT}/{clienteId}/{periodo}/{subcarpeta}`.
     * La subcarpeta se resuelve contra la lista blanca de categorías (fallback obligatorio a `documentos`).
     */
    async function ensureFolderHierarchy(clienteId, periodo, moduloOrCategory) {
        assertEnabled();
        const safeCliente = sanitizePathSegment(clienteId, '');
        const safePeriodo = sanitizePathSegment(periodo, '');
        const safeSubfolder = resolveDocumentSubfolder(moduloOrCategory);
        if (!safeCliente || !safePeriodo) {
            throw buildSafeDriveError('Parámetros de organización de carpeta inválidos.', 400, 'invalid_hierarchy_params');
        }

        const rootFolderId = getRootFolderId();
        const fullPathKey = `FULL::${rootFolderId}/${safeCliente}/${safePeriodo}/${safeSubfolder}`;
        if (folderCache.has(fullPathKey)) {
            return folderCache.get(fullPathKey);
        }

        try {
            const accessToken = await getAccessToken();
            const clienteFolderId = await findOrCreateChildFolder(rootFolderId, safeCliente, accessToken);
            const periodoFolderId = await findOrCreateChildFolder(clienteFolderId, safePeriodo, accessToken);
            const moduloFolderId = await findOrCreateChildFolder(periodoFolderId, safeSubfolder, accessToken);
            folderCache.set(fullPathKey, moduloFolderId);
            return moduloFolderId;
        } catch (err) {
            if (err && err.code === 'DRIVE_STORAGE_ERROR') throw err;
            logSafeError('ensureFolderHierarchy', err);
            throw buildSafeDriveError('No se pudo preparar la carpeta del documento en este momento.', 502, classifyDriveError(err));
        }
    }

    /**
     * Sube un binario privado a `{ROOT}/{clienteId}/{periodo}/{subcarpeta}/{fileName}`.
     */
    async function uploadFileBuffer({ buffer, fileName, mimeType, clienteId, periodo, modulo, categoria, tipoDocumento } = {}) {
        assertEnabled();
        if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
            throw buildSafeDriveError('El archivo a subir está vacío o no es válido.', 400, 'empty_buffer');
        }

        const safeCliente = sanitizePathSegment(clienteId, '');
        const safePeriodo = sanitizePathSegment(periodo, '');
        const safeSubfolder = resolveDocumentSubfolder({ categoria, tipoDocumento, modulo });
        const safeFileName = sanitizePathSegment(fileName, 'documento');

        try {
            const driveFolderId = await ensureFolderHierarchy(safeCliente, safePeriodo, safeSubfolder);
            const accessToken = await getAccessToken();
            const { boundary, body } = buildMultipartRelatedBody(
                { name: safeFileName, parents: [driveFolderId] },
                buffer,
                mimeType || 'application/octet-stream'
            );

            const uploadRes = await fetchWithTimeout(
                `${DRIVE_UPLOAD_API_URL}?uploadType=multipart&fields=id,name,size&supportsAllDrives=true`,
                {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${accessToken}`,
                        'Content-Type': `multipart/related; boundary=${boundary}`,
                        'Content-Length': String(body.length),
                        Accept: 'application/json'
                    },
                    body
                }
            );
            if (!uploadRes.ok) {
                const err = new Error(`drive_http_${uploadRes.status}`);
                err.reasonCode = `http_${uploadRes.status}`;
                throw err;
            }

            const uploaded = await uploadRes.json().catch(() => null);
            if (!uploaded || !uploaded.id) {
                const err = new Error('drive_invalid_upload_response');
                err.reasonCode = 'parse_error';
                throw err;
            }

            return {
                driveFileId: String(uploaded.id),
                driveFolderId,
                subfolder: safeSubfolder,
                storagePath: `clientes/${safeCliente}/${safePeriodo}/${safeSubfolder}/${safeFileName}`
            };
        } catch (err) {
            if (err && err.code === 'DRIVE_STORAGE_ERROR') throw err;
            logSafeError('uploadFileBuffer', err);
            throw buildSafeDriveError('No se pudo almacenar el documento en este momento.', 502, classifyDriveError(err));
        }
    }

    /**
     * Descarga un archivo privado desde Drive para servirlo exclusivamente vía `server.js`.
     */
    async function downloadFileStreamOrBuffer(driveFileId) {
        assertEnabled();
        const cleanId = String(driveFileId || '').trim();
        if (!/^[a-zA-Z0-9_-]{4,128}$/.test(cleanId)) {
            throw buildSafeDriveError('Identificador de archivo no válido.', 400, 'invalid_file_id');
        }

        try {
            const accessToken = await getAccessToken();
            const downloadUrl = `${DRIVE_FILES_API_URL}/${encodeURIComponent(cleanId)}?alt=media&supportsAllDrives=true`;
            const res = await fetchWithTimeout(downloadUrl, {
                method: 'GET',
                headers: { Authorization: `Bearer ${accessToken}` }
            });

            if (res.status === 404) {
                throw buildSafeDriveError('El archivo solicitado no está disponible.', 404, 'not_found');
            }
            if (!res.ok) {
                const err = new Error(`drive_http_${res.status}`);
                err.reasonCode = `http_${res.status}`;
                throw err;
            }

            const arrayBuf = await res.arrayBuffer();
            return {
                buffer: Buffer.from(arrayBuf),
                contentType: (res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-type') : '') || ''
            };
        } catch (err) {
            if (err && err.code === 'DRIVE_STORAGE_ERROR') throw err;
            logSafeError('downloadFileStreamOrBuffer', err);
            throw buildSafeDriveError('No se pudo obtener el documento solicitado.', 502, classifyDriveError(err));
        }
    }

    /**
     * Elimina un archivo en Google Drive como compensación (rollback) ante fallos de metadatos.
     * Es idempotente frente a HTTP 404 y hace fallback a papelera (`trashed: true`) si HTTP 403 impide borrado permanente.
     */
    async function deleteFile(driveFileId) {
        assertEnabled();
        const cleanId = String(driveFileId || '').trim();
        if (!/^[a-zA-Z0-9_-]{4,128}$/.test(cleanId)) {
            throw buildSafeDriveError('Identificador de archivo no válido.', 400, 'invalid_file_id');
        }

        try {
            const accessToken = await getAccessToken();
            const fileUrl = `${DRIVE_FILES_API_URL}/${encodeURIComponent(cleanId)}?supportsAllDrives=true`;
            const res = await fetchWithTimeout(fileUrl, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${accessToken}` }
            });

            if (res.status === 404) {
                return { deleted: true, trashed: false, alreadyMissing: true, driveFileId: cleanId };
            }

            if (res.ok) {
                return { deleted: true, trashed: false, alreadyMissing: false, driveFileId: cleanId };
            }

            // Fallback seguro en Shared Drives o cuentas sin permiso de borrado definitivo: enviar a papelera
            if (res.status === 403) {
                const trashRes = await fetchWithTimeout(fileUrl, {
                    method: 'PATCH',
                    headers: {
                        Authorization: `Bearer ${accessToken}`,
                        'Content-Type': 'application/json',
                        Accept: 'application/json'
                    },
                    body: JSON.stringify({ trashed: true })
                });
                if (trashRes.ok) {
                    return { deleted: true, trashed: true, alreadyMissing: false, driveFileId: cleanId };
                }
                const trashErr = new Error(`drive_http_${trashRes.status}`);
                trashErr.reasonCode = `trash_http_${trashRes.status}`;
                throw trashErr;
            }

            const err = new Error(`drive_http_${res.status}`);
            err.reasonCode = `http_${res.status}`;
            throw err;
        } catch (err) {
            if (err && err.code === 'DRIVE_STORAGE_ERROR') throw err;
            logSafeError('deleteFile', err);
            throw buildSafeDriveError('No se pudo revertir el archivo en el almacenamiento.', 502, classifyDriveError(err));
        }
    }

    /**
     * Envía un archivo en Google Drive a la papelera (`trashed: true`), preservando capacidad de recuperación.
     * Si el archivo no existe (404) o Drive falla, lanza un `DRIVE_STORAGE_ERROR` controlado y saneado
     * para que el flujo de eliminación nunca oculte un fallo parcial.
     */
    async function trashFile(driveFileId) {
        assertEnabled();
        const cleanId = String(driveFileId || '').trim();
        if (!/^[a-zA-Z0-9_-]{4,128}$/.test(cleanId)) {
            throw buildSafeDriveError('Identificador de archivo no válido.', 400, 'invalid_file_id');
        }

        try {
            const accessToken = await getAccessToken();
            const fileUrl = `${DRIVE_FILES_API_URL}/${encodeURIComponent(cleanId)}?supportsAllDrives=true&fields=id,trashed`;
            const res = await fetchWithTimeout(fileUrl, {
                method: 'PATCH',
                headers: {
                    Authorization: `Bearer ${accessToken}`,
                    'Content-Type': 'application/json',
                    Accept: 'application/json'
                },
                body: JSON.stringify({ trashed: true })
            });

            if (res.status === 404) {
                throw buildSafeDriveError('El archivo ya no existe en Google Drive.', 404, 'not_found');
            }

            if (!res.ok) {
                const err = new Error(`drive_http_${res.status}`);
                err.reasonCode = `http_${res.status}`;
                throw err;
            }

            return { trashed: true, alreadyMissing: false, driveFileId: cleanId };
        } catch (err) {
            if (err && err.code === 'DRIVE_STORAGE_ERROR') {
                logSafeError('trashFile', err);
                throw err;
            }
            logSafeError('trashFile', err);
            throw buildSafeDriveError('No se pudo mover el archivo a la papelera en Google Drive.', 502, classifyDriveError(err));
        }
    }

    function clearCaches() {
        folderCache.clear();
        tokenCache = { accessToken: '', expiresAtMs: 0, mode: '' };
    }

    return {
        isEnabled,
        getResolvedAuthMode,
        ensureFolderHierarchy,
        uploadFileBuffer,
        downloadFileStreamOrBuffer,
        deleteFile,
        trashFile,
        clearCaches
    };
}

const defaultAdapter = createDriveStorageAdapter();

module.exports = {
    createDriveStorageAdapter,
    DEFAULT_DOCUMENT_SUBFOLDER,
    DOCUMENT_SUBFOLDER_ALIASES,
    ALLOWED_DOCUMENT_SUBFOLDERS,
    resolveDocumentSubfolder,
    isEnabled: () => defaultAdapter.isEnabled(),
    ensureFolderHierarchy: (...args) => defaultAdapter.ensureFolderHierarchy(...args),
    uploadFileBuffer: (...args) => defaultAdapter.uploadFileBuffer(...args),
    downloadFileStreamOrBuffer: (...args) => defaultAdapter.downloadFileStreamOrBuffer(...args),
    deleteFile: (...args) => defaultAdapter.deleteFile(...args),
    trashFile: (...args) => defaultAdapter.trashFile(...args),
    clearCaches: () => defaultAdapter.clearCaches()
};
