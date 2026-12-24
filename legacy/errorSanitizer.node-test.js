const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const sanitizer = require('./js/errorSanitizer.js');

const FORBIDDEN_UI_PATTERN = /firebase|auth\/[a-z0-9-]+|\btoken\b|credential|\bjwt\b|bearer\s+/i;

test('Traduce códigos Firebase auth/* a mensajes neutros en español sin fugas', () => {
    const cases = [
        { code: 'auth/user-token-expired', message: 'Firebase: Error (auth/user-token-expired).' },
        { code: 'auth/id-token-expired', message: 'Firebase ID token has expired. Get a fresh ID token.' },
        { code: 'auth/id-token-revoked', message: 'Firebase ID token has been revoked.' },
        { code: 'auth/network-request-failed', message: 'Firebase: A network error (such as timeout) has occurred. (auth/network-request-failed).' },
        { code: 'auth/invalid-credential', message: 'Firebase: Error (auth/invalid-credential).' },
        { code: 'auth/wrong-password', message: 'Firebase: The password is invalid (auth/wrong-password).' },
        { code: 'auth/user-not-found', message: 'Firebase: There is no user record (auth/user-not-found).' },
        { code: 'auth/user-disabled', message: 'Firebase: The user account has been disabled (auth/user-disabled).' },
        { code: 'auth/too-many-requests', message: 'Firebase: Access temporarily disabled (auth/too-many-requests).' },
        { code: 'auth/unauthorized-domain', message: 'Firebase: This domain is not authorized (auth/unauthorized-domain).' }
    ];

    for (const err of cases) {
        const msg = sanitizer.sanitizeErrorMessage(err);
        assert.ok(msg.length >= 10, `Mensaje demasiado corto para ${err.code}: ${msg}`);
        assert.equal(FORBIDDEN_UI_PATTERN.test(msg), false, `Fuga sensible detectada para ${err.code}: ${msg}`);
    }
});

test('Reemplaza cualquier cadena con Firebase:, token, credential, JWT o stack por mensaje seguro', () => {
    const rawInputs = [
        'Firebase: Error (auth/user-token-expired).',
        'No token provided',
        'Token inválido o expirado.',
        'Unauthorized: No client found for this token',
        'Invalid credential provided to identitytoolkit',
        'Error validating Bearer eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTYifQ.signature',
        'TypeError: Cannot read properties of undefined\n    at loadFlujoCaja (cliente.js:1516:22)'
    ];

    for (const raw of rawInputs) {
        const msg = sanitizer.sanitizeErrorMessage(raw, 'No se pudo cargar la información.');
        assert.equal(FORBIDDEN_UI_PATTERN.test(msg), false, `Fuga sensible detectada para "${raw}": "${msg}"`);
        assert.equal(msg.includes('TypeError'), false);
    }

    // Mensajes de negocio limpios se preservan intactos
    const businessMsg = 'Período 2026-12 cerrado. Reabre el período con motivo de auditoría.';
    assert.equal(sanitizer.sanitizeErrorMessage(businessMsg), businessMsg);
});

test('Detecta expiración de sesión por código, mensaje o HTTP 401', () => {
    assert.equal(sanitizer.isSessionExpiredError({ code: 'auth/user-token-expired' }), true);
    assert.equal(sanitizer.isSessionExpiredError({ code: 'auth/id-token-expired' }), true);
    assert.equal(sanitizer.isSessionExpiredError('Firebase: Error (auth/user-token-expired).'), true);
    assert.equal(sanitizer.isSessionExpiredError('No token provided'), true);
    assert.equal(sanitizer.isSessionExpiredError('Cualquier texto', 401), true);
    assert.equal(sanitizer.isSessionExpiredError('No hay compras registradas', 200), false);
});

test('sanitizeForLog redacta tokens Bearer, JWTs y secretos', () => {
    const raw = new Error('Auth failed with Bearer abc.def.ghi and token=secret123 jwt eyJhbGciOiJIUzI1NiJ9.eyJ1aWQiOiIxMjMifQ.xyz987');
    raw.code = 'auth/id-token-expired';
    const logged = sanitizer.sanitizeForLog(raw);
    assert.equal(logged.includes('abc.def.ghi'), false);
    assert.equal(logged.includes('secret123'), false);
    assert.equal(logged.includes('eyJhbGciOiJIUzI1NiJ9'), false);
    assert.ok(logged.includes('[auth/id-token-expired]'));
});

test('handleExpiredSession limpia estado del tenant, cierra sesión local y evita bucles de reintento', () => {
    sanitizer.resetSessionExpiryGuard();

    let cleanerCalls = 0;
    let signOutCalls = 0;
    const removedKeys = [];
    const appendedNodes = [];

    const prevWindow = global.window;
    const prevDocument = global.document;
    const prevLocalStorage = global.localStorage;
    const prevSessionStorage = global.sessionStorage;

    try {
        global.window = { __svSessionExpiredHandled: false, location: { replace() {} } };
        global.localStorage = {
            removeItem(key) { removedKeys.push(key); }
        };
        global.sessionStorage = { clear() {} };
        global.document = {
            getElementById(id) {
                return appendedNodes.find(n => n.id === id) || null;
            },
            createElement(tag) {
                return {
                    tag,
                    id: '',
                    style: {},
                    children: [],
                    setAttribute() {},
                    addEventListener() {},
                    appendChild(child) { this.children.push(child); },
                    remove() {}
                };
            },
            body: {
                appendChild(node) { appendedNodes.push(node); }
            }
        };

        const mockAuth = {
            signOut() {
                signOutCalls += 1;
                return Promise.resolve();
            }
        };

        sanitizer.registerTenantStateCleaner(() => { cleanerCalls += 1; });

        const first = sanitizer.handleExpiredSession({
            error: { code: 'auth/user-token-expired', message: 'Firebase: Error (auth/user-token-expired).' },
            auth: mockAuth,
            loginUrl: './login.html'
        });

        assert.equal(first.handled, true);
        assert.equal(first.alreadyHandled, false);
        assert.equal(FORBIDDEN_UI_PATTERN.test(first.message), false);
        assert.equal(cleanerCalls, 1);
        assert.equal(signOutCalls, 1);
        assert.ok(removedKeys.includes('rutCliente'));
        assert.ok(removedKeys.includes('sv_admin_session'));
        assert.equal(appendedNodes.length, 1);
        assert.equal(appendedNodes[0].id, 'svSessionExpiredOverlay');

        // Segunda llamada simultánea (ej. varias tablas fallando a la vez) NO debe repetir signOut ni duplicar modal
        const second = sanitizer.handleExpiredSession({
            error: { code: 'auth/id-token-expired' },
            auth: mockAuth,
            loginUrl: './login.html'
        });
        assert.equal(second.alreadyHandled, true);
        assert.equal(cleanerCalls, 1);
        assert.equal(signOutCalls, 1);
        assert.equal(appendedNodes.length, 1);
    } finally {
        sanitizer.resetSessionExpiryGuard();
        global.window = prevWindow;
        global.document = prevDocument;
        global.localStorage = prevLocalStorage;
        global.sessionStorage = prevSessionStorage;
    }
});

test('Auditoría estática: portales y backend no renderizan errores crudos ni tokens', () => {
    const read = (rel) => fs.readFileSync(path.join(__dirname, rel), 'utf8');

    const clienteHtml = read('cliente.html');
    const adminHtml = read('admin.html');
    const loginHtml = read('login.html');
    const clienteJs = read('js/cliente.js');
    const adminJs = read('js/admin.js');
    const serverJs = read('server.js');

    // 1. Todos los portales cargan errorSanitizer.js
    assert.ok(clienteHtml.includes('./js/errorSanitizer.js'), 'cliente.html debe cargar errorSanitizer.js');
    assert.ok(adminHtml.includes('./js/errorSanitizer.js'), 'admin.html debe cargar errorSanitizer.js');
    assert.ok(loginHtml.includes('./js/errorSanitizer.js'), 'login.html debe cargar errorSanitizer.js');

    // 2. Sin renders directos de error.message / e.message / err.message en cliente.js, admin.js y login.html
    assert.equal(/showClientTableMessage\([^)]*error\.message/.test(clienteJs), false, 'cliente.js no debe renderizar error.message en tablas');
    assert.equal(/textContent\s*=\s*error\.message/.test(clienteJs), false, 'cliente.js no debe asignar error.message directo al DOM');
    assert.equal(/alert\([^)]*\b(e|err|error)\.message/.test(adminJs), false, 'admin.js no debe alertar e.message/error.message crudo');
    assert.equal(/showError\(\s*error\.message/.test(loginHtml), false, 'login.html no debe pasar error.message crudo a showError');

    // 3. Sin respuestas crudas de token en server.js
    assert.equal(serverJs.includes("'No token provided'"), false, 'server.js no debe responder "No token provided"');
    assert.equal(serverJs.includes("'Token inválido o expirado.'"), false, 'server.js no debe responder "Token inválido o expirado."');
    assert.ok(serverJs.includes('errorSanitizer.sanitizeErrorMessage'), 'server.js debe usar errorSanitizer.sanitizeErrorMessage');
    assert.ok(serverJs.includes('app.use((err, req, res, next)'), 'server.js debe tener middleware global de errores');
});
