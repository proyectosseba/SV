/**
 * @module previredExporter
 * @description Generador de archivo plano oficial Previred (105 campos delimitados por `;`)
 *              para declaración y pago mensual de cotizaciones previsionales en Chile.
 *
 * Referencia normativa: Diseño de Registro de 105 Campos de Previred (Remuneraciones del Mes).
 * Todos los montos se exportan en pesos chilenos enteros (CLP) sin puntos ni decimales.
 */
'use strict';

const PREVIRED_FIELD_COUNT = 105;

const AFP_CODES = Object.freeze({
    CAPITAL: '33',
    CUPRUM: '03',
    HABITAT: '05',
    PLANVITAL: '29',
    PROVIDA: '08',
    MODELO: '34',
    UNO: '35'
});

const SALUD_CODES = Object.freeze({
    FONASA: '07',
    BANMEDICA: '01',
    CONSALUD: '02',
    VIDATRES: '03',
    'VIDA TRES': '03',
    COLMENA: '04',
    CRUZBLANCA: '05',
    'CRUZ BLANCA': '05',
    MASVIDA: '10',
    'NUEVA MASVIDA': '10',
    ESENCIAL: '28'
});

function normalizeText(value, maxLen = 30) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[;\r\n\t]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toUpperCase()
        .slice(0, maxLen);
}

function toIntCLP(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n);
}

function splitRut(rutRaw) {
    const cleaned = String(rutRaw || '').replace(/[.\s]/g, '').toUpperCase();
    if (!cleaned) return { num: '', dv: '' };
    if (cleaned.includes('-')) {
        const [num, dv] = cleaned.split('-');
        return { num: (num || '').replace(/[^0-9]/g, ''), dv: (dv || '').replace(/[^0-9K]/g, '').slice(0, 1) };
    }
    const digits = cleaned.replace(/[^0-9K]/g, '');
    if (digits.length < 2) return { num: digits, dv: '' };
    return { num: digits.slice(0, -1), dv: digits.slice(-1) };
}

function formatPreviredPeriodo(periodo) {
    const m = String(periodo || '').trim().match(/^(\d{4})-(\d{2})$/);
    if (!m) return '';
    return `${m[2]}${m[1]}`; // MMYYYY
}

function resolveAfpCode(afpName, tipoTrabajador) {
    if (String(tipoTrabajador || '').toUpperCase() === 'PENSIONADO_NO_COTIZA') return '00';
    const key = normalizeText(afpName, 40).replace(/^AFP\s+/, '').trim();
    return AFP_CODES[key] || '00';
}

function resolveSaludCode(saludName) {
    const key = normalizeText(saludName, 40).replace(/^ISAPRE\s+/, '').trim();
    if (!key || key.includes('FONASA')) return SALUD_CODES.FONASA;
    return SALUD_CODES[key] || SALUD_CODES.FONASA;
}

function resolveTipoTrabajadorCode(tipoRaw) {
    const t = String(tipoRaw || '').trim().toUpperCase();
    if (t === 'PENSIONADO_COTIZA') return '1';
    if (t === 'PENSIONADO_NO_COTIZA') return '2';
    if (t === 'ACTIVO_MAYOR_65') return '3';
    return '0';
}

function buildPreviredRow({ liquidacion = {}, trabajador = {}, periodo = '' } = {}) {
    const fields = new Array(PREVIRED_FIELD_COUNT).fill('');
    let calcMeta = {};
    try {
        calcMeta = typeof liquidacion.parametrosUsados === 'string'
            ? JSON.parse(liquidacion.parametrosUsados)
            : (liquidacion.parametrosUsados && typeof liquidacion.parametrosUsados === 'object' ? liquidacion.parametrosUsados : {});
    } catch (_) {
        calcMeta = {};
    }

    const { num: rutNum, dv: rutDv } = splitRut(liquidacion.rut_trabajador || trabajador.RUT_TRABAJADOR || trabajador.id);
    const periodoMMYYYY = formatPreviredPeriodo(periodo);
    const tipoTrab = calcMeta.tipoTrabajador || trabajador.TIPO_TRABAJADOR || 'ACTIVO';
    const tipoContrato = String(trabajador.TIPO_CONTRATO || trabajador.tipoContrato || 'INDEFINIDO').toUpperCase();
    const sexoRaw = String(trabajador.SEXO || trabajador.sexo || 'M').trim().toUpperCase();
    const sexo = sexoRaw.startsWith('F') ? 'F' : 'M';
    const diasTrabajados = Math.min(30, Math.max(0, Math.round(Number(liquidacion.dias_trabajados ?? 30) || 0)));

    const afpName = calcMeta.nombreAfpAplicada || trabajador.AFP || trabajador.afp || '';
    const saludName = trabajador.SALUD || trabajador.SISTEMA_SALUD || trabajador.sistemaSalud || 'FONASA';
    const afpCode = resolveAfpCode(afpName, tipoTrab);
    const saludCode = resolveSaludCode(saludName);
    const esIsapre = saludCode !== SALUD_CODES.FONASA;

    const rentaImponible = toIntCLP(liquidacion.total_imponible);
    const descAfp = toIntCLP(liquidacion.desc_afp);
    const descSaludTotal = toIntCLP(liquidacion.desc_salud);
    const adicionalIsapre = toIntCLP(liquidacion.adicional_isapre);
    const saludLegal = esIsapre
        ? Math.max(0, toIntCLP(liquidacion.salud_legal_rebajable) || (descSaludTotal - adicionalIsapre))
        : descSaludTotal;
    const descCesantiaTrab = toIntCLP(liquidacion.desc_cesantia);
    const tasaAfcEmpleador = tipoTrab === 'PENSIONADO_NO_COTIZA' || tipoTrab === 'PENSIONADO_COTIZA'
        ? 0
        : (tipoContrato === 'PLAZO_FIJO' ? 0.03 : 0.024);
    const aporteAfcEmpleador = toIntCLP(rentaImponible * tasaAfcEmpleador);
    const cargas = toIntCLP(liquidacion.cargas_familiares ?? trabajador.CARGAS_FAMILIARES ?? 0);
    const asigFam = toIntCLP(liquidacion.asignacion_familiar);

    // 1..15 Identificación y período
    fields[0] = rutNum;                                                       // 1. RUT Trabajador
    fields[1] = rutDv;                                                        // 2. DV Trabajador
    fields[2] = normalizeText(trabajador.APELLIDO_PATERNO || trabajador.apellidoPaterno || '', 30); // 3. Apellido Paterno
    fields[3] = normalizeText(trabajador.APELLIDO_MATERNO || trabajador.apellidoMaterno || '', 30); // 4. Apellido Materno
    fields[4] = normalizeText(trabajador.NOMBRES || trabajador.nombres || '', 30);                  // 5. Nombres
    fields[5] = sexo;                                                         // 6. Sexo (M/F)
    fields[6] = String(trabajador.NACIONALIDAD || '').toUpperCase().startsWith('EXT') ? '1' : '0';  // 7. Nacionalidad
    fields[7] = '01';                                                         // 8. Tipo Pago (01 Remuneraciones)
    fields[8] = periodoMMYYYY;                                                // 9. Período Desde (MMYYYY)
    fields[9] = periodoMMYYYY;                                                // 10. Período Hasta (MMYYYY)
    fields[10] = afpCode === '00' ? 'SIP' : 'AFP';                            // 11. Régimen Previsional
    fields[11] = resolveTipoTrabajadorCode(tipoTrab);                         // 12. Tipo Trabajador
    fields[12] = String(diasTrabajados);                                      // 13. Días Trabajados
    fields[13] = '00';                                                        // 14. Tipo de Línea (Principal)
    fields[14] = '0';                                                         // 15. Código Movimiento Personal

    // 18..22 Asignación Familiar
    fields[17] = asigFam > 0 ? 'A' : 'D';                                     // 18. Tramo Asignación Familiar
    fields[18] = String(cargas);                                              // 19. N° Cargas Simples
    fields[19] = '0';                                                         // 20. N° Cargas Maternales
    fields[20] = '0';                                                         // 21. N° Cargas Inválidas
    fields[21] = String(asigFam);                                             // 22. Asignación Familiar ($)

    // 27..30 AFP
    fields[26] = afpCode;                                                     // 27. Código AFP
    fields[27] = String(afpCode === '00' ? 0 : rentaImponible);               // 28. Renta Imponible AFP
    fields[28] = String(descAfp);                                             // 29. Cotización Obligatoria AFP
    fields[29] = '0';                                                         // 30. Cotización SIS (empleador)

    // 52..58 Salud (FONASA / ISAPRE)
    fields[51] = saludCode;                                                   // 52. Código Institución Salud
    fields[53] = String(rentaImponible);                                      // 54. Renta Imponible Salud
    fields[54] = esIsapre ? '1' : '0';                                        // 55. Moneda Plan Pactado (1=Pesos)
    fields[56] = String(saludLegal);                                          // 57. Cotización Obligatoria Salud (7%)
    fields[57] = String(esIsapre ? adicionalIsapre : 0);                      // 58. Cotización Adicional Voluntaria

    // 89..91 Seguro de Cesantía (AFC)
    fields[88] = String(rentaImponible);                                      // 89. Renta Imponible AFC
    fields[89] = String(descCesantiaTrab);                                    // 90. Aporte Trabajador AFC
    fields[90] = String(aporteAfcEmpleador);                                  // 91. Aporte Empleador AFC

    return fields;
}

function buildPreviredFile(records, { periodo = '' } = {}) {
    if (!Array.isArray(records) || records.length === 0) {
        return { content: '', rowCount: 0, fieldCount: PREVIRED_FIELD_COUNT };
    }
    const lines = records.map(rec =>
        buildPreviredRow({
            liquidacion: rec.liquidacion || rec,
            trabajador: rec.trabajador || {},
            periodo: rec.periodo || periodo
        }).join(';')
    );
    return {
        content: lines.join('\r\n') + '\r\n',
        rowCount: lines.length,
        fieldCount: PREVIRED_FIELD_COUNT
    };
}

module.exports = {
    PREVIRED_FIELD_COUNT,
    AFP_CODES,
    SALUD_CODES,
    splitRut,
    formatPreviredPeriodo,
    resolveAfpCode,
    resolveSaludCode,
    buildPreviredRow,
    buildPreviredFile
};
