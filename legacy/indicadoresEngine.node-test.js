const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('./indicadoresEngine.js');

function createMemoryIndicatorStore(initialDocs = {}) {
    const docs = new Map(Object.entries(initialDocs).map(([k, v]) => [k, { ...v }]));
    return {
        docs,
        async getActual() {
            return docs.has('actual') ? { ...docs.get('actual') } : null;
        },
        async getByDate(fecha) {
            return docs.has(fecha) ? { ...docs.get(fecha) } : null;
        },
        async listHistoricalSnapshots() {
            return Array.from(docs.entries())
                .filter(([id]) => /^\d{4}-\d{2}-\d{2}$/.test(id))
                .map(([id, data]) => ({ id, ...data }))
                .sort((a, b) => b.id.localeCompare(a.id));
        },
        async setActual(data) {
            docs.set('actual', { ...data });
        },
        async setSnapshot(fecha, data) {
            docs.set(fecha, { ...data });
        }
    };
}

test('Caché vigente de UF (mismo día) y UTM (mismo mes) no dispara consulta externa', async () => {
    const store = createMemoryIndicatorStore({
        '2026-06-25': { uf: 40804, utm: 71506, fechaConsultaUf: '2026-06-25', periodoUtm: '2026-06', origen: 'automatico' },
        actual: { uf: 39100.5, utm: 69500, fechaConsultaUf: '2026-12-23', periodoUtm: '2026-12', origen: 'automatico' }
    });

    let ufCalls = 0;
    let utmCalls = 0;
    const fetchExternal = {
        async fetchUf() { ufCalls += 1; return 39200; },
        async fetchUtm() { utmCalls += 1; return 70000; }
    };

    const res = await engine.resolveIndicators({
        store,
        fetchExternal,
        now: new Date('2026-12-23T15:00:00-03:00')
    });

    assert.equal(ufCalls, 0);
    assert.equal(utmCalls, 0);
    assert.equal(res.uf, 39100.5);
    assert.equal(res.utm, 69500);
    assert.equal(res.pendienteConfirmacionManual, false);
    assert.equal(res.aviso, null);
});

test('Cambio de día en el mismo mes refresca solo UF sin volver a consultar UTM y preserva históricos', async () => {
    const store = createMemoryIndicatorStore({
        '2026-06-25': { uf: 40804, utm: 71506, fechaConsultaUf: '2026-06-25', periodoUtm: '2026-06', origen: 'automatico' },
        actual: { uf: 39100.5, utm: 69500, fechaConsultaUf: '2026-12-22', periodoUtm: '2026-12', origen: 'automatico' }
    });

    let ufCalls = 0;
    let utmCalls = 0;
    const fetchExternal = {
        async fetchUf() { ufCalls += 1; return 39125.75; },
        async fetchUtm() { utmCalls += 1; return 99999; }
    };

    const res = await engine.resolveIndicators({
        store,
        fetchExternal,
        now: new Date('2026-12-23T15:00:00-03:00')
    });

    assert.equal(ufCalls, 1);
    assert.equal(utmCalls, 0);
    assert.equal(res.uf, 39125.75);
    assert.equal(res.utm, 69500);
    assert.equal(res.fechaConsultaUf, '2026-12-23');
    assert.equal(res.periodoUtm, '2026-12');
    assert.equal(res.origen, 'automatico');
    assert.equal(store.docs.get('2026-12-23').uf, 39125.75);
    // Snapshot histórico 2026-06-25 permanece intacto
    assert.deepEqual(store.docs.get('2026-06-25').uf, 40804);
    assert.deepEqual(store.docs.get('2026-06-25').utm, 71506);
});

test('Cambio de mes refresca tanto UF como UTM y guarda snapshot del día', async () => {
    const store = createMemoryIndicatorStore({
        actual: { uf: 39125.75, utm: 69500, fechaConsultaUf: '2026-12-31', periodoUtm: '2026-12', origen: 'automatico' }
    });

    let ufCalls = 0;
    let utmCalls = 0;
    const fetchExternal = {
        async fetchUf() { ufCalls += 1; return 39200.1; },
        async fetchUtm() { utmCalls += 1; return 70100; }
    };

    const res = await engine.resolveIndicators({
        store,
        fetchExternal,
        now: new Date('2027-01-02T14:00:00-03:00')
    });

    assert.equal(ufCalls, 1);
    assert.equal(utmCalls, 1);
    assert.equal(res.uf, 39200.1);
    assert.equal(res.utm, 70100);
    assert.equal(res.fechaConsultaUf, '2027-01-02');
    assert.equal(res.periodoUtm, '2027-01');
    assert.equal(res.pendienteConfirmacionManual, false);
    assert.equal(store.docs.get('actual').utm, 70100);
    assert.equal(store.docs.get('2027-01-02').utm, 70100);
});

test('Fallo de red o dato inválido conserva último valor válido y activa flag de confirmación manual', async () => {
    const store = createMemoryIndicatorStore({
        actual: { uf: 39100.5, utm: 69500, fechaConsultaUf: '2026-12-22', periodoUtm: '2026-12', origen: 'automatico' }
    });

    // Caso 1: Fallo de red
    const resNetErr = await engine.resolveIndicators({
        store,
        fetchExternal: {
            async fetchUf() { throw new Error('ECONNRESET socket hang up'); },
            async fetchUtm() { throw new Error('ECONNRESET'); }
        },
        now: new Date('2026-12-23T15:00:00-03:00')
    });

    assert.equal(resNetErr.uf, 39100.5);
    assert.equal(resNetErr.utm, 69500);
    assert.equal(resNetErr.pendienteConfirmacionManual, true);
    assert.equal(resNetErr.aviso, 'Indicador pendiente de confirmación manual');
    assert.equal(store.docs.get('actual').uf, 39100.5, 'No debe sobrescribir actual con null/0');

    // Caso 2: Dato inválido (0 / NaN)
    const resInvalid = await engine.resolveIndicators({
        store,
        fetchExternal: {
            async fetchUf() { return 0; },
            async fetchUtm() { return NaN; }
        },
        now: new Date('2026-12-23T15:00:00-03:00')
    });

    assert.equal(resInvalid.uf, 39100.5);
    assert.equal(resInvalid.pendienteConfirmacionManual, true);
    assert.equal(store.docs.get('actual').uf, 39100.5);
});

test('Ingreso manual sobrescribe con auditoría y bloquea reemplazo automático en el mismo ciclo salvo forceSync', async () => {
    const store = createMemoryIndicatorStore({
        actual: { uf: 39100.5, utm: 69500, fechaConsultaUf: '2026-12-22', periodoUtm: '2026-12', origen: 'automatico' }
    });

    const manual = await engine.saveManualIndicators({
        store,
        uf: 39150.25,
        utm: 69650,
        fecha: '2026-12-23',
        periodo: '2026-12',
        motivo: 'Confirmado en tabla oficial SII',
        usuario: 'contador@sv.cl',
        now: new Date('2026-12-23T15:00:00-03:00')
    });

    assert.equal(manual.success, true);
    assert.equal(manual.data.origen, 'manual');
    assert.equal(manual.data.actualizadoPor, 'contador@sv.cl');
    assert.equal(manual.data.motivo, 'Confirmado en tabla oficial SII');

    let externalCalls = 0;
    const fetchExternal = {
        async fetchUf() { externalCalls += 1; return 39999; },
        async fetchUtm() { externalCalls += 1; return 79999; }
    };

    // Refresco automático en el mismo día/mes NO debe sobrescribir el valor manual
    const autoSameDay = await engine.resolveIndicators({
        store,
        fetchExternal,
        now: new Date('2026-12-23T18:00:00-03:00')
    });
    assert.equal(externalCalls, 0);
    assert.equal(autoSameDay.uf, 39150.25);
    assert.equal(autoSameDay.utm, 69650);
    assert.equal(autoSameDay.origen, 'manual');

    // Sincronización explícita (forceSync: true) sí actualiza desde la fuente externa
    const forced = await engine.resolveIndicators({
        store,
        fetchExternal,
        forceSync: true,
        now: new Date('2026-12-23T18:05:00-03:00')
    });
    assert.equal(externalCalls, 2);
    assert.equal(forced.uf, 39999);
    assert.equal(forced.utm, 79999);
    assert.equal(forced.origen, 'automatico');
});

test('Consulta de período pasado lee snapshot histórico (2026-06-25) sin llamar API externa ni alterar históricos', async () => {
    const store = createMemoryIndicatorStore({
        '2026-06-25': { uf: 40804, utm: 71506, fechaConsultaUf: '2026-06-25', periodoUtm: '2026-06', origen: 'automatico' },
        actual: { uf: 39100.5, utm: 69500, fechaConsultaUf: '2026-12-23', periodoUtm: '2026-12', origen: 'automatico' }
    });

    let externalCalls = 0;
    const res = await engine.resolveIndicators({
        store,
        fetchExternal: {
            async fetchUf() { externalCalls += 1; return 39999; },
            async fetchUtm() { externalCalls += 1; return 79999; }
        },
        periodoSolicitado: '2026-06',
        now: new Date('2026-12-23T15:00:00-03:00')
    });

    assert.equal(externalCalls, 0);
    assert.equal(res.esHistorico, true);
    assert.equal(res.snapshotId, '2026-06-25');
    assert.equal(res.uf, 40804);
    assert.equal(res.utm, 71506);
});

test('Reintento corto y failover a fuente alterna registran motivo redactado sin activar confirmación manual', async () => {
    const warnings = [];
    const mockLogger = { warn: (msg) => warnings.push(msg) };

    const sources = [
        { name: 'primaria-lenta', buildUrl: () => 'https://primaria.invalid/uf', parseValue: (j) => j.valor },
        { name: 'alterna-ok', buildUrl: () => 'https://alterna.invalid/uf', parseValue: (j) => j.data.value }
    ];

    let primariaCalls = 0;
    let alternaCalls = 0;
    const fetchImpl = async (url) => {
        if (url.includes('primaria.invalid')) {
            primariaCalls += 1;
            const err = new Error('This operation was aborted');
            err.name = 'AbortError';
            throw err;
        }
        alternaCalls += 1;
        return {
            ok: true,
            status: 200,
            async json() { return { data: { value: 41614.21 } }; }
        };
    };

    const result = await engine.fetchIndicatorWithFailover('uf', {
        sources,
        retriesPerSource: 1,
        retryDelayMs: 1,
        fetchImpl,
        logger: mockLogger
    });

    assert.equal(primariaCalls, 2, 'Debe hacer 1 intento inicial + 1 reintento corto en la fuente primaria');
    assert.equal(alternaCalls, 1, 'Debe hacer failover a la fuente alterna');
    assert.equal(result.value, 41614.21);
    assert.equal(result.source, 'alterna-ok');
    assert.equal(warnings.length, 2);
    assert.ok(warnings[0].includes('motivo=timeout'));
    assert.equal(warnings[0].includes('https://'), false, 'El log redactado no debe exponer URLs crudas');
});

test('Fallo en todas las fuentes (HTTP 503 y parseo) registra motivos redactados y conserva actual', async () => {
    const warnings = [];
    const mockLogger = { warn: (msg) => warnings.push(msg) };
    const sources = [
        { name: 'src-http503', buildUrl: () => 'https://a.invalid/uf', parseValue: (j) => j.v },
        { name: 'src-parse', buildUrl: () => 'https://b.invalid/uf', parseValue: (j) => j.v }
    ];

    const fetchImpl = async (url) => {
        if (url.includes('a.invalid')) {
            return { ok: false, status: 503, async json() { return {}; } };
        }
        return {
            ok: true,
            status: 200,
            async json() { throw new SyntaxError('Unexpected token < in JSON'); }
        };
    };

    const store = createMemoryIndicatorStore({
        actual: { uf: 40804, utm: 71506, fechaConsultaUf: '2026-06-24', periodoUtm: '2026-06', origen: 'automatico' }
    });
    const fetcher = engine.createDefaultExternalFetcher({
        sources,
        retriesPerSource: 0,
        retryDelayMs: 0,
        fetchImpl,
        logger: mockLogger
    });

    const res = await engine.resolveIndicators({
        store,
        fetchExternal: fetcher,
        forceSync: true,
        now: new Date('2026-12-23T15:00:00-03:00'),
        logger: mockLogger
    });

    assert.equal(res.uf, 40804);
    assert.equal(res.utm, 71506);
    assert.equal(res.pendienteConfirmacionManual, true);
    assert.equal(res.aviso, 'Indicador pendiente de confirmación manual');
    assert.ok(warnings.some(w => w.includes('motivo=http_503')));
    assert.ok(warnings.some(w => w.includes('motivo=parse_error')));
});

test('GET /api/admin/indicadores envía Cache-Control: no-store', () => {
    const fs = require('fs');
    const path = require('path');
    const serverSrc = fs.readFileSync(path.join(__dirname, 'server.js'), 'utf8');
    const match = serverSrc.match(/app\.get\('\/api\/admin\/indicadores'[\s\S]{0,180}/);
    assert.ok(match && match[0].includes("res.set('Cache-Control', 'no-store')"));
});

