/**
 * @module httpSecurity
 * @description Controles de seguridad HTTP P0/P1 para exposición pública de SV Contabilidades:
 *   1. Lista blanca estricta de activos estáticos (elimina `express.static(__dirname)` y bloquea
 *      evasiones `//`, `/./`, `..`, `%xx` hacia `serviceAccountKey.json`, código servidor, reglas y tests).
 *   2. CORS restringido a `ALLOWED_ORIGINS` (sin `*`).
 *   3. Cabeceras de seguridad HTTP coherentes con reverse proxy + Google Sign-In (`COOP: same-origin-allow-popups`).
 *   4. Rate limiter acotado en memoria por IP/UID.
 *   5. Middleware `requireAdmin` para defensa en profundidad en rutas administrativas.
 *   6. Validación estricta de `filePath` POSIX en descarga de liquidaciones y validación de `/api/chat`.
 */
'use strict';

const path = require('path');

const PUBLIC_ROOT_FILES = new Map([
    ['/', 'index.html'],
    ['/index.html', 'index.html'],
    ['/login.html', 'login.html'],
    ['/admin.html', 'admin.html'],
    ['/cliente.html', 'cliente.html'],
    ['/onboarding.html', 'onboarding.html'],
    ['/privacidad.html', 'privacidad.html'],
    ['/style.css', 'style.CSS'],
    ['/portal-theme.css', 'portal-theme.css'],
    ['/honorariosdomain.js', 'honorariosDomain.js'],
    ['/taxparametersdomain.js', 'taxParametersDomain.js']
]);

const PUBLIC_IMG_ALIASES = new Map([
    ['logosv.png', 'LogoSV.png'],
    ['conciliacion.png', 'Conciliacion.png']
]);

const DEFAULT_DEV_ORIGINS = Object.freeze([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5500',
    'http://127.0.0.1:5500'
]);

const CHAT_MAX_MESSAGE_LENGTH = 1000;

function hasControlOrBackslash(str) {
    return /[\x00-\x1f\x7f\\]/.test(str);
}

/**
 * Resuelve únicamente activos públicos explícitamente permitidos dentro de `baseDir`.
 * Rechaza cualquier intento de evasión (`//`, `/./`, `..`, `%2e`, `%2f`, `%5c`, dotfiles, código servidor).
 */
function resolveAllowedStaticAsset(rawUrl, baseDir) {
    if (typeof rawUrl !== 'string' || !rawUrl.startsWith('/')) {
        return { allowed: false, status: 403, reason: 'invalid_url' };
    }

    const rawPath = rawUrl.split('?')[0].split('#')[0];
    if (!rawPath || hasControlOrBackslash(rawPath) || /%(?:00|5c|2f)/i.test(rawPath)) {
        return { allowed: false, status: 403, reason: 'encoded_or_control_chars' };
    }

    // Bloquear barras duplicadas o segmentos relativos en bruto ANTES de decodificar
    if (rawPath.includes('//') || rawPath.includes('/./') || rawPath.includes('/..') || rawPath.endsWith('/.')) {
        return { allowed: false, status: 403, reason: 'path_traversal_raw' };
    }

    let decoded = rawPath;
    for (let pass = 0; pass < 2; pass++) {
        try {
            const next = decodeURIComponent(decoded);
            if (next === decoded) break;
            decoded = next;
        } catch (_) {
            return { allowed: false, status: 400, reason: 'malformed_uri_encoding' };
        }
    }

    if (
        !decoded.startsWith('/') ||
        hasControlOrBackslash(decoded) ||
        decoded.includes('//') ||
        decoded.includes('..') ||
        decoded.includes('/./') ||
        decoded.endsWith('/.') ||
        /\/\./.test(decoded)
    ) {
        return { allowed: false, status: 403, reason: 'path_traversal_decoded' };
    }

    const lower = decoded.toLowerCase();
    if (lower.endsWith('.node-test.js') || lower.includes('serviceaccount') || lower.includes('.env')) {
        return { allowed: false, status: 403, reason: 'forbidden_sensitive_target' };
    }

    // 1. Favicon raíz servido desde el logo oficial (evita 403 en navegadores que consultan /favicon.ico)
    if (lower === '/favicon.ico') {
        const imgRoot = path.resolve(baseDir, 'img');
        const abs = path.resolve(imgRoot, 'LogoSV.png');
        if (!abs.startsWith(imgRoot + path.sep)) {
            return { allowed: false, status: 403, reason: 'favicon_escape' };
        }
        return { allowed: true, absolutePath: abs, relativePath: 'img/LogoSV.png' };
    }

    // 2. Archivos raíz explícitamente permitidos
    if (PUBLIC_ROOT_FILES.has(lower)) {
        const mappedName = PUBLIC_ROOT_FILES.get(lower);
        const abs = path.resolve(baseDir, mappedName);
        if (path.dirname(abs) !== path.resolve(baseDir)) {
            return { allowed: false, status: 403, reason: 'root_escape' };
        }
        return { allowed: true, absolutePath: abs, relativePath: mappedName };
    }

    // 3. Subdirectorio público /js/ (solo .js de frontend, sin tests ni dotfiles)
    if (decoded.startsWith('/js/')) {
        const rel = decoded.slice('/js/'.length);
        if (!/^[a-zA-Z0-9][a-zA-Z0-9/_-]*\.js$/.test(rel) || rel.toLowerCase().endsWith('.node-test.js')) {
            return { allowed: false, status: 403, reason: 'invalid_js_asset' };
        }
        const jsRoot = path.resolve(baseDir, 'js');
        const abs = path.resolve(jsRoot, rel);
        if (!abs.startsWith(jsRoot + path.sep)) {
            return { allowed: false, status: 403, reason: 'js_dir_escape' };
        }
        return { allowed: true, absolutePath: abs, relativePath: `js/${rel}` };
    }

    // 4. Subdirectorio público /img/ (solo imágenes permitidas; normaliza casing para Linux)
    if (decoded.startsWith('/img/')) {
        const rel = decoded.slice('/img/'.length);
        if (!/^[a-zA-Z0-9][a-zA-Z0-9/_-]*\.(?:png|jpe?g|webp|svg|ico|gif)$/i.test(rel)) {
            return { allowed: false, status: 403, reason: 'invalid_img_asset' };
        }
        const canonicalRel = PUBLIC_IMG_ALIASES.get(rel.toLowerCase()) || rel;
        const imgRoot = path.resolve(baseDir, 'img');
        const abs = path.resolve(imgRoot, canonicalRel);
        if (!abs.startsWith(imgRoot + path.sep)) {
            return { allowed: false, status: 403, reason: 'img_dir_escape' };
        }
        return { allowed: true, absolutePath: abs, relativePath: `img/${canonicalRel}` };
    }

    // Todo lo demás en baseDir (server.js, serviceAccountKey.json, *.rules, package.json, node_modules, uploads, etc.) queda bloqueado
    return { allowed: false, status: 403, reason: 'not_in_public_whitelist' };
}

function createStrictStaticMiddleware(baseDir) {
    return function strictStaticMiddleware(req, res, next) {
        if (req.path === '/health' || req.path === '/api' || req.path.startsWith('/api/')) {
            return next();
        }
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            return next();
        }

        const resolved = resolveAllowedStaticAsset(req.originalUrl || req.url, baseDir);
        if (!resolved.allowed) {
            return res.status(resolved.status || 403).json({ success: false, error: 'Access Denied' });
        }

        return res.sendFile(resolved.absolutePath, { dotfiles: 'deny' }, (err) => {
            if (!err) return;
            if (!res.headersSent) {
                const status = err.code === 'ENOENT' ? 404 : 403;
                res.status(status).json({ success: false, error: status === 404 ? 'Not Found' : 'Access Denied' });
            }
        });
    };
}

function normalizeOriginEntry(raw) {
    const trimmed = String(raw || '').trim().replace(/\/+$/, '');
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://${trimmed}`;
}

function parseAllowedOrigins(env = process.env) {
    const safeEnv = env || {};
    const origins = [];
    const addOrigin = (val, forceHttpsForBareHost = false) => {
        const cleaned = forceHttpsForBareHost
            ? normalizeOriginEntry(val)
            : String(val || '').trim().replace(/\/+$/, '');
        if (cleaned && !origins.includes(cleaned)) {
            origins.push(cleaned);
        }
    };

    const raw = String(safeEnv.ALLOWED_ORIGINS || '').trim();
    if (raw) {
        raw.split(',').forEach((entry) => addOrigin(entry, false));
    }

    const vercelEnv = String(safeEnv.VERCEL_ENV || '').trim().toLowerCase();
    const isVercel = safeEnv.VERCEL === '1' || Boolean(vercelEnv);

    if (isVercel) {
        // Permite automáticamente los orígenes generados por Vercel en el entorno activo (preview / producción)
        if (safeEnv.VERCEL_URL) addOrigin(safeEnv.VERCEL_URL, true);
        if (vercelEnv === 'preview' && safeEnv.VERCEL_BRANCH_URL) {
            addOrigin(safeEnv.VERCEL_BRANCH_URL, true);
        }
        if (vercelEnv === 'production' && safeEnv.VERCEL_PROJECT_PRODUCTION_URL) {
            addOrigin(safeEnv.VERCEL_PROJECT_PRODUCTION_URL, true);
        }
        if (vercelEnv === 'development' && !raw) {
            DEFAULT_DEV_ORIGINS.forEach((origin) => addOrigin(origin, false));
        }
        return origins;
    }

    if (safeEnv.RENDER_EXTERNAL_URL) {
        addOrigin(safeEnv.RENDER_EXTERNAL_URL, true);
    }

    if (origins.length > 0) {
        return origins;
    }

    if (String(safeEnv.NODE_ENV || '').toLowerCase() === 'production') {
        return [];
    }
    return [...DEFAULT_DEV_ORIGINS];
}

function isOriginAllowed(origin, allowedOrigins) {
    if (!origin) return true; // Mismo origen / peticiones sin cabecera Origin
    const clean = String(origin).trim().replace(/\/+$/, '');
    return Array.isArray(allowedOrigins) && allowedOrigins.includes(clean);
}

function buildCorsOptions(env = process.env) {
    const allowedOrigins = parseAllowedOrigins(env);
    return {
        origin(origin, callback) {
            if (isOriginAllowed(origin, allowedOrigins)) {
                return callback(null, true);
            }
            return callback(null, false);
        },
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Content-Type', 'Authorization', 'X-Idempotency-Key'],
        credentials: false,
        maxAge: 600
    };
}

function securityHeadersMiddleware(req, res, next) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    // Permite popups de Google Sign-In sin abrir el documento a ventanas externas arbitrarias
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; " +
        "script-src 'self' 'unsafe-inline' https://www.gstatic.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://apis.google.com; " +
        "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://fonts.googleapis.com; " +
        "font-src 'self' data: https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://fonts.gstatic.com; " +
        "img-src 'self' data: blob: https:; " +
        "connect-src 'self' https://mindicador.cl https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://*.googleapis.com https://*.firebaseio.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com; " +
        "frame-src 'self' blob: https://*.firebaseapp.com https://accounts.google.com; " +
        "object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    );

    const isHttps = Boolean(
        req.secure ||
        String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https' ||
        String(process.env.NODE_ENV || '').toLowerCase() === 'production' ||
        Boolean(process.env.RENDER) ||
        (process.env.VERCEL === '1' && String(process.env.VERCEL_ENV || '').toLowerCase() !== 'development')
    );
    if (isHttps) {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
}

function createRateLimiter({
    windowMs = 15 * 60 * 1000,
    max = 300,
    maxEntries = 10000,
    keyGenerator = null,
    message = 'Demasiadas solicitudes. Intenta nuevamente más tarde.'
} = {}) {
    const store = new Map();

    function check(key, now = Date.now()) {
        if (store.size > maxEntries) {
            for (const [k, entry] of store) {
                if (entry.resetAt <= now) store.delete(k);
            }
        }
        const safeKey = String(key || 'unknown');
        const existing = store.get(safeKey);
        if (!existing || existing.resetAt <= now) {
            const next = { count: 1, resetAt: now + windowMs };
            store.set(safeKey, next);
            return { allowed: true, remaining: Math.max(0, max - 1), resetAt: next.resetAt };
        }
        if (existing.count >= max) {
            return {
                allowed: false,
                remaining: 0,
                resetAt: existing.resetAt,
                retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000))
            };
        }
        existing.count += 1;
        return { allowed: true, remaining: Math.max(0, max - existing.count), resetAt: existing.resetAt };
    }

    function middleware(req, res, next) {
        if (req.method === 'OPTIONS') return next();
        const key = typeof keyGenerator === 'function'
            ? keyGenerator(req)
            : ((req.authUser && req.authUser.uid) || req.ip || (req.socket && req.socket.remoteAddress) || 'unknown');
        const decision = check(key);
        if (!decision.allowed) {
            res.setHeader('Retry-After', String(decision.retryAfterSec));
            return res.status(429).json({
                success: false,
                code: 'RATE_LIMIT_EXCEEDED',
                error: message
            });
        }
        return next();
    }

    return { check, middleware, _store: store };
}

function requireAdmin(req, res, next) {
    if (!req.authUser || !req.isAdmin) {
        return res.status(403).json({
            success: false,
            code: 'ADMIN_REQUIRED',
            error: 'Operación reservada exclusivamente para el contador administrador.'
        });
    }
    return next();
}

/**
 * Valida la ruta `filePath` enviada a `POST /api/remuneraciones/descargar-pdf`.
 * Rechaza traversal (`..`), barras invertidas, caracteres de control, normaliza POSIX y exige prefijo/extensión `.pdf`.
 */
function validatePayrollFilePath(filePath, { isAdmin = false, clientId = '' } = {}) {
    if (typeof filePath !== 'string' || !filePath.trim()) {
        return { valid: false, status: 400, error: 'Ruta de archivo no proporcionada.' };
    }
    const raw = filePath.trim();
    if (
        raw.length > 300 ||
        hasControlOrBackslash(raw) ||
        raw.includes('..') ||
        raw.includes('//') ||
        /%(?:00|2e|2f|5c)/i.test(raw)
    ) {
        return { valid: false, status: 403, error: 'Ruta de liquidación inválida.' };
    }

    const stripped = raw.replace(/^\/+/, '');
    const normalized = path.posix.normalize(stripped);
    if (normalized !== stripped || normalized.startsWith('..') || !normalized.toLowerCase().endsWith('.pdf')) {
        return { valid: false, status: 403, error: 'Ruta de liquidación no autorizada.' };
    }

    if (!isAdmin) {
        const cleanClientId = String(clientId || '').trim();
        if (!cleanClientId) {
            return { valid: false, status: 403, error: 'No tienes permiso para acceder a este documento.' };
        }
        const safeFolder = cleanClientId.replace(/[^a-zA-Z0-9]/g, '');
        const allowedCloudPrefix = `clientes/${cleanClientId}/liquidaciones/`;
        const allowedLocalPrefix = `uploads/clientes/${safeFolder}/`;
        if (!normalized.startsWith(allowedCloudPrefix) && !normalized.startsWith(allowedLocalPrefix)) {
            return { valid: false, status: 403, error: 'Ruta de liquidación no autorizada.' };
        }
    } else {
        if (!normalized.startsWith('clientes/') && !normalized.startsWith('uploads/clientes/')) {
            return { valid: false, status: 403, error: 'Ruta de liquidación fuera de prefijo autorizado.' };
        }
    }

    return { valid: true, normalizedPath: normalized };
}

function validateChatMessage(body, maxLength = CHAT_MAX_MESSAGE_LENGTH) {
    const raw = body && typeof body === 'object' ? body.message : null;
    if (typeof raw !== 'string') {
        return { valid: false, status: 400, error: 'No se proporcionó ningún mensaje válido.' };
    }
    const trimmed = raw.trim();
    if (!trimmed) {
        return { valid: false, status: 400, error: 'El mensaje no puede estar vacío.' };
    }
    if (trimmed.length > maxLength) {
        return {
            valid: false,
            status: 400,
            error: `El mensaje excede el límite máximo permitido de ${maxLength} caracteres.`
        };
    }
    return { valid: true, message: trimmed };
}

module.exports = {
    PUBLIC_ROOT_FILES,
    DEFAULT_DEV_ORIGINS,
    CHAT_MAX_MESSAGE_LENGTH,
    resolveAllowedStaticAsset,
    createStrictStaticMiddleware,
    parseAllowedOrigins,
    isOriginAllowed,
    buildCorsOptions,
    securityHeadersMiddleware,
    createRateLimiter,
    requireAdmin,
    validatePayrollFilePath,
    validateChatMessage
};
