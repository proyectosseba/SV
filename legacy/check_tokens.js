const fs = require('fs');
const acorn = require('acorn');

const code = fs.readFileSync('js/admin.js', 'utf8');

let tokens = [];
try {
    tokens = Array.from(acorn.tokenizer(code, { ecmaVersion: 2022, locations: true }));
} catch(e) {
    console.log("Tokenizer error:", e);
    // If it fails, we still might have tokens up to the error.
}

let stack = [];
for (let t of tokens) {
    if (t.type.label === '{' || t.type.label === '(' || t.type.label === '[') {
        stack.push({ type: t.type.label, line: t.loc.start.line });
    } else if (t.type.label === '}' || t.type.label === ')' || t.type.label === ']') {
        if (stack.length === 0) {
            console.log(`Extra closing ${t.type.label} at line ${t.loc.start.line}`);
        } else {
            let expected = '';
            if (t.type.label === '}') expected = '{';
            if (t.type.label === ')') expected = '(';
            if (t.type.label === ']') expected = '[';
            
            let pop = stack.pop();
            if (pop.type !== expected) {
                console.log(`Mismatch at line ${t.loc.start.line}: expected ${expected} to match line ${pop.line} but got ${t.type.label}`);
            }
        }
    }
}

console.log("Unclosed blocks at end of file:");
for (let item of stack) {
    console.log(`Unclosed ${item.type} starting at line ${item.line}`);
}
