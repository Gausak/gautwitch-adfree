import {
  CONFIG_KEY,
  SHARED_CONFIG_KEY,
  configOptions
} from './constants/config.constants.js';

const defaultConfig = {};
const changeTargets = {};
for (const key of Object.keys(configOptions)) {
  defaultConfig[key] = configOptions[key].default;
  changeTargets[key] = new EventTarget();
}

function configExists(key) {
  return Object.hasOwn(configOptions, key);
}

function assertKnown(key, action) {
  if (!configExists(key)) {
    throw new Error(`tried to ${action} unknown config key: ${key}`);
  }
}

function saveConfig(config) {
  try {
    window.localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  } catch (err) {
    console.warn('Error saving config:', err);
  }
}

// Settings that no longer exist in the app are dropped from storage. The first
// time, the ones saved under the shared key are copied to ours (and left there:
// they may belong to the original app).
function loadStoredConfig() {
  let stored = null;
  let copied = false;
  try {
    stored = window.localStorage.getItem(CONFIG_KEY);
    if (stored === null) {
      stored = window.localStorage.getItem(SHARED_CONFIG_KEY);
      copied = stored !== null;
    }
  } catch (err) {
    console.warn('Error reading stored config:', err);
  }
  if (stored === null) {
    return {};
  }

  let parsed;
  try {
    parsed = JSON.parse(stored);
  } catch (err) {
    console.warn('Error parsing stored config:', err);
    return {};
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }

  let pruned = copied;
  // 1.0.0 had an on/off "best quality" switch; off now means automatic.
  if (parsed.lockBestQuality === false && parsed.quality === undefined) {
    parsed.quality = 'Auto';
  }
  for (const key of Object.keys(parsed)) {
    if (!configExists(key)) {
      delete parsed[key];
      pruned = true;
    }
  }
  if (pruned) {
    saveConfig(parsed);
  }
  return parsed;
}

const localConfig = loadStoredConfig();

export function configRead(key) {
  assertKnown(key, 'read');
  const value = localConfig[key];
  if (value === undefined) {
    return defaultConfig[key];
  }
  const options = configOptions[key].options;
  if (options && !options.includes(value)) {
    return defaultConfig[key];
  }
  return value;
}

export function configWrite(key, value) {
  assertKnown(key, 'write');
  const oldValue = configRead(key);
  localConfig[key] = value;
  saveConfig(localConfig);
  changeTargets[key].dispatchEvent(
    new CustomEvent('tafConfigChange', {
      detail: { key, newValue: value, oldValue }
    })
  );
}

export function configAddChangeListener(key, callback) {
  assertKnown(key, 'listen to');
  changeTargets[key].addEventListener('tafConfigChange', callback);
}
