/**
 * Módulo de Cálculo de Remuneraciones
 * Contiene la lógica matemática para generar las liquidaciones.
 */

// Función principal que orquesta el cálculo para una lista de trabajadores
function procesarNomina(trabajadores, variables, parametrosLegales, indicadores) {
    const liquidaciones = [];

    // Parsear parámetros unificados
    const param = {
        uf: Number(indicadores?.uf || 0),
        utm: Number(indicadores?.utm || 0),
        sueldo_minimo: 500000, // Fijo por ahora, podría moverse a param legal
        tope_afp_uf: Number(parametrosLegales?.topeImponibleUF || 84.3),
        tope_seg_cesantia_uf: Number(parametrosLegales?.topeImponibleUF ? parametrosLegales.topeImponibleUF * 1.5 : 126.6), // Estimación si no viene (usualmente 1.5x)
        afp_rates: parametrosLegales?.tasasAFP || {},
        tasa_salud: Number(parametrosLegales?.tasaSalud || 7),
        cesantia_indefinido: Number(parametrosLegales?.tasaCesantiaIndefinido || 0.6),
        cesantia_fijo: Number(parametrosLegales?.tasaCesantiaPlazoFijo || 3), // Empleador usualmente, trabajador 0
        tabla_impuesto: parametrosLegales?.tablaImpuestoUnico || []
    };

    trabajadores.forEach(trabajador => {
        // Buscar las variables del mes para este trabajador
        const variableMes = variables.find(v => v.RUT_TRABAJADOR === trabajador.RUT_TRABAJADOR) || {
            DIAS_AUSENTES: 0,
            HORAS_EXTRAS: 0,
            BONOS: 0,
            ANTICIPOS: 0
        };

        const calculo = calcularLiquidacion(trabajador, variableMes, param);
        liquidaciones.push(calculo);
    });

    return liquidaciones;
}

function calcularLiquidacion(trabajador, variable, param) {
    const sueldoBase = Number(trabajador.SUELDO_BASE) || 0;
    const diasAusentes = Number(variable.DIAS_AUSENTES) || 0;
    const horasExtras = Number(variable.HORAS_EXTRAS) || 0;
    const bonos = Number(variable.BONOS) || 0;
    const anticipos = Number(variable.ANTICIPOS) || 0;

    // 1. Sueldo Base Proporcional (30 días mes comercial)
    const diasTrabajados = 30 - diasAusentes;
    const sueldoBaseProporcional = Math.round((sueldoBase / 30) * diasTrabajados);

    // 2. Horas Extras (Recargo 50%)
    const factorHoraExtra = (sueldoBase / 30) * 28 / 180 * 1.5;
    const montoHorasExtras = Math.round(factorHoraExtra * horasExtras);

    // 3. Gratificación Legal (25% con tope de 4.75 Ingresos Mínimos Mensuales)
    const topeGratificacionAnual = 4.75 * param.sueldo_minimo;
    const topeGratificacionMensual = Math.round(topeGratificacionAnual / 12);
    let gratificacion = Math.round((sueldoBaseProporcional + montoHorasExtras + bonos) * 0.25);
    if (gratificacion > topeGratificacionMensual) {
        gratificacion = topeGratificacionMensual;
    }

    // 4. Total Imponible
    const totalImponible = sueldoBaseProporcional + montoHorasExtras + bonos + gratificacion;

    // Topes Imponibles
    const topeImponibleAFP = Math.round(param.tope_afp_uf * param.uf);
    const topeImponibleCesantia = Math.round(param.tope_seg_cesantia_uf * param.uf);
    const baseCalculoAFP = Math.min(totalImponible, topeImponibleAFP);
    const baseCalculoCesantia = Math.min(totalImponible, topeImponibleCesantia);

    // 5. Descuentos Legales (Previsión y Salud)
    
    // AFP
    // Limpiamos el nombre de la AFP que viene del Excel/DB para asegurar que cruza
    let nombreAFPInput = (trabajador.AFP || '').trim();
    // Mapa simple para normalizar
    let nombreAFPKey = Object.keys(param.afp_rates).find(k => nombreAFPInput.toUpperCase().includes(k.toUpperCase()));
    
    const tasaAFP = nombreAFPKey ? param.afp_rates[nombreAFPKey] / 100 : 0.10; // 10% por defecto si no encuentra
    const descAFP = Math.round(baseCalculoAFP * tasaAFP);

    // Salud
    let descSalud = 0;
    const sistSalud = String(trabajador.SALUD).toUpperCase().trim();
    const minimaTasaSalud = param.tasa_salud / 100;

    if (sistSalud === 'FONASA') {
        descSalud = Math.round(baseCalculoAFP * minimaTasaSalud);
    } else { // ISAPRE
        const planUF = Number(trabajador.PLAN_UF) || 0;
        const valorPlanPesos = Math.round(planUF * param.uf);
        const minimoLegal = Math.round(baseCalculoAFP * minimaTasaSalud);
        // Descuenta el plan en pesos, pero al menos el % legal
        descSalud = Math.max(valorPlanPesos, minimoLegal);
    }

    // Seguro de Cesantía
    let descCesantia = 0;
    const tipoContrato = String(trabajador.TIPO_CONTRATO).toUpperCase().trim();
    if (tipoContrato === 'INDEFINIDO') {
        descCesantia = Math.round(baseCalculoCesantia * (param.cesantia_indefinido / 100));
    }

    // 6. Impuesto Único de Segunda Categoría
    const baseTributable = totalImponible - descAFP - descSalud - descCesantia;
    const impuestoUnico = calcularImpuestoUnicoDinamico(baseTributable, param.utm, param.tabla_impuesto);

    // 7. Líquido a Pago
    const totalDescuentos = descAFP + descSalud + descCesantia + impuestoUnico + anticipos;
    const liquidoPago = totalImponible - totalDescuentos;

    // Generar el Snapshot de Parámetros Usados
    const parametrosUsados = {
        uf: param.uf,
        utm: param.utm,
        tasaAfpAplicada: tasaAFP * 100, // en %
        nombreAfpAplicada: nombreAFPKey || 'Desconocida',
        tasaSaludMinima: param.tasa_salud,
        tasaCesantiaAplicada: tipoContrato === 'INDEFINIDO' ? param.cesantia_indefinido : 0,
        topeImponibleUsado: param.tope_afp_uf,
        baseTributable: baseTributable,
        impuestoUnico: impuestoUnico
    };

    return {
        rut_trabajador: trabajador.RUT_TRABAJADOR,
        dias_trabajados: diasTrabajados,
        sueldo_base_prop: sueldoBaseProporcional,
        monto_horas_extras: montoHorasExtras,
        gratificacion: gratificacion,
        bonos: bonos,
        total_imponible: totalImponible,
        desc_afp: descAFP,
        desc_salud: descSalud,
        desc_cesantia: descCesantia,
        impuesto_unico: impuestoUnico,
        anticipos: anticipos,
        liquido_pago: liquidoPago,
        parametrosUsados: JSON.stringify(parametrosUsados) // Stringified para Google Sheets (temporalmente)
    };
}

// Cálculo de Impuesto Único usando la tabla dinámica guardada en Firestore
function calcularImpuestoUnicoDinamico(baseTributable, utm, tabla) {
    if (!tabla || tabla.length === 0) return 0; // Fallback
    
    // Base en UTM
    const baseUTM = baseTributable / utm;
    let impuestoFinal = 0;

    for (let tramo of tabla) {
        // Encontrar el tramo correcto (hastaUTM = 99999 si es 'en adelante')
        const hasta = tramo.hastaUTM || 99999;
        if (baseUTM > tramo.desdeUTM && baseUTM <= hasta) {
            impuestoFinal = (baseTributable * tramo.factor) - (tramo.rebajaUTM * utm);
            break;
        }
    }
    
    return impuestoFinal > 0 ? Math.round(impuestoFinal) : 0;
}

module.exports = { procesarNomina };

