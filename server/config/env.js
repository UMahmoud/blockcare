'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * Lightweight zero-dependency .env file loader (does not overwrite existing process.env vars).
 */
function loadEnvFile(envPath = path.resolve(__dirname, '..', '..', '.env')) {
  if (!fs.existsSync(envPath)) return {};
  const loaded = {};
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;

    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (process.env[key] === undefined) {
      process.env[key] = value;
      loaded[key] = value;
    }
  }
  return loaded;
}

/**
 * Updates or appends KEY=VALUE in a .env file cleanly.
 */
function upsertEnvValues(updates, envPath = path.resolve(__dirname, '..', '..', '.env')) {
  let content = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  for (const [key, value] of Object.entries(updates)) {
    const regex = new RegExp(`^${key}=.*$`, 'm');
    if (regex.test(content)) {
      content = content.replace(regex, `${key}=${value}`);
    } else {
      content = (content.endsWith('\n') || content === '' ? content : content + '\n') + `${key}=${value}\n`;
    }
  }
  fs.writeFileSync(envPath, content, { mode: 0o600 });
}

module.exports = { loadEnvFile, upsertEnvValues };
