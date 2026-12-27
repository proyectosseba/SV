'use strict';

const ALLOWED_ONBOARDING_REGIMENES = Object.freeze([
    'PRO_PYME_GENERAL',
    'PRO_PYME_TRANSPARENTE',
    'SEGUNDA_CATEGORIA_HONORARIOS',
    'REGIMEN_GENERAL'
]);

function formatRut(value) {
    const clean = String(value || '').replace(/[^0-9kK]/g, '').toUpperCase();
    if (clean.length < 2) return clean;

    const verifier = clean.slice(-1);
    let body = clean.slice(0, -1);
    let formattedBody = '';
    while (body.length > 3) {
        formattedBody = `.${body.slice(-3)}${formattedBody}`;
        body = body.slice(0, -3);
    }

    return `${body}${formattedBody}-${verifier}`;
}

function isValidRut(value) {
    const clean = String(value || '').replace(/[^0-9kK]/g, '').toUpperCase();
    if (clean.length < 8 || clean.length > 9) return false;

    const body = clean.slice(0, -1);
    let sum = 0;
    let factor = 2;
    for (let index = body.length - 1; index >= 0; index -= 1) {
        sum += Number(body[index]) * factor;
        factor = factor === 7 ? 2 : factor + 1;
    }

    const remainder = 11 - (sum % 11);
    const expected = remainder === 11 ? '0' : remainder === 10 ? 'K' : String(remainder);
    return clean.slice(-1) === expected;
}

function normalizeRegimenInput(value) {
    const raw = String(value || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
    if (ALLOWED_ONBOARDING_REGIMENES.includes(raw)) return raw;
    if (raw.includes('SEGUNDA') || raw.includes('HONORARIO')) return 'SEGUNDA_CATEGORIA_HONORARIOS';
    if (raw.includes('TRANSPARENTE')) return 'PRO_PYME_TRANSPARENTE';
    if (raw.includes('GENERAL') && !raw.includes('PYME')) return 'REGIMEN_GENERAL';
    return 'PRO_PYME_GENERAL';
}

function validateClientRegistrationInput(input, { requirePassword = true } = {}) {
    const data = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const rut = formatRut(typeof data.rut === 'string' ? data.rut : '');
    const razonSocial = typeof data.razonSocial === 'string' ? data.razonSocial.trim() : '';
    const contacto = typeof data.contacto === 'string' ? data.contacto.trim() : '';
    const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
    const rawEmailContacto = typeof data.emailContacto === 'string' ? data.emailContacto.trim().toLowerCase() : '';
    const password = typeof data.password === 'string' ? data.password : '';

    if (!isValidRut(rut)) {
        return { error: 'Ingresa un RUT chileno válido.' };
    }
    if (razonSocial.length < 2 || razonSocial.length > 120) {
        return { error: 'La razón social debe tener entre 2 y 120 caracteres.' };
    }
    if (contacto.length < 2 || contacto.length > 100) {
        return { error: 'El nombre de contacto debe tener entre 2 y 100 caracteres.' };
    }
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return { error: 'Ingresa un correo electrónico válido.' };
    }
    if (rawEmailContacto && (rawEmailContacto.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmailContacto))) {
        return { error: 'Ingresa un correo de contacto válido.' };
    }
    if (requirePassword && (password.length < 12 || password.length > 128)) {
        return { error: 'La contraseña debe tener entre 12 y 128 caracteres.' };
    }

    const value = {
        rut,
        razonSocial,
        contacto,
        email,
        emailContacto: rawEmailContacto || email,
        telefono: (typeof data.telefono === 'string' ? data.telefono.trim() : '').slice(0, 32),
        direccion: (typeof data.direccion === 'string' ? data.direccion.trim() : '').slice(0, 200),
        giro: (typeof data.giro === 'string' ? data.giro.trim() : '').slice(0, 140),
        regimenTributario: normalizeRegimenInput(data.regimenTributario)
    };
    if (requirePassword) {
        value.password = password;
    }

    return { value };
}

function validateClientRegistration(input) {
    return validateClientRegistrationInput(input, { requirePassword: true });
}

function parseOptionalBoolean(value) {
    if (typeof value === 'boolean') return value;
    const raw = String(value || '').trim().toLowerCase();
    if (['true', 'si', 'sí', '1', 'yes'].includes(raw)) return true;
    if (['false', 'no', '0'].includes(raw)) return false;
    return null;
}

function validateOnboardingCompletion(input) {
    const data = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const giro = typeof data.giro === 'string' ? data.giro.trim() : '';
    const estructura = typeof data.estructura === 'string' ? data.estructura.trim() : '';
    const tramoVentas = typeof data.tramoVentas === 'string'
        ? data.tramoVentas.trim()
        : (typeof data.ventas === 'string' ? data.ventas.trim() : '');
    const afectoIva = parseOptionalBoolean(data.afectoIva);
    const tieneTrabajadores = parseOptionalBoolean(data.tieneTrabajadores ?? data.trabajadores);
    const rawEmailContacto = typeof data.emailContacto === 'string' ? data.emailContacto.trim().toLowerCase() : '';

    if (giro.length < 2 || giro.length > 140) {
        return { error: 'Indica el giro o actividad principal de la empresa (2 a 140 caracteres).' };
    }
    if (afectoIva === null) {
        return { error: 'Indica si la empresa está afecta a IVA.' };
    }
    if (tieneTrabajadores === null) {
        return { error: 'Indica si la empresa tiene trabajadores contratados.' };
    }
    if (rawEmailContacto && (rawEmailContacto.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmailContacto))) {
        return { error: 'Ingresa un correo de contacto válido.' };
    }

    const regimenTributario = normalizeRegimenInput(
        data.regimenTributario || (estructura.toLowerCase().includes('honorario') ? 'SEGUNDA_CATEGORIA_HONORARIOS' : '')
    );

    return {
        value: {
            giro,
            estructura: estructura.slice(0, 80) || 'SpA',
            regimenTributario,
            afectoIva,
            tramoVentas: tramoVentas.slice(0, 80) || 'Menos de 2.400 UF',
            tieneTrabajadores,
            emailContacto: rawEmailContacto,
            telefono: (typeof data.telefono === 'string' ? data.telefono.trim() : '').slice(0, 32),
            direccion: (typeof data.direccion === 'string' ? data.direccion.trim() : '').slice(0, 200),
            contacto: (typeof data.contacto === 'string' ? data.contacto.trim() : '').slice(0, 100)
        }
    };
}

module.exports = {
    ALLOWED_ONBOARDING_REGIMENES,
    formatRut,
    isValidRut,
    normalizeRegimenInput,
    validateClientRegistrationInput,
    validateClientRegistration,
    validateOnboardingCompletion
};
