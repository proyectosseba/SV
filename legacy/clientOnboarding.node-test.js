'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const clientOnboarding = require('./clientOnboarding.js');
const mcpServer = require('./mcpServer.js');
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

    return {
        _store: store,
        collection(colPath) {
            return {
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
                },
                where(field, op, value) {
                    return {
                        limit(n) {
                            return {
                                async get() {
                                    const col = ensureCol(colPath);
                                    const matched = [];
                                    for (const [id, data] of col.entries()) {
                                        if (op === '==' && data && data[field] === value) {
                                            matched.push({ id, exists: true, data: () => ({ ...data }) });
                                            if (matched.length >= n) break;
                                        }
                                    }
                                    return {
                                        empty: matched.length === 0,
                                        docs: matched
                                    };
                                }
                            };
                        }
                    };
                }
            };
        }
    };
}

test('1. Alta de cliente valida RUT Módulo 11, fuerza role="client" (no escalable) y estado="pendiente_carpeta" con estructura Firestore + Drive', async () => {
    const db = createInMemoryFirestore();
    const driveCalls = [];
    const fakeDrive = {
        isEnabled: () => true,
        async ensureFolderHierarchy(clienteId, periodo, subfolder) {
            driveCalls.push({ clienteId, periodo, subfolder });
            return 'folder-id-123';
        }
    };

    // RUT inválido (Módulo 11) -> 422
    const badRut = await clientOnboarding.registerOrResumeClient({
        db,
        driveStorageAdapter: fakeDrive,
        authUser: { uid: 'uid-google-1', email: 'cliente@empresa.cl', firebase: { sign_in_provider: 'google.com' } },
        payload: {
            rut: '77.777.777-8',
            razonSocial: 'Empresa Prueba SpA',
            contacto: 'Ana Pérez'
        }
    });
    assert.equal(badRut.status, 422);
    assert.equal(badRut.body.code, 'INVALID_REGISTRATION_DATA');

    // Intento de escalar rol a admin o activar/completar onboarding desde el payload
    const created = await clientOnboarding.registerOrResumeClient({
        db,
        driveStorageAdapter: fakeDrive,
        authUser: { uid: 'uid-google-1', email: 'cliente@empresa.cl', firebase: { sign_in_provider: 'google.com' } },
        payload: {
            rut: '777777777',
            razonSocial: 'Empresa Prueba SpA',
            contacto: 'Ana Pérez',
            role: 'admin',
            isAdmin: true,
            estado: 'activo',
            onboardingCompleted: true,
            onboardingCompletado: true
        },
        now: new Date('2026-12-26T12:00:00Z')
    });

    assert.equal(created.status, 201);
    assert.equal(created.body.success, true);
    assert.equal(created.body.idempotent, false);
    assert.equal(created.body.role, 'client');
    assert.equal(created.body.clienteId, '77.777.777-7');
    assert.equal(created.body.estado, 'pendiente_carpeta');
    assert.equal(created.body.onboardingCompleted, false);
    assert.equal(created.body.storageProvisioned.driveProvisioned, true);

    // Persistencia en Firestore: rol forzado, estado pendiente_carpeta y estructura base
    const storedClient = db._store.get('clientes').get('77.777.777-7');
    assert.equal(storedClient.role, 'client');
    assert.equal(storedClient.estado, 'pendiente_carpeta');
    assert.equal(storedClient.onboardingCompleted, false);
    assert.equal(storedClient.onboardingCompletado, false);
    assert.equal(storedClient.isAdmin, undefined);

    const basePeriodo = db._store.get('clientes/77.777.777-7/periodos').get('2026-12');
    assert.equal(basePeriodo.estado, 'ABIERTO');
    const baseConfig = db._store.get('clientes/77.777.777-7/configuracion').get('portal');
    assert.ok(Array.isArray(baseConfig.carpetasBase) && baseConfig.carpetasBase.includes('documentos'));
    assert.deepEqual(driveCalls, [{ clienteId: '77.777.777-7', periodo: '2026-12', subfolder: 'documentos' }]);

    // Cuenta admin no puede auto-registrarse como cliente -> 403
    const adminAttempt = await clientOnboarding.registerOrResumeClient({
        db,
        authUser: { uid: 'uid-admin', email: 'admin@sv.cl' },
        isAdmin: true,
        payload: { rut: '76.111.111-K', razonSocial: 'Admin Test', contacto: 'Admin' }
    });
    assert.equal(adminAttempt.status, 403);
    assert.equal(adminAttempt.body.code, 'ADMIN_CANNOT_SELF_REGISTER_CLIENT');
});

test('2. Idempotencia, reanudación y bloqueo de duplicados (mismo UID reanuda 200; otro UID o distinto RUT -> 409)', async () => {
    const db = createInMemoryFirestore();

    const first = await clientOnboarding.registerOrResumeClient({
        db,
        authUser: { uid: 'uid-google-1', email: 'cliente@empresa.cl', firebase: { sign_in_provider: 'google.com' } },
        payload: {
            rut: '77.777.777-7',
            razonSocial: 'Empresa Demo SpA',
            contacto: 'Carlos Soto'
        },
        now: new Date('2026-12-26T12:00:00Z')
    });
    assert.equal(first.status, 201);

    // Reintento / reanudación del mismo usuario con el mismo RUT -> 200 idempotente sin duplicar
    const resumed = await clientOnboarding.registerOrResumeClient({
        db,
        authUser: { uid: 'uid-google-1', email: 'cliente@empresa.cl', firebase: { sign_in_provider: 'google.com' } },
        payload: {
            rut: '777777777',
            razonSocial: 'Empresa Demo SpA',
            contacto: 'Carlos Soto',
            role: 'admin'
        },
        now: new Date('2026-12-26T12:05:00Z')
    });
    assert.equal(resumed.status, 200);
    assert.equal(resumed.body.idempotent, true);
    assert.equal(resumed.body.resumed, true);
    assert.equal(resumed.body.role, 'client');
    assert.equal(resumed.body.onboardingCompleted, false);
    assert.equal(db._store.get('clientes').size, 1);

    // Otro usuario intentando reclamar el mismo RUT -> 409 DUPLICATE_RUT
    const dupRut = await clientOnboarding.registerOrResumeClient({
        db,
        authUser: { uid: 'uid-google-2', email: 'intruso@otro.cl', firebase: { sign_in_provider: 'google.com' } },
        payload: {
            rut: '77.777.777-7',
            razonSocial: 'Otra Empresa',
            contacto: 'Otro'
        }
    });
    assert.equal(dupRut.status, 409);
    assert.equal(dupRut.body.code, 'DUPLICATE_RUT');

    // Mismo usuario intentando registrar un segundo RUT distinto -> 409 DUPLICATE_ACCOUNT
    const dupAccount = await clientOnboarding.registerOrResumeClient({
        db,
        authUser: { uid: 'uid-google-1', email: 'cliente@empresa.cl', firebase: { sign_in_provider: 'google.com' } },
        payload: {
            rut: '11.111.111-1',
            razonSocial: 'Segunda Empresa',
            contacto: 'Carlos Soto'
        }
    });
    assert.equal(dupAccount.status, 409);
    assert.equal(dupAccount.body.code, 'DUPLICATE_ACCOUNT');
});

test('3. Alta con correo/contraseña rechaza correo o RUT duplicado y revierte Auth ante error', async () => {
    const db = createInMemoryFirestore();
    const createdEmails = new Set();
    const deletedUids = [];
    const fakeAuth = {
        async createUser({ email }) {
            if (createdEmails.has(email)) {
                const err = new Error('Email exists');
                err.code = 'auth/email-already-exists';
                throw err;
            }
            createdEmails.add(email);
            return { uid: `uid-${createdEmails.size}` };
        },
        async deleteUser(uid) {
            deletedUids.push(uid);
        }
    };

    const ok = await clientOnboarding.registerOrResumeClient({
        db,
        auth: fakeAuth,
        payload: {
            rut: '77.777.777-7',
            razonSocial: 'Comercial Norte SpA',
            contacto: 'María Díaz',
            email: 'maria@norte.cl',
            password: 'Clave-Super-Segura-2026!',
            role: 'admin'
        }
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.body.role, 'client');
    assert.equal(ok.body.estado, 'pendiente_carpeta');
    assert.equal(ok.body.onboardingCompleted, false);

    // Mismo RUT -> 409 DUPLICATE_RUT
    const dupRut = await clientOnboarding.registerOrResumeClient({
        db,
        auth: fakeAuth,
        payload: {
            rut: '777777777',
            razonSocial: 'Comercial Norte SpA',
            contacto: 'María Díaz',
            email: 'otra@norte.cl',
            password: 'Clave-Super-Segura-2026!'
        }
    });
    assert.equal(dupRut.status, 409);
    assert.equal(dupRut.body.code, 'DUPLICATE_RUT');

    // Mismo correo con RUT válido distinto -> 409 DUPLICATE_EMAIL
    const dupEmail = await clientOnboarding.registerOrResumeClient({
        db,
        auth: fakeAuth,
        payload: {
            rut: '11.111.111-1',
            razonSocial: 'Otra SpA',
            contacto: 'María Díaz',
            email: 'maria@norte.cl',
            password: 'Clave-Super-Segura-2026!'
        }
    });
    assert.equal(dupEmail.status, 409);
    assert.equal(dupEmail.body.code, 'DUPLICATE_EMAIL');
    assert.deepEqual(deletedUids, []);
});

test('4. Completar onboarding marca onboardingCompleted=true sin escalar rol ni auto-activar cuenta suspendida (idempotente)', async () => {
    const db = createInMemoryFirestore({
        clientes: {
            '77.777.777-7': {
                rut: '77.777.777-7',
                razonSocial: 'Empresa Demo SpA',
                role: 'client',
                estado: 'pendiente_carpeta',
                onboardingCompleted: false,
                onboardingCompletado: false
            }
        }
    });

    const failingDrive = {
        isEnabled: () => true,
        async ensureFolderHierarchy() {
            throw new Error('Drive timeout with token ya29.secret');
        }
    };
    const warnLogs = [];
    const complete1 = await clientOnboarding.completeClientOnboarding({
        db,
        driveStorageAdapter: failingDrive,
        errorSanitizer,
        logger: { warn: (m) => warnLogs.push(String(m)) },
        clientId: '77.777.777-7',
        clientData: db._store.get('clientes').get('77.777.777-7'),
        payload: {
            giro: 'Asesorías tecnológicas',
            estructura: 'SpA',
            regimenTributario: 'PRO_PYME_GENERAL',
            afectoIva: true,
            tieneTrabajadores: false,
            tramoVentas: 'Menos de 2.400 UF',
            role: 'admin',
            estado: 'activo'
        }
    });

    assert.equal(complete1.status, 200);
    assert.equal(complete1.body.onboardingCompleted, true);
    assert.equal(complete1.body.alreadyCompleted, false);
    assert.equal(complete1.body.role, 'client');
    assert.equal(complete1.body.estado, 'pendiente_carpeta');
    assert.equal(complete1.body.storageProvisioned.driveProvisioned, false);
    assert.equal(/ya29\.secret/.test(warnLogs.join('\n')), false, 'No debe filtrar tokens en aviso de Drive');

    const storedAfter = db._store.get('clientes').get('77.777.777-7');
    assert.equal(storedAfter.onboardingCompleted, true);
    assert.equal(storedAfter.onboardingCompletado, true);
    assert.equal(storedAfter.role, 'client');
    assert.equal(storedAfter.estado, 'pendiente_carpeta');

    // Reanudación / reenvío idempotente
    const complete2 = await clientOnboarding.completeClientOnboarding({
        db,
        clientId: '77.777.777-7',
        clientData: storedAfter,
        payload: {
            giro: 'Asesorías tecnológicas e IA',
            estructura: 'SpA',
            regimenTributario: 'PRO_PYME_GENERAL',
            afectoIva: true,
            tieneTrabajadores: true
        }
    });
    assert.equal(complete2.status, 200);
    assert.equal(complete2.body.alreadyCompleted, true);
    assert.equal(complete2.body.onboardingCompleted, true);
    assert.equal(complete2.body.role, 'client');
});

test('5. Integración UI/Router: login.html y cliente.html redirigen a /onboarding si onboardingCompleted=false, /onboarding responde 200 y MCP sigue intacto', async () => {
    const loginHtml = fs.readFileSync(path.join(__dirname, 'login.html'), 'utf8');
    const clienteHtml = fs.readFileSync(path.join(__dirname, 'cliente.html'), 'utf8');
    const onboardingHtml = fs.readFileSync(path.join(__dirname, 'onboarding.html'), 'utf8');

    assert.ok(loginHtml.includes('google-register-client'), 'login.html debe ofrecer registro de cliente con Google');
    assert.ok(loginHtml.includes('/api/client/register'), 'login.html debe consumir /api/client/register');
    assert.ok(loginHtml.includes('session.onboardingCompleted === false'), 'login.html debe redirigir a /onboarding si onboardingCompleted es false');
    assert.ok(clienteHtml.includes('session.onboardingCompleted === false'), 'cliente.html debe redirigir a /onboarding si onboardingCompleted es false');
    assert.ok(onboardingHtml.includes('/api/client/onboarding/complete'), 'onboarding.html debe completar onboarding vía /api/client/onboarding/complete');

    const serverApp = require('./server.js');
    const srv = await new Promise((resolve) => {
        const s = serverApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
        const { port } = srv.address();
        const get = (reqPath) => new Promise((resolve, reject) => {
            http.get({ host: '127.0.0.1', port, path: reqPath }, (res) => {
                let raw = '';
                res.setEncoding('utf8');
                res.on('data', (c) => { raw += c; });
                res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, raw }));
            }).on('error', reject);
        });

        const onboardingRes = await get('/onboarding');
        assert.equal(onboardingRes.status, 200);
        assert.match(onboardingRes.headers['content-type'], /text\/html/);

        const mcpRes = await get('/mcp');
        assert.equal(mcpRes.status, 401);
        assert.match(mcpRes.headers['www-authenticate'], /resource_metadata=/);
    } finally {
        await new Promise((resolve) => srv.close(resolve));
    }
});

test('6. Consistencia de emailContacto en Google Auth (fallback y buzón distinto), reanudación y compatibilidad con buscar_clientes', async () => {
    const db = createInMemoryFirestore();

    // 6a. Google Auth sin emailContacto -> usa correo de Auth como fallback y guarda campos de buscar_clientes
    const defaultContact = await clientOnboarding.registerOrResumeClient({
        db,
        authUser: { uid: 'uid-g-default', email: 'dueno@pyme.cl', name: 'Luis Mora', firebase: { sign_in_provider: 'google.com' } },
        payload: {
            rut: '77.777.777-7',
            razonSocial: 'Pyme Uno SpA',
            giro: 'Servicios contables'
        }
    });
    assert.equal(defaultContact.status, 201);
    assert.equal(defaultContact.body.email, 'dueno@pyme.cl');
    assert.equal(defaultContact.body.emailContacto, 'dueno@pyme.cl');

    const storedDefault = db._store.get('clientes').get('77.777.777-7');
    assert.equal(storedDefault.email, 'dueno@pyme.cl');
    assert.equal(storedDefault.emailContacto, 'dueno@pyme.cl');
    assert.equal(storedDefault.regimen, 'PRO_PYME_GENERAL');
    const mcpView1 = mcpServer.sanitizeClientRecord('77.777.777-7', storedDefault);
    assert.equal(mcpView1.emailContacto, 'dueno@pyme.cl');
    assert.equal(mcpView1.razonSocial, 'Pyme Uno SpA');
    assert.equal(mcpView1.estado, 'pendiente_carpeta');
    assert.equal(mcpView1.regimen, 'PRO_PYME_GENERAL');

    // 6b. Google Auth con buzón distinto en emailContacto -> conserva email Auth y persiste emailContacto distinto
    const distinctContact = await clientOnboarding.registerOrResumeClient({
        db,
        authUser: { uid: 'uid-g-distinct', email: 'personal@gmail.com', name: 'Sofía Ruiz', firebase: { sign_in_provider: 'google.com' } },
        payload: {
            rut: '11.111.111-1',
            razonSocial: 'Pyme Dos Ltda',
            contacto: 'Sofía Ruiz',
            emailContacto: 'facturacion@pymedos.cl'
        }
    });
    assert.equal(distinctContact.status, 201);
    assert.equal(distinctContact.body.email, 'personal@gmail.com');
    assert.equal(distinctContact.body.emailContacto, 'facturacion@pymedos.cl');
    const storedDistinct = db._store.get('clientes').get('11.111.111-1');
    assert.equal(storedDistinct.email, 'personal@gmail.com');
    assert.equal(storedDistinct.emailContacto, 'facturacion@pymedos.cl');

    // 6c. Reanudación de documento previo sin emailContacto -> lo rellena automáticamente en Firestore
    db._store.get('clientes').set('22.222.222-2', {
        rut: '22.222.222-2',
        razonSocial: 'Pyme Previa SpA',
        email: 'admin.previa@gmail.com',
        authUid: 'uid-g-resume',
        estado: 'pendiente_carpeta',
        onboardingCompleted: false
    });
    const resumed = await clientOnboarding.registerOrResumeClient({
        db,
        authUser: { uid: 'uid-g-resume', email: 'admin.previa@gmail.com', firebase: { sign_in_provider: 'google.com' } },
        payload: {
            rut: '22.222.222-2',
            razonSocial: 'Pyme Previa SpA',
            contacto: 'Pedro Vera',
            emailContacto: 'contacto@pymeprevia.cl'
        }
    });
    assert.equal(resumed.status, 200);
    assert.equal(resumed.body.resumed, true);
    assert.equal(resumed.body.emailContacto, 'contacto@pymeprevia.cl');
    const storedResumed = db._store.get('clientes').get('22.222.222-2');
    assert.equal(storedResumed.emailContacto, 'contacto@pymeprevia.cl');
    assert.equal(storedResumed.regimen, 'PRO_PYME_GENERAL');
});

test('7. Cuentas suspendidas (incluso con onboardingCompleted=false) muestran estado bloqueado sin bucle de redirección', async () => {
    const loginHtml = fs.readFileSync(path.join(__dirname, 'login.html'), 'utf8');
    const clienteHtml = fs.readFileSync(path.join(__dirname, 'cliente.html'), 'utf8');
    const onboardingHtml = fs.readFileSync(path.join(__dirname, 'onboarding.html'), 'utf8');

    // cliente.html jamás redirige a /onboarding si la cuenta está suspendida
    assert.match(clienteHtml, /const isSuspended = session\.estado === 'suspendido' \|\| session\.estadoOperativo === 'suspendido'/);
    assert.ok(clienteHtml.includes("if (session.role === 'client' && !isSuspended && session.onboardingCompleted === false)"));

    // onboarding.html renderiza #step-account-suspended en vez de redirigir en bucle
    assert.ok(onboardingHtml.includes('id="step-account-suspended"'));
    assert.ok(onboardingHtml.includes("if (session.role === 'client' && isSuspendedSession(session))"));
    assert.ok(onboardingHtml.includes('showSuspendedView(session)'));

    // login.html distingue cuentas suspendidas para evitar bucles
    assert.match(loginHtml, /const isSuspended = session\.estado === 'suspendido' \|\| session\.estadoOperativo === 'suspendido'/);

    // Backend: completeClientOnboarding nunca promueve una cuenta suspendida a activo
    const db = createInMemoryFirestore({
        clientes: {
            '77.777.777-7': {
                rut: '77.777.777-7',
                razonSocial: 'Suspendida SpA',
                email: 'susp@empresa.cl',
                role: 'client',
                estado: 'suspendido',
                onboardingCompleted: false
            }
        }
    });
    const res = await clientOnboarding.completeClientOnboarding({
        db,
        clientId: '77.777.777-7',
        clientData: db._store.get('clientes').get('77.777.777-7'),
        payload: {
            giro: 'Comercio',
            afectoIva: true,
            tieneTrabajadores: false,
            estado: 'activo',
            role: 'admin'
        }
    });
    assert.equal(res.body.estado, 'suspendido');
    assert.equal(res.body.role, 'client');
});

test('8. Manejo UX y seguridad de 409 DUPLICATE_RUT en onboarding.html y login.html (Google) sin filtrar datos sensibles', async () => {
    const db = createInMemoryFirestore({
        clientes: {
            '77.777.777-7': {
                rut: '77.777.777-7',
                razonSocial: 'Titular Original SpA',
                email: 'titular.privado@secreto.cl',
                emailContacto: 'titular.privado@secreto.cl',
                authUid: 'uid-dueno-original-999',
                role: 'client',
                estado: 'activo'
            }
        }
    });

    const dupResp = await clientOnboarding.registerOrResumeClient({
        db,
        authUser: { uid: 'uid-google-nuevo', email: 'nuevo@gmail.com', firebase: { sign_in_provider: 'google.com' } },
        payload: {
            rut: '777777777',
            razonSocial: 'Intento Duplicado',
            contacto: 'Otro Usuario'
        }
    });
    assert.equal(dupResp.status, 409);
    assert.equal(dupResp.body.code, 'DUPLICATE_RUT');
    const serialized = JSON.stringify(dupResp.body);
    assert.equal(/titular\.privado|uid-dueno-original/i.test(serialized), false, '409 DUPLICATE_RUT no debe exponer datos del titular');

    const onboardingHtml = fs.readFileSync(path.join(__dirname, 'onboarding.html'), 'utf8');
    const loginHtml = fs.readFileSync(path.join(__dirname, 'login.html'), 'utf8');
    assert.ok(onboardingHtml.includes("resp.status === 409 && data.code === 'DUPLICATE_RUT'"));
    assert.ok(onboardingHtml.includes('contacta al estudio contable'));
    assert.ok(loginHtml.includes("response.status === 409 && result.code === 'DUPLICATE_RUT'"));
    assert.ok(loginHtml.includes('contacta al estudio contable'));
});
