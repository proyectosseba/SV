/**
 * @module periodBackupExporter
 * @description Utilidad determinista de respaldo y exportación de cierre por período `YYYY-MM`.
 *
 * Características clave:
 * - 100% determinista: SIN IA y SIN escrituras en Firestore (modo estrictamente solo lectura).
 * - Genera un paquete auditable `{RUT}_{YYYY-MM}_cierre` con:
 *   * `00_metadatos_cierre.json`: datos del cliente, régimen, período, estado (`ABIERTO`/`CERRADO`) y auditoría.
 *   * `01_rcv_dtes.json` y `01_rcv_dtes.csv`: DTEs/RCV del período (para `PRO_PYME_GENERAL`).
 *   * `02_cartola_conciliada.json` y `02_cartola_conciliada.csv`: saldos, movimientos conciliados y partidas abiertas.
 *   * `03_resumen_f29.json`: cálculo/declaración F29 (para `PRO_PYME_GENERAL`).
 *   * `03_honorarios_2da_categoria.json` y `.csv`: boletas, retenciones, acumulados y cruce con caja (para `SEGUNDA_CATEGORIA_HONORARIOS`).
 *   * `04_libro_mayor_asientos.json`: asientos contables y saldos a favor del período.
 *   * `05_nomina_liquidaciones.json`: incluido solo si el cliente tiene trabajadores/liquidaciones en el período.
 *   * `MANIFEST_SHA256.json`: hashes SHA-256 de cada archivo exportado para integridad y trazabilidad.
 *
 * Uso CLI (solo lectura desde Firestore cuando existan clientes reales):
 *   node legacy/periodBackupExporter.js --rut 76.123.456-7 --periodo 2026-12 --out ./respaldos
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const accounting = require('./accountingDomain.js');
const f29Engine = require('./f29Engine.js');
const honorariosDomain = require('./honorariosDomain.js');
const periodLock = require('./periodLock.js');

function sanitizeFolderSegment(value) {
    return String(value || '')
        .trim()
        .replace(/[^a-zA-Z0-9._-]/g, '')
        .replace(/\.+/g, '');
}

function sha256(content) {
    return crypto.createHash('sha256').update(String(content), 'utf8').digest('hex');
}

function escapeCsvCell(value) {
    const str = value === null || value === undefined ? '' : String(value);
    if (/[;"\r\n,]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

function toCsv(columns, rows) {
    const header = columns.map(c => escapeCsvCell(c.label)).join(';');
    const body = (rows || []).map(row =>
        columns.map(c => escapeCsvCell(typeof c.get === 'function' ? c.get(row) : row[c.key])).join(';')
    );
    return [header, ...body].join('\n') + '\n';
}

function stableJson(obj) {
    return JSON.stringify(obj, null, 2) + '\n';
}

function matchesPeriodo(recordPeriodo, recordFecha, targetPeriodo) {
    const norm = accounting.normalizePeriodo(recordPeriodo || recordFecha);
    return norm === targetPeriodo;
}

/**
 * Construye en memoria el paquete determinista `{RUT}_{YYYY-MM}_cierre` sin escribir en BD ni disco.
 */
function buildPeriodClosureBundle({
    cliente = {},
    periodo,
    periodRecord = null,
    auditoriaPeriodos = [],
    facturas = [],
    asientos = [],
    movimientos = [],
    cartolas = [],
    saldosFavor = [],
    f29 = null,
    honorarios = [],
    liquidaciones = [],
    generatedAt = new Date().toISOString()
} = {}) {
    const periodoNorm = accounting.normalizePeriodo(periodo);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(periodoNorm)) {
        throw new Error('El período debe usar formato YYYY-MM.');
    }

    const rutRaw = String(cliente.rut || cliente.id || '').trim();
    if (!rutRaw) {
        throw new Error('El objeto cliente debe incluir rut o id.');
    }

    const regimen = honorariosDomain.normalizeRegimenTributario(cliente.regimenTributario);
    const rutSegment = sanitizeFolderSegment(rutRaw);
    const folderName = `${rutSegment}_${periodoNorm}_cierre`;
    const estadoPeriodo = periodLock.normalizePeriodState(periodRecord && periodRecord.estado);

    // Filtrar registros estrictamente al período objetivo
    const dtesPeriodo = (facturas || [])
        .map(f => accounting.normalizeDte(f))
        .filter(f => matchesPeriodo(f['MES_AÑO'] || f.periodo, f.FECHA, periodoNorm));

    const movsPeriodo = (movimientos || [])
        .filter(m => matchesPeriodo(m.periodo, m.fecha, periodoNorm));

    const cartolasPeriodo = (cartolas || [])
        .filter(c => !c.periodo || matchesPeriodo(c.periodo, c.fecha, periodoNorm));

    const asientosPeriodo = (asientos || [])
        .filter(a => matchesPeriodo(a.periodo && a.periodo.id ? a.periodo.id : a.periodo, a.fecha, periodoNorm));

    const liquidacionesPeriodo = (liquidaciones || [])
        .filter(l => matchesPeriodo(l.periodo || l.mesAno, l.fecha, periodoNorm));

    const auditoriaPeriodo = (auditoriaPeriodos || [])
        .filter(a => accounting.normalizePeriodo(a.periodo) === periodoNorm);

    const files = {};

    // 1. Cartola conciliada (aplica a ambos regímenes)
    const totalAbonos = movsPeriodo.reduce((s, m) => s + (String(m.cargoAbono || m.tipo || '').toUpperCase() === 'ABONO' || Number(m.abono) > 0 ? Math.abs(Number(m.abono || m.monto) || 0) : 0), 0);
    const totalCargos = movsPeriodo.reduce((s, m) => s + (String(m.cargoAbono || m.tipo || '').toUpperCase() === 'CARGO' || Number(m.cargo) > 0 ? Math.abs(Number(m.cargo || m.monto) || 0) : 0), 0);
    const conciliadosCount = movsPeriodo.filter(m => Boolean(m.conciliado)).length;

    files['02_cartola_conciliada.json'] = stableJson({
        periodo: periodoNorm,
        cartolas: cartolasPeriodo,
        resumenBanco: {
            totalMovimientos: movsPeriodo.length,
            conciliados: conciliadosCount,
            pendientes: movsPeriodo.length - conciliadosCount,
            totalAbonos: Math.round(totalAbonos),
            totalCargos: Math.round(totalCargos)
        },
        movimientos: movsPeriodo
    });

    files['02_cartola_conciliada.csv'] = toCsv([
        { label: 'fecha', key: 'fecha' },
        { label: 'numero_operacion', get: r => r.numeroOperacion || '' },
        { label: 'tipo', get: r => r.cargoAbono || r.tipo || '' },
        { label: 'monto', get: r => Math.round(Number(r.monto || r.abono || r.cargo || 0)) },
        { label: 'conciliado', get: r => (r.conciliado ? 'SI' : 'NO') },
        { label: 'glosa', get: r => r.glosaBanco || r.descripcion || r.glosa || '' }
    ], movsPeriodo);

    if (regimen === honorariosDomain.REGIMEN_HONORARIOS) {
        // Régimen Segunda Categoría: Honorarios, retenciones y cruce con caja
        const anio = Number(periodoNorm.slice(0, 4));
        const boletasPeriodo = (honorarios || []).filter(b => matchesPeriodo(b.periodo, b.fecha, periodoNorm));
        const resumenHon = honorariosDomain.calculateHonorariosSummary({
            boletas: honorarios || [],
            movimientosBanco: movsPeriodo,
            periodo: periodoNorm,
            anioTributario: anio
        });

        files['03_honorarios_2da_categoria.json'] = stableJson({
            periodo: periodoNorm,
            anioTributario: anio,
            resumen: resumenHon,
            boletas: boletasPeriodo
        });

        files['03_honorarios_2da_categoria.csv'] = toCsv([
            { label: 'fecha', key: 'fecha' },
            { label: 'folio', key: 'folio' },
            { label: 'rut_receptor', key: 'rutReceptor' },
            { label: 'nombre_receptor', key: 'nombreReceptor' },
            { label: 'monto_bruto', key: 'montoBruto' },
            { label: 'tasa_retencion', key: 'tasaRetencion' },
            { label: 'monto_retencion', key: 'montoRetencion' },
            { label: 'monto_liquido', key: 'montoLiquido' },
            { label: 'monto_cobrado', key: 'montoCobrado' },
            { label: 'saldo_pendiente', key: 'saldoPendiente' },
            { label: 'estado', key: 'estado' },
            { label: 'aprobada_cliente', get: r => (r.aprobada ? 'SI' : 'NO') }
        ], boletasPeriodo);
    } else {
        // Régimen Pro Pyme General: RCV/DTEs + F29 + Libro Mayor
        files['01_rcv_dtes.json'] = stableJson({
            periodo: periodoNorm,
            cantidad: dtesPeriodo.length,
            dtes: dtesPeriodo
        });

        files['01_rcv_dtes.csv'] = toCsv([
            { label: 'fecha', key: 'FECHA' },
            { label: 'tipo', key: 'TIPO' },
            { label: 'tipo_dte', key: 'TIPO_DTE' },
            { label: 'folio', key: 'FOLIO' },
            { label: 'folio_ref', get: r => r.facturaReferenciaFolio || '' },
            { label: 'rut_contraparte', get: r => r.TIPO === 'VENTA' ? (r.RUT_RECEPTOR || '') : (r.RUT_EMISOR || '') },
            { label: 'tratamiento_iva', get: r => r.tratamientoIva || 'credito_fiscal' },
            { label: 'neto', key: 'NETO' },
            { label: 'iva', key: 'IVA' },
            { label: 'total', key: 'TOTAL' },
            { label: 'estado_pago', get: r => r.estado || 'PENDIENTE' },
            { label: 'saldo_pendiente', get: r => r.saldoPendiente ?? r.TOTAL }
        ], dtesPeriodo);

        const f29Calculado = f29 || f29Engine.calculateF29FromRecords({
            periodo: periodoNorm,
            cliente,
            facturas: dtesPeriodo,
            liquidaciones: liquidacionesPeriodo,
            remanenteAnterior: 0
        }).value;

        files['03_resumen_f29.json'] = stableJson({
            periodo: periodoNorm,
            f29: f29Calculado
        });
    }

    // Libro Mayor / Asientos y Saldos a Favor
    files['04_libro_mayor_asientos.json'] = stableJson({
        periodo: periodoNorm,
        cantidadAsientos: asientosPeriodo.length,
        asientos: asientosPeriodo,
        saldosFavor: saldosFavor || []
    });

    // Nómina (solo si aplica)
    if (liquidacionesPeriodo.length > 0 || cliente.tieneTrabajadores === true) {
        files['05_nomina_liquidaciones.json'] = stableJson({
            periodo: periodoNorm,
            cantidad: liquidacionesPeriodo.length,
            liquidaciones: liquidacionesPeriodo
        });
    }

    // Metadatos del cierre (siempre presente)
    files['00_metadatos_cierre.json'] = stableJson({
        schemaVersion: 'sv.period-backup.v1',
        folderName,
        generadoEn: generatedAt,
        soloLecturaSinIA: true,
        cliente: {
            id: cliente.id || rutRaw,
            rut: rutRaw,
            razonSocial: cliente.razonSocial || cliente.nombre || '',
            regimenTributario: regimen
        },
        periodo: periodoNorm,
        estadoPeriodo,
        periodRecord: periodRecord || { periodo: periodoNorm, estado: estadoPeriodo },
        auditoriaPeriodos: auditoriaPeriodo,
        archivosIncluidos: Object.keys(files).concat(['00_metadatos_cierre.json', 'MANIFEST_SHA256.json']).sort()
    });

    // Manifiesto de integridad SHA-256
    const manifestEntries = {};
    for (const [fileName, content] of Object.entries(files).sort(([a], [b]) => a.localeCompare(b))) {
        manifestEntries[fileName] = {
            bytes: Buffer.byteLength(content, 'utf8'),
            sha256: sha256(content)
        };
    }
    files['MANIFEST_SHA256.json'] = stableJson({
        folderName,
        periodo: periodoNorm,
        generadoEn: generatedAt,
        algoritmo: 'SHA-256',
        archivos: manifestEntries
    });

    return {
        folderName,
        periodo: periodoNorm,
        regimenTributario: regimen,
        estadoPeriodo,
        fileNames: Object.keys(files).sort(),
        files
    };
}

/**
 * Escribe en disco el paquete construido (en `<targetBaseDir>/<folderName>/`).
 * No modifica ninguna colección en Firestore.
 */
function writePeriodClosureBundle(bundle, targetBaseDir) {
    if (!bundle || !bundle.folderName || !bundle.files) {
        throw new Error('Bundle de respaldo inválido.');
    }
    const outputDir = path.join(path.resolve(targetBaseDir), bundle.folderName);
    fs.mkdirSync(outputDir, { recursive: true });
    for (const [fileName, content] of Object.entries(bundle.files)) {
        fs.writeFileSync(path.join(outputDir, fileName), content, 'utf8');
    }
    return { outputDir, fileCount: Object.keys(bundle.files).length };
}

/**
 * Lectura CLI solo-lectura desde Firestore (para uso operativo con clientes reales).
 */
async function exportFromFirestoreReadOnly({ rut, periodo, outDir }) {
    const admin = require('firebase-admin');
    const { getFirestore } = require('firebase-admin/firestore');
    const serviceAccountPath = path.join(__dirname, 'serviceAccountKey.json');
    if (!fs.existsSync(serviceAccountPath)) {
        throw new Error('No se encontró legacy/serviceAccountKey.json.');
    }
    if (!admin.apps || !admin.apps.length) {
        admin.initializeApp({ credential: admin.cert(require(serviceAccountPath)) });
    }
    const db = getFirestore();

    const snapClientes = await db.collection('clientes').get();
    const rutNorm = accounting.normalizeRut(rut);
    const clientDoc = snapClientes.docs.find(d =>
        d.id === rut ||
        accounting.normalizeRut(d.id) === rutNorm ||
        accounting.normalizeRut(d.data().rut) === rutNorm
    );
    if (!clientDoc) {
        throw new Error(`No se encontró cliente con identificador "${rut}".`);
    }

    const cliente = { id: clientDoc.id, ...clientDoc.data() };
    const base = `clientes/${clientDoc.id}`;
    const [
        periodSnap, auditSnap, facturasSnap, asientosSnap, movsSnap,
        cartolasSnap, saldosSnap, f29Snap, honorariosSnap, liqSnap
    ] = await Promise.all([
        db.collection(`${base}/periodos`).doc(accounting.normalizePeriodo(periodo)).get(),
        db.collection(`${base}/auditoriaPeriodos`).get(),
        db.collection(`${base}/facturas`).get(),
        db.collection(`${base}/asientos`).get(),
        db.collection(`${base}/movimientos`).get(),
        db.collection(`${base}/cartolas`).get(),
        db.collection(`${base}/saldosFavor`).get(),
        db.collection(`${base}/impuestos`).doc(accounting.normalizePeriodo(periodo)).get(),
        db.collection(`${base}/honorarios`).get(),
        db.collection(`${base}/liquidaciones`).get()
    ]);

    const bundle = buildPeriodClosureBundle({
        cliente,
        periodo,
        periodRecord: periodSnap.exists ? { id: periodSnap.id, ...periodSnap.data() } : null,
        auditoriaPeriodos: auditSnap.docs.map(d => ({ id: d.id, ...d.data() })),
        facturas: facturasSnap.docs.map(d => ({ id: d.id, ...d.data() })),
        asientos: asientosSnap.docs.map(d => ({ id: d.id, ...d.data() })),
        movimientos: movsSnap.docs.map(d => ({ id: d.id, ...d.data() })),
        cartolas: cartolasSnap.docs.map(d => ({ id: d.id, ...d.data() })),
        saldosFavor: saldosSnap.docs.map(d => ({ id: d.id, ...d.data() })),
        f29: f29Snap.exists ? { id: f29Snap.id, ...f29Snap.data() } : null,
        honorarios: honorariosSnap.docs.map(d => ({ id: d.id, ...d.data() })),
        liquidaciones: liqSnap.docs.map(d => ({ id: d.id, ...d.data() }))
    });

    const written = writePeriodClosureBundle(bundle, outDir);
    return { ...written, folderName: bundle.folderName, estadoPeriodo: bundle.estadoPeriodo };
}

if (require.main === module) {
    const args = process.argv.slice(2);
    const getArg = (flag) => {
        const idx = args.indexOf(flag);
        return idx >= 0 ? args[idx + 1] : '';
    };
    const rut = getArg('--rut');
    const periodo = getArg('--periodo');
    const outDir = getArg('--out') || path.join(__dirname, 'respaldos');

    if (!rut || !periodo) {
        console.error('Uso: node legacy/periodBackupExporter.js --rut <RUT> --periodo <YYYY-MM> [--out <directorio>]');
        process.exit(1);
    }

    exportFromFirestoreReadOnly({ rut, periodo, outDir })
        .then(res => console.log(JSON.stringify({ ok: true, ...res }, null, 2)))
        .catch(err => {
            console.error('Error generando respaldo:', err.message);
            process.exit(1);
        });
}

module.exports = {
    buildPeriodClosureBundle,
    writePeriodClosureBundle,
    exportFromFirestoreReadOnly
};
