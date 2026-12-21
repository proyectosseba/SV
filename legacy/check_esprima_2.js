const fs = require('fs');
const esprima = require('esprima');
try {
    const code = fs.readFileSync('js/admin_esprima.js', 'utf8');
    esprima.parseScript(code);
    console.log("Success");
} catch(e) {
    console.log(`Error at line ${e.lineNumber}, column ${e.column}: ${e.description}`);
}
