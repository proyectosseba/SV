const fs = require('fs');
const acorn = require('acorn');

let code = fs.readFileSync('js/admin.js', 'utf8');

// Try appending '}' up to 10 times to see if it fixes "Unexpected end of input"
for(let i=0; i<10; i++) {
  try {
    acorn.parse(code, { ecmaVersion: 2022, locations: true });
    console.log(`Success with ${i} extra braces!`);
    fs.writeFileSync('js/admin.js', code);
    process.exit(0);
  } catch (e) {
    if (e.message.includes("Unexpected token")) {
      console.log(`With ${i} extra braces: ${e.message}`);
    }
  }
  code += '\\n}';
}
