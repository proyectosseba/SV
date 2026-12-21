/**
 * Motor Tributario - Módulo de Impuestos
 * Determina el régimen, genera calendarios y calcula F29.
 */

// 1. DETERMINAR RÉGIMEN TRIBUTARIO Y CALENDARIO
function procesarOnboardingTributario(respuestas) {
    const { estructura, afectoIva, ventas, trabajadores } = respuestas;
    
    let regimen = "Pro Pyme General (14 D3)"; // Por defecto
    let tasaPPM = 0.0025; // 0.25% tasa por defecto inicio Pyme
    
    // Reglas simples de inferencia
    if (ventas === "GRANDE") {
        regimen = "Régimen Semi Integrado (14 A)";
        tasaPPM = 0.01; // 1% estimado para grandes
    } else if (estructura === "PERSONA_NATURAL") {
        regimen = "Pro Pyme Transparente (14 D8)";
        tasaPPM = 0.002; // 0.2%
    }
    
    if (afectoIva === "NO") {
        tasaPPM = 0; // Exentos suelen tener otro tratamiento (boletas honorarios) o tasa diferente. Simplificado a 0 para F29.
    }

    // Armar Calendario Tributario
    const calendario = [];
    
    if (afectoIva === "SI") {
        calendario.push({
            obligacion: "Declaración F29 (IVA/PPM)",
            vencimiento: "Día 20 de cada mes",
            frecuencia: "Mensual",
            estado: "Pendiente"
        });
    }

    if (trabajadores === "SI") {
        calendario.push({
            obligacion: "Pago Cotizaciones (PreviRed)",
            vencimiento: "Día 13 de cada mes",
            frecuencia: "Mensual",
            estado: "Pendiente"
        });
    }

    calendario.push({
        obligacion: "Declaración de Renta (F22)",
        vencimiento: "Abril",
        frecuencia: "Anual",
        estado: "Pendiente"
    });

    return {
        regimen,
        tasaPPM,
        afectoIva,
        tieneTrabajadores: trabajadores,
        calendario
    };
}

// 2. CALCULAR F29 (IVA Y PPM)
function calcularF29(ventasNetas, comprasNetas, tasaPPM, remanenteAnterior) {
    const ventas = Number(ventasNetas) || 0;
    const compras = Number(comprasNetas) || 0;
    const remanente = Number(remanenteAnterior) || 0;
    const ppmTasa = Number(tasaPPM) || 0;

    const ivaDebito = Math.round(ventas * 0.19);
    const ivaCredito = Math.round(compras * 0.19);
    const ppm = Math.round(ventas * ppmTasa);

    let ivaPagar = ivaDebito - ivaCredito - remanente;
    let nuevoRemanente = 0;

    if (ivaPagar < 0) {
        nuevoRemanente = Math.abs(ivaPagar);
        ivaPagar = 0;
    }

    const totalAPagar = ivaPagar + ppm;

    return {
        ventasNetas: ventas,
        comprasNetas: compras,
        ivaDebito,
        ivaCredito,
        remanenteUsado: remanente,
        nuevoRemanente,
        ppm,
        ivaPagar,
        totalAPagar
    };
}

module.exports = {
    procesarOnboardingTributario,
    calcularF29
};
