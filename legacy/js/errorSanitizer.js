/**
 * @module errorSanitizer (SVErrorSanitizer)
 * @description Helper compartido (UMD: navegador + Node) que sanitiza errores y administra la expiración de sesión.
 *
 * Garantías de seguridad:
 * - Ningún código interno (`auth/*`), mensaje del SDK de Firebase, token Bearer, JWT, credencial ni stack trace
 *   llega a la UI (tablas, toasts, alertas, modales) ni a las respuestas JSON de la API.
 * - `sanitizeForLog(err)` redacta tokens/secretos antes de escribir logs en el servidor.
 * - `handleExpiredSession(opts)` es idempotente (`__svSessionExpiredHandled`): al detectar expiración de token
 *   o HTTP 401 limpia cachés del tenant en memoria, borra claves locales (`localStorage`/`sessionStorage`), cierra
 *   sesión local de Firebase y muestra un único aviso con acción de reingreso sin bucles de reintento.
 *
 * Efectos secundarios (navegador): Limpia `localStorage`/`sessionStorage`, invoca `auth.signOut()` y monta el modal de reingreso.
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.SVErrorSanitizer = factory();
    }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const DEFAULT_SAFE_MESSAGE = 'No se pudo completar la operación en este momento. Intenta nuevamente.';
    const DEFAULT_SESSION_EXPIRED_MESSAGE = 'Tu sesión expiró por seguridad. Vuelve a iniciar sesión para continuar.';
    const DEFAULT_NETWORK_ERROR_MESSAGE = 'No pudimos conectar con el servidor. Verifica tu conexión a internet e intenta nuevamente.';
    const DEFAULT_ACCESS_DENIED_MESSAGE = 'No tienes permisos para realizar esta acción.';

    const AUTH_CODE_MESSAGES = {
        'auth/user-token-expired': DEFAULT_SESSION_EXPIRED_MESSAGE,
        'auth/id-token-expired': DEFAULT_SESSION_EXPIRED_MESSAGE,
        'auth/id-token-revoked': DEFAULT_SESSION_EXPIRED_MESSAGE,
        'auth/session-cookie-expired': DEFAULT_SESSION_EXPIRED_MESSAGE,
        'auth/session-cookie-revoked': DEFAULT_SESSION_EXPIRED_MESSAGE,
        'auth/invalid-user-token': DEFAULT_SESSION_EXPIRED_MESSAGE,
        'auth/invalid-id-token': DEFAULT_SESSION_EXPIRED_MESSAGE,
        'auth/argument-error': DEFAULT_SESSION_EXPIRED_MESSAGE,
        'auth/requires-recent-login': 'Por seguridad, vuelve a iniciar sesión para completar esta acción.',
        'auth/network-request-failed': DEFAULT_NETWORK_ERROR_MESSAGE,
        'auth/too-many-requests': 'Detectamos demasiados intentos seguidos. Espera unos minutos antes de intentar nuevamente.',
        'auth/invalid-credential': 'Correo o contraseña incorrectos. Verifica tus datos e intenta nuevamente.',
        'auth/invalid-login-credentials': 'Correo o contraseña incorrectos. Verifica tus datos e intenta nuevamente.',
        'auth/wrong-password': 'Correo o contraseña incorrectos. Verifica tus datos e intenta nuevamente.',
        'auth/user-not-found': 'No encontramos una cuenta asociada a ese correo.',
        'auth/invalid-email': 'El correo electrónico ingresado no tiene un formato válido.',
        'auth/user-disabled': 'Tu cuenta se encuentra deshabilitada. Contacta a tu contador.',
        'auth/email-already-in-use': 'Ese correo electrónico ya está registrado en el sistema.',
        'auth/weak-password': 'La contraseña debe tener al menos 6 caracteres.',
        'auth/popup-closed-by-user': 'Se cerró la ventana de acceso antes de completar el ingreso.',
        'auth/popup-blocked': 'El navegador bloqueó la ventana de acceso. Permite ventanas emergentes e intenta nuevamente.',
        'auth/cancelled-popup-request': 'Se canceló la solicitud de acceso anterior. Intenta nuevamente.',
        'auth/unauthorized-domain': 'Este acceso no está habilitado desde el dominio actual. Contacta al administrador.',
        'auth/operation-not-allowed': 'Este método de acceso no está habilitado en este momento.',
        'auth/account-exists-with-different-credential': 'Ya existe una cuenta registrada con este correo usando otro método de acceso.',
        'auth/internal-error': DEFAULT_SAFE_MESSAGE,
        'auth/app-not-authorized': 'El servicio de acceso no está disponible temporalmente. Intenta más tarde.',
        'permission-denied': DEFAULT_ACCESS_DENIED_MESSAGE,
        'unauthenticated': DEFAULT_SESSION_EXPIRED_MESSAGE,
        'unavailable': 'El servicio no está disponible temporalmente. Intenta en unos instantes.',
        'deadline-exceeded': 'La solicitud tardó demasiado en responder. Intenta nuevamente.'
    };

    const SESSION_EXPIRED_CODES = new Set([
        'auth/user-token-expired',
        'auth/id-token-expired',
        'auth/id-token-revoked',
        'auth/session-cookie-expired',
        'auth/session-cookie-revoked',
        'auth/invalid-user-token',
        'auth/invalid-id-token',
        'auth/user-disabled',
        'auth/argument-error',
        'unauthenticated',
        'SESSION_EXPIRED',
        'SESSION_REQUIRED'
    ]);

    const SENSITIVE_TEXT_PATTERN = /firebase\s*:|firebase\s+error|firebaseerror|\bauth\/[a-z0-9._-]+|\bapp\/[a-z0-9._-]+|\bfirestore\/[a-z0-9._-]+|id[\s_-]*token|custom[\s_-]*token|refresh[\s_-]*token|access[\s_-]*token|\btokens?\b|\bcredentials?\b|\bjwt\b|bearer\s+[a-z0-9._~+/-]+=*|eyJ[a-zA-Z0-9_-]{8,}\.[a-zA-Z0-9_-]{8,}|identitytoolkit|securetoken\.googleapis|googleapis\.com|service[_-]?account|private_key|api[_-]?key|x-goog-|projects\/[a-z0-9-]+/i;

    const SESSION_EXPIRED_MESSAGE_PATTERN = /token.*(expired|revoked|invalid|missing|not\s+provided)|no\s+token\s+provided|invalid\s+id\s+token|id\s+token\s+has\s+expired|user-token-expired|id-token-expired|session-cookie-expired|sesi[oó]n\s+expir|sesi[oó]n\s+inv[aá]lid|debes\s+iniciar\s+sesi[oó]n/i;

    const NETWORK_MESSAGE_PATTERN = /failed\s+to\s+fetch|networkerror|network\s+request\s+failed|load\s+failed|err_connection|econnrefused|econnreset|etimedout|socket\s+hang\s+up/i;

    function extractCode(input) {
        if (!input) return '';
        if (typeof input === 'object') {
            if (typeof input.code === 'string' && input.code.trim()) {
                return input.code.trim();
            }
            if (input.errorInfo && typeof input.errorInfo.code === 'string' && input.errorInfo.code.trim()) {
                return input.errorInfo.code.trim();
            }
        }
        const raw = extractRawText(input);
        const match = raw.match(/\b(auth\/[a-z0-9-]+|permission-denied|unauthenticated|unavailable|deadline-exceeded)\b/i);
        return match ? match[1].toLowerCase() : '';
    }

    function extractRawText(input) {
        if (!input) return '';
        if (typeof input === 'string') return input.trim();
        if (typeof input === 'object') {
            if (typeof input.message === 'string' && input.message.trim()) return input.message.trim();
            if (typeof input.error === 'string' && input.error.trim()) return input.error.trim();
            if (input.errorInfo && typeof input.errorInfo.message === 'string') return input.errorInfo.message.trim();
            if (typeof input.statusText === 'string' && input.statusText.trim()) return input.statusText.trim();
        }
        return String(input || '').trim();
    }

    function isSessionExpiredError(input, httpStatus) {
        if (Number(httpStatus) === 401) return true;
        if (input && typeof input === 'object' && Number(input.status || input.httpStatus) === 401) {
            return true;
        }
        const code = extractCode(input);
        if (code && (SESSION_EXPIRED_CODES.has(code) || SESSION_EXPIRED_CODES.has(code.toLowerCase()))) {
            return true;
        }
        const raw = extractRawText(input);
        return Boolean(raw && SESSION_EXPIRED_MESSAGE_PATTERN.test(raw));
    }

    function containsSensitiveInfo(text) {
        if (!text || typeof text !== 'string') return false;
        return SENSITIVE_TEXT_PATTERN.test(text);
    }

    function sanitizeErrorMessage(input, fallbackMessage, httpStatus) {
        const fallback = (typeof fallbackMessage === 'string' && fallbackMessage.trim() && !containsSensitiveInfo(fallbackMessage))
            ? fallbackMessage.trim()
            : DEFAULT_SAFE_MESSAGE;

        if (isSessionExpiredError(input, httpStatus)) {
            const code = extractCode(input);
            if (code && AUTH_CODE_MESSAGES[code.toLowerCase()]) {
                return AUTH_CODE_MESSAGES[code.toLowerCase()];
            }
            return DEFAULT_SESSION_EXPIRED_MESSAGE;
        }

        if (Number(httpStatus) === 403) {
            const raw403 = extractRawText(input);
            if (raw403 && !containsSensitiveInfo(raw403) && raw403.length <= 240) {
                return raw403;
            }
            return DEFAULT_ACCESS_DENIED_MESSAGE;
        }

        const code = extractCode(input);
        if (code && AUTH_CODE_MESSAGES[code.toLowerCase()]) {
            return AUTH_CODE_MESSAGES[code.toLowerCase()];
        }

        const raw = extractRawText(input);
        if (!raw) return fallback;

        if (NETWORK_MESSAGE_PATTERN.test(raw)) {
            return DEFAULT_NETWORK_ERROR_MESSAGE;
        }

        if (containsSensitiveInfo(raw)) {
            return fallback;
        }

        // Evitar exponer trazas de stack o errores internos de JS/Node
        if (/\n\s*at\s+/.test(raw) || /^(TypeError|ReferenceError|SyntaxError|RangeError):/i.test(raw)) {
            return fallback;
        }

        return raw;
    }

    function sanitizeForLog(input) {
        const code = extractCode(input);
        let raw = extractRawText(input) || 'unknown_error';
        raw = raw
            .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [REDACTED]')
            .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g, '[JWT_REDACTED]')
            .replace(/\b(set-cookie|cookie)\s*[:=]\s*[^\r\n;]+/gi, '[COOKIE_REDACTED]')
            .replace(/\b(client_secret|refresh_token|access_token)\s*[:=]\s*[^\s,;]+/gi, '[OAUTH_SECRET_REDACTED]')
            .replace(/\bya29\.[A-Za-z0-9._~+/-]+/g, '[OAUTH_SECRET_REDACTED]')
            .replace(/\b1\/\/[A-Za-z0-9._~+/-]+/g, '[OAUTH_SECRET_REDACTED]')
            .replace(/\bGOCSPX-[A-Za-z0-9._-]+/g, '[OAUTH_SECRET_REDACTED]')
            .replace(/(api[_-]?key|password|secret|private_key|credential|token)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
            .replace(/[A-Za-z]:\\[^\s"'`,;]+/g, '[PATH_REDACTED]')
            .replace(/(^|[\s"'(=])\/(?:Users|home|var|etc|opt|srv|root|tmp)\/[^\s"'`,;]+/g, '$1[PATH_REDACTED]');

        // En entorno Node, redactar también valores literales de secretos/IDs sensibles presentes en process.env
        if (typeof process !== 'undefined' && process.env) {
            const envRedactions = [
                [process.env.GOOGLE_OAUTH_CLIENT_SECRET, '[OAUTH_SECRET_REDACTED]'],
                [process.env.GOOGLE_OAUTH_REFRESH_TOKEN, '[OAUTH_SECRET_REDACTED]'],
                [process.env.GEMINI_API_KEY, '[API_KEY_REDACTED]'],
                [process.env.DRIVE_ROOT_FOLDER_ID, '[DRIVE_ROOT_REDACTED]']
            ];
            for (const [secretVal, placeholder] of envRedactions) {
                const val = typeof secretVal === 'string' ? secretVal.trim() : '';
                if (val.length >= 8 && raw.includes(val)) {
                    raw = raw.split(val).join(placeholder);
                }
            }
        }

        if (raw.length > 260) {
            raw = raw.slice(0, 257) + '...';
        }
        return code ? `[${code}] ${raw}` : raw;
    }

    function buildSessionExpiredError(message) {
        const err = new Error(message || DEFAULT_SESSION_EXPIRED_MESSAGE);
        err.code = 'SESSION_EXPIRED';
        err.isSessionExpired = true;
        err.status = 401;
        return err;
    }

    const sessionState = {
        handled: false,
        clearHandlers: [],
        portalConfig: {
            portal: 'client',
            loginUrl: './login.html',
            auth: null
        }
    };

    function configureSessionHandler(config) {
        if (!config || typeof config !== 'object') return;
        if (config.portal) sessionState.portalConfig.portal = config.portal;
        if (config.loginUrl) sessionState.portalConfig.loginUrl = config.loginUrl;
        if (config.auth) sessionState.portalConfig.auth = config.auth;
        if (typeof config.clearState === 'function') {
            registerTenantStateCleaner(config.clearState);
        }
    }

    function registerTenantStateCleaner(fn) {
        if (typeof fn === 'function' && !sessionState.clearHandlers.includes(fn)) {
            sessionState.clearHandlers.push(fn);
        }
    }

    function resetSessionExpiryGuard() {
        sessionState.handled = false;
        if (typeof window !== 'undefined') {
            window.__svSessionExpiredHandled = false;
            const modal = document.getElementById('svSessionExpiredOverlay');
            if (modal) modal.remove();
        }
    }

    function isSessionExpiredHandled() {
        return Boolean(sessionState.handled || (typeof window !== 'undefined' && window.__svSessionExpiredHandled));
    }

    function renderSessionExpiredBanner(options) {
        if (typeof document === 'undefined') return null;
        const existing = document.getElementById('svSessionExpiredOverlay');
        if (existing) return existing;

        const message = sanitizeErrorMessage(
            options && options.message,
            DEFAULT_SESSION_EXPIRED_MESSAGE,
            401
        );
        const loginUrl = (options && options.loginUrl) || sessionState.portalConfig.loginUrl || './login.html';

        const overlay = document.createElement('div');
        overlay.id = 'svSessionExpiredOverlay';
        overlay.setAttribute('role', 'alertdialog');
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', 'svSessionExpiredTitle');
        overlay.style.cssText = [
            'position:fixed',
            'inset:0',
            'z-index:99999',
            'background:rgba(10,12,20,0.82)',
            'backdrop-filter:blur(6px)',
            'display:flex',
            'align-items:center',
            'justify-content:center',
            'padding:1rem'
        ].join(';');

        const card = document.createElement('div');
        card.style.cssText = [
            'width:100%',
            'max-width:420px',
            'background:#151926',
            'border:1px solid rgba(148,163,184,0.28)',
            'border-radius:16px',
            'padding:1.75rem',
            'color:#f8fafc',
            'box-shadow:0 24px 60px rgba(0,0,0,0.45)',
            'text-align:center',
            'font-family:Inter,system-ui,-apple-system,sans-serif'
        ].join(';');

        const title = document.createElement('h3');
        title.id = 'svSessionExpiredTitle';
        title.textContent = 'Sesión expirada';
        title.style.cssText = 'margin:0 0 0.6rem 0;font-size:1.2rem;font-weight:700;color:#ffffff;';

        const desc = document.createElement('p');
        desc.textContent = message;
        desc.style.cssText = 'margin:0 0 1.4rem 0;font-size:0.95rem;line-height:1.5;color:#cbd5e1;';

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Volver a iniciar sesión';
        btn.style.cssText = [
            'width:100%',
            'padding:0.8rem 1.2rem',
            'border:none',
            'border-radius:10px',
            'background:linear-gradient(135deg,#7c3aed,#2563eb)',
            'color:#ffffff',
            'font-size:0.95rem',
            'font-weight:600',
            'cursor:pointer'
        ].join(';');
        btn.addEventListener('click', function () {
            if (typeof window !== 'undefined' && window.location) {
                window.location.replace(loginUrl);
            }
        });

        card.appendChild(title);
        card.appendChild(desc);
        card.appendChild(btn);
        overlay.appendChild(card);

        if (document.body) {
            document.body.appendChild(overlay);
        }
        return overlay;
    }

    function handleExpiredSession(options) {
        const opts = options || {};
        const message = sanitizeErrorMessage(opts.message || opts.error, DEFAULT_SESSION_EXPIRED_MESSAGE, 401);

        if (isSessionExpiredHandled()) {
            return { handled: true, alreadyHandled: true, message };
        }

        sessionState.handled = true;
        if (typeof window !== 'undefined') {
            window.__svSessionExpiredHandled = true;
        }

        // 1. Limpiar caché y estado del tenant en memoria
        if (typeof opts.clearState === 'function') {
            try { opts.clearState(); } catch (_) { /* noop */ }
        }
        for (const cleaner of sessionState.clearHandlers) {
            try { cleaner(); } catch (_) { /* noop */ }
        }

        // 2. Limpiar estado local persistido de sesión
        try {
            if (typeof localStorage !== 'undefined') {
                localStorage.removeItem('rutCliente');
                localStorage.removeItem('sv_admin_session');
                localStorage.removeItem('sv_admin_email');
            }
            if (typeof sessionStorage !== 'undefined') {
                sessionStorage.clear();
            }
        } catch (_) { /* noop */ }

        // 3. Cerrar sesión local de Firebase sin provocar nuevos bucles
        const authInstance = opts.auth || sessionState.portalConfig.auth || (
            typeof window !== 'undefined' && window.firebase && typeof window.firebase.auth === 'function'
                ? window.firebase.auth()
                : null
        );
        if (authInstance && typeof authInstance.signOut === 'function') {
            try {
                Promise.resolve(authInstance.signOut()).catch(function () {});
            } catch (_) { /* noop */ }
        }

        // 4. Mostrar acción clara de reingreso sin redirección en bucle
        const loginUrl = opts.loginUrl || sessionState.portalConfig.loginUrl || './login.html';
        if (opts.renderModal !== false) {
            renderSessionExpiredBanner({ message, loginUrl });
        }

        return { handled: true, alreadyHandled: false, message, loginUrl };
    }

    function handleUiError(input, fallbackMessage, options) {
        const opts = options || {};
        const httpStatus = opts.httpStatus || (input && typeof input === 'object' ? (input.status || input.httpStatus) : undefined);
        if (isSessionExpiredError(input, httpStatus)) {
            const res = handleExpiredSession({
                error: input,
                auth: opts.auth,
                clearState: opts.clearState,
                loginUrl: opts.loginUrl,
                renderModal: opts.renderModal
            });
            return res.message;
        }
        return sanitizeErrorMessage(input, fallbackMessage, httpStatus);
    }

    return {
        DEFAULT_SAFE_MESSAGE,
        DEFAULT_SESSION_EXPIRED_MESSAGE,
        DEFAULT_NETWORK_ERROR_MESSAGE,
        DEFAULT_ACCESS_DENIED_MESSAGE,
        AUTH_CODE_MESSAGES,
        containsSensitiveInfo,
        isSessionExpiredError,
        sanitizeErrorMessage,
        sanitizeForLog,
        buildSessionExpiredError,
        configureSessionHandler,
        registerTenantStateCleaner,
        resetSessionExpiryGuard,
        isSessionExpiredHandled,
        handleExpiredSession,
        handleUiError
    };
}));
