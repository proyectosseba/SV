/**
 * @module opsHealth
 * @description Salud del servicio (`/health`), apagado ordenado (`SIGTERM`/`SIGINT`) y manejadores
 *              saneados de errores de proceso para operación en producción (PM2 / systemd / reverse proxy).
 *
 * Garantías:
 * - `/health` responde sin requerir autenticación ni consumir cuota externa, y nunca expone
 *   secretos, tokens, `DRIVE_ROOT_FOLDER_ID`, correos ni rutas absolutas del servidor.
 * - Ante `SIGTERM`/`SIGINT`, marca el servicio en estado `draining` (HTTP 503 en `/health`) y
 *   espera el cierre ordenado de conexiones HTTP activas (p. ej. subidas PDF en curso) antes de salir.
 */

'use strict';

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 15000;

function inspectStorageReadiness(driveStorageAdapter, env = process.env) {
    const driveEnabled = Boolean(driveStorageAdapter && typeof driveStorageAdapter.isEnabled === 'function' && driveStorageAdapter.isEnabled());
    if (!driveEnabled) {
        return {
            provider: 'local',
            driveEnabled: false,
            ready: true,
            authMode: 'local'
        };
    }

    const hasRootFolder = Boolean(String(env.DRIVE_ROOT_FOLDER_ID || '').trim());
    if (!hasRootFolder) {
        return {
            provider: 'google_drive',
            driveEnabled: true,
            ready: false,
            authMode: 'misconfigured'
        };
    }

    let authMode = 'configured';
    try {
        const hasOAuth = Boolean(
            String(env.GOOGLE_OAUTH_CLIENT_ID || '').trim() &&
            String(env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim() &&
            String(env.GOOGLE_OAUTH_REFRESH_TOKEN || '').trim()
        );
        const hasSa = Boolean(
            String(env.GOOGLE_DRIVE_SERVICE_ACCOUNT_JSON || '').trim() ||
            String(env.GOOGLE_APPLICATION_CREDENTIALS || '').trim()
        );
        const rawMode = String(env.DRIVE_AUTH_MODE || 'auto').trim().toLowerCase();

        if (rawMode === 'oauth') {
            authMode = hasOAuth ? 'oauth' : 'misconfigured';
        } else if (rawMode === 'service_account') {
            authMode = hasSa ? 'service_account' : 'misconfigured';
        } else if (hasOAuth) {
            authMode = 'oauth';
        } else if (hasSa) {
            authMode = 'service_account';
        } else {
            authMode = 'misconfigured';
        }
    } catch (_) {
        authMode = 'misconfigured';
    }

    return {
        provider: 'google_drive',
        driveEnabled: true,
        ready: authMode !== 'misconfigured',
        authMode
    };
}

/**
 * Construye respuesta de `/health` (200 `ok` o 503 `degraded` / `draining`) sin filtrar datos sensibles.
 */
function buildHealthStatus({
    db = null,
    driveStorageAdapter = null,
    env = process.env,
    uptimeSec = 0,
    isShuttingDown = false
} = {}) {
    const firestoreReady = Boolean(db);
    const storage = inspectStorageReadiness(driveStorageAdapter, env);

    let status = 'ok';
    let httpStatus = 200;

    if (isShuttingDown) {
        status = 'draining';
        httpStatus = 503;
    } else if (!firestoreReady || !storage.ready) {
        status = 'degraded';
        httpStatus = 503;
    }

    return {
        httpStatus,
        body: {
            status,
            service: 'sv-contabilidades-backend',
            uptimeSec: Math.max(0, Math.floor(Number(uptimeSec) || 0)),
            checks: {
                firestore: firestoreReady ? 'up' : 'unavailable',
                storage: {
                    provider: storage.provider,
                    ready: storage.ready,
                    authMode: storage.authMode
                }
            }
        }
    };
}

/**
 * Crea un controlador idempotente de apagado ordenado para `SIGTERM` / `SIGINT`.
 */
function createGracefulShutdown({
    server,
    logger = console,
    timeoutMs = DEFAULT_SHUTDOWN_TIMEOUT_MS,
    onShutdownStart = null,
    exitFn = (code) => process.exit(code)
} = {}) {
    let shuttingDown = false;

    function isShuttingDown() {
        return shuttingDown;
    }

    function trigger(signal = 'SIGTERM') {
        if (shuttingDown) return;
        shuttingDown = true;

        if (typeof onShutdownStart === 'function') {
            try { onShutdownStart(signal); } catch (_) { /* noop */ }
        }

        if (logger && typeof logger.info === 'function') {
            logger.info(`[ops] signal=${signal} action=graceful_shutdown_start timeoutMs=${timeoutMs}`);
        }

        const safeTimeout = Math.max(1000, Number(timeoutMs) || DEFAULT_SHUTDOWN_TIMEOUT_MS);
        const forceTimer = setTimeout(() => {
            if (logger && typeof logger.error === 'function') {
                logger.error(`[ops] signal=${signal} action=graceful_shutdown_timeout forcing_exit=1`);
            }
            exitFn(1);
        }, safeTimeout);
        if (typeof forceTimer.unref === 'function') {
            forceTimer.unref();
        }

        if (server && typeof server.close === 'function') {
            server.close((closeErr) => {
                clearTimeout(forceTimer);
                if (closeErr) {
                    if (logger && typeof logger.error === 'function') {
                        logger.error(`[ops] signal=${signal} action=server_close_error`);
                    }
                    exitFn(1);
                    return;
                }
                if (logger && typeof logger.info === 'function') {
                    logger.info(`[ops] signal=${signal} action=graceful_shutdown_complete`);
                }
                exitFn(0);
            });
            return;
        }

        clearTimeout(forceTimer);
        exitFn(0);
    }

    return {
        isShuttingDown,
        trigger
    };
}

function installProcessHandlers({
    proc = process,
    shutdown,
    sanitizeForLog,
    logger = console
} = {}) {
    const safeFormat = typeof sanitizeForLog === 'function'
        ? sanitizeForLog
        : () => 'internal_process_error';

    const onSigTerm = () => shutdown && shutdown.trigger('SIGTERM');
    const onSigInt = () => shutdown && shutdown.trigger('SIGINT');
    const onUnhandledRejection = (reason) => {
        if (logger && typeof logger.error === 'function') {
            logger.error(`[ops] event=unhandledRejection motivo=${safeFormat(reason)}`);
        }
    };
    const onUncaughtException = (err) => {
        if (logger && typeof logger.error === 'function') {
            logger.error(`[ops] event=uncaughtException motivo=${safeFormat(err)}`);
        }
        if (shutdown && typeof shutdown.trigger === 'function') {
            shutdown.trigger('UNCAUGHT_EXCEPTION');
        }
    };

    proc.on('SIGTERM', onSigTerm);
    proc.on('SIGINT', onSigInt);
    proc.on('unhandledRejection', onUnhandledRejection);
    proc.on('uncaughtException', onUncaughtException);

    return () => {
        proc.off('SIGTERM', onSigTerm);
        proc.off('SIGINT', onSigInt);
        proc.off('unhandledRejection', onUnhandledRejection);
        proc.off('uncaughtException', onUncaughtException);
    };
}

module.exports = {
    DEFAULT_SHUTDOWN_TIMEOUT_MS,
    inspectStorageReadiness,
    buildHealthStatus,
    createGracefulShutdown,
    installProcessHandlers
};
