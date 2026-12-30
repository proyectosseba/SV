const test = require('node:test');
const assert = require('node:assert/strict');
const accounting = require('./accountingDomain');

const accounts = [
    { id: 'cash', codigo: '1101', nombre: 'Caja', tipo: 'Activo' },
    { id: 'bank', codigo: '1102', nombre: 'Banco', tipo: 'Activo' },
    { id: 'receivable', codigo: '1103', nombre: 'Clientes por Cobrar', tipo: 'Activo' },
    { id: 'inventory', codigo: '1104', nombre: 'Existencias', tipo: 'Activo' },
    { id: 'vat-credit', codigo: '1105', nombre: 'IVA Crédito Fiscal', tipo: 'Activo' },
    { id: 'fixed-assets', codigo: '1201', nombre: 'Activo Fijo', tipo: 'Activo' },
    { id: 'payable', codigo: '2101', nombre: 'Proveedores por Pagar', tipo: 'Pasivo' },
    { id: 'loan', codigo: '2102', nombre: 'Préstamos Bancarios', tipo: 'Pasivo' },
    { id: 'vat-debit', codigo: '2103', nombre: 'IVA Débito Fiscal', tipo: 'Pasivo' },
    { id: 'sales', codigo: '4101', nombre: 'Ingresos por Ventas', tipo: 'Ingreso' },
    { id: 'cost', codigo: '5101', nombre: 'Costo de Ventas', tipo: 'Gasto' },
    { id: 'expense', codigo: '5103', nombre: 'Gastos Generales', tipo: 'Gasto' }
].map(account => ({ ...account, imputable: true, activa: true }));

const context = {
    clienteId: 'demo-tenant',
    cliente: { rut: '76.123.456-7', razonSocial: 'Empresa Demo' },
    periodo: '2026-11',
    accounts
};

test('registra una venta contra clientes por cobrar e IVA débito', () => {
    const result = accounting.buildInvoiceAsiento({
        ...context,
        factura: { TIPO: 'VENTA', NETO: 1000000, IVA: 190000, TOTAL: 1190000, FOLIO: 1, FECHA: '2026-11-15' }
    });

    test('mantiene cuentas por defecto alineadas con el plan cuando no hay maestro disponible', () => {
        const result = accounting.buildInvoiceAsiento({
            ...context,
            accounts: [],
            factura: { TIPO: 'VENTA', NETO: 1000000, IVA: 190000, TOTAL: 1190000, FOLIO: 4, FECHA: '2026-11-15' }
        });

        assert.equal(result.success, true);
        assert.deepEqual(result.value.movimientos.map(m => m.cuenta.codigo), ['1103', '4101', '2103']);
    });

    assert.equal(result.success, true);
    assert.equal(result.value.totalDebe, 1190000);
    assert.equal(result.value.totalHaber, 1190000);
    assert.deepEqual(result.value.movimientos.map(m => m.cuenta.codigo), ['1103', '4101', '2103']);
});

test('normaliza el DTE recibido desde el portal del contador', () => {
    const factura = {
        tipoReg: 'VENTA',
        fecha: '2026-11-15',
        tipoDoc: '33',
        folio: 7,
        rut: '76.000.000-0',
        razon: 'Cliente de prueba',
        neto: 100000,
        iva: 19000,
        total: 119000
    };
    const normalized = accounting.normalizeDte(factura, '2026-11');
    const asiento = accounting.buildInvoiceAsiento({
        ...context,
        factura,
        periodo: '2026-11'
    });

    assert.equal(normalized.TIPO, 'VENTA');
    assert.equal(normalized.NETO, 100000);
    assert.equal(normalized.IVA, 19000);
    assert.equal(normalized.TOTAL, 119000);
    assert.equal(normalized.RUT_RECEPTOR, factura.rut);
    assert.equal(normalized.RAZON_SOCIAL_RECEPTOR, factura.razon);
    assert.equal(asiento.success, true);
    assert.equal(asiento.value.totalDebe, 119000);
    assert.equal(asiento.value.totalHaber, 119000);
});

test('registra una compra con IVA crédito y proveedores por pagar', () => {
    const result = accounting.buildInvoiceAsiento({
        ...context,
        factura: { TIPO: 'COMPRA', NETO: 300000, IVA: 57000, TOTAL: 357000, FOLIO: 2, FECHA: '2026-11-15' }
    });

    assert.equal(result.success, true);
    assert.deepEqual(result.value.movimientos.map(m => m.cuenta.codigo), ['5101', '1105', '2101']);
    assert.equal(result.value.totalDebe, result.value.totalHaber);
});

test('clasifica compras operacionales y activos fijos en sus cuentas contables', () => {
    const gasto = accounting.buildInvoiceAsiento({
        ...context,
        factura: {
            TIPO: 'COMPRA',
            categoria: 'Gasto Operacional',
            NETO: 200000,
            IVA: 38000,
            TOTAL: 238000,
            FOLIO: 8,
            FECHA: '2026-11-15'
        }
    });
    const equipo = accounting.buildInvoiceAsiento({
        ...context,
        factura: {
            TIPO: 'COMPRA',
            categoria: 'Activo Fijo',
            NETO: 500000,
            IVA: 95000,
            TOTAL: 595000,
            FOLIO: 9,
            FECHA: '2026-11-15'
        }
    });

    assert.equal(gasto.success, true);
    assert.equal(gasto.value.movimientos[0].cuenta.codigo, '5103');
    assert.equal(gasto.value.totalDebe, gasto.value.totalHaber);
    assert.equal(equipo.success, true);
    assert.equal(equipo.value.movimientos[0].cuenta.codigo, '1201');
    assert.equal(equipo.value.totalDebe, equipo.value.totalHaber);
});

test('usa la cuenta Banco para una conciliación y un cobro', () => {
    const bankResult = accounting.buildManualBankAsiento({
        ...context,
        movimiento: { id: 'bank-1', monto: -5000, cargoAbono: 'CARGO', fecha: '2026-11-15', glosa: 'Pago demo' },
        cuenta: accounts.find(account => account.codigo === '5103')
    });
    const paymentResult = accounting.buildInvoicePaymentAsiento({
        ...context,
        movimiento: { id: 'bank-2', monto: 1190000, cargoAbono: 'ABONO', fecha: '2026-11-15' },
        factura: { TIPO: 'VENTA', FOLIO: 1 }
    });

    assert.equal(bankResult.success, true);
    assert.equal(bankResult.value.movimientos.find(m => m.cuenta.nombre === 'Banco').cuenta.codigo, '1102');
    assert.equal(paymentResult.success, true);
    assert.deepEqual(paymentResult.value.movimientos.map(m => m.cuenta.codigo), ['1102', '1103']);
});

test('rechaza DTE con total distinto a neto más IVA', () => {
    const result = accounting.buildInvoiceAsiento({
        ...context,
        factura: { TIPO: 'VENTA', NETO: 100, IVA: 19, TOTAL: 120, FOLIO: 3, FECHA: '2026-11-15' }
    });

    assert.equal(result.success, false);
    assert.match(result.error, /descuadrado/i);
});

test('mantiene balanceado el cálculo contable bajo carga sintética', () => {
    for (let index = 1; index <= 1000; index++) {
        const neto = index * 100;
        const iva = Math.round(neto * 0.19);
        const result = accounting.buildInvoiceAsiento({
            ...context,
            factura: {
                TIPO: index % 2 ? 'VENTA' : 'COMPRA',
                NETO: neto,
                IVA: iva,
                TOTAL: neto + iva,
                FOLIO: index,
                FECHA: '2026-11-15'
            }
        });

        assert.equal(result.success, true, `asiento ${index}: ${result.error || ''}`);
        assert.equal(result.value.totalDebe, result.value.totalHaber, `asiento ${index}`);
    }
});

test('identifica DTE repetidos de forma estable entre formatos', () => {
    const incoming = {
        tipoRegistro: 'venta',
        fecha: '2026-12-22',
        periodo: '12/2026',
        folio: '142',
        rut: '77.111.111-1'
    };
    const existing = {
        id: 'legacy-invoice',
        TIPO: 'VENTA',
        FECHA: '2026-12-22',
        'MES_AÑO': '2026-12',
        FOLIO: 142,
        RUT_RECEPTOR: '77111111-1'
    };
    const key = accounting.invoiceKey(incoming);

    assert.equal(key, 'VENTA|2026-12|142|77111111-1');
    assert.equal(accounting.findInvoiceByKey([existing], incoming).id, 'legacy-invoice');
    assert.equal(accounting.invoiceKey({ ...incoming, periodo: '2026-11' }) === key, false);
    assert.equal(accounting.dteDocumentId(key), accounting.dteDocumentId(key));
});

test('enlaza el asiento DTE por clave o por ID histórico de factura', () => {
    const asiento = {
        origen: 'DTE',
        referencia: { firestoreId: 'legacy-invoice' }
    };

    assert.equal(accounting.findInvoiceAsiento([asiento], 'legacy-invoice', 'key'), asiento);
    assert.equal(accounting.findInvoiceAsiento([asiento], 'another-invoice', 'key'), null);
});

test('crea asiento manual cuadrado, genera reverso exacto y construye Libro Mayor con saldos acumulados', () => {
    const ctaBanco = { id: 'b', codigo: '1102', nombre: 'Banco', tipo: 'Activo', imputable: true, activa: true };
    const ctaHonIng = { id: 'h', codigo: '4102', nombre: 'Ingresos por Honorarios', tipo: 'Ingreso', imputable: true, activa: true };

    const manual = accounting.buildManualAsiento({
        clienteId: '19.232.835-7',
        cliente: { rut: '19.232.835-7', razonSocial: 'NewTech' },
        fecha: '2026-12-07',
        tipoComprobante: 'INGRESO',
        glosa: 'Cobro BHE 42',
        numeroCorrelativo: 1,
        movimientos: [
            { cuenta: ctaBanco, debe: 1695000, haber: 0, glosa: 'Ingreso banco' },
            { cuenta: ctaHonIng, debe: 0, haber: 1695000, glosa: 'Honorario líquido' }
        ]
    });
    assert.equal(manual.success, true);
    assert.equal(manual.value.numeroCorrelativo, 1);
    assert.equal(manual.value.totalDebe, 1695000);
    assert.equal(manual.value.totalHaber, 1695000);

    const reverso = accounting.buildReversoAsiento({ id: 'a1', ...manual.value }, {
        fechaReverso: '2026-12-08',
        motivo: 'Reclasificación',
        numeroCorrelativo: 2
    });
    assert.equal(reverso.success, true);
    assert.equal(reverso.value.tipoComprobante, 'REVERSO');
    assert.equal(reverso.value.movimientos[0].haber, 1695000);
    assert.equal(reverso.value.movimientos[1].debe, 1695000);

    const mayor = accounting.buildLibroMayor([
        { id: 'a1', ...manual.value },
        { id: 'a2', ...reverso.value }
    ], { periodo: '2026-12' });
    assert.equal(mayor.totalCuentas, 2);
    assert.equal(mayor.diferencia, 0);
    const bancoLedger = mayor.cuentas.find(c => c.codigo === '1102');
    assert.equal(bancoLedger.naturaleza, 'DEUDORA');
    assert.equal(bancoLedger.saldoFinal, 0);
    assert.equal(bancoLedger.movimientos.length, 2);
});

test('excluye borradores del Libro Mayor y formatea correlativo anual YYYY-0001', () => {
    const ctaBanco = { id: 'b', codigo: '1102', nombre: 'Banco', tipo: 'Activo', imputable: true, activa: true };
    const ctaHonIng = { id: 'h', codigo: '4102', nombre: 'Ingresos por Honorarios', tipo: 'Ingreso', imputable: true, activa: true };

    assert.equal(accounting.formatAsientoCorrelativo(7, '2026-12-07'), '2026-0007');
    assert.equal(accounting.roundClp(1234.6), 1235);

    const borrador = accounting.buildManualAsiento({
        clienteId: '19.232.835-7',
        cliente: { rut: '19.232.835-7', razonSocial: 'NewTech' },
        fecha: '2026-12-10',
        tipoComprobante: 'TRASPASO',
        glosa: 'Borrador de prueba',
        estadoAsiento: 'BORRADOR',
        movimientos: [
            { cuenta: ctaBanco, debe: 500000, haber: 0 },
            { cuenta: ctaHonIng, debe: 0, haber: 500000 }
        ]
    });
    assert.equal(borrador.success, true);
    assert.equal(borrador.value.estadoAsiento, 'BORRADOR');
    assert.equal(borrador.value.numeroCorrelativo, null);

    const mayor = accounting.buildLibroMayor([{ id: 'draft-1', ...borrador.value }], { periodo: '2026-12' });
    assert.equal(mayor.totalCuentas, 0);
    assert.equal(mayor.totalDebe, 0);
});

test('genera asientos automáticos cuadrados al conciliar Honorarios, Remuneraciones y F29', () => {
    const extendedAccounts = [
        ...accounts,
        { id: 'rem-pagar', codigo: '2104', nombre: 'Remuneraciones por Pagar', tipo: 'Pasivo', imputable: true, activa: true },
        { id: 'hon-cobrar', codigo: '1106', nombre: 'Honorarios por Cobrar', tipo: 'Activo', imputable: true, activa: true },
        { id: 'hon-pagar', codigo: '2106', nombre: 'Honorarios por Pagar', tipo: 'Pasivo', imputable: true, activa: true }
    ];
    const extCtx = { ...context, accounts: extendedAccounts };

    const hon = accounting.buildHonorarioPaymentAsiento({
        ...extCtx,
        movimiento: { id: 'm-hon', monto: 1695000, cargoAbono: 'ABONO', fecha: '2026-12-07' },
        honorario: { id: 'bhe-42', folio: 42, tipo: 'EMITIDA', razonSocial: 'Inversiones Pacífico' }
    });
    assert.equal(hon.success, true);
    assert.equal(hon.value.totalDebe, 1695000);
    assert.equal(hon.value.totalHaber, 1695000);
    assert.deepEqual(hon.value.movimientos.map(m => m.cuenta.codigo), ['1102', '1106']);

    const honRec = accounting.buildHonorarioPaymentAsiento({
        ...extCtx,
        movimiento: { id: 'm-hon-rec', monto: -420000, cargoAbono: 'CARGO', fecha: '2026-12-18' },
        boleta: { id: 'bhe-99', folio: 99, tipo: 'RECIBIDA', nombreReceptor: 'Consultora Sur' }
    });
    assert.equal(honRec.success, true);
    assert.equal(honRec.value.tipoComprobante, 'EGRESO');
    assert.equal(honRec.value.totalDebe, 420000);
    assert.equal(honRec.value.totalHaber, 420000);
    assert.deepEqual(honRec.value.movimientos.map(m => m.cuenta.codigo), ['2106', '1102']);

    const rem = accounting.buildRemuneracionPaymentAsiento({
        ...extCtx,
        movimiento: { id: 'm-rem', monto: -950000, cargoAbono: 'CARGO', fecha: '2026-12-30' },
        liquidacion: { id: 'liq-1', trabajadorNombre: 'Juan Pérez', periodo: '2026-12' }
    });
    assert.equal(rem.success, true);
    assert.equal(rem.value.totalDebe, 950000);
    assert.equal(rem.value.totalHaber, 950000);
    assert.deepEqual(rem.value.movimientos.map(m => m.cuenta.codigo), ['2104', '1102']);

    const f29 = accounting.buildF29PaymentAsiento({
        ...extCtx,
        movimiento: { id: 'm-f29', monto: -245000, cargoAbono: 'CARGO', fecha: '2026-12-20' },
        f29: { id: 'f29-1', periodo: '2026-11' }
    });
    assert.equal(f29.success, true);
    assert.equal(f29.value.totalDebe, 245000);
    assert.equal(f29.value.totalHaber, 245000);
    assert.deepEqual(f29.value.movimientos.map(m => m.cuenta.codigo), ['2103', '1102']);
});
