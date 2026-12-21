# -*- coding: utf-8 -*-
with open('js/admin.js', 'r', encoding='utf-8') as f: code = f.read(); code = code.replace('óY\x22ó', '📥'); code = code.replace('\x22óY\x22ó', '\x22📥'); open('js/admin.js', 'w', encoding='utf-8').write(code)
