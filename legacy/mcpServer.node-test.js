'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const mcpServer = require('./mcpServer.js');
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

function sendJsonRpc(port, { method = 'POST', headers = {}, body = undefined } = {}) {
    return new Promise((resolve, reject) => {
        const payload = body === undefined ? null : JSON.stringify(body);
        const req = http.request(
            {
                host: '127.0.0.1',
                port,
                path: '/mcp',
                method,
                headers: {
                    Accept: 'application/json, text/event-stream',
                    ...(payload !== null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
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

test('1. verifyMcpBearerAuth falla cerrado (401) si falta MCP_API_KEY o el token Bearer es inválido', () => {
    assert.equal(mcpServer.verifyMcpBearerAuth({ headers: { authorization: 'Bearer abc' } }, {}).ok, false);
    assert.equal(mcpServer.verifyMcpBearerAuth({ headers: {} }, { MCP_API_KEY: 'secret-mcp-token-123' }).ok, false);
    assert.equal(mcpServer.verifyMcpBearerAuth({ headers: { authorization: 'Basic abc' } }, { MCP_API_KEY: 'secret-mcp-token-123' }).ok, false);
    assert.equal(mcpServer.verifyMcpBearerAuth({ headers: { authorization: 'Bearer wrong-token' } }, { MCP_API_KEY: 'secret-mcp-token-123' }).ok, false);
    assert.equal(mcpServer.verifyMcpBearerAuth({ headers: { authorization: 'Bearer secret-mcp-token-123' } }, { MCP_API_KEY: 'secret-mcp-token-123' }).ok, true);
});

test('2. Servidor MCP Streamable HTTP en /mcp exige Bearer auth, expone 3 tools de solo lectura y no filtra secretos', async () => {
    const fixtures = {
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

    const mockDb = createMockFirestore(fixtures);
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

    const mcpKey = 'test-mcp-key-9876543210';
    const app = express();
    app.use(express.json());
    app.all('/mcp', mcpServer.createMcpExpressHandler({
        getDb: () => mockDb,
        findClientByIdentifier,
        driveStorageAdapter: { isEnabled: () => true },
        accounting,
        errorSanitizer,
        env: { MCP_API_KEY: mcpKey }
    }));

    const srv = await new Promise((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
        const { port } = srv.address();

        // Sin cabecera -> 401
        const noAuth = await sendJsonRpc(port, {
            body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
        });
        assert.equal(noAuth.status, 401);

        // Token incorrecto -> 401
        const badAuth = await sendJsonRpc(port, {
            headers: { Authorization: 'Bearer token-incorrecto' },
            body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
        });
        assert.equal(badAuth.status, 401);

        // GET con token válido -> 405 stateless
        const getResp = await sendJsonRpc(port, {
            method: 'GET',
            headers: { Authorization: `Bearer ${mcpKey}` }
        });
        assert.equal(getResp.status, 405);
        assert.equal(getResp.headers.allow, 'POST');

        // initialize -> 200
        const initResp = await sendJsonRpc(port, {
            headers: { Authorization: `Bearer ${mcpKey}` },
            body: {
                jsonrpc: '2.0',
                id: 1,
                method: 'initialize',
                params: {
                    protocolVersion: '2025-03-26',
                    capabilities: {},
                    clientInfo: { name: 'gemini-test-client', version: '1.0.0' }
                }
            }
        });
        assert.equal(initResp.status, 200);
        assert.equal(initResp.json.result.serverInfo.name, 'sv-contabilidades-mcp');

        // tools/list -> 3 tools readOnly
        const listResp = await sendJsonRpc(port, {
            headers: { Authorization: `Bearer ${mcpKey}` },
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

        // tools/call: buscar_clientes (por RUT sin puntos ni guion) sin fugas de secretos
        const searchResp = await sendJsonRpc(port, {
            headers: { Authorization: `Bearer ${mcpKey}` },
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
        const searchData = JSON.parse(searchText);
        assert.equal(searchData.totalCoincidencias, 1);
        assert.equal(searchData.clientes[0].razonSocial, 'DogFun SpA');

        // tools/call: listar_documentos_cliente sin exponer driveFileId, storagePath ni pdfBase64
        const docsResp = await sendJsonRpc(port, {
            headers: { Authorization: `Bearer ${mcpKey}` },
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
        const docsData = JSON.parse(docsText);
        assert.equal(docsData.almacenamiento.googleDriveActivo, true);
        assert.equal(docsData.totalDocumentos, 1);
        assert.equal(docsData.documentos[0].nombreArchivo, 'F29_2026_11.pdf');

        // tools/call: resumen_tributario_cliente excluye anuladas y lee estado DECLARADO + F29
        const summaryResp = await sendJsonRpc(port, {
            headers: { Authorization: `Bearer ${mcpKey}` },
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
        assert.equal(summaryData.conteos.dteVentasVigentes, 1);
        assert.equal(summaryData.conteos.dteComprasVigentes, 1);
        assert.equal(summaryData.conteos.honorariosVigentes, 1);
        assert.equal(summaryData.f29.totalAPagar, 107500);
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});

test('3. Integración en legacy/server.js: /mcp responde 401 sin token antes del middleware estático', async () => {
    const serverApp = require('./server.js');
    const srv = await new Promise((resolve) => {
        const s = serverApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
        const { port } = srv.address();
        const unauthPost = await sendJsonRpc(port, {
            body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
        });
        assert.equal(unauthPost.status, 401);

        const unauthGet = await sendJsonRpc(port, { method: 'GET' });
        assert.equal(unauthGet.status, 401);
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});
