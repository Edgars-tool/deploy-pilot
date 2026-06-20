const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

async function autoDetect(context = {}) {
  const result = {
    platform: process.platform,
    modes: [],
    recommended: null,
    details: {}
  };

  try {
    execSync('docker --version', { stdio: 'ignore' });
    execSync('docker compose version', { stdio: 'ignore' });
    result.modes.push('docker');
    result.details.docker = true;
  } catch { result.details.docker = false; }

  try {
    execSync('pm2 --version', { stdio: 'ignore' });
    result.modes.push('pm2');
    result.details.pm2 = true;
  } catch { result.details.pm2 = false; }

  if (process.platform === 'linux') {
    try {
      execSync('systemctl --version', { stdio: 'ignore' });
      result.modes.push('systemd');
      result.details.systemd = true;
    } catch { result.details.systemd = false; }
  }

  const cwd = context.cwd || process.cwd();
  const pkgPath = path.join(cwd, 'package.json');
  if (fs.existsSync(pkgPath)) {
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    result.details.projectType = 'node';
    result.details.hasStartScript = !!pkg.scripts?.start;
  }

  result.details.hasDockerfile = fs.existsSync(path.join(cwd, 'Dockerfile'));
  result.details.hasPm2Config = fs.existsSync(path.join(cwd, 'ecosystem.config.js'));

  if (result.details.hasDockerfile) result.recommended = 'docker';
  else if (result.details.hasPm2Config && result.details.pm2) result.recommended = 'pm2';
  else if (result.details.projectType === 'node' && result.modes.includes('pm2')) result.recommended = 'pm2';
  else if (result.modes.includes('docker')) result.recommended = 'docker';
  else if (result.modes.includes('systemd')) result.recommended = 'systemd';
  else if (result.modes.includes('pm2')) result.recommended = 'pm2';
  else result.recommended = 'manual';

  return result;
}

module.exports = { autoDetect };
