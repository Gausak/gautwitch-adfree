#!/usr/bin/env node
// Copies the version of package.json to the other two places that carry it.

const fs = require('fs');

const { version } = require('../package.json');
const appinfo = require('../assets/appinfo.json');

fs.writeFileSync(
  'assets/appinfo.json',
  `${JSON.stringify({ ...appinfo, version }, null, 2)}\n`
);

const constants = 'src/constants/global.constants.js';
fs.writeFileSync(
  constants,
  fs
    .readFileSync(constants, 'utf8')
    .replace(/APP_VERSION = '[^']*'/, `APP_VERSION = '${version}'`)
);
