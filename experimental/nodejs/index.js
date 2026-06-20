// deploy-pilot — experimental Node.js prototype (non-canonical)
// Canonical implementation lives in ../../SKILL.md and ../../scripts/deploy-pilot.sh
const { autoDetect } = require('./lib/detect');
const { generateConfig } = require('./lib/config');
const { deploy } = require('./lib/deploy');
const { healthCheck } = require('./lib/health');
const { rollback, createSnapshot } = require('./lib/rollback');

module.exports = {
  name: 'deploy-pilot',
  version: '1.1.0',
  description: 'Experimental Node.js prototype — see SKILL.md for the canonical bash implementation',

  detect: (ctx) => autoDetect(ctx),
  config: (ctx) => generateConfig(ctx),
  deploy: (ctx) => deploy(ctx),
  health: (ctx) => healthCheck(ctx),
  rollback: (ctx) => rollback(ctx),
  createSnapshot,

  commands: {
    'deploy:detect': 'detect',
    'deploy:config': 'config',
    'deploy:run': 'deploy',
    'deploy:health': 'health',
    'deploy:rollback': 'rollback'
  }
};
