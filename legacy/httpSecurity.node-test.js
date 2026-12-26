'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const httpSecurity = require('./httpSecurity');

const LEGACY_DIR = __dirname;

test('1. Lista blanca de estáticos permite solo activos públicos legítimos y bloquea evasiones P0', () => {
    const allowedUrls = [
        '/',
        '/index.html',
        '/login.html',
        '/admin.html',
        '/cliente.html',
        '/onboarding.html',
        '/style.CSS',
        '/style.css',
        '/honorariosDomain.js',
        '/taxParametersDomain.js',
        '/js/admin.js',
        '/js/cliente.js',
        '/js/clientDirectory.js',
        '/img/logoSV.png',
        '/admin.html?v=123'
    ];

    for (const url of allowedUrls) {
        const res = httpSecurity.resolveAllowedStaticAsset(url, LEGACY_DIR);
        assert.equal(res.allowed, true, `Debería permitir activo público: ${url} (motivo: ${res.reason})`);
        assert.ok(res.absolutePath.startsWith(path.resolve(LEGACY_DIR)), `Ruta resuelta debe quedar dentro de legacy: ${url}`);
    }

    const blockedUrls = [
        '/serviceAccountKey.json',
        '//serviceAccountKey.json',
        '/./serviceAccountKey.json',
        '/%73erviceAccountKey.json',
        '/%2573erviceAccountKey.json',
        '/serviceAccountKey.json?v=1',
        '/js/../serviceAccountKey.json',
        '/js/%2e%2e/serviceAccountKey.json',
        '/js/%2e%2e%2fserviceAccountKey.json',
        '/server.js',
        '/%73erver.js',
        '//server.js',
        '/f29Engine.js',
        '/httpSecurity.js',
        '/firestore.rules',
        '/storage.rules',
        '/package.json',
        '/.env',
        '/.env.local',
        '/js/.hidden.js',
        '/js/clientDirectory.node-test.js',
        '/img/../../.env',
        '/img/shell.js',
        '/node_modules/express/package.json',
        '/uploads/clientes/777567568/test.pdf',
        '/\\serviceAccountKey.json',
        '/%00admin.html'
    ];

    for (const url of blockedUrls) {
        const res = httpSecurity.resolveAllowedStaticAsset(url, LEGACY_DIR);
        assert.equal(res.allowed, false, `Debería bloquear ruta sensible/evasión: ${url}`);
        assert.ok(res.status === 403 || res.status === 400, `Estado HTTP esperado 403/400 para ${url}`);
    }
});

test('2. Middleware createStrictStaticMiddleware deja pasar /api y /health y responde 403 a archivos sensibles', () => {
    const mw = httpSecurity.createStrictStaticMiddleware(LEGACY_DIR);

    let nextCalled = false;
    mw({ path: '/health', method: 'GET', originalUrl: '/health' }, {}, () => { nextCalled = true; });
    assert.equal(nextCalled, true, '/health debe pasar al siguiente handler');

    nextCalled = false;
    mw({ path: '/api/chat', method: 'POST', originalUrl: '/api/chat' }, {}, () => { nextCalled = true; });
    assert.equal(nextCalled, true, '/api/* debe pasar al siguiente handler');

    let statusCode = 0;
    let payload = null;
    let sendFileCalled = false;
    const mockRes = {
        status(code) { statusCode = code; return this; },
        json(body) { payload = body; return this; },
        sendFile() { sendFileCalled = true; }
    };
    mw({ path: '//serviceAccountKey.json', method: 'GET', originalUrl: '//serviceAccountKey.json' }, mockRes, () => {
        assert.fail('No debe invocar next() para archivo sensible');
    });
    assert.equal(sendFileCalled, false);
    assert.equal(statusCode, 403);
    assert.equal(payload.success, false);
});

test('3. Endurecimiento de /api/chat: longitud máxima, saneamiento y rate limiter acotado por IP', () => {
    assert.equal(httpSecurity.validateChatMessage(null).valid, false);
    assert.equal(httpSecurity.validateChatMessage({ message: '' }).valid, false);
    assert.equal(httpSecurity.validateChatMessage({ message: '   \n\t  ' }).valid, false);
    assert.equal(httpSecurity.validateChatMessage({ message: 12345 }).valid, false);

    const exact = 'a'.repeat(httpSecurity.CHAT_MAX_MESSAGE_LENGTH);
    const okRes = httpSecurity.validateChatMessage({ message: `  ${exact}  ` });
    assert.equal(okRes.valid, true);
    assert.equal(okRes.message.length, httpSecurity.CHAT_MAX_MESSAGE_LENGTH);

    const tooLong = httpSecurity.validateChatMessage({ message: 'a'.repeat(httpSecurity.CHAT_MAX_MESSAGE_LENGTH + 1) });
    assert.equal(tooLong.valid, false);
    assert.equal(tooLong.status, 400);

    const limiter = httpSecurity.createRateLimiter({ windowMs: 60_000, max: 2, keyGenerator: (req) => req.ip });
    let nextCount = 0;
    const reqA = { method: 'POST', ip: '198.51.100.10' };
    const reqB = { method: 'POST', ip: '198.51.100.20' };

    const headers = {};
    let blockedStatus = 0;
    let blockedBody = null;
    const res = {
        setHeader(k, v) { headers[k] = v; },
        status(c) { blockedStatus = c; return this; },
        json(b) { blockedBody = b; return this; }
    };

    limiter.middleware(reqA, res, () => { nextCount++; });
    limiter.middleware(reqA, res, () => { nextCount++; });
    assert.equal(nextCount, 2);

    // 3ra solicitud de misma IP bloqueada con 429
    limiter.middleware(reqA, res, () => { nextCount++; });
    assert.equal(nextCount, 2);
    assert.equal(blockedStatus, 429);
    assert.equal(blockedBody.code, 'RATE_LIMIT_EXCEEDED');
    assert.ok(Number(headers['Retry-After']) >= 1);

    // Otra IP no queda bloqueada
    limiter.middleware(reqB, res, () => { nextCount++; });
    assert.equal(nextCount, 3);
});

test('4. validatePayrollFilePath bloquea traversal, backslashes, extensiones no PDF y acceso cross-tenant', () => {
    const ownCloud = httpSecurity.validatePayrollFilePath(
        'clientes/77.756.756-8/liquidaciones/2026-12_15123456-7.pdf',
        { isAdmin: false, clientId: '77.756.756-8' }
    );
    assert.equal(ownCloud.valid, true);
    assert.equal(ownCloud.normalizedPath, 'clientes/77.756.756-8/liquidaciones/2026-12_15123456-7.pdf');

    const ownLocal = httpSecurity.validatePayrollFilePath(
        'uploads/clientes/777567568/2026-12/liquidaciones/liq.pdf',
        { isAdmin: false, clientId: '77.756.756-8' }
    );
    assert.equal(ownLocal.valid, true);

    const adminValid = httpSecurity.validatePayrollFilePath(
        'clientes/77.777.777-9/liquidaciones/2026-12_11111111-1.pdf',
        { isAdmin: true, clientId: '' }
    );
    assert.equal(adminValid.valid, true);

    const invalidCases = [
        // Cross-tenant
        { p: 'clientes/77.777.777-9/liquidaciones/2026-12_11111111-1.pdf', opts: { isAdmin: false, clientId: '77.756.756-8' } },
        { p: 'uploads/clientes/777777779/2026-12/liquidaciones/liq.pdf', opts: { isAdmin: false, clientId: '77.756.756-8' } },
        // Traversal y codificación
        { p: 'clientes/77.756.756-8/liquidaciones/../../77.777.777-9/liquidaciones/a.pdf', opts: { isAdmin: false, clientId: '77.756.756-8' } },
        { p: 'clientes/77.756.756-8/liquidaciones/%2e%2e/secret.pdf', opts: { isAdmin: false, clientId: '77.756.756-8' } },
        { p: 'clientes\\77.756.756-8\\liquidaciones\\liq.pdf', opts: { isAdmin: true } },
        { p: 'clientes/77.756.756-8/liquidaciones/liq.pdf\x00.txt', opts: { isAdmin: true } },
        { p: 'clientes//77.756.756-8/liquidaciones/liq.pdf', opts: { isAdmin: true } },
        // Extensión no PDF o prefijo fuera de directorio autorizado
        { p: 'clientes/77.756.756-8/liquidaciones/serviceAccountKey.json', opts: { isAdmin: true } },
        { p: 'serviceAccountKey.json', opts: { isAdmin: true } },
        { p: 'etc/passwd.pdf', opts: { isAdmin: true } },
        { p: '', opts: { isAdmin: true } }
    ];

    for (const tc of invalidCases) {
        const out = httpSecurity.validatePayrollFilePath(tc.p, tc.opts);
        assert.equal(out.valid, false, `Debería rechazar filePath inválido: ${tc.p}`);
    }
});

test('5. CORS restringido a ALLOWED_ORIGINS, cabeceras de seguridad y requireAdmin', () => {
    const devOrigins = httpSecurity.parseAllowedOrigins({ NODE_ENV: 'development' });
    assert.ok(devOrigins.includes('http://localhost:3000'));

    const prodDefault = httpSecurity.parseAllowedOrigins({ NODE_ENV: 'production' });
    assert.deepEqual(prodDefault, []);

    const explicit = httpSecurity.parseAllowedOrigins({
        NODE_ENV: 'production',
        ALLOWED_ORIGINS: 'https://portal.svcontabilidades.cl/, https://admin.svcontabilidades.cl'
    });
    assert.deepEqual(explicit, ['https://portal.svcontabilidades.cl', 'https://admin.svcontabilidades.cl']);
    assert.equal(httpSecurity.isOriginAllowed('https://portal.svcontabilidades.cl', explicit), true);
    assert.equal(httpSecurity.isOriginAllowed('https://evil.example', explicit), false);
    assert.equal(httpSecurity.isOriginAllowed(undefined, explicit), true);

    // Security headers middleware
    const headers = {};
    let headerNext = false;
    httpSecurity.securityHeadersMiddleware(
        { secure: false, headers: { 'x-forwarded-proto': 'https' } },
        { setHeader(k, v) { headers[k] = v; } },
        () => { headerNext = true; }
    );
    assert.equal(headerNext, true);
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(headers['X-Frame-Options'], 'DENY');
    assert.equal(headers['Referrer-Policy'], 'no-referrer');
    assert.equal(headers['Cross-Origin-Opener-Policy'], 'same-origin-allow-popups');
    assert.match(headers['Content-Security-Policy'], /object-src 'none'/);
    assert.match(headers['Strict-Transport-Security'], /max-age=31536000/);

    // requireAdmin guard
    let denyStatus = 0;
    let denyBody = null;
    const mockRes = {
        status(c) { denyStatus = c; return this; },
        json(b) { denyBody = b; return this; }
    };
    httpSecurity.requireAdmin({ authUser: null, isAdmin: false }, mockRes, () => {
        assert.fail('Usuario sin sesión no debe pasar requireAdmin');
    });
    assert.equal(denyStatus, 403);
    assert.equal(denyBody.code, 'ADMIN_REQUIRED');

    denyStatus = 0;
    httpSecurity.requireAdmin({ authUser: { uid: 'u1' }, isAdmin: false }, mockRes, () => {
        assert.fail('Cliente no admin no debe pasar requireAdmin');
    });
    assert.equal(denyStatus, 403);

    let adminNext = false;
    httpSecurity.requireAdmin({ authUser: { uid: 'admin1' }, isAdmin: true }, mockRes, () => {
        adminNext = true;
    });
    assert.equal(adminNext, true);
});

test('6. Verificación estática de remediaciones P0/P1 en server.js, firestore.rules y storage.rules', () => {
    const serverSrc = fs.readFileSync(path.join(LEGACY_DIR, 'server.js'), 'utf8');
    const firestoreRules = fs.readFileSync(path.join(LEGACY_DIR, 'firestore.rules'), 'utf8');
    const storageRules = fs.readFileSync(path.join(LEGACY_DIR, 'storage.rules'), 'utf8');

    // server.js P0
    assert.ok(!/app\.use\([^)]*express\.static\s*\(/.test(serverSrc), 'No debe montarse express.static(__dirname)');
    assert.ok(serverSrc.includes('httpSecurity.createStrictStaticMiddleware(__dirname)'), 'Debe usar lista blanca estática estricta');
    assert.ok(!serverSrc.includes('let chatHistory ='), 'No debe existir historial global compartido chatHistory');
    assert.ok(serverSrc.includes("app.post('/api/chat', chatRateLimiter.middleware"), '/api/chat debe tener rate limit estricto');
    const chatBlockMatch = serverSrc.match(/app\.post\('\/api\/chat'[\s\S]*?\n\}\);/);
    assert.ok(chatBlockMatch, 'Debe encontrarse el handler /api/chat');
    assert.ok(!chatBlockMatch[0].includes('fetch(googleSheetsWebhookUrl'), '/api/chat anónimo no debe disparar webhook externo');

    // server.js P1
    assert.ok(serverSrc.includes("app.disable('x-powered-by')"), 'Debe desactivar x-powered-by');
    assert.ok(serverSrc.includes('httpSecurity.securityHeadersMiddleware'), 'Debe montar cabeceras de seguridad HTTP');
    assert.ok(serverSrc.includes('cors(httpSecurity.buildCorsOptions(process.env))'), 'CORS debe restringirse a ALLOWED_ORIGINS');
    assert.ok(serverSrc.includes("limit: '256kb'"), 'Body parser por defecto debe ser 256kb');
    assert.ok(serverSrc.includes("app.use('/api/admin', httpSecurity.requireAdmin)"), 'Debe montar requireAdmin en /api/admin');
    assert.ok(serverSrc.includes("app.all('/api/:action', httpSecurity.requireAdmin"), 'Catch-all /api/:action debe exigir requireAdmin');
    assert.ok(serverSrc.includes("crypto.randomBytes(12).toString('base64url')"), 'create-client debe usar crypto.randomBytes');
    assert.ok(serverSrc.includes('httpSecurity.validatePayrollFilePath('), 'descargar-pdf debe usar validatePayrollFilePath');

    // notificaciones/leer exige snap.exists
    const notifBlock = serverSrc.match(/app\.post\('\/api\/cliente\/notificaciones\/:notificacionId\/leer'[\s\S]*?\n\}\);/);
    assert.ok(notifBlock && notifBlock[0].includes('snap.exists'), 'notificaciones/leer debe verificar snap.exists');

    // asientos y movimientos-cartola usan findClientByIdentifier y fuerzan req.clientId para no-admin
    const cartolaBlock = serverSrc.match(/app\.get\('\/api\/movimientos-cartola'[\s\S]*?\n\}\);/);
    assert.ok(cartolaBlock && cartolaBlock[0].includes('findClientByIdentifier('), 'movimientos-cartola debe usar findClientByIdentifier');
    const asientosBlock = serverSrc.match(/app\.get\('\/api\/asientos'[\s\S]*?\n\}\);/);
    assert.ok(asientosBlock && asientosBlock[0].includes('findClientByIdentifier('), 'asientos debe usar findClientByIdentifier');

    // firestore.rules P0
    assert.ok(
        firestoreRules.includes('in ["CERRADO", "DECLARADO"]'),
        'firestore.rules isPeriodClosed debe incluir DECLARADO'
    );
    assert.ok(firestoreRules.includes('function isClienteActivo(clienteId)'), 'firestore.rules debe definir isClienteActivo');
    assert.ok(firestoreRules.includes('match /ejercicios/{anio}'), 'firestore.rules debe cubrir ejercicios/{anio}');
    assert.ok(firestoreRules.includes('match /liquidaciones/{docId}'), 'firestore.rules debe cubrir liquidaciones/{docId}');
    assert.ok(
        firestoreRules.includes('allow create:') && firestoreRules.includes('allow update:') && firestoreRules.includes('allow delete:'),
        'firestore.rules debe separar create/update/delete validando resource y request.resource'
    );
    assert.ok(
        firestoreRules.includes('["ANULADA", "ANULADO", "RECHAZADA", "RECHAZADO", "BORRADOR"]'),
        'firestore.rules debe excluir estados anulados/rechazados/borradores en honorarios para clientes'
    );

    // storage.rules P0
    assert.ok(
        storageRules.includes('in ["CERRADO", "DECLARADO"]'),
        'storage.rules isPeriodClosed debe incluir DECLARADO'
    );
    assert.ok(storageRules.includes('function isClienteActivo(clienteId)'), 'storage.rules debe definir isClienteActivo');
    assert.ok(storageRules.includes('isClienteActivo(clienteId)'), 'storage.rules debe exigir cuenta activa al subir archivos');
});

test('7. CORS por entorno Vercel (local, preview y producción) sin hardcodear secretos', () => {
    const previewOrigins = httpSecurity.parseAllowedOrigins({
        NODE_ENV: 'production',
        VERCEL: '1',
        VERCEL_ENV: 'preview',
        VERCEL_URL: 'sv-git-feature-demo.vercel.app',
        VERCEL_BRANCH_URL: 'sv-branch-demo.vercel.app'
    });
    assert.deepEqual(previewOrigins, [
        'https://sv-git-feature-demo.vercel.app',
        'https://sv-branch-demo.vercel.app'
    ]);
    assert.equal(httpSecurity.isOriginAllowed('https://sv-git-feature-demo.vercel.app', previewOrigins), true);
    assert.equal(httpSecurity.isOriginAllowed('http://localhost:3000', previewOrigins), false);

    const prodOrigins = httpSecurity.parseAllowedOrigins({
        NODE_ENV: 'production',
        VERCEL: '1',
        VERCEL_ENV: 'production',
        VERCEL_URL: 'sv-deployment-123.vercel.app',
        VERCEL_PROJECT_PRODUCTION_URL: 'sv-contabilidades.vercel.app',
        ALLOWED_ORIGINS: 'https://portal.svcontabilidades.cl/'
    });
    assert.deepEqual(prodOrigins, [
        'https://portal.svcontabilidades.cl',
        'https://sv-deployment-123.vercel.app',
        'https://sv-contabilidades.vercel.app'
    ]);
    assert.equal(httpSecurity.isOriginAllowed('https://portal.svcontabilidades.cl', prodOrigins), true);
    assert.equal(httpSecurity.isOriginAllowed('https://evil.example', prodOrigins), false);

    const vercelDevOrigins = httpSecurity.parseAllowedOrigins({
        VERCEL: '1',
        VERCEL_ENV: 'development',
        VERCEL_URL: 'localhost:3000'
    });
    assert.ok(vercelDevOrigins.includes('http://localhost:3000'));
});

test('8. Compatibilidad Vercel: vercel.json, api/index.js y require(legacy/server.js) sin disparar listen ni listeners', () => {
    const repoRoot = path.resolve(LEGACY_DIR, '..');
    const vercelConfig = JSON.parse(fs.readFileSync(path.join(repoRoot, 'vercel.json'), 'utf8'));
    assert.equal(vercelConfig.version, 2);
    assert.equal(vercelConfig.framework, null);
    assert.ok(vercelConfig.installCommand.includes('npm install'));
    assert.ok(vercelConfig.functions && vercelConfig.functions['api/index.js']);
    assert.ok(vercelConfig.functions['api/index.js'].includeFiles.includes('admin.html'));
    assert.ok(vercelConfig.functions['api/index.js'].excludeFiles.includes('serviceAccountKey.json'));
    assert.ok(Array.isArray(vercelConfig.rewrites));
    assert.equal(vercelConfig.rewrites[0].source, '/(.*)');
    assert.equal(vercelConfig.rewrites[0].destination, '/api/index');

    const beforeSigTerm = process.listenerCount('SIGTERM');
    const beforeSigInt = process.listenerCount('SIGINT');
    const beforeRejection = process.listenerCount('unhandledRejection');
    const beforeException = process.listenerCount('uncaughtException');

    const serverApp = require(path.join(LEGACY_DIR, 'server.js'));
    const apiEntrySrc = fs.readFileSync(path.join(repoRoot, 'api', 'index.js'), 'utf8');

    assert.equal(typeof serverApp, 'function', 'legacy/server.js debe exportar la función Express app');
    assert.ok(apiEntrySrc.includes('../legacy/server.js'), 'api/index.js debe referenciar ../legacy/server.js');
    assert.equal(process.listenerCount('SIGTERM'), beforeSigTerm, 'Importar server.js no debe registrar SIGTERM');
    assert.equal(process.listenerCount('SIGINT'), beforeSigInt, 'Importar server.js no debe registrar SIGINT');
    assert.equal(process.listenerCount('unhandledRejection'), beforeRejection, 'Importar server.js no debe registrar unhandledRejection');
    assert.equal(process.listenerCount('uncaughtException'), beforeException, 'Importar server.js no debe registrar uncaughtException');

    const serverSrc = fs.readFileSync(path.join(LEGACY_DIR, 'server.js'), 'utf8');
    const bootstrapSrc = fs.readFileSync(path.join(LEGACY_DIR, 'firebaseAdminBootstrap.js'), 'utf8');
    assert.ok(serverSrc.includes('if (require.main === module)'), 'El arranque de servidor debe estar protegido con require.main === module');
    assert.ok(serverSrc.includes('module.exports = app;'), 'server.js debe exportar app');
    assert.ok(serverSrc.includes('firebaseAdminBootstrap'), 'server.js debe usar firebaseAdminBootstrap');
    assert.ok(bootstrapSrc.includes('FIREBASE_SERVICE_ACCOUNT_JSON'), 'firebaseAdminBootstrap debe soportar credenciales Firebase Admin por variable de entorno');
});

test('9. Producción Render/Linux: CSP permite Bootstrap y Google Fonts, /favicon.ico y LogoSV.png resuelven con casing exacto', () => {
    // CSP permite cdn.jsdelivr.net en style-src, fonts.googleapis.com y fonts.gstatic.com
    const headers = {};
    httpSecurity.securityHeadersMiddleware(
        { secure: true, headers: {} },
        { setHeader(k, v) { headers[k] = v; } },
        () => {}
    );
    const csp = headers['Content-Security-Policy'];
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.match(csp, /style-src[^;]*https:\/\/cdn\.jsdelivr\.net/);
    assert.match(csp, /style-src[^;]*https:\/\/fonts\.googleapis\.com/);
    assert.match(csp, /font-src[^;]*https:\/\/fonts\.gstatic\.com/);
    assert.match(csp, /script-src[^;]*https:\/\/cdn\.jsdelivr\.net/);
    assert.match(csp, /connect-src[^;]*https:\/\/mindicador\.cl/);

    // indicadores.js conserva timeout y fallback de caché local ante fallo de red
    const indicadoresSrc = fs.readFileSync(path.join(LEGACY_DIR, 'js', 'modules', 'indicadores.js'), 'utf8');
    assert.ok(indicadoresSrc.includes('https://mindicador.cl/api'), 'indicadores.js debe consultar mindicador.cl/api');
    assert.ok(indicadoresSrc.includes('AbortController'), 'indicadores.js debe usar timeout con AbortController');
    assert.ok(indicadoresSrc.includes('sv_indicadores_cache_v1'), 'indicadores.js debe mantener respaldo en caché local');

    // /favicon.ico, /img/LogoSV.png y /img/logoSV.png resuelven al archivo físico real (LogoSV.png)
    for (const reqUrl of ['/favicon.ico', '/img/LogoSV.png', '/img/logoSV.png']) {
        const res = httpSecurity.resolveAllowedStaticAsset(reqUrl, LEGACY_DIR);
        assert.equal(res.allowed, true, `Debe permitir ${reqUrl}`);
        assert.equal(res.relativePath, 'img/LogoSV.png');
        assert.equal(fs.existsSync(res.absolutePath), true, `Archivo físico debe existir para ${reqUrl}`);
    }

    // Render CORS incluye RENDER_EXTERNAL_URL automáticamente sin abrir wildcard
    const renderOrigins = httpSecurity.parseAllowedOrigins({
        NODE_ENV: 'production',
        RENDER: 'true',
        RENDER_EXTERNAL_URL: 'https://sv-contabilidades.onrender.com'
    });
    assert.deepEqual(renderOrigins, ['https://sv-contabilidades.onrender.com']);

    // Todos los HTML declaran favicon válido y index.html usa casing exacto img/LogoSV.png
    for (const htmlFile of ['index.html', 'login.html', 'admin.html', 'cliente.html', 'onboarding.html']) {
        const content = fs.readFileSync(path.join(LEGACY_DIR, htmlFile), 'utf8');
        assert.ok(
            content.includes('href="/img/LogoSV.png"'),
            `${htmlFile} debe declarar <link rel="icon" href="/img/LogoSV.png">`
        );
    }
    const indexHtml = fs.readFileSync(path.join(LEGACY_DIR, 'index.html'), 'utf8');
    assert.equal(indexHtml.includes('img/logoSV.png'), false, 'index.html no debe contener img/logoSV.png en minúscula');
    assert.ok(indexHtml.includes('img/LogoSV.png'), 'index.html debe referenciar img/LogoSV.png');
});
