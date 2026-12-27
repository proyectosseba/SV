'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const mobileApi = require('./mobileApi.js');
const notificationsService = require('./notificationsService.js');
const clientDirectory = require('./js/clientDirectory.js');
const clientOnboarding = require('./clientOnboarding.js');
const honorariosDomain = require('./honorariosDomain.js');
const httpSecurity = require('./httpSecurity.js');
const errorSanitizer = require('./js/errorSanitizer.js');

function createInMemoryFirestore(initialCollections = {}) {
    const store = new Map();
    for (const [colPath, docs] of Object.entries(initialCollections)) {
        const colMap = new Map();
        for (const [id, data] of Object.entries(docs)) {
            colMap.set(id, { ...data });
        }
        store.set(colPath, colMap);
    }

    function ensureCol(colPath) {
        if (!store.has(colPath)) store.set(colPath, new Map());
        return store.get(colPath);
    }

    function makeSnap(entries) {
        const docs = entries.map(([id, data]) => ({
            id,
            exists: true,
            data: () => ({ ...data })
        }));
        return {
            empty: docs.length === 0,
            docs,
            forEach(fn) { docs.forEach(fn); }
        };
    }

    return {
        _store: store,
        collection(colPath) {
            return {
                async get() {
                    return makeSnap(Array.from(ensureCol(colPath).entries()));
                },
                where(field, op, value) {
                    const entries = Array.from(ensureCol(colPath).entries())
                        .filter(([, d]) => op === '==' && d && d[field] === value);
                    return {
                        async get() {
                            return makeSnap(entries);
                        },
                        limit(n) {
                            return {
                                async get() {
                                    return makeSnap(entries.slice(0, n));
                                }
                            };
                        }
                    };
                },
                doc(docId) {
                    return {
                        async get() {
                            const col = ensureCol(colPath);
                            const data = col.get(docId);
                            return {
                                id: docId,
                                exists: Boolean(data),
                                data: () => (data ? { ...data } : undefined)
                            };
                        },
                        async create(data) {
                            const col = ensureCol(colPath);
                            if (col.has(docId)) {
                                const err = new Error('Document already exists');
                                err.code = 6;
                                throw err;
                            }
                            col.set(docId, { ...data });
                        },
                        async set(data, options = {}) {
                            const col = ensureCol(colPath);
                            if (options.merge && col.has(docId)) {
                                col.set(docId, { ...col.get(docId), ...data });
                            } else {
                                col.set(docId, { ...data });
                            }
                        }
                    };
                }
            };
        }
    };
}

test('1. GET /api/mobile/client/snapshot aplica aislamiento multi-tenant (rechaza otro RUT con 403) y no filtra secretos', async () => {
    const db = createInMemoryFirestore({
        'clientes/77.756.756-8/periodos': {
            '2026-11': { periodo: '2026-11', estado: 'DECLARADO' },
            '2026-12': { periodo: '2026-12', estado: 'ABIERTO' }
        },
        'clientes/77.756.756-8/documentos': {
            doc1: {
                nombreArchivo: 'Factura_123.pdf',
                periodo: '2026-12',
                categoria: 'compras',
                estado: 'observado',
                driveFileId: 'SECRET_DRIVE_ID_999',
                pdfBase64: 'JVBERi0xLjQK...',
                fechaSubida: '2026-12-10T10:00:00.000Z'
            },
            doc2: {
                nombreArchivo: 'F29_Nov.pdf',
                periodo: '2026-11',
                categoria: 'f29',
                estado: 'clasificado',
                fechaSubida: '2026-12-01T10:00:00.000Z'
            }
        },
        'clientes/77.756.756-8/solicitudes': {
            sol1: { categoria: 'reportes', asunto: 'Necesito balance 2026', estado: 'pendiente', prioridad: 'alta', periodo: '2026-12', fecha: '2026-12-15T12:00:00.000Z' },
            sol2: { categoria: 'facturas', asunto: 'Cerrada', estado: 'resuelta', prioridad: 'baja', periodo: '2026-11', fecha: '2026-11-20T12:00:00.000Z' }
        },
        'clientes/77.756.756-8/notificaciones': {
            n1: { leida: false, titulo: 'F29 disponible' },
            n2: { leida: true, titulo: 'Antigua' }
        }
    });

    const clientData = {
        rut: '77.756.756-8',
        razonSocial: 'DogFun SpA',
        emailContacto: 'contacto@dogfun.cl',
        regimenTributario: 'PRO_PYME_GENERAL',
        estado: 'activo',
        onboardingCompleted: true
    };

    // Intento de leer otro RUT en query -> 403 CROSS_TENANT_FORBIDDEN
    const crossTenant = await mobileApi.buildClientSnapshot({
        db,
        clientId: '77.756.756-8',
        clientData,
        requestedRut: '77.777.777-9',
        clientDirectory,
        clientOnboarding,
        honorariosDomain
    });
    assert.equal(crossTenant.status, 403);
    assert.equal(crossTenant.body.code, 'CROSS_TENANT_FORBIDDEN');

    // Lectura propia (sin query o con propio RUT) -> 200 con datos acotados y sin secretos
    const ownSnap = await mobileApi.buildClientSnapshot({
        db,
        clientId: '77.756.756-8',
        clientData,
        requestedRut: '77756756-8',
        clientDirectory,
        clientOnboarding,
        honorariosDomain
    });
    assert.equal(ownSnap.status, 200);
    assert.equal(ownSnap.body.restricted, false);
    assert.equal(ownSnap.body.estadoOperativo, 'activo');
    assert.equal(ownSnap.body.onboardingCompleted, true);
    assert.equal(ownSnap.body.nextAction, 'PORTAL_READY');
    assert.equal(ownSnap.body.periodoActivo.periodo, '2026-12');
    assert.equal(ownSnap.body.documentosResumen.total, 2);
    assert.equal(ownSnap.body.documentosResumen.observados, 1);
    assert.equal(ownSnap.body.solicitudesAbiertas.total, 1);
    assert.equal(ownSnap.body.notificacionesNoLeidas, 1);
    assert.equal(/SECRET_DRIVE_ID_999|JVBERi0/.test(JSON.stringify(ownSnap.body)), false);
});

test('2. Snapshot móvil de cuenta suspendida (incluso con onboardingCompleted=false) devuelve estado bloqueado sin detalles sensibles ni bucle', async () => {
    const db = createInMemoryFirestore({
        'clientes/77.777.777-9/documentos': {
            docSecret: { nombreArchivo: 'Contrato_Confidencial.pdf', periodo: '2026-12', estado: 'recibido' }
        },
        'clientes/77.777.777-9/solicitudes': {
            solSecret: { asunto: 'Solicitud privada', estado: 'pendiente' }
        }
    });

    const suspendedSnap = await mobileApi.buildClientSnapshot({
        db,
        clientId: '77.777.777-9',
        clientData: {
            rut: '77.777.777-9',
            razonSocial: 'Michisfun Ltda',
            estado: 'suspendido',
            onboardingCompleted: false
        },
        clientDirectory,
        clientOnboarding,
        honorariosDomain
    });

    assert.equal(suspendedSnap.status, 200);
    assert.equal(suspendedSnap.body.restricted, true);
    assert.equal(suspendedSnap.body.blocked, true);
    assert.equal(suspendedSnap.body.readOnly, true);
    assert.equal(suspendedSnap.body.estadoOperativo, 'suspendido');
    assert.equal(suspendedSnap.body.nextAction, 'ACCOUNT_SUSPENDED');
    assert.equal(suspendedSnap.body.periodoActivo, null);
    assert.equal(suspendedSnap.body.documentosResumen, null);
    assert.equal(suspendedSnap.body.solicitudesAbiertas, null);
    assert.equal(/Contrato_Confidencial|Solicitud privada/.test(JSON.stringify(suspendedSnap.body)), false);
});

test('3. GET /api/mobile/admin/brief exige gate de administrador y devuelve brief de cartera o cliente en solo lectura', async () => {
    // Gate requireAdmin rechaza cliente no-admin con 403 ADMIN_REQUIRED
    let denyStatus = 0;
    let denyBody = null;
    httpSecurity.requireAdmin(
        { authUser: { uid: 'u-client' }, isAdmin: false },
        { status(c) { denyStatus = c; return this; }, json(b) { denyBody = b; return this; } },
        () => assert.fail('Cliente no admin no debe pasar requireAdmin')
    );
    assert.equal(denyStatus, 403);
    assert.equal(denyBody.code, 'ADMIN_REQUIRED');

    const db = createInMemoryFirestore({
        clientes: {
            '77.756.756-8': {
                rut: '77.756.756-8',
                razonSocial: 'DogFun SpA',
                nombreContacto: 'Ana',
                emailContacto: 'ana@dogfun.cl',
                regimenTributario: 'PRO_PYME_GENERAL',
                estado: 'activo',
                onboardingCompleted: true
            },
            '77.777.777-9': {
                rut: '77.777.777-9',
                razonSocial: 'Michisfun Ltda',
                regimenTributario: 'SEGUNDA_CATEGORIA_HONORARIOS',
                estado: 'pendiente_carpeta',
                onboardingCompleted: false
            }
        },
        alertas: {
            a1: { clienteId: '77.756.756-8', tipo: 'impuestos', severidad: 'alta', titulo: 'F29 pendiente', resuelta: false, fecha: '2026-12-18T10:00:00.000Z' }
        },
        solicitudesGlobales: {
            s1: { clienteId: '77.756.756-8', estado: 'pendiente', asunto: 'Certificado' }
        },
        'clientes/77.756.756-8/periodos': {
            '2026-12': { periodo: '2026-12', estado: 'ABIERTO' }
        },
        'clientes/77.756.756-8/documentos': {
            d1: { nombreArchivo: 'Doc1.pdf', periodo: '2026-12', estado: 'observado' }
        },
        'clientes/77.756.756-8/solicitudes': {
            s1: { categoria: 'reportes', asunto: 'Certificado', estado: 'pendiente', prioridad: 'alta', fecha: '2026-12-18T09:00:00.000Z' }
        },
        'clientes/77.756.756-8/impuestos': {
            '2026-12': { estado: 'BORRADOR', totalAPagar: 45000 }
        }
    });

    const findClientByIdentifier = async (rut) => {
        const snap = await db.collection('clientes').get();
        const found = snap.docs.find((d) => clientDirectory.isSameClientRut(d.id, rut));
        return found ? { id: found.id, data: found.data() } : null;
    };

    // Brief de cartera completa
    const portfolio = await mobileApi.buildAdminBrief({
        db,
        rut: '',
        findClientByIdentifier,
        clientDirectory,
        clientOnboarding,
        honorariosDomain
    });
    assert.equal(portfolio.status, 200);
    assert.equal(portfolio.body.mode, 'cartera');
    assert.equal(portfolio.body.cartera.totalClientes, 2);
    assert.equal(portfolio.body.cartera.activos, 1);
    assert.equal(portfolio.body.cartera.pendienteCarpeta, 1);
    assert.equal(portfolio.body.cartera.onboardingPendiente, 1);
    assert.equal(portfolio.body.cartera.alertasAbiertas, 1);
    assert.equal(portfolio.body.clientesPrioritarios[0].clienteId, '77.756.756-8');

    // Brief de cliente puntual (?rut=...)
    const clientBrief = await mobileApi.buildAdminBrief({
        db,
        rut: '777567568',
        findClientByIdentifier,
        clientDirectory,
        clientOnboarding,
        honorariosDomain
    });
    assert.equal(clientBrief.status, 200);
    assert.equal(clientBrief.body.mode, 'cliente');
    assert.equal(clientBrief.body.cliente.rut, '77.756.756-8');
    assert.equal(clientBrief.body.resumen.documentosObservados, 1);
    assert.equal(clientBrief.body.resumen.alertasPendientes, 1);
    assert.equal(clientBrief.body.resumen.f29.totalAPagar, 45000);
    assert.ok(clientBrief.body.proximasAcciones.length >= 2);

    // RUT inexistente -> 404
    const notFound = await mobileApi.buildAdminBrief({
        db,
        rut: '99.999.999-9',
        findClientByIdentifier,
        clientDirectory,
        clientOnboarding,
        honorariosDomain
    });
    assert.equal(notFound.status, 404);
    assert.equal(notFound.body.code, 'CLIENT_NOT_FOUND');
});

test('4. Gestión de tokens FCM: registro con deduplicación, limpieza con ownership y purga 404/410 + idempotencia eventKey', async () => {
    const db = createInMemoryFirestore();
    const tokenA = 'fcm_android_token_valid_example_1234567890_ABCDEF';
    const tokenStale = 'fcm_android_token_stale_example_9876543210_ZYXWVU';

    // Registro inicial + re-registro deduplicado
    const reg1 = await notificationsService.registerDeviceToken({
        db,
        uid: 'uid-cliente-1',
        role: 'client',
        clienteId: '77.756.756-8',
        payload: { token: tokenA, platform: 'android', appVersion: '1.0.0' }
    });
    assert.equal(reg1.status, 200);
    assert.equal(reg1.body.deduplicated, false);
    assert.equal(reg1.body.role, 'client');
    assert.equal(reg1.body.platform, 'android');

    const reg2 = await notificationsService.registerDeviceToken({
        db,
        uid: 'uid-cliente-1',
        role: 'client',
        clienteId: '77.756.756-8',
        payload: { token: tokenA, platform: 'android', appVersion: '1.0.1' }
    });
    assert.equal(reg2.status, 200);
    assert.equal(reg2.body.deduplicated, true);
    assert.equal(reg2.body.deviceId, reg1.body.deviceId);
    assert.equal(db._store.get('mobileDevices').size, 1);

    // Plataforma no soportada -> 422
    const badPlatform = await notificationsService.registerDeviceToken({
        db,
        uid: 'uid-cliente-1',
        role: 'client',
        payload: { token: tokenA, platform: 'windows_phone' }
    });
    assert.equal(badPlatform.status, 422);

    // Segundo token para el mismo cliente (que simulará 410 GONE al despachar)
    await notificationsService.registerDeviceToken({
        db,
        uid: 'uid-cliente-1',
        role: 'client',
        clienteId: '77.756.756-8',
        payload: { token: tokenStale, platform: 'android' }
    });

    // Otro usuario no puede desregistrar el token ajeno -> 403
    const forbiddenUnreg = await notificationsService.unregisterDeviceToken({
        db,
        uid: 'uid-otro-usuario',
        isAdmin: false,
        payload: { token: tokenA }
    });
    assert.equal(forbiddenUnreg.status, 403);

    // Despacho en modo mock con eventKey: envía una vez, purga el token 410 y deduplica el reintento
    let sendCalls = 0;
    const mockSender = async (msg) => {
        sendCalls += 1;
        return {
            successCount: 1,
            failureCount: 1,
            responses: msg.tokens.map((t) => (
                t === tokenStale
                    ? { success: false, error: { status: 410, code: 'messaging/registration-token-not-registered' } }
                    : { success: true }
            ))
        };
    };

    const firstPush = await notificationsService.dispatchNotification({
        db,
        mode: 'mock',
        mockSender,
        eventKey: 'client_notif:77.756.756-8:notif-001',
        targetRole: 'client',
        targetClienteId: '77.756.756-8',
        title: 'F29 listo',
        body: 'Tu declaración fue publicada.',
        data: { tipo: 'impuestos', secretToken: 'MUST_BE_STRIPPED' }
    });
    assert.equal(firstPush.dispatched, true);
    assert.equal(firstPush.deduplicated, false);
    assert.equal(firstPush.targetedDevices, 2);
    assert.equal(firstPush.purgedInvalidCount, 1);
    assert.equal(sendCalls, 1);

    // Verifica que el token obsoleto (410) quedó purgado (active: false, token: null)
    const staleDoc = db._store.get('mobileDevices').get(notificationsService.hashDeviceTokenId(tokenStale));
    assert.equal(staleDoc.active, false);
    assert.equal(staleDoc.token, null);

    // Reintento con mismo eventKey -> deduplicado sin re-enviar
    const duplicatePush = await notificationsService.dispatchNotification({
        db,
        mode: 'mock',
        mockSender,
        eventKey: 'client_notif:77.756.756-8:notif-001',
        targetRole: 'client',
        targetClienteId: '77.756.756-8',
        title: 'F29 listo',
        body: 'Tu declaración fue publicada.'
    });
    assert.equal(duplicatePush.deduplicated, true);
    assert.equal(duplicatePush.dispatched, false);
    assert.equal(sendCalls, 1);

    // Modo no-op (flag por defecto desactivado) no rompe nada y reserva eventKey
    const noopPush = await notificationsService.dispatchNotification({
        db,
        env: { FCM_PUSH_ENABLED: 'false' },
        eventKey: 'noop:evt:1',
        targetRole: 'client',
        targetClienteId: '77.756.756-8',
        title: 'Aviso',
        body: 'Sin push activo'
    });
    assert.equal(noopPush.skipped, true);
    assert.equal(noopPush.reason, 'push_disabled');

    // Unregister propio limpia el token activo
    const unregOk = await notificationsService.unregisterDeviceToken({
        db,
        uid: 'uid-cliente-1',
        isAdmin: false,
        payload: { token: tokenA }
    });
    assert.equal(unregOk.status, 200);
    assert.equal(unregOk.body.unregistered, true);
    assert.equal(db._store.get('mobileDevices').get(reg1.body.deviceId).active, false);
});

test('5. Integración en legacy/server.js: rutas móviles protegidas, admin gate en /api/mobile/admin/brief y /mcp intacto', async () => {
    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    assert.ok(serverSrc.includes("app.get('/api/mobile/client/snapshot'"));
    assert.ok(serverSrc.includes("app.get('/api/mobile/admin/brief', httpSecurity.requireAdmin"));
    assert.ok(serverSrc.includes("app.post('/api/mobile/devices/register'"));
    assert.ok(serverSrc.includes("app.post('/api/mobile/devices/unregister'"));

    const serverApp = require('./server.js');
    const srv = await new Promise((resolve) => {
        const s = serverApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
        const { port } = srv.address();
        const reqJson = (reqPath, method = 'GET') => new Promise((resolve, reject) => {
            const req = http.request({ host: '127.0.0.1', port, path: reqPath, method }, (res) => {
                let raw = '';
                res.setEncoding('utf8');
                res.on('data', (c) => { raw += c; });
                res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw }));
            });
            req.on('error', reject);
            req.end();
        });

        // Endpoints móviles requieren sesión Firebase (401 sin token)
        assert.equal((await reqJson('/api/mobile/client/snapshot', 'GET')).status, 401);
        assert.equal((await reqJson('/api/mobile/admin/brief', 'GET')).status, 401);
        assert.equal((await reqJson('/api/mobile/devices/register', 'POST')).status, 401);
        assert.equal((await reqJson('/api/mobile/devices/unregister', 'POST')).status, 401);

        // /mcp y discovery OAuth 2.0 siguen 100% intactos
        const mcpRes = await reqJson('/mcp', 'POST');
        assert.equal(mcpRes.status, 401);
        assert.match(mcpRes.headers['www-authenticate'], /resource_metadata=/);
        const prmRes = await reqJson('/.well-known/oauth-protected-resource/mcp', 'GET');
        assert.equal(prmRes.status, 200);
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});
