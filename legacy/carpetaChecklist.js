/**
 * @module carpetaChecklist
 * @description Checklist oficial de documentos requeridos para habilitación de Carpeta Tributaria
 *              en SV Contabilidades (Chile). Compartido entre portal web (admin), app Android y SV Assistant.
 */
'use strict';

const DEFAULT_CHECKLIST_ITEMS = Object.freeze([
    {
        id: 'carpeta_tributaria_sii',
        titulo: 'Carpeta Tributaria SII',
        descripcion: 'Carpeta tributaria electrónica para acreditar renta/tamaño (sii.cl).',
        obligatorio: true
    },
    {
        id: 'escritura_constitucion',
        titulo: 'Escritura de constitución y estatutos',
        descripcion: 'Escritura social, modificaciones y certificado de estatuto actualizado.',
        obligatorio: true
    },
    {
        id: 'certificado_vigencia',
        titulo: 'Certificado de vigencia y poderes',
        descripcion: 'Vigencia de la sociedad y facultades del representante legal.',
        obligatorio: true
    },
    {
        id: 'rut_y_cedula',
        titulo: 'e-RUT empresa y Cédula representante',
        descripcion: 'e-RUT del SII y cédula de identidad vigente por ambos lados.',
        obligatorio: true
    },
    {
        id: 'ultimos_f29_f22',
        titulo: 'Últimos F29 y último F22',
        descripcion: 'Declaraciones mensuales recientes y última Renta (si aplica).',
        obligatorio: true
    },
    {
        id: 'cartolas_bancarias',
        titulo: 'Cartolas bancarias iniciales',
        descripcion: 'Cartolas de la cuenta empresa del período en curso.',
        obligatorio: true
    }
]);

const VALID_ITEM_STATES = new Set(['pendiente', 'recibido', 'confirmado', 'observado']);

function toIsoDate(value) {
    if (!value) return null;
    if (typeof value === 'string') return value;
    if (typeof value.toDate === 'function') {
        try {
            return value.toDate().toISOString();
        } catch (_) {
            return null;
        }
    }
    if (value instanceof Date && !Number.isNaN(value.getTime())) {
        return value.toISOString();
    }
    return null;
}

function normalizeItemState(rawState) {
    const clean = String(rawState || '').trim().toLowerCase();
    if (VALID_ITEM_STATES.has(clean)) return clean;
    if (clean === 'aprobado' || clean === 'listo' || clean === 'ok') return 'confirmado';
    return 'pendiente';
}

function normalizeChecklistDoc(rawDoc = {}, uploadedDocs = []) {
    const storedMap = (rawDoc && typeof rawDoc.items === 'object' && !Array.isArray(rawDoc.items))
        ? rawDoc.items
        : {};

    const docsByChecklistId = new Map();
    if (Array.isArray(uploadedDocs)) {
        for (const doc of uploadedDocs) {
            if (!doc || !doc.checklistItemId) continue;
            const key = String(doc.checklistItemId).trim();
            if (!key) continue;
            const prev = docsByChecklistId.get(key);
            const curDate = toIsoDate(doc.fechaSubida || doc.createdAt || doc.uploadedAt) || '';
            const prevDate = prev ? (prev.fechaSubida || '') : '';
            if (!prev || curDate >= prevDate) {
                docsByChecklistId.set(key, {
                    documentoId: doc.id || doc.documentoId || null,
                    nombreArchivo: String(doc.nombreArchivo || doc.nombre || doc.fileName || '').trim() || null,
                    fechaSubida: curDate || null
                });
            }
        }
    }

    const items = DEFAULT_CHECKLIST_ITEMS.map((def) => {
        const stored = storedMap[def.id] && typeof storedMap[def.id] === 'object' ? storedMap[def.id] : {};
        const uploaded = docsByChecklistId.get(def.id) || null;
        let estado = stored.estado ? normalizeItemState(stored.estado) : 'pendiente';
        if (estado === 'pendiente' && uploaded) {
            estado = 'recibido';
        }
        return {
            id: def.id,
            titulo: def.titulo,
            descripcion: def.descripcion,
            obligatorio: def.obligatorio,
            estado,
            confirmado: estado === 'confirmado',
            nota: String(stored.nota || '').trim() || null,
            documentoId: stored.documentoId || (uploaded && uploaded.documentoId) || null,
            nombreArchivo: stored.nombreArchivo || (uploaded && uploaded.nombreArchivo) || null,
            actualizadoEn: toIsoDate(stored.actualizadoEn) || (uploaded && uploaded.fechaSubida) || null,
            confirmadoPor: String(stored.confirmadoPor || '').trim() || null
        };
    });

    let confirmados = 0;
    let recibidos = 0;
    let pendientes = 0;
    let observados = 0;
    for (const item of items) {
        if (item.estado === 'confirmado') confirmados += 1;
        else if (item.estado === 'recibido') recibidos += 1;
        else if (item.estado === 'observado') observados += 1;
        else pendientes += 1;
    }

    return {
        total: items.length,
        confirmados,
        recibidos,
        pendientes,
        observados,
        completo: items.length > 0 && confirmados === items.length,
        actualizadoEn: toIsoDate(rawDoc && rawDoc.actualizadoEn) || null,
        items
    };
}

async function loadClientChecklist(db, clienteId, uploadedDocs = []) {
    if (!db || !clienteId) {
        return normalizeChecklistDoc({}, uploadedDocs);
    }
    try {
        const docSnap = await db.doc(`clientes/${clienteId}/configuracion/carpeta_checklist`).get();
        const rawDoc = docSnap && docSnap.exists ? (docSnap.data() || {}) : {};
        return normalizeChecklistDoc(rawDoc, uploadedDocs);
    } catch (_) {
        return normalizeChecklistDoc({}, uploadedDocs);
    }
}

async function updateClientChecklistItem(db, clienteId, {
    itemId,
    estado,
    nota = null,
    updatedBy = null,
    documentoId = null,
    nombreArchivo = null
} = {}) {
    const cleanId = String(itemId || '').trim();
    const def = DEFAULT_CHECKLIST_ITEMS.find((i) => i.id === cleanId);
    if (!def) {
        return { valid: false, status: 400, code: 'INVALID_CHECKLIST_ITEM', error: 'Ítem de checklist no reconocido.' };
    }

    const nextEstado = normalizeItemState(estado);
    const ref = db.doc(`clientes/${clienteId}/configuracion/carpeta_checklist`);
    const snap = await ref.get();
    const existing = snap && snap.exists ? (snap.data() || {}) : {};
    const existingItems = (existing.items && typeof existing.items === 'object') ? { ...existing.items } : {};
    const prevItem = existingItems[cleanId] && typeof existingItems[cleanId] === 'object' ? existingItems[cleanId] : {};
    const nowIso = new Date().toISOString();

    existingItems[cleanId] = {
        ...prevItem,
        estado: nextEstado,
        nota: nota !== null && nota !== undefined ? String(nota).trim().slice(0, 240) : (prevItem.nota || null),
        documentoId: documentoId || prevItem.documentoId || null,
        nombreArchivo: nombreArchivo || prevItem.nombreArchivo || null,
        actualizadoEn: nowIso,
        confirmadoPor: nextEstado === 'confirmado' ? (updatedBy || prevItem.confirmadoPor || 'admin') : null
    };

    const payload = {
        items: existingItems,
        actualizadoEn: nowIso
    };
    await ref.set(payload, { merge: true });

    let uploadedDocs = [];
    try {
        const docsSnap = await db.collection(`clientes/${clienteId}/documentos`).get();
        uploadedDocs = docsSnap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch (_) {
        uploadedDocs = [];
    }

    return {
        valid: true,
        status: 200,
        checklist: normalizeChecklistDoc(payload, uploadedDocs)
    };
}

function formatChecklistForPrompt(checklist) {
    if (!checklist || !Array.isArray(checklist.items) || checklist.items.length === 0) return '';
    const lines = [
        `Checklist Carpeta Tributaria (${checklist.confirmados}/${checklist.total} confirmados):`
    ];
    for (const item of checklist.items) {
        const mark = item.estado === 'confirmado'
            ? '[x] Confirmado'
            : (item.estado === 'recibido'
                ? '[~] Recibido (por confirmar contador)'
                : (item.estado === 'observado' ? '[!] Observado' : '[ ] Pendiente'));
        lines.push(`${mark} - ${item.titulo}`);
    }
    return lines.join('\n');
}

module.exports = {
    DEFAULT_CHECKLIST_ITEMS,
    VALID_ITEM_STATES,
    normalizeChecklistDoc,
    loadClientChecklist,
    updateClientChecklistItem,
    formatChecklistForPrompt
};
