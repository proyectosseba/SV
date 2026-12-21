const fs = require('fs');
let code = fs.readFileSync('server.js', 'utf8');

const newEndpoints = `
// ==========================================
// NUEVOS ENDPOINTS REMUNERACIONES (FLUJO COMPLETO)
// ==========================================

const { procesarNomina } = require('./remuneraciones');

// 1. Endpoint Preview (Dry Run)
app.post('/api/remuneraciones/preview', async (req, res) => {
    try {
        const { trabajador, variables, periodo } = req.body;
        if (!trabajador || !variables) return res.status(400).json({ error: 'Faltan datos del trabajador o variables.' });

        // Obtener parámetros de Firestore
        const anioComercial = periodo ? periodo.split('-')[0] : new Date().getFullYear().toString();
        let parametrosLegales = {};
        let indicadoresActual = { uf: 40800, utm: 71500 };

        if (db) {
            const paramDoc = await db.collection('parametrosLegales').doc(anioComercial).get();
            if (paramDoc.exists) parametrosLegales = paramDoc.data();
            const indDoc = await db.collection('indicadoresEconomicos').doc('actual').get();
            if (indDoc.exists) indicadoresActual = indDoc.data();
        }

        // Ejecutar cálculo usando el mismo motor pero sin guardar
        const result = procesarNomina([trabajador], [variables], parametrosLegales, indicadoresActual);
        
        if (!result || result.length === 0) {
            return res.status(500).json({ error: 'Error al procesar la nómina (sin resultados).' });
        }

        // Devolver el desglose
        res.json({ success: true, liquidacion: result[0], parametrosUsados: parametrosLegales, indicadoresUsados: indicadoresActual });
    } catch (e) {
        console.error('Error en preview:', e);
        res.status(500).json({ error: e.message });
    }
});

// 2. Endpoint Generar PDF y Guardar
app.post('/api/remuneraciones/generar-pdf', async (req, res) => {
    try {
        const { rutCliente, trabajadorId, periodo, liquidacion, parametrosUsados } = req.body;
        if (!rutCliente || !trabajadorId || !periodo || !liquidacion) {
            return res.status(400).json({ error: 'Faltan datos obligatorios para generar el PDF.' });
        }

        // Generar PDF en Memoria
        const doc = new PDFDocument({ margin: 50 });
        let buffers = [];
        doc.on('data', buffers.push.bind(buffers));
        
        // Cabecera
        doc.fillColor('#e91e63').fontSize(24).text('SV Contabilidades', { align: 'center' });
        doc.moveDown(0.5);
        doc.fillColor('#333333').fontSize(16).text('Liquidación de Sueldo', { align: 'center' });
        doc.fontSize(12).text('Período: ' + periodo, { align: 'center' });
        doc.moveDown(2);

        // Datos del Trabajador
        doc.fontSize(12).text('Trabajador: ' + liquidacion.NOMBRE_TRABAJADOR);
        doc.text('RUT: ' + liquidacion.RUT_TRABAJADOR);
        doc.text('Días Trabajados: ' + liquidacion.DIAS_TRABAJADOS);
        doc.moveDown(1);

        // Haberes
        doc.fontSize(14).fillColor('#27ae60').text('Haberes', { underline: true });
        doc.fontSize(11).fillColor('#333333');
        doc.text('Sueldo Base: $' + liquidacion.SUELDO_BASE.toLocaleString('es-CL'));
        if (liquidacion.HORAS_EXTRAS > 0) doc.text('Horas Extras: $' + liquidacion.HORAS_EXTRAS.toLocaleString('es-CL'));
        if (liquidacion.BONOS > 0) doc.text('Bonos: $' + liquidacion.BONOS.toLocaleString('es-CL'));
        doc.text('Total Haberes (Sueldo Imponible): $' + liquidacion.SUELDO_IMPONIBLE.toLocaleString('es-CL'));
        doc.moveDown(1);

        // Descuentos
        doc.fontSize(14).fillColor('#e74c3c').text('Descuentos Legales', { underline: true });
        doc.fontSize(11).fillColor('#333333');
        doc.text('AFP (' + liquidacion.AFP + '): $' + liquidacion.DESC_AFP.toLocaleString('es-CL'));
        doc.text('Salud (7%): $' + liquidacion.DESC_SALUD.toLocaleString('es-CL'));
        if (liquidacion.DESC_CESANTIA > 0) doc.text('Seguro Cesantía: $' + liquidacion.DESC_CESANTIA.toLocaleString('es-CL'));
        if (liquidacion.IMPUESTO_UNICO > 0) doc.text('Impuesto Único: $' + liquidacion.IMPUESTO_UNICO.toLocaleString('es-CL'));
        const totalDescuentos = liquidacion.DESC_AFP + liquidacion.DESC_SALUD + liquidacion.DESC_CESANTIA + liquidacion.IMPUESTO_UNICO;
        doc.text('Total Descuentos: $' + totalDescuentos.toLocaleString('es-CL'));
        doc.moveDown(1);
        
        // Descuentos Adicionales (Anticipos)
        if (liquidacion.ANTICIPOS > 0) {
            doc.fontSize(14).fillColor('#e67e22').text('Otros Descuentos', { underline: true });
            doc.fontSize(11).fillColor('#333333');
            doc.text('Anticipos: $' + liquidacion.ANTICIPOS.toLocaleString('es-CL'));
            doc.moveDown(1);
        }

        // Líquido
        doc.fontSize(16).fillColor('#02ba9c').text('Líquido a Pagar: $' + liquidacion.LIQUIDO_A_PAGAR.toLocaleString('es-CL'), { align: 'right' });
        doc.moveDown(4);

        // Firmas
        doc.fontSize(11).fillColor('#333333');
        doc.text('_____________________________', 50, doc.y, { align: 'left' });
        doc.text('Firma Empleador', 50, doc.y - 10, { align: 'left' });
        
        doc.text('_____________________________', 300, doc.y - 12, { align: 'right' });
        doc.text('Firma Trabajador', 300, doc.y - 10, { align: 'right' });

        doc.end();

        // Esperar a que el PDF se termine de generar
        const pdfBuffer = await new Promise((resolve) => {
            doc.on('end', () => {
                resolve(Buffer.concat(buffers));
            });
        });

        let urlPDF = '';
        if (db) {
            try {
                // Subir a Storage
                const bucket = getStorage().bucket();
                const filePath = 'clientes/' + rutCliente + '/liquidaciones/' + periodo + '_' + trabajadorId + '.pdf';
                const file = bucket.file(filePath);
                await file.save(pdfBuffer, {
                    metadata: { contentType: 'application/pdf' }
                });

                // NO vamos a generar URL pública, guardaremos el path interno para generar Signed URL dinámicamente
                urlPDF = filePath;
                
                // Guardar Documento en Firestore
                const docRef = db.collection('clientes/' + rutCliente + '/liquidaciones').doc(periodo + '_' + trabajadorId);
                await docRef.set({
                    ...liquidacion,
                    periodo,
                    parametrosUsados,
                    urlPDF,
                    createdAt: FieldValue.serverTimestamp()
                });

                // Registrar Actividad
                await db.collection('actividad/' + rutCliente + '/eventos').add({
                    tipo: 'liquidacion_generada',
                    titulo: 'Liquidación Generada',
                    descripcion: 'Se generó la liquidación de ' + liquidacion.NOMBRE_TRABAJADOR + ' para el período ' + periodo + '.',
                    fecha: FieldValue.serverTimestamp(),
                    icono: 'fas fa-file-invoice-dollar',
                    color: '#02ba9c'
                });
            } catch (e) {
                console.error('Error al interactuar con Firebase (Storage/Firestore):', e);
                return res.status(500).json({ error: 'El PDF se generó pero falló al subir a Firebase.' });
            }
        }

        res.json({ success: true, urlPDF });
    } catch (e) {
        console.error('Error generando PDF:', e);
        res.status(500).json({ error: e.message });
    }
});

// 3. Endpoint Descargar PDF (Signed URL)
app.post('/api/remuneraciones/descargar-pdf', async (req, res) => {
    try {
        const { filePath } = req.body;
        if (!filePath) return res.status(400).json({ error: 'Ruta de archivo no proporcionada.' });

        const bucket = getStorage().bucket();
        const file = bucket.file(filePath);

        // Generar Signed URL válida por 1 hora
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

`;

code = code.replace(/app\.listen\(port/, newEndpoints + '\napp.listen(port');
fs.writeFileSync('server.js', code);
console.log('Endpoints appended successfully.');
