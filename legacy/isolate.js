const fs = require('fs');
const acorn = require('acorn');

const code = fs.readFileSync('js/admin.js', 'utf8');
const lines = code.split('\\n');

let currentCode = '';
let foundError = false;

for (let i = 0; i < lines.length; i++) {
  currentCode += lines[i] + '\\n';
  
  // Try appending closing braces to balance it out
  let parsed = false;
  for(let b = 0; b < 10; b++) {
    const trial = currentCode + '}'.repeat(b);
    try {
      acorn.parse(trial, { ecmaVersion: 2022 });
      parsed = true;
      break;
    } catch(e) {
      // ignore
    }
  }
  
  if (!parsed) {
      // Try adding ')' before '}'
      for(let p = 0; p < 10; p++) {
          for(let b = 0; b < 10; b++) {
             const trial = currentCode + ')'.repeat(p) + '}'.repeat(b);
             try {
               acorn.parse(trial, { ecmaVersion: 2022 });
               parsed = true;
               break;
             } catch(e) {}
          }
          if(parsed) break;
      }
  }

  if (!parsed && !foundError) {
      console.log(`Failed at line ${i + 1}: ${lines[i]}`);
      foundError = true;
  }
}
