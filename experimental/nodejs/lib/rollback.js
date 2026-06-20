const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROLLBACK_DIR = path.join(process.cwd(), '.deploy-rollback');
const KEEP = 5;

async function rollback(context = {}) {
  const { mode, options = {} } = context;
  const result = { success: false, mode, steps: [], error: null };

  try {
    if (!fs.existsSync(ROLLBACK_DIR)) {
      throw new Error('No rollback snapshots found');
    }

    const snapshots = fs.readdirSync(ROLLBACK_DIR)
      .filter(f => f.startsWith('snapshot-'))
      .sort()
      .reverse();

    if (snapshots.length === 0) throw new Error('No valid snapshots');

    const targetSnapshot = options.snapshot || snapshots[0];
    const snapshotPath = path.join(ROLLBACK_DIR, targetSnapshot);

    result.steps.push(`Rolling back to: ${targetSnapshot}`);

    switch (mode) {
      case 'docker':  await rollbackDocker(snapshotPath, result); break;
      case 'pm2':     await rollbackPM2(snapshotPath, result); break;
      case 'systemd': await rollbackSystemd(snapshotPath, options, result); break;
      default: throw new Error(`Rollback not supported for mode: ${mode}`);
    }

    result.success = true;
    result.steps.push('Rollback completed');
  } catch (err) {
    result.error = err.message;
  }

  return result;
}

async function rollbackDocker(snapshotPath, result) {
  const composeFile = path.join(snapshotPath, 'docker-compose.yml');
  if (fs.existsSync(composeFile)) {
    fs.copyFileSync(composeFile, path.join(process.cwd(), 'docker-compose.yml'));
    result.steps.push('Restored docker-compose.yml');
  }
  result.steps.push('Re-deploying previous version...');
  execSync('docker compose up -d', { cwd: process.cwd(), stdio: 'inherit' });
}

async function rollbackPM2(snapshotPath, result) {
  const configFile = path.join(snapshotPath, 'ecosystem.config.js');
  if (fs.existsSync(configFile)) {
    fs.copyFileSync(configFile, path.join(process.cwd(), 'ecosystem.config.js'));
    result.steps.push('Restored ecosystem.config.js');
  }
  result.steps.push('Restarting PM2...');
  execSync('pm2 reload all', { cwd: process.cwd(), stdio: 'inherit' });
}

async function rollbackSystemd(snapshotPath, options, result) {
  const serviceName = options.appName || 'app';
  const serviceFile = path.join(snapshotPath, `${serviceName}.service`);

  if (fs.existsSync(serviceFile)) {
    result.steps.push('Restoring systemd service...');
    execSync(`sudo cp ${serviceFile} /etc/systemd/system/${serviceName}.service`, { stdio: 'inherit' });
    execSync('sudo systemctl daemon-reload', { stdio: 'inherit' });
    execSync(`sudo systemctl restart ${serviceName}`, { stdio: 'inherit' });
  }
}

async function createSnapshot(mode, options = {}) {
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const snapshotName = `snapshot-${timestamp}`;
  const snapshotPath = path.join(ROLLBACK_DIR, snapshotName);
  fs.mkdirSync(snapshotPath, { recursive: true });

  const filesToBackup = {
    docker: ['docker-compose.yml', 'Dockerfile'],
    pm2: ['ecosystem.config.js', 'package.json'],
    systemd: [`${options.appName || 'app'}.service`]
  };

  for (const file of filesToBackup[mode] || []) {
    const src = path.join(process.cwd(), file);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(snapshotPath, file));
  }

  // Rotate: keep latest KEEP
  const all = fs.readdirSync(ROLLBACK_DIR).filter(f => f.startsWith('snapshot-')).sort();
  while (all.length > KEEP) {
    const old = all.shift();
    fs.rmSync(path.join(ROLLBACK_DIR, old), { recursive: true });
  }

  return snapshotName;
}

module.exports = { rollback, createSnapshot };
