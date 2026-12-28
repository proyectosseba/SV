/**
 * @module mobileAssistant
 * @description Orquestador autenticado de chat móvil para SV Assistant (`POST /api/mobile/assistant/chat`).
 *
 * Garantías:
 * - Identidad y tenant (`clienteId` / `rut`) derivados SIEMPRE desde la sesión verificada en servidor;
 *   cualquier `clienteId` o `rut` enviado en el body es ignorado.
 * - Historial acotado (últimos 8 turnos, máx. 1000 caracteres por mensaje) y `snapshotSummary` saneado.
 * - Respuesta HTTP 200 `{ reply, source: "REMOTE_MODEL" }` en español de Chile, sin inventar saldos,
 *   DTEs, períodos ni estados, cerrando siempre con la recomendación de confirmar el caso particular
 *   con el equipo de SV Contabilidades.
 * - Errores controlados (`502`/`503`/`504`) sin exponer stack traces, llaves API ni códigos crudos,
 *   permitiendo a la app Android activar su fallback local limpiamente.
 */
'use strict';

const DEFAULT_MODEL_NAME = 'gemini-2.5-flash';
const DEFAULT_TIMEOUT_MS = 15000;
const MAX_HISTORY_TURNS = 8;
const MAX_TURN_CHARS = 1000;
const MAX_SNAPSHOT_CHARS = 1500;
const CLOSING_CONFIRMATION_NOTE = 'Te recomiendo confirmar los detalles de tu caso particular con el equipo de SV Contabilidades.';

const SYSTEM_INSTRUCTION = [
    'Eres SV Assistant, el asistente móvil oficial de SV Contabilidades (estudio contable y tributario en Chile).',
    'Responde siempre en español claro, cercano, profesional y directo (contexto Chile: SII, IVA, F29, PPM, RCV, boletas de honorarios Ley 21.133, remuneraciones, regímenes 14 D N°3 Pro Pyme General, 14 D N°8 Pro Pyme Transparente y Segunda Categoría).',
    'Reglas estrictas:',
    '1. Responde preguntas abiertas de negocio, contabilidad, impuestos y normativa chilena de forma útil y accionable.',
    '2. Cruza tu respuesta con el resumen del negocio (snapshot) SOLO cuando aporte valor real a la pregunta.',
    '3. NUNCA inventes saldos, montos, DTEs, folios, períodos, fechas de cierre ni estados que no aparezcan explícitamente en el contexto entregado. Si un dato no está presente, indícalo con honestidad.',
    '4. Si la cuenta está en estado suspendido, no especules sobre movimientos internos y orienta al usuario a regularizar o consultar directamente con el estudio.',
    '5. Nunca pidas ni repitas contraseñas, claves del SII ni tokens.',
    '6. Cierra SIEMPRE tu respuesta sugiriendo confirmar el caso particular con el equipo de SV Contabilidades.'
].join('\n');

function isValidApiKey(apiKey) {
    const clean = String(apiKey || '').trim();
    return Boolean(clean && clean !== 'ACA_VA_TU_API_KEY_DE_GEMINI');
}

function resolveModelName(env = process.env) {
    const safeEnv = env || {};
    const configured = String(safeEnv.GEMINI_MOBILE_ASSISTANT_MODEL || safeEnv.GEMINI_MODEL || '').trim();
    if (configured && /^[a-zA-Z0-9._-]{3,64}$/.test(configured)) {
        return configured;
    }
    return DEFAULT_MODEL_NAME;
}

function resolveTimeoutMs(env = process.env) {
    const safeEnv = env || {};
    const parsed = Number(safeEnv.MOBILE_ASSISTANT_TIMEOUT_MS);
    if (Number.isFinite(parsed) && parsed >= 1000 && parsed <= 45000) {
        return Math.floor(parsed);
    }
    return DEFAULT_TIMEOUT_MS;
}

function sanitizeSnapshotValue(value, depth = 0) {
    if (value === null || value === undefined) return undefined;
    if (typeof value === 'boolean' || typeof value === 'number') {
        return Number.isNaN(value) ? undefined : value;
    }
    if (typeof value === 'string') {
        return value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim().slice(0, 200);
    }
    if (depth >= 3) return undefined;
    if (Array.isArray(value)) {
        return value
            .slice(0, 10)
            .map((item) => sanitizeSnapshotValue(item, depth + 1))
            .filter((item) => item !== undefined);
    }
    if (typeof value === 'object') {
        const out = {};
        for (const [key, val] of Object.entries(value)) {
            if (!/^[a-zA-Z0-9_.-]{1,50}$/.test(key)) continue;
            // Excluir identificadores de tenant enviados por el cliente y cualquier campo sensible
            if (/^(rut|clienteId|clientId|authUid|uid)$/i.test(key)) continue;
            if (/token|secret|password|clave|driveFileId|pdfBase64|cookie|authorization|private/i.test(key)) continue;
            const cleanVal = sanitizeSnapshotValue(val, depth + 1);
            if (cleanVal !== undefined) out[key] = cleanVal;
        }
        return Object.keys(out).length > 0 ? out : undefined;
    }
    return undefined;
}

function normalizeSnapshotSummary(rawSummary) {
    if (rawSummary === null || rawSummary === undefined) return '';
    let serialized = '';
    if (typeof rawSummary === 'string') {
        serialized = rawSummary.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim();
    } else if (typeof rawSummary === 'object') {
        const sanitized = sanitizeSnapshotValue(rawSummary, 0);
        if (sanitized) {
            serialized = JSON.stringify(sanitized);
        }
    }
    if (!serialized) return '';
    return serialized.length > MAX_SNAPSHOT_CHARS
        ? `${serialized.slice(0, MAX_SNAPSHOT_CHARS)}...`
        : serialized;
}

function validateMobileAssistantPayload(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return { valid: false, status: 400, code: 'INVALID_PAYLOAD', error: 'Solicitud inválida.' };
    }

    const rawMessages = Array.isArray(body.messages) ? body.messages : null;
    if (!rawMessages || rawMessages.length === 0) {
        return { valid: false, status: 400, code: 'INVALID_MESSAGES', error: 'Debes enviar al menos un mensaje en messages.' };
    }

    const normalizedTurns = [];
    for (const entry of rawMessages) {
        if (!entry || typeof entry !== 'object') continue;
        const rawRole = String(entry.role || '').trim().toLowerCase();
        const role = rawRole === 'user'
            ? 'user'
            : (rawRole === 'assistant' || rawRole === 'model' ? 'model' : null);
        if (!role) continue;

        const rawText = typeof entry.content === 'string'
            ? entry.content
            : (typeof entry.text === 'string' ? entry.text : '');
        const cleanText = rawText.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '').trim();
        if (!cleanText) continue;

        normalizedTurns.push({
            role,
            text: cleanText.slice(0, MAX_TURN_CHARS)
        });
    }

    const boundedTurns = normalizedTurns.slice(-MAX_HISTORY_TURNS);
    if (boundedTurns.length === 0) {
        return { valid: false, status: 400, code: 'INVALID_MESSAGES', error: 'No se encontraron mensajes válidos en el historial.' };
    }

    // Ubicar el último turno del usuario como prompt actual
    let lastUserIdx = -1;
    for (let i = boundedTurns.length - 1; i >= 0; i -= 1) {
        if (boundedTurns[i].role === 'user') {
            lastUserIdx = i;
            break;
        }
    }
    if (lastUserIdx === -1) {
        return { valid: false, status: 400, code: 'INVALID_MESSAGES', error: 'Se requiere al menos un mensaje con rol user.' };
    }

    const latestUserMessage = boundedTurns[lastUserIdx].text;
    const rawHistory = boundedTurns.slice(0, lastUserIdx);

    // Gemini exige que el historial previo comience con rol 'user' y alterne roles
    const geminiHistory = [];
    for (const turn of rawHistory) {
        if (geminiHistory.length === 0 && turn.role !== 'user') continue;
        const prev = geminiHistory[geminiHistory.length - 1];
        if (prev && prev.role === turn.role) {
            prev.parts[0].text = `${prev.parts[0].text}\n${turn.text}`.slice(0, MAX_TURN_CHARS * 2);
        } else {
            geminiHistory.push({ role: turn.role, parts: [{ text: turn.text }] });
        }
    }
    // Si el historial termina en 'user', combinarlo con el prompt actual o recortar para alternar limpio
    if (geminiHistory.length > 0 && geminiHistory[geminiHistory.length - 1].role === 'user') {
        geminiHistory.pop();
    }

    let sessionGeneration = null;
    if (body.sessionGeneration !== undefined && body.sessionGeneration !== null && body.sessionGeneration !== '') {
        const asNum = Number(body.sessionGeneration);
        if (Number.isInteger(asNum) && asNum >= 0 && asNum <= 1e9) {
            sessionGeneration = asNum;
        } else if (typeof body.sessionGeneration === 'string') {
            sessionGeneration = body.sessionGeneration.trim().slice(0, 64) || null;
        }
    }

    return {
        valid: true,
        value: {
            latestUserMessage,
            geminiHistory,
            snapshotSummary: normalizeSnapshotSummary(body.snapshotSummary),
            sessionGeneration
        }
    };
}

function buildVerifiedContextBlock({ isAdmin = false, clientId = null, clientData = null, snapshotSummary = '' }) {
    const lines = ['[CONTEXTO VERIFICADO EN SERVIDOR — SOLO LECTURA]'];
    if (isAdmin) {
        lines.push('Rol del usuario autenticado: contador administrador de SV Contabilidades.');
    } else {
        const estado = String((clientData && clientData.estado) || 'activo').trim().toLowerCase();
        const regimen = String((clientData && (clientData.regimenTributario || clientData.regimen)) || '').trim();
        const razonSocial = String((clientData && clientData.razonSocial) || '').trim();
        lines.push('Rol del usuario autenticado: cliente del portal SV Contabilidades.');
        if (razonSocial) lines.push(`Empresa verificada: ${razonSocial}`);
        if (clientId) lines.push(`RUT/Expediente verificado: ${clientId}`);
        lines.push(`Estado operativo verificado: ${estado}`);
        if (regimen && estado !== 'suspendido') {
            lines.push(`Régimen tributario registrado: ${regimen}`);
        }
        if (estado === 'suspendido') {
            lines.push('NOTA: Cuenta suspendida. No supongas ni muestres detalles operativos internos.');
            return lines.join('\n');
        }
    }

    if (snapshotSummary) {
        lines.push(`Resumen de negocio enviado por la app (referencial, no inventar datos faltantes): ${snapshotSummary}`);
    }
    return lines.join('\n');
}

function ensureSvClosing(replyText) {
    const clean = String(replyText || '').trim();
    if (!clean) return '';
    if (/sv contabilidades/i.test(clean)) {
        return clean;
    }
    return `${clean}\n\n${CLOSING_CONFIRMATION_NOTE}`;
}

function classifyProviderError(err) {
    if (err && err.code === 'ASSISTANT_TIMEOUT') {
        return {
            status: 504,
            code: 'ASSISTANT_TIMEOUT',
            error: 'El asistente remoto tardó demasiado en responder. Intenta nuevamente.'
        };
    }
    const msg = String((err && (err.message || err.code)) || '');
    if (/429|quota|rate[- ]limit|resource_exhausted/i.test(msg)) {
        return {
            status: 503,
            code: 'ASSISTANT_RATE_LIMITED',
            error: 'El asistente remoto está temporalmente saturado. Intenta nuevamente en unos momentos.'
        };
    }
    if (/api[- ]?key|unauthenticated|permission_denied|401|403/i.test(msg)) {
        return {
            status: 503,
            code: 'ASSISTANT_NOT_CONFIGURED',
            error: 'El asistente remoto no está disponible temporalmente.'
        };
    }
    return {
        status: 502,
        code: 'ASSISTANT_UPSTREAM_ERROR',
        error: 'No se pudo obtener respuesta del asistente remoto en este momento.'
    };
}

function runWithTimeout(promise, timeoutMs) {
    let timerId = null;
    const timeoutPromise = new Promise((_, reject) => {
        timerId = setTimeout(() => {
            const err = new Error('assistant_timeout');
            err.code = 'ASSISTANT_TIMEOUT';
            reject(err);
        }, timeoutMs);
        if (typeof timerId.unref === 'function') timerId.unref();
    });

    return Promise.race([promise, timeoutPromise]).finally(() => {
        if (timerId) clearTimeout(timerId);
    });
}

async function handleMobileAssistantChat({
    authUser = null,
    isAdmin = false,
    clientId = null,
    clientData = null,
    body = {},
    env = process.env,
    llmGenerate = null,
    googleGenerativeAIClass = null,
    errorSanitizer = null,
    logger = console
}) {
    if (!authUser || !authUser.uid) {
        return {
            status: 401,
            body: { success: false, code: 'SESSION_REQUIRED', error: 'Debes iniciar sesión para continuar.' }
        };
    }

    const validation = validateMobileAssistantPayload(body);
    if (!validation.valid) {
        return {
            status: validation.status,
            body: { success: false, code: validation.code, error: validation.error }
        };
    }

    const { latestUserMessage, geminiHistory, snapshotSummary } = validation.value;
    const contextBlock = buildVerifiedContextBlock({
        isAdmin: Boolean(isAdmin),
        clientId: isAdmin ? null : clientId,
        clientData: isAdmin ? null : clientData,
        snapshotSummary
    });
    const promptWithContext = `${contextBlock}\n\nPregunta del usuario:\n${latestUserMessage}`;
    const timeoutMs = resolveTimeoutMs(env);
    const modelName = resolveModelName(env);

    try {
        let rawReply = '';

        if (typeof llmGenerate === 'function') {
            rawReply = await runWithTimeout(
                Promise.resolve(llmGenerate({
                    modelName,
                    systemInstruction: SYSTEM_INSTRUCTION,
                    history: geminiHistory,
                    prompt: promptWithContext,
                    latestUserMessage,
                    contextBlock,
                    verifiedTenant: { isAdmin: Boolean(isAdmin), clienteId: isAdmin ? null : clientId }
                })),
                timeoutMs
            );
        } else {
            const apiKey = String((env && env.GEMINI_API_KEY) || '').trim();
            if (!isValidApiKey(apiKey) || typeof googleGenerativeAIClass !== 'function') {
                return {
                    status: 503,
                    body: {
                        success: false,
                        code: 'ASSISTANT_NOT_CONFIGURED',
                        error: 'El asistente remoto no está disponible temporalmente.'
                    }
                };
            }

            const genAI = new googleGenerativeAIClass(apiKey);
            const mobileModel = genAI.getGenerativeModel({
                model: modelName,
                systemInstruction: SYSTEM_INSTRUCTION
            });

            const chat = mobileModel.startChat({ history: geminiHistory });
            const result = await runWithTimeout(chat.sendMessage(promptWithContext), timeoutMs);
            rawReply = result && result.response && typeof result.response.text === 'function'
                ? result.response.text()
                : '';
        }

        const reply = ensureSvClosing(String(rawReply || '').replace(/```json\s*[\s\S]*?\s*```/gi, '').trim());
        if (!reply) {
            return {
                status: 502,
                body: {
                    success: false,
                    code: 'ASSISTANT_EMPTY_REPLY',
                    error: 'No se pudo obtener respuesta del asistente remoto en este momento.'
                }
            };
        }

        return {
            status: 200,
            body: {
                reply,
                source: 'REMOTE_MODEL'
            }
        };
    } catch (err) {
        const mapped = classifyProviderError(err);
        const safeDetail = errorSanitizer && typeof errorSanitizer.sanitizeForLog === 'function'
            ? errorSanitizer.sanitizeForLog(err)
            : mapped.code;
        if (logger && typeof logger.warn === 'function') {
            logger.warn(`[mobileAssistant] code=${mapped.code} detail=${safeDetail}`);
        }
        return {
            status: mapped.status,
            body: {
                success: false,
                code: mapped.code,
                error: mapped.error
            }
        };
    }
}

module.exports = {
    DEFAULT_MODEL_NAME,
    DEFAULT_TIMEOUT_MS,
    MAX_HISTORY_TURNS,
    MAX_TURN_CHARS,
    SYSTEM_INSTRUCTION,
    CLOSING_CONFIRMATION_NOTE,
    resolveModelName,
    resolveTimeoutMs,
    validateMobileAssistantPayload,
    buildVerifiedContextBlock,
    ensureSvClosing,
    handleMobileAssistantChat
};
