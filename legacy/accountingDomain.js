const ACCOUNTING_SCHEMA_VERSION = 'sv.accounting.v1';

const ACCOUNT_TYPES = ['Activo', 'Pasivo', 'Patrimonio', 'Ingreso', 'Gasto', 'Costo'];
const PERIOD_STATES = {
    OPEN: 'ABIERTO',
    CLOSED: 'CERRADO',
    BLOCKED: 'BLOQUEADO'
};

const DEFAULT_ACCOUNTS = {
    banco: { id: 'default-banco', codigo: '1101', nombre: 'Banco', tipo: 'Activo', imputable: true, activa: true },
    clientes: { id: 'default-clientes', codigo: '1104', nombre: 'Clientes por cobrar', tipo: 'Activo', imputable: true, activa: true },
    ivaCredito: { id: 'default-iva-credito', codigo: '1105', nombre: 'IVA credito fiscal', tipo: 'Activo', imputable: true, activa: true },
    proveedores: { id: 'default-proveedores', codigo: '2101', nombre: 'Proveedores por pagar', tipo: 'Pasivo', imputable: true, activa: true },
    ivaDebito: { id: 'default-iva-debito', codigo: '2102', nombre: 'IVA debito fiscal', tipo: 'Pasivo', imputable: true, activa: true },
    ventas: { id: 'default-ventas', codigo: '4101', nombre: 'Ventas', tipo: 'Ingreso', imputable: true, activa: true },
    compras: { id: 'default-compras', codigo: '5101', nombre: 'Compras y gastos generales', tipo: 'Gasto', imputable: true, activa: true }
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

function normalizeRut(rut) {
    return String(rut || '').replace(/\./g, '').replace(/\s/g, '').toUpperCase();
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

function buildInvoiceAsiento({ clienteId, cliente, factura, periodo, accounts }) {
    const tipo = String(factura.TIPO || factura.tipo || factura.tipoRegistro || '').toUpperCase();
    const neto = roundMoney(factura.NETO || factura.neto);
    const iva = roundMoney(factura.IVA || factura.iva);
    const total = roundMoney(factura.TOTAL || factura.total || factura.MONTO_TOTAL || neto + iva);
    const folio = factura.FOLIO || factura.folio || factura.nDocumento || factura.numero || 's/f';
    const fecha = factura.FECHA || factura.fecha || new Date().toISOString().slice(0, 10);
    const glosa = `${tipo === 'VENTA' ? 'Venta' : 'Compra'} DTE folio ${folio}`;

    if (!['VENTA', 'COMPRA'].includes(tipo)) {
        return fail('La factura debe indicar si es VENTA o COMPRA.');
    }
    if (total <= 0) return fail('La factura debe tener un total mayor a cero.');

    const movimientos = tipo === 'VENTA'
        ? [
            { cuenta: accountByCode(accounts, '1104', 'clientes'), debe: total, haber: 0, glosa },
            { cuenta: accountByCode(accounts, '4101', 'ventas'), debe: 0, haber: neto || total, glosa },
            ...(iva > 0 ? [{ cuenta: accountByCode(accounts, '2102', 'ivaDebito'), debe: 0, haber: iva, glosa }] : [])
        ]
        : [
            { cuenta: accountByCode(accounts, '5101', 'compras'), debe: neto || total, haber: 0, glosa },
            ...(iva > 0 ? [{ cuenta: accountByCode(accounts, '1105', 'ivaCredito'), debe: iva, haber: 0, glosa }] : []),
            { cuenta: accountByCode(accounts, '2101', 'proveedores'), debe: 0, haber: total, glosa }
        ];

    return baseAsiento({
        clienteId,
        cliente,
        periodo,
        fecha,
        origen: 'DTE',
        referencia: { tipo: 'factura', folio, firestoreId: factura._firestoreId || null },
        glosa,
        movimientos
    });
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
    const tipo = String(factura.TIPO || factura.tipo || factura.tipoRegistro || '').toUpperCase();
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

function addAsientoToBatch(db, batch, clienteId, asientoResult) {
    if (!asientoResult.success) return asientoResult;
    const asientoRef = db.collection(`clientes/${clienteId}/asientos`).doc();
    batch.set(asientoRef, { ...asientoResult.value, numero: asientoRef.id });
    return ok(asientoRef.id);
}

module.exports = {
    ACCOUNTING_SCHEMA_VERSION,
    ACCOUNT_TYPES,
    PERIOD_STATES,
    DEFAULT_ACCOUNTS,
    normalizeRut,
    normalizePeriodo,
    periodoFromDate,
    validateCuenta,
    validatePeriodo,
    validateEmpresa,
    validateMovimiento,
    validateAsiento,
    makeEmpresa,
    buildInvoiceAsiento,
    buildManualBankAsiento,
    buildInvoicePaymentAsiento,
    loadAccounts,
    addAsientoToBatch
};
