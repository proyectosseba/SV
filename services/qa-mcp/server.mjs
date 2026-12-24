import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { chromium } from 'playwright';
import { z } from 'zod';
import { isAllowedBrowserRequest, localTestPageUrl } from './security.mjs';

const serviceDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(serviceDirectory, '../..');
const legacyDirectory = path.join(repositoryRoot, 'legacy');
const appPort = 3011;
const emulatorPorts = [8080, 9099];
const demoClientEmail = 'qa.techpro@example.test';
const demoAdminEmail = 'qa.contador@example.test';
const testFiles = {
  accounting: ['legacy/accountingDomain.node-test.js'],
  rollup: ['legacy/rollupLogic.node-test.js']
};

let testBackend = null;
let backendOutput = '';
let demoClientCredentials = null;

function textResult(text, isError = false) {
  return { content: [{ type: 'text', text }], isError };
}

function canConnect(port, host = '127.0.0.1') {
  return new Promise(resolve => {
    const socket = net.createConnection({ port, host });
    const finish = value => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(800, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

async function emulatorStatus() {
  const entries = await Promise.all(emulatorPorts.map(async port => [port, await canConnect(port)]));
  return Object.fromEntries(entries);
}

function appendBackendOutput(chunk) {
  backendOutput = `${backendOutput}${chunk.toString()}`.slice(-8000);
}

async function waitForBackend(child) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`El backend de pruebas terminó al iniciar.\n${backendOutput}`);
    }
    try {
      const response = await fetch('http://127.0.0.1:3011/login.html?firebaseEmulator=1', {
        signal: AbortSignal.timeout(1000)
      });
      if (response.ok) return;
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  child.kill();
  throw new Error(`El backend local no inició a tiempo.\n${backendOutput}`);
}

async function startTestBackend() {
  const emulators = await emulatorStatus();
  const unavailable = Object.entries(emulators).filter(([, available]) => !available);
  if (unavailable.length) {
    throw new Error(
      `Primero inicia Firebase Emulator (puertos ${unavailable.map(([port]) => port).join(', ')}).`
    );
  }

  if (testBackend && testBackend.exitCode === null) {
    return 'El backend aislado ya está activo en http://127.0.0.1:3011.';
  }
  if (await canConnect(appPort)) {
    throw new Error('El puerto 3011 ya está ocupado; no se conectó a ese proceso.');
  }

  backendOutput = '';
  const child = spawn(process.execPath, [path.join(legacyDirectory, 'server.js')], {
    cwd: legacyDirectory,
    env: {
      ...process.env,
      PORT: String(appPort),
      HOST: '127.0.0.1',
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FIREBASE_EMULATOR_PROJECT_ID: 'demo-sv-local',
      ADMIN_EMAIL: demoAdminEmail,
      GEMINI_API_KEY: 'ACA_VA_TU_API_KEY_DE_GEMINI',
      CLIENT_SELF_REGISTRATION_ENABLED: 'true',
      GOOGLE_SHEETS_WEBHOOK_URL: '',
      DISABLE_EXTERNAL_WEBHOOKS: 'true'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child.stdout.on('data', appendBackendOutput);
  child.stderr.on('data', appendBackendOutput);
  child.once('exit', () => {
    if (testBackend === child) testBackend = null;
  });
  testBackend = child;
  await waitForBackend(child);
  return 'Backend de pruebas iniciado en el puerto 3011 con Firestore Emulator; Gemini y webhooks externos están desactivados.';
}

async function seedSyntheticWorkspace() {
  const emulators = await emulatorStatus();
  const unavailable = Object.entries(emulators).filter(([, available]) => !available);
  if (unavailable.length) {
    throw new Error(
      `Primero inicia Firebase Emulator (puertos ${unavailable.map(([port]) => port).join(', ')}).`
    );
  }

  const password = `${randomBytes(18).toString('base64url')}A7!`;
  const child = spawn(process.execPath, [path.join(legacyDirectory, 'qa-seed.js')], {
    cwd: legacyDirectory,
    env: {
      ...process.env,
      FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
      FIREBASE_EMULATOR_PROJECT_ID: 'demo-sv-local',
      QA_TEST_CLIENT_PASSWORD: password
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const output = await new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk.toString(); });
    child.stderr.on('data', chunk => { stderr += chunk.toString(); });
    child.once('error', reject);
    child.once('exit', code => {
      if (code !== 0) {
        reject(new Error(stderr || stdout || `El sembrado QA terminó con código ${code}.`));
        return;
      }
      resolve(stdout);
    });
  });

  const seedResult = JSON.parse(output.trim().split(/\r?\n/).pop());
  if (!seedResult.success || seedResult.ambiente !== 'Firebase Emulator demo-sv-local') {
    throw new Error('El sembrado no confirmó el entorno demo esperado.');
  }
  demoClientCredentials = { email: demoClientEmail, password };
  return seedResult;
}

async function stopTestBackend() {
  const child = testBackend;
  if (!child || child.exitCode !== null) {
    testBackend = null;
    return 'El puente no tiene un backend de pruebas activo que detener.';
  }

  child.kill();
  await Promise.race([
    new Promise(resolve => child.once('exit', resolve)),
    new Promise(resolve => setTimeout(resolve, 3000))
  ]);
  testBackend = null;
  return 'Se detuvo únicamente el backend de pruebas iniciado por este puente.';
}

async function inspectPortal(portal) {
  if (!testBackend || testBackend.exitCode !== null) {
    throw new Error('Inicia primero el backend aislado con start_local_test_backend.');
  }

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1365, height: 900 } });
    await page.route('**/*', route => {
      const request = route.request();
      if (isAllowedBrowserRequest(request.url(), request.resourceType())) {
        return route.continue();
      }
      return route.abort();
    });

    await page.goto(localTestPageUrl('login'), {
      waitUntil: 'domcontentloaded',
      timeout: 20000
    });

    if (portal === 'cliente') {
      if (!demoClientCredentials) {
        throw new Error('Ejecuta seed_synthetic_workspace antes de inspeccionar el portal cliente.');
      }
      await page.locator('#login-email').fill(demoClientCredentials.email);
      await page.locator('#login-password').fill(demoClientCredentials.password);
      await page.locator('#login-btn').click();
      await page.waitForURL(url => url.pathname.endsWith('/cliente.html'), { timeout: 20000 });
    } else if (portal === 'contador') {
      await page.evaluate(async email => {
        const mockGoogleIdToken = JSON.stringify({
          sub: 'sv-local-qa-admin',
          email,
          email_verified: true,
          name: 'Contador Demo QA'
        });
        const credential = firebase.auth.GoogleAuthProvider.credential(mockGoogleIdToken);
        await firebase.auth().signInWithCredential(credential);
      }, demoAdminEmail);
      await page.waitForURL(url => url.pathname.endsWith('/admin.html'), { timeout: 20000 });
    }

    await page.waitForTimeout(800);

    const emulatorMode = await page.evaluate(() => window.useFirebaseEmulator === true);
    if (!emulatorMode) {
      throw new Error('Se bloqueó la inspección porque la página no confirmó Firebase Emulator.');
    }

    const pageText = await page.locator('body').innerText({ timeout: 5000 }).catch(() => '');
    const screenshot = await page.screenshot({ type: 'png', fullPage: true });
    return {
      content: [
        {
          type: 'text',
          text: `Portal solicitado: ${portal}\nURL local: ${page.url()}\nModo emulador: confirmado\n\n${pageText.slice(0, 8000)}`
        },
        { type: 'image', data: screenshot.toString('base64'), mimeType: 'image/png' }
      ]
    };
  } finally {
    await browser.close();
  }
}

function runNodeTests(suite) {
  const files = suite === 'all'
    ? [...testFiles.accounting, ...testFiles.rollup]
    : testFiles[suite];
  if (!files) throw new Error('Suite no permitida.');

  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--test', ...files], {
      cwd: repositoryRoot,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let output = '';
    const append = chunk => {
      output = `${output}${chunk.toString()}`.slice(-20000);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error('La suite de pruebas excedió el límite de 60 segundos.'));
    }, 60000);
    child.once('error', error => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once('exit', code => {
      clearTimeout(timeout);
      resolve({ code, output });
    });
  });
}

const server = new McpServer({ name: 'sv-local-qa', version: '1.0.0' });

server.tool(
  'check_test_environment',
  'Comprueba si Firebase Emulator está disponible y si este puente controla un backend aislado.',
  {},
  async () => {
    const emulators = await emulatorStatus();
    const appPortInUse = await canConnect(appPort);
    return textResult(JSON.stringify({
      emulatorProject: 'demo-sv-local',
      authEmulator: emulators[9099],
      firestoreEmulator: emulators[8080],
      testBackendStartedByBridge: Boolean(testBackend && testBackend.exitCode === null),
      syntheticClientLoginAvailableInBridge: Boolean(demoClientCredentials),
      testPortOccupiedByUnknownProcess: appPortInUse && (!testBackend || testBackend.exitCode !== null)
    }, null, 2));
  }
);

server.tool(
  'start_local_test_backend',
  'Inicia el servidor de pruebas solo si ambos emuladores están activos y el puerto local está libre.',
  {},
  async () => {
    try {
      return textResult(await startTestBackend());
    } catch (error) {
      return textResult(error.message, true);
    }
  }
);

server.tool(
  'seed_synthetic_workspace',
  'Crea una empresa y operaciones ficticias únicamente en Firebase Emulator.',
  {},
  async () => {
    try {
      const result = await seedSyntheticWorkspace();
      return textResult(JSON.stringify(result, null, 2));
    } catch (error) {
      return textResult(error.message, true);
    }
  }
);

server.tool(
  'stop_local_test_backend',
  'Detiene únicamente el proceso de backend de pruebas iniciado por este puente.',
  {},
  async () => {
    return textResult(await stopTestBackend());
  }
);

server.tool(
  'inspect_local_portal',
  'Abre una pantalla permitida en localhost:3011, confirma Firebase Emulator y devuelve texto más captura visual.',
  { portal: z.enum(['login', 'contador', 'cliente']) },
  async ({ portal }) => {
    try {
      return await inspectPortal(portal);
    } catch (error) {
      return textResult(error.message, true);
    }
  }
);

server.tool(
  'run_accounting_checks',
  'Ejecuta únicamente las pruebas sintéticas predefinidas de asientos contables y rollups.',
  { suite: z.enum(['accounting', 'rollup', 'all']).default('all') },
  async ({ suite }) => {
    try {
      const result = await runNodeTests(suite);
      return textResult(`Código de salida: ${result.code}\n\n${result.output}`, result.code !== 0);
    } catch (error) {
      return textResult(error.message, true);
    }
  }
);

server.tool(
  'list_test_scenarios',
  'Describe los escenarios sintéticos disponibles y el alcance de cada suite.',
  {},
  async () => textResult([
    'accounting: ventas, compras, clasificación de gastos y activos, asientos de banco y balance de debe/haber.',
    'rollup: antigüedad de alertas, períodos y fechas de vencimiento.',
    'all: ejecuta ambas suites Node.js.',
    'seed_synthetic_workspace crea una empresa demo, tres DTE, tres trabajadores y liquidaciones, F29 simulado, movimientos pendientes y un documento PDF en el emulador.',
    'Las pruebas nunca presentan declaraciones al SII ni ejecutan pagos bancarios.'
  ].join('\n'))
);

const transport = new StdioServerTransport();
await server.connect(transport);

async function shutdown() {
  await stopTestBackend();
  await server.close();
}

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
