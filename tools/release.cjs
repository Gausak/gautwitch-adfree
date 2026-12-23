#!/usr/bin/env node
// Prepares a release from the package already built (npm run check && npm run
// package). Publishes nothing: it leaves the files ready.
//
//   release/<ipk>             for the GitHub release v<version>
//   release/<id>.manifest.json  same, for the Homebrew Channel
//   updates/latest.json       signed, for the main branch: this is what the
//                             app reads. Push it once the release is up.
//
// The signing key is read from ../Keys (or GAUTWITCH_UPDATE_KEY) and must
// never be inside the project. What is new comes from updates/notes.json:
// { "<version>": { "en": ["…"], "es": ["…"], … } }, every language of the app.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.join(__dirname, '..');
/** @param {string[]} parts */
const file = (...parts) => path.join(root, ...parts);
/** @param {string[]} parts */
const read = (...parts) => fs.readFileSync(file(...parts), 'utf8');

/** @param {string} message @returns {never} */
function fail(message) {
  console.error(message);
  process.exit(1);
}

/** @param {string} source @param {RegExp} pattern */
function constant(source, pattern) {
  const m = pattern.exec(source);
  if (!m) return fail(`Not found: ${pattern}`);
  return m[1];
}

const appinfo = JSON.parse(read('assets', 'appinfo.json'));
const { version } = JSON.parse(read('package.json'));
const updateSource = read('src', 'constants', 'update.constants.js');
const globalSource = read('src', 'constants', 'global.constants.js');
const repo = constant(updateSource, /UPDATE_REPO = '([^']+)'/);
const publicKey = constant(updateSource, /UPDATE_PUBLIC_KEY =\s*'([^']+)'/);
const { id } = appinfo;

if (
  appinfo.version !== version ||
  constant(globalSource, /APP_VERSION = '([^']+)'/) !== version ||
  constant(globalSource, /APP_ID = '([^']+)'/) !== id
) {
  fail('The version or the id is not the same everywhere (npm version).');
}

const ipkName = `${id}_${version}_all.ipk`;
if (!fs.existsSync(file(ipkName))) fail(`Build ${ipkName} first.`);
const ipk = fs.readFileSync(file(ipkName));
// TVs refuse a package whose files are dated 1970 (an old @webos-tools/cli with
// a recent Node makes them). The .ipk is an ar archive: 60-byte headers, the
// tar's first date at byte 136.
for (let at = 8; at < ipk.length; ) {
  const name = ipk.toString('latin1', at, at + 16);
  const size = Number(ipk.toString('latin1', at + 48, at + 58));
  if (name.startsWith('data.tar.gz')) {
    const tar = zlib.gunzipSync(ipk.subarray(at + 60, at + 60 + size));
    if (!parseInt(tar.toString('latin1', 136, 147), 8)) {
      fail('The files in the package are dated 1970: update @webos-tools/cli.');
    }
  }
  at += 60 + size + (size % 2);
}
const sha256 = crypto.createHash('sha256').update(ipk).digest('hex');

const languages = fs
  .readdirSync(file('src', 'i18n'))
  .filter((name) => name !== 'index.js')
  .map((name) => name.replace(/\.js$/, ''));
const notes = JSON.parse(read('updates', 'notes.json'))[version];
const missing = languages.filter(
  (l) => !notes || !notes[l] || !notes[l].length
);
if (missing.length) {
  fail(`updates/notes.json: ${version} lacks ${missing.join(', ')}`);
}

const keyPath =
  process.env.GAUTWITCH_UPDATE_KEY ||
  path.join(root, '..', 'Keys', 'gautwitch-update.pem');
const key = crypto.createPrivateKey(fs.readFileSync(keyPath));
const ownPublic = crypto
  .createPublicKey(key)
  .export({ type: 'spki', format: 'der' })
  .toString('base64');
if (ownPublic !== publicKey) fail('This key is not the one the app trusts.');

const payload = Buffer.from(
  JSON.stringify({
    id,
    version,
    ipkUrl: `https://github.com/${repo}/releases/download/v${version}/${ipkName}`,
    sha256,
    notes
  })
);
const signature = crypto.sign('sha256', payload, {
  key,
  dsaEncoding: 'ieee-p1363'
});

fs.mkdirSync(file('release'), { recursive: true });
fs.writeFileSync(file('release', ipkName), ipk);
fs.writeFileSync(
  file('release', `${id}.manifest.json`),
  `${JSON.stringify(
    {
      id,
      version,
      type: 'web',
      title: appinfo.title,
      appDescription: 'Twitch without ads. Fork of Twitch AdFree by adamff-dev',
      iconUri: `https://raw.githubusercontent.com/${repo}/main/assets/largeIcon.png`,
      sourceUrl: `https://github.com/${repo}`,
      rootRequired: 'optional',
      ipkUrl: ipkName,
      ipkHash: { sha256 },
      ipkSize: ipk.length
    },
    null,
    2
  )}\n`
);
fs.writeFileSync(
  file('updates', 'latest.json'),
  `${JSON.stringify(
    {
      payload: payload.toString('base64'),
      signature: signature.toString('base64')
    },
    null,
    2
  )}\n`
);
console.log(`${ipkName}\nsha256 ${sha256}\nsigned: updates/latest.json`);
