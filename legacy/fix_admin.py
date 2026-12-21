with open('js/admin.js', 'r', encoding='utf-8') as f:
    content = f.read()

target = "if (viewId === 'view-documental') loadDocumentosGlobales();"
idx = content.rfind(target)
if idx != -1:
    content = content[:idx + len(target)] + "\n    }\n});\n"
    with open('js/admin.js', 'w', encoding='utf-8') as f:
        f.write(content)
