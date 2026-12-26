'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const http = require('node:http');
const express = require('express');

const mcpServer = require('./mcpServer.js');
const firebaseAdminBootstrap = require('./firebaseAdminBootstrap.js');
const accounting = require('./accountingDomain.js');
const errorSanitizer = require('./js/errorSanitizer.js');

function createMockFirestore(fixtures) {
    const makeSnap = (entries) => {
        const docs = entries.map(([id, data]) => ({
            id,
            exists: true,
            data: () => data
        }));
        return {
            docs,
            forEach(fn) { docs.forEach(fn); }
        };
    };

    return {
        collection(colPath) {
            const entries = Object.entries(fixtures[colPath] || {});
            return {
                async get() {
                    return makeSnap(entries);
                },
                where(field, op, value) {
                    const filtered = entries.filter(([, data]) => op === '==' && data && data[field] === value);
                    return {
                        async get() {
                            return makeSnap(filtered);
                        }
                    };
                },
                doc(docId) {
                    const data = fixtures[colPath] && fixtures[colPath][docId];
                    return {
                        async get() {
                            return {
                                id: docId,
                                exists: Boolean(data),
                                data: () => data
                            };
                        }
                    };
                }
            };
        }
    };
}

function sendHttpRequest(port, { path = '/mcp', method = 'POST', headers = {}, body = undefined, rawBody = undefined } = {}) {
    return new Promise((resolve, reject) => {
        const payload = rawBody !== undefined
            ? rawBody
            : (body === undefined ? null : JSON.stringify(body));

        const defaultHeaders = {};
        if (path === '/mcp') {
            defaultHeaders.Accept = 'application/json, text/event-stream';
        }
        if (payload !== null) {
            if (!headers['Content-Type'] && !headers['content-type']) {
                defaultHeaders['Content-Type'] = 'application/json';
            }
            defaultHeaders['Content-Length'] = Buffer.byteLength(payload);
        }

        const req = http.request(
            {
                host: '127.0.0.1',
                port,
                path,
                method,
                headers: {
                    ...defaultHeaders,
                    ...headers
                }
            },
            (res) => {
                let raw = '';
                res.setEncoding('utf8');
                res.on('data', (chunk) => { raw += chunk; });
                res.on('end', () => {
                    let json = null;
                    try { json = JSON.parse(raw); } catch (_) { /* noop */ }
                    resolve({ status: res.statusCode, headers: res.headers, raw, json });
                });
            }
        );
        req.on('error', reject);
        if (payload !== null) req.write(payload);
        req.end();
    });
}

function buildTestFixtures() {
    return {
        clientes: {
            '77.756.756-8': {
                rut: '77.756.756-8',
                razonSocial: 'DogFun SpA',
                regimen: 'PRO_PYME_GENERAL',
                estado: 'activo',
                giro: 'Veterinaria',
                email: 'contacto@dogfun.cl',
                tempPassword: 'SUPER_SECRET_PASSWORD_123!',
                refreshToken: '1//0g-secret-refresh-token',
                apiSecret: 'GOCSPX-top-secret'
            },
            '77.777.777-9': {
                rut: '77.777.777-9',
                razonSocial: 'Michisfun Ltda',
                regimen: 'SEGUNDA_CATEGORIA_HONORARIOS',
                estado: 'suspendido'
            }
        },
        'clientes/77.756.756-8/documentos': {
            doc001: {
                nombreArchivo: 'F29_2026_11.pdf',
                periodo: '2026-11',
                modulo: 'impuestos',
                categoria: 'f29',
                subcarpeta: 'f29',
                estado: 'clasificado',
                mimeType: 'application/pdf',
                tamanoBytes: 42100,
                storageProvider: 'google_drive',
                driveFileId: 'DRIVE_SECRET_FILE_ID_XYZ',
                storagePath: 'C:\\Users\\sebas\\secret\\uploads\\file.pdf',
                pdfBase64: 'JVBERi0xLjQK...',
                fechaSubida: '2026-12-02T14:00:00.000Z'
            }
        },
        documentosGlobales: {},
        'clientes/77.756.756-8/periodos': {
            '2026-11': { estado: 'DECLARADO' }
        },
        'clientes/77.756.756-8/impuestos': {
            '2026-11': {
                estado: 'DECLARADO',
                debitoFiscal: 190000,
                creditoFiscal: 95000,
                ppm: 12500,
                totalAPagar: 107500,
                remanenteProximoMes: 0
            }
        },
        'clientes/77.756.756-8/facturas': {
            f1: { periodo: '2026-11', tipoOperacion: 'VENTA', estado: 'emitida' },
            f2: { periodo: '2026-11', tipoOperacion: 'COMPRA', estado: 'registrada' },
            f3: { periodo: '2026-11', tipoOperacion: 'VENTA', estado: 'anulada' }
        },
        'clientes/77.756.756-8/honorarios': {
            h1: { periodo: '2026-11', estado: 'PAGADA' },
            h2: { periodo: '2026-11', estado: 'ANULADA' }
        }
    };
}

function createMcpTestApp(envOverrides = {}, verifyAdminBearer = null) {
    const mockDb = createMockFirestore(buildTestFixtures());
    const findClientByIdentifier = async (identifier) => {
        const norm = accounting.normalizeRut(identifier);
        const snap = await mockDb.collection('clientes').get();
        const found = snap.docs.find((d) =>
            d.id === identifier ||
            accounting.normalizeRut(d.id) === norm ||
            accounting.normalizeRut((d.data() || {}).rut) === norm
        );
        return found ? { id: found.id, data: found.data() } : null;
    };

    const app = express();
    app.use(express.json());
    mcpServer.mountMcpRoutes(app, {
        getDb: () => mockDb,
        findClientByIdentifier,
        driveStorageAdapter: { isEnabled: () => true },
        accounting,
        errorSanitizer,
        verifyAdminBearer: verifyAdminBearer || (async (authHeader) => {
            if (authHeader === 'Bearer admin-firebase-token') {
                return { ok: true, email: 'contador@sv.cl', uid: 'admin-uid-1' };
            }
            if (authHeader === 'Bearer client-firebase-token') {
                return { ok: false, status: 403, error: 'Solo el contador administrador puede autorizar.' };
            }
            return { ok: false, status: 401, error: 'Token Firebase inválido.' };
        }),
        env: envOverrides
    });

    return app;
}

test('1. verifyMcpBearerAuth falla cerrado y soporta OAuth 2.0 firmado + fallback opcional MCP_API_KEY', () => {
    const oauthEnv = {
        MCP_OAUTH_CLIENT_ID: 'gemini-sv-client',
        MCP_OAUTH_CLIENT_SECRET: 'super-secret-oauth-key-0123456789',
        MCP_OAUTH_REDIRECT_URI: 'https://gemini.google.com/oauth/callback'
    };

    // Sin nada configurado -> 401
    assert.equal(mcpServer.verifyMcpBearerAuth({ headers: { authorization: 'Bearer abc' } }, {}).ok, false);

    // Token OAuth válido
    const nowSec = Math.floor(Date.now() / 1000);
    const validOAuthToken = mcpServer.signOAuthToken({
        typ: 'mcp_access',
        iss: 'https://sv-contabilidades.onrender.com',
        aud: 'https://sv-contabilidades.onrender.com/mcp',
        sub: 'contador@sv.cl',
        client_id: oauthEnv.MCP_OAUTH_CLIENT_ID,
        scope: 'mcp:read',
        iat: nowSec,
        exp: nowSec + 300
    }, oauthEnv.MCP_OAUTH_CLIENT_SECRET);

    const okOAuth = mcpServer.verifyMcpBearerAuth(
        { headers: { authorization: `Bearer ${validOAuthToken}` } },
        oauthEnv,
        { nowSec }
    );
    assert.equal(okOAuth.ok, true);
    assert.equal(okOAuth.authType, 'oauth2');

    // Token OAuth expirado -> rechazado
    const expiredCheck = mcpServer.verifyMcpBearerAuth(
        { headers: { authorization: `Bearer ${validOAuthToken}` } },
        oauthEnv,
        { nowSec: nowSec + 600 }
    );
    assert.equal(expiredCheck.ok, false);

    // Token OAuth adulterado -> rechazado
    const tampered = `${validOAuthToken.slice(0, -4)}AAAA`;
    assert.equal(
        mcpServer.verifyMcpBearerAuth({ headers: { authorization: `Bearer ${tampered}` } }, oauthEnv, { nowSec }).ok,
        false
    );

    // Fallback opcional MCP_API_KEY para CLI/tests cuando está configurada
    const withFallbackEnv = { ...oauthEnv, MCP_API_KEY: 'cli-fallback-key-xyz' };
    const okApiKey = mcpServer.verifyMcpBearerAuth(
        { headers: { authorization: 'Bearer cli-fallback-key-xyz' } },
        withFallbackEnv
    );
    assert.equal(okApiKey.ok, true);
    assert.equal(okApiKey.authType, 'api_key');
    assert.equal(
        mcpServer.verifyMcpBearerAuth({ headers: { authorization: 'Bearer wrong-key' } }, withFallbackEnv).ok,
        false
    );
});

test('2. Discovery OAuth 2.0 (RFC 9728 / RFC 8414) y WWW-Authenticate en 401 de /mcp', async () => {
    const env = {
        RENDER_EXTERNAL_URL: 'https://sv-contabilidades.onrender.com',
        MCP_OAUTH_CLIENT_ID: 'gemini-sv-client',
        MCP_OAUTH_CLIENT_SECRET: 'super-secret-oauth-key-0123456789',
        MCP_OAUTH_REDIRECT_URI: 'https://gemini.google.com/oauth/callback'
    };
    const app = createMcpTestApp(env);
    const srv = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
        const { port } = srv.address();

        // /.well-known/oauth-protected-resource y /.well-known/oauth-protected-resource/mcp
        for (const metaPath of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
            const resp = await sendHttpRequest(port, { path: metaPath, method: 'GET' });
            assert.equal(resp.status, 200);
            assert.equal(resp.json.resource, 'https://sv-contabilidades.onrender.com/mcp');
            assert.deepEqual(resp.json.authorization_servers, ['https://sv-contabilidades.onrender.com']);
            assert.deepEqual(resp.json.bearer_methods_supported, ['header']);
            assert.deepEqual(resp.json.scopes_supported, ['mcp:read']);
        }

        // /.well-known/oauth-authorization-server
        const asResp = await sendHttpRequest(port, { path: '/.well-known/oauth-authorization-server', method: 'GET' });
        assert.equal(asResp.status, 200);
        assert.equal(asResp.json.issuer, 'https://sv-contabilidades.onrender.com');
        assert.equal(asResp.json.authorization_endpoint, 'https://sv-contabilidades.onrender.com/oauth/authorize');
        assert.equal(asResp.json.token_endpoint, 'https://sv-contabilidades.onrender.com/oauth/token');
        assert.deepEqual(asResp.json.code_challenge_methods_supported, ['S256']);
        assert.ok(asResp.json.grant_types_supported.includes('authorization_code'));
        assert.deepEqual(asResp.json.token_endpoint_auth_methods_supported, ['client_secret_post', 'client_secret_basic']);

        // 401 en /mcp incluye WWW-Authenticate con resource_metadata
        const unauth = await sendHttpRequest(port, {
            path: '/mcp',
            method: 'POST',
            body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
        });
        assert.equal(unauth.status, 401);
        assert.match(
            unauth.headers['www-authenticate'],
            /resource_metadata="https:\/\/sv-contabilidades\.onrender\.com\/\.well-known\/oauth-protected-resource\/mcp"/
        );
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});

test('3. Flujo completo OAuth 2.0 Authorization Code + PKCE S256 (client_secret_post y client_secret_basic) y acceso a /mcp', async () => {
    const clientId = 'gemini-sv-client';
    const clientSecret = 'super-secret-oauth-key-0123456789';
    const redirectUri = 'https://gemini.google.com/oauth/callback';
    const env = {
        RENDER_EXTERNAL_URL: 'https://sv-contabilidades.onrender.com',
        MCP_OAUTH_CLIENT_ID: clientId,
        MCP_OAUTH_CLIENT_SECRET: clientSecret,
        MCP_OAUTH_REDIRECT_URI: redirectUri,
        MCP_OAUTH_TOKEN_TTL_SEC: '900'
    };

    const app = createMcpTestApp(env);
    const srv = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
        const { port } = srv.address();
        const codeVerifier = crypto.randomBytes(32).toString('base64url');
        const codeChallenge = mcpServer.computePkceS256(codeVerifier);
        const state = 'state-opaque-123';

        // 3a. Validaciones estrictas en GET /oauth/authorize
        const badClient = await sendHttpRequest(port, {
            path: `/oauth/authorize?response_type=code&client_id=otro&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${codeChallenge}&code_challenge_method=S256`,
            method: 'GET'
        });
        assert.equal(badClient.status, 400);
        assert.equal(badClient.json.error, 'invalid_client');

        const badRedirect = await sendHttpRequest(port, {
            path: `/oauth/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent('https://evil.example/cb')}&code_challenge=${codeChallenge}&code_challenge_method=S256`,
            method: 'GET'
        });
        assert.equal(badRedirect.status, 400);
        assert.equal(badRedirect.json.error, 'invalid_redirect_uri');

        const badPkceMethod = await sendHttpRequest(port, {
            path: `/oauth/authorize?response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${codeChallenge}&code_challenge_method=plain`,
            method: 'GET'
        });
        assert.equal(badPkceMethod.status, 400);
        assert.equal(badPkceMethod.json.error, 'invalid_request');

        // 3b. Sin sesión admin -> renderiza pantalla HTML de consentimiento (no emite code)
        const consentQuery = `response_type=code&client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&code_challenge=${codeChallenge}&code_challenge_method=S256&state=${state}&scope=mcp:read`;
        const consentPage = await sendHttpRequest(port, {
            path: `/oauth/authorize?${consentQuery}`,
            method: 'GET'
        });
        assert.equal(consentPage.status, 200);
        assert.match(consentPage.headers['content-type'], /text\/html/);
        assert.ok(consentPage.raw.includes('/oauth/authorize/approve'));

        // 3c. Usuario no-admin rechazado con 403 en gate de aprobación
        const nonAdmin = await sendHttpRequest(port, {
            path: `/oauth/authorize?${consentQuery}`,
            method: 'GET',
            headers: { Authorization: 'Bearer client-firebase-token' }
        });
        assert.equal(nonAdmin.status, 403);

        // 3d. Admin autenticado recibe 302 con authorization code
        const authzResp = await sendHttpRequest(port, {
            path: `/oauth/authorize?${consentQuery}`,
            method: 'GET',
            headers: { Authorization: 'Bearer admin-firebase-token' }
        });
        assert.equal(authzResp.status, 302);
        const redirectLocation = new URL(authzResp.headers.location);
        assert.equal(`${redirectLocation.origin}${redirectLocation.pathname}`, redirectUri);
        assert.equal(redirectLocation.searchParams.get('state'), state);
        const code1 = redirectLocation.searchParams.get('code');
        assert.ok(code1 && code1.length >= 20);

        // 3e. POST /oauth/token con secreto incorrecto -> 401 invalid_client
        const badSecretToken = await sendHttpRequest(port, {
            path: '/oauth/token',
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            rawBody: new URLSearchParams({
                grant_type: 'authorization_code',
                client_id: clientId,
                client_secret: 'wrong-secret',
                code: code1,
                redirect_uri: redirectUri,
                code_verifier: codeVerifier
            }).toString()
        });
        assert.equal(badSecretToken.status, 401);
        assert.equal(badSecretToken.json.error, 'invalid_client');

        // 3f. POST /oauth/token con client_secret_post y PKCE S256 válido -> 200 con access_token corto
        const tokenResp = await sendHttpRequest(port, {
            path: '/oauth/token',
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            rawBody: new URLSearchParams({
                grant_type: 'authorization_code',
                client_id: clientId,
                client_secret: clientSecret,
                code: code1,
                redirect_uri: redirectUri,
                code_verifier: codeVerifier
            }).toString()
        });
        assert.equal(tokenResp.status, 200);
        assert.equal(tokenResp.json.token_type, 'Bearer');
        assert.equal(tokenResp.json.expires_in, 900);
        assert.equal(tokenResp.json.scope, 'mcp:read');
        assert.ok(tokenResp.json.access_token);
        assert.ok(tokenResp.json.refresh_token);

        // 3g. Reutilizar el mismo authorization code falla (un solo uso)
        const replayResp = await sendHttpRequest(port, {
            path: '/oauth/token',
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            rawBody: new URLSearchParams({
                grant_type: 'authorization_code',
                client_id: clientId,
                client_secret: clientSecret,
                code: code1,
                redirect_uri: redirectUri,
                code_verifier: codeVerifier
            }).toString()
        });
        assert.equal(replayResp.status, 400);
        assert.equal(replayResp.json.error, 'invalid_grant');

        // 3h. Flujo POST /oauth/authorize/approve + client_secret_basic + PKCE inválido -> 400 invalid_grant
        const verifier2 = crypto.randomBytes(32).toString('base64url');
        const challenge2 = mcpServer.computePkceS256(verifier2);
        const approveResp = await sendHttpRequest(port, {
            path: '/oauth/authorize/approve',
            method: 'POST',
            headers: { Authorization: 'Bearer admin-firebase-token' },
            body: {
                response_type: 'code',
                client_id: clientId,
                redirect_uri: redirectUri,
                code_challenge: challenge2,
                code_challenge_method: 'S256',
                state: 'st-2',
                scope: 'mcp:read'
            }
        });
        assert.equal(approveResp.status, 200);
        const code2 = new URL(approveResp.json.redirectUrl).searchParams.get('code');
        const basicAuth = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;

        const wrongPkceResp = await sendHttpRequest(port, {
            path: '/oauth/token',
            method: 'POST',
            headers: {
                Authorization: basicAuth,
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            rawBody: new URLSearchParams({
                grant_type: 'authorization_code',
                code: code2,
                redirect_uri: redirectUri,
                code_verifier: crypto.randomBytes(32).toString('base64url')
            }).toString()
        });
        assert.equal(wrongPkceResp.status, 400);
        assert.equal(wrongPkceResp.json.error, 'invalid_grant');

        // 3i. client_secret_basic con refresh_token válido emite nuevo access_token
        const refreshResp = await sendHttpRequest(port, {
            path: '/oauth/token',
            method: 'POST',
            headers: {
                Authorization: basicAuth,
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            rawBody: new URLSearchParams({
                grant_type: 'refresh_token',
                refresh_token: tokenResp.json.refresh_token
            }).toString()
        });
        assert.equal(refreshResp.status, 200);
        assert.ok(refreshResp.json.access_token);

        // 3j. Llamadas MCP con access_token OAuth válido -> initialize, tools/list y 3 tools sin fugas
        const oauthAccessToken = refreshResp.json.access_token;

        const initResp = await sendHttpRequest(port, {
            path: '/mcp',
            headers: { Authorization: `Bearer ${oauthAccessToken}` },
            body: {
                jsonrpc: '2.0',
                id: 1,
                method: 'initialize',
                params: {
                    protocolVersion: '2025-03-26',
                    capabilities: {},
                    clientInfo: { name: 'gemini-remote', version: '1.0.0' }
                }
            }
        });
        assert.equal(initResp.status, 200);
        assert.equal(initResp.json.result.serverInfo.name, 'sv-contabilidades-mcp');

        const listResp = await sendHttpRequest(port, {
            path: '/mcp',
            headers: { Authorization: `Bearer ${oauthAccessToken}` },
            body: { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }
        });
        assert.equal(listResp.status, 200);
        const tools = listResp.json.result.tools;
        assert.deepEqual(
            tools.map((t) => t.name).sort(),
            ['buscar_clientes', 'listar_documentos_cliente', 'resumen_tributario_cliente']
        );
        for (const t of tools) {
            assert.equal(t.annotations.readOnlyHint, true);
            assert.equal(t.annotations.destructiveHint, false);
        }

        const searchResp = await sendHttpRequest(port, {
            path: '/mcp',
            headers: { Authorization: `Bearer ${oauthAccessToken}` },
            body: {
                jsonrpc: '2.0',
                id: 3,
                method: 'tools/call',
                params: { name: 'buscar_clientes', arguments: { query: '777567568' } }
            }
        });
        assert.equal(searchResp.status, 200);
        const searchText = searchResp.json.result.content[0].text;
        assert.equal(/SUPER_SECRET_PASSWORD|1\/\/0g|GOCSPX-|refreshToken|tempPassword/i.test(searchText), false);
        assert.equal(JSON.parse(searchText).clientes[0].razonSocial, 'DogFun SpA');

        const docsResp = await sendHttpRequest(port, {
            path: '/mcp',
            headers: { Authorization: `Bearer ${oauthAccessToken}` },
            body: {
                jsonrpc: '2.0',
                id: 4,
                method: 'tools/call',
                params: {
                    name: 'listar_documentos_cliente',
                    arguments: { cliente: '77.756.756-8', periodo: '2026-11', categoria: 'f29' }
                }
            }
        });
        assert.equal(docsResp.status, 200);
        const docsText = docsResp.json.result.content[0].text;
        assert.equal(/DRIVE_SECRET_FILE_ID|JVBERi0|C:\\Users\\/i.test(docsText), false);
        assert.equal(JSON.parse(docsText).documentos[0].nombreArchivo, 'F29_2026_11.pdf');

        const summaryResp = await sendHttpRequest(port, {
            path: '/mcp',
            headers: { Authorization: `Bearer ${oauthAccessToken}` },
            body: {
                jsonrpc: '2.0',
                id: 5,
                method: 'tools/call',
                params: {
                    name: 'resumen_tributario_cliente',
                    arguments: { cliente: '77.756.756-8', periodo: '2026-11' }
                }
            }
        });
        assert.equal(summaryResp.status, 200);
        const summaryData = JSON.parse(summaryResp.json.result.content[0].text);
        assert.equal(summaryData.estadoPeriodo, 'DECLARADO');
        assert.equal(summaryData.f29.totalAPagar, 107500);

        // 3k. Token OAuth adulterado en /mcp -> 401 con resource_metadata y error="invalid_token"
        const badMcp = await sendHttpRequest(port, {
            path: '/mcp',
            headers: { Authorization: `Bearer ${oauthAccessToken}x` },
            body: { jsonrpc: '2.0', id: 6, method: 'tools/list', params: {} }
        });
        assert.equal(badMcp.status, 401);
        assert.match(badMcp.headers['www-authenticate'], /resource_metadata=/);
        assert.match(badMcp.headers['www-authenticate'], /error="invalid_token"/);

        // 3l. GET /mcp con token OAuth válido -> 405 stateless
        const getMcp = await sendHttpRequest(port, {
            path: '/mcp',
            method: 'GET',
            headers: { Authorization: `Bearer ${oauthAccessToken}` }
        });
        assert.equal(getMcp.status, 405);
        assert.equal(getMcp.headers.allow, 'POST');
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});

test('4. Integración en legacy/server.js: endpoints /.well-known/* responden 200 y /mcp responde 401 con resource_metadata antes del middleware estático', async () => {
    const serverApp = require('./server.js');
    const srv = await new Promise((resolve) => {
        const s = serverApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
        const { port } = srv.address();

        const prm = await sendHttpRequest(port, { path: '/.well-known/oauth-protected-resource', method: 'GET' });
        assert.equal(prm.status, 200);
        assert.ok(prm.json.resource.endsWith('/mcp'));

        const prmMcp = await sendHttpRequest(port, { path: '/.well-known/oauth-protected-resource/mcp', method: 'GET' });
        assert.equal(prmMcp.status, 200);
        assert.ok(prmMcp.json.resource.endsWith('/mcp'));

        const asMeta = await sendHttpRequest(port, { path: '/.well-known/oauth-authorization-server', method: 'GET' });
        assert.equal(asMeta.status, 200);
        assert.deepEqual(asMeta.json.code_challenge_methods_supported, ['S256']);

        const unauthPost = await sendHttpRequest(port, {
            path: '/mcp',
            method: 'POST',
            body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
        });
        assert.equal(unauthPost.status, 401);
        assert.match(unauthPost.headers['www-authenticate'], /resource_metadata=".*\/\.well-known\/oauth-protected-resource\/mcp"/);
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});

test('5. firebaseAdminBootstrap soporta inicialización compartida/perezosa por env vars (JSON, comillas, saltos literales, base64, trío y archivo) sin filtrar secretos en logs', () => {
    const fs = require('node:fs');
    const os = require('node:os');
    const path = require('node:path');

    const sampleSa = {
        type: 'service_account',
        project_id: 'sv-test-project',
        client_email: 'firebase-adminsdk@sv-test-project.iam.gserviceaccount.com',
        private_key: '-----BEGIN PRIVATE KEY-----\nMIIEvTESTKEYLINE1\nMIIEvTESTKEYLINE2\n-----END PRIVATE KEY-----\n'
    };

    // 5a. JSON envuelto en comillas simples y con saltos de línea literales en private_key (común al pegar en Render)
    const rawWithLiteralNewlines = `'{"type":"service_account","project_id":"sv-test-project","client_email":"firebase-adminsdk@sv-test-project.iam.gserviceaccount.com","private_key":"-----BEGIN PRIVATE KEY-----\nMIIEvTESTKEYLINE1\n-----END PRIVATE KEY-----\n"}'`;
    const fromLiteral = firebaseAdminBootstrap.resolveFirebaseServiceAccount(
        { FIREBASE_SERVICE_ACCOUNT_JSON: rawWithLiteralNewlines },
        null
    );
    assert.equal(fromLiteral.ok, true);
    assert.equal(fromLiteral.source, 'FIREBASE_SERVICE_ACCOUNT_JSON');
    assert.equal(fromLiteral.serviceAccount.project_id, 'sv-test-project');

    // 5b. Base64
    const b64 = Buffer.from(JSON.stringify(sampleSa), 'utf8').toString('base64');
    const fromB64 = firebaseAdminBootstrap.resolveFirebaseServiceAccount(
        { FIREBASE_SERVICE_ACCOUNT_BASE64: b64 },
        null
    );
    assert.equal(fromB64.ok, true);
    assert.equal(fromB64.source, 'FIREBASE_SERVICE_ACCOUNT_BASE64');

    // 5c. Trío individual con comillas y \\n
    const fromTrio = firebaseAdminBootstrap.resolveFirebaseServiceAccount({
        FIREBASE_PROJECT_ID: '"sv-test-project"',
        FIREBASE_CLIENT_EMAIL: '"firebase-adminsdk@sv-test-project.iam.gserviceaccount.com"',
        FIREBASE_PRIVATE_KEY: '"-----BEGIN PRIVATE KEY-----\\nMIIEvTEST\\n-----END PRIVATE KEY-----\\n"'
    }, null);
    assert.equal(fromTrio.ok, true);
    assert.equal(fromTrio.source, 'FIREBASE_INDIVIDUAL_VARS');
    assert.ok(fromTrio.serviceAccount.private_key.includes('\nMIIEvTEST\n'));

    // 5d. GOOGLE_APPLICATION_CREDENTIALS apuntando a archivo JSON temporal
    const tmpFile = path.join(os.tmpdir(), `sv-test-sa-${Date.now()}.json`);
    fs.writeFileSync(tmpFile, JSON.stringify(sampleSa), 'utf8');
    try {
        const fromGac = firebaseAdminBootstrap.resolveFirebaseServiceAccount(
            { GOOGLE_APPLICATION_CREDENTIALS: tmpFile },
            null
        );
        assert.equal(fromGac.ok, true);
        assert.equal(fromGac.source, 'GOOGLE_APPLICATION_CREDENTIALS');
    } finally {
        fs.rmSync(tmpFile, { force: true });
    }

    // 5e. Inicialización perezosa: primero sin credenciales (log sin secretos), luego con credenciales
    const logs = [];
    const fakeLogger = {
        log: (m) => logs.push(String(m)),
        warn: (m) => logs.push(String(m)),
        error: (m) => logs.push(String(m))
    };
    const fakeAdmin = {
        apps: [],
        cert: (sa) => ({ _sa: sa }),
        initializeApp(cfg) {
            this.apps.push(cfg);
        }
    };
    const mutableEnv = {};
    const mgr = firebaseAdminBootstrap.createFirebaseAdminManager({
        admin: fakeAdmin,
        getFirestore: () => ({ _firestore: true }),
        env: mutableEnv,
        baseDir: null,
        errorSanitizer,
        logger: fakeLogger
    });

    const first = mgr.ensureInitialized();
    assert.equal(first.ready, false);
    assert.equal(first.reason, 'missing_credentials');

    // Al cargar credencial en env, ensureInitialized() inicializa perezosamente sin reiniciar proceso
    mutableEnv.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify(sampleSa);
    const second = mgr.ensureInitialized();
    assert.equal(second.ready, true);
    assert.equal(second.source, 'FIREBASE_SERVICE_ACCOUNT_JSON');
    assert.deepEqual(mgr.getDb(), { _firestore: true });

    // 5f. Compatibilidad firebase-admin v14 modular (admin.apps === undefined, solo getApps()/getApp())
    // Llamar ensureInitialized() múltiples veces jamás debe re-invocar initializeApp() ni devolver ready:false
    let initCalls = 0;
    const modularApps = [];
    const modularAdmin = {
        // Sin propiedad `.apps` (comportamiento real de firebase-admin@14.7.0)
        cert: (sa) => ({ _sa: sa }),
        getApps: () => modularApps,
        getApp: () => {
            if (!modularApps.length) throw Object.assign(new Error('no app'), { code: 'app/no-app' });
            return modularApps[0];
        },
        initializeApp(cfg) {
            initCalls += 1;
            if (modularApps.length > 0) {
                throw Object.assign(new Error('The default Firebase app already exists.'), { code: 'app/duplicate-app' });
            }
            const created = { name: '[DEFAULT]', options: cfg };
            modularApps.push(created);
            return created;
        }
    };
    const modularMgr = firebaseAdminBootstrap.createFirebaseAdminManager({
        admin: modularAdmin,
        getFirestore: (appArg) => ({ _firestoreFor: appArg && appArg.name }),
        getAuth: (appArg) => ({
            _authFor: appArg && appArg.name,
            verifyIdToken: async () => ({ email: 'admin@sv.cl' })
        }),
        env: { FIREBASE_SERVICE_ACCOUNT_JSON: JSON.stringify(sampleSa) },
        baseDir: null,
        errorSanitizer,
        logger: fakeLogger
    });

    const m1 = modularMgr.ensureInitialized();
    const m2 = modularMgr.ensureInitialized();
    assert.equal(m1.ready, true);
    assert.equal(m2.ready, true);
    assert.equal(initCalls, 1, 'initializeApp debe invocarse una sola vez en firebase-admin v14');
    assert.equal(m2.app.name, '[DEFAULT]');
    assert.equal(m2.auth._authFor, '[DEFAULT]');
    assert.equal(m2.db._firestoreFor, '[DEFAULT]');

    // Los logs jamás deben contener la llave privada ni el correo de la cuenta de servicio
    const allLogs = logs.join('\n');
    assert.equal(/BEGIN PRIVATE KEY|MIIEvTESTKEYLINE1|firebase-adminsdk@/i.test(allLogs), false);
});
