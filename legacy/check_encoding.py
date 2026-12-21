import os

def check_file(filename):
    with open(filename, 'r', encoding='utf-8', errors='replace') as f:
        lines = f.readlines()
        for i, line in enumerate(lines):
            if '' in line or 'ó?' in line or 'Ã' in line:
                print(f"{filename}:{i+1}: {line.strip()}")

for root, _, files in os.walk('.'):
    for file in files:
        if file.endswith(('.js', '.html')):
            check_file(os.path.join(root, file))
