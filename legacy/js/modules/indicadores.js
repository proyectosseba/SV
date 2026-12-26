const CACHE_KEY = 'sv_indicadores_cache_v1';
const FETCH_TIMEOUT_MS = 6000;

function formatCurrency(value, isCLP = true) {
    if (isCLP) {
        return new Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(value);
    }
    return value;
}

function extractIndicators(data) {
    if (!data || typeof data !== 'object') return null;
    const uf = Number(data.uf && data.uf.valor);
    const utm = Number(data.utm && data.utm.valor);
    const dolar = Number(data.dolar && data.dolar.valor);
    const euro = Number(data.euro && data.euro.valor);
    if (![uf, utm, dolar, euro].every((v) => Number.isFinite(v) && v > 0)) {
        return null;
    }
    return { uf, utm, dolar, euro };
}

function readCachedIndicators() {
    try {
        const raw = localStorage.getItem(CACHE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || ![parsed.uf, parsed.utm, parsed.dolar, parsed.euro].every((v) => Number.isFinite(Number(v)) && Number(v) > 0)) {
            return null;
        }
        return {
            uf: Number(parsed.uf),
            utm: Number(parsed.utm),
            dolar: Number(parsed.dolar),
            euro: Number(parsed.euro),
            updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null
        };
    } catch (_) {
        return null;
    }
}

function writeCachedIndicators(values) {
    try {
        localStorage.setItem(CACHE_KEY, JSON.stringify({
            ...values,
            updatedAt: new Date().toISOString()
        }));
    } catch (_) {
        // Ignora errores de almacenamiento (modo privado o cuota llena)
    }
}

function renderIndicators(container, values, { fromCache = false } = {}) {
    const suffix = fromCache
        ? '<span style="font-size: 11px; color: var(--color-text-muted); margin-left: 6px;">(último valor)</span>'
        : '';

    container.innerHTML = `
        <div class="d-flex align-items-center gap-2">
            <span style="font-weight: 600; color: var(--color-secondary);">UF:</span>
            <span style="font-weight: 700; color: var(--color-primary);">${formatCurrency(values.uf)}</span>
        </div>
        <div class="d-flex align-items-center gap-2">
            <span style="font-weight: 600; color: var(--color-secondary);">UTM:</span>
            <span style="font-weight: 700; color: var(--color-primary);">${formatCurrency(values.utm)}</span>
        </div>
        <div class="d-flex align-items-center gap-2">
            <span style="font-weight: 600; color: var(--color-secondary);">Dólar:</span>
            <span style="font-weight: 700; color: var(--color-primary);">${formatCurrency(values.dolar)}</span>
        </div>
        <div class="d-flex align-items-center gap-2">
            <span style="font-weight: 600; color: var(--color-secondary);">Euro:</span>
            <span style="font-weight: 700; color: var(--color-primary);">${formatCurrency(values.euro)}</span>
        </div>
        ${suffix}
    `;
}

export async function initIndicadores() {
    const container = document.getElementById('indicadores-top-bar');
    if (!container) return;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS) : null;

    try {
        const response = await fetch('https://mindicador.cl/api', controller ? { signal: controller.signal } : undefined);
        if (!response.ok) throw new Error('Error de red');
        const data = await response.json();
        const values = extractIndicators(data);
        if (!values) throw new Error('Datos de indicadores inválidos');

        writeCachedIndicators(values);
        renderIndicators(container, values, { fromCache: false });
    } catch (error) {
        console.warn('No se pudieron actualizar los indicadores en vivo:', error && error.name ? error.name : 'network_error');
        const cached = readCachedIndicators();
        if (cached) {
            renderIndicators(container, cached, { fromCache: true });
            return;
        }
        container.innerHTML = '<span style="color: #dc3545;">Indicadores no disponibles en este momento</span>';
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
}
