import re

with open('js/admin.js', 'r', encoding='utf-8') as f:
    content = f.read()

def replacer(m):
    return ' ' * len(m.group(0))

content = re.sub(r'//.*', replacer, content)
content = re.sub(r'/\*.*?\*/', replacer, content, flags=re.DOTALL)
content = re.sub(r"'[^']*'", replacer, content)
content = re.sub(r'"[^"]*"', replacer, content)
content = re.sub(r'`[^`]*`', replacer, content)
content = re.sub(r'/[^/\n]*/[gimuy]*', replacer, content)

stack = []
for i, char in enumerate(content):
    line_no = content[:i].count('\\n') + 1
    if char in '{(': 
        stack.append((char, line_no))
    elif char in '})':
        if not stack:
            print(f"ERROR: Extra {char} at line {line_no}")
            break
        expected = '{' if char == '}' else '('
        top_char, top_line = stack.pop()
        if top_char != expected:
            print(f"ERROR: Mismatch at line {line_no}: expected {top_char} (from line {top_line}) but got {char}")
            break

print("Remaining stack:", stack[:5]) # print first 5 unclosed
