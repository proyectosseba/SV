import os

with open('server.js', 'r', encoding='utf-8') as f:
    content = f.read()

endpoint = """
// 4. Obtener liquidaciones desde Firestore (para el Cliente)
app.post('/api/remuneraciones/lista-liquidaciones', async (req, res) => {
    try {
        const { rutCliente } = req.body;
        if (!rutCliente) return res.status(400).json({ error: 'RUT cliente no proporcionado.' });

        if (!db) return res.json({ success: true, data: [] });

        const snapshot = await db.collection(`clientes/${rutCliente}/liquidaciones`).get();
        const data = [];
        snapshot.forEach(doc => {
            data.push({ id: doc.id, ...doc.data() });
        });

        res.json({ success: true, data });
    } catch (e) {
        console.error('Error obteniendo liquidaciones:', e);
        res.status(500).json({ error: e.message });
    }
});
"""

if "lista-liquidaciones" not in content:
    content = content.replace("// 3. Endpoint Descargar PDF (Signed URL)", endpoint + "\n// 3. Endpoint Descargar PDF (Signed URL)")

with open('server.js', 'w', encoding='utf-8') as f:
    f.write(content)

print("Endpoint lista-liquidaciones añadido.")
