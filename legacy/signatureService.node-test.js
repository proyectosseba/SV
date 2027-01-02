const test = require('node:test');
const assert = require('node:assert/strict');
const sig = require('./signatureService');

// Minimal valid 1x1 PNG padded with metadata chunks to pass min bytes
function buildSamplePngDataUrl() {
    // 1x1 transparent PNG + padding comment bytes won't corrupt PNG magic header;
    // build a valid 16x16 PNG or repeat valid base64 PNG structure >= 200 bytes.
    const basePng = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAAbElEQVR42u3BAQ0AAADCoPdPbQ8HFAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA8G4wAAABH9lMAAAAAElFTkSuQmCC',
        'base64'
    );
    // Pad to ensure >= 200 bytes while keeping valid PNG header/IEND for pdfkit/validator
    const padding = Buffer.alloc(60, 0);
    const combined = Buffer.concat([basePng, padding]);
    return `data:image/png;base64,${combined.toString('base64')}`;
}

test('OTP generation, hashing and constant-time verification work reliably', () => {
    const code = sig.generateOtpCode();
    assert.match(code, /^\d{6}$/);
    const salt = sig.generateOtpSalt();
    const hash = sig.hashOtpCode(code, salt);
    assert.equal(sig.verifyOtpCode(code, salt, hash), true);
    assert.equal(sig.verifyOtpCode('000000', salt, hash), code === '000000');
    assert.equal(sig.verifyOtpCode('', salt, hash), false);
});

test('validateSignatureDataUrl rejects empty/invalid inputs and accepts valid PNG', () => {
    assert.equal(sig.validateSignatureDataUrl('').valid, false);
    assert.equal(sig.validateSignatureDataUrl('data:image/jpeg;base64,abc').valid, false);
    const valid = sig.validateSignatureDataUrl(buildSamplePngDataUrl());
    assert.equal(valid.valid, true);
    assert.equal(valid.sha256.length, 64);
});

test('buildTemplateBody fills contract with client plan details and Ley 19.799 clause', () => {
    const body = sig.buildTemplateBody('contrato_servicios', {
        razonSocial: 'Subliman SpA',
        rut: '77.123.456-7',
        regimenTributario: 'Pro Pyme General (14 D N°3)',
        email: 'contacto@subliman.cl',
        planContratado: 'Plan Pro Pyme + Remuneraciones',
        montoMensualCLP: 85000,
        diaCobro: 5
    });
    assert.match(body, /Subliman SpA/);
    assert.match(body, /77\.123\.456-7/);
    assert.match(body, /85\.000/);
    assert.match(body, /19\.799/);
});

test('computeSignedDocumentHash is deterministic and generateSignedDocumentPdfBuffer produces PDF', async () => {
    const payload = {
        firmaId: 'firma_1234',
        clienteId: '77123456-7',
        rut: '77.123.456-7',
        titulo: 'Contrato de Prestación de Servicios',
        contenido: 'Cláusula única de prueba.',
        firmanteNombre: 'Juan Pérez',
        firmanteRut: '12.345.678-9',
        firmanteEmail: 'juan@subliman.cl',
        firmadoEnIso: '2027-01-02T05:00:00.000Z',
        otpVerificadoEnIso: '2027-01-02T05:00:00.000Z',
        ip: '127.0.0.1',
        signaturePngSha256: 'abc123'
    };
    const h1 = sig.computeSignedDocumentHash(payload);
    const h2 = sig.computeSignedDocumentHash(payload);
    assert.equal(h1, h2);
    assert.equal(h1.length, 64);

    const folio = sig.buildVerificationFolio('firma_1234', h1);
    assert.match(folio, /^SV-FES-FIRM-/);

    const pdfDraft = await sig.generateSignedDocumentPdfBuffer({
        id: 'firma_1234',
        estado: 'pendiente',
        titulo: payload.titulo,
        contenido: payload.contenido,
        clienteNombre: 'Subliman SpA',
        clienteRut: payload.rut
    });
    assert.equal(pdfDraft.subarray(0, 4).toString('utf8'), '%PDF');

    const pdfSigned = await sig.generateSignedDocumentPdfBuffer({
        id: 'firma_1234',
        estado: 'firmado',
        titulo: payload.titulo,
        contenido: payload.contenido,
        clienteNombre: 'Subliman SpA',
        clienteRut: payload.rut,
        firmanteNombre: payload.firmanteNombre,
        firmanteRut: payload.firmanteRut,
        firmanteEmail: payload.firmanteEmail,
        firmadoEnIso: payload.firmadoEnIso,
        firmaIp: payload.ip,
        hashIntegridad: h1,
        folioVerificacion: folio
    });
    assert.equal(pdfSigned.subarray(0, 4).toString('utf8'), '%PDF');
    assert.ok(pdfSigned.length > 1500);
});
