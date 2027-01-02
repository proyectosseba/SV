const test = require('node:test');
const assert = require('node:assert/strict');
const emailService = require('./emailService.js');

test('getEmailConfig detecta configuración incompleta sin romper ni filtrar credenciales', () => {
    const off = emailService.getEmailConfig({});
    assert.equal(off.configured, false);
    assert.equal(off.user, 'sv.contabilidades2026@gmail.com');

    const on = emailService.getEmailConfig({
        SMTP_USER: 'sv.contabilidades2026@gmail.com',
        SMTP_PASS: 'abcd efgh ijkl mnop'
    });
    assert.equal(on.configured, true);
    assert.equal(on.pass, 'abcdefghijklmnop');
});

test('sendWelcomeEmail omite envío silenciosamente si SMTP_PASS no está configurado', async () => {
    const res = await emailService.sendWelcomeEmail({
        email: 'cliente@ejemplo.cl',
        razonSocial: 'Subliman SpA',
        rut: '77.123.456-7'
    }, { env: {} });
    assert.equal(res.sent, false);
    assert.equal(res.skipped, true);
    assert.equal(res.reason, 'smtp_not_configured');
});

test('sendWelcomeEmail genera HTML limpio, escapa caracteres peligrosos y nunca incluye contraseñas', async () => {
    const sentPayloads = [];
    const mockTransporter = {
        async sendMail(payload) {
            sentPayloads.push(payload);
            return { messageId: 'msg-test-1' };
        }
    };

    const res = await emailService.sendWelcomeEmail({
        email: 'cliente@ejemplo.cl',
        razonSocial: 'Subliman <script>alert(1)</script> SpA',
        rut: '77.123.456-7',
        regimen: 'Pro Pyme General (14 D N° 3)'
    }, {
        env: { SMTP_USER: 'sv.contabilidades2026@gmail.com', SMTP_PASS: 'testpass12345678' },
        transporter: mockTransporter
    });

    assert.equal(res.sent, true);
    assert.equal(sentPayloads.length, 1);
    assert.equal(sentPayloads[0].to, 'cliente@ejemplo.cl');
    assert.match(sentPayloads[0].html, /el equipo de SV Contabilidades/i);
    assert.doesNotMatch(sentPayloads[0].html, /<script>/i);
    assert.match(sentPayloads[0].html, /nunca enviamos contraseñas/i);
});

test('sendPlanConfirmationEmail y sendAdminNewClientAlert envían datos del plan seleccionado', async () => {
    const sentPayloads = [];
    const mockTransporter = {
        async sendMail(payload) {
            sentPayloads.push(payload);
            return { messageId: 'msg-plan-1' };
        }
    };
    const env = { SMTP_USER: 'sv.contabilidades2026@gmail.com', SMTP_PASS: 'testpass12345678' };

    const planRes = await emailService.sendPlanConfirmationEmail({
        email: 'cliente@ejemplo.cl',
        razonSocial: 'Subliman SpA',
        rut: '77.123.456-7',
        planContratado: 'Plan Pyme Base',
        montoMensualCLP: 45000,
        diaCobro: 10
    }, { env, transporter: mockTransporter });

    const adminRes = await emailService.sendAdminNewClientAlert({
        evento: 'Plan Inteligente seleccionado',
        razonSocial: 'Subliman SpA',
        rut: '77.123.456-7',
        email: 'cliente@ejemplo.cl',
        regimen: 'PRO_PYME_GENERAL',
        detalle: 'Plan Pyme Base ($45.000/mes)'
    }, { env, transporter: mockTransporter });

    assert.equal(planRes.sent, true);
    assert.equal(adminRes.sent, true);
    assert.equal(sentPayloads.length, 2);
    assert.match(sentPayloads[0].html, /45\.000/);
    assert.equal(sentPayloads[1].to, 'sv.contabilidades2026@gmail.com');
});
