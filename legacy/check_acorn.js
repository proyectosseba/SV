const fs = require('fs');
const acorn = require('acorn');

const code = fs.readFileSync('js/admin.js', 'utf8');

try {
  acorn.parse(code, { ecmaVersion: 2022, locations: true });
  console.log("No syntax errors found.");
} catch (e) {
  console.error(`Syntax error at line ${e.loc.line}, column ${e.loc.column}: ${e.message}`);
}
