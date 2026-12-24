import assert from 'node:assert/strict';
import test from 'node:test';
import { isAllowedBrowserRequest, localTestPageUrl } from './security.mjs';

test('only allows the local app on the isolated test port with emulator mode', () => {
  assert.equal(
    isAllowedBrowserRequest('http://127.0.0.1:3011/login.html?firebaseEmulator=1', 'document'),
    true
  );
  assert.equal(
    isAllowedBrowserRequest('http://127.0.0.1:3011/admin.html', 'document'),
    false
  );
  assert.equal(
    isAllowedBrowserRequest('http://localhost:3000/admin.html?firebaseEmulator=1', 'document'),
    false
  );
  assert.equal(
    isAllowedBrowserRequest('https://example.com/login.html?firebaseEmulator=1', 'document'),
    false
  );
});

test('allows only local Firebase emulators and static asset hosts outside the app', () => {
  assert.equal(isAllowedBrowserRequest('http://127.0.0.1:9099/identitytoolkit.googleapis.com'), true);
  assert.equal(isAllowedBrowserRequest('http://127.0.0.1:8080/v1/projects/demo-sv-local'), true);
  assert.equal(isAllowedBrowserRequest('http://127.0.0.1:3000/api/chat'), false);
  assert.equal(isAllowedBrowserRequest('https://www.gstatic.com/firebasejs/9.23.0/firebase-app.js'), true);
  assert.equal(isAllowedBrowserRequest('https://identitytoolkit.googleapis.com/v1/accounts:signIn'), false);
});

test('maps portal names to fixed emulator-only URLs', () => {
  assert.equal(
    localTestPageUrl('contador'),
    'http://127.0.0.1:3011/admin.html?firebaseEmulator=1'
  );
  assert.throws(() => localTestPageUrl('https://example.com'), /Portal no permitido/);
});
