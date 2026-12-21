import os
import re

# 1. Clean admin.html
if os.path.exists('admin.html'):
    with open('admin.html', 'r', encoding='utf-8') as f:
        content = f.read()
    
    # We strip out everything after <!-- MODAL: VARIABLES NMINA --> or similar
    # In earlier commands I noticed the string `<!-- MODAL: VARIABLES NMINA -->` was injected
    # But wait, my previous regex `re.sub(r'<!-- MODAL: VARIABLES.*?</div>\s*</div>\s*', ...)`
    # Let's just find `<!-- MODAL: VARIABLES`
    idx = content.find('<!-- MODAL: VARIABLES')
    if idx != -1:
        content = content[:idx] + '\n</body>\n</html>'
        with open('admin.html', 'w', encoding='utf-8') as f:
            f.write(content)
        print("Cleaned admin.html")

# 2. Clean server.js
if os.path.exists('server.js'):
    with open('server.js', 'r', encoding='utf-8') as f:
        content = f.read()
    
    # The endpoints injected were:
    # app.post('/api/remuneraciones/preview', ...
    # app.post('/api/remuneraciones/generar-pdf', ...
    # app.post('/api/remuneraciones/lista-liquidaciones', ...
    # app.post('/api/remuneraciones/descargar-pdf', ...
    
    # They are all before app.listen(port, () => {
    idx1 = content.find("app.post('/api/remuneraciones/preview'")
    idx2 = content.find("app.listen(port")
    
    if idx1 != -1 and idx2 != -1:
        content = content[:idx1] + '\n' + content[idx2:]
        with open('server.js', 'w', encoding='utf-8') as f:
            f.write(content)
        print("Cleaned server.js")
