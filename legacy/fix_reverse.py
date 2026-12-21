import os

def fix_reverse(content):
    reverses = {
        'únic': 'nic',
        'ÚNIC': 'NIC',
        'año': 'ao',
        'Año': 'Ao',
        'AÑO': 'AO',
        'día': 'da',
        'Día': 'Da',
        'más': 'ms',
        'Más': 'Ms',
        'generó': 'gener',
        'falló': 'fall'
    }
    for bad, good in reverses.items():
        content = content.replace(bad, good)
    return content

for file in ['admin.html', 'cliente.html', 'js/admin.js', 'js/cliente.js', 'server.js']:
    if os.path.exists(file):
        with open(file, 'r', encoding='utf-8', errors='ignore') as f:
            content = f.read()
        
        new_content = fix_reverse(content)
        
        if new_content != content:
            with open(file, 'w', encoding='utf-8') as f:
                f.write(new_content)
            print(f"Reversed encoding errors in {file}")
