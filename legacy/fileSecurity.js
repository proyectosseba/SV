/**
 * @module fileSecurity
 * @description Validación estricta de archivos subidos (lista blanca configurable, extensión, MIME,
 *              firma binaria/magic bytes, integridad básica, doble extensión, tamaño y nombre seguro)
 *              y utilidades de cabeceras seguras para servir documentos.
 *
 * Garantías de seguridad:
 * - Catálogo técnico máximo soportado: `.pdf`, `.png`, `.jpg`, `.jpeg`, `.csv`, `.xlsx`.
 * - Política documental por defecto (`resolveDocumentUploadPolicy`): solo `.pdf`, ampliable de forma
 *   explícita mediante `DOCUMENT_UPLOAD_ALLOWED_TYPES`, `DOCUMENT_UPLOAD_ALLOW_IMAGES=true` o
 *   `DOCUMENT_UPLOAD_ALLOW_SPREADSHEETS=true` (siempre acotada al catálogo permitido).
 * - Rechaza archivos vacíos, corruptos, con Base64 inválido, doble extensión sospechosa, path traversal,
 *   caracteres de control o tamaño superior al límite en bytes antes de tocar Drive o disco.
 * - Nunca expone rutas físicas del servidor ni mensajes crudos del sistema de archivos.
 */

'use strict';

const crypto = require('crypto');
const path = require('path');

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
const MIN_CONFIGURABLE_MAX_BYTES = 1024; // 1 KB
const MAX_FILENAME_LENGTH = 200;

const DEFAULT_DOCUMENT_UPLOAD_EXTENSIONS = Object.freeze(['.pdf']);
const IMAGE_EXTENSIONS = Object.freeze(['.png', '.jpg', '.jpeg']);
const SPREADSHEET_EXTENSIONS = Object.freeze(['.csv', '.xlsx']);
const CATEGORY_EXTRA_UPLOAD_EXTENSIONS = Object.freeze({
    cartolas: SPREADSHEET_EXTENSIONS
});

const DANGEROUS_DOUBLE_EXTENSIONS = new Set([
    'exe', 'bat', 'cmd', 'com', 'pif', 'scr', 'msi', 'dll', 'cpl',
    'vbs', 'vbe', 'js', 'jse', 'mjs', 'cjs', 'ws', 'wsf', 'wsc', 'ps1', 'psm1',
    'sh', 'bash', 'zsh', 'ksh', 'csh',
    'php', 'phtml', 'phar', 'asp', 'aspx', 'jsp', 'jspx', 'cgi', 'pl', 'py', 'rb', 'jar',
    'html', 'htm', 'xhtml', 'shtml', 'svg', 'swf', 'hta', 'xml',
    'reg', 'lnk', 'inf', 'app', 'dmg', 'apk', 'deb', 'rpm', 'docm', 'xlsm', 'pptm'
]);

const BASE64_PATTERN = /^[A-Za-z0-9+/]*={0,2}$/;
const DOCUMENT_ID_PATTERN = /^[a-zA-Z0-9_-]{4,128}$/;
const PDF_EOF_TAIL_WINDOW_BYTES = 32 * 1024; // 32 KB: tolera firmas digitales, incrementales y comentarios trailing

function isValidPdfBuffer(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 16) return false;
    // Tolera BOM UTF-8 opcional al inicio, pero exige cabecera real %PDF-1.x / %PDF-2.x
    const startOffset = (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) ? 3 : 0;
    const header = buf.subarray(startOffset, Math.min(buf.length, startOffset + 16)).toString('ascii');
    if (!/^%PDF-[12]\.\d/.test(header)) return false;

    const tailStart = Math.max(startOffset, buf.length - PDF_EOF_TAIL_WINDOW_BYTES);
    const tail = buf.subarray(tailStart).toString('latin1');
    const eofMatches = tail.match(/(?:^|[\r\n])%%EOF(?=$|[\r\n\s%\x00])/g);
    if (!eofMatches || eofMatches.length === 0) return false;

    // Rechazar payloads HTML/script inyectados tras el último %%EOF (políglotas)
    const lastEofIdx = tail.lastIndexOf('%%EOF');
    const afterEof = tail.slice(lastEofIdx + 5);
    if (/<\s*(?:!doctype\s+html|html|script|svg|iframe|object|embed)\b/i.test(afterEof)) {
        return false;
    }
    return true;
}

const ALLOWED_FILE_SPECS = {
    '.pdf': {
        canonicalMime: 'application/pdf',
        inlinePreviewSafe: true,
        allowedMimes: new Set(['application/pdf']),
        checkMagic: isValidPdfBuffer
    },
    '.png': {
        canonicalMime: 'image/png',
        inlinePreviewSafe: true,
        allowedMimes: new Set(['image/png']),
        checkMagic: (buf) => buf.length >= 8 &&
            buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
            buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
    },
    '.jpg': {
        canonicalMime: 'image/jpeg',
        inlinePreviewSafe: true,
        allowedMimes: new Set(['image/jpeg', 'image/jpg']),
        checkMagic: (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
    },
    '.jpeg': {
        canonicalMime: 'image/jpeg',
        inlinePreviewSafe: true,
        allowedMimes: new Set(['image/jpeg', 'image/jpg']),
        checkMagic: (buf) => buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
    },
    '.xlsx': {
        canonicalMime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        inlinePreviewSafe: false,
        allowedMimes: new Set([
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/octet-stream'
        ]),
        // Archivos XLSX son contenedores ZIP (PK\x03\x04)
        checkMagic: (buf) => buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04
    },
    '.csv': {
        canonicalMime: 'text/csv',
        inlinePreviewSafe: false,
        allowedMimes: new Set(['text/csv', 'text/plain', 'application/vnd.ms-excel', 'application/csv', '']),
        checkMagic: (buf) => {
            if (buf.length === 0) return false;
            const sample = buf.subarray(0, Math.min(buf.length, 4096));
            for (let i = 0; i < sample.length; i++) {
                if (sample[i] === 0x00) return false;
            }
            const headText = sample.toString('utf8');
            if (/<\s*(?:!doctype\s+html|html|script|svg|iframe|object|embed)\b/i.test(headText)) {
                return false;
            }
            return true;
        }
    }
};

const SAFE_SERVABLE_MIMES = new Map([
    ['application/pdf', { contentType: 'application/pdf', inlineSafe: true }],
    ['image/png', { contentType: 'image/png', inlineSafe: true }],
    ['image/jpeg', { contentType: 'image/jpeg', inlineSafe: true }],
    ['text/csv', { contentType: 'text/csv; charset=utf-8', inlineSafe: false }],
    [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', inlineSafe: false }
    ]
]);

const ALLOWED_MODULES = new Set([
    'documentos',
    'compras',
    'ventas',
    'f29',
    'remuneraciones',
    'carpeta_tributaria',
    'contratos',
    'honorarios',
    'cartolas',
    'comprobantes',
    'solicitudes',
    'liquidaciones',
    'interno'
]);

function normalizeExtensionToken(raw) {
    const cleaned = String(raw || '').trim().toLowerCase();
    if (!cleaned) return '';
    return cleaned.startsWith('.') ? cleaned : `.${cleaned}`;
}

/**
 * Resuelve la política explícita de subida documental desde variables de entorno.
 * Por defecto permite únicamente `.pdf` y límite de 10 MB (`MAX_FILE_SIZE_BYTES`).
 * Si se configura `DOCUMENT_UPLOAD_ALLOWED_TYPES`, `DOCUMENT_UPLOAD_ALLOW_IMAGES=true` o
 * `DOCUMENT_UPLOAD_ALLOW_SPREADSHEETS=true`, solo habilita tipos presentes en `ALLOWED_FILE_SPECS`.
 */
function resolveDocumentUploadPolicy(env = process.env) {
    const allowedSet = new Set();
    const rawList = String(env.DOCUMENT_UPLOAD_ALLOWED_TYPES || '').trim();

    if (rawList) {
        for (const token of rawList.split(',')) {
            const ext = normalizeExtensionToken(token);
            if (ext && Object.prototype.hasOwnProperty.call(ALLOWED_FILE_SPECS, ext)) {
                allowedSet.add(ext);
            }
        }
    }

    if (allowedSet.size === 0) {
        for (const ext of DEFAULT_DOCUMENT_UPLOAD_EXTENSIONS) {
            allowedSet.add(ext);
        }
        if (String(env.DOCUMENT_UPLOAD_ALLOW_IMAGES || 'false').trim().toLowerCase() === 'true') {
            for (const ext of IMAGE_EXTENSIONS) allowedSet.add(ext);
        }
        if (String(env.DOCUMENT_UPLOAD_ALLOW_SPREADSHEETS || 'false').trim().toLowerCase() === 'true') {
            for (const ext of SPREADSHEET_EXTENSIONS) allowedSet.add(ext);
        }
    }

    const rawMaxBytes = Number(env.DOCUMENT_UPLOAD_MAX_BYTES);
    const maxBytes = Number.isFinite(rawMaxBytes) && rawMaxBytes >= MIN_CONFIGURABLE_MAX_BYTES
        ? Math.min(Math.floor(rawMaxBytes), MAX_FILE_SIZE_BYTES)
        : MAX_FILE_SIZE_BYTES;

    return {
        allowedExtensions: Array.from(allowedSet),
        maxBytes
    };
}

/**
 * Amplía la política base de subida según la categoría documental normalizada.
 * Por defecto, `cartolas` (Cartolas Bancarias) admite además planillas (`.csv`, `.xlsx`),
 * manteniendo el resto de categorías acotadas a la política base.
 */
function applyCategoryUploadPolicy(basePolicy, categoria = '') {
    const policy = basePolicy && Array.isArray(basePolicy.allowedExtensions)
        ? basePolicy
        : resolveDocumentUploadPolicy({});
    const normalizedCategory = String(categoria || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim()
        .toLowerCase()
        .replace(/[\s-]+/g, '_');

    const extra = CATEGORY_EXTRA_UPLOAD_EXTENSIONS[normalizedCategory];
    if (!extra || extra.length === 0) {
        return {
            allowedExtensions: [...policy.allowedExtensions],
            maxBytes: policy.maxBytes
        };
    }

    const merged = new Set(policy.allowedExtensions);
    for (const ext of extra) {
        if (Object.prototype.hasOwnProperty.call(ALLOWED_FILE_SPECS, ext)) {
            merged.add(ext);
        }
    }
    return {
        allowedExtensions: Array.from(merged),
        maxBytes: policy.maxBytes
    };
}

function validateRawFilename(filename) {
    if (typeof filename !== 'string' || !filename.trim()) {
        return {
            valid: false,
            status: 400,
            code: 'INVALID_FILENAME',
            error: 'Debes indicar un nombre de archivo válido.'
        };
    }

    const raw = filename.trim();
    if (raw.length > MAX_FILENAME_LENGTH) {
        return {
            valid: false,
            status: 400,
            code: 'INVALID_FILENAME',
            error: 'El nombre del archivo excede el largo máximo permitido.'
        };
    }

    // Rechazar bytes nulos, caracteres de control ASCII, separadores de ruta, drive Windows o path traversal
    if (/[\x00-\x1f\x7f]/.test(raw) || /[\\/]/.test(raw) || raw.includes('..') || /^[a-zA-Z]:/.test(raw)) {
        return {
            valid: false,
            status: 400,
            code: 'INVALID_FILENAME',
            error: 'El nombre del archivo contiene caracteres o rutas no permitidas.'
        };
    }

    return { valid: true, raw };
}

function hasSuspiciousDoubleExtension(filename) {
    const base = path.basename(String(filename || '').trim()).toLowerCase();
    const parts = base.split('.').filter(Boolean);
    if (parts.length <= 2) return false;
    // Analiza todos los segmentos intermedios (excluyendo el nombre base inicial y la extensión final)
    for (let i = 1; i < parts.length - 1; i++) {
        if (DANGEROUS_DOUBLE_EXTENSIONS.has(parts[i])) {
            return true;
        }
    }
    return false;
}

function sanitizeFilename(filename) {
    const base = path.basename(String(filename || '').trim());
    const cleaned = base
        .replace(/[\x00-\x1f\x7f]/g, '')
        .replace(/[^a-zA-Z0-9._-]/g, '_')
        .replace(/\.{2,}/g, '.')
        .replace(/^\.+/, '');
    return cleaned || 'documento';
}

function sanitizeHeaderFilename(filename) {
    return sanitizeFilename(filename).replace(/["\r\n\\;]/g, '_');
}

function isValidDocumentId(documentoId) {
    return typeof documentoId === 'string' && DOCUMENT_ID_PATTERN.test(documentoId.trim());
}

function normalizePeriodoOrCurrent(periodo) {
    const raw = String(periodo || '').trim();
    if (/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) return raw;
    return new Date().toISOString().slice(0, 7);
}

function normalizeModulo(modulo) {
    const raw = String(modulo || 'documentos').trim().toLowerCase();
    return ALLOWED_MODULES.has(raw) ? raw : 'documentos';
}

function decodeBase64File(fileBase64, maxBytes = MAX_FILE_SIZE_BYTES) {
    if (typeof fileBase64 !== 'string' || !fileBase64.trim()) {
        return {
            success: false,
            status: 400,
            code: 'EMPTY_FILE',
            error: 'Debes adjuntar un archivo válido.'
        };
    }
    const dataUrlMatch = fileBase64.match(/^data:([^;]+);base64,(.+)$/s);
    const detectedMime = dataUrlMatch ? dataUrlMatch[1].trim().toLowerCase() : '';
    const rawB64 = dataUrlMatch ? dataUrlMatch[2] : fileBase64;
    const cleanedB64 = rawB64.replace(/\s+/g, '');

    if (!cleanedB64) {
        return {
            success: false,
            status: 400,
            code: 'EMPTY_FILE',
            error: 'El archivo adjunto está vacío.'
        };
    }

    if (cleanedB64.length % 4 !== 0 || !BASE64_PATTERN.test(cleanedB64)) {
        return {
            success: false,
            status: 400,
            code: 'CORRUPT_FILE',
            error: 'El contenido del archivo está dañado o mal codificado.'
        };
    }

    // Validación de límite en bytes ANTES de asignar el Buffer decodificado completo
    const padding = cleanedB64.endsWith('==') ? 2 : (cleanedB64.endsWith('=') ? 1 : 0);
    const estimatedBytes = Math.floor((cleanedB64.length * 3) / 4) - padding;
    if (estimatedBytes <= 0) {
        return {
            success: false,
            status: 400,
            code: 'EMPTY_FILE',
            error: 'El archivo seleccionado está vacío.'
        };
    }
    if (estimatedBytes > maxBytes) {
        const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
        return {
            success: false,
            status: 413,
            code: 'FILE_TOO_LARGE',
            error: `El archivo excede el tamaño máximo permitido (${maxMb} MB).`
        };
    }

    const buffer = Buffer.from(cleanedB64, 'base64');
    return { success: true, buffer, detectedMime };
}

/**
 * Valida nombre, doble extensión, lista blanca, tamaño en bytes, MIME y firma binaria real.
 */
function validateUploadedFile({
    fileBase64,
    filename,
    mimeType,
    maxBytes = MAX_FILE_SIZE_BYTES,
    allowedExtensions = null
} = {}) {
    const rawNameCheck = validateRawFilename(filename);
    if (!rawNameCheck.valid) {
        return {
            success: false,
            status: rawNameCheck.status,
            code: rawNameCheck.code,
            error: rawNameCheck.error
        };
    }

    const safeName = sanitizeFilename(rawNameCheck.raw);
    if (hasSuspiciousDoubleExtension(safeName)) {
        return {
            success: false,
            status: 415,
            code: 'SUSPICIOUS_DOUBLE_EXTENSION',
            error: 'Nombre de archivo rechazado por doble extensión sospechosa.'
        };
    }

    const effectiveAllowed = Array.isArray(allowedExtensions) && allowedExtensions.length > 0
        ? new Set(allowedExtensions.map(normalizeExtensionToken).filter((e) => Object.prototype.hasOwnProperty.call(ALLOWED_FILE_SPECS, e)))
        : new Set(Object.keys(ALLOWED_FILE_SPECS));

    const ext = path.extname(safeName).toLowerCase();
    const spec = effectiveAllowed.has(ext) ? ALLOWED_FILE_SPECS[ext] : null;

    if (!spec) {
        const allowedLabels = Array.from(effectiveAllowed).map((e) => e.slice(1).toUpperCase()).join(', ');
        return {
            success: false,
            status: 415,
            code: 'UNSUPPORTED_FILE_TYPE',
            error: `Tipo de archivo no permitido. Formatos habilitados: ${allowedLabels}.`
        };
    }

    const decoded = decodeBase64File(fileBase64, maxBytes);
    if (!decoded.success) return decoded;

    const { buffer, detectedMime } = decoded;
    if (buffer.length === 0) {
        return {
            success: false,
            status: 400,
            code: 'EMPTY_FILE',
            error: 'El archivo seleccionado está vacío.'
        };
    }
    if (buffer.length > maxBytes) {
        const maxMb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
        return {
            success: false,
            status: 413,
            code: 'FILE_TOO_LARGE',
            error: `El archivo excede el tamaño máximo permitido (${maxMb} MB).`
        };
    }

    const providedMime = String(mimeType || detectedMime || '').split(';')[0].trim().toLowerCase();
    if (providedMime && !spec.allowedMimes.has(providedMime)) {
        return {
            success: false,
            status: 415,
            code: 'INVALID_MIME_TYPE',
            error: 'El tipo de contenido del archivo no coincide con su extensión permitida.'
        };
    }

    if (!spec.checkMagic(buffer)) {
        return {
            success: false,
            status: 415,
            code: 'INVALID_FILE_SIGNATURE',
            error: 'El contenido real del archivo está dañado o no corresponde a un documento válido para esa extensión.'
        };
    }

    const contenidoHash = crypto.createHash('sha256').update(buffer).digest('hex');

    return {
        success: true,
        value: {
            buffer,
            sanitizedFilename: safeName,
            extension: ext,
            mimeType: spec.canonicalMime,
            tamanoBytes: buffer.length,
            contenidoHash
        }
    };
}

/**
 * Construye cabeceras HTTP seguras para servir binarios sin riesgo de MIME sniffing, XSS ni caché compartida.
 */
function buildSafeDocumentResponseHeaders({ mimeType, filename, forceDownload = false } = {}) {
    const normalizedMime = String(mimeType || '').split(';')[0].trim().toLowerCase();
    const safeSpec = SAFE_SERVABLE_MIMES.get(normalizedMime);

    const contentType = safeSpec ? safeSpec.contentType : 'application/octet-stream';
    const allowInline = Boolean(safeSpec && safeSpec.inlineSafe && !forceDownload);
    const dispositionType = allowInline ? 'inline' : 'attachment';
    const safeName = sanitizeHeaderFilename(filename || 'documento');

    return {
        'Content-Type': contentType,
        'Content-Disposition': `${dispositionType}; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'Pragma': 'no-cache',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'"
    };
}

/**
 * Construye la ruta canónica de Storage (coherente con `storage.rules`) y ruta local segura.
 */
function buildCanonicalStoragePaths({ clienteId, periodo, modulo = 'documentos', sanitizedFilename, uniqueSuffix }) {
    const safeClientId = String(clienteId || '').replace(/[^a-zA-Z0-9._-]/g, '');
    const storageClientFolder = String(clienteId || '').replace(/[^a-zA-Z0-9]/g, '') || safeClientId;
    const periodoNorm = normalizePeriodoOrCurrent(periodo);
    const moduloNorm = normalizeModulo(modulo);
    const suffix = uniqueSuffix || `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
    const storedFileName = `${suffix}_${sanitizedFilename}`;

    return {
        periodo: periodoNorm,
        modulo: moduloNorm,
        storagePath: `clientes/${safeClientId}/${periodoNorm}/${moduloNorm}/${storedFileName}`,
        localRelativePath: `uploads/clientes/${storageClientFolder}/${periodoNorm}/${moduloNorm}/${storedFileName}`,
        storedFileName
    };
}

/**
 * Verifica que una ruta local resuelta permanezca estrictamente dentro del directorio base `uploads/`.
 */
function resolveSafeLocalUploadPath(baseDir, relativePath) {
    const uploadsRoot = path.resolve(baseDir, 'uploads');
    const resolved = path.resolve(baseDir, String(relativePath || ''));
    if (!resolved.startsWith(uploadsRoot + path.sep)) {
        return { allowed: false, error: 'Ruta de archivo no permitida.' };
    }
    return { allowed: true, absolutePath: resolved };
}

module.exports = {
    MAX_FILE_SIZE_BYTES,
    DEFAULT_DOCUMENT_UPLOAD_EXTENSIONS,
    ALLOWED_FILE_SPECS,
    ALLOWED_MODULES,
    DANGEROUS_DOUBLE_EXTENSIONS,
    CATEGORY_EXTRA_UPLOAD_EXTENSIONS,
    resolveDocumentUploadPolicy,
    applyCategoryUploadPolicy,
    validateRawFilename,
    hasSuspiciousDoubleExtension,
    sanitizeFilename,
    sanitizeHeaderFilename,
    isValidDocumentId,
    normalizePeriodoOrCurrent,
    normalizeModulo,
    validateUploadedFile,
    buildSafeDocumentResponseHeaders,
    buildCanonicalStoragePaths,
    resolveSafeLocalUploadPath
};
