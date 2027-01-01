/**
 * @module herramientasPyme
 * @description Calculadoras gratuitas de captación B2B para SV Contabilidades:
 * 1) Costo Real de un Trabajador (Sueldo ↔ Costo Empleador Chile)
 * 2) Diagnóstico "¿Qué Régimen Tributario me conviene?" (14 D3 vs 14 D8 vs Honorarios vs 14 A)
 * 3) Simulador F29 Estimado del Mes (IVA + PPM)
 */

function formatClp(value) {
    const num = Math.round(Number(value) || 0);
    return '$' + num.toLocaleString('es-CL');
}

function bindContactCta(buttonId, topic) {
    const btn = document.getElementById(buttonId);
    if (!btn) return;
    btn.onclick = () => {
        if (typeof window.openContactModal === 'function') {
            window.openContactModal(topic);
        }
    };
}

function initCostoTrabajadorCalc() {
    const btn = document.getElementById('btn-calc-costo-trabajador');
    const resBox = document.getElementById('costo-trabajador-resultado');
    if (!btn || !resBox) return;

    btn.addEventListener('click', () => {
        const sueldoBase = Math.max(0, Math.round(Number(document.getElementById('ct-sueldo-base')?.value) || 0));
        const tipoContrato = document.getElementById('ct-tipo-contrato')?.value || 'indefinido';
        const incluyeGrat = (document.getElementById('ct-gratificacion')?.value || 'si') === 'si';

        if (sueldoBase <= 0) {
            alert('Ingresa un sueldo base mensual mayor a $0.');
            return;
        }

        // Parámetros referenciales Chile (pesos enteros CLP)
        const IMM_REF = 530000;
        const TOPE_GRAT_MENSUAL = Math.round((4.75 * IMM_REF) / 12);
        const gratificacion = incluyeGrat ? Math.min(Math.round(sueldoBase * 0.25), TOPE_GRAT_MENSUAL) : 0;
        const totalImponible = sueldoBase + gratificacion;

        // Aportes empleador (referenciales)
        const tasaAfcEmp = tipoContrato === 'plazo_fijo' ? 0.03 : 0.024;
        const sis = Math.round(totalImponible * 0.0149);
        const afcEmpleador = Math.round(totalImponible * tasaAfcEmp);
        const mutual = Math.round(totalImponible * 0.0095);
        const costoTotalEmpleador = totalImponible + sis + afcEmpleador + mutual;

        // Descuentos legales trabajador (referenciales: AFP prom. 11.44%, Salud 7%, AFC 0.6% indefinido)
        const afpTrab = Math.round(totalImponible * 0.1144);
        const saludTrab = Math.round(totalImponible * 0.07);
        const afcTrab = tipoContrato === 'plazo_fijo' ? 0 : Math.round(totalImponible * 0.006);
        const liquidoEstimado = Math.max(0, totalImponible - afpTrab - saludTrab - afcTrab);

        const setEl = (id, text) => {
            const el = document.getElementById(id);
            if (el) el.textContent = text;
        };
        setEl('ct-res-costo-total', formatClp(costoTotalEmpleador));
        setEl('ct-res-liquido', formatClp(liquidoEstimado));
        setEl('ct-res-imponible', formatClp(totalImponible));
        setEl('ct-res-grat', formatClp(gratificacion));
        setEl('ct-res-aportes', formatClp(sis + afcEmpleador + mutual));

        bindContactCta(
            'ct-wa-cta',
            `Cotización Plan Pyme + Remuneraciones (Sueldo base ${formatClp(sueldoBase)} / Costo ${formatClp(costoTotalEmpleador)})`
        );
        resBox.style.display = 'block';
    });
}

function initDiagnosticoRegimen() {
    const btn = document.getElementById('btn-diagnostico-regimen');
    const resBox = document.getElementById('diag-regimen-resultado');
    if (!btn || !resBox) return;

    btn.addEventListener('click', () => {
        const tipo = document.getElementById('dr-tipo')?.value || 'empresa';
        const iva = document.getElementById('dr-iva')?.value || 'si';
        const socios = document.getElementById('dr-socios')?.value || 'naturales';
        const ventas = document.getElementById('dr-ventas')?.value || 'hasta_75k';

        let titulo = '';
        let badge = '';
        let detalle = '';
        let ventajaSv = '';

        if (tipo === 'persona_natural' && iva === 'no') {
            titulo = 'Segunda Categoría (Boletas de Honorarios)';
            badge = 'Ideal para independientes';
            detalle = 'No pagas IVA mensual ni llevas contabilidad completa. Tributas en abril vía Operación Renta (IGC) aprovechando el 30% de gasto presunto y tus retenciones del 16% (2027).';
            ventajaSv = 'En nuestra plataforma controlas tus boletas, cobros bancarios y proyección de devolución de Renta en tiempo real.';
        } else if (ventas === 'sobre_75k' || socios === 'juridicas') {
            titulo = 'Régimen General Semi-Integrado (Art. 14 A)';
            badge = 'Empresas medianas o con socios jurídicos';
            detalle = 'Al superar 75.000 UF anuales o tener personas jurídicas como socias, corresponde Régimen General (tasa IDPC 27%, Corrección Monetaria Art. 41, RRE RAI/DDAN/REX/SAC y DJ 1948).';
            ventajaSv = 'SV Contabilidades opera Régimen General 14 A en su plataforma propia: F29, F22, Corrección Monetaria, CPT, RRE y exportación DJ 1948.';
        } else if (socios === 'naturales' && tipo === 'empresa') {
            if (iva === 'no') {
                titulo = 'Pro Pyme Transparente (Art. 14 D N° 8)';
                badge = 'Exento de Impuesto de 1ª Categoría (0%)';
                detalle = 'Tu empresa queda exenta de IDPC (0%), paga PPM reducido desde 0,2% y asigna la utilidad directamente a los socios (personas naturales) mediante DJ 1947.';
                ventajaSv = 'SV Contabilidades opera Pro Pyme Transparente de punta a punta, incluyendo cálculo de F29, F22 y atribución DJ 1947.';
            } else {
                titulo = 'Pro Pyme General (Art. 14 D N° 3) — o evaluar 14 D N° 8';
                badge = 'El estándar más usado por Pymes en Chile';
                detalle = 'Tributas en base a flujo de caja percibido, tasa IDPC Pyme reducida y PPM desde 0,25%. Si tus socios tienen tramos bajos de Global Complementario, también podemos evaluar Pro Pyme Transparente (14 D8).';
                ventajaSv = 'Nuestra plataforma web propia automatiza RCV, F29, Remuneraciones, Previred y F22 para ambos regímenes Pyme.';
            }
        } else {
            titulo = 'Pro Pyme General (Art. 14 D N° 3)';
            badge = 'Pyme con flujo de caja';
            detalle = 'Excelente equilibrio entre simplicidad operativa, control de IVA mensual (F29) y tasa corporativa Pyme reducida.';
            ventajaSv = 'Con nuestra plataforma propia ves tu IVA, flujo y estados financieros sin esperar al fin de mes.';
        }

        const setEl = (id, text) => {
            const el = document.getElementById(id);
            if (el) el.textContent = text;
        };
        setEl('dr-res-titulo', titulo);
        setEl('dr-res-badge', badge);
        setEl('dr-res-detalle', detalle);
        setEl('dr-res-ventaja', ventajaSv);

        bindContactCta('dr-wa-cta', `Diagnóstico de Régimen Tributario: ${titulo}`);
        resBox.style.display = 'block';
    });
}

function initSimuladorF29() {
    const btn = document.getElementById('btn-simular-f29');
    const resBox = document.getElementById('f29-sim-resultado');
    if (!btn || !resBox) return;

    btn.addEventListener('click', () => {
        const ventasNetas = Math.max(0, Math.round(Number(document.getElementById('f29s-ventas')?.value) || 0));
        const comprasNetas = Math.max(0, Math.round(Number(document.getElementById('f29s-compras')?.value) || 0));
        const remanenteAnt = Math.max(0, Math.round(Number(document.getElementById('f29s-remanente')?.value) || 0));
        const regimen = document.getElementById('f29s-regimen')?.value || 'PRO_PYME_GENERAL';

        const tasaPpm = regimen === 'PRO_PYME_TRANSPARENTE'
            ? 0.002
            : (regimen === 'REGIMEN_GENERAL' ? 0.01 : 0.0025);

        const debito = Math.round(ventasNetas * 0.19);
        const creditoMes = Math.round(comprasNetas * 0.19);
        const creditoTotal = creditoMes + remanenteAnt;
        const ivaNeto = debito - creditoTotal;
        const ivaPagar = ivaNeto > 0 ? ivaNeto : 0;
        const remanenteSig = ivaNeto < 0 ? Math.abs(ivaNeto) : 0;
        const ppm = Math.round(ventasNetas * tasaPpm);
        const totalF29 = ivaPagar + ppm;

        const setEl = (id, text) => {
            const el = document.getElementById(id);
            if (el) el.textContent = text;
        };
        setEl('f29s-res-debito', formatClp(debito));
        setEl('f29s-res-credito', formatClp(creditoTotal));
        setEl('f29s-res-iva', ivaPagar > 0 ? formatClp(ivaPagar) : `$0 (Remanente: ${formatClp(remanenteSig)})`);
        setEl('f29s-res-ppm', `${formatClp(ppm)} (${(tasaPpm * 100).toFixed(2)}%)`);
        setEl('f29s-res-total', formatClp(totalF29));

        bindContactCta('f29s-wa-cta', `Demo Plataforma SV Contabilidades desde Simulador F29 (Total estimado ${formatClp(totalF29)})`);
        resBox.style.display = 'block';
    });
}

export function initHerramientasPyme() {
    initCostoTrabajadorCalc();
    initDiagnosticoRegimen();
    initSimuladorF29();
}
