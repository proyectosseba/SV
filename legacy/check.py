with open('js/admin.js', 'r', encoding='utf-8') as f:
    text = f.read()

stack = []
i = 0
line_num = 1
while i < len(text):
    c = text[i]
    if c == '\n':
        line_num += 1
    
    # skip single line comments
    if c == '/' and i+1 < len(text) and text[i+1] == '/':
        while i < len(text) and text[i] != '\n':
            i += 1
        continue
        
    # skip block comments
    if c == '/' and i+1 < len(text) and text[i+1] == '*':
        i += 2
        while i+1 < len(text) and not (text[i] == '*' and text[i+1] == '/'):
            if text[i] == '\n': line_num += 1
            i += 1
        i += 1
        continue
        
    # skip strings
    if c in ['\'', '"', '`']:
        quote = c
        i += 1
        while i < len(text):
            if text[i] == '\n': line_num += 1
            if text[i] == '\\':
                i += 2
                continue
            if text[i] == quote:
                break
            i += 1
        i += 1
        continue
        
    if c in ['{', '(']:
        stack.append((c, line_num))
    elif c in ['}', ')']:
        if not stack:
            print('Error: Too many closing brackets at line ' + str(line_num) + ' character ' + c)
            import sys; sys.exit(1)
        
        last, ln = stack.pop()
        expected = '{' if c == '}' else '('
        if last != expected:
            print('Mismatch at line ' + str(line_num) + ': Found ' + c + ' but expected closing for ' + last + ' from line ' + str(ln))
            import sys; sys.exit(1)
            
    i += 1

print('Remaining unclosed brackets:')
for b, ln in stack:
    print('  ' + b + ' opened at line ' + str(ln))
