/**
 * Configuración PM2 para SV Contabilidades (`legacy/server.js`).
 *
 * Uso:
 *   pm2 start deploy/ecosystem.config.cjs --env production
 *   pm2 save
 *
 * Rotación recomendada (ejecutar una vez):
 *   pm2 install pm2-logrotate
 *   pm2 set pm2-logrotate:max_size 10M
 *   pm2 set pm2-logrotate:retain 14
 *   pm2 set pm2-logrotate:compress true
 *   pm2 set pm2-logrotate:dateFormat YYYY-MM-DD
 *
 * Nota de arquitectura: `instances: 1` es obligatorio mientras la caché de carpetas Drive
 * y el candado de idempotencia (`X-Idempotency-Key`) vivan en memoria del proceso.
 */
module.exports = {
    apps: [
        {
            name: 'sv-contabilidades-api',
            script: './legacy/server.js',
            cwd: '.',
            instances: 1,
            exec_mode: 'fork',
            watch: false,
            autorestart: true,
            max_restarts: 10,
            min_uptime: '15s',
            restart_delay: 3000,
            exp_backoff_restart_delay: 500,
            kill_timeout: 20000,
            max_memory_restart: '512M',
            merge_logs: true,
            time: true,
            out_file: './logs/sv-backend-out.log',
            error_file: './logs/sv-backend-err.log',
            env: {
                NODE_ENV: 'development',
                HOST: '127.0.0.1',
                PORT: 3000,
                TRUST_PROXY: 'false',
                SHUTDOWN_TIMEOUT_MS: 15000
            },
            env_production: {
                NODE_ENV: 'production',
                HOST: '127.0.0.1',
                PORT: 3000,
                TRUST_PROXY: 'true',
                SHUTDOWN_TIMEOUT_MS: 15000
            }
        }
    ]
};
