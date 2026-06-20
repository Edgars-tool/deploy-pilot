const { execSync } = require('child_process');
const http = require('http');
const https = require('https');

async function deploy(context = {}) {
  const { mode, projectPath = process.cwd(), options = {} } = context;
  const result = { success: false, mode, steps: [], error: null };

  try {
    switch (mode) {
      case 'docker':  return await deployDocker(projectPath, options, result);
      case 'pm2':     return await deployPM2(projectPath, options, result);
      case 'systemd': return await deploySystemd(projectPath, options, result);
      default: throw new Error(`Unknown mode: ${mode}`);
    }
  } catch (err) {
    result.error = err.message;
    return result;
  }
}

async function deployDocker(projectPath, options, result) {
  result.steps.push('Building Docker image...');
  execSync('docker compose build', { cwd: projectPath, stdio: 'inherit' });

  result.steps.push('Starting containers...');
  execSync('docker compose up -d', { cwd: projectPath, stdio: 'inherit' });

  result.steps.push('Waiting for health check...');
  await waitForHealth(options.healthUrl || 'http://localhost:3000/health', options.timeout || 60000);

  result.success = true;
  result.steps.push('Docker deployment completed');
  return result;
}

async function deployPM2(projectPath, options, result) {
  result.steps.push('Installing dependencies...');
  execSync('npm ci --production', { cwd: projectPath, stdio: 'inherit' });

  result.steps.push('Starting PM2 process...');
  const configFile = options.configFile || 'ecosystem.config.js';
  execSync(`pm2 start ${configFile}`, { cwd: projectPath, stdio: 'inherit' });

  result.steps.push('Saving PM2 state...');
  execSync('pm2 save', { cwd: projectPath, stdio: 'inherit' });

  result.success = true;
  result.steps.push('PM2 deployment completed');
  return result;
}

async function deploySystemd(projectPath, options, result) {
  const serviceName = options.appName || 'app';
  const serviceFile = `/etc/systemd/system/${serviceName}.service`;

  if (process.platform !== 'linux') {
    result.steps.push('systemd deployment requires Linux. Manual install required:');
    result.steps.push(`sudo cp ${serviceName}.service ${serviceFile}`);
    result.steps.push('sudo systemctl daemon-reload && sudo systemctl enable --now ' + serviceName);
    result.success = true;
    return result;
  }

  try {
    execSync(`sudo cp ${serviceName}.service ${serviceFile}`, { cwd: projectPath, stdio: 'inherit' });
    execSync('sudo systemctl daemon-reload', { stdio: 'inherit' });
    execSync(`sudo systemctl enable ${serviceName}`, { stdio: 'inherit' });
    execSync(`sudo systemctl start ${serviceName}`, { stdio: 'inherit' });
    result.steps.push('Systemd service started');
  } catch {
    result.steps.push('Manual install required:');
    result.steps.push(`sudo cp ${serviceName}.service ${serviceFile}`);
    result.steps.push('sudo systemctl daemon-reload && sudo systemctl enable --now ' + serviceName);
  }

  result.success = true;
  return result;
}

function waitForHealth(url, timeout) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const client = url.startsWith('https') ? https : http;
      const req = client.get(url, (res) => {
        if (res.statusCode === 200) return resolve();
        if (Date.now() - start > timeout) return reject(new Error('Health check timeout'));
        setTimeout(check, 2000);
      });
      req.on('error', () => {
        if (Date.now() - start > timeout) return reject(new Error('Health check timeout'));
        setTimeout(check, 2000);
      });
      req.setTimeout(5000, () => req.destroy());
    };
    check();
  });
}

module.exports = { deploy };
