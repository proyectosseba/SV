const fs = require('fs');
const acorn = require('acorn');
const code = fs.readFileSync('js/admin.js', 'utf8');
const lines = code.split('\n');

function tryParse(text) {
    try {
        acorn.parse(text, {ecmaVersion: 2022, allowAwaitOutsideFunction: true, allowReturnOutsideFunction: true});
        return true;
    } catch(e) {
        return false;
    }
}

// Generate all possible closing sequences up to length 5
const chars = ['}', ')', ']', ';'];
const sequences = [''];
for (let c1 of chars) sequences.push(c1);
for (let c1 of chars) for (let c2 of chars) sequences.push(c1+c2);
for (let c1 of chars) for (let c2 of chars) for (let c3 of chars) sequences.push(c1+c2+c3);
for (let c1 of chars) for (let c2 of chars) for (let c3 of chars) for (let c4 of chars) sequences.push(c1+c2+c3+c4);

let lastValid = 0;
for (let i = 1; i <= lines.length; i++) {
    const partial = lines.slice(0, i).join('\n');
    let valid = false;
    for (let seq of sequences) {
        if (tryParse(partial + '\n' + seq)) {
            valid = true;
            break;
        }
    }
    if (!valid) {
        console.log(`Fails at line ${i}: ${lines[i-1]}`);
        break;
    }
}
