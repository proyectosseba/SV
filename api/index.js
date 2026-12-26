'use strict';

/**
 * Entrypoint Serverless para Vercel.
 * Reexporta la instancia Express de `legacy/server.js` sin invocar `app.listen()` ni listeners de proceso.
 */
const app = require('../legacy/server.js');

module.exports = app;
