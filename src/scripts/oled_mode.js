import { configAddChangeListener, configRead } from '../config.js';
import {
  UI_THEME,
  UI_THEME_OLED,
  UI_THEME_TRANSPARENT
} from '../constants/config.constants.js';

// The TV client (React Native Web) paints its surfaces through atomic CSS
// rules, so dark-grey backgrounds are rewritten to pure black in the page's
// stylesheets (and restored when switching back to the original theme).

const OLED_CLASS = 'taf-oled';
const RESCAN_MS = 2000;
const originals = new Map();
const sheetRuleCounts = new WeakMap();
// The client's atomic CSS rules never change once inserted: each one is only
// inspected once (until the original theme is restored).
let checkedRules = new WeakSet();
let rescanTimer = null;
let enabled = false;

function isDarkNeutral(value) {
  const m =
    /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+[\d.]+%?)?\s*\)/i.exec(
      value
    );
  if (!m) return false;
  const r = Number(m[1]);
  const g = Number(m[2]);
  const b = Number(m[3]);
  if (r === 0 && g === 0 && b === 0) return false;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return max <= 60 && max - min <= 20;
}

function toBlack(value) {
  const alpha = /rgba\(\s*\d+[\s,]+\d+[\s,]+\d+[\s,/]+([\d.]+%?)\s*\)/i.exec(
    value
  );
  return alpha ? `rgba(0, 0, 0, ${alpha[1]})` : 'rgb(0, 0, 0)';
}

function processRules(rules) {
  for (const rule of Array.from(rules)) {
    if (rule.cssRules && !(rule instanceof CSSStyleRule)) {
      processRules(rule.cssRules);
      continue;
    }
    if (!(rule instanceof CSSStyleRule) || checkedRules.has(rule)) continue;
    checkedRules.add(rule);
    const style = rule.style;
    for (const prop of ['background-color', 'background']) {
      const value = style.getPropertyValue(prop);
      if (!value || !isDarkNeutral(value)) continue;
      if (!originals.has(rule)) originals.set(rule, []);
      originals.get(rule).push({
        prop,
        value,
        priority: style.getPropertyPriority(prop)
      });
      style.setProperty(
        prop,
        value.replace(/rgba?\([^)]*\)/i, toBlack(value)),
        style.getPropertyPriority(prop)
      );
    }
  }
}

function scanSheets(force) {
  for (const sheet of Array.from(document.styleSheets)) {
    let rules;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    if (!rules) continue;
    if (!force && sheetRuleCounts.get(sheet) === rules.length) continue;
    sheetRuleCounts.set(sheet, rules.length);
    processRules(rules);
  }
}

function restoreSheets() {
  for (const [rule, entries] of originals) {
    for (const { prop, value, priority } of entries) {
      try {
        rule.style.setProperty(prop, value, priority);
      } catch {
        /* rule removed */
      }
    }
  }
  originals.clear();
  checkedRules = new WeakSet();
}

function setOled(on) {
  if (on === enabled) return;
  enabled = on;
  document.documentElement.classList.toggle(OLED_CLASS, on);
  if (on) {
    scanSheets(true);
    rescanTimer = setInterval(() => scanSheets(false), RESCAN_MS);
  } else {
    clearInterval(rescanTimer);
    rescanTimer = null;
    restoreSheets();
  }
}

// Only the OLED theme blackens Twitch; "Transparent" keeps Twitch's colours
// and makes our settings panel see-through (CSS class on <html>).
function applyTheme(value) {
  setOled(value === UI_THEME_OLED);
  document.documentElement.classList.toggle(
    'taf-theme-transparent',
    value === UI_THEME_TRANSPARENT
  );
}

export function initOledMode() {
  applyTheme(configRead(UI_THEME));
  configAddChangeListener(UI_THEME, () => applyTheme(configRead(UI_THEME)));
}
