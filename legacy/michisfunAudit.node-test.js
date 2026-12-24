const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const accounting = require('./accountingDomain');
const f29 = require('./f29Engine');
const rec = require('./reconciliationEngine');
const periodLock = require('./periodLock');

const CLIENTE_MICHISFUN = {
    id: '99.999.999-9',
    rut: '99.999.999-9',
    razonSocial: 'Michisfun',
    regimenTributario: 'Pro Pyme General (Art. 14 D N° 3 LIR)',
    afectoIVA: true
};

const FACTURA_VENTA_142 = {
    id: 'fac-venta-142',
    TIPO: 'VENTA',
    TIPO_DTE: '33',
    FOLIO: '000142',
    FECHA: '2026-12-22',
    'MES_AÑO': '2026-12',
    RUT_RECEPTOR: '77.888.999-K',
    RAZON_SOCIAL_RECEPTOR: 'Comercializadora Patitas Felices SpA',
    NETO: 150000,
    IVA: 28500,
    TOTAL: 178500
};

const FACTURA_COMPRA_2385 = {
    id: 'fac-compra-2385',
    TIPO: 'COMPRA',
    TIPO_DTE: '33',
    FOLIO: '002385',
    FECHA: '2026-12-22',
    'MES_AÑO': '2026-12',
    RUT_EMISOR: '76.543.210-8',
    RAZON_SOCIAL_EMISOR: 'Importadora y Distribuidora Mascotas del Sur SpA',
    NETO: 120000,
    IVA: 22800,
    TOTAL: 142800,
    tratamientoIva: 'credito_fiscal'
};

const CARTOLA_MICHISFUN = [
    {
        id: 'mov-8845120',
        fecha: '22/12/2026',
        numeroOperacion: '8845120',
        cuentaBancaria: '00-123-45678-9',
        glosaBanco: 'Transf. recibida Comercializadora Patitas Felices SpA (Pago Fact. N° 000142)',
        monto: 178500,
        cargoAbono: 'ABONO',
        saldo: 678500
    },
    {
        id: 'mov-8845394',
        fecha: '22/12/2026',
        numeroOperacion: '8845394',
        cuentaBancaria: '00-123-45678-9',
        glosaBanco: 'Transf. a Importadora Mascotas del Sur SpA (Pago Fact. N° 002385)',
        monto: 142800,
        cargoAbono: 'CARGO',
        saldo: 535700
    }
];

test('Michisfun QA 1: Cuadratura Tributaria F29 base ($5.700 IVA) y con PPM 0,25% ($6.075)', () => {
    const baseSinPpm = f29.calculateF29FromRecords({
        periodo: '2026-12',
        cliente: CLIENTE_MICHISFUN,
        facturas: [FACTURA_VENTA_142, FACTURA_COMPRA_2385],
        remanenteAnterior: 0,
        tasaPPM: 0
    });
    assert.equal(baseSinPpm.success, true);
    assert.equal(baseSinPpm.value.ivaVentas, 28500);
    assert.equal(baseSinPpm.value.ivaCompras, 22800);
    assert.equal(baseSinPpm.value.ivaAPagar, 5700);
    assert.equal(baseSinPpm.value.totalPagarF29, 5700);

    const conPpm = f29.calculateF29FromRecords({
        periodo: '2026-12',
        cliente: CLIENTE_MICHISFUN,
        facturas: [FACTURA_VENTA_142, FACTURA_COMPRA_2385],
        remanenteAnterior: 0
    });
    assert.equal(conPpm.value.tasaPPM, 0.0025);
    assert.equal(conPpm.value.ppm, 375);
    assert.equal(conPpm.value.totalPagarF29, 6075);

    const contraste = f29.contrastWithSiiProposal(conPpm.value, {
        538: 28500, 504: 0, 537: 22800, 89: 5700, 77: 0, 62: 375, 48: 0, 151: 0, 91: 6075
    });
    assert.equal(contraste.estadoGlobal, 'CUADRADO');
    assert.equal(contraste.diferenciasCount, 0);
});

test('Michisfun QA 3: Conciliación Bancaria cruza 000142/002385, valida saldos ($500.000 -> $535.700) y previene duplicados con N° Op.', () => {
    const balanceOk = rec.validateCartolaBalance({
        saldoInicial: 500000,
        saldoFinal: 535700,
        movimientos: CARTOLA_MICHISFUN
    });
    assert.equal(balanceOk.valid, true);
    assert.equal(balanceOk.totalAbonos, 178500);
    assert.equal(balanceOk.totalCargos, 142800);
    assert.equal(balanceOk.saldoCalculado, 535700);
    assert.equal(balanceOk.diferencia, 0);

    // Si falta una fila (ej. cargo $142.800 omitido), la cuadratura bloquea indicando diferencia exacta
    const balanceDescuadrado = rec.validateCartolaBalance({
        saldoInicial: 500000,
        saldoFinal: 535700,
        movimientos: [CARTOLA_MICHISFUN[0]]
    });
    assert.equal(balanceDescuadrado.valid, false);
    assert.equal(balanceDescuadrado.diferencia, 142800);

    // Cruce exacto contra facturas
    const facturasPendientes = [
        rec.normalizePendingInvoice(FACTURA_VENTA_142.id, FACTURA_VENTA_142),
        rec.normalizePendingInvoice(FACTURA_COMPRA_2385.id, FACTURA_COMPRA_2385)
    ];
    const { matches } = rec.matchMovementsToInvoices(CARTOLA_MICHISFUN, facturasPendientes);
    assert.equal(matches.length, 2);
    assert.equal(matches.find(m => m.movimientoId === 'mov-8845120').facturaId, 'fac-venta-142');
    assert.equal(matches.find(m => m.movimientoId === 'mov-8845394').facturaId, 'fac-compra-2385');

    // Doble carga de cartola detecta duplicado, pero N° de Operación distinto en mismo día/monto NO es falso duplicado
    const keyOriginal = rec.bankMovementKey(CARTOLA_MICHISFUN[0]);
    const keyReupload = rec.bankMovementKey({ ...CARTOLA_MICHISFUN[0] });
    const keyOtraOp = rec.bankMovementKey({ ...CARTOLA_MICHISFUN[0], numeroOperacion: '8845999' });
    assert.equal(keyOriginal, keyReupload);
    assert.notEqual(keyOriginal, keyOtraOp);
});

test('Michisfun QA Estrés 1: Nota de Crédito Compra (TIPO_DTE=61) $11.900 sobre Fact. 002385 pagada', () => {
    const ncCompra = {
        id: 'nc-compra-55',
        TIPO: 'COMPRA',
        TIPO_DTE: '61',
        FOLIO: '55',
        facturaReferenciaFolio: '002385',
        FECHA: '2026-12-22',
        'MES_AÑO': '2026-12',
        RUT_EMISOR: '76.543.210-8',
        RAZON_SOCIAL_EMISOR: 'Importadora y Distribuidora Mascotas del Sur SpA',
        NETO: 10000,
        IVA: 1900,
        TOTAL: 11900
    };

    // 1) F29: IVA crédito baja de $22.800 a $20.900 e IVA a pagar sube a $7.600
    const resF29 = f29.calculateF29FromRecords({
        periodo: '2026-12',
        cliente: CLIENTE_MICHISFUN,
        facturas: [FACTURA_VENTA_142, FACTURA_COMPRA_2385, ncCompra],
        remanenteAnterior: 0,
        tasaPPM: 0
    }).value;
    assert.equal(resF29.ivaCompras, 20900);
    assert.equal(resF29.ivaAPagar, 7600);

    // 2) Asiento contable invertido: Debe Proveedores $11.900 / Haber Costo $10.000 / Haber IVA Crédito $1.900
    const asientoNc = accounting.buildInvoiceAsiento({
        clienteId: CLIENTE_MICHISFUN.id,
        cliente: CLIENTE_MICHISFUN,
        factura: ncCompra,
        periodo: '2026-12',
        accounts: []
    });
    assert.equal(asientoNc.success, true);
    assert.equal(asientoNc.value.totalDebe, 11900);
    assert.equal(asientoNc.value.totalHaber, 11900);
    const movProv = asientoNc.value.movimientos.find(m => m.cuenta.codigo === '2101');
    const movCosto = asientoNc.value.movimientos.find(m => m.cuenta.codigo === '5101');
    const movIva = asientoNc.value.movimientos.find(m => m.cuenta.codigo === '1105');
    assert.equal(movProv.debe, 11900);
    assert.equal(movProv.haber, 0);
    assert.equal(movCosto.haber, 10000);
    assert.equal(movIva.haber, 1900);
    assert.equal(asientoNc.value.referencia.facturaReferenciaFolio, '002385');

    // 3) Saldo a favor con proveedor cuando factura 002385 ya estaba pagada
    const facturaPagada = { ...FACTURA_COMPRA_2385, estado: 'CONCILIADO', montoPagado: 142800, saldoPendiente: 0 };
    const ajuste = accounting.computeCreditNoteBalanceAdjustment({
        creditNoteInput: ncCompra,
        referencedInvoice: facturaPagada
    });
    assert.equal(ajuste.tipoContraparte, 'PROVEEDOR');
    assert.equal(ajuste.facturaYaPagada, true);
    assert.equal(ajuste.saldoAFavorGenerado, 11900);

    // 4) También validar NC Venta invertida
    const ncVenta = { ...FACTURA_VENTA_142, TIPO_DTE: '61', FOLIO: '15', facturaReferenciaFolio: '000142', NETO: 10000, IVA: 1900, TOTAL: 11900 };
    const asientoNcVenta = accounting.buildInvoiceAsiento({
        clienteId: CLIENTE_MICHISFUN.id,
        cliente: CLIENTE_MICHISFUN,
        factura: ncVenta,
        periodo: '2026-12',
        accounts: []
    });
    assert.equal(asientoNcVenta.success, true);
    assert.equal(asientoNcVenta.value.movimientos.find(m => m.cuenta.codigo === '4101').debe, 10000);
    assert.equal(asientoNcVenta.value.movimientos.find(m => m.cuenta.codigo === '2103').debe, 1900);
    assert.equal(asientoNcVenta.value.movimientos.find(m => m.cuenta.codigo === '1103').haber, 11900);
});

test('Michisfun QA Estrés 2: Abono parcial $170.000 deja factura en PARCIAL con saldoPendiente=$8.500 y segundo abono la cierra', () => {
    const movParcial = {
        id: 'mov-parcial-1',
        fecha: '22/12/2026',
        numeroOperacion: '8845900',
        glosaBanco: 'Transf. recibida Comercializadora Patitas Felices SpA (Abono Fact. N° 000142)',
        monto: 170000,
        cargoAbono: 'ABONO'
    };
    const facPend = rec.normalizePendingInvoice(FACTURA_VENTA_142.id, FACTURA_VENTA_142);

    // Motor detecta abono parcial
    const { matches } = rec.matchMovementsToInvoices([movParcial], [facPend]);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].facturaId, FACTURA_VENTA_142.id);
    assert.equal(matches[0].esPagoParcial, true);
    assert.equal(matches[0].saldoRestanteEstimado, 8500);

    // Aplicación del abono parcial
    const paso1 = rec.applyPaymentToInvoice(FACTURA_VENTA_142, 170000);
    assert.equal(paso1.success, true);
    assert.equal(paso1.value.estado, 'PARCIAL');
    assert.equal(paso1.value.montoPagado, 170000);
    assert.equal(paso1.value.saldoPendiente, 8500);

    // Asiento del abono parcial por $170.000 exactos (Banco vs Clientes)
    const asientoPago = accounting.buildInvoicePaymentAsiento({
        clienteId: CLIENTE_MICHISFUN.id,
        cliente: CLIENTE_MICHISFUN,
        movimiento: movParcial,
        factura: FACTURA_VENTA_142,
        periodo: '2026-12'
    });
    assert.equal(asientoPago.success, true);
    assert.equal(asientoPago.value.totalDebe, 170000);

    // Segundo abono por los $8.500 restantes cierra la factura
    const facturaActualizada = { ...FACTURA_VENTA_142, ...paso1.value };
    const movSaldo = { id: 'mov-parcial-2', fecha: '23/12/2026', glosaBanco: 'Saldo Fact. N° 000142', monto: 8500, cargoAbono: 'ABONO' };
    const matchSaldo = rec.matchMovementsToInvoices([movSaldo], [rec.normalizePendingInvoice(facturaActualizada.id, facturaActualizada)]);
    assert.equal(matchSaldo.matches.length, 1);
    assert.equal(matchSaldo.matches[0].esPagoParcial, false);

    const paso2 = rec.applyPaymentToInvoice(facturaActualizada, 8500);
    assert.equal(paso2.success, true);
    assert.equal(paso2.value.estado, 'CONCILIADO');
    assert.equal(paso2.value.montoPagado, 178500);
    assert.equal(paso2.value.saldoPendiente, 0);
});

test('Michisfun QA Estrés 3: Clasificación RCV (iva_no_recuperable, uso_comun, no_incluir) recalcula IVA sin alterar saldo bancario', () => {
    // A) iva_no_recuperable: no entra a Cód. 537 y suma IVA al gasto/costo en contabilidad
    const compraNoRec = { ...FACTURA_COMPRA_2385, tratamientoIva: 'iva_no_recuperable' };
    const f29NoRec = f29.calculateF29FromRecords({
        periodo: '2026-12',
        cliente: CLIENTE_MICHISFUN,
        facturas: [FACTURA_VENTA_142, compraNoRec],
        tasaPPM: 0
    }).value;
    assert.equal(f29NoRec.ivaCompras, 0);
    assert.equal(f29NoRec.ivaNoRecuperable, 22800);
    assert.equal(f29NoRec.ivaAPagar, 28500);

    const asientoNoRec = accounting.buildInvoiceAsiento({
        clienteId: CLIENTE_MICHISFUN.id,
        cliente: CLIENTE_MICHISFUN,
        factura: compraNoRec,
        periodo: '2026-12',
        accounts: []
    }).value;
    assert.equal(asientoNoRec.movimientos.some(m => m.cuenta.codigo === '1105'), false);
    assert.equal(asientoNoRec.movimientos.find(m => m.cuenta.codigo === '5101').debe, 142800);
    assert.equal(asientoNoRec.movimientos.find(m => m.cuenta.codigo === '2101').haber, 142800);

    // B) no_incluir: excluida del RCV/F29 y saldo bancario sigue intacto en $535.700
    const compraNoIncluir = { ...FACTURA_COMPRA_2385, tratamientoIva: 'no_incluir' };
    const f29NoIncluir = f29.calculateF29FromRecords({
        periodo: '2026-12',
        cliente: CLIENTE_MICHISFUN,
        facturas: [FACTURA_VENTA_142, compraNoIncluir],
        tasaPPM: 0
    }).value;
    assert.equal(f29NoIncluir.ivaCompras, 0);
    assert.equal(f29NoIncluir.resumenDocumentos.omitidosNoIncluir, 1);
    assert.equal(f29NoIncluir.ivaAPagar, 28500);

    const saldoBanco = rec.validateCartolaBalance({ saldoInicial: 500000, saldoFinal: 535700, movimientos: CARTOLA_MICHISFUN });
    assert.equal(saldoBanco.saldoCalculado, 535700);

    // C) uso_comun al 50%: solo $11.400 entran a Cód. 537 y a 1105 IVA Crédito
    const compraUsoComun = { ...FACTURA_COMPRA_2385, tratamientoIva: 'uso_comun' };
    const f29UsoComun = f29.calculateF29FromRecords({
        periodo: '2026-12',
        cliente: CLIENTE_MICHISFUN,
        facturas: [FACTURA_VENTA_142, compraUsoComun],
        factorUsoComun: 0.5,
        tasaPPM: 0
    }).value;
    assert.equal(f29UsoComun.ivaCompras, 11400);
    assert.equal(f29UsoComun.ivaNoRecuperable, 11400);
    assert.equal(f29UsoComun.ivaAPagar, 17100);
});

test('Michisfun QA Estrés 4: Cierre formal de período bloquea escrituras (423) y reapertura exige motivo con auditoría', () => {
    const cierre = periodLock.buildPeriodClosePatch({
        periodo: '2026-12',
        usuario: 'contador@sv.cl',
        motivo: 'F29 diciembre declarado'
    });
    assert.equal(cierre.success, true);
    assert.equal(cierre.value.estado, 'CERRADO');
    assert.equal(cierre.value.auditEntry.accion, 'CIERRE');

    const intentoEscritura = periodLock.assertPeriodEditable(cierre.value, '2026-12');
    assert.equal(intentoEscritura.allowed, false);
    assert.equal(intentoEscritura.status, 423);

    const reaperturaSinMotivo = periodLock.buildPeriodReopenPatch({
        periodo: '2026-12',
        usuario: 'contador@sv.cl',
        motivo: ''
    });
    assert.equal(reaperturaSinMotivo.success, false);

    const reaperturaValida = periodLock.buildPeriodReopenPatch({
        periodo: '2026-12',
        usuario: 'contador@sv.cl',
        motivo: 'Rectificatoria por Nota de Crédito folio 55 recibida fuera de plazo'
    });
    assert.equal(reaperturaValida.success, true);
    assert.equal(reaperturaValida.value.estado, 'ABIERTO');
    assert.equal(reaperturaValida.value.auditEntry.accion, 'REAPERTURA');
    assert.equal(periodLock.assertPeriodEditable(reaperturaValida.value, '2026-12').allowed, true);
});

test('Michisfun QA Estrés 5: Separación Back-office/Front-office filtra borradores F29 y endurece firestore.rules', () => {
    const f29Raw = [
        {
            id: '2026-12',
            mesAno: '2026-12',
            estado: 'borrador',
            totalPagarF29: 6075,
            propuestaSii: { 91: 6075 },
            contrasteDiferencias: 0,
            observaciones: 'Nota interna del contador'
        },
        {
            id: '2026-11',
            mesAno: '2026-11',
            estado: 'declarado',
            ventasNetas: 150000,
            comprasNetas: 120000,
            ivaAPagar: 5700,
            ppm: 375,
            totalPagarF29: 6075,
            folioSii: '777888999',
            propuestaSii: { 91: 6075 },
            contrasteDiferencias: 0,
            observaciones: 'Nota interna privada',
            actualizadoPor: 'admin@sv.cl'
        }
    ];

    const visibleParaCliente = periodLock.sanitizeClientF29List(f29Raw);
    assert.equal(visibleParaCliente.length, 1);
    assert.equal(visibleParaCliente[0].mesAno, '2026-11');
    assert.equal(visibleParaCliente[0].estado, 'declarado');
    assert.equal('propuestaSii' in visibleParaCliente[0], false);
    assert.equal('contrasteDiferencias' in visibleParaCliente[0], false);
    assert.equal('observaciones' in visibleParaCliente[0], false);
    assert.equal('actualizadoPor' in visibleParaCliente[0], false);

    // Verificar firestore.rules endurecidas (sin regla abierta de prueba)
    const rulesContent = fs.readFileSync(path.join(__dirname, 'firestore.rules'), 'utf8');
    assert.equal(/allow read, write:\s*if request\.auth != null;/.test(rulesContent), false);
    assert.match(rulesContent, /isClienteOwner\(clienteId\)/);
    assert.match(rulesContent, /resource\.data\.estado in \["revisado", "declarado", "pagado"\]/);
    assert.match(rulesContent, /isPeriodClosed/);
});
