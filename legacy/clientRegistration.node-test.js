const test = require('node:test');
const assert = require('node:assert/strict');
const { formatRut, isValidRut, validateClientRegistration } = require('./clientRegistration');

test('normalizes and validates a Chilean business RUT', () => {
    assert.equal(formatRut('777777777'), '77.777.777-7');
    assert.equal(isValidRut('77.777.777-7'), true);
    assert.equal(isValidRut('77.777.777-8'), false);
});

test('accepts a complete self-registration with normalized email', () => {
    const result = validateClientRegistration({
        rut: '777777777',
        razonSocial: 'Empresa Demo SpA',
        contacto: 'Contacto Demo',
        email: ' QA.CLIENTE@example.test ',
        password: 'Prueba-segura-2026!',
        telefono: '+56 9 1234 5678'
    });

    assert.equal(result.error, undefined);
    assert.equal(result.value.rut, '77.777.777-7');
    assert.equal(result.value.email, 'qa.cliente@example.test');
    assert.equal(result.value.telefono, '+56 9 1234 5678');
});

test('rejects an invalid RUT', () => {
    const result = validateClientRegistration({
        rut: '77.777.777-8',
        razonSocial: 'Empresa Demo',
        contacto: 'Contacto Demo',
        email: 'qa@example.test',
        password: 'Prueba-segura-2026!'
    });

    assert.match(result.error, /RUT chileno válido/);
});

test('rejects invalid email and short passwords', () => {
    const registration = {
        rut: '77.777.777-7',
        razonSocial: 'Empresa Demo',
        contacto: 'Contacto Demo',
        email: 'not-an-email',
        password: 'Prueba-segura-2026!'
    };

    assert.match(validateClientRegistration(registration).error, /correo electrónico válido/);
    assert.match(
        validateClientRegistration({ ...registration, email: 'qa@example.test', password: 'short' }).error,
        /contraseña debe tener entre 12 y 128/
    );
});
