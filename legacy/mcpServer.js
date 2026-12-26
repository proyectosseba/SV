/**
 * @module mcpServer
 * @description Servidor MCP (Model Context Protocol) remoto de solo lectura para SV Contabilidades,
 *              expuesto en `/mcp` usando `@modelcontextprotocol/sdk` con transporte Streamable HTTP
 *              en modo stateless (compatible con conexiones remotas de Gemini y Render).
 *
 * Seguridad:
 * - Autenticación obligatoria por `Authorization: Bearer <MCP_API_KEY>` con comparación en tiempo constante.
 * - Fail-closed: si `MCP_API_KEY` no está definida o el token no coincide, responde `401 Unauthorized`.
 * - Solo lectura: únicamente herramientas `readOnlyHint: true`, sin escrituras ni borrados.
 * - Saneamiento estricto: nunca expone contraseñas, tokens, `driveFileId`, `DRIVE_ROOT_FOLDER_ID`,
 *   `pdfBase64` ni rutas absolutas del servidor.
 */
'use strict';

const crypto = require('crypto');
const { z } = require('zod');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');

const MCP_SERVER_INFO = Object.freeze({
    name: 'sv-contabilidades-mcp',
    version: '1.0.0'
});

const READ_ONLY_ANNOTATIONS = Object.freeze({
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false
});

function sha256Buffer(value) {
    return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

/**
 * Valida la cabecera `Authorization: Bearer <token>` contra `env.MCP_API_KEY`
 * en tiempo constante (fail-closed si la variable no está configurada).
 */
function verifyMcpBearerAuth(req, env = process.env) {
    const expectedKey = String((env && env.MCP_API_KEY) || '').trim();
    if (!expectedKey) {
        return { ok: false, status: 401, reason: 'mcp_api_key_not_configured' };
    }

    const rawHeader = String((req && req.headers && (req.headers.authorization || req.headers.Authorization)) || '').trim();
    const match = rawHeader.match(/^Bearer\s+(.+)$/i);
    if (!match) {
        return { ok: false, status: 401, reason: 'missing_bearer_token' };
    }

    const providedKey = match[1].trim();
    if (!providedKey) {
        return { ok: false, status: 401, reason: 'empty_bearer_token' };
    }

    const expectedDigest = sha256Buffer(expectedKey);
    const providedDigest = sha256Buffer(providedKey);
    if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
        return { ok: false, status: 401, reason: 'invalid_bearer_token' };
    }

    return { ok: true };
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
 * Construye una instancia nueva de `McpServer` con las herramientas de solo lectura.
 */
function createReadOnlyMcpServer({
    getDb,
    findClientByIdentifier,
    driveStorageAdapter,
    accounting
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
 * Crea el handler Express para `/mcp` usando Streamable HTTP stateless + autenticación Bearer `MCP_API_KEY`.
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

        const auth = verifyMcpBearerAuth(req, env);
        if (!auth.ok) {
            res.setHeader('WWW-Authenticate', 'Bearer realm="sv-contabilidades-mcp"');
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

module.exports = {
    MCP_SERVER_INFO,
    verifyMcpBearerAuth,
    sanitizeClientRecord,
    sanitizeDocumentRecord,
    createReadOnlyMcpServer,
    createMcpExpressHandler
};
