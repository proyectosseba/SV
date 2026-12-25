'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const taxParams = require('./taxParametersDomain');
const { procesarNomina } = require('./remuneraciones');
const f29Engine = require('./f29Engine');
const periodLock = require('./periodLock');

test('1. Art. 43 LIR: 8 tramos deterministas en UTM con continuidad matemática exacta', () => {
    const defaults = taxParams.getDefaultLegalParameters(2026);
    assert.equal(defaults.tablaImpuestoUnico.length, 8);
    assert.equal(defaults.tablaImpuestoUnico[0].desdeUTM, 0);
    assert.equal(defaults.tablaImpuestoUnico[0].hastaUTM, 13.5);
    assert.equal(defaults.tablaImpuestoUnico[0].factor, 0);
    assert.equal(defaults.tablaImpuestoUnico[7].desdeUTM, 310);
    assert.equal(defaults.tablaImpuestoUnico[7].hastaUTM, null);
    assert.equal(defaults.tablaImpuestoUnico[7].factor, 0.4);

    // Verificar continuidad en todos los límites entre tramos
    const utm = 70000;
    const boundaries = [13.5, 30, 50, 70, 90, 120, 310];
    for (const b of boundaries) {
        const below = taxParams.calculateImpuestoUnico(b * utm - 1, utm, defaults.tablaImpuestoUnico);
        const above = taxParams.calculateImpuestoUnico(b * utm + 1, utm, defaults.tablaImpuestoUnico);
        assert.ok(Math.abs(above - below) <= 2, `Discontinuidad detectada en ${b} UTM: below=${below}, above=${above}`);
    }

    // Fallback seguro si se pasa tabla vacía o null -> sigue calculando con Art. 43 LIR
    const base20Utm = 20 * utm; // Tramo 2: (20 * 0.04 - 0.54) * 70000 = 0.26 * 70000 = 18.200
    assert.equal(taxParams.calculateImpuestoUnico(base20Utm, utm, []), 18200);
    assert.equal(taxParams.calculateImpuestoUnico(base20Utm, utm, null), 18200);
    assert.equal(taxParams.calculateImpuestoUnico(10 * utm, utm, []), 0);
});

test('2. Fuente única: Remuneraciones (con parametrosLegales vacío) calcula Impuesto Único y alimenta Cód. 48 F29', () => {
    const trabajador = {
        RUT_TRABAJADOR: '15.111.222-3',
        SUELDO_BASE: 2500000,
        AFP: 'Habitat',
        SALUD: 'FONASA',
        TIPO_CONTRATO: 'INDEFINIDO'
    };
    const variables = [{ RUT_TRABAJADOR: '15.111.222-3', DIAS_AUSENTES: 0, HORAS_EXTRAS: 0, BONOS: 0, ANTICIPOS: 0 }];
    const indicadores = { uf: 39000, utm: 70000 };

    // Incluso con parametrosLegales vacío {}, procesarNomina usa tramos Art. 43 LIR (no devuelve $0 silencioso)
    const [liq] = procesarNomina([trabajador], variables, {}, indicadores);
    assert.ok(liq.impuesto_unico > 0, `Se esperaba impuesto_unico > 0, obtenido ${liq.impuesto_unico}`);

    const parsedParams = JSON.parse(liq.parametrosUsados);
    const esperado = taxParams.calculateImpuestoUnico(parsedParams.baseTributable, indicadores.utm);
    assert.equal(liq.impuesto_unico, esperado);

    // El mismo valor se refleja en el Código 48 del F29
    const f29Res = f29Engine.calculateF29FromRecords({
        periodo: '2026-12',
        cliente: { rut: '77.777.777-9', tasaPPM: 0.0025 },
        facturas: [],
        liquidaciones: [{ periodo: '2026-12', liquidacion: liq }]
    });
    assert.equal(f29Res.success, true);
    assert.equal(f29Res.value.impuestoUnico, liq.impuesto_unico);
    assert.equal(f29Res.value.codigos[48].monto, liq.impuesto_unico);
});

test('3. Badge de vigencia dinámico y validación de edición de parámetros legales', () => {
    const badgeDefault = taxParams.buildVigenciaBadgeText({ anio: 2027, source: 'default_art43' });
    assert.ok(badgeDefault.includes('2027'));
    assert.ok(!badgeDefault.includes('Junio/Julio 2026'));

    const badgeSaved = taxParams.buildVigenciaBadgeText({
        anio: 2026,
        source: 'firestore',
        actualizadoEn: '2026-12-25T15:00:00.000Z'
    });
    assert.ok(badgeSaved.includes('2026'));
    assert.ok(badgeSaved.includes('2026-12-25'));

    const invalid = taxParams.validateLegalParametersPayload({ tablaImpuestoUnico: [{ desdeUTM: 0, hastaUTM: 10, factor: 0, rebajaUTM: 0 }] }, 2026);
    assert.equal(invalid.valid, false);
    assert.equal(invalid.status, 422);

    const valid = taxParams.validateLegalParametersPayload(taxParams.getDefaultLegalParameters(2027), 2027);
    assert.equal(valid.valid, true);
    assert.equal(valid.value.anio, 2027);
    assert.equal(valid.value.tablaImpuestoUnico.length, 8);
});

test('4. Cierres de período: estado DECLARADO bloquea ediciones retroactivas (HTTP 423) hasta reapertura auditada', () => {
    const declared = periodLock.buildPeriodDeclaredPatch({
        periodo: '2026-12',
        usuario: 'contador@sv.cl',
        folioSii: '785412369',
        remanenteSiguiente: 45000,
        remanenteSiguienteUtm: 0.6429
    });
    assert.equal(declared.success, true);
    assert.equal(declared.value.estado, 'DECLARADO');
    assert.equal(declared.value.auditEntry.accion, 'DECLARACION_F29');
    assert.equal(declared.value.remanenteSiguiente, 45000);

    const blocked = periodLock.assertPeriodEditable(declared.value, '2026-12');
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.status, 423);
    assert.equal(blocked.estado, 'DECLARADO');
    assert.ok(blocked.error.includes('DECLARADO'));

    const reopened = periodLock.buildPeriodReopenPatch({
        periodo: '2026-12',
        usuario: 'contador@sv.cl',
        motivo: 'Rectificatoria F29 por NC recibida fuera de plazo'
    });
    assert.equal(reopened.success, true);
    assert.equal(periodLock.assertPeriodEditable(reopened.value, '2026-12').allowed, true);
});

test('5. Apertura de año comercial/tributario por cliente: arrastre Cód. 77, tasas vigentes y guarda 409', () => {
    const cliente = {
        id: '77.777.777-9',
        rut: '77.777.777-9',
        razonSocial: 'MICHISFUN',
        regimenTributario: 'PRO_PYME_GENERAL',
        tasaPPM: 0.0025
    };
    const f29Dic = {
        mesAno: '2026-12',
        remanenteSiguiente: 120000,
        remanenteSiguienteUtm: 1.7143
    };

    const plan = taxParams.buildFiscalYearOpeningPlan({
        cliente,
        anioDestino: 2027,
        f29DiciembrePrevio: f29Dic,
        utmApertura: 70000,
        saldosIniciales: { banco: 500000, clientesPorCobrar: 150000, proveedoresPorPagar: 80000, perdidaTributariaArrastre: 0 },
        usuario: 'contador@sv.cl'
    });

    assert.equal(plan.success, true);
    assert.equal(plan.value.record.anio, 2027);
    assert.equal(plan.value.record.anioTributario, 2028);
    assert.equal(plan.value.record.clienteRut, '77.777.777-9');
    assert.equal(plan.value.record.remanenteCreditoFiscalInicial, 120000);
    assert.equal(plan.value.record.remanenteInicialUtm, 1.7143);
    assert.equal(plan.value.record.tasaRetencionHonorarios, 0.16); // Ley 21.133 año 2027
    assert.equal(plan.value.record.origenRemanente, 'arrastre_2026-12');
    assert.equal(plan.value.auditEntry.accion, 'APERTURA_EJERCICIO');

    // Reintento sin forceUpdate -> 409 EXERCISE_ALREADY_OPEN
    const dup = taxParams.buildFiscalYearOpeningPlan({
        cliente,
        anioDestino: 2027,
        ejercicioExistente: plan.value.record
    });
    assert.equal(dup.success, false);
    assert.equal(dup.status, 409);
    assert.equal(dup.code, 'EXERCISE_ALREADY_OPEN');

    // Con forceUpdate pero sin motivo -> 422 AUDIT_REASON_REQUIRED
    const noReason = taxParams.buildFiscalYearOpeningPlan({
        cliente,
        anioDestino: 2027,
        ejercicioExistente: plan.value.record,
        forceUpdate: true,
        motivo: 'abc'
    });
    assert.equal(noReason.success, false);
    assert.equal(noReason.status, 422);

    // Con forceUpdate + motivo válido -> permite actualización auditada
    const updated = taxParams.buildFiscalYearOpeningPlan({
        cliente,
        anioDestino: 2027,
        ejercicioExistente: plan.value.record,
        remanenteCreditoFiscalInicial: 135000,
        forceUpdate: true,
        motivo: 'Ajuste remanente por rectificatoria diciembre 2026'
    });
    assert.equal(updated.success, true);
    assert.equal(updated.value.record.remanenteCreditoFiscalInicial, 135000);
    assert.equal(updated.value.auditEntry.accion, 'ACTUALIZACION_APERTURA_EJERCICIO');
});

test('6. Integración estática en admin.html, admin.js y server.js', () => {
    const adminHtml = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
    const adminJs = fs.readFileSync(path.join(__dirname, 'js/admin.js'), 'utf8');
    const serverJs = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');

    assert.ok(!adminHtml.includes('Junio/Julio 2026'), 'El badge no debe quedar fijo en Junio/Julio 2026');
    assert.ok(adminHtml.includes('id="impuesto-unico-vigencia-badge"'));
    assert.ok(adminHtml.includes('./taxParametersDomain.js'));
    assert.ok(adminHtml.includes('id="card-apertura-ejercicio"'));
    assert.ok(adminHtml.includes('loadParametrosLegales()'));

    assert.ok(adminJs.includes('window.loadParametrosLegales'));
    assert.ok(adminJs.includes('window.saveParametrosLegales'));
    assert.ok(adminJs.includes('window.unlockParametrosLegales'));
    assert.ok(adminJs.includes('window.addTramoImpuesto'));
    assert.ok(adminJs.includes('window.abrirEjercicioAnualAdmin'));

    assert.ok(serverJs.includes("app.get('/api/admin/parametros-legales'"));
    assert.ok(serverJs.includes("app.put('/api/admin/parametros-legales/:anio'"));
    assert.ok(serverJs.includes("app.get('/api/admin/ejercicios'"));
    assert.ok(serverJs.includes("app.post('/api/admin/ejercicios/abrir'"));
    assert.ok(serverJs.includes('buildPeriodDeclaredPatch'));
});

test('7. Vigencia anual Ley 21.133, confirmación explícita (428) y modal guiado de reapertura', () => {
    // 7a. Resolución de tasa Ley 21.133 por año y estado sin confirmar en Firestore
    const vig2025 = taxParams.evaluateFiscalYearParametersStatus({ anioDestino: 2025, parametrosLegalesDoc: null });
    assert.equal(vig2025.tasaRetencionHonorariosPct, 14.5);
    assert.equal(vig2025.parametrosConfirmadosEnFirestore, false);
    assert.equal(vig2025.requiereConfirmacionExplicita, true);
    assert.equal(vig2025.origenParametros, 'default_art43');
    assert.ok(vig2025.advertencia.includes('2025'));

    const vig2026 = taxParams.evaluateFiscalYearParametersStatus({ anioDestino: 2026, parametrosLegalesDoc: null });
    assert.equal(vig2026.tasaRetencionHonorariosPct, 15.25);

    const vig2027 = taxParams.evaluateFiscalYearParametersStatus({ anioDestino: 2027, parametrosLegalesDoc: null });
    assert.equal(vig2027.tasaRetencionHonorariosPct, 16);
    assert.equal(vig2027.anioTributario, 2028);

    const vig2028 = taxParams.evaluateFiscalYearParametersStatus({
        anioDestino: 2028,
        parametrosLegalesDoc: {
            ...taxParams.getDefaultLegalParameters(2028),
            source: 'firestore',
            actualizadoEn: '2028-01-02T10:00:00.000Z'
        }
    });
    assert.equal(vig2028.tasaRetencionHonorariosPct, 17);
    assert.equal(vig2028.parametrosConfirmadosEnFirestore, true);
    assert.equal(vig2028.requiereConfirmacionExplicita, false);
    assert.equal(vig2028.origenParametros, 'firestore');
    assert.ok(vig2028.origenLabel.includes('Guardado en Firestore'));

    // 7b. Apertura con exigirConfirmacionParametros=true bloquea con 428 si no están confirmados
    const cliente = { id: '77.756.756-8', rut: '77.756.756-8', razonSocial: 'dogsfun', tasaPPM: 0.0025 };
    const blocked428 = taxParams.buildFiscalYearOpeningPlan({
        cliente,
        anioDestino: 2027,
        parametrosLegalesDoc: null,
        exigirConfirmacionParametros: true,
        confirmarParametrosPorDefecto: false
    });
    assert.equal(blocked428.success, false);
    assert.equal(blocked428.status, 428);
    assert.equal(blocked428.code, 'LEGAL_PARAMS_CONFIRMATION_REQUIRED');

    // Con confirmación explícita -> permite apertura y registra origenParametrosLegales='default_art43'
    const allowedDefault = taxParams.buildFiscalYearOpeningPlan({
        cliente,
        anioDestino: 2027,
        parametrosLegalesDoc: null,
        exigirConfirmacionParametros: true,
        confirmarParametrosPorDefecto: true
    });
    assert.equal(allowedDefault.success, true);
    assert.equal(allowedDefault.value.record.origenParametrosLegales, 'default_art43');
    assert.equal(allowedDefault.value.record.parametrosLegalesConfirmados, false);
    assert.equal(allowedDefault.value.record.confirmadoConParametrosPorDefecto, true);

    // Con parámetros guardados en Firestore -> pasa directo sin requerir confirmación de fallback
    const allowedConfirmed = taxParams.buildFiscalYearOpeningPlan({
        cliente,
        anioDestino: 2027,
        parametrosLegalesDoc: { ...taxParams.getDefaultLegalParameters(2027), source: 'firestore' },
        exigirConfirmacionParametros: true,
        confirmarParametrosPorDefecto: false
    });
    assert.equal(allowedConfirmed.success, true);
    assert.equal(allowedConfirmed.value.record.origenParametrosLegales, 'firestore');
    assert.equal(allowedConfirmed.value.record.parametrosLegalesConfirmados, true);
    assert.equal(allowedConfirmed.value.record.confirmadoConParametrosPorDefecto, false);

    // 7c. Sugerencias estándar de reapertura y cableado UI/backend
    assert.ok(taxParams.PERIOD_REOPEN_SUGGESTIONS.length >= 3);
    assert.ok(taxParams.PERIOD_REOPEN_SUGGESTIONS.every((s) => s.length >= 5));

    const adminHtml = fs.readFileSync(path.join(__dirname, 'admin.html'), 'utf8');
    const adminJs = fs.readFileSync(path.join(__dirname, 'js/admin.js'), 'utf8');
    const serverJs = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');

    assert.ok(adminHtml.includes('id="ej-vigencia-banner"'));
    assert.ok(adminHtml.includes('id="ej-confirm-default-params"'));
    assert.ok(adminHtml.includes('id="modal-reabrir-periodo"'));
    assert.ok(adminHtml.includes('id="reopen-reason-chips"'));
    assert.ok(adminHtml.includes('Rectificatoria SII por NC tardía'));
    assert.ok(adminHtml.includes('Ajuste remuneraciones'));
    assert.ok(adminHtml.includes('Corrección DTE/honorarios'));
    assert.ok(adminJs.includes('window.openReabrirPeriodoModal'));
    assert.ok(adminJs.includes('window.applyReopenReasonSuggestion'));
    assert.ok(adminJs.includes('renderEjercicioVigenciaBanner'));
    assert.ok(adminJs.includes('confirmarParametrosPorDefecto'));
    assert.ok(serverJs.includes('evaluateFiscalYearParametersStatus'));
    assert.ok(serverJs.includes('exigirConfirmacionParametros: true'));
});
