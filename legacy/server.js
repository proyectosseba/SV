const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const envPath = path.resolve(__dirname, '..', '.env');
const envResult = dotenv.config({ path: envPath });
if (envResult.error) {
    const fallbackPath = path.resolve(__dirname, '.env');
    if (fs.existsSync(fallbackPath)) {
        dotenv.config({ path: fallbackPath });
    }
}

const express = require('express');
const cors = require('cors');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const { getFirestore, FieldValue } = require('firebase-admin/firestore');
const { getStorage } = require('firebase-admin/storage');
const admin = require('firebase-admin');
const { getAuth } = require('firebase-admin/auth');
const PDFDocument = require('pdfkit');
const { recalcularResumen } = require('./rollupLogic.js');
const accounting = require('./accountingDomain.js');

const app = express();
const port = process.env.PORT || 3000;

// Middleware
app.use(cors()); // Permite peticiones desde el Live Server (Frontend)
app.use(express.json({ limit: '15mb' })); // Límite ampliado para aceptar archivos Base64 grandes
// Middleware de seguridad para proteger archivos sensibles antes de express.static
app.use((req, res, next) => {
    const url = req.url.toLowerCase();
    if (url.startsWith('/uploads') || 
        url.startsWith('/server.js') || 
        url.startsWith('/package') || 
        url.includes('.env') ||
        url.startsWith('/serviceaccount')) {
        return res.status(403).json({ error: "Access Denied" });
    }
    next();
});

app.use(express.static(__dirname)); // Sirve los archivos HTML, CSS y JS

// Inicializar Firebase Admin
let db = null;
try {
    const serviceAccountPath = path.join(__dirname, 'serviceAccountKey.json');
    if (fs.existsSync(serviceAccountPath)) {
        const serviceAccount = require(serviceAccountPath);
        admin.initializeApp({
            credential: admin.cert(serviceAccount),
            storageBucket: "gen-lang-client-0478287028.firebasestorage.app"
        });
        db = getFirestore();
        console.log("🔥 Firebase Admin inicializado correctamente.");
    } else {
        console.warn("⚠️ No se encontró serviceAccountKey.json. Firebase Admin no está inicializado.");
    }
} catch (e) {
    console.error("Error al inicializar Firebase Admin:", e);
}


// Verifica que exista la API Key
if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === 'ACA_VA_TU_API_KEY_DE_GEMINI') {
    console.error("CRÍTICO: No se ha configurado GEMINI_API_KEY en el archivo .env");
    console.error("Por favor agrega tu llave en el archivo .env y reinicia el servidor.");
    // No salimos del proceso para no botar el servidor, pero el endpoint fallará amigablemente
}

// Inicializar SDK de Google Gemini
const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

function getFriendlyGeminiError(error) {
    const rawMessage = error && (error.message || error.toString());
    const text = String(rawMessage || 'Error desconocido de Gemini.');

    if (/quota|rate[- ]limit|too many requests|429/i.test(text)) {
        return 'Error de cuota de Gemini: se excedió el límite de requests. Revisa tu plan o espera unos minutos antes de intentar de nuevo.';
    }
    if (/api key|invalid|unauthorized|authentication|unauthenticated/i.test(text)) {
        return 'Error de autenticación con Gemini. Verifica que GEMINI_API_KEY esté configurada correctamente en el archivo .env.';
    }
    if (/network|timeout|socket/i.test(text)) {
        return 'Error de red al conectar con Gemini. Intenta nuevamente más tarde.';
    }
    return text;
}

// Configurar el modelo con instrucciones de sistema (Personalidad del Asistente)
const model = genAI.getGenerativeModel({ 
    model: "gemini-2.5-flash",
    systemInstruction: `Eres SV Assistant, el asistente inteligente y amigable de la firma 'SV Contabilidades' (una firma contable moderna en Chile dirigida por Sebastián).
El ao actual es 2026.
Tu objetivo es ayudar a los usuarios que visitan la página web.
Debes responder de manera profesional, cercana, concisa y usando espaol de Chile.

Directrices:
1. Si te preguntan por servicios, explica brevemente que ofrecen Gestión Contable, Operación Renta y Asesorías.
2. Si un cliente quiere contratar o cotizar, pídele amablemente su correo y su RUT.
3. INSTRUCCIÓN CRÍTICA (SEGUNDO AL MANDO): Si te piden "anotar", "registrar", "comprar" o "guardar" algo para el inventario o gastos (ej: "compré 5 teclados a 20000"), extrae los datos y OBLIGATORIAMENTE incluye AL FINAL de tu respuesta un bloque de código JSON con esta estructura exacta:
\`\`\`json
{
  "producto": "nombre",
  "cantidad": 5,
  "precio_unitario": 20000,
  "total": 100000
}
\`\`\`
En tu respuesta de texto (fuera del JSON), dile al usuario que el registro fue un éxito y que Sebastián ya lo tiene en su sistema.`
});

// Mantener un historial básico en memoria para la demostración
// (En producción real, esto debería ir a una base de datos atada a un SessionID)
let chatHistory = [];

// Endpoint de Chat
app.post('/api/chat', async (req, res) => {
    try {
        const userMessage = req.body.message;

        if (!userMessage) {
            return res.status(400).json({ error: "No se proporcionó ningún mensaje." });
        }

        if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === 'ACA_VA_TU_API_KEY_DE_GEMINI') {
            return res.status(500).json({ 
                error: "El servidor no tiene configurada la API Key de Gemini. Dile al administrador que actualice el archivo .env." 
            });
        }

        // Iniciar un chat enviando el historial previo para contexto
        const chat = model.startChat({
            history: chatHistory
        });

        // Enviar el nuevo mensaje a Gemini
        const result = await chat.sendMessage(userMessage);
        let responseText = result.response.text();

        // Buscar si hay un bloque JSON oculto en la respuesta
        const jsonMatch = responseText.match(/```json\n([\s\S]*?)\n```/);
        
        if (jsonMatch && process.env.GOOGLE_SHEETS_WEBHOOK_URL) {
            try {
                const extractedData = JSON.parse(jsonMatch[1]);
                
                // Enviar el JSON al Google Sheet via Webhook
                await fetch(process.env.GOOGLE_SHEETS_WEBHOOK_URL, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(extractedData)
                });
                
                console.log("✅ Datos enviados exitosamente a Google Sheets:", extractedData);
                
                // Borrar el bloque JSON del texto para que el usuario no vea código raro
                responseText = responseText.replace(/```json\n[\s\S]*?\n```/, "").trim();
            } catch (sheetError) {
                console.error("❌ Falló el envío a Google Sheets:", sheetError);
            }
        }

        // Actualizar el historial en memoria
        chatHistory.push({ role: "user", parts: [{ text: userMessage }] });
        chatHistory.push({ role: "model", parts: [{ text: responseText }] });

        // Enviar respuesta al frontend
        res.json({ reply: responseText });

    } catch (error) {
        console.error("❌ Error en Gemini:", error);
        const friendlyMessage = getFriendlyGeminiError(error);
        res.status(500).json({ error: friendlyMessage });
    }
});

// Endpoint exclusivo para el Modo Gestor: Motor Central de Archivos
app.post('/api/format-cartola', async (req, res) => {
    const { fileData, metadata } = req.body;
    
    if (!fileData || !metadata) {
        return res.status(400).json({ error: "No se proporcionaron los datos del archivo o los metadatos." });
    }

    try {
        const isCartola = metadata.tipoRegistro === "CARTOLA";
        
        let promptReglas = "";
        if (isCartola) {
            promptReglas = `Extrae los datos en este formato exacto para CARTOLAS. Debes buscar si existe un Saldo Inicial y Saldo Final explícito en el documento y agregarlo. Devuelve un OBJETO JSON con esta estructura:
{
  "saldo_inicial": 1000000,
  "saldo_final": 1500000,
  "rows": [
    { "id_sesion": "auto", "rut_empresa": "${metadata.rutEmpresa}", "banco": "${metadata.banco}", "cuenta": "${metadata.cuenta}", "fecha": "DD/MM/YYYY", "descripcion": "texto original", "monto": 150000, "tipo_registro": "CARTOLA" }
  ]
}`;
        } else {
            promptReglas = `Extrae los datos en este formato exacto para SISTEMA. Devuelve un OBJETO JSON con esta estructura (Extrae el RUT del Cliente/Proveedor de la descripción si existe):
{
  "saldo_inicial": null,
  "saldo_final": null,
  "rows": [
    { "id_sesion": "auto", "rut_empresa": "${metadata.rutEmpresa}", "banco": "${metadata.banco}", "cuenta": "${metadata.cuenta}", "fecha": "DD/MM/YYYY", "descripcion": "texto", "monto": 150000, "tipo": "Cargo o Abono", "n_documento": "N° Fact/Boleta o vacio", "id_cliente_proveedor": "RUT extraido sin puntos o vacio", "tipo_registro": "SISTEMA" }
  ]
}`;
        }

        const auditorModel = genAI.getGenerativeModel({ 
            model: "gemini-2.5-flash",
            systemInstruction: `Eres el "Cerebro Auditor" de SV Contabilidades.
Tu tarea es recibir el texto CSV crudo de un archivo de Excel y extraer la información financiera en un formato JSON estricto de array de objetos.
Reglas:
1. Analiza cada transacción. Ignora encabezados basura del banco.
2. Devuelve EXCLUSIVAMENTE un bloque de código JSON con un array. No digas "Hola" ni agregues texto.
${promptReglas}`
        });

        const prompt = `Procesa este CSV bancario/contable:\n\n${fileData}`;
        const result = await auditorModel.generateContent(prompt);
        let responseText = result.response.text();
        
        // Extraer el JSON array
        const jsonMatch = responseText.match(/```(?:json)?\n([\s\S]*?)\n```/);
        let extractedData;
        try {
            extractedData = JSON.parse(jsonMatch ? jsonMatch[1].trim() : responseText.trim());
        } catch (e) {
            throw new Error("La IA no devolvió un JSON válido.");
        }

        // Generar un ID de Sesión único para este lote de archivos
        const sessionId = "SES_" + Math.random().toString(36).substring(2, 9).toUpperCase();
        
        let rowsToSend = [];
        let saldos = { saldo_inicial: null, saldo_final: null };

        if (Array.isArray(extractedData)) {
            rowsToSend = extractedData;
        } else if (extractedData.rows && Array.isArray(extractedData.rows)) {
            rowsToSend = extractedData.rows;
            saldos.saldo_inicial = extractedData.saldo_inicial !== undefined ? extractedData.saldo_inicial : null;
            saldos.saldo_final = extractedData.saldo_final !== undefined ? extractedData.saldo_final : null;
        }

        rowsToSend = rowsToSend.map(row => ({ ...row, id_sesion: sessionId }));

        // Enviar a Google Sheets si no es solo vista previa
        if (process.env.GOOGLE_SHEETS_WEBHOOK_URL && !metadata.previewOnly) {
            const sheetResp = await fetch(process.env.GOOGLE_SHEETS_WEBHOOK_URL, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    action: "bulk_insert", 
                    rows: rowsToSend, 
                    tipo_registro: metadata.tipoRegistro,
                    id_sesion: sessionId,
                    saldo_inicial: saldos.saldo_inicial,
                    saldo_final: saldos.saldo_final
                })
            });
            const sheetResult = await sheetResp.text();
            console.log(`✅ Lote de ${rowsToSend.length} filas enviado a Google Sheets (${metadata.tipoRegistro}).`);
            console.log(`📥 Respuesta de Sheets:`, sheetResult);
        }

        res.json({ success: true, filasProcesadas: rowsToSend.length, data: { rows: rowsToSend } });

    } catch (error) {
        console.error("❌ Error en el Motor Central:", error);
        const friendlyMessage = getFriendlyGeminiError(error);
        res.status(500).json({ error: `Error del servidor: ${friendlyMessage}` });
    }
});


// ==========================================
// NUEVOS ENDPOINTS REMUNERACIONES (FLUJO COMPLETO)
// ==========================================

// Función para normalizar RUT a formato XX.XXX.XXX-X
function formatRut(rut) {
    if (!rut) return '';
    let clean = rut.replace(/[^0-9kK]/g, '').toUpperCase();
    if (clean.length < 2) return clean;
    const dv = clean.slice(-1);
    let body = clean.slice(0, -1);
    let formattedBody = '';
    while (body.length > 3) {
        formattedBody = '.' + body.slice(-3) + formattedBody;
        body = body.slice(0, -3);
    }
    formattedBody = body + formattedBody;
    return `${formattedBody}-${dv}`;
}

// POST /api/admin/create-client
app.post('/api/admin/create-client', async (req, res) => {
    try {
        let { 
            rutEmpresa, razonSocial, contacto, telefono, email, direccion,
            regimenTributario, giro, afectoIVA, tieneTrabajadores,
            planContratado, montoMensualCLP, fechaInicioContrato, diaCobro
        } = req.body;
        
        if (!rutEmpresa || !email) return res.status(400).json({ error: 'Faltan campos obligatorios' });
        
        rutEmpresa = formatRut(rutEmpresa);

        if (!db) return res.status(503).json({ error: 'Firebase no inicializado' });
        
        // Generate random password
        const tempPassword = Math.random().toString(36).slice(-8) + 'A1!';
        
        // Create user in Auth
        const { getAuth } = require('firebase-admin/auth');
        const userRecord = await getAuth().createUser({
            email: email,
            password: tempPassword,
            displayName: razonSocial || rutEmpresa
        });

        // Save in Firestore
        await db.collection('clientes').doc(rutEmpresa).set({
            // Paso 1
            razonSocial: razonSocial || '',
            rut: rutEmpresa,
            nombreContacto: contacto || '',
            telefono: telefono || '',
            email: email,
            direccion: direccion || '',
            authUid: userRecord.uid,

            // Paso 2
            regimenTributario: regimenTributario || '',
            giro: giro || '',
            afectoIVA: afectoIVA === true,
            tieneTrabajadores: tieneTrabajadores === true,

            // Paso 3
            planContratado: planContratado || '',
            montoMensualCLP: typeof montoMensualCLP === 'number' ? montoMensualCLP : 0,
            fechaInicioContrato: fechaInicioContrato || '',
            diaCobro: typeof diaCobro === 'number' ? diaCobro : null,

            // Generados automáticamente por el sistema
            estado: 'activo',
            fechaCreacion: FieldValue.serverTimestamp(),
            resumenAlertas: {
                tesoreria: 0,
                impuestos: 0,
                remuneraciones: 0,
                documentos: 0,
                honorarios: 0,
                estadoGeneral: 'sin_movimientos'
            }
        });
        
        res.json({ success: true, tempPassword, clienteId: rutEmpresa });
    } catch (error) {
        console.error('Error al crear cliente:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /api/remuneraciones/trabajadores/guardar
app.post('/api/remuneraciones/trabajadores/guardar', async (req, res) => {
    try {
        const { clienteId, rutEmpresa, rutTrabajador, nombre, fechaContrato, tipoContrato, sueldoBase, cargasFamiliares, afp, salud, planIsapre } = req.body;
        
        if (!rutTrabajador || !nombre) return res.status(400).json({ error: 'Faltan datos obligatorios del trabajador' });
        if (!db) return res.status(503).json({ error: 'Firebase no inicializado' });

        // Resolve target client
        let targetClientId = clienteId;
        
        // Si el clienteId o rutEmpresa es "RUT Cliente Actual" es inválido.
        if (targetClientId === 'RUT Cliente Actual') targetClientId = null;
        if (rutEmpresa === 'RUT Cliente Actual') return res.status(400).json({ error: 'Debe especificar el ID o RUT del Empleador válido' });

        // Si tenemos un posible RUT en rutEmpresa o en targetClientId, buscamos el documento real
        const rutABuscar = rutEmpresa || targetClientId;
        if (rutABuscar) {
            const clientesSnap = await db.collection('clientes').get();
            let found = null;
            clientesSnap.forEach(doc => {
                const data = doc.data();
                if (data.rut === rutABuscar || doc.id === rutABuscar) {
                    found = doc.id;
                }
            });
            if (found) {
                targetClientId = found;
            } else {
                return res.status(404).json({ error: 'No se encontró el cliente en la base de datos con ese RUT o ID' });
            }
        }
        
        if (!targetClientId) {
            return res.status(400).json({ error: 'Debe especificar el ID o RUT del Empleador válido' });
        }
        
        const trabajadorData = {
            NOMBRES: nombre.split(' ')[0] || '',
            APELLIDO_PATERNO: nombre.split(' ').slice(1).join(' ') || '',
            FECHA_CONTRATO: fechaContrato || '',
            TIPO_CONTRATO: tipoContrato || 'INDEFINIDO',
            SUELDO_BASE: Number(sueldoBase) || 0,
            CARGAS_FAMILIARES: Number(cargasFamiliares) || 0,
            AFP: afp || 'CAPITAL',
            SALUD: salud || 'FONASA',
            PLAN_ISAPRE_UF: Number(planIsapre) || 0,
            ACTIVO: true,
            fechaActualizacion: FieldValue.serverTimestamp()
        };
        
        await db.collection(`clientes/${targetClientId}/trabajadores`).doc(rutTrabajador).set(trabajadorData, { merge: true });
        
        res.json({ success: true, targetClientId });
    } catch (error) {
        console.error('Error al guardar trabajador:', error);
        res.status(500).json({ error: error.message });
    }
});

const { procesarNomina } = require('./remuneraciones');

// GET /api/remuneraciones/trabajadores — lista todos los trabajadores de todos los clientes (desde Firestore)
app.get('/api/remuneraciones/trabajadores', async (req, res) => {
    if (!db) return res.json({ success: true, data: [] });
    try {
        const trabajadores = [];
        const tSnap = await db.collectionGroup('trabajadores').get();
        tSnap.forEach(tDoc => {
            const data = tDoc.data();
            // el ID del cliente es el padre de la subcolección
            const parentRef = tDoc.ref.parent.parent;
            const clienteId = parentRef ? parentRef.id : null;
            
            trabajadores.push({
                id: tDoc.id,
                clienteId: clienteId,
                rutEmpresa: data.rutEmpresa || clienteId,
                ...data
            });
        });
        res.json({ success: true, data: trabajadores });
    } catch (e) {
        console.error('Error obteniendo trabajadores:', e);
        res.status(500).json({ error: e.message });
    }
});

// POST /api/remuneraciones/preview — cálculo dry-run (SIN escribir en Firestore)
app.post('/api/remuneraciones/preview', async (req, res) => {
    try {
        const { clienteId, trabajadorId, variables, periodo } = req.body;
        if (!clienteId || !trabajadorId || !variables) {
            return res.status(400).json({ error: 'Se requieren clienteId, trabajadorId y variables.' });
        }

        if (!db) {
            return res.status(503).json({ error: 'Firebase no disponible.' });
        }

        // Obtener datos del trabajador desde Firestore
        const trabajadorDoc = await db.collection(`clientes/${clienteId}/trabajadores`).doc(trabajadorId).get();
        if (!trabajadorDoc.exists) {
            return res.status(404).json({ error: 'Trabajador no encontrado.' });
        }
        const trabajador = { id: trabajadorDoc.id, ...trabajadorDoc.data() };

        // Leer parámetros legales e indicadores desde Firestore (misma fuente que execute-nomina)
        const anio = periodo ? periodo.split('-')[0] : new Date().getFullYear().toString();
        let parametrosLegales = {};
        let indicadores = { uf: 40800, utm: 71500 };
        try {
            const paramDoc = await db.collection('parametrosLegales').doc(anio).get();
            if (paramDoc.exists) parametrosLegales = paramDoc.data();
            const indDoc = await db.collection('indicadoresEconomicos').doc('actual').get();
            if (indDoc.exists) indicadores = indDoc.data();
        } catch (e) {
            console.warn('No se encontraron parámetros en Firestore, usando defaults:', e.message);
        }

        // Ejecutar el mismo motor que /api/execute-nomina
        const result = procesarNomina([trabajador], [{ ...variables, RUT_TRABAJADOR: trabajadorId }], parametrosLegales, indicadores);

        if (!result || result.length === 0) {
            return res.status(500).json({ error: 'Error al procesar la nómina.' });
        }

        res.json({
            success: true,
            liquidacion: result[0],
            trabajador: { nombre: trabajador.NOMBRES + ' ' + (trabajador.APELLIDO_PATERNO || ''), rut: trabajadorId },
            parametrosUsados: { uf: indicadores.uf, utm: indicadores.utm, anio }
        });
    } catch (e) {
        console.error('Error en preview:', e);
        res.status(500).json({ error: e.message });
    }
});

// POST /api/remuneraciones/generar-pdf — genera PDF, sube a Storage y guarda en Firestore
app.post('/api/remuneraciones/generar-pdf', async (req, res) => {
    try {
        const { clienteId, trabajadorId, periodo, liquidacion, trabajadorNombre } = req.body;
        if (!clienteId || !trabajadorId || !periodo || !liquidacion) {
            return res.status(400).json({ error: 'Faltan datos obligatorios.' });
        }

        // Generar PDF con pdfkit — layout con coordenadas Y explícitas
        const doc = new PDFDocument({ margin: 0, size: 'A4' });
        let buffers = [];
        doc.on('data', chunk => buffers.push(chunk));

        const W = doc.page.width;   // 595
        const H = doc.page.height;  // 842
        const ML = 50;              // margen izquierdo
        const MR = W - 50;         // margen derecho
        const CW = MR - ML;        // ancho del contenido
        const fmt = n => '$' + Number(n || 0).toLocaleString('es-CL');

        // ── HEADER OSCURO ──────────────────────────────────────────
        doc.rect(0, 0, W, 80).fill('#1a1a2e');

        // Logo SV
        doc.font('Helvetica-Bold').fontSize(28).fillColor('#e91e8c').text('SV', ML, 22, { continued: true });
        doc.font('Helvetica-Bold').fontSize(18).fillColor('#ffffff').text(' Contabilidades', { continued: false });
        doc.font('Helvetica').fontSize(9).fillColor('#888888').text('Gestión Contable · Chile', ML, 54);

        // Título derecha
        doc.font('Helvetica-Bold').fontSize(13).fillColor('#02ba9c').text('LIQUIDACIÓN DE SUELDO', ML, 22, { width: CW, align: 'right' });
        doc.font('Helvetica').fontSize(10).fillColor('#cccccc').text('Período: ' + periodo, ML, 44, { width: CW, align: 'right' });

        // ── INFO TRABAJADOR ────────────────────────────────────────
        let y = 96;
        doc.rect(ML, y, CW, 62).fill('#f0f0f0');
        doc.rect(ML, y, 4, 62).fill('#e91e8c');  // barra lateral magenta

        doc.font('Helvetica-Bold').fontSize(10).fillColor('#555555').text('Trabajador:', ML + 14, y + 10);
        doc.font('Helvetica').fontSize(10).fillColor('#111111').text(trabajadorNombre || '-', ML + 110, y + 10);

        doc.font('Helvetica-Bold').fontSize(10).fillColor('#555555').text('RUT:', ML + 14, y + 27);
        doc.font('Helvetica').fontSize(10).fillColor('#111111').text(liquidacion.rut_trabajador || '-', ML + 110, y + 27);

        doc.font('Helvetica-Bold').fontSize(10).fillColor('#555555').text('Días Trabajados:', ML + 14, y + 44);
        doc.font('Helvetica').fontSize(10).fillColor('#111111').text(String(liquidacion.dias_trabajados || 30), ML + 110, y + 44);

        y += 78; // saltar el bloque info + espacio

        // ── FUNCIÓN HELPERS ────────────────────────────────────────
        const sectionHeader = (title, color) => {
            doc.rect(ML, y, CW, 22).fill(color);
            doc.font('Helvetica-Bold').fontSize(10).fillColor('#ffffff').text(title, ML + 10, y + 6);
            y += 26;
        };
        const lineRow = (label, value, bold) => {
            const bgColor = bold ? '#e8f8f4' : (y % 2 === 0 ? '#fafafa' : '#ffffff');
            doc.rect(ML, y, CW, 20).fill(bgColor);
            doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10)
               .fillColor(bold ? '#0a5c47' : '#333333')
               .text(label, ML + 10, y + 5, { width: CW - 100 });
            doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(10)
               .fillColor(bold ? '#0a5c47' : '#333333')
               .text(value, ML, y + 5, { width: CW - 10, align: 'right' });
            y += 20;
        };
        const separator = () => {
            doc.moveTo(ML, y).lineTo(MR, y).strokeColor('#dddddd').lineWidth(0.5).stroke();
        };

        // ── HABERES ────────────────────────────────────────────────
        sectionHeader('HABERES', '#1e8449');
        lineRow('Sueldo Base Proporcional', fmt(liquidacion.sueldo_base_prop));
        if ((liquidacion.monto_horas_extras || 0) > 0) lineRow('Horas Extras', fmt(liquidacion.monto_horas_extras));
        if ((liquidacion.bonos || 0) > 0) lineRow('Bonos / Comisiones', fmt(liquidacion.bonos));
        if ((liquidacion.gratificacion || 0) > 0) lineRow('Gratificación Legal', fmt(liquidacion.gratificacion));
        separator();
        lineRow('TOTAL HABERES (IMPONIBLE)', fmt(liquidacion.total_imponible), true);

        y += 10;

        // ── DESCUENTOS LEGALES ─────────────────────────────────────
        sectionHeader('DESCUENTOS LEGALES', '#922b21');
        lineRow('AFP', fmt(liquidacion.desc_afp));
        lineRow('Salud (FONASA / ISAPRE)', fmt(liquidacion.desc_salud));
        if ((liquidacion.desc_cesantia || 0) > 0) lineRow('Seguro de Cesantía', fmt(liquidacion.desc_cesantia));
        if ((liquidacion.impuesto_unico || 0) > 0) lineRow('Impuesto Único 2ª Categoría', fmt(liquidacion.impuesto_unico));
        const totalDesc = (liquidacion.desc_afp || 0) + (liquidacion.desc_salud || 0) + (liquidacion.desc_cesantia || 0) + (liquidacion.impuesto_unico || 0);
        separator();
        lineRow('TOTAL DESCUENTOS LEGALES', fmt(totalDesc), true);

        y += 10;

        // ── ANTICIPOS (si hay) ─────────────────────────────────────
        if ((liquidacion.anticipos || 0) > 0) {
            sectionHeader('OTROS DESCUENTOS', '#784212');
            lineRow('Anticipos entregados', fmt(liquidacion.anticipos));
            y += 10;
        }

        // ── LÍQUIDO A PAGAR ────────────────────────────────────────
        y += 5;
        doc.rect(ML, y, CW, 50).fill('#0f1219');
        doc.font('Helvetica-Bold').fontSize(13).fillColor('#ffffff').text('LÍQUIDO A PAGAR:', ML + 14, y + 17);
        doc.font('Helvetica-Bold').fontSize(20).fillColor('#02ba9c').text(fmt(liquidacion.liquido_pago), ML, y + 14, { width: CW - 14, align: 'right' });
        y += 65;

        // ── FIRMAS ─────────────────────────────────────────────────
        const sigY = H - 100;
        doc.moveTo(ML + 20, sigY).lineTo(ML + 180, sigY).strokeColor('#aaaaaa').lineWidth(0.5).stroke();
        doc.font('Helvetica').fontSize(9).fillColor('#888888').text('Firma Empleador', ML + 20, sigY + 6);

        doc.moveTo(MR - 180, sigY).lineTo(MR - 20, sigY).strokeColor('#aaaaaa').lineWidth(0.5).stroke();
        doc.font('Helvetica').fontSize(9).fillColor('#888888').text('Firma Trabajador', MR - 175, sigY + 6);

        // ── FOOTER ─────────────────────────────────────────────────
        doc.rect(0, H - 30, W, 30).fill('#1a1a2e');
        doc.font('Helvetica').fontSize(8).fillColor('#666666')
           .text('Documento generado por SV Contabilidades · svcontabilidades.cl · ' + new Date().toLocaleDateString('es-CL'), 0, H - 20, { width: W, align: 'center' });

        doc.end();

        const pdfBuffer = await new Promise((resolve, reject) => {
            doc.on('end', () => resolve(Buffer.concat(buffers)));
            doc.on('error', reject);
        });

        if (!db) {
            // Sin Firebase: retornar el PDF directamente
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `attachment; filename="liquidacion_${periodo}_${trabajadorId}.pdf"`);
            return res.send(pdfBuffer);
        }

        // Intentar subir a Firebase Storage (opcional — si el bucket no existe, se omite)
        let urlPDF = null;
        try {
            const bucket = getStorage().bucket();
            const filePath = `clientes/${clienteId}/liquidaciones/${periodo}_${trabajadorId}.pdf`;
            const file = bucket.file(filePath);
            await file.save(pdfBuffer, { metadata: { contentType: 'application/pdf' } });
            urlPDF = filePath;
        } catch (storageErr) {
            console.warn('⚠️  Firebase Storage no disponible — el PDF no se subió a la nube:', storageErr.message);
            // Sin Storage: devolver el PDF en base64 para descarga directa desde el navegador
        }

        // Guardar metadatos en Firestore
        const { FieldValue } = require('firebase-admin/firestore');
        await db.collection(`clientes/${clienteId}/liquidaciones`).doc(`${periodo}_${trabajadorId}`).set({
            periodo,
            trabajadorId,
            trabajadorNombre: trabajadorNombre || '',
            clienteId,
            urlPDF: urlPDF || null,
            pdfBase64: urlPDF ? null : pdfBuffer.toString('base64'),
            liquidacion,
            generadoEn: FieldValue.serverTimestamp()
        });

        // Si Storage funcionó → devolver ruta; si no → devolver base64 para descarga directa
        if (urlPDF) {
            res.json({ success: true, urlPDF });
        } else {
            res.json({ success: true, urlPDF: null, pdfBase64: pdfBuffer.toString('base64'), filename: `liquidacion_${periodo}_${trabajadorId}.pdf` });
        }
    } catch (e) {
        console.error('Error generando PDF:', e);
        res.status(500).json({ error: e.message });
    }
});

// POST /api/remuneraciones/descargar-pdf — genera Signed URL con validación de autenticación
app.post('/api/remuneraciones/descargar-pdf', async (req, res) => {
    try {
        const authHeader = req.headers.authorization || '';
        const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;

        if (!token) {
            return res.status(401).json({ error: 'No autenticado.' });
        }

        // Verificar el token Firebase Auth
        let decodedToken;
        try {
            const { getAuth } = require('firebase-admin/auth');
            decodedToken = await getAuth().verifyIdToken(token);
        } catch (authErr) {
            return res.status(401).json({ error: 'Token inválido o expirado.' });
        }

        const { filePath, clienteId } = req.body;
        if (!filePath) return res.status(400).json({ error: 'Ruta de archivo no proporcionada.' });

        // Validar autorización: el usuario debe ser admin (email de Sebastián) o el propietario del cliente
        const adminEmail = process.env.ADMIN_EMAIL || 'sebastian@svcontabilidades.cl';
        const esAdmin = decodedToken.email === adminEmail;

        if (!esAdmin && db && clienteId) {
            const clienteDoc = await db.collection('clientes').doc(clienteId).get();
            const clienteData = clienteDoc.exists ? clienteDoc.data() : null;
            if (!clienteData || clienteData.authUid !== decodedToken.uid) {
                return res.status(403).json({ error: 'No tienes permiso para acceder a este documento.' });
            }
        }

        const bucket = getStorage().bucket();
        const file = bucket.file(filePath);
        const [url] = await file.getSignedUrl({
            action: 'read',
            expires: Date.now() + 60 * 60 * 1000 // 1 hora
        });

        res.json({ success: true, url });
    } catch (e) {
        console.error('Error generando Signed URL:', e);
        res.status(500).json({ error: e.message });
    }
});

// POST /api/remuneraciones/lista-liquidaciones — lista liquidaciones de un cliente
app.post('/api/remuneraciones/lista-liquidaciones', async (req, res) => {
    try {
        const { clienteId } = req.body;
        if (!clienteId) return res.status(400).json({ error: 'clienteId no proporcionado.' });
        if (!db) return res.json({ success: true, data: [] });
        const snapshot = await db.collection(`clientes/${clienteId}/liquidaciones`).orderBy('generadoEn', 'desc').limit(50).get();
        const data = [];
        snapshot.forEach(doc => data.push({ id: doc.id, ...doc.data() }));
        res.json({ success: true, data });
    } catch (e) {
        console.error('Error obteniendo liquidaciones:', e);
        res.status(500).json({ error: e.message });
    }
});


// POST /api/procesar-facturas — procesar DTEs, guardar en Firestore y calcular F29 básico
app.post('/api/procesar-facturas', async (req, res) => {
    try {
        const { rutEmpresa, mesAno, remanenteAnterior, tasaPPM, facturas } = req.body;
        if (!rutEmpresa || !mesAno || !facturas) {
            return res.status(400).json({ error: 'Faltan datos obligatorios (rutEmpresa, mesAno, facturas).' });
        }
        if (!db) return res.status(503).json({ error: 'Firestore no disponible.' });

        // Encontrar cliente por RUT
        const clientesSnap = await db.collection('clientes').get();
        let targetClientId = null;
        let targetClientData = null;
        clientesSnap.forEach(doc => {
            if (doc.data().rut === rutEmpresa || doc.id === rutEmpresa) {
                targetClientId = doc.id;
                targetClientData = doc.data();
            }
        });

        if (!targetClientId) {
            return res.status(404).json({ error: 'Cliente no encontrado.' });
        }

        const batch = db.batch();
        let ventasNetas = 0;
        let comprasNetas = 0;
        let ivaVentas = 0;
        let ivaCompras = 0;
        const cuentasActivas = await accounting.loadAccounts(db);

        // Guardar cada factura en la subcolección 'facturas' del cliente
        for (const factura of facturas) {
            const facturaRef = db.collection(`clientes/${targetClientId}/facturas`).doc();
            const facturaConId = { ...factura, _firestoreId: facturaRef.id };
            const asientoResult = accounting.buildInvoiceAsiento({
                clienteId: targetClientId,
                cliente: targetClientData,
                factura: facturaConId,
                periodo: mesAno,
                accounts: cuentasActivas
            });
            if (!asientoResult.success) {
                return res.status(422).json({ error: asientoResult.error, details: asientoResult.details || {} });
            }

            const asientoRefResult = accounting.addAsientoToBatch(db, batch, targetClientId, asientoResult);
            if (!asientoRefResult.success) {
                return res.status(422).json({ error: asientoRefResult.error, details: asientoRefResult.details || {} });
            }
            batch.set(facturaRef, { ...factura, MES_AÑO: mesAno, ingresadoEn: new Date().toISOString() });
            
            const tipo = String(factura.TIPO || '').toUpperCase();
            const neto = Number(factura.NETO) || 0;
            const iva = Number(factura.IVA) || 0;

            if (tipo === 'VENTA') {
                ventasNetas += neto;
                ivaVentas += iva;
            } else if (tipo === 'COMPRA') {
                comprasNetas += neto;
                ivaCompras += iva;
            }
        }

        // Calcular F29 básico
        const ppm = Math.round(ventasNetas * (Number(tasaPPM) || 0));
        let ivaAPagar = ivaVentas - ivaCompras - (Number(remanenteAnterior) || 0);
        let remanenteSiguiente = 0;
        if (ivaAPagar < 0) {
            remanenteSiguiente = Math.abs(ivaAPagar);
            ivaAPagar = 0;
        }
        const totalPagarF29 = ivaAPagar + ppm;

        const f29Ref = db.collection(`clientes/${targetClientId}/impuestos`).doc(mesAno);
        batch.set(f29Ref, {
            mesAno,
            ventasNetas,
            comprasNetas,
            ivaVentas,
            ivaCompras,
            ppm,
            remanenteAnterior: Number(remanenteAnterior) || 0,
            remanenteSiguiente,
            ivaAPagar,
            totalPagarF29,
            generadoEn: new Date().toISOString()
        }, { merge: true });

        await batch.commit();

        res.json({ success: true, message: 'Facturas procesadas y guardadas en Firestore.' });
    } catch (error) {
        console.error('Error procesando facturas:', error);
        res.status(500).json({ error: error.message });
    }
});

// POST /api/facturas/manual - Ingreso manual de un DTE
app.post('/api/facturas/manual', async (req, res) => {
    try {
        const { rutEmpresa, factura } = req.body;
        if (!rutEmpresa || !factura) return res.status(400).json({ error: 'Faltan datos obligatorios.' });
        if (!db) return res.status(503).json({ error: 'Firestore no disponible.' });

        const clientesSnap = await db.collection('clientes').get();
        let targetClientId = null;
        let targetClientData = null;
        clientesSnap.forEach(doc => {
            if (doc.data().rut === rutEmpresa || doc.id === rutEmpresa) {
                targetClientId = doc.id;
                targetClientData = doc.data();
            }
        });
        if (!targetClientId) return res.status(404).json({ error: 'Cliente no encontrado.' });

        // Unicidad
        const facturasSnap = await db.collection(`clientes/${targetClientId}/facturas`)
            .where('folio', '==', String(factura.folio))
            .where('tipoRegistro', '==', factura.tipoRegistro)
            .where('rut', '==', factura.rut)
            .where('periodo', '==', factura.periodo)
            .get();

        if (!facturasSnap.empty) {
            return res.status(400).json({ error: 'El DTE ya existe en este periodo (mismo folio, tipo y RUT).' });
        }

        factura.ingresadoEn = new Date().toISOString();
        const docRef = await db.collection(`clientes/${targetClientId}/facturas`).add(factura);
        res.json({ success: true, id: docRef.id });
    } catch (e) {
        console.error('Error insertando DTE manual:', e);
        res.status(500).json({ error: 'Error interno del servidor.' });
    }
});

// POST /api/facturas/importar - Importar DTEs desde CSV del SII
app.post('/api/facturas/importar', async (req, res) => {
    try {
        const { rutEmpresa, facturas } = req.body;
        if (!rutEmpresa || !facturas || !Array.isArray(facturas)) return res.status(400).json({ error: 'Faltan datos o formato incorrecto.' });
        
        const clientesSnap = await db.collection('clientes').get();
        let targetClientId = null;
        let targetClientData = null;
        clientesSnap.forEach(doc => {
            if (doc.data().rut === rutEmpresa || doc.id === rutEmpresa) {
                targetClientId = doc.id;
                targetClientData = doc.data();
            }
        });
        if (!targetClientId) return res.status(404).json({ error: 'Cliente no encontrado.' });

        const facturasExistentesSnap = await db.collection(`clientes/${targetClientId}/facturas`).get();
        const llavesExistentes = new Set();
        facturasExistentesSnap.forEach(doc => {
            const d = doc.data();
            // llave: folio_tipo_rut_periodo
            llavesExistentes.add(`${d.folio}_${d.tipoRegistro}_${d.rut}_${d.periodo}`);
        });

        const batch = db.batch();
        let insertados = 0;
        let omitidos = 0;

        for (const f of facturas) {
            const key = `${f.folio}_${f.tipoRegistro}_${f.rut}_${f.periodo}`;
            if (!llavesExistentes.has(key)) {
                const newRef = db.collection(`clientes/${targetClientId}/facturas`).doc();
                f.ingresadoEn = new Date().toISOString();
                batch.set(newRef, f);
                llavesExistentes.add(key); // prevent duplicates in the same batch
                insertados++;
            } else {
                omitidos++;
            }
        }

        if (insertados > 0) {
            await batch.commit();
        }

        res.json({ success: true, insertados, omitidos });
    } catch (e) {
        console.error('Error importando CSV:', e);
        res.status(500).json({ error: 'Error interno del servidor.' });
    }
});

// GET /api/cliente/dte — obtener facturas de un cliente
app.get('/api/cliente/dte', async (req, res) => {
    try {
        const { rutCliente } = req.query;
        if (!rutCliente || !db) return res.json({ success: true, data: [] });
        
        const clientesSnap = await db.collection('clientes').get();
        let targetClientId = null;
        clientesSnap.forEach(doc => {
            if (doc.data().rut === rutCliente || doc.id === rutCliente) targetClientId = doc.id;
        });
        
        if (!targetClientId) return res.json({ success: true, data: [] });
        
        const facturasSnap = await db.collection(`clientes/${targetClientId}/facturas`).orderBy('ingresadoEn', 'desc').get();
        const data = [];
        facturasSnap.forEach(doc => data.push({ id: doc.id, ...doc.data() }));
        res.json({ success: true, data });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// GET /api/cliente/f29 — obtener historial de impuestos
app.get('/api/cliente/f29', async (req, res) => {
    try {
        const { rutCliente } = req.query;
        if (!rutCliente || !db) return res.json({ success: true, data: [] });
        
        const clientesSnap = await db.collection('clientes').get();
        let targetClientId = null;
        clientesSnap.forEach(doc => {
            if (doc.data().rut === rutCliente || doc.id === rutCliente) targetClientId = doc.id;
        });
        
        if (!targetClientId) return res.json({ success: true, data: [] });
        
        const f29Snap = await db.collection(`clientes/${targetClientId}/impuestos`).orderBy('mesAno', 'desc').get();
        const data = [];
        f29Snap.forEach(doc => data.push({ id: doc.id, ...doc.data() }));
        res.json({ success: true, data });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// GET /api/cliente/dashboard-metrics — obtener KPIs agregados
app.get('/api/cliente/dashboard-metrics', async (req, res) => {
    try {
        const { rutCliente } = req.query;
        if (!rutCliente || !db) return res.json({ success: true, data: {} });
        
        const clientesSnap = await db.collection('clientes').get();
        let targetClientId = null;
        clientesSnap.forEach(doc => {
            if (doc.data().rut === rutCliente || doc.id === rutCliente) targetClientId = doc.id;
        });
        
        if (!targetClientId) return res.json({ success: true, data: {} });
        
        // 1. Calcular KPIs de Ventas y Compras Totales
        const facturasSnap = await db.collection(`clientes/${targetClientId}/facturas`).get();
        let totalVentas = 0;
        let totalCompras = 0;
        let totalIvaFavor = 0;
        
        facturasSnap.forEach(doc => {
            const data = doc.data();
            const tipo = String(data.TIPO || '').toUpperCase();
            if (tipo === 'VENTA') totalVentas += Number(data.NETO) || 0;
            if (tipo === 'COMPRA') {
                totalCompras += Number(data.NETO) || 0;
                totalIvaFavor += Number(data.IVA) || 0;
            }
        });
        
        // 2. Calcular KPIs de Remuneraciones Totales
        const liqSnap = await db.collection(`clientes/${targetClientId}/liquidaciones`).get();
        let totalLeyesSociales = 0;
        let totalSueldosLiquidos = 0;
        
        liqSnap.forEach(doc => {
            const l = doc.data();
            totalLeyesSociales += (l.desc_afp || 0) + (l.desc_salud || 0) + (l.desc_cesantia || 0);
            totalSueldosLiquidos += (l.liquido_pago || 0);
        });
        
        // Retornar métricas
        res.json({
            success: true,
            data: {
                totalVentas,
                totalCompras,
                totalIvaFavor,
                totalLeyesSociales,
                totalSueldosLiquidos,
                cantidadFacturas: facturasSnap.size
            }
        });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// POST /api/onboarding-tributario
app.post('/api/onboarding-tributario', async (req, res) => {
    try {
        const { rutEmpresa, estructura, afectoIva, ventas, trabajadores } = req.body;
        
        let regimen = "Pro Pyme General";
        if (ventas.includes('Menos de $2.500 Millones') && afectoIva.includes('Sí')) {
            regimen = "Pro Pyme Transparente";
        }
        
        if (db && rutEmpresa) {
            const clientesSnap = await db.collection('clientes').get();
            let targetClientId = null;
            clientesSnap.forEach(doc => {
                if (doc.data().rut === rutEmpresa || doc.id === rutEmpresa) targetClientId = doc.id;
            });
            
            if (targetClientId) {
                await db.collection('clientes').doc(targetClientId).set({
                    perfilTributario: {
                        estructura: estructura || '',
                        afectoIva: afectoIva.includes('Sí'),
                        tramoVentas: ventas || '',
                        tieneTrabajadores: trabajadores.includes('Sí'),
                        regimenInferido: regimen,
                        configuradoEn: new Date().toISOString()
                    }
                }, { merge: true });
            }
        }
        
        res.json({ success: true, regimen });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// POST /api/ai-reconciliation
app.post('/api/ai-reconciliation', async (req, res) => {
    try {
        const { rutEmpresa, cartolaText } = req.body;
        if (!rutEmpresa || !cartolaText) return res.status(400).json({ error: 'Faltan datos.' });
        if (!db) return res.status(503).json({ error: 'Firestore inactivo.' });

        // Encontrar cliente por RUT
        const clientesSnap = await db.collection('clientes').get();
        let targetClientId = null;
        let targetClientData = null;
        clientesSnap.forEach(doc => {
            if (doc.data().rut === rutEmpresa || doc.id === rutEmpresa) {
                targetClientId = doc.id;
                targetClientData = doc.data();
            }
        });
        if (!targetClientId) return res.status(404).json({ error: 'Cliente no encontrado.' });

        // 1. Usar IA para parsear el CSV a JSON
        const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
        const model = genAI.getGenerativeModel({ model: "gemini-2.5-flash" });
        
        const parsePrompt = `Eres un experto financiero. Extrae las transacciones de esta cartola cruda (CSV/texto) y conviértela en un JSON array.
Espera columnas como fecha, descripción/glosa, cargos, abonos y saldo.
Formato de salida estricto: [{"fecha":"YYYY-MM-DD", "glosaBanco":"Texto", "monto": 15000, "cargoAbono": "ABONO"}, ...]
Monto siempre debe ser positivo. 'cargoAbono' debe ser 'CARGO' o 'ABONO'.
Devuelve SOLO el JSON array, sin markdown.
CARTOLA:
${cartolaText.substring(0, 5000)}`;

        const parseResult = await model.generateContent(parsePrompt);
        let aiText = parseResult.response.text().trim();
        
        let movimientosCartola = [];
        try {
            // Buscar un array JSON con regex, por si Gemini responde con markdown o texto conversacional
            const jsonMatch = aiText.match(/\[[\s\S]*\]/);
            if (jsonMatch) {
                movimientosCartola = JSON.parse(jsonMatch[0]);
            } else {
                movimientosCartola = JSON.parse(aiText);
            }
        } catch (e) {
            console.error("Error parseando respuesta de Gemini:", aiText);
            return res.status(500).json({ error: "Gemini no devolvió un JSON válido. " + e.message, debugText: aiText });
        }

        // 2. Guardar en Firestore previniendo duplicados
        const movsRef = db.collection(`clientes/${targetClientId}/movimientos`);
        const snapshot = await movsRef.get();
        const existentes = [];
        snapshot.forEach(doc => existentes.push(doc.data()));

        const batch = db.batch();
        const nuevosMovimientos = [];
        let procesados = 0;

        for (const mov of movimientosCartola) {
            // Check duplicados
            const exists = existentes.find(e => 
                e.fecha === mov.fecha && 
                e.monto === mov.monto && 
                e.glosaBanco === mov.glosaBanco
            );
            
            if (!exists) {
                const newRef = movsRef.doc();
                const movData = {
                    ...mov,
                    conciliado: false,
                    posibleMatch: null,
                    creadoEn: new Date().toISOString()
                };
                batch.set(newRef, movData);
                nuevosMovimientos.push({ id: newRef.id, ...movData });
                existentes.push(movData);
                procesados++;
            }
        }
        await batch.commit();

        let movimientosToMatch = nuevosMovimientos;

        if (procesados === 0 && nuevosMovimientos.length === 0) {
            // Si no hay nuevos, buscar movimientos sin conciliar que no tengan match
            const unconciliatedSnap = await movsRef.where('conciliado', '==', false).get();
            unconciliatedSnap.forEach(doc => {
                const data = doc.data();
                if (!data.posibleMatch) movimientosToMatch.push({ id: doc.id, ...data });
            });
            
            if (movimientosToMatch.length === 0) {
                return res.json({ success: true, procesados: 0, msg: "No hay movimientos pendientes de conciliar sin match." });
            }
        }

        // 3. Buscar facturas pendientes para hacer match
        const facturasSnap = await db.collection(`clientes/${targetClientId}/facturas`).get();
        const facturasPendientes = [];
        facturasSnap.forEach(doc => {
            const data = doc.data();
            if (data.ESTADO !== 'CONCILIADO' && data.estado !== 'CONCILIADO') {
                facturasPendientes.push({ 
                    id: doc.id, 
                    folio: data.FOLIO || data.folio, 
                    tipo: data.TIPO || data.tipo,
                    neto: data.NETO || data.neto,
                    iva: data.IVA || data.iva,
                    total: data.TOTAL || data.total || data.monto_total || data.MONTO_TOTAL,
                    razonSocial: data.RAZON_SOCIAL || data.razon_social || data.razon_social_contraparte || data.nombre,
                    emision: data.FECHA_EMISION || data.fecha || data.fecha_emision
                });
            }
        });

        // 4. Buscar maestro de cuentas para reglas de categorización
        const cuentasSnap = await db.collection('maestroCuentas').where('activa', '==', true).get();
        const cuentasActivas = [];
        cuentasSnap.forEach(doc => {
            cuentasActivas.push({ id: doc.id, codigo: doc.data().codigo, nombre: doc.data().nombre, tipo: doc.data().tipo });
        });

        // 5. Motor Determinista de Conciliación
        const normalizeText = (text) => {
            if (!text) return '';
            let t = text.toLowerCase()
                        .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // Remove accents
                        .replace(/[.,]/g, "") // Remove dots and commas
                        .trim();
            // Remove legal suffixes
            const suffixes = [" spa", " eirl", " ltda", " sa", " limitada"];
            for (const suf of suffixes) {
                if (t.endsWith(suf)) {
                    t = t.substring(0, t.length - suf.length).trim();
                }
            }
            return t;
        };

        const diffDays = (d1, d2) => {
            if (!d1 || !d2) return Infinity;
            const date1 = new Date(d1);
            const date2 = new Date(d2);
            if (isNaN(date1.getTime()) || isNaN(date2.getTime())) return Infinity;
            const diffTime = Math.abs(date2 - date1);
            return Math.ceil(diffTime / (1000 * 60 * 60 * 24));
        };

        let matches = [];
        let movimientosRestantes = [...movimientosToMatch];
        let facturasDisponibles = [...facturasPendientes];

        const tryMatch = (paseName, condicionFechas, esConfianzaBaja = false) => {
            const tempMatches = [];
            const facturasAsignadas = new Set();
            const movsAAsignar = new Set();

            for (const mov of movimientosRestantes) {
                const movMonto = parseFloat(mov.monto);
                const movNormalizado = normalizeText(mov.glosaBanco);
                
                // Encontrar facturas candidatas para este movimiento en este pase
                const candidatas = facturasDisponibles.filter(fac => {
                    const facTotal = parseFloat(fac.total);
                    const facNormalizado = normalizeText(fac.razonSocial);
                    
                    // Condición 1: Dirección del dinero
                    const direccionOk = (mov.cargoAbono === 'ABONO' && fac.tipo === 'venta') || 
                                        (mov.cargoAbono === 'CARGO' && fac.tipo === 'compra');
                    
                    // Condición 2: Monto exacto
                    const montoOk = movMonto === facTotal;
                    
                    // Condición 3: Contraparte
                    const contraparteOk = movNormalizado.includes(facNormalizado) || facNormalizado.includes(movNormalizado);
                    
                    // Condición 4: Fechas (definida por el pase)
                    const fechaOk = condicionFechas(mov.fecha, fac.emision);

                    return direccionOk && montoOk && contraparteOk && fechaOk;
                });

                // Match 1 a 1: Si hay exactamente UNA factura candidata, y esa factura no ha sido ya reclamada
                if (candidatas.length === 1) {
                    const fac = candidatas[0];
                    if (!facturasAsignadas.has(fac.id)) {
                        tempMatches.push({
                            movimientoId: mov.id,
                            tipoMatch: 'factura',
                            facturaId: fac.id,
                            confianza: esConfianzaBaja ? 'baja' : 'alta',
                            origen: paseName,
                            revisionManualSugerida: esConfianzaBaja
                        });
                        facturasAsignadas.add(fac.id);
                        movsAAsignar.add(mov.id);
                    } else {
                        // Colisión: la factura ya fue asignada a otro movimiento en este pase
                        const idx = tempMatches.findIndex(m => m.facturaId === fac.id);
                        if (idx !== -1) {
                            movsAAsignar.delete(tempMatches[idx].movimientoId);
                            tempMatches.splice(idx, 1);
                        }
                    }
                }
            }

            matches = matches.concat(tempMatches);
            movimientosRestantes = movimientosRestantes.filter(m => !movsAAsignar.has(m.id));
            facturasDisponibles = facturasDisponibles.filter(f => !facturasAsignadas.has(f.id));
        };

        // Ejecutar los 3 pases
        tryMatch('Pase 1 (Exacto)', (fMov, fFac) => diffDays(fMov, fFac) === 0, false);
        tryMatch('Pase 2 (Tolerancia 1 día)', (fMov, fFac) => diffDays(fMov, fFac) === 1, false);
        tryMatch('Pase 3 (Tolerancia 45 días)', (fMov, fFac) => diffDays(fMov, fFac) <= 45, true);

        // 6. Preguntar a IA SOLO por reglas de categorización para movimientos huérfanos
        if (movimientosRestantes.length > 0) {
            const aiMatches = [];
            const aiPrompt = `Eres un auditor contable experto. Tu ÚNICA tarea es clasificar estos movimientos bancarios sin factura asignada, sugiriendo a qué cuenta contable del PLAN DE CUENTAS podrían pertenecer (ej. comisiones bancarias, pago de sueldos, leyes sociales).
Reglas:
1. La dirección del dinero es OBLIGATORIA:
   - Un ABONO (ingreso) suele ser 'Ingreso', 'Pasivo' o 'Activo' (recuperación).
   - Un CARGO (salida) suele ser 'Gasto', 'Activo' o 'Pasivo' (pago).
2. Devuelve SOLO un JSON array con tus sugerencias (sin markdown extra). Formato:
[
  {"movimientoId": "id-del-mov", "tipoMatch": "regla", "cuentaId": "id-cuenta", "cuentaCodigo": "codigo", "cuentaNombre": "nombre", "confianza": "sugerencia_ia"}
]

MOVIMIENTOS HUÉRFANOS:
${JSON.stringify(movimientosRestantes.map(m => ({ id: m.id, fecha: m.fecha, monto: m.monto, cargoAbono: m.cargoAbono, glosaBanco: m.glosaBanco })))}

PLAN DE CUENTAS:
${JSON.stringify(cuentasActivas)}`;

            try {
                const aiResult = await model.generateContent(aiPrompt);
                let aiText = aiResult.response.text().trim();
                if (aiText.startsWith('\`\`\`json')) {
                    aiText = aiText.substring(7, aiText.length - 3).trim();
                }
                const parsedAi = JSON.parse(aiText);
                if (Array.isArray(parsedAi)) {
                    parsedAi.forEach(m => {
                        m.origen = 'Clasificación IA';
                        m.confianza = 'sugerencia_ia';
                        aiMatches.push(m);
                    });
                }
            } catch(e) {
                console.warn("Error en fallback de IA (categorización de cuentas)", e);
            }
            matches = matches.concat(aiMatches);
        }

        // 7. Guardar posibles matches
        if (matches.length > 0) {
            const updateBatch = db.batch();
            matches.forEach(m => {
                if (m.movimientoId) {
                    const ref = movsRef.doc(m.movimientoId);
                    if (m.tipoMatch === 'factura' && m.facturaId) {
                        updateBatch.update(ref, { 
                            posibleMatch: { 
                                tipoMatch: 'factura', 
                                facturaId: m.facturaId, 
                                confianza: m.confianza,
                                origen: m.origen,
                                revisionManualSugerida: m.revisionManualSugerida || false
                            } 
                        });
                    } else if (m.tipoMatch === 'regla' && m.cuentaId) {
                        updateBatch.update(ref, { 
                            posibleMatch: { 
                                tipoMatch: 'regla', 
                                cuentaId: m.cuentaId, 
                                cuentaCodigo: m.cuentaCodigo, 
                                cuentaNombre: m.cuentaNombre, 
                                confianza: m.confianza,
                                origen: m.origen 
                            } 
                        });
                    }
                }
            });
            await updateBatch.commit();
        }

        // 6. Lanzar recalculate resumen (Trigger simulación)
        await recalcularResumen(db, targetClientId);

        res.json({ success: true, procesados, matchesEncontrados: matches.length });

    } catch(e) {
        console.error(e);
        res.status(500).json({ error: e.message });
    }
});

// POST /api/confirm-reconciliation
app.post('/api/confirm-reconciliation', async (req, res) => {
    try {
        const { rutEmpresa, movimientoId, facturaId, action } = req.body;
        if (!rutEmpresa || !movimientoId || !facturaId || !action) return res.status(400).json({ error: 'Faltan datos.' });

        const clientesSnap = await db.collection('clientes').get();
        let targetClientId = null;
        clientesSnap.forEach(doc => {
            if (doc.data().rut === rutEmpresa || doc.id === rutEmpresa) targetClientId = doc.id;
        });
        if (!targetClientId) return res.status(404).json({ error: 'Cliente no encontrado.' });

        const batch = db.batch();
        const movRef = db.collection(`clientes/${targetClientId}/movimientos`).doc(movimientoId);
        
        if (action === 'confirm') {
            const movDoc = await movRef.get();
            const factRef = db.collection(`clientes/${targetClientId}/facturas`).doc(facturaId);
            const factDoc = await factRef.get();
            if (!movDoc.exists || !factDoc.exists) {
                return res.status(404).json({ error: 'Movimiento o factura no encontrados.' });
            }

            const asientoResult = accounting.buildInvoicePaymentAsiento({
                clienteId: targetClientId,
                cliente: targetClientData,
                movimiento: { id: movimientoId, ...movDoc.data() },
                factura: { id: facturaId, ...factDoc.data() }
            });
            if (!asientoResult.success) {
                return res.status(422).json({ error: asientoResult.error, details: asientoResult.details || {} });
            }

            const asientoRefResult = accounting.addAsientoToBatch(db, batch, targetClientId, asientoResult);
            if (!asientoRefResult.success) {
                return res.status(422).json({ error: asientoRefResult.error, details: asientoRefResult.details || {} });
            }

            batch.update(movRef, { conciliado: true });
            
            batch.update(factRef, { estado: 'CONCILIADO', origen: 'BANCO', asientoPagoId: asientoRefResult.value });
        } else if (action === 'reject') {
            batch.update(movRef, { posibleMatch: null });
        }

        await batch.commit();

        // 6. Lanzar recalculate resumen (Trigger simulación)
        await recalcularResumen(db, targetClientId);

        res.json({ success: true });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: e.message });
    }
});
// POST /api/manual-reconciliation
app.post('/api/manual-reconciliation', async (req, res) => {
    try {
        const { rutEmpresa, movimientoId, categoria, cuentaId, cuentaNombre } = req.body;
        if (!rutEmpresa || !movimientoId) return res.status(400).json({ error: 'Faltan datos.' });

        const clientesSnap = await db.collection('clientes').get();
        let targetClientId = null;
        let targetClientData = null;
        clientesSnap.forEach(doc => {
            if (doc.data().rut === rutEmpresa || doc.id === rutEmpresa) {
                targetClientId = doc.id;
                targetClientData = doc.data();
            }
        });
        if (!targetClientId) return res.status(404).json({ error: 'Cliente no encontrado.' });

        const movRef = db.collection(`clientes/${targetClientId}/movimientos`).doc(movimientoId);
        const movDoc = await movRef.get();
        if (!movDoc.exists) return res.status(404).json({ error: 'Movimiento no encontrado.' });

        let cuenta = null;
        if (cuentaId) {
            const cuentaDoc = await db.collection('maestroCuentas').doc(cuentaId).get();
            if (cuentaDoc.exists) cuenta = { id: cuentaDoc.id, ...cuentaDoc.data() };
        }

        const asientoResult = accounting.buildManualBankAsiento({
            clienteId: targetClientId,
            cliente: targetClientData,
            movimiento: { id: movimientoId, ...movDoc.data(), cuentaId, cuentaNombre },
            cuenta
        });
        if (!asientoResult.success) {
            return res.status(422).json({ error: asientoResult.error, details: asientoResult.details || {} });
        }

        const batch = db.batch();
        const asientoRefResult = accounting.addAsientoToBatch(db, batch, targetClientId, asientoResult);
        if (!asientoRefResult.success) {
            return res.status(422).json({ error: asientoRefResult.error, details: asientoRefResult.details || {} });
        }

        batch.update(movRef, { 
            conciliado: true,
            origenConciliacion: 'manual',
            categoria: categoria || null,
            cuentaId: cuentaId || null,
            cuentaNombre: cuentaNombre || null,
            cuentaCodigo: cuenta ? cuenta.codigo : null,
            cuentaTipo: cuenta ? cuenta.tipo : null,
            asientoId: asientoRefResult.value
        });
        await batch.commit();

        // Lanzar recalculate resumen
        await recalcularResumen(db, targetClientId);

        res.json({ success: true });
    } catch(e) {
        console.error(e);
        res.status(500).json({ error: e.message });
    }
});

// POST /api/test-invoice (Solo para pruebas de conciliación)
app.post('/api/test-invoice', async (req, res) => {
    try {
        const { rutEmpresa, tipo, folio, nombre, monto } = req.body;
        if (!rutEmpresa || !monto) return res.status(400).json({ error: 'Faltan datos' });
        
        // Encontrar cliente por RUT
        const clientesSnap = await db.collection('clientes').get();
        let targetClientId = null;
        clientesSnap.forEach(doc => {
            if (doc.data().rut === rutEmpresa || doc.id === rutEmpresa) targetClientId = doc.id;
        });
        if (!targetClientId) return res.status(404).json({ error: 'Cliente no encontrado.' });

        const factura = {
            tipo: tipo === 'venta' ? 'Fac. Venta' : 'Fac. Compra',
            folio: folio || String(Math.floor(Math.random() * 10000)),
            rut_contraparte: '11.111.111-1',
            razon_social_contraparte: nombre || 'Empresa de Prueba',
            monto_total: Number(monto),
            estado: 'PENDIENTE',
            mes: '2026-06',
            fecha: new Date().toISOString().split('T')[0]
        };

        const newDoc = await db.collection(`clientes/${targetClientId}/facturas`).add(factura);
        
        // Llamar a rollup
        if (recalcularResumen) await recalcularResumen(db, targetClientId);

        res.json({ success: true, id: newDoc.id });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// GET /api/movimientos-cartola
app.get('/api/movimientos-cartola', async (req, res) => {
    try {
        const { rutCliente } = req.query;
        if (!rutCliente) return res.status(400).json({ error: 'Falta rutCliente.' });

        const clientesSnap = await db.collection('clientes').get();
        let targetClientId = null;
        clientesSnap.forEach(doc => {
            if (doc.data().rut === rutCliente || doc.id === rutCliente) targetClientId = doc.id;
        });
        if (!targetClientId) return res.status(404).json({ error: 'Cliente no encontrado.' });

        const movsRef = db.collection(`clientes/${targetClientId}/movimientos`);
        const snapshot = await movsRef.get();
        const movimientos = [];
        snapshot.forEach(doc => movimientos.push({ id: doc.id, ...doc.data() }));
        
        // Fetch facturas to populate match data easily
        const facturasSnap = await db.collection(`clientes/${targetClientId}/facturas`).get();
        const facturas = [];
        facturasSnap.forEach(doc => facturas.push({ id: doc.id, ...doc.data() }));

        res.json({ success: true, movimientos, facturas });
    } catch (e) {
        console.error(e);
        res.status(500).json({ error: e.message });
    }
});
// GET /api/get-vencimientos-globales — lista vencimientos desde Firestore
// GET /api/asientos - lista asientos contables validados por cliente y periodo opcional
app.get('/api/asientos', async (req, res) => {
    try {
        const { rutCliente, periodo } = req.query;
        if (!rutCliente) return res.status(400).json({ error: 'Falta rutCliente.' });

        const clientesSnap = await db.collection('clientes').get();
        let targetClientId = null;
        clientesSnap.forEach(doc => {
            if (doc.data().rut === rutCliente || doc.id === rutCliente) targetClientId = doc.id;
        });
        if (!targetClientId) return res.status(404).json({ error: 'Cliente no encontrado.' });

        const snapshot = await db.collection(`clientes/${targetClientId}/asientos`).orderBy('fecha', 'asc').get();
        const periodoNormalizado = periodo ? accounting.normalizePeriodo(periodo) : null;
        const data = [];
        snapshot.forEach(doc => {
            const asiento = { id: doc.id, ...doc.data() };
            if (!periodoNormalizado || asiento.periodo?.id === periodoNormalizado) data.push(asiento);
        });

        res.json({ success: true, data });
    } catch (e) {
        console.error('Error fetching asientos:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

app.get('/api/get-vencimientos-globales', async (req, res) => {
    try {
        const snap = await db.collection('vencimientosGlobales').get();
        const data = [];
        snap.forEach(doc => data.push({ id: doc.id, ...doc.data() }));
        res.json({ success: true, data });
    } catch(e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// GET /api/get-maestro — lista maestro de cuentas desde Firestore
app.get('/api/get-maestro', async (req, res) => {
    try {
        const snap = await db.collection('maestroCuentas').get();
        const data = [];
        snap.forEach(doc => data.push({ id: doc.id, ...doc.data() }));
        res.json({ success: true, data });
    } catch(e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// POST /api/cliente/guardar-trabajador — endpoint del cliente para agregar trabajador
app.post('/api/cliente/guardar-trabajador', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ success: false, error: 'No token provided' });
    }
    const idToken = authHeader.split('Bearer ')[1];
    
    try {
        const decodedToken = await getAuth().verifyIdToken(idToken);
        const { rut_empresa, rut_trabajador, nombre, fecha_contrato, tipo_contrato, sueldo_base, afp, salud, plan_uf, cargas } = req.body;
        
        // Find the client by their authUid to ensure they only write to their own account
        const clientesSnap = await db.collection('clientes').where('authUid', '==', decodedToken.uid).get();
        if (clientesSnap.empty) {
            return res.status(403).json({ success: false, error: 'Unauthorized: No client found for this token' });
        }
        
        const clienteId = clientesSnap.docs[0].id;
        
        await db.collection(`clientes/${clienteId}/trabajadores`).doc(rut_trabajador).set({
            rut: rut_trabajador, 
            nombres: nombre,
            fecha_contrato: fecha_contrato || null,
            tipo_contrato: tipo_contrato || 'Indefinido',
            cargas: Number(cargas) || 0,
            sueldo_base: Number(sueldo_base),
            afp, salud, plan_uf: Number(plan_uf) || 0,
            actualizadoEn: FieldValue.serverTimestamp()
        }, { merge: true });
        
        res.json({ success: true });
    } catch (e) {
        console.error('Error saving worker for client:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// POST /api/cliente/guardar-variables — endpoint del cliente para agregar variables del mes
app.post('/api/cliente/guardar-variables', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ success: false, error: 'No token provided' });
    }
    const idToken = authHeader.split('Bearer ')[1];
    
    try {
        const decodedToken = await getAuth().verifyIdToken(idToken);
        const { mes_ano, rows } = req.body;
        
        const clientesSnap = await db.collection('clientes').where('authUid', '==', decodedToken.uid).get();
        if (clientesSnap.empty) {
            return res.status(403).json({ success: false, error: 'Unauthorized: No client found for this token' });
        }
        
        const clienteId = clientesSnap.docs[0].id;
        
        const batch = db.batch();
        for (const row of rows) {
            // Guardar variables en la subcoleccion del trabajador o a nivel de liquidaciones?
            // El backend actual busca las variables al calcular.
            // Para simplificar y seguir el modelo de variables, las guardaremos en `clientes/{clienteId}/variables/{mes_ano}_{rut_trabajador}`
            const varRef = db.collection(`clientes/${clienteId}/variables`).doc(`${mes_ano}_${row.rut_trabajador}`);
            batch.set(varRef, {
                rut_trabajador: row.rut_trabajador,
                mes_ano: mes_ano,
                ausencias: row.ausencias,
                horas_extras: row.horas_extras,
                bonos: row.bonos,
                anticipos: row.anticipos,
                actualizadoEn: FieldValue.serverTimestamp()
            }, { merge: true });
        }
        await batch.commit();
        
        res.json({ success: true });
    } catch (e) {
        console.error('Error saving variables for client:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// POST /api/documentos/upload — sube documento y guarda localmente
app.post('/api/documentos/upload', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ success: false, error: 'No token provided' });
    }
    const idToken = authHeader.split('Bearer ')[1];
    
    try {
        const decodedToken = await getAuth().verifyIdToken(idToken);
        const { fileBase64, filename, mimeType } = req.body;
        
        const clientesSnap = await db.collection('clientes').where('authUid', '==', decodedToken.uid).get();
        if (clientesSnap.empty) {
            return res.status(403).json({ success: false, error: 'Unauthorized: No client found' });
        }
        
        const clienteDoc = clientesSnap.docs[0];
        // Sanitizar clienteId por seguridad
        const clienteId = clienteDoc.id.replace(/[^a-zA-Z0-9]/g, '');
        const clienteNombre = clienteDoc.data().razonSocial || 'Cliente';
        
        // Sanitizar nombre de archivo para evitar Path Traversal
        const sanitizedFilename = (filename || 'documento').replace(/[^a-zA-Z0-9.\-_]/g, '_');
        
        // Decodificar Base64
        const base64Data = fileBase64.replace(/^data:([A-Za-z-+/]+);base64,/, '');
        const buffer = Buffer.from(base64Data, 'base64');
        
        // Guardar localmente
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const folderPath = path.join(__dirname, 'uploads', 'clientes', clienteId, 'documentos');
        
        // Crear carpetas si no existen
        if (!fs.existsSync(folderPath)) {
            fs.mkdirSync(folderPath, { recursive: true });
        }
        
        const storagePath = `uploads/clientes/${clienteId}/documentos/${uniqueSuffix}_${sanitizedFilename}`;
        const absolutePath = path.join(__dirname, storagePath);
        
        console.log("=== DEBUG UPLOAD ===");
        console.log("filename:", filename);
        console.log("sanitizedFilename:", sanitizedFilename);
        console.log("storagePath:", storagePath);
        console.log("absolutePath:", absolutePath);
        
        fs.writeFileSync(absolutePath, buffer);
        
        // Guardar en Firestore (colección cliente y colección global)
        const docRef = db.collection(`clientes/${clienteId}/documentos`).doc();
        const docData = {
            id: docRef.id,
            clienteId: clienteId,
            clienteNombre: clienteNombre,
            nombreArchivo: filename,
            nombreArchivoLocal: storagePath,
            subidoPor: 'cliente',
            estado: 'sin_clasificar',
            fechaSubida: FieldValue.serverTimestamp(),
            mimeType: mimeType || ''
        };
        
        const batch = db.batch();
        batch.set(docRef, docData);
        batch.set(db.collection('documentosGlobales').doc(docRef.id), docData);
        await batch.commit();
        
        res.json({ success: true, docId: docRef.id });
    } catch (e) {
        console.error('Error uploading document:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// POST /api/admin/documentos/upload — sube documento como contador
app.post('/api/admin/documentos/upload', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ success: false, error: 'No token provided' });
    }
    const idToken = authHeader.split('Bearer ')[1];
    
    try {
        const decodedToken = await getAuth().verifyIdToken(idToken);
        
        // Verificar que sea admin
        const adminEmails = [
            'sebastian@svcontabilidades.cl',
            'admin@svcontabilidades.cl',
            'sebastian.andres.vasquez91@gmail.com',
            (process.env.ADMIN_EMAIL || '').trim()
        ];
        
        if (!adminEmails.includes(decodedToken.email)) {
            return res.status(403).json({ success: false, error: 'Only admin can use this endpoint' });
        }
        
        let { fileBase64, filename, mimeType, clienteId } = req.body;
        
        if (!clienteId) {
            return res.status(400).json({ success: false, error: 'clienteId is required' });
        }
        
        let clienteDoc = await db.collection('clientes').doc(clienteId).get();
        if (!clienteDoc.exists) {
            // Intenta buscar por RUT
            const clientesSnap = await db.collection('clientes').where('rut', '==', clienteId).get();
            if (clientesSnap.empty) {
                return res.status(404).json({ success: false, error: 'Client not found' });
            }
            clienteDoc = clientesSnap.docs[0];
            clienteId = clienteDoc.id; // Actualizar al ID real del documento
        }
        
        // Sanitizar clienteId por seguridad
        clienteId = clienteId.replace(/[^a-zA-Z0-9]/g, '');
        const clienteNombre = clienteDoc.data().razonSocial || clienteDoc.data().nombre || 'Cliente';
        
        // Sanitizar nombre de archivo para evitar Path Traversal
        const sanitizedFilename = (filename || 'documento').replace(/[^a-zA-Z0-9.\-_]/g, '_');
        
        // Decodificar Base64
        const base64Data = fileBase64.replace(/^data:([A-Za-z-+/]+);base64,/, '');
        const buffer = Buffer.from(base64Data, 'base64');
        
        // Guardar localmente
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        const folderPath = path.join(__dirname, 'uploads', 'clientes', clienteId, 'documentos');
        
        if (!fs.existsSync(folderPath)) {
            fs.mkdirSync(folderPath, { recursive: true });
        }
        
        const storagePath = `uploads/clientes/${clienteId}/documentos/${uniqueSuffix}_${sanitizedFilename}`;
        const absolutePath = path.join(__dirname, storagePath);
        
        fs.writeFileSync(absolutePath, buffer);
        
        // Guardar en Firestore
        const docRef = db.collection(`clientes/${clienteId}/documentos`).doc();
        const docData = {
            id: docRef.id,
            clienteId: clienteId,
            clienteNombre: clienteNombre,
            nombreArchivo: filename,
            nombreArchivoLocal: storagePath,
            subidoPor: 'contador',
            estado: 'clasificado',
            fechaSubida: FieldValue.serverTimestamp(),
            mimeType: mimeType || ''
        };
        
        const batch = db.batch();
        batch.set(docRef, docData);
        batch.set(db.collection('documentosGlobales').doc(docRef.id), docData);
        await batch.commit();
        
        res.json({ success: true, docId: docRef.id });
    } catch (e) {
        console.error('Error uploading admin document:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// GET /api/documentos/ver/:documentoId — sirve el archivo físico protegido
app.get('/api/documentos/ver/:documentoId', async (req, res) => {
    // Permitir token vía header Authorization o query param (útil para <a> links si se llegaran a usar)
    let idToken = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        idToken = authHeader.split('Bearer ')[1];
    } else if (req.query.token) {
        idToken = req.query.token;
    }
    
    if (!idToken) {
        return res.status(401).json({ success: false, error: 'No token provided' });
    }
    
    try {
        const decodedToken = await getAuth().verifyIdToken(idToken);
        const { documentoId } = req.params;
        
        // Obtener metadatos del documento desde documentosGlobales
        const docSnap = await db.collection('documentosGlobales').doc(documentoId).get();
        if (!docSnap.exists) {
            return res.status(404).json({ success: false, error: 'Document not found' });
        }
        
        const docData = docSnap.data();
        const clienteId = docData.clienteId;
        
        // Autorización: ¿Es admin o el dueño del documento?
        let isAuthorized = false;
        const adminEmails = [
            'sebastian@svcontabilidades.cl',
            'admin@svcontabilidades.cl',
            'sebastian.andres.vasquez91@gmail.com',
            (process.env.ADMIN_EMAIL || '').trim()
        ];
        
        if (adminEmails.includes(decodedToken.email)) {
            isAuthorized = true; // Contador admin
        } else {
            const clientesSnap = await db.collection('clientes').where('authUid', '==', decodedToken.uid).get();
            if (!clientesSnap.empty && clientesSnap.docs[0].id === clienteId) {
                isAuthorized = true; // Cliente dueño del documento
            }
        }
        
        if (!isAuthorized) {
            return res.status(403).json({ success: false, error: 'No tienes permiso para ver este documento' });
        }
        
        // Obtener la ruta del archivo local
        const localPath = docData.nombreArchivoLocal || docData.storagePath;
        if (!localPath) {
            return res.status(404).json({ success: false, error: 'No local path found in document' });
        }
        
        // Sanitizar y validar la ruta del archivo
        // El storagePath en la BD es relativo (ej: uploads/clientes/123/documentos/file.pdf)
        const absolutePath = path.resolve(__dirname, localPath);
        
        // Prevenir Path Traversal asegurando que la ruta resuelta siga dentro de la carpeta uploads
        const uploadsDir = path.resolve(__dirname, 'uploads');
        if (!absolutePath.startsWith(uploadsDir)) {
            return res.status(403).json({ success: false, error: 'Invalid file path' });
        }
        
        if (!fs.existsSync(absolutePath)) {
            return res.status(404).json({ success: false, error: 'File not found on disk' });
        }
        
        // Servir el archivo
        const mimeType = docData.mimeType || 'application/octet-stream';
        res.setHeader('Content-Type', mimeType);
        
        // Si el usuario quiere descargar explícitamente
        if (req.query.download === 'true') {
            res.setHeader('Content-Disposition', `attachment; filename="${docData.nombreArchivo || 'documento'}"`);
        } else {
            res.setHeader('Content-Disposition', `inline; filename="${docData.nombreArchivo || 'documento'}"`);
        }
        
        const fileStream = fs.createReadStream(absolutePath);
        fileStream.pipe(res);
        
    } catch (e) {
        console.error('Error serving document:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// DELETE /api/documentos/:documentoId — elimina el documento de BD y local
app.delete('/api/documentos/:documentoId', async (req, res) => {
    try {
        const { documentoId } = req.params;
        const docRef = db.collection('documentosGlobales').doc(documentoId);
        const docSnap = await docRef.get();
        if (!docSnap.exists) {
            return res.status(404).json({ success: false, error: 'Document not found' });
        }
        const docData = docSnap.data();

        // 1. Delete from file system
        if (docData.nombreArchivoLocal) {
            const absolutePath = path.resolve(__dirname, docData.nombreArchivoLocal);
            const uploadsDir = path.resolve(__dirname, 'uploads');
            if (absolutePath.startsWith(uploadsDir) && fs.existsSync(absolutePath)) {
                fs.unlinkSync(absolutePath);
            }
        }

        // 2. Delete from firestore (global)
        await docRef.delete();

        // 3. Delete from firestore (client specific collection)
        if (docData.clienteId) {
            const clientDocRef = db.collection(`clientes/${docData.clienteId}/documentos`).doc(documentoId);
            await clientDocRef.delete();
        }

        res.json({ success: true, message: 'Documento eliminado correctamente' });
    } catch(e) {
        console.error('Error deleting document:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// GET /api/get-documentos-globales — lista documentos desde Firestore
app.get('/api/get-documentos-globales', async (req, res) => {
    try {
        const snap = await db.collection('documentosGlobales').orderBy('fechaSubida', 'desc').get();
        const data = [];
        snap.forEach(doc => {
            const d = doc.data();
            let dateStr = new Date().toISOString();
            if (d.fechaSubida) {
                if (typeof d.fechaSubida.toDate === 'function') {
                    dateStr = d.fechaSubida.toDate().toISOString();
                } else if (d.fechaSubida._seconds) {
                    dateStr = new Date(d.fechaSubida._seconds * 1000).toISOString();
                } else {
                    dateStr = new Date(d.fechaSubida).toISOString();
                }
            }
            data.push({
                id: doc.id,
                ...d,
                fechaSubida: dateStr
            });
        });
        res.json({ success: true, data });
    } catch(e) {
        res.status(500).json({ success: false, error: e.message });
    }
});

// GET /api/mis-documentos — lista documentos del cliente logueado
app.get('/api/mis-documentos', async (req, res) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ success: false, error: 'No token provided' });
    }
    const idToken = authHeader.split('Bearer ')[1];
    
    try {
        const decodedToken = await getAuth().verifyIdToken(idToken);
        const clientesSnap = await db.collection('clientes').where('authUid', '==', decodedToken.uid).get();
        if (clientesSnap.empty) {
            return res.status(404).json({ success: false, error: 'Client not found' });
        }
        
        const clienteId = clientesSnap.docs[0].id;
        const snap = await db.collection(`clientes/${clienteId}/documentos`).orderBy('fechaSubida', 'desc').get();
        
        const data = [];
        snap.forEach(doc => {
            const d = doc.data();
            let dateStr = new Date().toISOString();
            if (d.fechaSubida) {
                if (typeof d.fechaSubida.toDate === 'function') {
                    dateStr = d.fechaSubida.toDate().toISOString();
                } else if (d.fechaSubida._seconds) {
                    dateStr = new Date(d.fechaSubida._seconds * 1000).toISOString();
                } else {
                    dateStr = new Date(d.fechaSubida).toISOString();
                }
            }
            data.push({
                id: doc.id,
                ...d,
                fechaSubida: dateStr
            });
        });
        res.json({ success: true, data });
    } catch(e) {
        console.error('Error fetching mis-documentos:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// GET /api/cuentas — lista todas las cuentas del maestro global
app.get('/api/cuentas', async (req, res) => {
    try {
        const snap = await db.collection('maestroCuentas').orderBy('codigo', 'asc').get();
        const data = [];
        snap.forEach(doc => {
            data.push({ id: doc.id, ...doc.data() });
        });
        res.json({ success: true, data });
    } catch(e) {
        console.error('Error fetching maestroCuentas:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// POST /api/cuentas — agrega nueva cuenta al maestro
app.post('/api/cuentas', async (req, res) => {
    try {
        const docRef = db.collection('maestroCuentas').doc();
        const payload = {
            ...req.body,
            esEditable: true,
            activa: true,
            imputable: req.body.imputable !== false
        };
        const validation = accounting.validateCuenta(payload);
        if (!validation.success) {
            return res.status(422).json({ success: false, error: validation.error });
        }
        await docRef.set(payload);
        res.json({ success: true, docId: docRef.id, data: payload });
    } catch(e) {
        console.error('Error adding maestroCuentas:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// PUT /api/cuentas/:id — actualiza o desactiva cuenta
app.put('/api/cuentas/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const payload = req.body;
        const currentDoc = await db.collection('maestroCuentas').doc(id).get();
        const merged = { ...(currentDoc.exists ? currentDoc.data() : {}), ...payload };
        const validation = accounting.validateCuenta(merged);
        if (!validation.success) {
            return res.status(422).json({ success: false, error: validation.error });
        }
        await db.collection('maestroCuentas').doc(id).update(payload);
        res.json({ success: true });
    } catch(e) {
        console.error('Error updating maestroCuentas:', e);
        res.status(500).json({ success: false, error: e.message });
    }
});

// Y añadimos un endpoint catch-all para los get- endpoints perdidos que actúan como proxy
app.all('/api/:action', async (req, res, next) => {
    const action = req.params.action;
    if (['get-clientes', 'execute-reconciliation', 'get-variables', 'execute-nomina', 'get-liquidaciones', 'get-facturas-pendientes', 'procesar-facturas'].includes(action)) {
        try {
            let webhookData = [];
            if (process.env.GOOGLE_SHEETS_WEBHOOK_URL) {
                // Proxy to Apps Script webhook
                let payload = { action: action.replace(/-/g, '_') };
                if (req.method === 'POST') payload = { ...payload, ...req.body };
                
                const resp = await fetch(process.env.GOOGLE_SHEETS_WEBHOOK_URL, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const text = await resp.text();
                try {
                    const parsed = JSON.parse(text);
                    webhookData = parsed.data || parsed || [];
                } catch(e) { }
            }

            if (action === 'get-clientes' && db) {
                const snap = await db.collection('clientes').get();
                const firestoreClientes = [];
                snap.forEach(doc => {
                    const data = doc.data();
                    firestoreClientes.push({
                        id: doc.id,
                        rut: data.rut,
                        razonSocial: data.razonSocial,
                        razon_social: data.razonSocial,
                        email: data.email,
                        authUid: data.authUid,
                        ...data
                    });
                });

                // Merge (prefer Firestore if RUT matches)
                const merged = [...firestoreClientes];
                if (Array.isArray(webhookData)) {
                    webhookData.forEach(wc => {
                        const rut = wc.rut || wc.RUT_EMPRESA || wc.rut_empresa;
                        if (!merged.find(mc => mc.rut === rut)) {
                            merged.push(wc);
                        }
                    });
                }
                return res.json({ success: true, data: merged });
            }

            res.json({ success: true, data: webhookData });
        } catch(e) {
            res.status(500).json({ error: e.toString() });
        }
    } else {
        next();
    }
});

app.listen(port, () => {
    console.log(`=========================================`);
    console.log(`🚀 Servidor Backend corriendo en el puerto ${port}`);
    console.log(`➡️  Asegúrate de haber puesto tu API Key en el archivo .env`);
    console.log(`=========================================`);
});
