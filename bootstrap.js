const fs = require('fs');
const path = require('path');

const root = 'c:\\Users\\sebas\\OneDrive\\Desktop\\Mis proyectos\\SV';
const legacyDir = path.join(root, 'legacy');

if (!fs.existsSync(legacyDir)) {
  fs.mkdirSync(legacyDir, { recursive: true });
}

// Move files to legacy, avoiding node_modules and .git
const keep = ['.git', '.gitignore', '.env', 'node_modules', 'legacy', 'bootstrap.js', 'docs', 'package.json', 'package-lock.json'];
const items = fs.readdirSync(root);
for (const item of items) {
  if (!keep.includes(item)) {
    const oldPath = path.join(root, item);
    const newPath = path.join(legacyDir, item);
    try { fs.renameSync(oldPath, newPath); } catch (e) {}
  }
}

// Scaffold directories
const dirs = [
  'apps/web/src/features', 'apps/web/src/shared', 'apps/web/src/app', 'apps/web/src/components', 'apps/web/src/hooks', 'apps/web/src/contexts',
  'services/core-api/src/Presentation/Controllers', 'services/core-api/src/Presentation/Routes', 'services/core-api/src/Presentation/Middlewares',
  'services/core-api/src/Application/UseCases', 'services/core-api/src/Domain', 'services/core-api/src/Infrastructure/Database', 'services/core-api/src/Infrastructure/Config', 'services/core-api/src/Shared',
  'packages/shared/src/utils', 'packages/shared/src/errors', 'packages/shared/src/patterns', 'packages/shared/src/types',
  'packages/domain/src/Entities', 'packages/domain/src/ValueObjects', 'packages/domain/src/Repositories',
  'packages/accounting-kernel/src',
  'packages/contracts/src/Commands', 'packages/contracts/src/Queries', 'packages/contracts/src/Events', 'packages/contracts/src/DTOs',
  'packages/event-bus/src',
  'packages/identity/src/Roles', 'packages/identity/src/Permissions', 'packages/identity/src/Tenants',
  'infra/docker', 'infra/firebase/emulators', 'infra/scripts',
  '.github/workflows',
  'tests/unit', 'tests/integration', 'tests/e2e'
];
dirs.forEach(d => fs.mkdirSync(path.join(root, d), { recursive: true }));

// Helper to write files
const writeFile = (filePath, content) => fs.writeFileSync(path.join(root, filePath), content.trim() + '\n');

// 1. Root configs
writeFile('package.json', JSON.stringify({
  name: "sv-contabilidades-monorepo",
  private: true,
  workspaces: ["apps/*", "services/*", "packages/*"],
  scripts: {
    "bootstrap": "npm install",
    "test": "vitest run",
    "lint": "eslint .",
    "format": "prettier --write \"**/*.{ts,tsx,js,json,md}\"",
    "prepare": "husky install"
  },
  devDependencies: {
    "typescript": "^5.0.0",
    "vitest": "^1.0.0",
    "eslint": "^8.0.0",
    "prettier": "^3.0.0",
    "husky": "^8.0.0",
    "lint-staged": "^15.0.0"
  },
  "lint-staged": {
    "*.{ts,tsx}": ["eslint --fix", "prettier --write"]
  }
}, null, 2));

writeFile('tsconfig.base.json', JSON.stringify({
  compilerOptions: {
    target: "ES2022",
    module: "CommonJS",
    moduleResolution: "node",
    strict: true,
    esModuleInterop: true,
    skipLibCheck: true,
    forceConsistentCasingInFileNames: true,
    resolveJsonModule: true,
    isolatedModules: true
  }
}, null, 2));

writeFile('.prettierrc', JSON.stringify({
  semi: true,
  trailingComma: "all",
  singleQuote: true,
  printWidth: 100,
  tabWidth: 2
}, null, 2));

writeFile('eslint.config.js', `
module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  plugins: ['@typescript-eslint'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended', 'prettier'],
  rules: {
    'no-console': 'warn',
    '@typescript-eslint/explicit-function-return-type': 'off',
  }
};
`);

writeFile('.editorconfig', `
root = true
[*]
indent_style = space
indent_size = 2
end_of_line = lf
charset = utf-8
trim_trailing_whitespace = true
insert_final_newline = true
`);

// 2. Shared Package
writeFile('packages/shared/package.json', JSON.stringify({
  name: "@sv/shared",
  version: "1.0.0",
  main: "src/index.ts",
  dependencies: {
    "uuid": "^9.0.0"
  },
  devDependencies: {
    "@types/uuid": "^9.0.0"
  }
}, null, 2));

writeFile('packages/shared/tsconfig.json', JSON.stringify({
  extends: "../../tsconfig.base.json",
  compilerOptions: {
    outDir: "./dist",
    rootDir: "./src"
  },
  include: ["src/**/*"]
}, null, 2));

// Result Pattern
writeFile('packages/shared/src/patterns/Result.ts', `
export class Result<T> {
  public isSuccess: boolean;
  public isFailure: boolean;
  public error: string | null;
  private _value: T | null;

  private constructor(isSuccess: boolean, error: string | null, value: T | null) {
    if (isSuccess && error) {
      throw new Error("InvalidOperation: A result cannot be successful and contain an error");
    }
    if (!isSuccess && !error) {
      throw new Error("InvalidOperation: A failing result needs to contain an error message");
    }
    this.isSuccess = isSuccess;
    this.isFailure = !isSuccess;
    this.error = error;
    this._value = value;
  }

  public getValue(): T {
    if (!this.isSuccess) {
      throw new Error("Can't get the value of an error result. Use 'error' instead");
    }
    return this._value as T;
  }

  public static ok<U>(value?: U): Result<U> {
    return new Result<U>(true, null, value as U);
  }

  public static fail<U>(error: string): Result<U> {
    return new Result<U>(false, error, null);
  }
}
`);

// Either Pattern
writeFile('packages/shared/src/patterns/Either.ts', `
export type Either<L, A> = Left<L, A> | Right<L, A>;

export class Left<L, A> {
  readonly value: L;
  constructor(value: L) { this.value = value; }
  isLeft(): this is Left<L, A> { return true; }
  isRight(): this is Right<L, A> { return false; }
}

export class Right<L, A> {
  readonly value: A;
  constructor(value: A) { this.value = value; }
  isLeft(): this is Left<L, A> { return false; }
  isRight(): this is Right<L, A> { return true; }
}

export const left = <L, A>(l: L): Either<L, A> => new Left(l);
export const right = <L, A>(a: A): Either<L, A> => new Right(a);
`);

// UUID VO
writeFile('packages/shared/src/types/UUID.ts', `
import { v4 as uuidv4, validate as uuidValidate } from 'uuid';
import { Result } from '../patterns/Result';

export class UUID {
  private readonly value: string;

  private constructor(value: string) {
    this.value = value;
  }

  public static create(): UUID {
    return new UUID(uuidv4());
  }

  public static fromString(id: string): Result<UUID> {
    if (!uuidValidate(id)) {
      return Result.fail<UUID>("Invalid UUID format.");
    }
    return Result.ok<UUID>(new UUID(id));
  }

  public getValue(): string {
    return this.value;
  }

  public equals(other: UUID): boolean {
    if (other === null || other === undefined) {
      return false;
    }
    return this.value === other.getValue();
  }
}
`);

// Money VO
writeFile('packages/shared/src/types/Money.ts', `
import { Result } from '../patterns/Result';

export type Currency = 'CLP' | 'USD' | 'EUR';

export class Money {
  private readonly amountInCents: number;
  private readonly currency: Currency;

  private constructor(amountInCents: number, currency: Currency) {
    this.amountInCents = amountInCents;
    this.currency = currency;
  }

  public static create(amountInCents: number, currency: Currency = 'CLP'): Result<Money> {
    if (!Number.isInteger(amountInCents)) {
      return Result.fail<Money>("Amount must be an integer representing cents/micros.");
    }
    return Result.ok<Money>(new Money(amountInCents, currency));
  }

  public getAmount(): number {
    return this.amountInCents;
  }

  public getCurrency(): Currency {
    return this.currency;
  }

  public add(other: Money): Result<Money> {
    if (this.currency !== other.currency) {
      return Result.fail<Money>("Cannot add different currencies.");
    }
    return Result.ok<Money>(new Money(this.amountInCents + other.amountInCents, this.currency));
  }

  public subtract(other: Money): Result<Money> {
    if (this.currency !== other.currency) {
      return Result.fail<Money>("Cannot subtract different currencies.");
    }
    return Result.ok<Money>(new Money(this.amountInCents - other.amountInCents, this.currency));
  }
}
`);

writeFile('packages/shared/src/index.ts', `
export * from './patterns/Result';
export * from './patterns/Either';
export * from './types/UUID';
export * from './types/Money';
`);

// 3. Core API (Backend)
writeFile('services/core-api/package.json', JSON.stringify({
  name: "@sv/core-api",
  version: "1.0.0",
  main: "src/server.ts",
  dependencies: {
    "express": "^4.18.2",
    "cors": "^2.8.5",
    "helmet": "^7.0.0",
    "@sv/shared": "*"
  },
  devDependencies: {
    "@types/express": "^4.17.17",
    "@types/cors": "^2.8.13"
  }
}, null, 2));

writeFile('services/core-api/tsconfig.json', JSON.stringify({
  extends: "../../tsconfig.base.json",
  compilerOptions: {
    outDir: "./dist",
    rootDir: "./src"
  },
  include: ["src/**/*"]
}, null, 2));

writeFile('services/core-api/src/server.ts', `
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json());

app.get('/health', (req, res) => {
  res.status(200).json({ status: 'OK', message: 'SV Contabilidades Core API is running' });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(\`Core API listening on port \${PORT}\`);
});
`);

// 4. Frontend (Web)
writeFile('apps/web/package.json', JSON.stringify({
  name: "@sv/web",
  version: "1.0.0",
  scripts: {
    "dev": "vite",
    "build": "tsc && vite build"
  },
  dependencies: {
    "react": "^18.2.0",
    "react-dom": "^18.2.0",
    "react-router-dom": "^6.14.0",
    "@sv/shared": "*"
  },
  devDependencies: {
    "@types/react": "^18.2.15",
    "@types/react-dom": "^18.2.7",
    "@vitejs/plugin-react": "^4.0.3",
    "tailwindcss": "^3.3.3",
    "autoprefixer": "^10.4.14",
    "postcss": "^8.4.27",
    "vite": "^4.4.5"
  }
}, null, 2));

writeFile('apps/web/vite.config.ts', `
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
});
`);

writeFile('apps/web/tailwind.config.js', `
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {},
  },
  plugins: [],
}
`);

writeFile('apps/web/postcss.config.js', `
module.exports = {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
}
`);

writeFile('apps/web/index.html', `
<!DOCTYPE html>
<html lang="es">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>SV Contabilidades ERP</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`);

writeFile('apps/web/src/main.tsx', `
import React from 'react';
import ReactDOM from 'react-dom/client';
import './index.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <div className="min-h-screen bg-gray-100 flex items-center justify-center">
      <h1 className="text-3xl font-bold text-blue-600">SV Contabilidades ERP - Bootstrapped</h1>
    </div>
  </React.StrictMode>
);
`);

writeFile('apps/web/src/index.css', `
@tailwind base;
@tailwind components;
@tailwind utilities;
`);

// 5. Packages placeholders
['domain', 'accounting-kernel', 'contracts', 'event-bus', 'identity'].forEach(pkg => {
  writeFile('packages/' + pkg + '/package.json', JSON.stringify({
    name: '@sv/' + pkg,
    version: "1.0.0",
    main: "src/index.ts"
  }, null, 2));
  writeFile('packages/' + pkg + '/src/index.ts', '// Entry point for ' + pkg + '\\nexport {};');
});

// Github actions CI
const ciYml = 
"name: CI\\n" +
"\\n" +
"on:\\n" +
"  push:\\n" +
"    branches: [ \\"main\\" ]\\n" +
"  pull_request:\\n" +
"    branches: [ \\"main\\" ]\\n" +
"\\n" +
"jobs:\\n" +
"  build:\\n" +
"    runs-on: ubuntu-latest\\n" +
"    steps:\\n" +
"    - uses: actions/checkout@v3\\n" +
"    - name: Use Node.js\\n" +
"      uses: actions/setup-node@v3\\n" +
"      with:\\n" +
"        node-version: '18.x'\\n" +
"    - run: npm ci\\n" +
"    - run: npm run lint\\n" +
"    - run: npm run test\\n";
writeFile('.github/workflows/ci.yml', ciYml);

console.log('Project Bootstrap Complete.');
