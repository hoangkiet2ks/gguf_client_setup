const path = require('node:path');
const { PROJECT_ROOT } = require('./config/paths');
require('dotenv').config({ path: path.join(PROJECT_ROOT, '.env') });
const { isLoopbackHost } = require('./security/security');
const { createApp } = require('./app');

const host = process.env.BIND_HOST || '127.0.0.1';
const port = Number(process.env.PORT || 5174);
const { app, startWorkers, comfyUrl } = createApp({ projectRoot: PROJECT_ROOT });
const server = app.listen(port, host, () => {
  if (!isLoopbackHost(host)) console.warn('ImageGen is listening outside loopback.');
  console.log('ImageGen listening on http://' + host + ':' + server.address().port);
  console.log('ComfyUI target ' + comfyUrl);
  startWorkers();
});
