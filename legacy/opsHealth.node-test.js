const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');

const opsHealth = require('./opsHealth.js');
const errorSanitizer = require('./js/errorSanitizer.js');

const FORBIDDEN_HEALTH_LEAKS = /root-secret-folder|GOCSPX-|1\/\/0g|ya29\.|client_secret|refresh_token|C:\\Users\\|\/opt\//i;

test('1. /health devuelve 200 ok cuando Firestore y Google Drive OAuth están listos sin filtrar secretos', () => {
    const res = opsHealth.buildHealthStatus({
        db: { collection() {} },
        driveStorageAdapter: { isEnabled: () => true },
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_AUTH_MODE: 'oauth',
            DRIVE_ROOT_FOLDER_ID: 'root-secret-folder-12345',
            GOOGLE_OAUTH_CLIENT_ID: 'cid-123',
            GOOGLE_OAUTH_CLIENT_SECRET: 'GOCSPX-super-secret',
            GOOGLE_OAUTH_REFRESH_TOKEN: '1//0g-super-refresh'
        },
        uptimeSec: 125.8,
        isShuttingDown: false
    });

    assert.equal(res.httpStatus, 200);
    assert.equal(res.body.status, 'ok');
    assert.equal(res.body.uptimeSec, 125);
    assert.equal(res.body.checks.firestore, 'up');
    assert.deepEqual(res.body.checks.storage, {
        provider: 'google_drive',
        ready: true,
        authMode: 'oauth'
    });
    assert.equal(FORBIDDEN_HEALTH_LEAKS.test(JSON.stringify(res.body)), false);
});

test('2. /health devuelve 503 degraded si Firestore no está disponible o Drive está mal configurado', () => {
    const noFirestore = opsHealth.buildHealthStatus({
        db: null,
        driveStorageAdapter: { isEnabled: () => false },
        env: { DRIVE_STORAGE_ENABLED: 'false' },
        uptimeSec: 10
    });
    assert.equal(noFirestore.httpStatus, 503);
    assert.equal(noFirestore.body.status, 'degraded');
    assert.equal(noFirestore.body.checks.firestore, 'unavailable');

    const badDrive = opsHealth.buildHealthStatus({
        db: { collection() {} },
        driveStorageAdapter: { isEnabled: () => true },
        env: {
            DRIVE_STORAGE_ENABLED: 'true',
            DRIVE_AUTH_MODE: 'oauth',
            DRIVE_ROOT_FOLDER_ID: ''
        },
        uptimeSec: 10
    });
    assert.equal(badDrive.httpStatus, 503);
    assert.equal(badDrive.body.status, 'degraded');
    assert.equal(badDrive.body.checks.storage.ready, false);
    assert.equal(badDrive.body.checks.storage.authMode, 'misconfigured');
});

test('3. /health devuelve 503 draining durante apagado ordenado', () => {
    const draining = opsHealth.buildHealthStatus({
        db: { collection() {} },
        driveStorageAdapter: { isEnabled: () => false },
        uptimeSec: 50,
        isShuttingDown: true
    });
    assert.equal(draining.httpStatus, 503);
    assert.equal(draining.body.status, 'draining');
});

test('4. Apagado ordenado (SIGTERM/SIGINT) es idempotente y cierra el servidor HTTP limpiamente', () => {
    const logs = [];
    const exitCodes = [];
    let closeCalls = 0;

    const fakeServer = {
        close(cb) {
            closeCalls += 1;
            cb();
        }
    };

    const shutdown = opsHealth.createGracefulShutdown({
        server: fakeServer,
        logger: {
            info: (m) => logs.push(String(m)),
            error: (m) => logs.push(String(m))
        },
        timeoutMs: 2000,
        exitFn: (code) => exitCodes.push(code)
    });

    assert.equal(shutdown.isShuttingDown(), false);
    shutdown.trigger('SIGTERM');
    shutdown.trigger('SIGINT'); // segunda señal simultánea no debe duplicar close ni exit

    assert.equal(shutdown.isShuttingDown(), true);
    assert.equal(closeCalls, 1);
    assert.deepEqual(exitCodes, [0]);
    assert.ok(logs.some(l => l.includes('action=graceful_shutdown_start')));
    assert.ok(logs.some(l => l.includes('action=graceful_shutdown_complete')));
});

test('5. installProcessHandlers redacta secretos/cookies/rutas en unhandledRejection y dispara shutdown en uncaughtException', () => {
    const fakeProc = new EventEmitter();
    const errorLogs = [];
    const triggered = [];

    const uninstall = opsHealth.installProcessHandlers({
        proc: fakeProc,
        shutdown: { trigger: (sig) => triggered.push(sig) },
        sanitizeForLog: errorSanitizer.sanitizeForLog,
        logger: { error: (m) => errorLogs.push(String(m)) }
    });

    const prevRoot = process.env.DRIVE_ROOT_FOLDER_ID;
    process.env.DRIVE_ROOT_FOLDER_ID = '1TestRootSecretFolderId999';
    try {
        fakeProc.emit(
            'unhandledRejection',
            new Error('Fail Cookie: session=abc123; Bearer ya29.secretToken folder 1TestRootSecretFolderId999 at C:\\Users\\admin\\app.js')
        );
        fakeProc.emit('uncaughtException', new Error('Fatal crash with refresh_token=1//0g-leak-rt'));
    } finally {
        uninstall();
        if (prevRoot === undefined) delete process.env.DRIVE_ROOT_FOLDER_ID;
        else process.env.DRIVE_ROOT_FOLDER_ID = prevRoot;
    }

    const combined = errorLogs.join('\n');
    assert.ok(combined.includes('event=unhandledRejection'));
    assert.ok(combined.includes('event=uncaughtException'));
    assert.deepEqual(triggered, ['UNCAUGHT_EXCEPTION']);
    assert.equal(/abc123|ya29\.|1\/\/0g|1TestRootSecretFolderId999|C:\\Users\\/i.test(combined), false, `Fuga detectada en logs de proceso: ${combined}`);
});

test('6. Verificación de artefactos operativos (server.js, .gitignore y plantillas deploy/)', () => {
    const repoRoot = path.resolve(__dirname, '..');
    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    const gitignoreSrc = fs.readFileSync(path.join(repoRoot, '.gitignore'), 'utf8');

    assert.ok(serverSrc.includes("app.get('/health'"));
    assert.ok(serverSrc.includes('opsHealth.createGracefulShutdown'));
    assert.ok(serverSrc.includes('opsHealth.installProcessHandlers'));
    assert.ok(serverSrc.includes('httpServer.keepAliveTimeout'));
    assert.ok(serverSrc.includes("app.get('/api/documentos/ver/:documentoId'"));

    assert.ok(gitignoreSrc.includes('.env.*'));
    assert.ok(gitignoreSrc.includes('!.env.example'));
    assert.ok(gitignoreSrc.includes('*.log'));
    assert.ok(gitignoreSrc.includes('legacy/uploads/clientes/'));

    for (const rel of [
        'deploy/ecosystem.config.cjs',
        'deploy/sv-contabilidades.service',
        'deploy/nginx-sv.conf',
        'deploy/Caddyfile'
    ]) {
        assert.ok(fs.existsSync(path.join(repoRoot, rel)), `Falta artefacto operativo: ${rel}`);
    }
});
