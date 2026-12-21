import os
import re

def fix_garbled(content):
    fixes = {
        'Gestin': 'Gestión',
        'gestin': 'gestión',
        'Configuracin': 'Configuración',
        'configuracin': 'configuración',
        'Administracin': 'Administración',
        'administracin': 'administración',
        'Liquidacin': 'Liquidación',
        'liquidacin': 'liquidación',
        'Operacin': 'Operación',
        'operacin': 'operación',
        'Accin': 'Acción',
        'accin': 'acción',
        'Asignacin': 'Asignación',
        'asignacin': 'asignación',
        'Remuneracin': 'Remuneración',
        'remuneracin': 'remuneración',
        'Informacin': 'Información',
        'informacin': 'información',
        'Inversin': 'Inversión',
        'inversin': 'inversión',
        'Tesorera': 'Tesorería',
        'tesorera': 'tesorería',
        'Cesanta': 'Cesantía',
        'cesanta': 'cesantía',
        'Lquido': 'Líquido',
        'lquido': 'líquido',
        'Mdica': 'Médica',
        'mdica': 'médica',
        'Bsico': 'Básico',
        'bsico': 'básico',
        'Clculo': 'Cálculo',
        'clculo': 'cálculo',
        'ao': 'año',
        'Ao': 'Año',
        'AO': 'AÑO',
        'da': 'día',
        'Da': 'Día',
        'ms': 'más',
        'Ms': 'Más',
        'nic': 'únic',
        'NIC': 'ÚNIC',
        'sesin': 'sesión',
        'Sesin': 'Sesión',
        'Men': 'Menú',
        'men': 'menú',
        'automtico': 'automático',
        'Automtico': 'Automático',
        'Nmina': 'Nómina',
        'nmina': 'nómina',
        'Perodo': 'Período',
        'perodo': 'período',
        'gener': 'generó',
        'fall': 'falló',
        'vlida': 'válida',
        'dinmicamente': 'dinámicamente',
        'Pblica': 'Pública',
        'pblica': 'pública',
        'aadido': 'añadido'
    }
    for bad, good in fixes.items():
        content = content.replace(bad, good)
    return content

for file in ['admin.html', 'cliente.html', 'js/admin.js', 'js/cliente.js', 'server.js']:
    if os.path.exists(file):
        with open(file, 'r', encoding='utf-8', errors='ignore') as f:
            content = f.read()
        
        new_content = fix_garbled(content)
        
        if new_content != content:
            with open(file, 'w', encoding='utf-8') as f:
                f.write(new_content)
            print(f"Fixed encoding errors in {file}")
