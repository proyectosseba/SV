const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fileSecurity = require('./fileSecurity.js');

const VALID_PDF_B64 = Buffer.from('%PDF-1.4\n%Valid test PDF\n%%EOF').toString('base64');
const VALID_PNG_B64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]).toString('base64');
const VALID_JPG_B64 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64');
const VALID_XLSX_B64 = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]).toString('base64');
const VALID_CSV_B64 = Buffer.from('fecha;folio;monto\n2026-12-01;100;50000\n', 'utf8').toString('base64');

test('Acepta PDF, PNG, JPG, XLSX y CSV válidos y genera ruta canónica + SHA-256', () => {
    const cases = [
        ['factura.pdf', 'application/pdf', VALID_PDF_B64],
        ['comprobante.png', 'image/png', VALID_PNG_B64],
        ['boleta.jpg', 'image/jpeg', VALID_JPG_B64],
        ['cartola.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', VALID_XLSX_B64],
        ['movimientos.csv', 'text/csv', VALID_CSV_B64]
    ];

    for (const [filename, mimeType, fileBase64] of cases) {
        const res = fileSecurity.validateUploadedFile({ fileBase64, filename, mimeType });
        assert.equal(res.success, true, `Debe aceptar ${filename}: ${res.error || ''}`);
        assert.match(res.value.contenidoHash, /^[a-f0-9]{64}$/);
        assert.ok(res.value.tamanoBytes > 0);
    }

    const paths = fileSecurity.buildCanonicalStoragePaths({
        clienteId: '76.123.456-7',
        periodo: '2026-12',
        modulo: 'documentos',
        sanitizedFilename: 'factura.pdf',
        uniqueSuffix: '1234'
    });
    assert.equal(paths.storagePath, 'clientes/76.123.456-7/2026-12/documentos/1234_factura.pdf');
    assert.equal(paths.localRelativePath, 'uploads/clientes/761234567/2026-12/documentos/1234_factura.pdf');
});

test('Rechaza extensiones no permitidas, archivos > 10MB y contenido falsificado (magic bytes)', () => {
    // 1. Extensión no permitida (.exe, .html, .js, .svg)
    for (const badName of ['virus.exe', 'phish.html', 'script.js', 'xss.svg']) {
        const res = fileSecurity.validateUploadedFile({
            fileBase64: VALID_CSV_B64,
            filename: badName,
            mimeType: 'text/plain'
        });
        assert.equal(res.success, false);
        assert.equal(res.status, 415);
    }

    // 2. Tamaño superior al límite (HTTP 413)
    const oversized = fileSecurity.validateUploadedFile({
        fileBase64: VALID_PDF_B64,
        filename: 'grande.pdf',
        mimeType: 'application/pdf',
        maxBytes: 10
    });
    assert.equal(oversized.success, false);
    assert.equal(oversized.status, 413);

    // 3. Archivo falsificado (HTML renombrado a .pdf)
    const spoofedPdf = fileSecurity.validateUploadedFile({
        fileBase64: Buffer.from('<html><script>alert(1)</script></html>').toString('base64'),
        filename: 'falso.pdf',
        mimeType: 'application/pdf'
    });
    assert.equal(spoofedPdf.success, false);
    assert.equal(spoofedPdf.status, 415);

    // 4. MIME incompatible con extensión
    const badMime = fileSecurity.validateUploadedFile({
        fileBase64: VALID_PDF_B64,
        filename: 'doc.pdf',
        mimeType: 'text/html'
    });
    assert.equal(badMime.success, false);
    assert.equal(badMime.status, 415);
});

test('Bloquea path traversal y prefijos fuera de uploads/', () => {
    const baseDir = path.resolve(__dirname);
    assert.equal(fileSecurity.resolveSafeLocalUploadPath(baseDir, '../server.js').allowed, false);
    assert.equal(fileSecurity.resolveSafeLocalUploadPath(baseDir, 'uploads_evil/file.pdf').allowed, false);
    assert.equal(fileSecurity.resolveSafeLocalUploadPath(baseDir, 'uploads/clientes/123/2026-12/documentos/a.pdf').allowed, true);
});

test('Política de subida documental: solo PDF por defecto y ampliación explícita/acotada por env', () => {
    const defaultPolicy = fileSecurity.resolveDocumentUploadPolicy({});
    assert.deepEqual(defaultPolicy.allowedExtensions, ['.pdf']);
    assert.equal(defaultPolicy.maxBytes, fileSecurity.MAX_FILE_SIZE_BYTES);

    // Con política por defecto rechaza PNG aunque sea válido
    const pngRejected = fileSecurity.validateUploadedFile({
        fileBase64: VALID_PNG_B64,
        filename: 'boleta.png',
        mimeType: 'image/png',
        allowedExtensions: defaultPolicy.allowedExtensions
    });
    assert.equal(pngRejected.success, false);
    assert.equal(pngRejected.status, 415);
    assert.equal(pngRejected.code, 'UNSUPPORTED_FILE_TYPE');

    // Habilitación explícita de imágenes y planillas (ignorando tipos peligrosos)
    const customPolicy = fileSecurity.resolveDocumentUploadPolicy({
        DOCUMENT_UPLOAD_ALLOWED_TYPES: 'pdf,png,xlsx,exe,svg',
        DOCUMENT_UPLOAD_MAX_BYTES: '2097152'
    });
    assert.deepEqual(customPolicy.allowedExtensions, ['.pdf', '.png', '.xlsx']);
    assert.equal(customPolicy.maxBytes, 2097152);

    const flagsPolicy = fileSecurity.resolveDocumentUploadPolicy({
        DOCUMENT_UPLOAD_ALLOW_IMAGES: 'true',
        DOCUMENT_UPLOAD_ALLOW_SPREADSHEETS: 'true'
    });
    assert.deepEqual(flagsPolicy.allowedExtensions, ['.pdf', '.png', '.jpg', '.jpeg', '.csv', '.xlsx']);

    // Categoría 'cartolas' habilita .csv y .xlsx por defecto sin relajar otras categorías
    const cartolasPolicy = fileSecurity.applyCategoryUploadPolicy(defaultPolicy, 'cartolas');
    assert.deepEqual(cartolasPolicy.allowedExtensions, ['.pdf', '.csv', '.xlsx']);
    const otrosPolicy = fileSecurity.applyCategoryUploadPolicy(defaultPolicy, 'compras');
    assert.deepEqual(otrosPolicy.allowedExtensions, ['.pdf']);

    const csvCartolaOk = fileSecurity.validateUploadedFile({
        fileBase64: Buffer.from('Fecha;Descripcion;Cargo;Abono\n30/12/2026;Transferencia;0;500000\n', 'utf8').toString('base64'),
        filename: 'cartola_bancaria_dic2026-v3.csv',
        mimeType: 'text/csv',
        allowedExtensions: cartolasPolicy.allowedExtensions
    });
    assert.equal(csvCartolaOk.success, true);

    const csvComprasRejected = fileSecurity.validateUploadedFile({
        fileBase64: Buffer.from('Fecha;Monto\n30/12/2026;1000\n', 'utf8').toString('base64'),
        filename: 'compras.csv',
        mimeType: 'text/csv',
        allowedExtensions: otrosPolicy.allowedExtensions
    });
    assert.equal(csvComprasRejected.success, false);
    assert.equal(csvComprasRejected.code, 'UNSUPPORTED_FILE_TYPE');
});

test('Rechaza doble extensión sospechosa, path traversal en nombre, PDF corrupto/truncado y Base64 inválido', () => {
    // 1. Doble extensión sospechosa disfrazada de .pdf
    for (const badName of ['factura.exe.pdf', 'shell.php.pdf', 'payload.js.pdf', 'xss.svg.pdf', 'macro.bat.pdf']) {
        const res = fileSecurity.validateUploadedFile({
            fileBase64: VALID_PDF_B64,
            filename: badName,
            mimeType: 'application/pdf'
        });
        assert.equal(res.success, false, `Debe rechazar ${badName}`);
        assert.equal(res.status, 415);
        assert.equal(res.code, 'SUSPICIOUS_DOUBLE_EXTENSION');
    }

    // 2. Path traversal, rutas absolutas o caracteres de control en filename
    for (const badPath of ['../../etc/passwd.pdf', 'C:\\Windows\\win.pdf', 'doc\u0000.pdf', 'carpeta/doc.pdf']) {
        const res = fileSecurity.validateUploadedFile({
            fileBase64: VALID_PDF_B64,
            filename: badPath,
            mimeType: 'application/pdf'
        });
        assert.equal(res.success, false, `Debe rechazar ${badPath}`);
        assert.equal(res.status, 400);
        assert.equal(res.code, 'INVALID_FILENAME');
    }

    // 3. PDF truncado/corrupto sin %%EOF
    const truncatedPdf = fileSecurity.validateUploadedFile({
        fileBase64: Buffer.from('%PDF-1.4\ncontenido truncado sin cierre').toString('base64'),
        filename: 'truncado.pdf',
        mimeType: 'application/pdf'
    });
    assert.equal(truncatedPdf.success, false);
    assert.equal(truncatedPdf.status, 415);
    assert.equal(truncatedPdf.code, 'INVALID_FILE_SIGNATURE');

    // 4. Base64 corrupto
    const corruptB64 = fileSecurity.validateUploadedFile({
        fileBase64: 'not-valid-base64!!!',
        filename: 'corrupto.pdf',
        mimeType: 'application/pdf'
    });
    assert.equal(corruptB64.success, false);
    assert.equal(corruptB64.status, 400);
    assert.equal(corruptB64.code, 'CORRUPT_FILE');

    // 5. Archivo vacío
    const emptyRes = fileSecurity.validateUploadedFile({
        fileBase64: '',
        filename: 'vacio.pdf',
        mimeType: 'application/pdf'
    });
    assert.equal(emptyRes.success, false);
    assert.equal(emptyRes.status, 400);
    assert.equal(emptyRes.code, 'EMPTY_FILE');

    // 6. CSV con HTML/script embebido
    const xssCsv = fileSecurity.validateUploadedFile({
        fileBase64: Buffer.from('<script>alert(1)</script>\n1,2,3').toString('base64'),
        filename: 'cartola.csv',
        mimeType: 'text/csv'
    });
    assert.equal(xssCsv.success, false);
    assert.equal(xssCsv.status, 415);
    assert.equal(xssCsv.code, 'INVALID_FILE_SIGNATURE');
});

test('buildSafeDocumentResponseHeaders valida Content-Type, endurece cabeceras y degrada MIMEs peligrosos', () => {
    const pdfHeaders = fileSecurity.buildSafeDocumentResponseHeaders({
        mimeType: 'application/pdf',
        filename: 'factura "01".pdf',
        forceDownload: false
    });
    assert.equal(pdfHeaders['Content-Type'], 'application/pdf');
    assert.equal(pdfHeaders['X-Content-Type-Options'], 'nosniff');
    assert.ok(pdfHeaders['Cache-Control'].includes('private'));
    assert.ok(pdfHeaders['Cache-Control'].includes('no-store'));
    assert.equal(pdfHeaders['X-Frame-Options'], 'DENY');
    assert.ok(pdfHeaders['Content-Disposition'].startsWith('inline; filename="factura__01_.pdf"'));

    // MIME peligroso almacenado en BD -> degradado a octet-stream + attachment
    const htmlHeaders = fileSecurity.buildSafeDocumentResponseHeaders({
        mimeType: 'text/html',
        filename: 'reporte.html',
        forceDownload: false
    });
    assert.equal(htmlHeaders['Content-Type'], 'application/octet-stream');
    assert.ok(htmlHeaders['Content-Disposition'].startsWith('attachment;'));
});

test('PDF flexible: acepta %%EOF en cola con espacios, saltos, comentarios trailing, BOM o incrementales y rechaza políglotas', () => {
    const validVariants = [
        '%PDF-1.7\r\n1 0 obj\r\n<<>>\r\nendobj\r\n%%EOF\r\n   \r\n',
        '%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n% comentario de firma digital SII\n  ',
        '%PDF-2.0\n1 0 obj\n<<>>\nendobj\n%%EOF\n2 0 obj\n<<>>\nendobj\n%%EOF\n% incremental update\n' + ' '.repeat(2048),
        '\ufeff%PDF-1.5\n1 0 obj\n<<>>\nendobj\n%%EOF\n'
    ];

    for (let i = 0; i < validVariants.length; i++) {
        const res = fileSecurity.validateUploadedFile({
            fileBase64: Buffer.from(validVariants[i], 'utf8').toString('base64'),
            filename: `valido_${i}.pdf`,
            mimeType: 'application/pdf',
            allowedExtensions: ['.pdf']
        });
        assert.equal(res.success, true, `Variante válida #${i} debe aceptarse: ${res.error || ''}`);
    }

    // Políglota HTML/script inyectado tras %%EOF -> rechazado
    const polyglotAfterEof = fileSecurity.validateUploadedFile({
        fileBase64: Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n<script>alert(1)</script>', 'utf8').toString('base64'),
        filename: 'poliglota.pdf',
        mimeType: 'application/pdf',
        allowedExtensions: ['.pdf']
    });
    assert.equal(polyglotAfterEof.success, false);
    assert.equal(polyglotAfterEof.status, 415);
    assert.equal(polyglotAfterEof.code, 'INVALID_FILE_SIGNATURE');

    // Políglota HTML antes de %PDF- -> rechazado
    const polyglotBeforeHeader = fileSecurity.validateUploadedFile({
        fileBase64: Buffer.from('<html><script>alert(1)</script></html>%PDF-1.4\n%%EOF', 'utf8').toString('base64'),
        filename: 'poliglota_head.pdf',
        mimeType: 'application/pdf',
        allowedExtensions: ['.pdf']
    });
    assert.equal(polyglotBeforeHeader.success, false);
    assert.equal(polyglotBeforeHeader.status, 415);
    assert.equal(polyglotBeforeHeader.code, 'INVALID_FILE_SIGNATURE');
});
