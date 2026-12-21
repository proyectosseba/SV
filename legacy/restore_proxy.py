import os

with open('server.js', 'r', encoding='utf-8') as f:
    content = f.read()

proxy_endpoint = """
// Y añadimos un endpoint catch-all para los get- endpoints perdidos que actúan como proxy
app.all('/api/:action', async (req, res, next) => {
    const action = req.params.action;
    if (['get-clientes', 'get-maestro', 'execute-reconciliation', 'get-variables', 'execute-nomina', 'get-liquidaciones', 'get-facturas-pendientes', 'procesar-facturas', 'get-vencimientos-globales', 'get-documentos-globales'].includes(action)) {
        try {
            if (!process.env.GOOGLE_SHEETS_WEBHOOK_URL) return res.json({success:false, data:[]});
            
            // Proxy to Apps Script webhook
            let payload = { action: action.replace(/-/g, '_') };
            if (req.method === 'POST') payload = { ...payload, ...req.body };
            
            const resp = await fetch(process.env.GOOGLE_SHEETS_WEBHOOK_URL, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
            const text = await resp.text();
            try {
                res.json(JSON.parse(text));
            } catch(e) { res.json({ success: true, data: [] }); }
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
"""

if "app.all('/api/:action'" not in content:
    # Remove the existing app.listen and replace with proxy + app.listen
    idx = content.find('app.listen(port')
    if idx != -1:
        content = content[:idx] + proxy_endpoint
        with open('server.js', 'w', encoding='utf-8') as f:
            f.write(content)
        print("Proxy endpoint restored!")
