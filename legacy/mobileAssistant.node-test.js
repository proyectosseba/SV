'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const mobileAssistant = require('./mobileAssistant.js');
const errorSanitizer = require('./js/errorSanitizer.js');

function sendPostJson(port, reqPath, body, headers = {}) {
    return new Promise((resolve, reject) => {
        const payload = JSON.stringify(body);
        const req = http.request(
            {
                host: '127.0.0.1',
                port,
                path: reqPath,
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(payload),
                    ...headers
                }
            },
            (res) => {
                let raw = '';
                res.setEncoding('utf8');
                res.on('data', (c) => { raw += c; });
                res.on('end', () => {
                    let json = null;
                    try { json = JSON.parse(raw); } catch (_) { /* noop */ }
                    resolve({ status: res.statusCode, headers: res.headers, raw, json });
                });
            }
        );
        req.on('error', reject);
        req.write(payload);
        req.end();
    });
}

test('1. Sesión válida -> 200 { reply, source: REMOTE_MODEL }, deriva RUT del servidor, acota historial y cierra con SV Contabilidades', async () => {
    let capturedCall = null;
    const llmGenerate = async (params) => {
        capturedCall = params;
        return 'El F29 se declara habitualmente hasta el día 12 o 20 del mes siguiente según modalidad de facturación electrónica.';
    };

    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
        if (req.headers.authorization !== 'Bearer valid-session-token') {
            return res.status(401).json({ success: false, code: 'SESSION_REQUIRED', error: 'Debes iniciar sesión.' });
        }
        req.authUser = { uid: 'uid-client-1', email: 'cliente@dogfun.cl' };
        req.isAdmin = false;
        req.clientId = '77.756.756-8';
        req.clientData = {
            rut: '77.756.756-8',
            razonSocial: 'DogFun SpA',
            regimenTributario: 'PRO_PYME_GENERAL',
            estado: 'activo'
        };
        return next();
    });
    app.post('/api/mobile/assistant/chat', async (req, res) => {
        const out = await mobileAssistant.handleMobileAssistantChat({
            authUser: req.authUser,
            isAdmin: req.isAdmin,
            clientId: req.clientId,
            clientData: req.clientData,
            body: req.body,
            llmGenerate,
            errorSanitizer,
            logger: { warn() {} }
        });
        return res.status(out.status).json(out.body);
    });

    const srv = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
        const { port } = srv.address();

        // 12 turnos enviados -> debe acotar a últimos 8 turnos e ignorar rut/clienteId inyectado en el body
        const manyMessages = [];
        for (let i = 1; i <= 6; i += 1) {
            manyMessages.push({ role: 'user', content: `Pregunta previa ${i}` });
            manyMessages.push({ role: 'assistant', content: `Respuesta previa ${i}` });
        }
        manyMessages.push({ role: 'user', content: '¿Cuándo vence el F29 de este mes?' });

        const resp = await sendPostJson(
            port,
            '/api/mobile/assistant/chat',
            {
                clienteId: '99.999.999-9',
                rut: '99.999.999-9',
                sessionGeneration: 3,
                snapshotSummary: {
                    rut: '99.999.999-9',
                    clienteId: '99.999.999-9',
                    estadoOperativo: 'activo',
                    periodoActivo: '2026-12',
                    driveFileId: 'SECRET_DRIVE_ID_SHOULD_BE_STRIPPED',
                    token: 'ya29.SECRET_TOKEN'
                },
                messages: manyMessages
            },
            { Authorization: 'Bearer valid-session-token' }
        );

        assert.equal(resp.status, 200);
        assert.equal(resp.json.source, 'REMOTE_MODEL');
        assert.match(resp.json.reply, /F29/);
        assert.match(resp.json.reply, /SV Contabilidades/i);

        // Verifica que el tenant vino exclusivamente del servidor y no del body
        assert.equal(capturedCall.verifiedTenant.clienteId, '77.756.756-8');
        assert.ok(capturedCall.contextBlock.includes('77.756.756-8'));
        assert.equal(capturedCall.contextBlock.includes('99.999.999-9'), false);
        assert.equal(/SECRET_DRIVE_ID|ya29\.SECRET_TOKEN/.test(capturedCall.contextBlock), false);
        // Historial previo acotado (<= 7 turnos previos + 1 último mensaje = máx 8 turnos)
        assert.ok(capturedCall.history.length <= 7);
        assert.equal(capturedCall.latestUserMessage, '¿Cuándo vence el F29 de este mes?');
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});

test('2. Fallo del proveedor LLM, timeout y falta de configuración devuelven error controlado sin stack traces ni secretos', async () => {
    const authUser = { uid: 'uid-client-1' };
    const clientData = { rut: '77.756.756-8', razonSocial: 'DogFun SpA', estado: 'activo' };
    const validBody = { messages: [{ role: 'user', content: '¿Qué es el PPM?' }] };
    const logs = [];
    const silentLogger = { warn: (m) => logs.push(String(m)) };

    // 2a. Falta GEMINI_API_KEY -> 503 ASSISTANT_NOT_CONFIGURED
    const noKey = await mobileAssistant.handleMobileAssistantChat({
        authUser,
        clientId: '77.756.756-8',
        clientData,
        body: validBody,
        env: { GEMINI_API_KEY: '' },
        googleGenerativeAIClass: class {},
        errorSanitizer,
        logger: silentLogger
    });
    assert.equal(noKey.status, 503);
    assert.equal(noKey.body.code, 'ASSISTANT_NOT_CONFIGURED');

    // 2b. Error genérico del proveedor con secreto/stack -> 502 controlado sin filtrar clave ni stack
    const upstreamFail = await mobileAssistant.handleMobileAssistantChat({
        authUser,
        clientId: '77.756.756-8',
        clientData,
        body: validBody,
        llmGenerate: async () => {
            throw new Error('Upstream 500 with key=AIzaSySuperSecretKey12345 at /opt/app/internal.js:42');
        },
        errorSanitizer,
        logger: silentLogger
    });
    assert.equal(upstreamFail.status, 502);
    assert.equal(upstreamFail.body.code, 'ASSISTANT_UPSTREAM_ERROR');
    assert.equal(/AIzaSy|internal\.js|stack/i.test(JSON.stringify(upstreamFail.body)), false);

    // 2c. Cuota 429 del proveedor -> 503 ASSISTANT_RATE_LIMITED
    const rateLimited = await mobileAssistant.handleMobileAssistantChat({
        authUser,
        clientId: '77.756.756-8',
        clientData,
        body: validBody,
        llmGenerate: async () => {
            throw new Error('429 RESOURCE_EXHAUSTED quota exceeded');
        },
        errorSanitizer,
        logger: silentLogger
    });
    assert.equal(rateLimited.status, 503);
    assert.equal(rateLimited.body.code, 'ASSISTANT_RATE_LIMITED');

    // 2d. Timeout -> 504 ASSISTANT_TIMEOUT
    const timedOut = await mobileAssistant.handleMobileAssistantChat({
        authUser,
        clientId: '77.756.756-8',
        clientData,
        body: validBody,
        env: { MOBILE_ASSISTANT_TIMEOUT_MS: '1000' },
        llmGenerate: () => new Promise(() => {}),
        errorSanitizer,
        logger: silentLogger
    });
    assert.equal(timedOut.status, 504);
    assert.equal(timedOut.body.code, 'ASSISTANT_TIMEOUT');

    // 2e. Payload sin mensajes -> 400 INVALID_MESSAGES
    const badBody = await mobileAssistant.handleMobileAssistantChat({
        authUser,
        clientId: '77.756.756-8',
        clientData,
        body: { messages: [] },
        llmGenerate: async () => 'no debería ejecutarse'
    });
    assert.equal(badBody.status, 400);
    assert.equal(badBody.body.code, 'INVALID_MESSAGES');
});

test('3. Cuenta suspendida omite snapshot operativo y endpoint real en legacy/server.js responde 401 sin sesión manteniendo /mcp intacto', async () => {
    const suspendedBlock = mobileAssistant.buildVerifiedContextBlock({
        isAdmin: false,
        clientId: '77.777.777-9',
        clientData: { rut: '77.777.777-9', razonSocial: 'Michisfun Ltda', estado: 'suspendido', regimenTributario: 'PRO_PYME_GENERAL' },
        snapshotSummary: '{"saldoPendiente": 999999}'
    });
    assert.ok(suspendedBlock.includes('Cuenta suspendida'));
    assert.equal(suspendedBlock.includes('999999'), false);

    const serverApp = require('./server.js');
    const srv = await new Promise((resolve) => {
        const s = serverApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
        const { port } = srv.address();

        // Sin sesión -> 401 SESSION_REQUIRED
        const unauth = await sendPostJson(port, '/api/mobile/assistant/chat', {
            messages: [{ role: 'user', content: 'Hola' }]
        });
        assert.equal(unauth.status, 401);
        assert.equal(unauth.json.code, 'SESSION_REQUIRED');

        // /mcp intacto -> 401 con resource_metadata
        const mcpRes = await sendPostJson(port, '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} });
        assert.equal(mcpRes.status, 401);
        assert.match(mcpRes.headers['www-authenticate'], /resource_metadata=/);
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});
