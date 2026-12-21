def find_unbalanced():
    with open('js/admin.js', 'r', encoding='utf-8') as f:
        content = f.read()

    stack = []
    lines = content.split('\n')
    for i, line in enumerate(lines):
        # Extremely naive parser, doesn't handle strings/comments!
        # But wait, JS files have comments and strings with braces!
        # We need to strip comments and strings first.
        pass

    import re
    # Remove single line comments
    content = re.sub(r'//.*', '', content)
    # Remove multi line comments
    content = re.sub(r'/\*.*?\*/', '', content, flags=re.DOTALL)
    # Remove strings
    content = re.sub(r"'[^']*'", "''", content)
    content = re.sub(r'"[^"]*"', '""', content)
    content = re.sub(r'`[^`]*`', '``', content)

    for i, char in enumerate(content):
        if char in '{(':
            stack.append((char, i))
        elif char in '})':
            if not stack:
                print(f"Extra {char} at {i}")
                return
            expected = '{' if char == '}' else '('
            if stack[-1][0] != expected:
                print(f"Mismatch at {i}: expected {stack[-1][0]} but got {char}")
                return
            stack.pop()
    
    for char, i in stack:
        print(f"Unclosed {char} at {i}")

find_unbalanced()
