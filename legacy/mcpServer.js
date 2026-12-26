/**
 * @module mcpServer
 * @description Servidor MCP (Model Context Protocol) remoto de solo lectura para SV Contabilidades,
 *              expuesto en `/mcp` usando `@modelcontextprotocol/sdk` con transporte Streamable HTTP
 *              en modo stateless y autenticación estándar OAuth 2.0 (Authorization Code + PKCE S256,
 *              RFC 9728 Protected Resource Metadata y RFC 8414 Authorization Server Metadata),
 *              compatible con conexiones remotas de Gemini.
 *
 * Seguridad:
 * - OAuth 2.0 estándar:
 *   - Descubrimiento en `/.well-known/oauth-protected-resource`,
 *     `/.well-known/oauth-protected-resource/mcp` y `/.well-known/oauth-authorization-server`.
 *   - `GET /oauth/authorize` valida estrictamente `client_id`, `redirect_uri` contra
 *     `MCP_OAUTH_REDIRECT_URI` y PKCE `S256`, exigiendo autenticación del contador administrador.
 *   - `POST /oauth/token` soporta `client_secret_post` y `client_secret_basic`, valida PKCE `S256`
 *     con códigos de autorización de un solo uso y emite `access_token` firmado de corta duración.
 * - Fallback opcional: `MCP_API_KEY` (solo si está configurada para pruebas CLI/tests).
 * - Fail-closed: ante ausencia o invalidez de credenciales, responde `401` con
 *   `WWW-Authenticate: Bearer ... resource_metadata="..."`.
 * - Solo lectura: únicamente herramientas `readOnlyHint: true`, sin escrituras ni fugas de secretos.
 */
'use strict';

const crypto = require('crypto');
const express = require('express');
const { z } = require('zod');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');

const MCP_SERVER_INFO = Object.freeze({
    name: 'sv-contabilidades-mcp',
    version: '1.0.0'
});

const MCP_SCOPE = 'mcp:read';
const AUTH_CODE_TTL_MS = 120 * 1000; // 2 minutos, un solo uso
const DEFAULT_ACCESS_TOKEN_TTL_SEC = 3600; // 1 hora
const REFRESH_TOKEN_TTL_SEC = 30 * 24 * 3600; // 30 días
const MAX_PENDING_AUTH_CODES = 500;

const READ_ONLY_ANNOTATIONS = Object.freeze({
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
});

function sha256Buffer(value) {
    return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

function timingSafeStringEqual(a, b) {
    const left = sha256Buffer(String(a || ''));
    const right = sha256Buffer(String(b || ''));
    return crypto.timingSafeEqual(left, right);
}

function base64UrlEncode(input) {
    const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
    return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(str) {
    const normalized = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    return Buffer.from(normalized + pad, 'base64').toString('utf8');
}

function computePkceS256(codeVerifier) {
    return base64UrlEncode(sha256Buffer(String(codeVerifier || '')));
}

function escapeHtml(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function safeJsonForInlineScript(obj) {
    return JSON.stringify(obj)
        .replace(/</g, '\\u003c')
        .replace(/>/g, '\\u003e')
        .replace(/&/g, '\\u0026')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

function getOAuthConfig(env = process.env) {
    const safeEnv = env || {};
    const clientId = String(safeEnv.MCP_OAUTH_CLIENT_ID || '').trim();
    const clientSecret = String(safeEnv.MCP_OAUTH_CLIENT_SECRET || '').trim();
    const redirectUris = String(safeEnv.MCP_OAUTH_REDIRECT_URI || '')
        .split(',')
        .map((u) => u.trim())
        .filter(Boolean);

    const parsedTtl = Number(safeEnv.MCP_OAUTH_TOKEN_TTL_SEC);
    const accessTokenTtlSec = Number.isFinite(parsedTtl) && parsedTtl >= 60 && parsedTtl <= 86400
        ? Math.floor(parsedTtl)
        : DEFAULT_ACCESS_TOKEN_TTL_SEC;

    return {
        enabled: Boolean(clientId && clientSecret && redirectUris.length > 0),
        clientId,
        clientSecret,
        redirectUris,
        accessTokenTtlSec
    };
}

function resolvePublicBaseUrl(req, env = process.env) {
    const safeEnv = env || {};
    const explicit = String(safeEnv.MCP_PUBLIC_BASE_URL || safeEnv.RENDER_EXTERNAL_URL || '').trim();
    if (explicit) {
        return explicit.replace(/\/+$/, '');
    }

    const rawProto = String((req && req.headers && req.headers['x-forwarded-proto']) || (req && req.protocol) || 'http')
        .split(',')[0]
        .trim();
    const proto = /^https?$/i.test(rawProto) ? rawProto.toLowerCase() : 'http';
    const rawHost = String(
        (req && req.headers && req.headers['x-forwarded-host']) ||
        (req && req.headers && req.headers.host) ||
        'localhost:3000'
    ).split(',')[0].trim();

    return `${proto}://${rawHost}`.replace(/\/+$/, '');
}

function buildProtectedResourceMetadata(baseUrl) {
    const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
    return {
        resource: `${cleanBase}/mcp`,
        authorization_servers: [cleanBase],
        bearer_methods_supported: ['header'],
        scopes_supported: [MCP_SCOPE],
        resource_name: 'SV Contabilidades MCP (Solo Lectura)'
    };
}

function buildAuthorizationServerMetadata(baseUrl) {
    const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
    return {
        issuer: cleanBase,
        authorization_endpoint: `${cleanBase}/oauth/authorize`,
        token_endpoint: `${cleanBase}/oauth/token`,
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
        code_challenge_methods_supported: ['S256'],
        scopes_supported: [MCP_SCOPE]
    };
}

function buildWwwAuthenticateHeader(baseUrl, error = null) {
    const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
    const parts = [
        'realm="sv-contabilidades-mcp"',
        `resource_metadata="${cleanBase}/.well-known/oauth-protected-resource/mcp"`,
        `scope="${MCP_SCOPE}"`
    ];
    if (error) {
        parts.push(`error="${error}"`);
    }
    return `Bearer ${parts.join(', ')}`;
}

function deriveSigningKey(clientSecret) {
    return crypto.createHash('sha256').update(`sv-mcp-oauth-v1:${clientSecret}`, 'utf8').digest();
}

function signOAuthToken(payload, clientSecret) {
    const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = base64UrlEncode(JSON.stringify(payload));
    const signingInput = `${header}.${body}`;
    const sig = base64UrlEncode(
        crypto.createHmac('sha256', deriveSigningKey(clientSecret)).update(signingInput, 'utf8').digest()
    );
    return `${signingInput}.${sig}`;
}

function verifyOAuthToken(token, { clientId, clientSecret, expectedType = 'mcp_access', nowSec = Math.floor(Date.now() / 1000) } = {}) {
    if (!token || !clientId || !clientSecret) {
        return { ok: false, reason: 'oauth_not_configured' };
    }
    const parts = String(token).trim().split('.');
    if (parts.length !== 3) {
        return { ok: false, reason: 'malformed_token' };
    }

    const [headerB64, bodyB64, sigB64] = parts;
    const expectedSig = base64UrlEncode(
        crypto.createHmac('sha256', deriveSigningKey(clientSecret)).update(`${headerB64}.${bodyB64}`, 'utf8').digest()
    );
    if (!timingSafeStringEqual(sigB64, expectedSig)) {
        return { ok: false, reason: 'invalid_signature' };
    }

    let payload;
    try {
        payload = JSON.parse(base64UrlDecode(bodyB64));
    } catch (_) {
        return { ok: false, reason: 'invalid_payload' };
    }

    if (!payload || typeof payload !== 'object') {
        return { ok: false, reason: 'invalid_payload' };
    }
    if (payload.typ !== expectedType) {
        return { ok: false, reason: 'wrong_token_type' };
    }
    if (!timingSafeStringEqual(payload.client_id, clientId)) {
        return { ok: false, reason: 'client_mismatch' };
    }
    if (!Number.isFinite(Number(payload.exp)) || Number(payload.exp) <= nowSec) {
        return { ok: false, reason: 'token_expired' };
    }

    const scopes = String(payload.scope || '').split(/\s+/).filter(Boolean);
    if (!scopes.includes(MCP_SCOPE)) {
        return { ok: false, reason: 'insufficient_scope' };
    }

    return { ok: true, payload };
}

/**
 * Valida la cabecera `Authorization: Bearer <token>` en `/mcp`:
 * 1. Prioriza `access_token` OAuth 2.0 firmado (cuando OAuth está configurado).
 * 2. Acepta `MCP_API_KEY` únicamente como fallback opcional para CLI/tests si está configurada.
 * 3. Falla cerrado (`401`) si no hay token válido o no hay método configurado.
 */
function verifyMcpBearerAuth(req, env = process.env, { nowSec = Math.floor(Date.now() / 1000) } = {}) {
    const safeEnv = env || {};
    const oauthCfg = getOAuthConfig(safeEnv);
    const expectedApiKey = String(safeEnv.MCP_API_KEY || '').trim();

    if (!oauthCfg.enabled && !expectedApiKey) {
        return { ok: false, status: 401, reason: 'mcp_auth_not_configured' };
    }

    const rawHeader = String((req && req.headers && (req.headers.authorization || req.headers.Authorization)) || '').trim();
    const match = rawHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
        return { ok: false, status: 401, reason: 'missing_bearer_token' };
    }

    const providedToken = match[1].trim();
    if (!providedToken) {
        return { ok: false, status: 401, reason: 'empty_bearer_token' };
    }

    // 1. OAuth 2.0 access_token estándar
    if (oauthCfg.enabled) {
        const oauthCheck = verifyOAuthToken(providedToken, {
            clientId: oauthCfg.clientId,
            clientSecret: oauthCfg.clientSecret,
            expectedType: 'mcp_access',
            nowSec
        });
        if (oauthCheck.ok) {
            return {
                ok: true,
                authType: 'oauth2',
                sub: oauthCheck.payload.sub || 'admin',
                scope: oauthCheck.payload.scope
            };
        }
    }

    // 2. Fallback opcional MCP_API_KEY (solo para CLI/tests cuando esté definida)
    if (expectedApiKey && timingSafeStringEqual(providedToken, expectedApiKey)) {
        return {
            ok: true,
            authType: 'api_key',
            sub: 'cli',
            scope: MCP_SCOPE
        };
    }

    return { ok: false, status: 401, reason: 'invalid_bearer_token' };
}

/**
 * Extrae credenciales de cliente desde `client_secret_basic` o `client_secret_post`.
 */
function extractOAuthClientCredentials(req) {
    const authHeader = String((req && req.headers && (req.headers.authorization || req.headers.Authorization)) || '').trim();
    const basicMatch = authHeader.match(/^Basic\s+(.+)$/i);
    if (basicMatch) {
        try {
            const decoded = Buffer.from(basicMatch[1].trim(), 'base64').toString('utf8');
            const sep = decoded.indexOf(':');
            if (sep > 0) {
                const rawId = decoded.slice(0, sep);
                const rawSecret = decoded.slice(sep + 1);
                const decodeComponent = (v) => {
                    try {
                        return decodeURIComponent(v.replace(/\+/g, '%20'));
                    } catch (_) {
                        return v;
                    }
                };
                return {
                    method: 'client_secret_basic',
                    clientId: decodeComponent(rawId),
                    clientSecret: decodeComponent(rawSecret)
                };
            }
        } catch (_) {
            return null;
        }
    }

    const body = (req && req.body && typeof req.body === 'object') ? req.body : {};
    const bodyClientId = String(body.client_id || '').trim();
    const bodyClientSecret = String(body.client_secret || '').trim();
    if (bodyClientId && bodyClientSecret) {
        return {
            method: 'client_secret_post',
            clientId: bodyClientId,
            clientSecret: bodyClientSecret
        };
    }

    return null;
}

function validateAuthorizeRequestParams(params, oauthCfg, baseUrl) {
    if (!oauthCfg.enabled) {
        return { ok: false, status: 503, error: 'temporarily_unavailable', description: 'OAuth MCP no está configurado en el servidor.' };
    }

    const responseType = String((params && params.response_type) || '').trim();
    const clientId = String((params && params.client_id) || '').trim();
    const redirectUri = String((params && params.redirect_uri) || '').trim();
    const codeChallenge = String((params && params.code_challenge) || '').trim();
    const codeChallengeMethod = String((params && params.code_challenge_method) || '').trim();
    const state = String((params && params.state) || '').trim();
    const rawScope = String((params && params.scope) || MCP_SCOPE).trim();
    const resource = String((params && params.resource) || '').trim();

    if (!clientId || !timingSafeStringEqual(clientId, oauthCfg.clientId)) {
        return { ok: false, status: 400, error: 'invalid_client', description: 'client_id inválido o no registrado.' };
    }

    if (!redirectUri || !oauthCfg.redirectUris.includes(redirectUri)) {
        return { ok: false, status: 400, error: 'invalid_redirect_uri', description: 'redirect_uri no autorizada.' };
    }

    if (responseType !== 'code') {
        return { ok: false, status: 400, error: 'unsupported_response_type', description: 'Solo se admite response_type=code.' };
    }

    if (codeChallengeMethod !== 'S256') {
        return { ok: false, status: 400, error: 'invalid_request', description: 'PKCE con code_challenge_method=S256 es obligatorio.' };
    }

    if (!/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) {
        return { ok: false, status: 400, error: 'invalid_request', description: 'code_challenge inválido.' };
    }

    if (resource) {
        const cleanResource = resource.replace(/\/+$/, '');
        const cleanBase = String(baseUrl || '').replace(/\/+$/, '');
        if (cleanResource !== `${cleanBase}/mcp` && cleanResource !== cleanBase) {
            return { ok: false, status: 400, error: 'invalid_target', description: 'Parámetro resource no coincide con este servidor MCP.' };
        }
    }

    const requestedScopes = rawScope ? rawScope.split(/\s+/).filter(Boolean) : [MCP_SCOPE];
    if (requestedScopes.some((s) => s !== MCP_SCOPE)) {
        return { ok: false, status: 400, error: 'invalid_scope', description: `Solo se admite el scope ${MCP_SCOPE}.` };
    }

    return {
        ok: true,
        value: {
            response_type: 'code',
            client_id: oauthCfg.clientId,
            redirect_uri: redirectUri,
            code_challenge: codeChallenge,
            code_challenge_method: 'S256',
            state,
            scope: MCP_SCOPE,
            resource: `${String(baseUrl || '').replace(/\/+$/, '')}/mcp`
        }
    };
}

function buildRedirectWithCode(redirectUri, code, state) {
    const target = new URL(redirectUri);
    target.searchParams.set('code', code);
    if (state) {
        target.searchParams.set('state', state);
    }
    return target.toString();
}

function renderOAuthConsentHtml(validatedParams) {
    const embeddedParams = safeJsonForInlineScript(validatedParams);
    const clientLabel = escapeHtml(validatedParams.client_id);
    const redirectHost = escapeHtml(new URL(validatedParams.redirect_uri).origin);

    return `<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Autorizar acceso MCP | SV Contabilidades</title>
    <link rel="icon" type="image/png" href="/img/LogoSV.png">
    <style>
        body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; background: #0f1219; color: #f1f5f9; font-family: system-ui, -apple-system, sans-serif; padding: 20px; }
        .card { width: 100%; max-width: 460px; background: #161b26; border: 1px solid rgba(255,255,255,0.1); border-radius: 14px; padding: 28px; box-shadow: 0 18px 40px rgba(0,0,0,0.45); }
        .brand { display: flex; align-items: center; gap: 12px; margin-bottom: 18px; }
        .brand img { width: 40px; height: 40px; border-radius: 8px; }
        h1 { font-size: 19px; margin: 0; }
        p { font-size: 14px; color: #cbd5e1; line-height: 1.5; }
        .scope-box { background: rgba(2,186,156,0.08); border: 1px solid rgba(2,186,156,0.3); border-radius: 10px; padding: 14px; margin: 16px 0; font-size: 13px; }
        .scope-box ul { margin: 8px 0 0 18px; padding: 0; color: #e2e8f0; }
        .meta { font-size: 12px; color: #94a3b8; margin-bottom: 16px; word-break: break-all; }
        button { width: 100%; padding: 12px 16px; border: none; border-radius: 8px; background: #02ba9c; color: #06211c; font-weight: 700; font-size: 14px; cursor: pointer; }
        button:disabled { opacity: 0.6; cursor: wait; }
        .status { margin-top: 14px; font-size: 13px; min-height: 20px; color: #fca5a5; }
    </style>
</head>
<body>
    <main class="card">
        <div class="brand">
            <img src="/img/LogoSV.png" alt="SV Contabilidades">
            <div>
                <h1>Autorizar servidor MCP</h1>
                <div style="font-size:12px;color:#94a3b8;">SV Contabilidades · Solo lectura</div>
            </div>
        </div>
        <p>Una aplicación externa solicita acceso de <strong>solo lectura</strong> al servidor MCP de SV Contabilidades.</p>
        <div class="meta">
            <div><strong>Cliente OAuth:</strong> ${clientLabel}</div>
            <div><strong>Destino callback:</strong> ${redirectHost}</div>
            <div><strong>Permiso:</strong> <code>mcp:read</code></div>
        </div>
        <div class="scope-box">
            <strong>Herramientas habilitadas (solo lectura):</strong>
            <ul>
                <li>Buscar clientes por nombre o RUT (sin credenciales)</li>
                <li>Listar metadatos documentales por cliente y período</li>
                <li>Consultar resumen tributario y estado F29 por período</li>
            </ul>
        </div>
        <button id="btn-authorize" type="button">Iniciar sesión como Administrador (Google) y Autorizar</button>
        <div id="oauth-status" class="status" role="alert"></div>
    </main>
    <script src="https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js"></script>
    <script src="https://www.gstatic.com/firebasejs/9.23.0/firebase-auth-compat.js"></script>
    <script src="/js/firebase-config.js"></script>
    <script>
        (function () {
            const oauthParams = ${embeddedParams};
            const btn = document.getElementById('btn-authorize');
            const statusEl = document.getElementById('oauth-status');

            async function approveWithUser(user) {
                statusEl.style.color = '#93c5fd';
                statusEl.textContent = 'Validando permisos de administrador...';
                const idToken = await user.getIdToken(true);
                const resp = await fetch('/oauth/authorize/approve', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': 'Bearer ' + idToken
                    },
                    body: JSON.stringify(oauthParams)
                });
                const data = await resp.json().catch(function () { return {}; });
                if (!resp.ok || !data.redirectUrl) {
                    statusEl.style.color = '#fca5a5';
                    statusEl.textContent = data.error_description || data.error || 'No tienes permisos de administrador para autorizar.';
                    btn.disabled = false;
                    return;
                }
                statusEl.style.color = '#4ade80';
                statusEl.textContent = 'Autorizado. Redirigiendo...';
                window.location.assign(data.redirectUrl);
            }

            btn.addEventListener('click', async function () {
                btn.disabled = true;
                statusEl.textContent = '';
                try {
                    const provider = new firebase.auth.GoogleAuthProvider();
                    provider.setCustomParameters({ prompt: 'select_account' });
                    const result = await firebase.auth().signInWithPopup(provider);
                    if (!result || !result.user) {
                        throw new Error('No se completó el inicio de sesión.');
                    }
                    await approveWithUser(result.user);
                } catch (err) {
                    statusEl.style.color = '#fca5a5';
                    statusEl.textContent = 'No se pudo completar la autenticación de administrador.';
                    btn.disabled = false;
                }
            });
        })();
    </script>
</body>
</html>`;
}

function createAuthCodeStore() {
    const store = new Map();

    function prune(now = Date.now()) {
        for (const [key, entry] of store) {
            if (!entry || entry.expiresAt <= now) {
                store.delete(key);
            }
        }
    }

    function issue(record, now = Date.now()) {
        prune(now);
        if (store.size >= MAX_PENDING_AUTH_CODES) {
            const oldestKey = store.keys().next().value;
            if (oldestKey) store.delete(oldestKey);
        }
        const code = crypto.randomBytes(32).toString('base64url');
        store.set(code, {
            ...record,
            expiresAt: now + AUTH_CODE_TTL_MS
        });
        return code;
    }

    function consume(code, now = Date.now()) {
        prune(now);
        const key = String(code || '').trim();
        if (!key || !store.has(key)) return null;
        const entry = store.get(key);
        store.delete(key); // Un solo uso atómico
        if (!entry || entry.expiresAt <= now) return null;
        return entry;
    }

    return { issue, consume, _store: store };
}

function toIsoDate(value) {
    if (!value) return null;
    if (typeof value === 'string') return value;
    if (typeof value.toDate === 'function') {
        try {
            return value.toDate().toISOString();
        } catch (_) {
            return null;
        }
    }
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        return value.toISOString();
    }
    return null;
}

function sanitizeClientRecord(docId, data = {}) {
    const rut = String(data.rut || data.RUT_EMPRESA || data.rut_empresa || docId || '').trim();
    const razonSocial = String(data.razonSocial || data.nombre || data.RAZON_SOCIAL || '').trim();
    const regimen = String(data.regimen || data.regimenTributario || 'PRO_PYME_GENERAL').trim();
    const estado = String(data.estado || 'activo').trim().toLowerCase();
    const giro = String(data.giro || data.actividad || '').trim() || null;
    const emailContacto = String(data.email || data.correo || data.emailContacto || '').trim() || null;

    return {
        clienteId: String(docId || '').trim(),
        rut,
        razonSocial,
        regimen,
        estado,
        giro,
        emailContacto
    };
}

function sanitizeDocumentRecord(docId, data = {}) {
    const storageProvider = data.storageProvider || (data.driveFileId ? 'google_drive' : 'local');
    return {
        documentoId: String(docId || '').trim(),
        nombreArchivo: String(data.nombreArchivo || data.nombre || data.fileName || 'documento').trim(),
        periodo: String(data.periodo || '').trim() || null,
        modulo: String(data.modulo || 'documentos').trim(),
        categoria: String(data.categoria || data.tipoDocumento || data.subcarpeta || data.modulo || 'documentos').trim(),
        subcarpeta: String(data.subcarpeta || data.subfolder || data.modulo || 'documentos').trim(),
        estado: String(data.estado || 'recibido').trim(),
        mimeType: String(data.mimeType || 'application/pdf').trim(),
        tamanoBytes: Number.isFinite(Number(data.tamanoBytes)) ? Number(data.tamanoBytes) : null,
        storageProvider,
        respaldoDrive: storageProvider === 'google_drive',
        fechaSubida: toIsoDate(data.fechaSubida || data.createdAt || data.uploadedAt),
        observacion: String(data.observacion || '').trim() || null
    };
}

function buildTextResult(payload, isError = false) {
    return {
        isError,
        content: [
            {
                type: 'text',
                text: JSON.stringify(payload, null, 2)
            }
        ]
    };
}

function isExcludedStatus(estado) {
    const norm = String(estado || '').trim().toLowerCase();
    return ['anulado', 'anulada', 'borrador', 'rechazado', 'rechazada'].includes(norm);
}

/**
 * Construye una instancia nueva de `McpServer` con las 3 herramientas de solo lectura.
 */
function createReadOnlyMcpServer({
    getDb,
    findClientByIdentifier,
    driveStorageAdapter
}) {
    const server = new McpServer(MCP_SERVER_INFO, {
        capabilities: {
            tools: {}
        }
    });

    const compactRut = (v) => String(v || '').replace(/[.\-\s]/g, '').toUpperCase();

    // Tool 1: Buscar clientes por nombre/razón social o RUT
    server.registerTool(
        'buscar_clientes',
        {
            title: 'Buscar clientes',
            description: 'Busca clientes en SV Contabilidades por nombre, razón social o RUT (solo lectura, sin secretos ni credenciales).',
            inputSchema: {
                query: z.string().trim().max(120).optional().describe('Texto a buscar por razón social, nombre o RUT.'),
                estado: z.enum(['activo', 'suspendido', 'pendiente_carpeta']).optional().describe('Filtro opcional por estado operativo.'),
                regimen: z.string().trim().max(60).optional().describe('Filtro opcional por régimen tributario (ej. PRO_PYME_GENERAL).'),
                limit: z.number().int().min(1).max(50).optional().describe('Máximo de resultados a devolver (por defecto 20).')
            },
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ query = '', estado = undefined, regimen = undefined, limit = 20 } = {}) => {
            const db = typeof getDb === 'function' ? getDb() : null;
            if (!db) {
                return buildTextResult({ error: 'Base de datos Firestore no disponible.' }, true);
            }

            const snap = await db.collection('clientes').get();
            const qText = String(query || '').trim().toLowerCase();
            const qRut = compactRut(query);
            const regimenFilter = regimen ? String(regimen).trim().toUpperCase() : null;

            const matches = [];
            snap.forEach((doc) => {
                const record = sanitizeClientRecord(doc.id, doc.data() || {});
                if (estado && record.estado !== estado) return;
                if (regimenFilter && record.regimen.toUpperCase() !== regimenFilter) return;

                if (qText) {
                    const nameHit = record.razonSocial.toLowerCase().includes(qText);
                    const idHit = record.clienteId.toLowerCase().includes(qText);
                    const rutHit = qRut && (compactRut(record.rut).includes(qRut) || compactRut(record.clienteId).includes(qRut));
                    if (!nameHit && !idHit && !rutHit) return;
                }
                matches.push(record);
            });

            matches.sort((a, b) => a.razonSocial.localeCompare(b.razonSocial, 'es'));
            const sliced = matches.slice(0, limit);

            return buildTextResult({
                totalCoincidencias: matches.length,
                devueltos: sliced.length,
                clientes: sliced
            });
        }
    );

    // Tool 2: Listar documentos de un cliente (Firestore + estado de respaldo Google Drive)
    server.registerTool(
        'listar_documentos_cliente',
        {
            title: 'Listar documentos de un cliente',
            description: 'Lista metadatos de documentos de un cliente identificado por RUT o clienteId, con filtros opcionales por período, categoría o estado (solo lectura, sin binarios ni tokens).',
            inputSchema: {
                cliente: z.string().trim().min(2).max(60).describe('RUT o clienteId del cliente (ej. 77.756.756-8).'),
                periodo: z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Formato esperado YYYY-MM').optional().describe('Período tributario opcional (YYYY-MM).'),
                categoria: z.string().trim().max(60).optional().describe('Categoría o subcarpeta opcional (compras, ventas, f29, remuneraciones, documentos, etc.).'),
                estado: z.string().trim().max(40).optional().describe('Estado documental opcional (recibido, clasificado, observado, etc.).'),
                limit: z.number().int().min(1).max(50).optional().describe('Máximo de documentos a devolver (por defecto 25).')
            },
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ cliente, periodo = undefined, categoria = undefined, estado = undefined, limit = 25 }) => {
            const db = typeof getDb === 'function' ? getDb() : null;
            if (!db) {
                return buildTextResult({ error: 'Base de datos Firestore no disponible.' }, true);
            }

            const found = await findClientByIdentifier(cliente);
            if (!found) {
                return buildTextResult({ error: 'Cliente no encontrado.' }, true);
            }

            const byId = new Map();
            const subSnap = await db.collection(`clientes/${found.id}/documentos`).get();
            subSnap.forEach((doc) => {
                byId.set(doc.id, sanitizeDocumentRecord(doc.id, doc.data() || {}));
            });

            // Complementa con documentosGlobales del mismo tenant (sin duplicar IDs)
            try {
                const globalSnap = await db.collection('documentosGlobales').where('clienteId', '==', found.id).get();
                globalSnap.forEach((doc) => {
                    if (!byId.has(doc.id)) {
                        byId.set(doc.id, sanitizeDocumentRecord(doc.id, doc.data() || {}));
                    }
                });
            } catch (_) {
                // Si el índice o colección global no está disponible en un entorno de prueba, conserva la subcolección
            }

            const catFilter = categoria ? String(categoria).trim().toLowerCase() : null;
            const estadoFilter = estado ? String(estado).trim().toLowerCase() : null;

            const docs = Array.from(byId.values()).filter((doc) => {
                if (periodo && doc.periodo !== periodo) return false;
                if (catFilter) {
                    const hit = [doc.categoria, doc.subcarpeta, doc.modulo].some(
                        (v) => String(v || '').toLowerCase() === catFilter
                    );
                    if (!hit) return false;
                }
                if (estadoFilter && String(doc.estado || '').toLowerCase() !== estadoFilter) return false;
                return true;
            });

            docs.sort((a, b) => String(b.fechaSubida || '').localeCompare(String(a.fechaSubida || '')));
            const sliced = docs.slice(0, limit);

            const driveEnabled = Boolean(driveStorageAdapter && typeof driveStorageAdapter.isEnabled === 'function' && driveStorageAdapter.isEnabled());

            return buildTextResult({
                cliente: sanitizeClientRecord(found.id, found.data || {}),
                almacenamiento: {
                    provider: driveEnabled ? 'google_drive' : 'local',
                    googleDriveActivo: driveEnabled
                },
                totalDocumentos: docs.length,
                devueltos: sliced.length,
                documentos: sliced
            });
        }
    );

    // Tool 3: Resumen tributario y operativo de un cliente por período
    server.registerTool(
        'resumen_tributario_cliente',
        {
            title: 'Resumen tributario de cliente',
            description: 'Devuelve un resumen de solo lectura del estado del período (ABIERTO/CERRADO/DECLARADO), conteo de DTEs, honorarios, documentos y estado F29 para un cliente.',
            inputSchema: {
                cliente: z.string().trim().min(2).max(60).describe('RUT o clienteId del cliente.'),
                periodo: z.string().trim().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Formato esperado YYYY-MM').optional().describe('Período tributario opcional (YYYY-MM).')
            },
            annotations: READ_ONLY_ANNOTATIONS
        },
        async ({ cliente, periodo = undefined }) => {
            const db = typeof getDb === 'function' ? getDb() : null;
            if (!db) {
                return buildTextResult({ error: 'Base de datos Firestore no disponible.' }, true);
            }

            const found = await findClientByIdentifier(cliente);
            if (!found) {
                return buildTextResult({ error: 'Cliente no encontrado.' }, true);
            }

            const base = `clientes/${found.id}`;
            const [docsSnap, facturasSnap, honorariosSnap, periodoSnap, impuestosSnap] = await Promise.all([
                db.collection(`${base}/documentos`).get(),
                db.collection(`${base}/facturas`).get(),
                db.collection(`${base}/honorarios`).get(),
                periodo ? db.collection(`${base}/periodos`).doc(periodo).get() : Promise.resolve(null),
                periodo ? db.collection(`${base}/impuestos`).doc(periodo).get() : Promise.resolve(null)
            ]);

            let documentosCount = 0;
            docsSnap.forEach((doc) => {
                const d = doc.data() || {};
                if (!periodo || d.periodo === periodo) documentosCount += 1;
            });

            let comprasVigentes = 0;
            let ventasVigentes = 0;
            facturasSnap.forEach((doc) => {
                const d = doc.data() || {};
                if (isExcludedStatus(d.estado)) return;
                if (periodo && String(d.periodo || '').trim() !== periodo) return;
                const tipoOp = String(d.tipoOperacion || d.tipo || '').toUpperCase();
                if (tipoOp.includes('VENTA')) ventasVigentes += 1;
                else comprasVigentes += 1;
            });

            let honorariosVigentes = 0;
            honorariosSnap.forEach((doc) => {
                const d = doc.data() || {};
                if (isExcludedStatus(d.estado)) return;
                if (periodo && String(d.periodo || '').trim() !== periodo) return;
                honorariosVigentes += 1;
            });

            let estadoPeriodo = null;
            if (periodo) {
                estadoPeriodo = periodoSnap && periodoSnap.exists
                    ? String((periodoSnap.data() || {}).estado || 'ABIERTO').toUpperCase()
                    : 'ABIERTO';
            }

            let resumenF29 = null;
            if (impuestosSnap && impuestosSnap.exists) {
                const f29 = impuestosSnap.data() || {};
                resumenF29 = {
                    estado: String(f29.estado || 'BORRADOR').toUpperCase(),
                    debitoFiscal: Number(f29.debitoFiscal || 0),
                    creditoFiscal: Number(f29.creditoFiscal || 0),
                    ppm: Number(f29.ppm || 0),
                    totalAPagar: Number(f29.totalAPagar ?? f29.totalF29 ?? 0),
                    remanenteProximoMes: Number(f29.remanenteProximoMes ?? f29.remanente ?? 0)
                };
            }

            return buildTextResult({
                cliente: sanitizeClientRecord(found.id, found.data || {}),
                periodo: periodo || 'todos',
                estadoPeriodo,
                conteos: {
                    documentos: documentosCount,
                    dteComprasVigentes: comprasVigentes,
                    dteVentasVigentes: ventasVigentes,
                    honorariosVigentes
                },
                f29: resumenF29
            });
        }
    );

    return server;
}

/**
 * Crea el handler Express para `/mcp` usando Streamable HTTP stateless + OAuth 2.0 Bearer (y fallback opcional `MCP_API_KEY`).
 */
function createMcpExpressHandler({
    getDb,
    findClientByIdentifier,
    driveStorageAdapter,
    accounting,
    errorSanitizer,
    env = process.env
}) {
    return async function mcpRouteHandler(req, res) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');

        const baseUrl = resolvePublicBaseUrl(req, env);
        const auth = verifyMcpBearerAuth(req, env);
        if (!auth.ok) {
            const oauthErr = auth.reason === 'invalid_bearer_token' ? 'invalid_token' : null;
            res.setHeader('WWW-Authenticate', buildWwwAuthenticateHeader(baseUrl, oauthErr));
            return res.status(401).json({
                jsonrpc: '2.0',
                error: {
                    code: -32001,
                    message: 'Unauthorized'
                },
                id: null
            });
        }

        if (req.method !== 'POST') {
            res.setHeader('Allow', 'POST');
            return res.status(405).json({
                jsonrpc: '2.0',
                error: {
                    code: -32000,
                    message: 'Method not allowed. Use POST for stateless MCP Streamable HTTP.'
                },
                id: null
            });
        }

        const server = createReadOnlyMcpServer({
            getDb,
            findClientByIdentifier,
            driveStorageAdapter,
            accounting
        });
        const transport = new StreamableHTTPServerTransport({
            sessionIdGenerator: undefined,
            enableJsonResponse: true
        });

        let closed = false;
        const cleanup = () => {
            if (closed) return;
            closed = true;
            Promise.resolve(transport.close()).catch(() => {});
            Promise.resolve(server.close()).catch(() => {});
        };
        res.on('close', cleanup);

        try {
            await server.connect(transport);
            await transport.handleRequest(req, res, req.body);
        } catch (err) {
            const safeLog = errorSanitizer && typeof errorSanitizer.sanitizeForLog === 'function'
                ? errorSanitizer.sanitizeForLog(err)
                : 'mcp_internal_error';
            console.error('[mcp] Error procesando solicitud Streamable HTTP:', safeLog);
            if (!res.headersSent) {
                res.status(500).json({
                    jsonrpc: '2.0',
                    error: {
                        code: -32603,
                        message: 'Internal server error'
                    },
                    id: null
                });
            }
        } finally {
            if (res.writableEnded) {
                cleanup();
            }
        }
    };
}

/**
 * Monta todos los endpoints de descubrimiento OAuth 2.0, flujo Authorization Code + PKCE S256 y `/mcp`.
 * Debe montarse ANTES del middleware estático en `legacy/server.js` (sin tocar `legacy/httpSecurity.js`).
 */
function mountMcpRoutes(app, {
    getDb,
    findClientByIdentifier,
    driveStorageAdapter,
    accounting,
    errorSanitizer,
    verifyAdminBearer,
    rateLimiterMiddleware = null,
    env = process.env
}) {
    const authCodeStore = createAuthCodeStore();
    const urlencodedParser = express.urlencoded({ extended: false, limit: '32kb' });
    const guardMiddlewares = rateLimiterMiddleware ? [rateLimiterMiddleware] : [];

    // 1. RFC 9728 — OAuth 2.0 Protected Resource Metadata
    const handleProtectedResourceMetadata = (req, res) => {
        const baseUrl = resolvePublicBaseUrl(req, env);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Access-Control-Allow-Origin', '*');
        return res.status(200).json(buildProtectedResourceMetadata(baseUrl));
    };
    app.get('/.well-known/oauth-protected-resource', handleProtectedResourceMetadata);
    app.get('/.well-known/oauth-protected-resource/mcp', handleProtectedResourceMetadata);

    // 2. RFC 8414 — OAuth 2.0 Authorization Server Metadata
    app.get('/.well-known/oauth-authorization-server', (req, res) => {
        const baseUrl = resolvePublicBaseUrl(req, env);
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Access-Control-Allow-Origin', '*');
        return res.status(200).json(buildAuthorizationServerMetadata(baseUrl));
    });

    // 3. OAuth 2.0 Authorization Endpoint (Authorization Code + PKCE S256)
    app.get('/oauth/authorize', ...guardMiddlewares, async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');

        const oauthCfg = getOAuthConfig(env);
        const baseUrl = resolvePublicBaseUrl(req, env);
        const validation = validateAuthorizeRequestParams(req.query, oauthCfg, baseUrl);
        if (!validation.ok) {
            return res.status(validation.status).json({
                error: validation.error,
                error_description: validation.description
            });
        }

        // Gate directo si ya viene Authorization: Bearer <firebaseIdToken> de administrador
        const authHeader = String(req.headers.authorization || '').trim();
        if (authHeader && typeof verifyAdminBearer === 'function') {
            const adminCheck = await verifyAdminBearer(authHeader);
            if (!adminCheck || !adminCheck.ok) {
                return res.status((adminCheck && adminCheck.status) || 403).json({
                    error: 'access_denied',
                    error_description: (adminCheck && adminCheck.error) || 'Se requiere autenticación de administrador.'
                });
            }
            const code = authCodeStore.issue({
                clientId: validation.value.client_id,
                redirectUri: validation.value.redirect_uri,
                codeChallenge: validation.value.code_challenge,
                scope: validation.value.scope,
                resource: validation.value.resource,
                sub: adminCheck.email || adminCheck.uid || 'admin'
            });
            return res.redirect(302, buildRedirectWithCode(validation.value.redirect_uri, code, validation.value.state));
        }

        // Flujo interactivo en navegador (página de consentimiento con Google Sign-In del administrador)
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.status(200).send(renderOAuthConsentHtml(validation.value));
    });

    // 4. Aprobación autenticada por administrador desde la pantalla de consentimiento
    app.post('/oauth/authorize/approve', ...guardMiddlewares, async (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');

        if (typeof verifyAdminBearer !== 'function') {
            return res.status(503).json({
                error: 'temporarily_unavailable',
                error_description: 'Verificación de administrador no disponible.'
            });
        }

        const adminCheck = await verifyAdminBearer(req.headers.authorization);
        if (!adminCheck || !adminCheck.ok) {
            return res.status((adminCheck && adminCheck.status) || 403).json({
                error: 'access_denied',
                error_description: (adminCheck && adminCheck.error) || 'Se requiere sesión de administrador.'
            });
        }

        const oauthCfg = getOAuthConfig(env);
        const baseUrl = resolvePublicBaseUrl(req, env);
        const validation = validateAuthorizeRequestParams(req.body, oauthCfg, baseUrl);
        if (!validation.ok) {
            return res.status(validation.status).json({
                error: validation.error,
                error_description: validation.description
            });
        }

        const code = authCodeStore.issue({
            clientId: validation.value.client_id,
            redirectUri: validation.value.redirect_uri,
            codeChallenge: validation.value.code_challenge,
            scope: validation.value.scope,
            resource: validation.value.resource,
            sub: adminCheck.email || adminCheck.uid || 'admin'
        });

        return res.status(200).json({
            redirectUrl: buildRedirectWithCode(validation.value.redirect_uri, code, validation.value.state)
        });
    });

    // 5. OAuth 2.0 Token Endpoint (client_secret_post & client_secret_basic + PKCE S256)
    app.post('/oauth/token', ...guardMiddlewares, urlencodedParser, (req, res) => {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('X-Content-Type-Options', 'nosniff');

        const oauthCfg = getOAuthConfig(env);
        if (!oauthCfg.enabled) {
            return res.status(503).json({
                error: 'temporarily_unavailable',
                error_description: 'OAuth MCP no está configurado.'
            });
        }

        const creds = extractOAuthClientCredentials(req);
        if (
            !creds ||
            !timingSafeStringEqual(creds.clientId, oauthCfg.clientId) ||
            !timingSafeStringEqual(creds.clientSecret, oauthCfg.clientSecret)
        ) {
            res.setHeader('WWW-Authenticate', 'Basic realm="sv-contabilidades-oauth"');
            return res.status(401).json({
                error: 'invalid_client',
                error_description: 'Credenciales de cliente OAuth inválidas.'
            });
        }

        const body = (req.body && typeof req.body === 'object') ? req.body : {};
        const grantType = String(body.grant_type || '').trim();
        const baseUrl = resolvePublicBaseUrl(req, env);
        const nowSec = Math.floor(Date.now() / 1000);

        if (grantType === 'authorization_code') {
            const code = String(body.code || '').trim();
            const redirectUri = String(body.redirect_uri || '').trim();
            const codeVerifier = String(body.code_verifier || '').trim();

            if (!code || !redirectUri || !codeVerifier) {
                return res.status(400).json({
                    error: 'invalid_request',
                    error_description: 'code, redirect_uri y code_verifier son obligatorios.'
                });
            }

            if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(codeVerifier)) {
                return res.status(400).json({
                    error: 'invalid_grant',
                    error_description: 'code_verifier inválido.'
                });
            }

            const record = authCodeStore.consume(code);
            if (!record) {
                return res.status(400).json({
                    error: 'invalid_grant',
                    error_description: 'Código de autorización inválido, expirado o ya utilizado.'
                });
            }

            if (!timingSafeStringEqual(record.clientId, creds.clientId) || record.redirectUri !== redirectUri) {
                return res.status(400).json({
                    error: 'invalid_grant',
                    error_description: 'El código de autorización no coincide con el cliente o redirect_uri.'
                });
            }

            const computedChallenge = computePkceS256(codeVerifier);
            if (!timingSafeStringEqual(computedChallenge, record.codeChallenge)) {
                return res.status(400).json({
                    error: 'invalid_grant',
                    error_description: 'Verificación PKCE S256 fallida.'
                });
            }

            const accessToken = signOAuthToken({
                typ: 'mcp_access',
                iss: baseUrl,
                aud: record.resource || `${baseUrl}/mcp`,
                sub: record.sub || 'admin',
                client_id: oauthCfg.clientId,
                scope: record.scope || MCP_SCOPE,
                iat: nowSec,
                exp: nowSec + oauthCfg.accessTokenTtlSec,
                jti: crypto.randomBytes(12).toString('base64url')
            }, oauthCfg.clientSecret);

            const refreshToken = signOAuthToken({
                typ: 'mcp_refresh',
                iss: baseUrl,
                sub: record.sub || 'admin',
                client_id: oauthCfg.clientId,
                scope: record.scope || MCP_SCOPE,
                iat: nowSec,
                exp: nowSec + REFRESH_TOKEN_TTL_SEC,
                jti: crypto.randomBytes(12).toString('base64url')
            }, oauthCfg.clientSecret);

            return res.status(200).json({
                access_token: accessToken,
                token_type: 'Bearer',
                expires_in: oauthCfg.accessTokenTtlSec,
                scope: record.scope || MCP_SCOPE,
                refresh_token: refreshToken
            });
        }

        if (grantType === 'refresh_token') {
            const rawRefresh = String(body.refresh_token || '').trim();
            const verified = verifyOAuthToken(rawRefresh, {
                clientId: oauthCfg.clientId,
                clientSecret: oauthCfg.clientSecret,
                expectedType: 'mcp_refresh',
                nowSec
            });
            if (!verified.ok) {
                return res.status(400).json({
                    error: 'invalid_grant',
                    error_description: 'refresh_token inválido o expirado.'
                });
            }

            const accessToken = signOAuthToken({
                typ: 'mcp_access',
                iss: baseUrl,
                aud: `${baseUrl}/mcp`,
                sub: verified.payload.sub || 'admin',
                client_id: oauthCfg.clientId,
                scope: verified.payload.scope || MCP_SCOPE,
                iat: nowSec,
                exp: nowSec + oauthCfg.accessTokenTtlSec,
                jti: crypto.randomBytes(12).toString('base64url')
            }, oauthCfg.clientSecret);

            return res.status(200).json({
                access_token: accessToken,
                token_type: 'Bearer',
                expires_in: oauthCfg.accessTokenTtlSec,
                scope: verified.payload.scope || MCP_SCOPE
            });
        }

        return res.status(400).json({
            error: 'unsupported_grant_type',
            error_description: 'Solo se admiten grant_type authorization_code y refresh_token.'
        });
    });

    // 6. Endpoint MCP Streamable HTTP (solo lectura)
    app.all(
        '/mcp',
        ...guardMiddlewares,
        createMcpExpressHandler({
            getDb,
            findClientByIdentifier,
            driveStorageAdapter,
            accounting,
            errorSanitizer,
            env
        })
    );

    return { authCodeStore };
}

module.exports = {
    MCP_SERVER_INFO,
    MCP_SCOPE,
    getOAuthConfig,
    resolvePublicBaseUrl,
    buildProtectedResourceMetadata,
    buildAuthorizationServerMetadata,
    buildWwwAuthenticateHeader,
    computePkceS256,
    signOAuthToken,
    verifyOAuthToken,
    verifyMcpBearerAuth,
    extractOAuthClientCredentials,
    validateAuthorizeRequestParams,
    sanitizeClientRecord,
    sanitizeDocumentRecord,
    createReadOnlyMcpServer,
    createMcpExpressHandler,
    mountMcpRoutes
};
