/**
 * @module signatureService
 * @description Motor de Firma Electrónica Simple (FES — Ley N° 19.799 Chile) para SV Contabilidades.
 * Gestiona plantillas de contratos y mandatos, generación/verificación segura de códigos OTP de 6 dígitos,
 * validación de trazos manuscritos PNG, huella criptográfica SHA-256 y generación de PDF firmado con certificado.
 */

const crypto = require('crypto');
const PDFDocument = require('pdfkit');

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutos
const OTP_MAX_ATTEMPTS = 5;
const MAX_SIGNATURE_BYTES = 350 * 1024; // 350 KB
const MIN_SIGNATURE_BYTES = 180;

const SIGNATURE_TEMPLATES = Object.freeze({
    contrato_servicios: {
        id: 'contrato_servicios',
        nombre: 'Contrato de Prestación de Servicios Contables y Tributarios',
        categoriaDocumento: 'contratos',
        descripcion: 'Formaliza el plan contratado, honorarios mensuales, confidencialidad y alcance de los servicios contables.'
    },
    mandato_sii: {
        id: 'mandato_sii',
        nombre: 'Mandato Especial para Trámites ante el SII y Organismos Públicos',
        categoriaDocumento: 'contratos',
        descripcion: 'Autoriza al equipo de SV Contabilidades a gestionar declaraciones (F29, F22, DJ) y trámites administrativos.'
    },
    autorizacion_remuneraciones: {
        id: 'autorizacion_remuneraciones',
        nombre: 'Autorización de Gestión de Remuneraciones y Previred',
        categoriaDocumento: 'contratos',
        descripcion: 'Autoriza el cálculo de liquidaciones, generación de archivos Previred y gestión laboral mensual.'
    },
    anexo_contrato: {
        id: 'anexo_contrato',
        nombre: 'Anexo de Contrato de Servicios',
        categoriaDocumento: 'contratos',
        descripcion: 'Modifica o complementa el alcance, módulos adicionales o tarifa vigente del servicio contratado.'
    },
    documento_general: {
        id: 'documento_general',
        nombre: 'Documento / Declaración Personalizada',
        categoriaDocumento: 'contratos',
        descripcion: 'Documento operativo a medida para autorización, confirmación o declaración del cliente.'
    }
});

function formatClp(amount) {
    const num = Math.round(Number(amount) || 0);
    return `$${num.toLocaleString('es-CL')}`;
}

function formatChileDateTime(isoOrDate) {
    const d = isoOrDate ? new Date(isoOrDate) : new Date();
    if (Number.isNaN(d.getTime())) return '-';
    try {
        return d.toLocaleString('es-CL', {
            timeZone: 'America/Santiago',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
    } catch (_) {
        return d.toISOString();
    }
}

function buildTemplateBody(templateId, context = {}) {
    const razonSocial = String(context.razonSocial || 'EL CLIENTE').trim();
    const rut = String(context.rut || 'Por definir').trim();
    const regimen = String(context.regimenTributario || 'Por definir').trim();
    const email = String(context.email || '-').trim();
    const planContratado = String(context.planContratado || 'Plan Inteligente SV Contabilidades').trim();
    const montoMensualCLP = Number(context.montoMensualCLP || 0);
    const diaCobro = Number(context.diaCobro || 5);
    const fechaHoy = formatChileDateTime(new Date()).split(',')[0];

    if (templateId === 'contrato_servicios') {
        const valorTexto = montoMensualCLP > 0
            ? `${formatClp(montoMensualCLP)} mensuales (pesos chilenos)`
            : 'según propuesta comercial vigente';
        return [
            `En Chile, a ${fechaHoy}, entre SV Contabilidades (en adelante, "el Estudio") y ${razonSocial}, RUT ${rut}, régimen tributario ${regimen}, correo electrónico ${email} (en adelante, "el Cliente"), se celebra el presente Contrato de Prestación de Servicios Contables y Tributarios:`,
            '',
            'PRIMERO (Objeto y Alcance): El Estudio prestará al Cliente los servicios profesionales comprendidos en el plan contratado: ' + planContratado + ', incluyendo el acceso a su Portal Cliente privado para consulta de registros, documentos y seguimiento operativo.',
            '',
            'SEGUNDO (Honorarios y Forma de Pago): Por los servicios contratados, el Cliente pagará un honorario mensual de ' + valorTexto + ', con fecha de pago acordada el día ' + diaCobro + ' de cada mes, mediante transferencia bancaria o el medio habilitado en el portal. El servicio se activa una vez acreditado el primer pago y cargados los antecedentes iniciales.',
            '',
            'TERCERO (Obligaciones del Cliente): El Cliente se compromete a entregar oportunamente la información tributaria, bancaria, laboral y documental requerida dentro de los plazos mensuales informados en el portal, declarando que los antecedentes proporcionados son fidedignos y completos.',
            '',
            'CUARTO (Confidencialidad y Resguardo de Datos): El Estudio mantendrá estricta reserva sobre toda la información financiera, tributaria, comercial y laboral del Cliente, utilizándola exclusivamente para el cumplimiento de las obligaciones contratadas.',
            '',
            'QUINTO (Vigencia y Término): El presente contrato tiene duración mensual renovable automáticamente. Cualquiera de las partes podrá ponerle término dando aviso por escrito o mediante el portal con al menos 15 días de anticipación al cierre del período mensual en curso, sin perjuicio de las obligaciones pendientes ya devengadas.',
            '',
            'SEXTO (Firma Electrónica Simple — Ley N° 19.799): Las partes acuerdan expresamente que la suscripción de este instrumento mediante Firma Electrónica Simple (trazo digitalizado y validación por código único enviado al correo registrado del Cliente) produce plena validez y fuerza obligatoria conforme a la Ley N° 19.799 sobre Documentos Electrónicos y Firma Electrónica.'
        ].join('\n');
    }

    if (templateId === 'mandato_sii') {
        return [
            `En Chile, a ${fechaHoy}, ${razonSocial}, RUT ${rut}, otorga Mandato Especial de Gestión Administrativa y Tributaria al equipo de SV Contabilidades para actuar en su representación en las siguientes gestiones operativas:`,
            '',
            '1. Revisión, preparación y seguimiento de declaraciones mensuales (Formulario 29), declaraciones juradas y declaración anual de renta (Formulario 22).',
            '2. Revisión del Registro de Compras y Ventas (RCV), emisión de reportes contables y seguimiento de observaciones o notificaciones en el Servicio de Impuestos Internos (SII).',
            '3. Presentación de peticiones administrativas y solicitudes operativas previamente aprobadas por el Cliente a través del Portal Cliente.',
            '',
            'El presente mandato no faculta al Estudio para contraer deudas, suscribir pagarés ni disponer de fondos bancarios del Cliente. Tendrá vigencia mientras se mantenga activa la prestación de servicios o hasta su revocación expresa por escrito.',
            '',
            'Suscrito electrónicamente conforme a la Ley N° 19.799 sobre Documentos Electrónicos y Firma Electrónica.'
        ].join('\n');
    }

    if (templateId === 'autorizacion_remuneraciones') {
        return [
            `En Chile, a ${fechaHoy}, ${razonSocial}, RUT ${rut}, autoriza expresamente al equipo de SV Contabilidades para gestionar el proceso mensual de remuneraciones de sus trabajadores:`,
            '',
            '1. Cálculo de liquidaciones de sueldo mensuales según contratos vigentes y variables informadas por el Cliente (asistencia, licencias, bonos, horas extras y anticipos).',
            '2. Generación de archivos de cotizaciones previsionales para carga y pago oportuno en Previred por parte del empleador.',
            '3. Emisión de libros de remuneraciones y certificados laborales solicitados a través del Portal Cliente.',
            '',
            'El Cliente declara que la información de asistencia, haberes y descuentos informada mensualmente es exacta y de su exclusiva responsabilidad laboral.',
            '',
            'Suscrito electrónicamente conforme a la Ley N° 19.799.'
        ].join('\n');
    }

    if (templateId === 'anexo_contrato') {
        return [
            `En Chile, a ${fechaHoy}, entre SV Contabilidades y ${razonSocial}, RUT ${rut}, se suscribe el presente Anexo de Contrato de Servicios:`,
            '',
            'PRIMERO: Las partes acuerdan incorporar o modificar el siguiente alcance de servicios a contar de la fecha de firma:',
            '[Detallar aquí los módulos, servicios puntuales o ajuste de honorarios acordados].',
            '',
            'SEGUNDO: En todo lo no modificado expresamente por este anexo, permanecen plenamente vigentes las estipulaciones del Contrato de Prestación de Servicios suscrito entre las partes.',
            '',
            'Suscrito electrónicamente conforme a la Ley N° 19.799.'
        ].join('\n');
    }

    return [
        `En Chile, a ${fechaHoy}, ${razonSocial}, RUT ${rut}, declara y autoriza lo siguiente:`,
        '',
        '[Ingrese aquí el detalle del documento, declaración o autorización requerida].',
        '',
        'Suscrito electrónicamente conforme a la Ley N° 19.799.'
    ].join('\n');
}

function generateOtpCode() {
    return String(crypto.randomInt(100000, 1000000));
}

function generateOtpSalt() {
    return crypto.randomBytes(16).toString('hex');
}

function hashOtpCode(code, salt) {
    return crypto
        .createHash('sha256')
        .update(`${String(salt || '')}:${String(code || '').trim()}`)
        .digest('hex');
}

function verifyOtpCode(code, salt, expectedHash) {
    if (!code || !salt || !expectedHash) return false;
    const actual = hashOtpCode(code, salt);
    const bufA = Buffer.from(actual, 'hex');
    const bufB = Buffer.from(String(expectedHash), 'hex');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

function validateSignatureDataUrl(dataUrl) {
    if (typeof dataUrl !== 'string' || !dataUrl.trim()) {
        return { valid: false, error: 'Debes dibujar tu firma en el recuadro antes de continuar.' };
    }
    const match = dataUrl.trim().match(/^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) {
        return { valid: false, error: 'Formato de imagen de firma inválido. Dibuja tu firma nuevamente.' };
    }
    const rawBase64 = match[1].replace(/\s+/g, '');
    const buffer = Buffer.from(rawBase64, 'base64');
    if (buffer.length < MIN_SIGNATURE_BYTES) {
        return { valid: false, error: 'El trazo de firma está vacío o es demasiado corto.' };
    }
    if (buffer.length > MAX_SIGNATURE_BYTES) {
        return { valid: false, error: 'La imagen de firma excede el tamaño permitido.' };
    }
    // Verificar firma mágica PNG (89 50 4E 47)
    if (buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47) {
        return { valid: false, error: 'El archivo de firma no corresponde a una imagen PNG válida.' };
    }
    return {
        valid: true,
        buffer,
        normalizedDataUrl: `data:image/png;base64,${rawBase64}`,
        sha256: crypto.createHash('sha256').update(buffer).digest('hex')
    };
}

function computeSignedDocumentHash(payload = {}) {
    const canonical = JSON.stringify({
        firmaId: String(payload.firmaId || ''),
        clienteId: String(payload.clienteId || ''),
        rut: String(payload.rut || ''),
        titulo: String(payload.titulo || ''),
        contenido: String(payload.contenido || ''),
        firmanteNombre: String(payload.firmanteNombre || ''),
        firmanteRut: String(payload.firmanteRut || ''),
        firmanteEmail: String(payload.firmanteEmail || ''),
        firmadoEnIso: String(payload.firmadoEnIso || ''),
        otpVerificadoEnIso: String(payload.otpVerificadoEnIso || ''),
        ip: String(payload.ip || ''),
        signaturePngSha256: String(payload.signaturePngSha256 || '')
    });
    return crypto.createHash('sha256').update(canonical).digest('hex');
}

function buildVerificationFolio(firmaId, hashHex) {
    const cleanId = String(firmaId || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 4) || 'DOC';
    const cleanHash = String(hashHex || '').toUpperCase().slice(0, 8) || 'PENDIENT';
    return `SV-FES-${cleanId}-${cleanHash}`;
}

function maskEmail(email) {
    const str = String(email || '').trim();
    const parts = str.split('@');
    if (parts.length !== 2) return '***';
    const [local, domain] = parts;
    if (local.length <= 2) return `${local[0] || '*'}***@${domain}`;
    return `${local.slice(0, 2)}${'*'.repeat(Math.min(5, local.length - 2))}@${domain}`;
}

function sanitizeFirmaForClient(docData = {}) {
    const copy = { ...docData };
    delete copy.otpHash;
    delete copy.otpSalt;
    delete copy.otpAttempts;
    return copy;
}

async function generateSignedDocumentPdfBuffer(firmaData = {}) {
    const isSigned = String(firmaData.estado || '').toLowerCase() === 'firmado';
    const titulo = String(firmaData.titulo || 'Documento Electrónico').trim();
    const contenido = String(firmaData.contenido || '').trim();
    const razonSocial = String(firmaData.clienteNombre || 'Cliente').trim();
    const rut = String(firmaData.clienteRut || firmaData.clienteId || '-').trim();
    const folio = String(firmaData.folioVerificacion || (isSigned ? buildVerificationFolio(firmaData.id, firmaData.hashIntegridad) : 'BORRADOR-SIN-FIRMA'));

    let sigBuffer = null;
    if (isSigned && firmaData.firmaImagenBase64) {
        const parsed = validateSignatureDataUrl(firmaData.firmaImagenBase64);
        if (parsed.valid) sigBuffer = parsed.buffer;
    }

    const pdfDoc = new PDFDocument({
        size: 'A4',
        margin: 48,
        info: {
            Title: titulo,
            Author: 'SV Contabilidades',
            Subject: isSigned ? `Documento Firmado Electrónicamente (${folio})` : 'Borrador pendiente de firma'
        }
    });

    return new Promise((resolve, reject) => {
        const chunks = [];
        pdfDoc.on('data', (chunk) => chunks.push(chunk));
        pdfDoc.on('error', reject);
        pdfDoc.on('end', () => resolve(Buffer.concat(chunks)));

        // Header ejecutivo
        pdfDoc.rect(0, 0, pdfDoc.page.width, 76).fill('#4c1d95');
        pdfDoc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(15)
            .text('SV CONTABILIDADES', 48, 20);
        pdfDoc.font('Helvetica').fontSize(9.5).fillColor('#e9d5ff')
            .text('Gestión Contable, Tributaria y Laboral · Documento Electrónico', 48, 40);

        // Badge de estado en header
        const badgeText = isSigned ? 'FIRMADO ELECTRÓNICAMENTE' : 'PENDIENTE DE FIRMA';
        const badgeBg = isSigned ? '#16a34a' : '#d97706';
        pdfDoc.roundedRect(pdfDoc.page.width - 210, 22, 162, 26, 13).fill(badgeBg);
        pdfDoc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(8.5)
            .text(badgeText, pdfDoc.page.width - 210, 31, { width: 162, align: 'center' });

        // Título y ficha del documento
        pdfDoc.y = 94;
        pdfDoc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(14)
            .text(titulo, 48, pdfDoc.y, { width: pdfDoc.page.width - 96 });

        pdfDoc.moveDown(0.5);
        const metaTop = pdfDoc.y;
        pdfDoc.roundedRect(48, metaTop, pdfDoc.page.width - 96, 56, 6).fillAndStroke('#f8fafc', '#cbd5e1');
        pdfDoc.fillColor('#334155').font('Helvetica').fontSize(9)
            .text(`Cliente / Razón Social: ${razonSocial}`, 60, metaTop + 10, { width: 280 })
            .text(`RUT: ${rut}`, 60, metaTop + 26, { width: 280 })
            .text(`Folio: ${folio}`, 345, metaTop + 10, { width: 190 })
            .text(`Emisión: ${formatChileDateTime(firmaData.creadoEnIso || new Date())}`, 345, metaTop + 26, { width: 190 });

        pdfDoc.y = metaTop + 72;

        // Cuerpo del documento (con paginación automática de PDFKit)
        pdfDoc.fillColor('#1e293b').font('Helvetica').fontSize(10.5);
        const paragraphs = contenido.split(/\n/);
        paragraphs.forEach((line) => {
            const trimmed = line.trim();
            if (!trimmed) {
                pdfDoc.moveDown(0.45);
            } else {
                const isHeading = /^(PRIMERO|SEGUNDO|TERCERO|CUARTO|QUINTO|SEXTO|SÉPTIMO|\d+\.)/.test(trimmed);
                pdfDoc.font(isHeading ? 'Helvetica-Bold' : 'Helvetica').fontSize(10.2).fillColor('#1e293b')
                    .text(trimmed, 48, pdfDoc.y, {
                        width: pdfDoc.page.width - 96,
                        align: 'justify',
                        lineGap: 3
                    });
                pdfDoc.moveDown(0.2);
            }
        });

        // Bloque de firma y certificado de auditoría
        if (pdfDoc.y > pdfDoc.page.height - 260) {
            pdfDoc.addPage();
        } else {
            pdfDoc.moveDown(1.2);
        }

        const certTop = pdfDoc.y;
        const boxWidth = pdfDoc.page.width - 96;

        if (isSigned) {
            pdfDoc.roundedRect(48, certTop, boxWidth, 198, 8).fillAndStroke('#faf5ff', '#a855f7');
            pdfDoc.fillColor('#4c1d95').font('Helvetica-Bold').fontSize(10.5)
                .text('CERTIFICADO DE FIRMA ELECTRÓNICA SIMPLE (LEY N° 19.799)', 62, certTop + 12);

            // Recuadro del trazo
            const sigBoxX = 62;
            const sigBoxY = certTop + 34;
            const sigBoxW = 180;
            const sigBoxH = 74;
            pdfDoc.roundedRect(sigBoxX, sigBoxY, sigBoxW, sigBoxH, 6).fillAndStroke('#ffffff', '#cbd5e1');
            if (sigBuffer) {
                try {
                    pdfDoc.image(sigBuffer, sigBoxX + 6, sigBoxY + 6, {
                        fit: [sigBoxW - 12, sigBoxH - 12],
                        align: 'center',
                        valign: 'center'
                    });
                } catch (_) {
                    pdfDoc.fillColor('#64748b').font('Helvetica-Oblique').fontSize(9)
                        .text('Firma digital registrada', sigBoxX + 12, sigBoxY + 30);
                }
            }
            pdfDoc.fillColor('#475569').font('Helvetica').fontSize(8)
                .text('Trazo manuscrito digitalizado', sigBoxX, sigBoxY + sigBoxH + 4, { width: sigBoxW, align: 'center' });

            // Metadatos de verificación a la derecha
            const metaX = sigBoxX + sigBoxW + 18;
            const metaW = boxWidth - sigBoxW - 44;
            pdfDoc.fillColor('#0f172a').font('Helvetica-Bold').fontSize(9)
                .text(`Firmante: ${firmaData.firmanteNombre || razonSocial}`, metaX, sigBoxY, { width: metaW });
            pdfDoc.fillColor('#334155').font('Helvetica').fontSize(8.5)
                .text(`RUT Firmante: ${firmaData.firmanteRut || rut}`, metaX, sigBoxY + 15, { width: metaW })
                .text(`Correo verificado (OTP 6 dígitos): ${firmaData.firmanteEmail || '-'}`, metaX, sigBoxY + 29, { width: metaW })
                .text(`Fecha y hora (Chile): ${formatChileDateTime(firmaData.firmadoEnIso)}`, metaX, sigBoxY + 43, { width: metaW })
                .text(`Dirección IP: ${firmaData.firmaIp || '-'}`, metaX, sigBoxY + 57, { width: metaW })
                .text(`Folio de verificación: ${folio}`, metaX, sigBoxY + 71, { width: metaW });

            // Huella SHA-256 inferior
            pdfDoc.moveTo(62, certTop + 132).lineTo(48 + boxWidth - 14, certTop + 132).strokeColor('#d8b4fe').lineWidth(0.7).stroke();
            pdfDoc.fillColor('#4c1d95').font('Helvetica-Bold').fontSize(8)
                .text('HUELLA DE INTEGRIDAD CRIPTOGRÁFICA (SHA-256):', 62, certTop + 140);
            pdfDoc.fillColor('#334155').font('Courier').fontSize(7.6)
                .text(String(firmaData.hashIntegridad || '-'), 62, certTop + 152, { width: boxWidth - 28 });
            pdfDoc.fillColor('#64748b').font('Helvetica').fontSize(7.5)
                .text('Este documento fue firmado electrónicamente en el Portal Cliente de SV Contabilidades mediante doble validación (trazo digitalizado + código único OTP por correo). Cualquier alteración posterior invalida la huella SHA-256.', 62, certTop + 168, { width: boxWidth - 28 });
        } else {
            pdfDoc.roundedRect(48, certTop, boxWidth, 68, 8).fillAndStroke('#fffbeb', '#f59e0b');
            pdfDoc.fillColor('#92400e').font('Helvetica-Bold').fontSize(10)
                .text('DOCUMENTO PENDIENTE DE FIRMA ELECTRÓNICA', 62, certTop + 14);
            pdfDoc.fillColor('#78350f').font('Helvetica').fontSize(9)
                .text('Este archivo corresponde a un borrador previo a la firma. Para formalizarlo, ingresa a tu Portal Cliente de SV Contabilidades en la sección "Firmas".', 62, certTop + 32, { width: boxWidth - 28 });
        }

        pdfDoc.end();
    });
}

module.exports = {
    OTP_TTL_MS,
    OTP_MAX_ATTEMPTS,
    SIGNATURE_TEMPLATES,
    buildTemplateBody,
    generateOtpCode,
    generateOtpSalt,
    hashOtpCode,
    verifyOtpCode,
    validateSignatureDataUrl,
    computeSignedDocumentHash,
    buildVerificationFolio,
    maskEmail,
    sanitizeFirmaForClient,
    formatChileDateTime,
    generateSignedDocumentPdfBuffer
};
