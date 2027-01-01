/**
 * @module f22Engine
 * @description Motor determinista para el cálculo y cuadratura del Formulario 22 (F22 — Declaración Anual
 * de Impuesto a la Renta, SII Chile) en pesos chilenos enteros (CLP).
 *
 * Soporta los regímenes chilenos principales:
 * - PRO_PYME_GENERAL (Art. 14 D N°3 LIR) — IDPC parametrizable (12.5% Ley 21.578 AC 2024-2026 / 25% general)
 * - PRO_PYME_TRANSPARENTE (Art. 14 D N°8 LIR) — Exento de IDPC ($0), base asignable a propietarios (DJ 1947)
 * - REGIMEN_GENERAL (Art. 14 A LIR — Semi-Integrado) — IDPC 27% parametrizable
 * - SEGUNDA_CATEGORIA_HONORARIOS (Art. 42 N°2 / Art. 52 LIR) — IGC anual en UTA con gasto presunto 30% (tope 15 UTA) o efectivo
 *
 * Reglas de auditoría:
 * - Aritmética entera estricta en CLP (sin deriva de punto flotante).
 * - Excluye asientos en BORRADOR/ANULADO y documentos anulados/rechazados.
 * - Tasas IDPC, UTM diciembre y ajustes tributarios 100% parametrizables por Año Tributario.
 */
'use strict';

const accounting = require('./accountingDomain.js');
const taxParameters = require('./taxParametersDomain.js');
const honorariosDomain = require('./honorariosDomain.js');

const REGIMEN_PRO_PYME_GENERAL = 'PRO_PYME_GENERAL';
const REGIMEN_PRO_PYME_TRANSPARENTE = 'PRO_PYME_TRANSPARENTE';
const REGIMEN_GENERAL_14A = 'REGIMEN_GENERAL';
const REGIMEN_SEGUNDA_CATEGORIA = 'SEGUNDA_CATEGORIA_HONORARIOS';

const VALID_F22_STATES = Object.freeze(['BORRADOR', 'LISTO_PARA_DECLARAR', 'DECLARADO', 'RECTIFICADO']);

// UTM referencial de diciembre por año comercial (siempre sobreescribible por el contador)
const DEFAULT_UTM_DICIEMBRE_BY_YEAR = Object.freeze({
    2023: 64216,
    2024: 67294,
    2025: 69542,
    2026: 71600,
    2027: 73700
});

// Tasa IDPC sugerida por año comercial para Pro Pyme General (Ley 21.578: 12.5% AC 2024-2026; 25% general)
const DEFAULT_PRO_PYME_IDPC_RATE_BY_YEAR = Object.freeze({
    2023: 10,
    2024: 12.5,
    2025: 12.5,
    2026: 12.5,
    2027: 25
});

function roundClp(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 0;
    return Math.round(num);
}

function nonNegativeClp(value) {
    return Math.max(0, roundClp(value));
}

function normalizeAnioComercial(rawYear) {
    const parsed = Number(rawYear);
    if (Number.isInteger(parsed) && parsed >= 2020 && parsed <= 2040) {
        return parsed;
    }
    return new Date().getFullYear() - 1;
}

function normalizeF22Regimen(rawRegimen) {
    const text = String(rawRegimen || '')
        .trim()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase();

    if (!text) return REGIMEN_PRO_PYME_GENERAL;
    if (text.includes('HONORARIO') || text.includes('SEGUNDA') || text.includes('2DA') || text.includes('42 N')) {
        return REGIMEN_SEGUNDA_CATEGORIA;
    }
    if (text.includes('TRANSPARENTE') || text.includes('14 D8') || text.includes('14 D N8') || text.includes('D8')) {
        return REGIMEN_PRO_PYME_TRANSPARENTE;
    }
    if (text.includes('14 A') || text.includes('SEMI') || text.includes('REGIMEN_GENERAL') || text.includes('REGIMEN GENERAL')) {
        return REGIMEN_GENERAL_14A;
    }
    return REGIMEN_PRO_PYME_GENERAL;
}

function getRegimenMetadata(regimenCode, anioComercial) {
    const code = normalizeF22Regimen(regimenCode);
    const year = normalizeAnioComercial(anioComercial);
    if (code === REGIMEN_PRO_PYME_TRANSPARENTE) {
        return {
            codigo: code,
            etiqueta: 'Pro Pyme Transparente (Art. 14 D N°8)',
            tasaIdpcDefault: 0,
            esPrimeraCategoria: true,
            exentoIdpc: true
        };
    }
    if (code === REGIMEN_GENERAL_14A) {
        return {
            codigo: code,
            etiqueta: 'Régimen General Semi-Integrado (Art. 14 A)',
            tasaIdpcDefault: 27,
            esPrimeraCategoria: true,
            exentoIdpc: false
        };
    }
    if (code === REGIMEN_SEGUNDA_CATEGORIA) {
        return {
            codigo: code,
            etiqueta: 'Segunda Categoría / Honorarios (IGC Art. 52 LIR)',
            tasaIdpcDefault: 0,
            esPrimeraCategoria: false,
            exentoIdpc: true
        };
    }
    return {
        codigo: REGIMEN_PRO_PYME_GENERAL,
        etiqueta: 'Pro Pyme General (Art. 14 D N°3)',
        tasaIdpcDefault: DEFAULT_PRO_PYME_IDPC_RATE_BY_YEAR[year] ?? 25,
        esPrimeraCategoria: true,
        exentoIdpc: false
    };
}

function normalizeF22Estado(rawEstado) {
    const clean = String(rawEstado || 'BORRADOR').trim().toUpperCase().replace(/\s+/g, '_');
    if (VALID_F22_STATES.includes(clean)) return clean;
    if (clean === 'LISTO') return 'LISTO_PARA_DECLARAR';
    if (clean === 'PAGADO') return 'DECLARADO';
    return 'BORRADOR';
}

function extractYearFromDateOrPeriodo(value) {
    const str = String(value || '').trim();
    const match = str.match(/^(\d{4})/);
    return match ? Number(match[1]) : null;
}

function isExcludedDte(dte) {
    if (!dte || typeof dte !== 'object') return true;
    const estado = String(dte.estado || dte.ESTADO || '').trim().toUpperCase();
    return ['ANULADA', 'ANULADO', 'RECHAZADA', 'RECHAZADO', 'BORRADOR'].includes(estado);
}

function inferAccountTypeFromCode(codigo) {
    const first = String(codigo || '').trim().charAt(0);
    if (first === '1') return 'Activo';
    if (first === '2') return 'Pasivo';
    if (first === '3') return 'Patrimonio';
    if (first === '4') return 'Ingreso';
    if (first === '5' || first === '6') return 'Gasto';
    return '';
}

function normalizeAsientoMovimientos(raw) {
    if (!raw || !Array.isArray(raw.movimientos)) return raw;
    const movimientos = raw.movimientos.map((m) => {
        if (!m || typeof m !== 'object') return m;
        if (m.cuenta && typeof m.cuenta === 'object' && m.cuenta.codigo) {
            return m.cuenta.tipo
                ? m
                : { ...m, cuenta: { ...m.cuenta, tipo: inferAccountTypeFromCode(m.cuenta.codigo) } };
        }
        const codigo = String(m.cuentaCodigo || m.codigo || 'S/C').trim();
        return {
            ...m,
            cuenta: {
                codigo,
                nombre: String(m.cuentaNombre || m.nombre || 'Sin nombre').trim(),
                tipo: String(m.cuentaTipo || m.tipo || inferAccountTypeFromCode(codigo)).trim()
            }
        };
    });
    return { ...raw, movimientos };
}

function summarizeAsientosForYear(asientos = [], anioComercial) {
    const yearPrefix = `${anioComercial}-`;
    const asientosAnio = [];
    let borradoresCount = 0;
    let sinCorrelativoCount = 0;

    for (const raw of (Array.isArray(asientos) ? asientos : [])) {
        if (!raw || typeof raw !== 'object') continue;
        const periodoStr = typeof raw.periodo === 'object' && raw.periodo !== null
            ? String(raw.periodo.id || '').trim()
            : String(raw.periodo || '').trim();
        const fecha = String(raw.fecha || raw.FECHA || '').trim();
        const inYear = periodoStr.startsWith(yearPrefix) || fecha.startsWith(yearPrefix);
        if (!inYear) continue;

        const estado = String(raw.estadoAsiento || raw.estado || 'CONTABILIZADO').trim().toUpperCase();
        if (estado === 'ANULADO' || estado === 'ANULADA') continue;
        if (estado === 'BORRADOR') {
            borradoresCount += 1;
            continue;
        }
        if (!raw.numeroCorrelativo) {
            sinCorrelativoCount += 1;
        }
        asientosAnio.push(normalizeAsientoMovimientos(raw));
    }

    const balance = accounting.buildBalance8Columnas(asientosAnio, {});
    const ingresosContables = nonNegativeClp(balance.subtotales && balance.subtotales.ganancia);
    const egresosContables = nonNegativeClp(balance.subtotales && balance.subtotales.perdida);
    const resultadoContable = roundClp(ingresosContables - egresosContables);

    return {
        asientosContabilizados: asientosAnio.length,
        borradoresCount,
        sinCorrelativoCount,
        ingresosContables,
        egresosContables,
        resultadoContable,
        cuadrada: Boolean(balance.cuadrada)
    };
}

function summarizeDtesForYear(facturas = [], anioComercial) {
    let ventasNetas = 0;
    let comprasNetas = 0;
    let ventasCount = 0;
    let comprasCount = 0;

    for (const raw of (Array.isArray(facturas) ? facturas : [])) {
        if (isExcludedDte(raw)) continue;
        const norm = accounting.normalizeDte(raw);
        const year = extractYearFromDateOrPeriodo(norm['MES_AÑO'] || norm.FECHA);
        if (year !== anioComercial) continue;

        const tipoDte = Number(norm.TIPO_DTE || 0);
        const signo = tipoDte === 61 ? -1 : 1; // Nota de Crédito resta
        const neto = roundClp(norm.NETO || 0);

        if (norm.TIPO === 'VENTA') {
            ventasNetas = roundClp(ventasNetas + (signo * neto));
            ventasCount += 1;
        } else if (norm.TIPO === 'COMPRA') {
            comprasNetas = roundClp(comprasNetas + (signo * neto));
            comprasCount += 1;
        }
    }

    return {
        ventasNetas: Math.max(0, ventasNetas),
        comprasNetas: Math.max(0, comprasNetas),
        ventasCount,
        comprasCount
    };
}

function summarizeF29ForYear(impuestos = [], anioComercial) {
    const yearPrefix = `${anioComercial}-`;
    let ppmTotal = 0;
    let retencionHonorariosF29 = 0;
    const mesesRegistrados = new Set();

    for (const doc of (Array.isArray(impuestos) ? impuestos : [])) {
        if (!doc || typeof doc !== 'object') continue;
        const mesAno = String(doc.mesAno || doc.periodo || doc.id || '').trim();
        if (!mesAno.startsWith(yearPrefix)) continue;
        const estado = String(doc.estado || '').trim().toUpperCase();
        if (estado === 'ANULADO' || estado === 'ANULADA') continue;

        mesesRegistrados.add(mesAno.slice(0, 7));
        ppmTotal = roundClp(ppmTotal + nonNegativeClp(doc.ppm || 0));
        retencionHonorariosF29 = roundClp(retencionHonorariosF29 + nonNegativeClp(doc.retencionHonorarios || 0));
    }

    return {
        ppmTotal,
        retencionHonorariosF29,
        mesesDeclaradosCount: mesesRegistrados.size,
        mesesRegistrados: Array.from(mesesRegistrados).sort()
    };
}

function summarizeHonorariosForYear(honorarios = [], anioComercial) {
    let brutoEmitidas = 0;
    let retencionEmitidas = 0;
    let liquidoEmitidas = 0;
    let countEmitidas = 0;

    for (const raw of (Array.isArray(honorarios) ? honorarios : [])) {
        if (!raw || typeof raw !== 'object') continue;
        if (honorariosDomain.isExcludedBoleta(raw)) continue;
        const year = extractYearFromDateOrPeriodo(raw.periodo || raw.fecha || raw.FECHA);
        if (year !== anioComercial) continue;

        const tipo = String(raw.tipo || raw.TIPO || 'EMITIDA').trim().toUpperCase();
        if (tipo === 'RECIBIDA') continue;

        const bruto = nonNegativeClp(raw.montoBruto ?? raw.bruto ?? 0);
        const retencion = nonNegativeClp(raw.montoRetencion ?? raw.retencion ?? 0);
        const liquido = nonNegativeClp(raw.montoLiquido ?? (bruto - retencion));

        brutoEmitidas = roundClp(brutoEmitidas + bruto);
        retencionEmitidas = roundClp(retencionEmitidas + retencion);
        liquidoEmitidas = roundClp(liquidoEmitidas + liquido);
        countEmitidas += 1;
    }

    return {
        brutoEmitidas,
        retencionEmitidas,
        liquidoEmitidas,
        countEmitidas
    };
}

/**
 * Calcula Impuesto Global Complementario anual (Art. 52 LIR) usando los tramos en UTA
 * (equivalentes a tramos mensuales Art. 43 N°1 LIR en UTM donde 1 UTA = 12 UTM).
 */
function calculateGlobalComplementarioAnual(baseImponibleClp, utaClp, rawTramos) {
    const base = nonNegativeClp(baseImponibleClp);
    const uta = nonNegativeClp(utaClp);
    if (base <= 0 || uta <= 0) {
        return { impuesto: 0, tramoAplicado: 1, factor: 0, rebajaClp: 0, baseEnUta: 0 };
    }

    const tramos = taxParameters.normalizeImpuestoUnicoTramos(rawTramos);
    const baseEnUta = base / uta;
    let selected = tramos[tramos.length - 1];
    let tramoIdx = tramos.length;

    for (let i = 0; i < tramos.length; i += 1) {
        const t = tramos[i];
        if (t.hastaUTM === null || baseEnUta <= t.hastaUTM) {
            selected = t;
            tramoIdx = i + 1;
            break;
        }
    }

    const rebajaClp = roundClp(selected.rebajaUTM * uta);
    const impuesto = Math.max(0, roundClp((base * selected.factor) - rebajaClp));
    return {
        impuesto,
        tramoAplicado: tramoIdx,
        factor: selected.factor,
        rebajaClp,
        baseEnUta: Number(baseEnUta.toFixed(4))
    };
}

function buildContrasteLineas(lineasF22, propuestaSii = {}) {
    const propuesta = propuestaSii && typeof propuestaSii === 'object' ? propuestaSii : {};
    let diferencias = 0;
    let lineasConPropuesta = 0;

    const enriched = lineasF22.map((linea) => {
        const key = String(linea.codigo);
        const hasPropuesta = propuesta[key] !== undefined && propuesta[key] !== null && String(propuesta[key]).trim() !== '';
        const montoSii = hasPropuesta ? roundClp(propuesta[key]) : null;
        const diferencia = hasPropuesta ? roundClp(linea.montoSv - montoSii) : null;
        if (hasPropuesta) {
            lineasConPropuesta += 1;
            if (diferencia !== 0) diferencias += 1;
        }
        return {
            ...linea,
            montoSii,
            diferencia,
            estadoContraste: !hasPropuesta ? 'SIN_DATO' : (diferencia === 0 ? 'CUADRADO' : 'DIFERENCIA')
        };
    });

    const contrasteEstado = lineasConPropuesta === 0
        ? 'SIN_PROPUESTA'
        : (diferencias === 0 ? 'CUADRADO' : 'CON_DIFERENCIAS');

    return {
        lineasF22: enriched,
        contrasteEstado,
        contrasteDiferencias: diferencias,
        lineasConPropuesta
    };
}

/**
 * Calcula el Formulario 22 anual a partir de los registros contables y tributarios del cliente.
 */
function isValidChileanRut(rawRut) {
    const clean = String(rawRut || '').replace(/[^0-9kK]/g, '').toUpperCase();
    if (!/^\d{7,8}[0-9K]$/.test(clean)) return false;
    const body = clean.slice(0, -1);
    const dv = clean.slice(-1);
    let sum = 0;
    let factor = 2;
    for (let i = body.length - 1; i >= 0; i -= 1) {
        sum += Number(body[i]) * factor;
        factor = factor === 7 ? 2 : factor + 1;
    }
    const rem = 11 - (sum % 11);
    const expected = rem === 11 ? '0' : (rem === 10 ? 'K' : String(rem));
    return dv === expected;
}

function distributeIntegerClpByPercent(totalClp, percentages) {
    const total = Math.max(0, roundClp(totalClp));
    if (!Array.isArray(percentages) || percentages.length === 0) return [];
    const sumPct = percentages.reduce((acc, p) => acc + p, 0);
    if (total === 0 || sumPct <= 0) return percentages.map(() => 0);

    const exactShares = percentages.map((pct, idx) => {
        const exact = (total * pct) / sumPct;
        const floored = Math.floor(exact);
        return { idx, pct, floored, remainder: exact - floored };
    });
    let residual = total - exactShares.reduce((acc, item) => acc + item.floored, 0);
    const ordered = [...exactShares].sort((a, b) => {
        if (b.remainder !== a.remainder) return b.remainder - a.remainder;
        if (b.pct !== a.pct) return b.pct - a.pct;
        return a.idx - b.idx;
    });
    const result = exactShares.map(item => item.floored);
    for (let i = 0; i < ordered.length && residual > 0; i += 1) {
        result[ordered[i].idx] += 1;
        residual -= 1;
    }
    return result;
}

/**
 * Construye la distribución de Base Imponible y Crédito PPM para DJ 1947 (Art. 14 D N° 8).
 * Garantiza suma exacta en pesos enteros CLP sin descuadres por redondeo.
 */
function buildDj1947Attribution(baseAsignableSocios, totalPpm, propietarios = []) {
    const baseTotal = Math.max(0, roundClp(baseAsignableSocios));
    const ppmTotal = Math.max(0, roundClp(totalPpm));
    const cleaned = (Array.isArray(propietarios) ? propietarios : [])
        .map(p => {
            const rut = String((p && (p.rut || p.RUT)) || '').trim();
            const nombre = String((p && (p.nombre || p.razonSocial || p.NOMBRE)) || '').trim();
            const pctRaw = Number(p && (p.porcentajeParticipacion ?? p.porcentaje ?? p.participacion));
            const pct = Number.isFinite(pctRaw) && pctRaw > 0 ? Number(pctRaw.toFixed(4)) : 0;
            return { rut, nombre, porcentajeParticipacion: pct };
        })
        .filter(p => p.rut || p.nombre || p.porcentajeParticipacion > 0);

    if (cleaned.length === 0) {
        return {
            aplica: true,
            pendienteConfigurar: true,
            cuadradoPorcentaje: true,
            totalPorcentaje: 100,
            totalBaseAsignada: baseTotal,
            totalPpmAsignado: ppmTotal,
            propietarios: [
                {
                    rut: '',
                    nombre: 'Propietario único (por configurar)',
                    rutValido: false,
                    porcentajeParticipacion: 100,
                    baseImponibleAsignada: baseTotal,
                    ppmAsignado: ppmTotal
                }
            ]
        };
    }

    const totalPorcentaje = Number(cleaned.reduce((acc, p) => acc + p.porcentajeParticipacion, 0).toFixed(4));
    const cuadradoPorcentaje = Math.abs(totalPorcentaje - 100) <= 0.01;
    const pcts = cleaned.map(p => p.porcentajeParticipacion);
    const bases = distributeIntegerClpByPercent(baseTotal, pcts);
    const ppms = distributeIntegerClpByPercent(ppmTotal, pcts);

    const rows = cleaned.map((p, idx) => ({
        rut: p.rut,
        nombre: p.nombre || `Propietario ${idx + 1}`,
        rutValido: p.rut ? isValidChileanRut(p.rut) : false,
        porcentajeParticipacion: p.porcentajeParticipacion,
        baseImponibleAsignada: bases[idx] || 0,
        ppmAsignado: ppms[idx] || 0
    }));

    return {
        aplica: true,
        pendienteConfigurar: false,
        cuadradoPorcentaje,
        totalPorcentaje,
        totalBaseAsignada: rows.reduce((acc, r) => acc + r.baseImponibleAsignada, 0),
        totalPpmAsignado: rows.reduce((acc, r) => acc + r.ppmAsignado, 0),
        propietarios: rows
    };
}

/**
 * Construye los registros tributarios del Régimen General Semi-Integrado (Art. 14 A LIR):
 * - Corrección Monetaria (Art. 41 LIR) y reajuste por IPC anual
 * - Capital Propio Tributario (CPT)
 * - Registros de Rentas Empresariales (RRE): RAI, DDAN, REX y SAC (crédito IDPC 27% con restitución 35%)
 * - Atribución de Retiros / Dividendos para DJ 1948 en pesos enteros CLP exactos
 */
function buildRegimen14ARegistros({
    baseImponibleRli = 0,
    perdidaTributariaEjercicio = 0,
    impuestoDeterminado = 0,
    tasaIdpc = 27,
    datos14A = null
} = {}) {
    const src = datos14A && typeof datos14A === 'object' ? datos14A : {};
    const factorIpcRaw = Number(src.factorIpc ?? src.ipcAnual ?? 0);
    const factorIpc = Number.isFinite(factorIpcRaw) && factorIpcRaw >= -20 && factorIpcRaw <= 100
        ? Number(factorIpcRaw.toFixed(2))
        : 0;
    const correccionMonetariaNeta = roundClp(src.correccionMonetariaNeta ?? 0);

    const cptInicial = nonNegativeClp(src.cptInicial ?? 0);
    const capitalPagadoInicial = nonNegativeClp(src.capitalPagadoInicial ?? cptInicial);
    const aumentosCapital = nonNegativeClp(src.aumentosCapital ?? 0);
    const ddanInicial = nonNegativeClp(src.ddanInicial ?? 0);
    const ddanEjercicio = nonNegativeClp(src.ddanEjercicio ?? 0);
    const rexInicial = nonNegativeClp(src.rexInicial ?? 0);
    const rexEjercicio = nonNegativeClp(src.rexEjercicio ?? 0);
    const sacInicial = nonNegativeClp(src.sacInicial ?? 0);

    const reajusteFactor = factorIpc / 100;
    const reajusteCpt = roundClp(cptInicial * reajusteFactor);
    const capitalPagadoReajustado = roundClp(capitalPagadoInicial * (1 + reajusteFactor) + aumentosCapital);
    const ddanReajustado = roundClp(ddanInicial * (1 + reajusteFactor) + ddanEjercicio);
    const rexReajustado = roundClp(rexInicial * (1 + reajusteFactor) + rexEjercicio);
    const sacReajustado = roundClp(sacInicial * (1 + reajusteFactor));
    const sacDisponibleAntesRetiros = roundClp(sacReajustado + nonNegativeClp(impuestoDeterminado));

    const rawRetiros = Array.isArray(src.retiros14A) ? src.retiros14A : [];
    const cleanedRetiros = rawRetiros
        .map(r => ({
            rut: String((r && (r.rut || r.RUT)) || '').trim(),
            nombre: String((r && (r.nombre || r.razonSocial || r.NOMBRE)) || '').trim(),
            montoRetiro: nonNegativeClp(r && (r.montoRetiro ?? r.monto ?? 0))
        }))
        .filter(r => r.rut || r.nombre || r.montoRetiro > 0);

    const totalRetiros = cleanedRetiros.reduce((acc, r) => acc + r.montoRetiro, 0);

    // Factor legal de crédito IDPC 14 A: tasa / (100 - tasa) -> para 27% = 27 / 73 ≈ 0.369863
    const tasaEff = Number.isFinite(Number(tasaIdpc)) && Number(tasaIdpc) > 0 && Number(tasaIdpc) < 100
        ? Number(tasaIdpc)
        : 27;
    const factorCreditoIdpc = tasaEff / (100 - tasaEff);
    const creditoMaximoTeorico = roundClp(totalRetiros * factorCreditoIdpc);
    const totalCreditoAsignable = Math.min(sacDisponibleAntesRetiros, creditoMaximoTeorico);

    const creditosPorRetiro = totalRetiros > 0
        ? distributeIntegerClpByPercent(totalCreditoAsignable, cleanedRetiros.map(r => r.montoRetiro))
        : cleanedRetiros.map(() => 0);

    const retirosRows = cleanedRetiros.map((r, idx) => {
        const creditoIdpcConRestitucion = creditosPorRetiro[idx] || 0;
        const debitoRestitucion35 = roundClp(creditoIdpcConRestitucion * 0.35);
        const creditoNetoEfectivo65 = Math.max(0, creditoIdpcConRestitucion - debitoRestitucion35);
        return {
            rut: r.rut,
            nombre: r.nombre || `Propietario ${idx + 1}`,
            rutValido: r.rut ? isValidChileanRut(r.rut) : false,
            montoRetiro: r.montoRetiro,
            creditoIdpcConRestitucion,
            debitoRestitucion35,
            creditoNetoEfectivo65
        };
    });

    const totalCreditoIdpc = retirosRows.reduce((acc, r) => acc + r.creditoIdpcConRestitucion, 0);
    const totalRestitucion35 = retirosRows.reduce((acc, r) => acc + r.debitoRestitucion35, 0);
    const totalCreditoNeto65 = retirosRows.reduce((acc, r) => acc + r.creditoNetoEfectivo65, 0);

    const cptFinal = Math.max(0, roundClp(
        cptInicial + reajusteCpt + aumentosCapital + nonNegativeClp(baseImponibleRli)
        - nonNegativeClp(perdidaTributariaEjercicio) - nonNegativeClp(impuestoDeterminado) - totalRetiros
    ));

    const raiFinal = Math.max(0, roundClp(cptFinal - capitalPagadoReajustado - rexReajustado));
    const sacFinal = Math.max(0, roundClp(sacDisponibleAntesRetiros - totalCreditoIdpc));

    return {
        aplica: true,
        factorIpc,
        correccionMonetariaNeta,
        factorCreditoIdpc: Number(factorCreditoIdpc.toFixed(6)),
        cpt: {
            cptInicial,
            reajusteCpt,
            capitalPagadoInicial,
            capitalPagadoReajustado,
            aumentosCapital,
            retirosDividendos: totalRetiros,
            cptFinal
        },
        rre: {
            rai: raiFinal,
            ddan: ddanReajustado,
            rex: rexReajustado,
            sacInicial,
            sacReajustado,
            sacDisponibleAntesRetiros,
            sacFinal
        },
        dj1948: {
            totalRetiros,
            totalCreditoIdpc,
            totalRestitucion35,
            totalCreditoNeto65,
            retiros: retirosRows
        }
    };
}

function calculateF22FromRecords({
    anioComercial,
    regimenTributario,
    asientos = [],
    facturas = [],
    impuestosF29 = [],
    honorarios = [],
    ejercicio = null,
    parametrosLegales = null,
    ajustes = {},
    propuestaSii = {},
    propietarios = null,
    datos14A = null
} = {}) {
    const year = normalizeAnioComercial(anioComercial);
    const anioTributario = year + 1;
    const regMeta = getRegimenMetadata(regimenTributario, year);

    const resumenAsientos = summarizeAsientosForYear(asientos, year);
    const resumenDtes = summarizeDtesForYear(facturas, year);
    const resumenF29 = summarizeF29ForYear(impuestosF29, year);
    const resumenHonorarios = summarizeHonorariosForYear(honorarios, year);

    const alertas = [];
    const adj = ajustes && typeof ajustes === 'object' ? ajustes : {};

    // Alertas transversales de auditoría
    if (resumenAsientos.borradoresCount > 0) {
        alertas.push({
            nivel: 'warning',
            codigo: 'ASIENTOS_BORRADOR',
            mensaje: `Hay ${resumenAsientos.borradoresCount} asiento(s) en estado BORRADOR en ${year} excluidos de la RLI. Revísalos o contabilízalos antes de declarar.`
        });
    }
    if (resumenAsientos.sinCorrelativoCount > 0) {
        alertas.push({
            nivel: 'warning',
            codigo: 'ASIENTOS_SIN_CORRELATIVO',
            mensaje: `Hay ${resumenAsientos.sinCorrelativoCount} asiento(s) contabilizados sin número correlativo (S/N) en ${year}. Regulariza el Libro Diario.`
        });
    }

    const utmDiciembreParam = Number(adj.utmDiciembre);
    const utmDiciembreDefault = DEFAULT_UTM_DICIEMBRE_BY_YEAR[year] ?? 71600;
    const utmDiciembre = Number.isFinite(utmDiciembreParam) && utmDiciembreParam > 0
        ? roundClp(utmDiciembreParam)
        : utmDiciembreDefault;
    const utaAnual = roundClp(utmDiciembre * 12);

    const ppmF29 = resumenF29.ppmTotal;
    const ppmAdicional = nonNegativeClp(adj.ppmAdicional || 0);
    const totalPpm = roundClp(ppmF29 + ppmAdicional);

    // =========================================================================
    // RAMA A: SEGUNDA CATEGORÍA (HONORARIOS — IGC ANUAL ART. 52 LIR)
    // =========================================================================
    if (regMeta.codigo === REGIMEN_SEGUNDA_CATEGORIA) {
        const ingresosBrutos = adj.ingresosBrutosOverride !== undefined && adj.ingresosBrutosOverride !== ''
            ? nonNegativeClp(adj.ingresosBrutosOverride)
            : resumenHonorarios.brutoEmitidas;
        const retencionesHonorarios = adj.retencionesOverride !== undefined && adj.retencionesOverride !== ''
            ? nonNegativeClp(adj.retencionesOverride)
            : resumenHonorarios.retencionEmitidas;

        const tipoGasto = String(adj.tipoGastoHonorarios || 'PRESUNTO_30').trim().toUpperCase() === 'EFECTIVO'
            ? 'EFECTIVO'
            : 'PRESUNTO_30';
        const topeGastoPresunto = roundClp(15 * utaAnual);
        const gastoPresuntoCalculado = Math.min(roundClp(ingresosBrutos * 0.30), topeGastoPresunto);
        const gastosEfectivos = nonNegativeClp(adj.gastosEfectivosHonorarios || 0);
        const gastosDeducidos = tipoGasto === 'EFECTIVO' ? gastosEfectivos : gastoPresuntoCalculado;

        const baseImponibleIgc = Math.max(0, roundClp(ingresosBrutos - gastosDeducidos));
        const tramos = parametrosLegales && Array.isArray(parametrosLegales.tramosImpuestoUnico)
            ? parametrosLegales.tramosImpuestoUnico
            : taxParameters.DEFAULT_IMPUESTO_UNICO_TRAMOS;
        const igc = calculateGlobalComplementarioAnual(baseImponibleIgc, utaAnual, tramos);

        const otrosCreditos = nonNegativeClp(adj.otrosCreditos || 0);
        const totalCreditos = roundClp(retencionesHonorarios + totalPpm + otrosCreditos);
        const saldoNeto = roundClp(igc.impuesto - totalCreditos);
        const impuestoAPagar = saldoNeto > 0 ? saldoNeto : 0;
        const devolucionSolicitada = saldoNeto < 0 ? Math.abs(saldoNeto) : 0;

        if (!(Number.isFinite(utmDiciembreParam) && utmDiciembreParam > 0)) {
            alertas.push({
                nivel: 'info',
                codigo: 'UTM_REFERENCIAL',
                mensaje: `Se usó UTM referencial de diciembre ${year} ($${utmDiciembre.toLocaleString('es-CL')} · 1 UTA = $${utaAnual.toLocaleString('es-CL')}). Confirma la UTM oficial del SII antes de declarar.`
            });
        }
        if (resumenHonorarios.countEmitidas === 0 && ingresosBrutos === 0) {
            alertas.push({
                nivel: 'warning',
                codigo: 'SIN_BOLETAS_ANIO',
                mensaje: `No se encontraron Boletas de Honorarios emitidas en ${year}.`
            });
        }

        const rawLineas = [
            { codigo: '461', concepto: 'Ingresos Brutos Anuales por Honorarios (BHE)', montoSv: ingresosBrutos, grupo: 'BASE' },
            { codigo: '494', concepto: tipoGasto === 'EFECTIVO' ? 'Gastos Efectivos Deducibles' : 'Gasto Presunto 30% (tope 15 UTA)', montoSv: gastosDeducidos, grupo: 'BASE' },
            { codigo: '170', concepto: 'Base Imponible Impuesto Global Complementario (IGC)', montoSv: baseImponibleIgc, grupo: 'BASE', destacado: true },
            { codigo: '157', concepto: `Impuesto Global Complementario Determinado (Tramo ${igc.tramoAplicado} · ${(igc.factor * 100).toFixed(1)}%)`, montoSv: igc.impuesto, grupo: 'IMPUESTO' },
            { codigo: '198', concepto: 'Crédito por Retenciones de Honorarios (BHE)', montoSv: retencionesHonorarios, grupo: 'CREDITO' },
            { codigo: '36', concepto: 'Pagos Provisionales Mensuales (PPM Voluntarios)', montoSv: totalPpm, grupo: 'CREDITO' },
            { codigo: '90', concepto: 'Impuesto a Pagar F22', montoSv: impuestoAPagar, grupo: 'RESULTADO', destacado: impuestoAPagar > 0 },
            { codigo: '87', concepto: 'Devolución Solicitada F22', montoSv: devolucionSolicitada, grupo: 'RESULTADO', destacado: devolucionSolicitada > 0 }
        ];

        const contraste = buildContrasteLineas(rawLineas, propuestaSii);

        return {
            anioComercial: year,
            anioTributario,
            regimen: regMeta,
            fuenteIngresos: 'HONORARIOS',
            parametrosAplicados: {
                tasaIdpc: 0,
                utmDiciembre,
                utaAnual,
                tipoGastoHonorarios: tipoGasto,
                topeGastoPresunto
            },
            resumenFuentes: {
                asientos: resumenAsientos,
                dtes: resumenDtes,
                f29: resumenF29,
                honorarios: resumenHonorarios
            },
            calculo: {
                ingresosTributarios: ingresosBrutos,
                egresosTributarios: gastosDeducidos,
                resultadoFinanciero: baseImponibleIgc,
                agregadosGastosRechazados: 0,
                deduccionesTributarias: 0,
                perdidaTributariaArrastre: 0,
                baseImponibleRli: baseImponibleIgc,
                perdidaTributariaEjercicio: 0,
                tasaIdpc: 0,
                impuestoDeterminado: igc.impuesto,
                igcDetalle: igc,
                creditoActivoFijo: 0,
                otrosCreditos,
                retencionesHonorarios,
                ppmF29,
                ppmAdicional,
                totalPpm,
                totalCreditos,
                saldoNeto,
                impuestoAPagar,
                devolucionSolicitada,
                baseAsignableSocios: 0
            },
            lineasF22: contraste.lineasF22,
            contrasteEstado: contraste.contrasteEstado,
            contrasteDiferencias: contraste.contrasteDiferencias,
            alertas
        };
    }

    // =========================================================================
    // RAMA B: PRIMERA CATEGORÍA (PRO PYME 14 D3 / TRANSPARENTE 14 D8 / GENERAL 14 A)
    // =========================================================================
    const usaContabilidad = resumenAsientos.asientosContabilizados > 0;
    const fuenteIngresos = usaContabilidad ? 'CONTABILIDAD' : 'RCV_DTES_FALLBACK';

    const ingresosBaseAuto = usaContabilidad ? resumenAsientos.ingresosContables : resumenDtes.ventasNetas;
    const egresosBaseAuto = usaContabilidad ? resumenAsientos.egresosContables : resumenDtes.comprasNetas;

    const ingresosTributarios = adj.ingresosOverride !== undefined && adj.ingresosOverride !== ''
        ? nonNegativeClp(adj.ingresosOverride)
        : ingresosBaseAuto;
    const egresosTributarios = adj.egresosOverride !== undefined && adj.egresosOverride !== ''
        ? nonNegativeClp(adj.egresosOverride)
        : egresosBaseAuto;

    const resultadoFinanciero = roundClp(ingresosTributarios - egresosTributarios);

    const perdidaArrastreAuto = nonNegativeClp(
        ejercicio && ejercicio.saldosIniciales
            ? (ejercicio.saldosIniciales.perdidaTributariaArrastre || 0)
            : 0
    );
    const perdidaTributariaArrastre = adj.perdidaTributariaArrastre !== undefined && adj.perdidaTributariaArrastre !== ''
        ? nonNegativeClp(adj.perdidaTributariaArrastre)
        : perdidaArrastreAuto;

    const agregadosGastosRechazados = nonNegativeClp(adj.agregadosGastosRechazados || 0);
    const deduccionesTributarias = nonNegativeClp(adj.deduccionesTributarias || 0);
    const rawDatos14A = (datos14A && typeof datos14A === 'object')
        ? datos14A
        : ((adj.datos14A && typeof adj.datos14A === 'object') ? adj.datos14A : {});
    const correccionMonetariaNeta = regMeta.codigo === REGIMEN_GENERAL_14A
        ? roundClp(rawDatos14A.correccionMonetariaNeta ?? adj.correccionMonetariaNeta ?? 0)
        : 0;

    const baseImponibleBruta = roundClp(
        resultadoFinanciero + correccionMonetariaNeta + agregadosGastosRechazados - deduccionesTributarias - perdidaTributariaArrastre
    );
    const baseImponibleRli = Math.max(0, baseImponibleBruta);
    const perdidaTributariaEjercicio = baseImponibleBruta < 0 ? Math.abs(baseImponibleBruta) : 0;

    const tasaIdpcParam = Number(adj.tasaIdpc);
    const tasaIdpc = regMeta.exentoIdpc
        ? 0
        : (Number.isFinite(tasaIdpcParam) && tasaIdpcParam >= 0 && tasaIdpcParam <= 50
            ? Number(tasaIdpcParam.toFixed(2))
            : regMeta.tasaIdpcDefault);

    const impuestoDeterminado = regMeta.exentoIdpc
        ? 0
        : roundClp(baseImponibleRli * (tasaIdpc / 100));

    const creditoActivoFijo = nonNegativeClp(adj.creditoActivoFijo || 0);
    const otrosCreditos = nonNegativeClp(adj.otrosCreditos || 0);
    const creditosNoReembolsables = Math.min(impuestoDeterminado, roundClp(creditoActivoFijo + otrosCreditos));
    const impuestoNetoTrasCreditos = Math.max(0, roundClp(impuestoDeterminado - creditosNoReembolsables));

    const totalCreditos = roundClp(creditosNoReembolsables + totalPpm);
    const saldoNeto = roundClp(impuestoNetoTrasCreditos - totalPpm);
    const impuestoAPagar = saldoNeto > 0 ? saldoNeto : 0;
    const devolucionSolicitada = saldoNeto < 0 ? Math.abs(saldoNeto) : 0;
    const baseAsignableSocios = regMeta.codigo === REGIMEN_PRO_PYME_TRANSPARENTE ? baseImponibleRli : 0;

    // Alertas específicas de Primera Categoría
    if (!usaContabilidad) {
        alertas.push({
            nivel: 'warning',
            codigo: 'SIN_ASIENTOS_FALLBACK_RCV',
            mensaje: `No hay asientos contabilizados en ${year}; se usaron Ventas/Compras netas del RCV como base referencial. Contabiliza los DTEs y gastos (remuneraciones, arriendos, honorarios) para una RLI exacta.`
        });
    } else if (resumenDtes.ventasNetas > 0 && Math.abs(resumenAsientos.ingresosContables - resumenDtes.ventasNetas) > 1000) {
        const diff = roundClp(resumenAsientos.ingresosContables - resumenDtes.ventasNetas);
        alertas.push({
            nivel: 'info',
            codigo: 'DIFERENCIA_INGRESOS_RCV',
            mensaje: `Los ingresos contabilizados ($${resumenAsientos.ingresosContables.toLocaleString('es-CL')}) difieren en $${Math.abs(diff).toLocaleString('es-CL')} respecto de las ventas netas RCV ($${resumenDtes.ventasNetas.toLocaleString('es-CL')}). Verifica cuentas de ingresos exentos o DTEs pendientes de contabilizar.`
        });
    }

    if (resumenF29.mesesDeclaradosCount < 12) {
        alertas.push({
            nivel: 'info',
            codigo: 'F29_INCOMPLETOS_ANIO',
            mensaje: `Solo hay ${resumenF29.mesesDeclaradosCount}/12 meses de F29 guardados en ${year} (PPM acumulado: $${ppmF29.toLocaleString('es-CL')}). Si pagaste PPMs fuera del sistema, ingrésalos en "PPM adicional / reajuste".`
        });
    }

    if (perdidaTributariaEjercicio > 0) {
        alertas.push({
            nivel: 'info',
            codigo: 'PERDIDA_TRIBUTARIA_GENERADA',
            mensaje: `El ejercicio arroja Pérdida Tributaria de $${perdidaTributariaEjercicio.toLocaleString('es-CL')}. Recuerda arrastrarla a la apertura del ejercicio ${anioTributario}.`
        });
    }

    const rawPropietarios = Array.isArray(propietarios)
        ? propietarios
        : (Array.isArray(adj.propietarios) ? adj.propietarios : []);
    const dj1947 = regMeta.codigo === REGIMEN_PRO_PYME_TRANSPARENTE
        ? buildDj1947Attribution(baseAsignableSocios, totalPpm, rawPropietarios)
        : { aplica: false, pendienteConfigurar: false, cuadradoPorcentaje: true, totalPorcentaje: 0, totalBaseAsignada: 0, totalPpmAsignado: 0, propietarios: [] };

    if (regMeta.codigo === REGIMEN_PRO_PYME_TRANSPARENTE) {
        alertas.push({
            nivel: 'info',
            codigo: 'PRO_PYME_TRANSPARENTE_DJ1947',
            mensaje: `Régimen Pro Pyme Transparente (Art. 14 D N°8): exento de IDPC. La Base Imponible ($${baseAsignableSocios.toLocaleString('es-CL')}) y el PPM ($${totalPpm.toLocaleString('es-CL')}) se asignan a los propietarios vía DJ 1947.`
        });
        if (dj1947.pendienteConfigurar) {
            alertas.push({
                nivel: 'info',
                codigo: 'DJ1947_SIN_PROPIETARIOS',
                mensaje: 'Aún no hay socios/propietarios registrados para la DJ 1947. Agrégalos en el panel DJ 1947 para emitir la atribución por RUT.'
            });
        } else if (!dj1947.cuadradoPorcentaje) {
            alertas.push({
                nivel: 'warning',
                codigo: 'DJ1947_PORCENTAJE_INCOMPLETO',
                mensaje: `La participación de propietarios en DJ 1947 suma ${dj1947.totalPorcentaje}% (debe sumar exactamente 100%).`
            });
        }
    }

    const regimen14A = regMeta.codigo === REGIMEN_GENERAL_14A
        ? buildRegimen14ARegistros({
            baseImponibleRli,
            perdidaTributariaEjercicio,
            impuestoDeterminado,
            tasaIdpc,
            datos14A: rawDatos14A
        })
        : { aplica: false, factorIpc: 0, correccionMonetariaNeta: 0, factorCreditoIdpc: 0, cpt: null, rre: null, dj1948: null };

    if (regMeta.codigo === REGIMEN_GENERAL_14A) {
        alertas.push({
            nivel: 'info',
            codigo: 'REGIMEN_14A_RRE_DJ1948',
            mensaje: `Régimen General Semi-Integrado (Art. 14 A): IDPC ${tasaIdpc}% con crédito sujeto a restitución 35% (crédito neto 65%). CPT Final: $${regimen14A.cpt.cptFinal.toLocaleString('es-CL')} · RAI: $${regimen14A.rre.rai.toLocaleString('es-CL')} · SAC: $${regimen14A.rre.sacFinal.toLocaleString('es-CL')}.`
        });
        if (regimen14A.factorIpc === 0 && regimen14A.cpt.cptInicial > 0) {
            alertas.push({
                nivel: 'warning',
                codigo: 'REGIMEN_14A_IPC_CERO',
                mensaje: 'Tienes Capital Propio Tributario inicial ingresado con variación IPC = 0%. Verifica el porcentaje IPC anual oficial (Art. 41 LIR) para reajustar CPT y RRE.'
            });
        }
    }

    const rawLineas = [
        { codigo: '1400', concepto: 'Ingresos del Giro Percibidos / Contabilizados', montoSv: ingresosTributarios, grupo: 'BASE' },
        { codigo: '1402', concepto: 'Egresos, Costos y Gastos Deducibles', montoSv: egresosTributarios, grupo: 'BASE' },
        ...(regMeta.codigo === REGIMEN_GENERAL_14A
            ? [{ codigo: '1668', concepto: '(+/-) Corrección Monetaria Neta (Art. 41 LIR)', montoSv: correccionMonetariaNeta, grupo: 'AJUSTE' }]
            : []),
        { codigo: '1410', concepto: '(+) Agregados / Gastos Rechazados (Art. 21)', montoSv: agregadosGastosRechazados, grupo: 'AJUSTE' },
        { codigo: '1412', concepto: '(-) Deducciones / Rentas Exentas', montoSv: deduccionesTributarias, grupo: 'AJUSTE' },
        { codigo: '1420', concepto: '(-) Pérdida Tributaria de Arrastre', montoSv: perdidaTributariaArrastre, grupo: 'AJUSTE' },
        { codigo: '1430', concepto: 'Base Imponible / Renta Líquida Imponible (RLI)', montoSv: baseImponibleRli, grupo: 'BASE', destacado: true },
        { codigo: '18', concepto: `Impuesto de Primera Categoría (${tasaIdpc}%)`, montoSv: impuestoDeterminado, grupo: 'IMPUESTO' },
        { codigo: '366', concepto: '(-) Créditos contra IDPC (Activo Fijo Art. 33 bis / Otros)', montoSv: creditosNoReembolsables, grupo: 'CREDITO' },
        { codigo: '36', concepto: '(-) Pagos Provisionales Mensuales (PPM del Ejercicio)', montoSv: totalPpm, grupo: 'CREDITO' },
        { codigo: '90', concepto: 'Impuesto a Pagar F22', montoSv: impuestoAPagar, grupo: 'RESULTADO', destacado: impuestoAPagar > 0 },
        { codigo: '87', concepto: 'Devolución Solicitada F22', montoSv: devolucionSolicitada, grupo: 'RESULTADO', destacado: devolucionSolicitada > 0 }
    ];

    const contraste = buildContrasteLineas(rawLineas, propuestaSii);

    return {
        anioComercial: year,
        anioTributario,
        regimen: regMeta,
        fuenteIngresos,
        parametrosAplicados: {
            tasaIdpc,
            utmDiciembre,
            utaAnual,
            perdidaArrastreAuto
        },
        resumenFuentes: {
            asientos: resumenAsientos,
            dtes: resumenDtes,
            f29: resumenF29,
            honorarios: resumenHonorarios
        },
        calculo: {
            ingresosTributarios,
            egresosTributarios,
            resultadoFinanciero,
            agregadosGastosRechazados,
            deduccionesTributarias,
            perdidaTributariaArrastre,
            baseImponibleRli,
            perdidaTributariaEjercicio,
            tasaIdpc,
            impuestoDeterminado,
            creditoActivoFijo,
            otrosCreditos,
            creditosNoReembolsables,
            impuestoNetoTrasCreditos,
            ppmF29,
            ppmAdicional,
            totalPpm,
            totalCreditos,
            saldoNeto,
            impuestoAPagar,
            devolucionSolicitada,
            baseAsignableSocios
        },
        lineasF22: contraste.lineasF22,
        contrasteEstado: contraste.contrasteEstado,
        contrasteDiferencias: contraste.contrasteDiferencias,
        dj1947,
        regimen14A,
        alertas
    };
}

module.exports = {
    REGIMEN_PRO_PYME_GENERAL,
    REGIMEN_PRO_PYME_TRANSPARENTE,
    REGIMEN_GENERAL_14A,
    REGIMEN_SEGUNDA_CATEGORIA,
    VALID_F22_STATES,
    DEFAULT_UTM_DICIEMBRE_BY_YEAR,
    DEFAULT_PRO_PYME_IDPC_RATE_BY_YEAR,
    roundClp,
    normalizeAnioComercial,
    normalizeF22Regimen,
    getRegimenMetadata,
    normalizeF22Estado,
    buildDj1947Attribution,
    buildRegimen14ARegistros,
    summarizeAsientosForYear,
    summarizeDtesForYear,
    summarizeF29ForYear,
    summarizeHonorariosForYear,
    calculateGlobalComplementarioAnual,
    calculateF22FromRecords
};
