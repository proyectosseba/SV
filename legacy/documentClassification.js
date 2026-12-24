const crypto = require('crypto');

const ALLOWED_DOCUMENT_STATES = ['sin_clasificar', 'registrado', 'clasificado', 'duplicado', 'observado'];

const ALLOWED_CLASSIFICATIONS = [
    'VENTA',
    'COMPRA',
    'DTE_YA_REGISTRADO',
    'CARTOLA',
    'REMUNERACIONES',
    'TRIBUTARIO',
    'CONTRATO',
    'RESPALDO',
    'OTRO'
];

function computeFileHash(buffer) {
    if (!buffer || !Buffer.isBuffer(buffer) || buffer.length === 0) return null;
    return crypto.createHash('sha256').update(buffer).digest('hex');
}

function findDuplicateUploadedDocument(existingDocs, { contenidoHash, nombreArchivo, excludeId } = {}) {
    if (!Array.isArray(existingDocs) || existingDocs.length === 0) return null;
    if (contenidoHash) {
        const byHash = existingDocs.find(doc =>
            doc &&
            doc.id !== excludeId &&
            doc.contenidoHash &&
            doc.contenidoHash === contenidoHash
        );
        if (byHash) return { match: byHash, reason: 'contenido_identico' };
    }
    const normalizedName = String(nombreArchivo || '').trim().toLowerCase();
    if (normalizedName) {
        const byName = existingDocs.find(doc =>
            doc &&
            doc.id !== excludeId &&
            String(doc.nombreArchivo || '').trim().toLowerCase() === normalizedName
        );
        if (byName) return { match: byName, reason: 'mismo_nombre' };
    }
    return null;
}

function defaultObservationForState({ estado, clasificacion, duplicadoDe }) {
    if (estado === 'duplicado') {
        return duplicadoDe
            ? `Documento marcado como duplicado (referencia ${duplicadoDe}).`
            : 'Documento marcado como duplicado; no se generó registro contable adicional.';
    }
    if (estado === 'registrado') {
        return 'Documento ya registrado previamente en el sistema; marcado sin duplicar.';
    }
    if (estado === 'observado') {
        return 'Documento con observación pendiente de aclaración.';
    }
    if (estado === 'clasificado') {
        return clasificacion
            ? `Documento clasificado como ${clasificacion}.`
            : 'Documento clasificado por el contador.';
    }
    return '';
}

function buildManualClassificationPatch({
    estado,
    clasificacion,
    observacion,
    duplicado,
    duplicadoDe,
    clasificadoPor
} = {}) {
    const normalizedEstado = String(estado || '').trim().toLowerCase();
    if (!ALLOWED_DOCUMENT_STATES.includes(normalizedEstado)) {
        return {
            success: false,
            error: `Estado inválido. Debe ser uno de: ${ALLOWED_DOCUMENT_STATES.join(', ')}.`
        };
    }

    const normalizedClasificacion = String(clasificacion || '').trim().toUpperCase().replace(/\s+/g, '_');
    if (normalizedClasificacion && !ALLOWED_CLASSIFICATIONS.includes(normalizedClasificacion)) {
        return {
            success: false,
            error: `Clasificación inválida. Debe ser una de: ${ALLOWED_CLASSIFICATIONS.join(', ')}.`
        };
    }

    const trimmedObservation = String(observacion || '').trim();
    if (normalizedEstado === 'observado' && !trimmedObservation) {
        return {
            success: false,
            error: 'Debes ingresar una observación al marcar un documento como observado.'
        };
    }

    const isDuplicate = Boolean(duplicado || normalizedEstado === 'duplicado');
    const finalObservation = trimmedObservation || defaultObservationForState({
        estado: normalizedEstado,
        clasificacion: normalizedClasificacion,
        duplicadoDe
    });

    const patch = {
        estado: normalizedEstado,
        clasificacion: normalizedClasificacion || (normalizedEstado === 'duplicado' ? 'DTE_YA_REGISTRADO' : 'OTRO'),
        duplicado: isDuplicate,
        observacion: finalObservation,
        clasificadoPor: String(clasificadoPor || 'contador').trim()
    };

    if (normalizedEstado === 'registrado') {
        patch.registroContable = 'registrado';
    } else if (normalizedEstado === 'duplicado') {
        patch.registroContable = 'omitido_duplicado';
    } else if (normalizedEstado === 'sin_clasificar') {
        patch.registroContable = 'pendiente';
    }

    if (duplicadoDe) {
        patch.duplicadoDe = String(duplicadoDe).trim();
    }

    return { success: true, value: patch };
}

function serializeTimestamp(value) {
    if (!value) return null;
    if (typeof value.toDate === 'function') return value.toDate().toISOString();
    if (typeof value._seconds === 'number') return new Date(value._seconds * 1000).toISOString();
    if (typeof value.seconds === 'number') return new Date(value.seconds * 1000).toISOString();
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

module.exports = {
    ALLOWED_DOCUMENT_STATES,
    ALLOWED_CLASSIFICATIONS,
    computeFileHash,
    findDuplicateUploadedDocument,
    defaultObservationForState,
    buildManualClassificationPatch,
    serializeTimestamp
};
