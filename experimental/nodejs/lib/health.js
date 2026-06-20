const http = require('http');
const https = require('https');
const { execSync } = require('child_process');

async function healthCheck(context = {}) {
  const { mode, options = {} } = context;
  const checks = [];

  if (options.healthUrl) {
    try {
      await httpCheck(options.healthUrl, options.timeout || 5000);
      checks.push({ name: 'HTTP Health', status: 'pass', url: options.healthUrl });
    } catch (err) {
      checks.push({ name: 'HTTP Health', status: 'fail', error: err.message });
    }
  }

  switch (mode) {
    case 'docker':  checks.push(...await dockerHealth()); break;
    case 'pm2':     checks.push(...await pm2Health()); break;
    case 'systemd': checks.push(...await systemdHealth(options)); break;
  }

  const passed = checks.filter(c => c.status === 'pass').length;
  return {
    healthy: passed === checks.length,
    passed,
    total: checks.length,
    checks,
    timestamp: new Date().toISOString()
  };
}

function httpCheck(url, timeout) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https') ? https : http;
    const req = client.get(url, (res) => {
      if (res.statusCode >= 200 && res.statusCode < 300) resolve();
      else reject(new Error(`HTTP ${res.statusCode}`));
    });
    req.on('error', reject);
    req.setTimeout(timeout, () => req.destroy(new Error('Timeout')));
  });
}

async function dockerHealth() {
  const checks = [];
  try {
    const output = execSync('docker compose ps --format json', { encoding: 'utf8', stdio: 'pipe' });
    const containers = output.trim().split('\n').filter(Boolean).map(JSON.parse);
    for (const c of containers) {
      checks.push({
        name: `Docker: ${c.Name}`,
        status: c.State === 'running' ? 'pass' : 'fail'
      });
    }
  } catch (err) {
    checks.push({ name: 'Docker Compose', status: 'fail', error: err.message });
  }
  return checks;
}

async function pm2Health() {
  const checks = [];
  try {
    const output = execSync('pm2 jlist', { encoding: 'utf8', stdio: 'pipe' });
    const processes = JSON.parse(output);
    for (const p of processes) {
      checks.push({
        name: `PM2: ${p.name}`,
        status: p.pm2_env?.status === 'online' ? 'pass' : 'fail'
      });
    }
  } catch (err) {
    checks.push({ name: 'PM2', status: 'fail', error: err.message });
  }
  return checks;
}

async function systemdHealth(options) {
  const checks = [];
  const serviceName = options.appName || 'app';
  try {
    const output = execSync(`systemctl is-active ${serviceName}`, { encoding: 'utf8', stdio: 'pipe' }).trim();
    checks.push({
      name: `Systemd: ${serviceName}`,
      status: output === 'active' ? 'pass' : 'fail'
    });
  } catch (err) {
    checks.push({ name: `Systemd: ${serviceName}`, status: 'fail', error: err.message });
  }
  return checks;
}

module.exports = { healthCheck };
