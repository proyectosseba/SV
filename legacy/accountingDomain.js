/**
 * @module accountingDomain
 * @description Motor de dominio contable de SV Contabilidades (partida doble, normalización de DTEs y saldos a favor).
 *
 * Responsabilidades:
 * - Normalizar DTEs chilenos (33, 34, 39, 43, 56, 61, BH) y claves estables de deduplicación (`invoiceKey`).
 * - Construir asientos balanceados (`totalDebe === totalHaber`) para ventas, compras, conciliaciones y cobros.
 *
 * Reglas contables/tributarias críticas:
 * 1. Notas de Crédito (TIPO_DTE = '61'): invierten el asiento original.
 *    - NC Compra: Debe Proveedores (total) / Haber Costo o Gasto (neto) + Haber IVA Crédito Fiscal 1105 (IVA).
 *      Si la factura referenciada (`facturaReferenciaFolio`) ya estaba pagada, genera un registro en `saldosFavor`
 *      para no ocultar el crédito en cuenta corriente del proveedor.
 *    - NC Venta: Debe Ventas (neto) + Debe IVA Débito Fiscal 2103 (IVA) / Haber Clientes por cobrar (total).
 * 2. Tratamiento IVA RCV (`tratamientoIva`):
 *    - `credito_fiscal`: imputa el IVA a cuenta 1105.
 *    - `iva_no_recuperable`: suma el IVA al costo/gasto sin alterar el monto total por pagar al proveedor ni el banco.
 *    - `uso_comun`: prorratea el IVA según `factorUsoComunPeriodo` (parte no recuperable va a costo/gasto).
 *    - `no_incluir`: se excluye del RCV y del F29 preservando trazabilidad bancaria.
 *
 * Efectos secundarios: Ninguno (módulo puro; persistencia en Firestore ocurre en `server.js`).
 */
const crypto = require('crypto');

const ACCOUNTING_SCHEMA_VERSION = 'sv.accounting.v1';

const ACCOUNT_TYPES = ['Activo', 'Pasivo', 'Patrimonio', 'Ingreso', 'Gasto', 'Costo'];
const VAT_TREATMENTS = ['credito_fiscal', 'iva_no_recuperable', 'uso_comun', 'no_incluir'];
const PERIOD_STATES = {
    OPEN: 'ABIERTO',
    CLOSED: 'CERRADO',
    BLOCKED: 'BLOQUEADO'
};

const DEFAULT_ACCOUNTS = {
    banco: { id: 'default-banco', codigo: '1102', nombre: 'Banco', tipo: 'Activo', imputable: true, activa: true },
    clientes: { id: 'default-clientes', codigo: '1103', nombre: 'Clientes por cobrar', tipo: 'Activo', imputable: true, activa: true },
    ivaCredito: { id: 'default-iva-credito', codigo: '1105', nombre: 'IVA credito fiscal', tipo: 'Activo', imputable: true, activa: true },
    activoFijo: { id: 'default-activo-fijo', codigo: '1201', nombre: 'Activo Fijo', tipo: 'Activo', imputable: true, activa: true },
    proveedores: { id: 'default-proveedores', codigo: '2101', nombre: 'Proveedores por pagar', tipo: 'Pasivo', imputable: true, activa: true },
    ivaDebito: { id: 'default-iva-debito', codigo: '2103', nombre: 'IVA debito fiscal', tipo: 'Pasivo', imputable: true, activa: true },
    ventas: { id: 'default-ventas', codigo: '4101', nombre: 'Ventas', tipo: 'Ingreso', imputable: true, activa: true },
    compras: { id: 'default-compras', codigo: '5101', nombre: 'Costo de Ventas', tipo: 'Gasto', imputable: true, activa: true },
    gastosGenerales: { id: 'default-gastos-generales', codigo: '5103', nombre: 'Gastos Generales', tipo: 'Gasto', imputable: true, activa: true }
};

function ok(value) {
    return { success: true, value };
}

function fail(error, details = {}) {
    return { success: false, error, details };
}

function roundMoney(value) {
    return Math.round((Number(value) || 0) * 100) / 100;
}

function firstPresent(...values) {
    return values.find(value => value !== undefined && value !== null && value !== '');
}

function normalizeVatTreatment(value) {
    const raw = String(value || 'credito_fiscal').trim().toLowerCase().replace(/\s+/g, '_');
    if (VAT_TREATMENTS.includes(raw)) return raw;
    if (raw === 'improcedente' || raw === 'no_recuperable') return 'iva_no_recuperable';
    if (raw === 'proporcional') return 'uso_comun';
    if (raw === 'excluir' || raw === 'excluido') return 'no_incluir';
    return 'credito_fiscal';
}

function clampFactor(value, fallback = 1) {
    if (value === undefined || value === null || value === '') return fallback;
    const num = Number(value);
    if (!Number.isFinite(num)) return fallback;
    if (num > 1 && num <= 100) return Math.min(1, Math.max(0, num / 100));
    return Math.min(1, Math.max(0, num));
}

function normalizeDte(factura = {}, periodoFallback) {
    const tipo = String(firstPresent(
        factura.TIPO,
        factura.tipo,
        factura.tipoRegistro,
        factura.tipoReg,
        factura.TIPO_REG,
        factura.tipo_registro,
        ''
    )).trim().toUpperCase();
    const fecha = firstPresent(factura.FECHA_EMISION, factura.FECHA, factura.fecha, factura.fechaEmision, '');
    const periodo = firstPresent(factura['MES_AÑO'], factura.MES_AO, factura.mesAno, factura.periodo, periodoFallback, '');
    const neto = roundMoney(firstPresent(factura.NETO, factura.neto, 0));
    const iva = roundMoney(firstPresent(factura.IVA, factura.iva, 0));
    const total = roundMoney(firstPresent(factura.TOTAL, factura.total, factura.MONTO_TOTAL, factura.montoTotal, neto + iva));
    const rutContraparte = firstPresent(factura.RUT_CLI_PROV, factura.RUT, factura.rut, '');
    const razonContraparte = firstPresent(factura.RAZON_SOCIAL, factura.RAZON, factura.razon, factura.razonSocial, '');
    const tratamientoIva = normalizeVatTreatment(firstPresent(factura.tratamientoIva, factura.TRATAMIENTO_IVA, 'credito_fiscal'));
    const facturaReferenciaFolio = String(firstPresent(
        factura.facturaReferenciaFolio,
        factura.folioReferencia,
        factura.FOLIO_REF,
        ''
    )).trim();
    const montoPagado = roundMoney(firstPresent(factura.montoPagado, 0));
    const saldoPendiente = factura.saldoPendiente !== undefined && factura.saldoPendiente !== null && factura.saldoPendiente !== ''
        ? roundMoney(factura.saldoPendiente)
        : Math.max(0, roundMoney(total - montoPagado));

    const normalized = {
        ...factura,
        TIPO: tipo,
        TIPO_DTE: String(firstPresent(factura.TIPO_DTE, factura.TIPO_DOC, factura.tipoDoc, '')).trim(),
        FECHA: fecha,
        FECHA_EMISION: fecha,
        'MES_AÑO': periodo,
        FOLIO: firstPresent(factura.FOLIO, factura.folio, factura.nDocumento, factura.numero, ''),
        NETO: neto,
        IVA: iva,
        TOTAL: total,
        tratamientoIva,
        facturaReferenciaFolio,
        montoPagado,
        saldoPendiente
    };

    if (tipo === 'VENTA') {
        normalized.RUT_RECEPTOR = firstPresent(factura.RUT_RECEPTOR, rutContraparte);
        normalized.RAZON_SOCIAL_RECEPTOR = firstPresent(factura.RAZON_SOCIAL_RECEPTOR, razonContraparte);
    } else if (tipo === 'COMPRA') {
        normalized.RUT_EMISOR = firstPresent(factura.RUT_EMISOR, rutContraparte);
        normalized.RAZON_SOCIAL_EMISOR = firstPresent(factura.RAZON_SOCIAL_EMISOR, razonContraparte);
    }

    return normalized;
}

function normalizeRut(rut) {
    return String(rut || '').replace(/\./g, '').replace(/\s/g, '').toUpperCase();
}

function invoiceKey(facturaInput = {}, periodoFallback) {
    const factura = normalizeDte(facturaInput, periodoFallback);
    const tipo = factura.TIPO;
    const periodo = normalizePeriodo(
        factura['MES_AÑO'] || periodoFromDate(factura.FECHA, periodoFallback)
    );
    const folio = String(factura.FOLIO || '').trim();
    const rutContraparte = tipo === 'VENTA' ? factura.RUT_RECEPTOR : factura.RUT_EMISOR;
    const rut = normalizeRut(rutContraparte);

    if (!['VENTA', 'COMPRA'].includes(tipo) || !periodo || !folio || !rut) return null;
    const baseKey = [tipo, periodo, folio, rut].join('|');
    const tipoDoc = String(factura.TIPO_DTE || '').trim().toUpperCase();
    if (tipoDoc === '61' || tipoDoc === '56') {
        return `${baseKey}|DTE:${tipoDoc}`;
    }
    return baseKey;
}

function dteDocumentId(key) {
    return `dte-${crypto.createHash('sha256').update(String(key)).digest('hex')}`;
}

function findInvoiceByKey(invoices, facturaInput, periodoFallback) {
    const key = invoiceKey(facturaInput, periodoFallback);
    if (!key) return null;
    return invoices.find(invoice => invoiceKey(invoice, periodoFallback) === key) || null;
}

function findInvoiceAsiento(asientos, invoiceId, key) {
    return asientos.find(asiento => {
        if (asiento.origen !== 'DTE') return false;
        const referencia = asiento.referencia || {};
        return referencia.facturaKey === key || referencia.firestoreId === invoiceId;
    }) || null;
}

function normalizePeriodo(periodo) {
    const raw = String(periodo || '').trim();
    const match = raw.match(/^(\d{4})[-/](\d{1,2})$/) || raw.match(/^(\d{1,2})[-/](\d{4})$/);
    if (!match) return raw;
    const year = match[1].length === 4 ? match[1] : match[2];
    const month = match[1].length === 4 ? match[2] : match[1];
    return `${year}-${String(month).padStart(2, '0')}`;
}

function periodoFromDate(fecha, fallbackPeriodo) {
    if (fallbackPeriodo) return normalizePeriodo(fallbackPeriodo);
    const raw = String(fecha || '').trim();
    const iso = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (iso) return `${iso[1]}-${String(iso[2]).padStart(2, '0')}`;
    const local = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (local) return `${local[3]}-${String(local[2]).padStart(2, '0')}`;
    return new Date().toISOString().slice(0, 7);
}

function normalizeAccount(input, fallback) {
    const account = input || fallback;
    return {
        id: account.id,
        codigo: String(account.codigo || fallback.codigo),
        nombre: String(account.nombre || fallback.nombre),
        tipo: String(account.tipo || fallback.tipo),
        subtipo: account.subtipo || null,
        imputable: account.imputable !== false,
        activa: account.activa !== false
    };
}

function accountByCode(accounts, code, fallbackKey) {
    const found = accounts.find(c => String(c.codigo) === String(code));
    return normalizeAccount(found, DEFAULT_ACCOUNTS[fallbackKey]);
}

function validateCuenta(cuenta) {
    if (!cuenta.codigo || !/^[0-9]{1,12}([.-][0-9]{1,12})*$/.test(String(cuenta.codigo))) {
        return fail('La cuenta debe tener un codigo numerico valido.');
    }
    if (!cuenta.nombre || String(cuenta.nombre).trim().length < 3) {
        return fail('La cuenta debe tener un nombre descriptivo.');
    }
    if (!ACCOUNT_TYPES.includes(cuenta.tipo)) {
        return fail(`El tipo de cuenta debe ser uno de: ${ACCOUNT_TYPES.join(', ')}.`);
    }
    return ok(cuenta);
}

function validatePeriodo(periodo) {
    if (!/^\d{4}-\d{2}$/.test(periodo.id)) {
        return fail('El periodo contable debe usar formato YYYY-MM.');
    }
    if (periodo.estado && periodo.estado !== PERIOD_STATES.OPEN) {
        return fail(`El periodo ${periodo.id} no esta abierto.`);
    }
    return ok(periodo);
}

function validateEmpresa(empresa) {
    if (!empresa.id && !empresa.rut) return fail('La empresa contable no esta identificada.');
    if (empresa.estado && empresa.estado !== 'ACTIVA') return fail('La empresa no esta activa.');
    return ok(empresa);
}

function validateMovimiento(movimiento) {
    if (!movimiento.cuenta || !movimiento.cuenta.codigo) return fail('El movimiento no tiene cuenta contable.');
    if (!movimiento.glosa) return fail('El movimiento no tiene glosa.');
    if (roundMoney(movimiento.debe) < 0 || roundMoney(movimiento.haber) < 0) {
        return fail('Debe y haber no pueden ser negativos.');
    }
    if (roundMoney(movimiento.debe) === 0 && roundMoney(movimiento.haber) === 0) {
        return fail('Cada movimiento debe tener monto en debe o haber.');
    }
    if (roundMoney(movimiento.debe) > 0 && roundMoney(movimiento.haber) > 0) {
        return fail('Un movimiento no puede tener debe y haber al mismo tiempo.');
    }
    return ok(movimiento);
}

function validateAsiento(asiento) {
    const empresaResult = validateEmpresa(asiento.empresa);
    if (!empresaResult.success) return empresaResult;

    const periodoResult = validatePeriodo(asiento.periodo);
    if (!periodoResult.success) return periodoResult;

    if (!Array.isArray(asiento.movimientos) || asiento.movimientos.length < 2) {
        return fail('El asiento debe tener al menos dos movimientos.');
    }

    let totalDebe = 0;
    let totalHaber = 0;
    for (const movimiento of asiento.movimientos) {
        const cuentaResult = validateCuenta(movimiento.cuenta);
        if (!cuentaResult.success) return cuentaResult;
        if (!movimiento.cuenta.activa) return fail(`La cuenta ${movimiento.cuenta.codigo} no esta activa.`);
        if (!movimiento.cuenta.imputable) return fail(`La cuenta ${movimiento.cuenta.codigo} no recibe movimientos.`);

        const movimientoResult = validateMovimiento(movimiento);
        if (!movimientoResult.success) return movimientoResult;
        totalDebe += roundMoney(movimiento.debe);
        totalHaber += roundMoney(movimiento.haber);
    }

    if (roundMoney(totalDebe) !== roundMoney(totalHaber)) {
        return fail('El asiento esta descuadrado: debe y haber no coinciden.', { totalDebe, totalHaber });
    }
    return ok({ ...asiento, totalDebe: roundMoney(totalDebe), totalHaber: roundMoney(totalHaber) });
}

function makeEmpresa(clienteId, cliente = {}) {
    return {
        id: clienteId,
        rut: normalizeRut(cliente.rut || clienteId),
        nombre: cliente.razonSocial || cliente.nombre || cliente.NOMBRE || clienteId,
        estado: cliente.activa === false ? 'INACTIVA' : 'ACTIVA'
    };
}

function baseAsiento({ clienteId, cliente, periodo, fecha, origen, referencia, glosa, movimientos }) {
    const asiento = {
        schemaVersion: ACCOUNTING_SCHEMA_VERSION,
        empresa: makeEmpresa(clienteId, cliente),
        periodo: { id: periodoFromDate(fecha, periodo), estado: PERIOD_STATES.OPEN },
        fecha: fecha || new Date().toISOString().slice(0, 10),
        origen,
        referencia,
        glosa,
        movimientos,
        estado: 'VALIDADO',
        creadoEn: new Date().toISOString()
    };
    const validation = validateAsiento(asiento);
    if (!validation.success) return validation;
    return ok(validation.value);
}

function buildInvoiceAsiento({ clienteId, cliente, factura: facturaInput, periodo, accounts = [], factorUsoComunPeriodo = 1 }) {
    const factura = normalizeDte(facturaInput, periodo);
    const tipo = factura.TIPO;
    const tipoDoc = String(factura.TIPO_DTE || '').trim().toUpperCase();
    const isCreditNote = tipoDoc === '61';
    const neto = Math.abs(factura.NETO);
    const iva = Math.abs(factura.IVA);
    const total = Math.abs(factura.TOTAL);
    const folio = factura.FOLIO || 's/f';
    const refFolio = factura.facturaReferenciaFolio || '';
    const fecha = factura.FECHA || new Date().toISOString().slice(0, 10);
    const tratamientoIva = normalizeVatTreatment(factura.tratamientoIva);
    const glosa = isCreditNote
        ? `Nota de Crédito ${tipo === 'VENTA' ? 'Venta' : 'Compra'} DTE folio ${folio}${refFolio ? ` (ref. folio ${refFolio})` : ''}`
        : `${tipo === 'VENTA' ? 'Venta' : 'Compra'} DTE folio ${folio}`;

    if (!['VENTA', 'COMPRA'].includes(tipo)) {
        return fail('La factura debe indicar si es VENTA o COMPRA.');
    }
    if (total <= 0) return fail('La factura debe tener un total mayor a cero.');

    const categoria = String(factura.categoria || '').trim().toUpperCase().replace(/[_-]+/g, ' ');
    const cuentaCompra = categoria === 'ACTIVO FIJO'
        ? accountByCode(accounts, '1201', 'activoFijo')
        : categoria === 'GASTO OPERACIONAL'
            ? accountByCode(accounts, '5103', 'gastosGenerales')
            : accountByCode(accounts, '5101', 'compras');

    let compraBase = neto || total;
    let compraIvaCredito = iva;
    if (tipo === 'COMPRA') {
        if (tratamientoIva === 'iva_no_recuperable' || tratamientoIva === 'no_incluir') {
            // El IVA no recuperable / excluido de RCV se integra al costo o gasto; no carga 1105 IVA Crédito Fiscal
            compraBase = roundMoney((neto || 0) + iva) || total;
            compraIvaCredito = 0;
        } else if (tratamientoIva === 'uso_comun') {
            const factor = clampFactor(factura.factorUsoComun ?? factura.factorProporcionalidad, clampFactor(factorUsoComunPeriodo, 1));
            compraIvaCredito = roundMoney(iva * factor);
            const ivaNoRec = roundMoney(iva - compraIvaCredito);
            compraBase = roundMoney((neto || 0) + ivaNoRec);
        }
    }

    let movimientos;
    if (tipo === 'VENTA') {
        if (isCreditNote) {
            // NC Venta invierte el asiento de venta: Debe Ventas + Debe IVA Débito / Haber Clientes por cobrar
            movimientos = [
                { cuenta: accountByCode(accounts, '4101', 'ventas'), debe: neto || total, haber: 0, glosa },
                ...(iva > 0 ? [{ cuenta: accountByCode(accounts, '2103', 'ivaDebito'), debe: iva, haber: 0, glosa }] : []),
                { cuenta: accountByCode(accounts, '1103', 'clientes'), debe: 0, haber: total, glosa }
            ];
        } else {
            movimientos = [
                { cuenta: accountByCode(accounts, '1103', 'clientes'), debe: total, haber: 0, glosa },
                { cuenta: accountByCode(accounts, '4101', 'ventas'), debe: 0, haber: neto || total, glosa },
                ...(iva > 0 ? [{ cuenta: accountByCode(accounts, '2103', 'ivaDebito'), debe: 0, haber: iva, glosa }] : [])
            ];
        }
    } else {
        if (isCreditNote) {
            // NC Compra invierte el asiento de compra: Debe Proveedores / Haber Costo-Gasto + Haber IVA Crédito Fiscal
            movimientos = [
                { cuenta: accountByCode(accounts, '2101', 'proveedores'), debe: total, haber: 0, glosa },
                { cuenta: cuentaCompra, debe: 0, haber: compraBase, glosa },
                ...(compraIvaCredito > 0 ? [{ cuenta: accountByCode(accounts, '1105', 'ivaCredito'), debe: 0, haber: compraIvaCredito, glosa }] : [])
            ];
        } else {
            movimientos = [
                { cuenta: cuentaCompra, debe: compraBase, haber: 0, glosa },
                ...(compraIvaCredito > 0 ? [{ cuenta: accountByCode(accounts, '1105', 'ivaCredito'), debe: compraIvaCredito, haber: 0, glosa }] : []),
                { cuenta: accountByCode(accounts, '2101', 'proveedores'), debe: 0, haber: total, glosa }
            ];
        }
    }

    return baseAsiento({
        clienteId,
        cliente,
        periodo,
        fecha,
        origen: 'DTE',
        referencia: {
            tipo: isCreditNote ? 'nota_credito' : 'factura',
            tipoDte: tipoDoc || '33',
            folio,
            facturaReferenciaFolio: refFolio || null,
            tratamientoIva: tipo === 'COMPRA' ? tratamientoIva : null,
            firestoreId: factura._firestoreId || null,
            facturaKey: invoiceKey(factura, periodo)
        },
        glosa,
        movimientos
    });
}

function computeCreditNoteBalanceAdjustment({ creditNoteInput, referencedInvoice = null }) {
    const nc = normalizeDte(creditNoteInput);
    const tipo = nc.TIPO;
    const montoNc = Math.abs(roundMoney(nc.TOTAL));
    if (String(nc.TIPO_DTE || '').trim() !== '61' || montoNc <= 0) {
        return null;
    }

    const rutContraparte = normalizeRut(tipo === 'VENTA' ? nc.RUT_RECEPTOR : nc.RUT_EMISOR);
    const razonSocial = (tipo === 'VENTA' ? nc.RAZON_SOCIAL_RECEPTOR : nc.RAZON_SOCIAL_EMISOR) || '';
    const refFolio = nc.facturaReferenciaFolio || (referencedInvoice ? String(referencedInvoice.FOLIO || referencedInvoice.folio || '') : '');

    let saldoPendienteActual = 0;
    let facturaYaPagada = false;
    if (referencedInvoice) {
        const refNorm = normalizeDte(referencedInvoice);
        const est = String(referencedInvoice.estado || referencedInvoice.ESTADO || '').toUpperCase();
        facturaYaPagada = est === 'CONCILIADO' || est === 'PAGADA' || (refNorm.montoPagado >= refNorm.TOTAL && refNorm.TOTAL > 0);
        saldoPendienteActual = facturaYaPagada ? 0 : Math.max(0, roundMoney(refNorm.saldoPendiente));
    }

    const aplicadoASaldoPendiente = Math.min(montoNc, saldoPendienteActual);
    const saldoAFavorGenerado = roundMoney(montoNc - aplicadoASaldoPendiente);
    const nuevoSaldoPendienteFactura = Math.max(0, roundMoney(saldoPendienteActual - aplicadoASaldoPendiente));

    return {
        tipoContraparte: tipo === 'COMPRA' ? 'PROVEEDOR' : 'CLIENTE',
        rutContraparte,
        razonSocial,
        folioNotaCredito: String(nc.FOLIO || ''),
        facturaReferenciaId: referencedInvoice ? (referencedInvoice.id || null) : null,
        facturaReferenciaFolio: refFolio || null,
        facturaYaPagada,
        montoNc,
        aplicadoASaldoPendiente,
        saldoAFavorGenerado,
        nuevoSaldoPendienteFactura
    };
}

function buildManualBankAsiento({ clienteId, cliente, movimiento, cuenta, periodo }) {
    const monto = Math.abs(roundMoney(movimiento.monto));
    const flag = String(movimiento.cargoAbono || movimiento.cargosAbonos || '').toUpperCase();
    const esCargo = roundMoney(movimiento.monto) < 0 || flag === 'CARGO';
    const selectedAccount = normalizeAccount(cuenta || {
        id: movimiento.cuentaId,
        codigo: movimiento.cuentaCodigo || movimiento.codigoCuenta || '5101',
        nombre: movimiento.cuentaNombre || movimiento.categoria || 'Gasto clasificado',
        tipo: movimiento.cuentaTipo || 'Gasto',
        activa: true,
        imputable: true
    }, DEFAULT_ACCOUNTS.compras);
    const banco = DEFAULT_ACCOUNTS.banco;
    const glosa = movimiento.glosaBanco || movimiento.descripcion || movimiento.glosa || 'Movimiento bancario clasificado';

    if (monto <= 0) return fail('El movimiento bancario debe tener monto mayor a cero.');

    const movimientos = esCargo
        ? [
            { cuenta: selectedAccount, debe: monto, haber: 0, glosa },
            { cuenta: banco, debe: 0, haber: monto, glosa }
        ]
        : [
            { cuenta: banco, debe: monto, haber: 0, glosa },
            { cuenta: selectedAccount, debe: 0, haber: monto, glosa }
        ];

    return baseAsiento({
        clienteId,
        cliente,
        periodo,
        fecha: movimiento.fecha,
        origen: 'CONCILIACION_MANUAL',
        referencia: { tipo: 'movimiento_bancario', firestoreId: movimiento.id || null },
        glosa,
        movimientos
    });
}

function buildInvoicePaymentAsiento({ clienteId, cliente, movimiento, factura, periodo }) {
    const monto = Math.abs(roundMoney(movimiento.monto));
    const tipo = normalizeDte(factura).TIPO;
    const flag = String(movimiento.cargoAbono || movimiento.cargosAbonos || '').toUpperCase();
    const esCargo = roundMoney(movimiento.monto) < 0 || flag === 'CARGO' || tipo === 'COMPRA';
    const contraparte = tipo === 'VENTA' ? DEFAULT_ACCOUNTS.clientes : DEFAULT_ACCOUNTS.proveedores;
    const banco = DEFAULT_ACCOUNTS.banco;
    const folio = factura.FOLIO || factura.folio || factura.nDocumento || 's/f';
    const glosa = `Pago conciliado DTE folio ${folio}`;

    if (monto <= 0) return fail('El pago conciliado debe tener monto mayor a cero.');

    const movimientos = esCargo
        ? [
            { cuenta: contraparte, debe: monto, haber: 0, glosa },
            { cuenta: banco, debe: 0, haber: monto, glosa }
        ]
        : [
            { cuenta: banco, debe: monto, haber: 0, glosa },
            { cuenta: contraparte, debe: 0, haber: monto, glosa }
        ];

    return baseAsiento({
        clienteId,
        cliente,
        periodo,
        fecha: movimiento.fecha,
        origen: 'CONCILIACION_DTE',
        referencia: { tipo: 'conciliacion', movimientoId: movimiento.id || null, facturaId: factura.id || null },
        glosa,
        movimientos
    });
}

async function loadAccounts(db) {
    const snap = await db.collection('maestroCuentas').where('activa', '==', true).get();
    const accounts = [];
    snap.forEach(doc => accounts.push({ id: doc.id, ...doc.data() }));
    return accounts;
}

const ASIENTO_STATES = {
    DRAFT: 'BORRADOR',
    POSTED: 'CONTABILIZADO',
    REVERSED: 'REVERSADO'
};

function roundClp(value) {
    return Math.round(Number(value) || 0);
}

function formatAsientoCorrelativo(numeroCorrelativo, fecha = '') {
    const n = Number(numeroCorrelativo);
    if (!Number.isInteger(n) || n <= 0) return null;
    const yearMatch = String(fecha || '').match(/^(\d{4})/);
    const prefix = yearMatch ? `${yearMatch[1]}-` : '';
    return `${prefix}${String(n).padStart(4, '0')}`;
}

function normalizeDateISO(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const iso = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (iso) return `${iso[1]}-${String(iso[2]).padStart(2, '0')}-${String(iso[3]).padStart(2, '0')}`;
    const local = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
    if (local) return `${local[3]}-${String(local[2]).padStart(2, '0')}-${String(local[1]).padStart(2, '0')}`;
    return '';
}

function buildManualAsiento({
    clienteId,
    cliente,
    fecha,
    periodo,
    tipoComprobante = 'TRASPASO',
    origen = 'ASIENTO_MANUAL',
    estadoAsiento = ASIENTO_STATES.POSTED,
    glosa,
    movimientos = [],
    numeroCorrelativo = null,
    referencia = null
} = {}) {
    const fechaIso = normalizeDateISO(fecha);
    if (!fechaIso) return fail('La fecha del asiento es obligatoria (YYYY-MM-DD).');
    const resolvedPeriodo = periodo || periodoFromDate(fechaIso);
    const glosaClean = String(glosa || '').trim();
    if (!glosaClean) return fail('La glosa general del asiento es obligatoria.');

    const allowedTipos = ['TRASPASO', 'INGRESO', 'EGRESO', 'APERTURA', 'AJUSTE', 'REVERSO'];
    const tipoNorm = allowedTipos.includes(String(tipoComprobante || '').trim().toUpperCase())
        ? String(tipoComprobante).trim().toUpperCase()
        : 'TRASPASO';

    const estadoNorm = String(estadoAsiento || ASIENTO_STATES.POSTED).trim().toUpperCase() === ASIENTO_STATES.DRAFT
        ? ASIENTO_STATES.DRAFT
        : ASIENTO_STATES.POSTED;

    // En CLP los montos de cada línea del asiento deben ser enteros exactos
    const movimientosClp = (Array.isArray(movimientos) ? movimientos : []).map(m => ({
        ...m,
        glosa: String(m?.glosa || '').trim() || glosaClean,
        debe: roundClp(m?.debe || 0),
        haber: roundClp(m?.haber || 0)
    }));

    const built = baseAsiento({
        clienteId,
        cliente,
        periodo: resolvedPeriodo,
        fecha: fechaIso,
        origen: String(origen || 'ASIENTO_MANUAL').trim().toUpperCase(),
        referencia: referencia || { tipo: 'manual' },
        glosa: glosaClean,
        movimientos: movimientosClp
    });
    if (!built.success) return built;

    const value = {
        ...built.value,
        tipoComprobante: tipoNorm,
        estadoAsiento: estadoNorm
    };
    if (estadoNorm === ASIENTO_STATES.POSTED && Number.isInteger(numeroCorrelativo) && numeroCorrelativo > 0) {
        value.numeroCorrelativo = numeroCorrelativo;
        value.codigoCorrelativo = formatAsientoCorrelativo(numeroCorrelativo, fechaIso);
    } else if (estadoNorm === ASIENTO_STATES.DRAFT) {
        value.numeroCorrelativo = null;
        value.codigoCorrelativo = null;
    }
    return ok(value);
}

function buildReversoAsiento(asientoOriginal = {}, { fechaReverso, motivo = '', numeroCorrelativo = null } = {}) {
    if (!asientoOriginal || !Array.isArray(asientoOriginal.movimientos) || asientoOriginal.movimientos.length < 2) {
        return fail('El asiento original no tiene movimientos válidos para reversar.');
    }
    const fechaIso = normalizeDateISO(fechaReverso || asientoOriginal.fecha || new Date().toISOString().slice(0, 10));
    const numLabel = asientoOriginal.codigoCorrelativo
        || formatAsientoCorrelativo(asientoOriginal.numeroCorrelativo, asientoOriginal.fecha)
        || (asientoOriginal.numeroCorrelativo ? `#${asientoOriginal.numeroCorrelativo}` : (asientoOriginal.id || ''));
    const motivoClean = String(motivo || '').trim();
    const glosa = `Reverso Asiento ${numLabel}${motivoClean ? ` (${motivoClean})` : ''}: ${asientoOriginal.glosa || ''}`.trim();

    const movimientosInvertidos = asientoOriginal.movimientos.map(m => ({
        cuenta: m.cuenta,
        debe: roundClp(m.haber || 0),
        haber: roundClp(m.debe || 0),
        glosa: `Reverso: ${m.glosa || asientoOriginal.glosa || ''}`.trim()
    }));

    return buildManualAsiento({
        clienteId: asientoOriginal.empresa?.clienteId || asientoOriginal.clienteId,
        cliente: asientoOriginal.empresa || {},
        fecha: fechaIso,
        periodo: periodoFromDate(fechaIso),
        tipoComprobante: 'REVERSO',
        origen: 'REVERSO',
        estadoAsiento: ASIENTO_STATES.POSTED,
        glosa,
        movimientos: movimientosInvertidos,
        numeroCorrelativo,
        referencia: {
            tipo: 'reverso',
            asientoOriginalId: asientoOriginal.id || null,
            asientoOriginalNumero: asientoOriginal.numeroCorrelativo || null,
            asientoOriginalCodigo: asientoOriginal.codigoCorrelativo || null
        }
    });
}

function findAccountByCodeOrFallback(accounts = [], code, fallbackAccount) {
    const found = (Array.isArray(accounts) ? accounts : []).find(a => a && String(a.codigo || '').trim() === String(code) && a.activa !== false);
    return found || fallbackAccount;
}

function buildHonorarioPaymentAsiento({ clienteId, cliente = {}, movimiento = {}, boleta = {}, honorario = null, accounts = [], periodo, numeroCorrelativo = null } = {}) {
    const bol = (boleta && Object.keys(boleta).length > 0) ? boleta : (honorario || {});
    const monto = roundClp(Math.abs(movimiento.monto || 0));
    if (monto <= 0) return fail('El movimiento bancario de honorarios debe ser mayor a cero.');
    const banco = findAccountByCodeOrFallback(accounts, '1102', DEFAULT_ACCOUNTS.banco);
    const tipoBol = String(bol.tipo || bol.tipoBoleta || '').trim().toUpperCase();
    const cargoAbono = String(movimiento.cargoAbono || '').trim().toUpperCase();
    const esRecibida = tipoBol === 'RECIBIDA' || cargoAbono === 'CARGO';
    const folio = bol.folio || bol.id || 's/f';

    let movimientos = [];
    let glosa = '';
    let tipoComprobante = 'INGRESO';

    if (esRecibida) {
        const fallbackHonPagar = { id: 'default-hon-pagar', codigo: '2106', nombre: 'Honorarios por Pagar', tipo: 'Pasivo', imputable: true, activa: true };
        const honPagar = findAccountByCodeOrFallback(accounts, '2106', fallbackHonPagar);
        glosa = `Pago conciliado BHE recibida N°${folio}${bol.nombreReceptor || bol.razonSocial ? ` — ${bol.nombreReceptor || bol.razonSocial}` : ''}`;
        tipoComprobante = 'EGRESO';
        movimientos = [
            { cuenta: honPagar, debe: monto, haber: 0, glosa },
            { cuenta: banco, debe: 0, haber: monto, glosa }
        ];
    } else {
        const esSegundaCat = String(cliente.regimenTributario || '').trim().toUpperCase() === 'SEGUNDA_CATEGORIA_HONORARIOS';
        const fallbackIngHon = { id: 'default-ing-honorarios', codigo: '4102', nombre: 'Ingresos por Honorarios', tipo: 'Ingreso', imputable: true, activa: true };
        const fallbackHonCobrar = { id: 'default-hon-cobrar', codigo: '1106', nombre: 'Honorarios por Cobrar', tipo: 'Activo', imputable: true, activa: true };
        const contraparte = esSegundaCat
            ? findAccountByCodeOrFallback(accounts, '4102', findAccountByCodeOrFallback(accounts, '1106', fallbackIngHon))
            : findAccountByCodeOrFallback(accounts, '1106', findAccountByCodeOrFallback(accounts, '4102', fallbackHonCobrar));
        glosa = `Cobro conciliado BHE N°${folio}${bol.nombreReceptor || bol.razonSocial ? ` — ${bol.nombreReceptor || bol.razonSocial}` : ''}`;
        movimientos = [
            { cuenta: banco, debe: monto, haber: 0, glosa },
            { cuenta: contraparte, debe: 0, haber: monto, glosa }
        ];
    }

    return buildManualAsiento({
        clienteId,
        cliente,
        fecha: movimiento.fecha,
        periodo: periodo || periodoFromDate(movimiento.fecha),
        tipoComprobante,
        origen: 'CONCILIACION_HONORARIOS',
        estadoAsiento: ASIENTO_STATES.POSTED,
        glosa,
        numeroCorrelativo,
        referencia: { tipo: 'conciliacion_honorario', movimientoId: movimiento.id || null, boletaId: bol.id || null },
        movimientos
    });
}

function buildRemuneracionPaymentAsiento({ clienteId, cliente = {}, movimiento = {}, liquidacion = {}, accounts = [], periodo, numeroCorrelativo = null } = {}) {
    const monto = roundClp(Math.abs(movimiento.monto || 0));
    if (monto <= 0) return fail('El pago bancario de remuneración debe ser mayor a cero.');
    const banco = findAccountByCodeOrFallback(accounts, '1102', DEFAULT_ACCOUNTS.banco);
    const fallbackRemPagar = { id: 'default-rem-pagar', codigo: '2104', nombre: 'Remuneraciones por Pagar', tipo: 'Pasivo', imputable: true, activa: true };
    const contraparte = findAccountByCodeOrFallback(accounts, '2104', fallbackRemPagar);
    const glosa = `Pago remuneración conciliado — ${liquidacion.trabajadorNombre || liquidacion.id || ''} (${liquidacion.periodo || ''})`.trim();

    return buildManualAsiento({
        clienteId,
        cliente,
        fecha: movimiento.fecha,
        periodo: periodo || periodoFromDate(movimiento.fecha),
        tipoComprobante: 'EGRESO',
        origen: 'CONCILIACION_REMUNERACIONES',
        estadoAsiento: ASIENTO_STATES.POSTED,
        glosa,
        numeroCorrelativo,
        referencia: { tipo: 'conciliacion_remuneracion', movimientoId: movimiento.id || null, liquidacionId: liquidacion.id || null },
        movimientos: [
            { cuenta: contraparte, debe: monto, haber: 0, glosa },
            { cuenta: banco, debe: 0, haber: monto, glosa }
        ]
    });
}

function buildF29PaymentAsiento({ clienteId, cliente = {}, movimiento = {}, f29Periodo = '', accounts = [], periodo, numeroCorrelativo = null } = {}) {
    const monto = roundClp(Math.abs(movimiento.monto || 0));
    if (monto <= 0) return fail('El pago bancario de F29 debe ser mayor a cero.');
    const banco = findAccountByCodeOrFallback(accounts, '1102', DEFAULT_ACCOUNTS.banco);
    const esSegundaCat = String(cliente.regimenTributario || '').trim().toUpperCase() === 'SEGUNDA_CATEGORIA_HONORARIOS';
    const fallbackRetHon = { id: 'default-ret-hon-pagar', codigo: '2107', nombre: 'Retención de Honorarios por Pagar (F29)', tipo: 'Pasivo', imputable: true, activa: true };
    const contraparte = esSegundaCat
        ? findAccountByCodeOrFallback(accounts, '2107', fallbackRetHon)
        : findAccountByCodeOrFallback(accounts, '2103', DEFAULT_ACCOUNTS.ivaDebito);
    const glosa = `Pago impuestos mensuales F29 período ${f29Periodo}`;

    return buildManualAsiento({
        clienteId,
        cliente,
        fecha: movimiento.fecha,
        periodo: periodo || periodoFromDate(movimiento.fecha),
        tipoComprobante: 'EGRESO',
        origen: 'CONCILIACION_F29',
        estadoAsiento: ASIENTO_STATES.POSTED,
        glosa,
        numeroCorrelativo,
        referencia: { tipo: 'conciliacion_f29', movimientoId: movimiento.id || null, f29Periodo },
        movimientos: [
            { cuenta: contraparte, debe: monto, haber: 0, glosa },
            { cuenta: banco, debe: 0, haber: monto, glosa }
        ]
    });
}

function accountNature(cuenta = {}) {
    const tipo = String(cuenta.tipo || '').trim().toLowerCase();
    if (['activo', 'gasto', 'costo'].includes(tipo)) return 'DEUDORA';
    if (['pasivo', 'patrimonio', 'ingreso'].includes(tipo)) return 'ACREEDORA';
    const firstDigit = String(cuenta.codigo || '').trim()[0];
    if (firstDigit === '1' || firstDigit === '5') return 'DEUDORA';
    return 'ACREEDORA';
}

function buildLibroMayor(asientos = [], { cuentaCodigo = '', periodo = '' } = {}) {
    const periodoNorm = periodo ? normalizePeriodo(periodo) : '';
    const codigoFiltro = String(cuentaCodigo || '').trim();

    // Solo asientos CONTABILIZADOS / REVERSADOS (nunca borradores sin contabilizar)
    const sortedAsientos = [...asientos]
        .filter(a => a && Array.isArray(a.movimientos))
        .filter(a => String(a.estadoAsiento || ASIENTO_STATES.POSTED).toUpperCase() !== ASIENTO_STATES.DRAFT)
        .filter(a => !periodoNorm || (a.periodo && a.periodo.id === periodoNorm) || periodoFromDate(a.fecha) === periodoNorm)
        .sort((a, b) => {
            const fa = String(a.fecha || '');
            const fb = String(b.fecha || '');
            if (fa !== fb) return fa.localeCompare(fb);
            return (Number(a.numeroCorrelativo) || 0) - (Number(b.numeroCorrelativo) || 0);
        });

    const accountsMap = new Map();

    for (const asiento of sortedAsientos) {
        for (const mov of asiento.movimientos) {
            const cuenta = mov.cuenta || {};
            const codigo = String(cuenta.codigo || 'S/C').trim();
            if (codigoFiltro && codigo !== codigoFiltro) continue;

            if (!accountsMap.has(codigo)) {
                const naturaleza = accountNature(cuenta);
                accountsMap.set(codigo, {
                    codigo,
                    nombre: String(cuenta.nombre || 'Sin nombre').trim(),
                    tipo: String(cuenta.tipo || '').trim(),
                    naturaleza,
                    totalDebe: 0,
                    totalHaber: 0,
                    saldoFinal: 0,
                    saldoDeudor: 0,
                    saldoAcreedor: 0,
                    movimientos: []
                });
            }
            const ledger = accountsMap.get(codigo);
            const debe = roundClp(mov.debe || 0);
            const haber = roundClp(mov.haber || 0);
            ledger.totalDebe = roundClp(ledger.totalDebe + debe);
            ledger.totalHaber = roundClp(ledger.totalHaber + haber);

            const delta = ledger.naturaleza === 'DEUDORA' ? (debe - haber) : (haber - debe);
            ledger.saldoFinal = roundClp(ledger.saldoFinal + delta);

            ledger.movimientos.push({
                asientoId: asiento.id || null,
                numeroCorrelativo: asiento.numeroCorrelativo || null,
                codigoCorrelativo: asiento.codigoCorrelativo || formatAsientoCorrelativo(asiento.numeroCorrelativo, asiento.fecha),
                fecha: asiento.fecha || '',
                origen: asiento.origen || 'ASIENTO',
                tipoComprobante: asiento.tipoComprobante || asiento.origen || 'ASIENTO',
                glosa: mov.glosa || asiento.glosa || '',
                debe,
                haber,
                saldoAcumulado: ledger.saldoFinal
            });
        }
    }

    const cuentas = Array.from(accountsMap.values())
        .sort((a, b) => a.codigo.localeCompare(b.codigo, 'es', { numeric: true }))
        .map(c => {
            const diff = roundClp(c.totalDebe - c.totalHaber);
            return {
                ...c,
                saldoDeudor: diff > 0 ? diff : 0,
                saldoAcreedor: diff < 0 ? Math.abs(diff) : 0
            };
        });

    const totalDebe = roundClp(cuentas.reduce((acc, c) => acc + c.totalDebe, 0));
    const totalHaber = roundClp(cuentas.reduce((acc, c) => acc + c.totalHaber, 0));

    return {
        periodo: periodoNorm || 'TODOS',
        totalCuentas: cuentas.length,
        totalDebe,
        totalHaber,
        diferencia: roundClp(totalDebe - totalHaber),
        cuentas
    };
}

function buildHonorarioDevengoAsiento({ clienteId, cliente = {}, boleta = {}, accounts = [], periodo, numeroCorrelativo = null } = {}) {
    const tipoBol = String(boleta.tipo || boleta.tipoOperacion || 'EMITIDA').trim().toUpperCase();
    const folio = String(boleta.folio || boleta.numero || 's/f').trim();
    const fecha = String(boleta.fecha || boleta.fechaEmision || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const bruto = roundClp(Math.abs(boleta.montoBruto ?? boleta.bruto ?? boleta.total ?? 0));
    let retencion = roundClp(Math.abs(boleta.montoRetencion ?? boleta.retencion ?? 0));
    let liquido = roundClp(Math.abs(boleta.montoLiquido ?? boleta.liquido ?? (bruto - retencion)));

    if (bruto <= 0) return fail('La boleta de honorarios debe tener un monto bruto mayor a cero.');
    // Garantizar partida doble exacta (bruto = liquido + retencion)
    if (roundClp(liquido + retencion) !== bruto) {
        liquido = roundClp(Math.max(0, bruto - retencion));
    }

    let movimientos;
    let glosa;
    if (tipoBol === 'RECIBIDA') {
        const gastoHon = findAccountByCodeOrFallback(accounts, '5104', {
            id: 'default-gasto-honorarios', codigo: '5104', nombre: 'Gastos por Honorarios', tipo: 'Gasto', imputable: true, activa: true
        });
        const honPagar = findAccountByCodeOrFallback(accounts, '2106', {
            id: 'default-hon-pagar', codigo: '2106', nombre: 'Honorarios por Pagar', tipo: 'Pasivo', imputable: true, activa: true
        });
        const retPagar = findAccountByCodeOrFallback(accounts, '2107', {
            id: 'default-ret-hon-pagar', codigo: '2107', nombre: 'Retención de Honorarios por Pagar (F29)', tipo: 'Pasivo', imputable: true, activa: true
        });
        const emisor = boleta.nombreEmisor || boleta.nombreReceptor || boleta.razonSocial || '';
        glosa = `Devengo BHE Recibida N°${folio}${emisor ? ` — ${emisor}` : ''}`;
        movimientos = [
            { cuenta: gastoHon, debe: bruto, haber: 0, glosa },
            ...(liquido > 0 ? [{ cuenta: honPagar, debe: 0, haber: liquido, glosa }] : []),
            ...(retencion > 0 ? [{ cuenta: retPagar, debe: 0, haber: retencion, glosa }] : [])
        ];
    } else {
        const honCobrar = findAccountByCodeOrFallback(accounts, '1106', {
            id: 'default-hon-cobrar', codigo: '1106', nombre: 'Honorarios por Cobrar', tipo: 'Activo', imputable: true, activa: true
        });
        const retFavor = findAccountByCodeOrFallback(accounts, '1107', {
            id: 'default-ret-hon-favor', codigo: '1107', nombre: 'Retenciones de Honorarios a Favor (2ª Cat.)', tipo: 'Activo', imputable: true, activa: true
        });
        const ingHon = findAccountByCodeOrFallback(accounts, '4102', {
            id: 'default-ing-honorarios', codigo: '4102', nombre: 'Ingresos por Honorarios', tipo: 'Ingreso', imputable: true, activa: true
        });
        const receptor = boleta.nombreReceptor || boleta.razonSocial || '';
        glosa = `Devengo BHE Emitida N°${folio}${receptor ? ` — ${receptor}` : ''}`;
        movimientos = [
            ...(liquido > 0 ? [{ cuenta: honCobrar, debe: liquido, haber: 0, glosa }] : []),
            ...(retencion > 0 ? [{ cuenta: retFavor, debe: retencion, haber: 0, glosa }] : []),
            { cuenta: ingHon, debe: 0, haber: bruto, glosa }
        ];
    }

    return buildManualAsiento({
        clienteId,
        cliente,
        fecha,
        periodo: periodo || periodoFromDate(fecha),
        tipoComprobante: 'TRASPASO',
        origen: 'DEVENGO_HONORARIOS',
        estadoAsiento: ASIENTO_STATES.POSTED,
        glosa,
        numeroCorrelativo,
        referencia: {
            tipo: 'devengo_honorario',
            tipoBoleta: tipoBol,
            boletaKey: boleta.boletaKey || boleta.id || null,
            folio
        },
        movimientos
    });
}

function buildRemuneracionDevengoAsiento({ clienteId, cliente = {}, liquidacion = {}, trabajadorNombre = '', liquidacionId = null, periodo = '', fecha = '', accounts = [], numeroCorrelativo = null } = {}) {
    const liq = liquidacion && typeof liquidacion === 'object' ? liquidacion : {};
    const liquido = roundClp(Math.abs(liq.sueldoLiquido ?? liq.liquidoPagar ?? liq.alcanceLiquido ?? liq.liquido ?? 0));
    const impuestoUnico = roundClp(Math.abs(liq.impuestoUnico ?? liq.impuestoUnicoSegundaCat ?? 0));
    const totalDescuentos = roundClp(Math.abs(liq.totalDescuentos ?? 0));
    const totalHaberesRaw = roundClp(Math.abs(liq.totalHaberes ?? liq.totalImponible ?? 0));
    let leyesSociales = roundClp(Math.max(0, totalDescuentos - impuestoUnico));
    if (leyesSociales === 0 && totalHaberesRaw > (liquido + impuestoUnico)) {
        leyesSociales = roundClp(totalHaberesRaw - liquido - impuestoUnico);
    }
    const gastoTotal = roundClp(liquido + leyesSociales + impuestoUnico);
    if (gastoTotal <= 0) return fail('La liquidación de remuneración debe tener haberes mayores a cero.');

    const periodoNorm = normalizePeriodo(periodo || liq.periodo || '');
    const fechaAsiento = fecha || (periodoNorm ? `${periodoNorm}-28` : new Date().toISOString().slice(0, 10));

    const gastoRem = findAccountByCodeOrFallback(accounts, '5102', {
        id: 'default-gasto-remuneraciones', codigo: '5102', nombre: 'Remuneraciones', tipo: 'Gasto', imputable: true, activa: true
    });
    const remPagar = findAccountByCodeOrFallback(accounts, '2104', {
        id: 'default-rem-pagar', codigo: '2104', nombre: 'Remuneraciones por Pagar', tipo: 'Pasivo', imputable: true, activa: true
    });
    const leyesPagar = findAccountByCodeOrFallback(accounts, '2105', {
        id: 'default-leyes-sociales', codigo: '2105', nombre: 'Leyes Sociales por Pagar (Previred)', tipo: 'Pasivo', imputable: true, activa: true
    });
    const impUnicoPagar = findAccountByCodeOrFallback(accounts, '2108', {
        id: 'default-imp-unico-pagar', codigo: '2108', nombre: 'Impuesto Único por Pagar (F29)', tipo: 'Pasivo', imputable: true, activa: true
    });

    const glosa = `Devengo remuneración ${periodoNorm || ''}${trabajadorNombre ? ` — ${trabajadorNombre}` : ''}`.trim();
    const movimientos = [
        { cuenta: gastoRem, debe: gastoTotal, haber: 0, glosa },
        ...(liquido > 0 ? [{ cuenta: remPagar, debe: 0, haber: liquido, glosa }] : []),
        ...(leyesSociales > 0 ? [{ cuenta: leyesPagar, debe: 0, haber: leyesSociales, glosa }] : []),
        ...(impuestoUnico > 0 ? [{ cuenta: impUnicoPagar, debe: 0, haber: impuestoUnico, glosa }] : [])
    ];

    return buildManualAsiento({
        clienteId,
        cliente,
        fecha: fechaAsiento,
        periodo: periodoNorm || periodoFromDate(fechaAsiento),
        tipoComprobante: 'TRASPASO',
        origen: 'DEVENGO_REMUNERACIONES',
        estadoAsiento: ASIENTO_STATES.POSTED,
        glosa,
        numeroCorrelativo,
        referencia: { tipo: 'devengo_remuneracion', liquidacionId: liquidacionId || null, periodo: periodoNorm || null },
        movimientos
    });
}

function classifyBalanceColumnGroup(cuenta = {}) {
    const tipo = String(cuenta.tipo || '').trim().toLowerCase();
    if (['activo', 'pasivo', 'patrimonio'].includes(tipo)) return 'INVENTARIO';
    if (['ingreso', 'gasto', 'costo'].includes(tipo)) return 'RESULTADO';
    const first = String(cuenta.codigo || '').trim()[0];
    if (first === '1' || first === '2' || first === '3') return 'INVENTARIO';
    return 'RESULTADO';
}

function buildBalance8Columnas(asientos = [], { periodo = '' } = {}) {
    const mayor = buildLibroMayor(asientos, { periodo });
    const filas = [];
    const subtotales = {
        debe: 0,
        haber: 0,
        deudor: 0,
        acreedor: 0,
        activo: 0,
        pasivo: 0,
        perdida: 0,
        ganancia: 0
    };

    for (const c of mayor.cuentas) {
        const grupo = classifyBalanceColumnGroup(c);
        const activo = grupo === 'INVENTARIO' ? c.saldoDeudor : 0;
        const pasivo = grupo === 'INVENTARIO' ? c.saldoAcreedor : 0;
        const perdida = grupo === 'RESULTADO' ? c.saldoDeudor : 0;
        const ganancia = grupo === 'RESULTADO' ? c.saldoAcreedor : 0;

        filas.push({
            codigo: c.codigo,
            nombre: c.nombre,
            tipo: c.tipo,
            naturaleza: c.naturaleza,
            debe: c.totalDebe,
            haber: c.totalHaber,
            deudor: c.saldoDeudor,
            acreedor: c.saldoAcreedor,
            activo,
            pasivo,
            perdida,
            ganancia
        });

        subtotales.debe = roundClp(subtotales.debe + c.totalDebe);
        subtotales.haber = roundClp(subtotales.haber + c.totalHaber);
        subtotales.deudor = roundClp(subtotales.deudor + c.saldoDeudor);
        subtotales.acreedor = roundClp(subtotales.acreedor + c.saldoAcreedor);
        subtotales.activo = roundClp(subtotales.activo + activo);
        subtotales.pasivo = roundClp(subtotales.pasivo + pasivo);
        subtotales.perdida = roundClp(subtotales.perdida + perdida);
        subtotales.ganancia = roundClp(subtotales.ganancia + ganancia);
    }

    const resultadoInventario = roundClp(subtotales.activo - subtotales.pasivo);
    const resultadoEjercicio = roundClp(subtotales.ganancia - subtotales.perdida);
    const esUtilidad = resultadoEjercicio >= 0;
    const utilidadAbs = Math.abs(resultadoEjercicio);

    const filaResultado = {
        etiqueta: esUtilidad ? 'Utilidad del Ejercicio' : 'Pérdida del Ejercicio',
        activo: esUtilidad ? 0 : utilidadAbs,
        pasivo: esUtilidad ? utilidadAbs : 0,
        perdida: esUtilidad ? utilidadAbs : 0,
        ganancia: esUtilidad ? 0 : utilidadAbs
    };

    const totalesIguales = {
        debe: subtotales.debe,
        haber: subtotales.haber,
        deudor: subtotales.deudor,
        acreedor: subtotales.acreedor,
        activo: roundClp(subtotales.activo + filaResultado.activo),
        pasivo: roundClp(subtotales.pasivo + filaResultado.pasivo),
        perdida: roundClp(subtotales.perdida + filaResultado.perdida),
        ganancia: roundClp(subtotales.ganancia + filaResultado.ganancia)
    };

    return {
        periodo: mayor.periodo,
        totalCuentas: filas.length,
        filas,
        subtotales,
        resultadoEjercicio,
        esUtilidad,
        filaResultado,
        totalesIguales,
        cuadrado: {
            sumas: subtotales.debe === subtotales.haber,
            saldos: subtotales.deudor === subtotales.acreedor,
            ecuacionContable: resultadoInventario === resultadoEjercicio
        }
    };
}

function addAsientoToBatch(db, batch, clienteId, asientoResult, { numeroCorrelativo = null } = {}) {
    if (!asientoResult.success) return asientoResult;
    const asientoRef = db.collection(`clientes/${clienteId}/asientos`).doc();
    const payload = {
        ...asientoResult.value,
        estadoAsiento: asientoResult.value.estadoAsiento || ASIENTO_STATES.POSTED,
        numero: asientoRef.id
    };
    const corr = Number(numeroCorrelativo || payload.numeroCorrelativo) || null;
    if (corr) {
        payload.numeroCorrelativo = corr;
        payload.codigoCorrelativo = formatAsientoCorrelativo(corr, payload.fecha);
    }
    batch.set(asientoRef, payload);
    return ok(asientoRef.id);
}

module.exports = {
    ACCOUNTING_SCHEMA_VERSION,
    ACCOUNT_TYPES,
    VAT_TREATMENTS,
    PERIOD_STATES,
    ASIENTO_STATES,
    DEFAULT_ACCOUNTS,
    roundClp,
    formatAsientoCorrelativo,
    normalizeVatTreatment,
    clampFactor,
    normalizeDte,
    normalizeRut,
    invoiceKey,
    dteDocumentId,
    findInvoiceByKey,
    findInvoiceAsiento,
    normalizePeriodo,
    periodoFromDate,
    validateCuenta,
    validatePeriodo,
    validateEmpresa,
    validateMovimiento,
    validateAsiento,
    makeEmpresa,
    buildInvoiceAsiento,
    computeCreditNoteBalanceAdjustment,
    buildManualBankAsiento,
    buildInvoicePaymentAsiento,
    buildHonorarioPaymentAsiento,
    buildHonorarioDevengoAsiento,
    buildRemuneracionPaymentAsiento,
    buildRemuneracionDevengoAsiento,
    buildF29PaymentAsiento,
    buildManualAsiento,
    buildReversoAsiento,
    accountNature,
    buildLibroMayor,
    buildBalance8Columnas,
    loadAccounts,
    addAsientoToBatch
};
