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

function validateClientRegistration(input) {
    const data = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const rut = formatRut(typeof data.rut === 'string' ? data.rut : '');
    const razonSocial = typeof data.razonSocial === 'string' ? data.razonSocial.trim() : '';
    const contacto = typeof data.contacto === 'string' ? data.contacto.trim() : '';
    const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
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
    if (password.length < 12 || password.length > 128) {
        return { error: 'La contraseña debe tener entre 12 y 128 caracteres.' };
    }

    return {
        value: {
            rut,
            razonSocial,
            contacto,
            email,
            password,
            telefono: (typeof data.telefono === 'string' ? data.telefono.trim() : '').slice(0, 32),
            direccion: (typeof data.direccion === 'string' ? data.direccion.trim() : '').slice(0, 200)
        }
    };
}

module.exports = { formatRut, isValidRut, validateClientRegistration };
