const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

let mod;
test.before(async () => {
    const src = fs.readFileSync(path.join(__dirname, 'js', 'modules', 'calculadorasTributarias.js'), 'utf8');
    const dataUrl = `data:text/javascript;base64,${Buffer.from(src, 'utf8').toString('base64')}`;
    mod = await import(dataUrl);
});

test('Honorarios 2027 (16%) calcula Bruto <-> Líquido en pesos enteros CLP', () => {
    const desdeBruto = mod.calcHonorariosFromBruto(1000000);
    assert.equal(desdeBruto.retencion, 160000);
    assert.equal(desdeBruto.liquido, 840000);

    const desdeLiquido = mod.calcHonorariosFromLiquido(840000);
    assert.equal(desdeLiquido.bruto, 1000000);
    assert.equal(desdeLiquido.retencion, 160000);
});

test('IVA 19% calcula Neto <-> Bruto sin errores de redondeo', () => {
    const desdeNeto = mod.calcIvaFromNeto(100000);
    assert.equal(desdeNeto.iva, 19000);
    assert.equal(desdeNeto.bruto, 119000);

    const desdeBruto = mod.calcIvaFromBruto(119000);
    assert.equal(desdeBruto.neto, 100000);
    assert.equal(desdeBruto.iva, 19000);
});

test('Simulador F29 calcula IVA a pagar, Remanente y PPM según tasa', () => {
    const conPago = mod.calcF29Simulado({
        ventasNetas: 2000000,
        comprasNetas: 1000000,
        remanenteAnterior: 0,
        tasaPpm: 0.0025
    });
    assert.equal(conPago.debito, 380000);
    assert.equal(conPago.creditoTotal, 190000);
    assert.equal(conPago.ivaPagar, 190000);
    assert.equal(conPago.remanenteSiguiente, 0);
    assert.equal(conPago.ppm, 5000);
    assert.equal(conPago.totalF29, 195000);

    const conRemanente = mod.calcF29Simulado({
        ventasNetas: 500000,
        comprasNetas: 1000000,
        remanenteAnterior: 50000,
        tasaPpm: 0.002
    });
    assert.equal(conRemanente.ivaPagar, 0);
    assert.equal(conRemanente.remanenteSiguiente, 145000);
    assert.equal(conRemanente.ppm, 1000);
    assert.equal(conRemanente.totalF29, 1000);
});

test('Costo Real de Contratación suma aportes empleador y estima líquido', () => {
    const res = mod.calcCostoTrabajador({
        sueldoBase: 650000,
        tipoContrato: 'indefinido',
        incluyeGratificacion: true
    });
    assert.ok(res.gratificacion > 0);
    assert.equal(res.totalImponible, res.sueldoBase + res.gratificacion);
    assert.equal(res.costoTotalEmpleador, res.totalImponible + res.aportesEmpleador);
    assert.ok(res.liquidoEstimado > 0 && res.liquidoEstimado < res.totalImponible);
});

test('Simulador Renta Honorarios aplica 30% gasto presunto y determina devolución', () => {
    const res = mod.calcRentaHonorarios({
        honorariosAnuales: 12000000,
        retencionesAnuales: 1920000
    });
    assert.equal(res.gastoPresunto, 3600000);
    assert.equal(res.baseImponible, 8400000);
    assert.equal(res.impuestoDeterminado, 0);
    assert.equal(res.resultadoTipo, 'devolucion');
    assert.equal(res.saldo, 1920000);
});

test('Guías educativas y explicador de régimen se adaptan al régimen del cliente', () => {
    const edu14D8 = mod.getRegimenEducativo('Pro Pyme Transparente (14 D N° 8)');
    assert.equal(edu14D8.codigo, 'PRO_PYME_TRANSPARENTE');
    assert.equal(mod.resolveDefaultPpmRate('14 D N° 8'), 0.002);

    const edu14A = mod.getRegimenEducativo('Régimen General Semi-Integrado 14 A');
    assert.equal(edu14A.codigo, 'REGIMEN_GENERAL_14A');
    assert.equal(mod.resolveDefaultPpmRate('14 A'), 0.01);

    const guias = mod.getGuiasEducativas('Segunda Categoría (Honorarios)');
    assert.equal(guias.length, 5);
    assert.match(guias[0].resumen, /boletas/i);
});
