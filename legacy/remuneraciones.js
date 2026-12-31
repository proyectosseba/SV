/**
 * Módulo de Cálculo de Remuneraciones
 * Contiene la lógica matemática para generar las liquidaciones.
 */
const taxParameters = require('./taxParametersDomain');

function normalizeRutMatch(value) {
    return String(value || '').replace(/[.\-\s]/g, '').toUpperCase();
}

// Función principal que orquesta el cálculo para una lista de trabajadores
function procesarNomina(trabajadores, variables, parametrosLegales, indicadores) {
    const liquidaciones = [];
    const normalizedParams = taxParameters.normalizeLegalParameters(parametrosLegales, parametrosLegales && parametrosLegales.anio);

    // Parsear parámetros unificados (con respaldo determinista Art. 43 LIR, IMM y topes anuales)
    const param = {
        uf: Number(indicadores?.uf || 0),
        utm: Number(indicadores?.utm || 0),
        sueldo_minimo: Number(normalizedParams.sueldoMinimo || 529000),
        tope_afp_uf: Number(normalizedParams.topeImponibleUF || 90.0),
        tope_seg_cesantia_uf: Number(normalizedParams.topeCesantiaUF || 135.2),
        afp_rates: normalizedParams.tasasAFP || {},
        tasa_salud: Number(normalizedParams.tasaSalud || 7),
        cesantia_indefinido: Number(normalizedParams.tasaCesantiaIndefinido || 0.6),
        cesantia_fijo: Number(normalizedParams.tasaCesantiaPlazoFijo || 3),
        tabla_impuesto: normalizedParams.tablaImpuestoUnico,
        tramos_asignacion_familiar: normalizedParams.tramosAsignacionFamiliar
    };

    const varsList = Array.isArray(variables) ? variables : [];

    trabajadores.forEach(trabajador => {
        const workerRut = String(trabajador.RUT_TRABAJADOR || trabajador.id || trabajador.rut || '').trim();
        const workerRutNorm = normalizeRutMatch(workerRut);

        // Cruzar variables mensuales usando RUT_TRABAJADOR || id || rut (normalizado)
        const variableMes = varsList.find(v => {
            if (!v || typeof v !== 'object') return false;
            const vRut = String(v.RUT_TRABAJADOR || v.trabajadorId || v.rut || v.id || '').trim();
            if (!vRut || !workerRutNorm) return false;
            return vRut === workerRut || normalizeRutMatch(vRut) === workerRutNorm;
        }) || {
            DIAS_AUSENTES: 0,
            HORAS_EXTRAS: 0,
            BONOS: 0,
            ANTICIPOS: 0
        };

        const calculo = calcularLiquidacion({ ...trabajador, RUT_TRABAJADOR: workerRut }, variableMes, param);
        liquidaciones.push(calculo);
    });

    return liquidaciones;
}

function getHorasMensualesPorJornada(jornadaRaw) {
    const j = String(jornadaRaw || 'COMPLETA_44').toUpperCase().trim();
    if (j === 'ART_22') return 0; // Exento limitación de jornada: no devenga horas extras
    if (j === 'COMPLETA_45') return 180;
    if (j === 'COMPLETA_44') return 176;
    if (j === 'COMPLETA_42') return 168;
    if (j === 'COMPLETA_40') return 160;
    if (j === 'PARCIAL_30') return 120;
    return 176;
}

function calcularLiquidacion(trabajador, variable, param) {
    const sueldoBase = Math.max(0, Math.round(Number(trabajador.SUELDO_BASE) || 0));
    const diasAusentes = Math.min(30, Math.max(0, Number(variable.DIAS_AUSENTES) || 0));
    const horasExtras = Math.max(0, Number(variable.HORAS_EXTRAS) || 0);
    const bonos = Math.max(0, Math.round(Number(variable.BONOS) || 0));
    const anticipos = Math.max(0, Math.round(Number(variable.ANTICIPOS) || 0));
    const jornada = String(trabajador.JORNADA || trabajador.jornada || 'COMPLETA_44').toUpperCase().trim();
    const tipoGratificacion = String(trabajador.TIPO_GRATIFICACION || trabajador.tipoGratificacion || 'ART_50_TOPE').toUpperCase().trim();
    const tipoTrabajador = String(trabajador.TIPO_TRABAJADOR || trabajador.tipoTrabajador || 'ACTIVO').toUpperCase().trim();

    // 1. Sueldo Base Proporcional (30 días mes comercial)
    const diasTrabajados = Math.max(0, 30 - diasAusentes);
    const sueldoBaseProporcional = Math.round((sueldoBase / 30) * diasTrabajados);

    // 2. Horas Extras (Recargo 50% según jornada Ley 21.561; Art. 22 no devenga HE)
    const horasMensuales = getHorasMensualesPorJornada(jornada);
    const factorHoraExtra = horasMensuales > 0 ? ((sueldoBase / 30) * 28 / horasMensuales) * 1.5 : 0;
    const montoHorasExtras = horasMensuales > 0 ? Math.round(factorHoraExtra * horasExtras) : 0;

    // 3. Gratificación Legal (Art. 50: 25% con tope 4.75 IMM / 12; Art. 47 anual o Sin Gratificación: $0 mensual)
    const topeGratificacionAnual = 4.75 * param.sueldo_minimo;
    const topeGratificacionMensual = Math.round(topeGratificacionAnual / 12);
    let gratificacion = 0;
    if (tipoGratificacion === 'ART_50_TOPE' || tipoGratificacion === 'ART_50') {
        gratificacion = Math.round((sueldoBaseProporcional + montoHorasExtras + bonos) * 0.25);
        if (gratificacion > topeGratificacionMensual) {
            gratificacion = topeGratificacionMensual;
        }
    }

    // 4. Total Imponible y Haberes No Imponibles (Asignación Familiar Ley 18.987 + Movilización + Colación Art. 41 inc. 2° CT)
    const totalImponible = sueldoBaseProporcional + montoHorasExtras + bonos + gratificacion;
    const cargasFamiliares = Math.max(0, Math.floor(Number(trabajador.CARGAS_FAMILIARES ?? trabajador.cargasFamiliares ?? trabajador.cargas ?? 0) || 0));
    const asignacionFamiliar = taxParameters.calculateAsignacionFamiliar(
        totalImponible,
        cargasFamiliares,
        param.tramos_asignacion_familiar
    );
    const movilizacion = Math.max(0, Math.round(Number(trabajador.MOVILIZACION ?? trabajador.movilizacion ?? 0) || 0));
    const colacion = Math.max(0, Math.round(Number(trabajador.COLACION ?? trabajador.colacion ?? 0) || 0));
    const haberesNoImponibles = asignacionFamiliar + movilizacion + colacion;
    const totalHaberes = totalImponible + haberesNoImponibles;

    // Topes Imponibles (guarda segura: si uf <= 0, no colapsa topes/cotizaciones a $0)
    const hasValidUf = Number.isFinite(param.uf) && param.uf > 0;
    const topeImponibleAFP = hasValidUf ? Math.round(param.tope_afp_uf * param.uf) : totalImponible;
    const topeImponibleCesantia = hasValidUf ? Math.round(param.tope_seg_cesantia_uf * param.uf) : totalImponible;
    const baseCalculoAFP = hasValidUf ? Math.min(totalImponible, topeImponibleAFP) : totalImponible;
    const baseCalculoCesantia = hasValidUf ? Math.min(totalImponible, topeImponibleCesantia) : totalImponible;

    // 5. Descuentos Legales (Previsión y Salud)

    // AFP (PENSIONADO_NO_COTIZA está exento de cotización obligatoria AFP)
    const nombreAFPInput = (trabajador.AFP || '').trim();
    const nombreAFPKey = Object.keys(param.afp_rates).find(k => nombreAFPInput.toUpperCase().includes(k.toUpperCase()));
    const tasaAFP = nombreAFPKey ? param.afp_rates[nombreAFPKey] / 100 : 0.10;
    const descAFP = tipoTrabajador === 'PENSIONADO_NO_COTIZA' ? 0 : Math.round(baseCalculoAFP * tasaAFP);

    // Salud (FONASA / ISAPRE con tope legal de rebaja tributaria 7% Art. 42 N° 1 LIR / Art. 18 D.L. 3.500)
    const sistSalud = String(trabajador.SALUD || 'FONASA').toUpperCase().trim();
    const minimaTasaSalud = param.tasa_salud / 100;
    const minimoLegalSalud = Math.round(baseCalculoAFP * minimaTasaSalud);
    let descSalud = minimoLegalSalud;
    let adicionalIsapre = 0;

    if (sistSalud !== 'FONASA') {
        const planUF = Number(trabajador.PLAN_ISAPRE_UF ?? trabajador.PLAN_UF ?? trabajador.planIsapre ?? 0) || 0;
        const valorPlanPesos = hasValidUf ? Math.round(planUF * param.uf) : 0;
        descSalud = Math.max(valorPlanPesos, minimoLegalSalud);
        adicionalIsapre = Math.max(0, descSalud - minimoLegalSalud);
    }
    const saludRebajableTributable = Math.min(descSalud, minimoLegalSalud);

    // Seguro de Cesantía (AFC trabajador: 0.6% indefinido para ACTIVO; 0% plazo fijo / obra-faena / pensionados)
    let descCesantia = 0;
    const tipoContrato = String(trabajador.TIPO_CONTRATO || '').toUpperCase().trim();
    const esPensionado = tipoTrabajador === 'PENSIONADO_COTIZA' || tipoTrabajador === 'PENSIONADO_NO_COTIZA';
    if (!esPensionado && tipoContrato === 'INDEFINIDO') {
        descCesantia = Math.round(baseCalculoCesantia * (param.cesantia_indefinido / 100));
    }

    // 6. Impuesto Único de Segunda Categoría (solo rebaja salud legal hasta 7% topeado; haberes no imponibles exentos)
    const baseTributable = Math.max(0, totalImponible - descAFP - saludRebajableTributable - descCesantia);
    const impuestoUnico = calcularImpuestoUnicoDinamico(baseTributable, param.utm, param.tabla_impuesto);

    // 7. Líquido a Pago (descuenta descSalud efectivo completo incluyendo adicional Isapre)
    const totalDescuentos = descAFP + descSalud + descCesantia + impuestoUnico + anticipos;
    const liquidoPago = totalHaberes - totalDescuentos;

    // Generar el Snapshot de Parámetros Usados
    const parametrosUsados = {
        uf: param.uf,
        utm: param.utm,
        ufSinTopeFallback: !hasValidUf,
        sueldoMinimoUsado: param.sueldo_minimo,
        jornada,
        horasMensualesUsadas: horasMensuales,
        tipoGratificacion,
        tipoTrabajador,
        movilizacion,
        colacion,
        tasaAfpAplicada: tipoTrabajador === 'PENSIONADO_NO_COTIZA' ? 0 : tasaAFP * 100,
        nombreAfpAplicada: nombreAFPKey || 'Desconocida',
        tasaSaludMinima: param.tasa_salud,
        saludRebajableTributable,
        adicionalIsapre,
        tasaCesantiaAplicada: (!esPensionado && tipoContrato === 'INDEFINIDO') ? param.cesantia_indefinido : 0,
        topeImponibleUsado: param.tope_afp_uf,
        topeCesantiaUsado: param.tope_seg_cesantia_uf,
        cargasFamiliares,
        asignacionFamiliar,
        baseTributable,
        impuestoUnico
    };

    return {
        rut_trabajador: trabajador.RUT_TRABAJADOR,
        dias_trabajados: diasTrabajados,
        sueldo_base_prop: sueldoBaseProporcional,
        monto_horas_extras: montoHorasExtras,
        gratificacion,
        bonos,
        total_imponible: totalImponible,
        cargas_familiares: cargasFamiliares,
        asignacion_familiar: asignacionFamiliar,
        movilizacion,
        colacion,
        haberes_no_imponibles: haberesNoImponibles,
        total_haberes: totalHaberes,
        desc_afp: descAFP,
        desc_salud: descSalud,
        salud_legal_rebajable: saludRebajableTributable,
        adicional_isapre: adicionalIsapre,
        desc_cesantia: descCesantia,
        base_tributable: baseTributable,
        impuesto_unico: impuestoUnico,
        anticipos,
        liquido_pago: liquidoPago,
        parametrosUsados: JSON.stringify(parametrosUsados)
    };
}

// Cálculo de Impuesto Único usando la fuente única Art. 43 LIR (con fallback determinista)
function calcularImpuestoUnicoDinamico(baseTributable, utm, tabla) {
    return taxParameters.calculateImpuestoUnico(baseTributable, utm, tabla);
}

module.exports = { procesarNomina, calcularLiquidacion, calcularImpuestoUnicoDinamico };

