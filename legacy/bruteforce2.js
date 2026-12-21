const fs = require('fs');
const acorn = require('acorn');

let baseCode = fs.readFileSync('js/admin.js', 'utf8');

const variants = [
  "", "}", "})", "});", "};", "})}", "});}"
];

for(const v of variants) {
  try {
    acorn.parse(baseCode + '\\n' + v, { ecmaVersion: 2022, locations: true });
    console.log(`Success with: "${v}"`);
    fs.writeFileSync('js/admin.js', baseCode + '\\n' + v);
    process.exit(0);
  } catch (e) {
    console.log(`Failed with "${v}": ${e.message}`);
  }
}
