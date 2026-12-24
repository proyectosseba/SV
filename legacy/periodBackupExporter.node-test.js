const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const exporter = require('./periodBackupExporter.js');
const honorariosDomain = require('./honorariosDomain.js');

test('Dry-run Pro Pyme General: genera paquete {RUT}_{YYYY-MM}_cierre determinista con SHA-256 y limpia sandbox', () => {
    const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'sv-backup-dryrun-'));
    try {
        const bundle = exporter.buildPeriodClosureBundle({
            cliente: {
                id: '76.111.222-3',
                rut: '76.111.222-3',
                razonSocial: 'Fixture Efímero Pro Pyme SpA',
                regimenTributario: 'PRO_PYME_GENERAL',
                tieneTrabajadores: true
            },
            periodo: '2026-12',
            periodRecord: { periodo: '2026-12', estado: 'CERRADO', cerradoPor: 'contador@sv.cl' },
            facturas: [
                {
                    TIPO: 'VENTA', TIPO_DTE: '33', FOLIO: '142', FECHA: '2026-12-22', PERIODO: '2026-12',
                    RUT_RECEPTOR: '77.888.999-K', NETO: 150000, IVA: 28500, TOTAL: 178500
                },
                {
                    TIPO: 'COMPRA', TIPO_DTE: '33', FOLIO: '2385', FECHA: '2026-12-22', PERIODO: '2026-12',
                    RUT_EMISOR: '76.543.210-8', NETO: 120000, IVA: 22800, TOTAL: 142800, tratamientoIva: 'credito_fiscal'
                }
            ],
            movimientos: [
                { fecha: '2026-12-22', periodo: '2026-12', cargoAbono: 'ABONO', monto: 178500, numeroOperacion: '8845120', conciliado: true, glosaBanco: 'Pago Fact 142' }
            ],
            liquidaciones: [
                { periodo: '2026-12', trabajadorId: '18.111.222-3', sueldoLiquido: 650000 }
            ],
            generatedAt: '2026-12-31T23:59:00.000Z'
        });

        assert.equal(bundle.folderName, '76111222-3_2026-12_cierre');
        assert.equal(bundle.estadoPeriodo, 'CERRADO');
        assert.ok(bundle.files['00_metadatos_cierre.json']);
        assert.ok(bundle.files['01_rcv_dtes.json']);
        assert.ok(bundle.files['01_rcv_dtes.csv']);
        assert.ok(bundle.files['02_cartola_conciliada.json']);
        assert.ok(bundle.files['02_cartola_conciliada.csv']);
        assert.ok(bundle.files['03_resumen_f29.json']);
        assert.ok(bundle.files['04_libro_mayor_asientos.json']);
        assert.ok(bundle.files['05_nomina_liquidaciones.json']);
        assert.ok(bundle.files['MANIFEST_SHA256.json']);

        const written = exporter.writePeriodClosureBundle(bundle, tmpBase);
        assert.equal(fs.existsSync(path.join(written.outputDir, 'MANIFEST_SHA256.json')), true);

        const manifest = JSON.parse(fs.readFileSync(path.join(written.outputDir, 'MANIFEST_SHA256.json'), 'utf8'));
        assert.equal(Object.keys(manifest.archivos).length, bundle.fileNames.length - 1);
        assert.match(manifest.archivos['03_resumen_f29.json'].sha256, /^[a-f0-9]{64}$/);
    } finally {
        fs.rmSync(tmpBase, { recursive: true, force: true });
        assert.equal(fs.existsSync(tmpBase), false);
    }
});

test('Dry-run Segunda Categoría (Honorarios): exporta honorarios y omite RCV/F29/Nómina', () => {
    const boleta = honorariosDomain.normalizeBoletaHonorarios({
        fecha: '2026-12-10',
        folio: '501',
        rutReceptor: '76.111.222-3',
        nombreReceptor: 'Pagador SpA',
        montoBruto: 1000000,
        estado: 'COBRADO',
        aprobada: true
    }).value;

    const bundle = exporter.buildPeriodClosureBundle({
        cliente: {
            id: '15.222.333-4',
            rut: '15.222.333-4',
            razonSocial: 'Profesional Efímero',
            regimenTributario: 'SEGUNDA_CATEGORIA_HONORARIOS',
            tieneTrabajadores: false
        },
        periodo: '2026-12',
        periodRecord: { periodo: '2026-12', estado: 'CERRADO' },
        honorarios: [boleta],
        movimientos: [
            { fecha: '2026-12-12', periodo: '2026-12', cargoAbono: 'ABONO', monto: 847500, conciliado: true, matchHonorarios: true }
        ],
        generatedAt: '2026-12-31T23:59:00.000Z'
    });

    assert.equal(bundle.folderName, '15222333-4_2026-12_cierre');
    assert.ok(bundle.files['03_honorarios_2da_categoria.json']);
    assert.ok(bundle.files['03_honorarios_2da_categoria.csv']);
    assert.equal(bundle.files['01_rcv_dtes.json'], undefined);
    assert.equal(bundle.files['03_resumen_f29.json'], undefined);
    assert.equal(bundle.files['05_nomina_liquidaciones.json'], undefined);

    const honJson = JSON.parse(bundle.files['03_honorarios_2da_categoria.json']);
    assert.equal(honJson.resumen.mensual.bruto, 1000000);
    assert.equal(honJson.resumen.mensual.retencion, 152500);
    assert.equal(honJson.resumen.mensual.liquido, 847500);
    assert.equal(honJson.resumen.mensual.diferenciaCajaVsLiquido, 0);
});
