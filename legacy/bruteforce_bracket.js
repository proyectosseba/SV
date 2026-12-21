const fs = require('fs');
const acorn = require('acorn');
const code = fs.readFileSync('js/admin.js', 'utf8');
const lines = code.split('\n');

// First check if it parses as-is (we know it doesn't)
try {
    acorn.parse(code, {ecmaVersion: 2022});
    console.log("Already parses?");
    process.exit(0);
} catch(e) {}

let validInsertions = [];
// Try inserting a '}' at the end of each line
for (let i = 0; i < lines.length; i++) {
    // If the line already has '}', maybe we need another one, so it's fine to try everywhere
    let newLines = [...lines];
    newLines[i] = newLines[i] + '\n}';
    let newCode = newLines.join('\n');
    
    try {
        acorn.parse(newCode, {ecmaVersion: 2022});
        validInsertions.push(i + 1); // 1-indexed
    } catch(e) {
        // still fails
    }
}

if (validInsertions.length > 0) {
    console.log(`Found ${validInsertions.length} valid places to insert '}'`);
    console.log("First valid insertion is at line:", validInsertions[0]);
    console.log("Last valid insertion is at line:", validInsertions[validInsertions.length - 1]);
    
    // Print a few surrounding lines for context of the FIRST valid insertion
    const first = validInsertions[0];
    console.log(`\nContext around line ${first}:`);
    for (let j = Math.max(0, first - 3); j <= Math.min(lines.length - 1, first + 2); j++) {
        console.log(`${j+1}: ${lines[j]}`);
    }
} else {
    console.log("No single '}' insertion fixed the file!");
}
