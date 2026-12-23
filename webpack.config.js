import CopyPlugin from 'copy-webpack-plugin';

/** @type {(env: Record<string, string>, argv: { mode?: string }) => (import('webpack').Configuration)[]} */
const makeConfig = (_env, argv) => [
  {
    /**
     * NOTE: Builds with devtool = 'eval' contain very big eval chunks which seem
     * to cause segfaults (at least) on nodeJS v0.12.2 used on webOS 3.x.
     */
    // Not in the package: a source map carries the paths of the PC it was built on.
    devtool: argv.mode === 'development' ? 'source-map' : false,

    entry: {
      index: './src/index.js',
      userScript: {
        import: './src/userScript.js',
        filename: 'webOSUserScripts/[name].js'
      }
    },

    resolve: {
      extensions: ['.mjs', '.cjs', '.js', '.json']
    },

    module: {
      rules: [
        {
          resourceQuery: /raw/,
          type: 'asset/source'
        },
        {
          test: /\.[mc]?js$/i,
          resourceQuery: { not: [/raw/] },

          loader: 'babel-loader',
          exclude: [
            // Some module should not be transpiled by Babel
            // See https://github.com/zloirock/core-js/issues/743#issuecomment-572074215
            // \\ for Windows, / for macOS and Linux
            /node_modules[\\/]core-js/,
            // Plain self-contained script also inlined raw into the player Worker;
            // Babel's injected require() helpers break it in this ESM bundle.
            /src[\\/]scripts[\\/]ad_skip_core\.js$/,
            /node_modules[\\/]webpack[\\/]buildin/
          ],
          options: {
            cacheDirectory: true
          },
          resolve: {
            // File extension DON'T MATTER in a bundler.
            fullySpecified: false
          }
        },
        {
          test: /\.css$/i,
          use: [
            {
              loader: 'style-loader',
              options: {
                // The user script can run before the document has a root
                // element; the default insert then throws and (hoisted to the
                // top of the bundle) takes the network hooks down with it.
                // Self-contained: style-loader copies it into the bundle.
                /** @param {any} element A <style> element (browser code). */
                insert: function insertStyle(element) {
                  function add() {
                    const doc = /** @type {any} */ (globalThis).document;
                    const parent = doc.head || doc.documentElement;
                    if (parent) parent.appendChild(element);
                    return !!parent;
                  }
                  if (add()) return;
                  const timer = setInterval(() => {
                    if (add()) clearInterval(timer);
                  }, 10);
                }
              }
            },
            { loader: 'css-loader', options: { esModule: false } }
          ]
        }
      ]
    },

    plugins: [
      new CopyPlugin({
        patterns: [
          { context: 'assets', from: '**/*' },
          { context: 'src', from: 'index.html' }
        ]
      })
    ]
  }
];

export default makeConfig;
