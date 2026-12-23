// Where updates come from. Every address the updater uses starts here: a
// signed update that points anywhere else is refused.

/** The GitHub repository of the app (owner/name). */
export const UPDATE_REPO = 'Gausak/gautwitch-adfree';
export const UPDATE_FEED = `https://raw.githubusercontent.com/${UPDATE_REPO}/main/updates/latest.json`;
export const UPDATE_DOWNLOADS = `https://github.com/${UPDATE_REPO}/releases/download/`;

/**
 * Public half of the key that signs the updates (ECDSA P-256, SPKI, base64).
 * The private one never leaves the developer's PC (tools/release.cjs).
 */
export const UPDATE_PUBLIC_KEY =
  'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEadcc775uHDvmIUKNIGzw25C0toflmhuHj/NHr+yniF/v3Q/Fn61jY6vTMN6zW3R591Jg7LQoKXfIX5tsBLOp5g==';
