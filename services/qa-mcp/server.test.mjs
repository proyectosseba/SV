import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const serviceDirectory = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(serviceDirectory, '../..');
const serverPath = path.join(serviceDirectory, 'server.mjs');

test('starts over stdio and exposes only bounded QA tools', { timeout: 15000 }, async () => {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    cwd: repositoryRoot
  });
  const client = new Client({ name: 'qa-mcp-test', version: '1.0.0' });

  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    const names = tools.map(tool => tool.name).sort();

    assert.deepEqual(names, [
      'check_test_environment',
      'inspect_local_portal',
      'list_test_scenarios',
      'run_accounting_checks',
      'seed_synthetic_workspace',
      'start_local_test_backend',
      'stop_local_test_backend'
    ]);

    const result = await client.callTool({
      name: 'list_test_scenarios',
      arguments: {}
    });
    assert.match(result.content[0].text, /nunca presentan declaraciones al SII/);

    const checks = await client.callTool({
      name: 'run_accounting_checks',
      arguments: { suite: 'all' }
    });
    assert.equal(checks.isError, false);
    assert.match(checks.content[0].text, /pass 10/);
  } finally {
    await client.close();
  }
});
