# -*- coding: utf-8 -*-
with open('js/admin.js', 'r', encoding='utf-8') as f: code = f.read(); code = code.replace('LIQUIDACIó\x22N', 'LIQUIDACIÓN'); code = code.replace('LIQUIDACIóN', 'LIQUIDACIÓN'); open('js/admin.js', 'w', encoding='utf-8').write(code)
