const test = require('node:test');
const assert = require('node:assert/strict');
const docCls = require('./documentClassification');

test('calcula hash sha256 estable para detectar archivos idénticos', () => {
    const hashA = docCls.computeFileHash(Buffer.from('factura-123'));
    const hashB = docCls.computeFileHash(Buffer.from('factura-123'));
    const hashC = docCls.computeFileHash(Buffer.from('factura-124'));

    assert.equal(hashA, hashB);
    assert.notEqual(hashA, hashC);
    assert.equal(docCls.computeFileHash(Buffer.alloc(0)), null);
});

test('detecta posibles duplicados por hash de contenido o por nombre de archivo', () => {
    const hash = docCls.computeFileHash(Buffer.from('pdf-binario'));
    const existing = [
        { id: 'doc-1', nombreArchivo: 'Factura_100.pdf', contenidoHash: hash },
        { id: 'doc-2', nombreArchivo: 'Boleta_200.pdf', contenidoHash: 'otro-hash' }
    ];

    const byHash = docCls.findDuplicateUploadedDocument(existing, {
        contenidoHash: hash,
        nombreArchivo: 'copia.pdf'
    });
    assert.equal(byHash.match.id, 'doc-1');
    assert.equal(byHash.reason, 'contenido_identico');

    const byName = docCls.findDuplicateUploadedDocument(existing, {
        contenidoHash: 'distinto',
        nombreArchivo: 'boleta_200.pdf'
    });
    assert.equal(byName.match.id, 'doc-2');
    assert.equal(byName.reason, 'mismo_nombre');

    const excluded = docCls.findDuplicateUploadedDocument(existing, {
        contenidoHash: hash,
        nombreArchivo: 'Factura_100.pdf',
        excludeId: 'doc-1'
    });
    assert.equal(excluded, null);
});

test('construye patch de clasificación para documento ya registrado sin duplicar', () => {
    const result = docCls.buildManualClassificationPatch({
        estado: 'registrado',
        clasificacion: 'DTE_YA_REGISTRADO',
        observacion: 'Ya ingresado desde RCV SII',
        clasificadoPor: 'contador@estudio.cl'
    });

    assert.equal(result.success, true);
    assert.equal(result.value.estado, 'registrado');
    assert.equal(result.value.registroContable, 'registrado');
    assert.equal(result.value.duplicado, false);
    assert.equal(result.value.observacion, 'Ya ingresado desde RCV SII');
});

test('marca documento como duplicado y genera observación por defecto', () => {
    const result = docCls.buildManualClassificationPatch({
        estado: 'duplicado',
        duplicadoDe: 'doc-original'
    });

    assert.equal(result.success, true);
    assert.equal(result.value.estado, 'duplicado');
    assert.equal(result.value.duplicado, true);
    assert.equal(result.value.registroContable, 'omitido_duplicado');
    assert.equal(result.value.duplicadoDe, 'doc-original');
    assert.match(result.value.observacion, /doc-original/);
});

test('exige observación cuando el estado es observado', () => {
    const rejected = docCls.buildManualClassificationPatch({
        estado: 'observado',
        observacion: '   '
    });
    assert.equal(rejected.success, false);

    const accepted = docCls.buildManualClassificationPatch({
        estado: 'observado',
        clasificacion: 'COMPRA',
        observacion: 'Falta página con monto total'
    });
    assert.equal(accepted.success, true);
    assert.equal(accepted.value.estado, 'observado');
    assert.equal(accepted.value.observacion, 'Falta página con monto total');
});

test('rechaza estados o clasificaciones inválidas', () => {
    assert.equal(docCls.buildManualClassificationPatch({ estado: 'inventado' }).success, false);
    assert.equal(docCls.buildManualClassificationPatch({ estado: 'clasificado', clasificacion: 'NO_EXISTE' }).success, false);
});
