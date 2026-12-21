import re

def find_unbalanced():
    with open('js/admin.js', 'r', encoding='utf-8') as f:
        content = f.read()

    stack = []
    # Strip strings and comments but keep the length the same to preserve line numbers
    def replacer(m):
        return ' ' * len(m.group(0))

    # Single line comments
    content = re.sub(r'//.*', replacer, content)
    # Multi line comments
    content = re.sub(r'/\*.*?\*/', replacer, content, flags=re.DOTALL)
    # Strings
    content = re.sub(r"'[^']*'", replacer, content)
    content = re.sub(r'"[^"]*"', replacer, content)
    content = re.sub(r'`[^`]*`', replacer, content)
    # Regex literals (basic)
    content = re.sub(r'/[^/\n]*/[gimuy]*', replacer, content)

    for i, char in enumerate(content):
        if char in '{(':
            stack.append((char, i))
        elif char in '})':
            if not stack:
                line_no = content[:i].count('\n') + 1
                print(f"Extra {char} at line {line_no}")
                return
            expected = '{' if char == '}' else '('
            if stack[-1][0] != expected:
                line_no = content[:i].count('\n') + 1
                print(f"Mismatch at line {line_no}: expected {stack[-1][0]} but got {char}")
                return
            stack.pop()
    
    for char, i in stack:
        line_no = content[:i].count('\n') + 1
        print(f"Unclosed {char} at line {line_no}")

find_unbalanced()
