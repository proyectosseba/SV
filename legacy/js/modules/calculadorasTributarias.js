/**
 * @module calculadorasTributarias
 * @description Lógica pura y compartida de calculadoras tributarias/laborales y guías educativas
 * en español de Chile para SV Contabilidades (pesos enteros CLP, sin dependencias DOM).
 */

export const TASA_HONORARIOS_2027 = 0.16; // 16% legal 2027 (Ley 21.133)
export const TASA_IVA = 0.19;
export const IMM_REF_2027 = 530000;
export const TOPE_GASTO_PRESUNTO_HONORARIOS = 11800000; // ~15 UTA referencial

export const TABLA_IGC_REF = [
    { desde: 0, hasta: 11265804.00, factor: 0.00, rebaja: 0.00 },
    { desde: 11265804.01, hasta: 25035120.00, factor: 0.04, rebaja: 450632.16 },
    { desde: 25035120.01, hasta: 41725200.00, factor: 0.08, rebaja: 1452036.96 },
    { desde: 41725200.01, hasta: 58415280.00, factor: 0.135, rebaja: 3746922.96 },
    { desde: 58415280.01, hasta: 75105360.00, factor: 0.23, rebaja: 9296374.56 },
    { desde: 75105360.01, hasta: 100140480.00, factor: 0.304, rebaja: 14854171.20 },
    { desde: 100140480.01, hasta: 258696240.00, factor: 0.35, rebaja: 19460633.28 },
    { desde: 258696240.01, hasta: Infinity, factor: 0.40, rebaja: 32395445.28 }
];

export function formatClp(value) {
    const num = Math.round(Number(value) || 0);
    return `$${num.toLocaleString('es-CL')}`;
}

export function calcHonorariosFromBruto(brutoInput, tasa = TASA_HONORARIOS_2027) {
    const bruto = Math.max(0, Math.round(Number(brutoInput) || 0));
    if (bruto <= 0) return { bruto: 0, retencion: 0, liquido: 0, tasa };
    const retencion = Math.round(bruto * tasa);
    const liquido = bruto - retencion;
    return { bruto, retencion, liquido, tasa };
}

export function calcHonorariosFromLiquido(liquidoInput, tasa = TASA_HONORARIOS_2027) {
    const liquido = Math.max(0, Math.round(Number(liquidoInput) || 0));
    if (liquido <= 0) return { bruto: 0, retencion: 0, liquido: 0, tasa };
    const bruto = Math.round(liquido / (1 - tasa));
    const retencion = bruto - liquido;
    return { bruto, retencion, liquido, tasa };
}

export function calcIvaFromNeto(netoInput, tasa = TASA_IVA) {
    const neto = Math.max(0, Math.round(Number(netoInput) || 0));
    if (neto <= 0) return { neto: 0, iva: 0, bruto: 0, tasa };
    const iva = Math.round(neto * tasa);
    const bruto = neto + iva;
    return { neto, iva, bruto, tasa };
}

export function calcIvaFromBruto(brutoInput, tasa = TASA_IVA) {
    const bruto = Math.max(0, Math.round(Number(brutoInput) || 0));
    if (bruto <= 0) return { neto: 0, iva: 0, bruto: 0, tasa };
    const neto = Math.round(bruto / (1 + tasa));
    const iva = bruto - neto;
    return { neto, iva, bruto, tasa };
}

export function resolveDefaultPpmRate(regimenRaw) {
    const norm = String(regimenRaw || '').toUpperCase();
    if (norm.includes('TRANSPARENTE') || norm.includes('14D8') || norm.includes('14 D N° 8') || norm.includes('14 D N°8')) {
        return 0.002;
    }
    if (norm.includes('14A') || norm.includes('14 A') || norm.includes('SEMI') || norm.includes('REGIMEN_GENERAL')) {
        return 0.01;
    }
    if (norm.includes('HONORARIO') || norm.includes('SEGUNDA') || norm.includes('2')) {
        return 0;
    }
    return 0.0025;
}

export function calcF29Simulado({
    ventasNetas = 0,
    comprasNetas = 0,
    remanenteAnterior = 0,
    tasaPpm = 0.0025,
    retenciones = 0
} = {}) {
    const ventas = Math.max(0, Math.round(Number(ventasNetas) || 0));
    const compras = Math.max(0, Math.round(Number(comprasNetas) || 0));
    const remanenteAnt = Math.max(0, Math.round(Number(remanenteAnterior) || 0));
    const ret = Math.max(0, Math.round(Number(retenciones) || 0));
    const ppmRate = Number.isFinite(Number(tasaPpm)) && Number(tasaPpm) >= 0 ? Number(tasaPpm) : 0.0025;

    const debito = Math.round(ventas * TASA_IVA);
    const creditoMes = Math.round(compras * TASA_IVA);
    const creditoTotal = creditoMes + remanenteAnt;
    const ivaNeto = debito - creditoTotal;
    const ivaPagar = ivaNeto > 0 ? ivaNeto : 0;
    const remanenteSiguiente = ivaNeto < 0 ? Math.abs(ivaNeto) : 0;
    const ppm = Math.round(ventas * ppmRate);
    const totalF29 = ivaPagar + ppm + ret;

    return {
        ventasNetas: ventas,
        comprasNetas: compras,
        debito,
        creditoMes,
        creditoTotal,
        ivaPagar,
        remanenteSiguiente,
        tasaPpm: ppmRate,
        ppm,
        retenciones: ret,
        totalF29
    };
}

export function calcCostoTrabajador({
    sueldoBase = 0,
    tipoContrato = 'indefinido',
    incluyeGratificacion = true
} = {}) {
    const base = Math.max(0, Math.round(Number(sueldoBase) || 0));
    if (base <= 0) {
        return {
            sueldoBase: 0,
            gratificacion: 0,
            totalImponible: 0,
            sis: 0,
            afcEmpleador: 0,
            mutual: 0,
            aportesEmpleador: 0,
            costoTotalEmpleador: 0,
            afpTrabajador: 0,
            saludTrabajador: 0,
            afcTrabajador: 0,
            liquidoEstimado: 0
        };
    }

    const topeGratMensual = Math.round((4.75 * IMM_REF_2027) / 12);
    const gratificacion = incluyeGratificacion ? Math.min(Math.round(base * 0.25), topeGratMensual) : 0;
    const totalImponible = base + gratificacion;

    const tasaAfcEmp = tipoContrato === 'plazo_fijo' ? 0.03 : 0.024;
    const sis = Math.round(totalImponible * 0.0149);
    const afcEmpleador = Math.round(totalImponible * tasaAfcEmp);
    const mutual = Math.round(totalImponible * 0.0095);
    const aportesEmpleador = sis + afcEmpleador + mutual;
    const costoTotalEmpleador = totalImponible + aportesEmpleador;

    const afpTrabajador = Math.round(totalImponible * 0.1144);
    const saludTrabajador = Math.round(totalImponible * 0.07);
    const afcTrabajador = tipoContrato === 'plazo_fijo' ? 0 : Math.round(totalImponible * 0.006);
    const liquidoEstimado = Math.max(0, totalImponible - afpTrabajador - saludTrabajador - afcTrabajador);

    return {
        sueldoBase: base,
        gratificacion,
        totalImponible,
        sis,
        afcEmpleador,
        mutual,
        aportesEmpleador,
        costoTotalEmpleador,
        afpTrabajador,
        saludTrabajador,
        afcTrabajador,
        liquidoEstimado
    };
}

export function calcRentaHonorarios({ honorariosAnuales = 0, retencionesAnuales = 0 } = {}) {
    const honorarios = Math.max(0, Math.round(Number(honorariosAnuales) || 0));
    const retenciones = Math.max(0, Math.round(Number(retencionesAnuales) || 0));
    if (honorarios <= 0) {
        return {
            honorariosAnuales: 0,
            gastoPresunto: 0,
            baseImponible: 0,
            impuestoDeterminado: 0,
            retencionesAnuales: retenciones,
            saldo: retenciones,
            resultadoTipo: retenciones > 0 ? 'devolucion' : 'neutro'
        };
    }

    const gastoPresunto = Math.min(Math.round(honorarios * 0.30), TOPE_GASTO_PRESUNTO_HONORARIOS);
    const baseImponible = Math.max(0, honorarios - gastoPresunto);
    const tramo = TABLA_IGC_REF.find(t => baseImponible >= t.desde && baseImponible <= t.hasta) || TABLA_IGC_REF[TABLA_IGC_REF.length - 1];
    const impuestoDeterminado = Math.max(0, Math.round((baseImponible * tramo.factor) - tramo.rebaja));
    const saldo = retenciones - impuestoDeterminado;
    const resultadoTipo = saldo > 0 ? 'devolucion' : (saldo < 0 ? 'pago' : 'neutro');

    return {
        honorariosAnuales: honorarios,
        gastoPresunto,
        baseImponible,
        impuestoDeterminado,
        retencionesAnuales: retenciones,
        saldo,
        resultadoTipo
    };
}

export function classifyClientRegime(regimenRaw) {
    const norm = String(regimenRaw || '').toUpperCase();
    if (norm.includes('HONORARIO') || norm.includes('SEGUNDA') || norm.includes('2ª') || norm.includes('2A')) {
        return 'HONORARIOS';
    }
    if (norm.includes('TRANSPARENTE') || norm.includes('14D8') || norm.includes('14 D N° 8') || norm.includes('14 D N°8') || norm.includes('14 D8')) {
        return 'PRO_PYME_TRANSPARENTE';
    }
    if (norm.includes('14A') || norm.includes('14 A') || norm.includes('SEMI') || norm.includes('GENERAL')) {
        if (!norm.includes('PRO')) return 'REGIMEN_GENERAL_14A';
    }
    return 'PRO_PYME_GENERAL';
}

export function getRegimenEducativo(regimenRaw) {
    const codigo = classifyClientRegime(regimenRaw);
    const map = {
        HONORARIOS: {
            codigo: 'HONORARIOS',
            titulo: 'Segunda Categoría (Boletas de Honorarios)',
            resumenSimple: 'Tributas como persona independiente con tus boletas electrónicas. No pagas IVA mensual ni llevas contabilidad completa: tus retenciones del 16% (2027) se descuentan de tu impuesto anual en abril.',
            claves: [
                'Cada boleta retiene 16% (2027) a cuenta de tu Operación Renta y cotizaciones.',
                'Puedes rebajar automáticamente un 30% de gasto presunto (tope 15 UTA).',
                'Mantén tus boletas emitidas y cobros bancarios ordenados para proyectar tu devolución.'
            ]
        },
        PRO_PYME_TRANSPARENTE: {
            codigo: 'PRO_PYME_TRANSPARENTE',
            titulo: 'Pro Pyme Transparente (Art. 14 D N° 8)',
            resumenSimple: 'Tu empresa queda exenta de Impuesto de Primera Categoría (0%): las utilidades determinadas por flujo de caja pasan directamente a los socios (personas naturales) mediante DJ 1947.',
            claves: [
                'La empresa paga IVA mensual (si es afecta) y PPM reducido desde 0,2%.',
                'No paga impuesto corporativo; tributan los socios en su Global Complementario.',
                'Se trabaja en base a ingresos percibidos y egresos pagados.'
            ]
        },
        REGIMEN_GENERAL_14A: {
            codigo: 'REGIMEN_GENERAL_14A',
            titulo: 'Régimen General Semi-Integrado (Art. 14 A)',
            resumenSimple: 'Contabilidad completa en base devengada con tasa corporativa del 27% (crédito parcial 65% para socios), Corrección Monetaria (Art. 41) y control de Registros de Rentas Empresariales (RRE).',
            claves: [
                'Requiere Balance General, Capital Propio Tributario (CPT) y RRE (RAI/DDAN/REX/SAC).',
                'Declara F29 mensual (IVA + PPM) y Declaración Jurada 1948 en marzo.',
                'Permite operar con socios personas jurídicas y facturación sobre 75.000 UF.'
            ]
        },
        PRO_PYME_GENERAL: {
            codigo: 'PRO_PYME_GENERAL',
            titulo: 'Pro Pyme General (Art. 14 D N° 3)',
            resumenSimple: 'Régimen diseñado para Pymes en Chile: tributas sobre la utilidad real de tu flujo de caja (ingresos cobrados menos gastos pagados) con tasa reducida y PPM desde 0,25%.',
            claves: [
                'Declaras F29 cada mes (IVA Débito menos IVA Crédito + PPM).',
                'En abril presentas tu Operación Renta (F22) descontando el PPM pagado en el año.',
                'Separar gastos del negocio de gastos personales evita multas por gastos rechazados.'
            ]
        }
    };
    return map[codigo];
}

export function getGuiasEducativas(regimenRaw) {
    const codigo = classifyClientRegime(regimenRaw);
    const isHonorarios = codigo === 'HONORARIOS';

    return [
        {
            id: 'calendario',
            icono: 'fa-calendar-check',
            color: '#a855f7',
            titulo: 'Calendario mensual clave',
            tiempo: '1 min',
            resumen: isHonorarios
                ? 'Aunque no pagues IVA, revisa tus boletas emitidas antes del cierre de mes y verifica tus pagos provisionales (si emites sin retención) hasta el día 12 o 20 en el SII.'
                : 'Tres fechas mandan tu mes: día 10 (cotizaciones Previred), día 12 o 20 (declaración y pago F29 en el SII) y últimos días del mes (novedades de remuneraciones y respaldo de cartola).'
        },
        {
            id: 'gastos_sii',
            icono: 'fa-receipt',
            color: '#0284c7',
            titulo: 'Qué gastos acepta y rechaza el SII',
            tiempo: '1 min',
            resumen: 'Para que una factura sirva como gasto y crédito IVA debe ser necesaria para producir la renta de tu giro (insumos, arriendo comercial, software, fletes). Compras personales (supermercado familiar, ropa particular o vacaciones) son Gastos Rechazados (Art. 21) y generan multas.'
        },
        {
            id: 'leer_f29',
            icono: 'fa-file-invoice-dollar',
            color: '#d97706',
            titulo: 'Cómo leer tu F29 en 30 segundos',
            tiempo: '1 min',
            resumen: 'Tu F29 suma dos cosas: (1) IVA a pagar = IVA de tus ventas (Débito) menos IVA de tus compras (Crédito); si compraste más de lo que vendiste, te queda Remanente a favor para el mes siguiente. (2) PPM = un ahorro mensual obligatorio a cuenta de tu impuesto anual de abril.'
        },
        {
            id: 'banco_vs_ganancia',
            icono: 'fa-scale-balanced',
            color: '#059669',
            titulo: 'Por qué saldo en el banco ≠ ganancia libre',
            tiempo: '1 min',
            resumen: 'La plata que ves en tu cuenta corriente incluye dineros que no son tuyos: el 19% de IVA que cobraste a tus clientes (que va al SII en el F29) y las cotizaciones previsionales retenidas a trabajadores (que van a Previred). Conciliar tu cartola te muestra tu caja real.'
        },
        {
            id: 'operacion_renta',
            icono: 'fa-landmark',
            color: '#e11d48',
            titulo: 'Operación Renta sin sorpresas en abril',
            tiempo: '1 min',
            resumen: isHonorarios
                ? 'En abril el SII suma todas tus boletas del año, rebaja el 30% de gasto presunto y aplica la tabla de Impuesto Global Complementario. Si tus retenciones del 16% superan el impuesto y cotizaciones, recibes devolución.'
                : 'En marzo se envían las Declaraciones Juradas (como sueldos, honorarios y DJ 1947/1948 según tu régimen) y en abril el Formulario 22. Mantener documentos y cartolas al día cada mes evita rectificatorias y multas.'
        }
    ];
}
