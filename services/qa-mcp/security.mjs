const LOCAL_HOST = '127.0.0.1';
const APP_PORT = '3011';
const LOCAL_EMULATOR_PORTS = new Set(['8080', '9099']);
const STATIC_ASSET_HOSTS = new Set([
  'cdnjs.cloudflare.com',
  'cdn.jsdelivr.net',
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'www.gstatic.com'
]);

export function isAllowedBrowserRequest(rawUrl, resourceType = '') {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return false;
  }

  if (url.protocol === 'http:' && url.hostname === LOCAL_HOST && url.port === APP_PORT) {
    if (resourceType === 'document' && url.pathname.endsWith('.html')) {
      return url.searchParams.get('firebaseEmulator') === '1';
    }
    return true;
  }

  if (
    url.protocol === 'http:' &&
    url.hostname === LOCAL_HOST &&
    LOCAL_EMULATOR_PORTS.has(url.port)
  ) {
    return true;
  }

  return url.protocol === 'https:' && STATIC_ASSET_HOSTS.has(url.hostname);
}

export function localTestPageUrl(portal) {
  const pages = {
    login: 'login.html',
    contador: 'admin.html',
    cliente: 'cliente.html'
  };
  const page = pages[portal];
  if (!page) throw new Error('Portal no permitido.');
  return `http://${LOCAL_HOST}:${APP_PORT}/${page}?firebaseEmulator=1`;
}
