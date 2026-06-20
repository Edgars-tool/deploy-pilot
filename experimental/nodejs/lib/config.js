const fs = require('fs');
const path = require('path');

const TPL_DIR = path.join(__dirname, '..', '..', '..', 'templates');

const FILE_MAP = {
  docker: ['Dockerfile.template', 'docker-compose.yml.template'],
  pm2: ['ecosystem.config.js.template'],
  systemd: ['systemd.service.template']
};

const OUTPUT_NAME = {
  'Dockerfile.template': 'Dockerfile',
  'docker-compose.yml.template': 'docker-compose.yml',
  'ecosystem.config.js.template': 'ecosystem.config.js',
  'systemd.service.template': (opts) => `${opts.appName || 'app'}.service`
};

async function generateConfig(context = {}) {
  const { mode, projectPath = process.cwd(), options = {} } = context;
  if (!FILE_MAP[mode]) {
    throw new Error(`Unsupported mode: ${mode}. Available: ${Object.keys(FILE_MAP).join(', ')}`);
  }

  const written = [];
  for (const tpl of FILE_MAP[mode]) {
    const src = path.join(TPL_DIR, tpl);
    const outName = typeof OUTPUT_NAME[tpl] === 'function' ? OUTPUT_NAME[tpl](options) : OUTPUT_NAME[tpl];
    const dst = path.join(projectPath, outName);
    fs.copyFileSync(src, dst);
    written.push(dst);
  }

  return { mode, files: written };
}

module.exports = { generateConfig };
