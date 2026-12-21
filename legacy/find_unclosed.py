import re

with open('js/admin.js', 'r', encoding='utf-8') as f:
    text = f.read()

# Remove block comments
text = re.sub(r'/\*.*?\*/', lambda m: ' ' * len(m.group(0)), text, flags=re.DOTALL)
# Remove line comments
text = re.sub(r'//.*', lambda m: ' ' * len(m.group(0)), text)
# Remove strings (double, single, backtick)
text = re.sub(r'"(?:\\\\.|[^"\\\\])*"', lambda m: ' ' * len(m.group(0)), text)
text = re.sub(r"'(?:\\\\.|[^'\\\\])*'", lambda m: ' ' * len(m.group(0)), text)
text = re.sub(r'`(?:\\\\.|[^`\\\\])*`', lambda m: ' ' * len(m.group(0)), text)

stack = []
lines = text.split('\n')
for i, line in enumerate(lines):
    for j, char in enumerate(line):
        if char in '{(': 
            stack.append((char, i+1, j))
        elif char in '})':
            if not stack:
                print(f"Extra closing {char} at line {i+1}")
                continue
            expected = '{' if char == '}' else '('
            top_char, top_line, top_col = stack.pop()
            if top_char != expected:
                print(f"Mismatch at line {i+1}: expected {top_char} from line {top_line} but got {char}")

print("Unclosed blocks:")
for item in stack:
    print(f"Unclosed {item[0]} starting at line {item[1]}")
