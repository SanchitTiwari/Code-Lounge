const { cpSync, mkdirSync } = require('node:fs');
const { buildSync } = require('esbuild');

mkdirSync('dist/public/css', { recursive: true });
cpSync('index.html', 'dist/index.html');
cpSync('public/css/style.css', 'dist/public/css/style.css');
buildSync({
  entryPoints: ['public/js/client.js'],
  bundle: true,
  minify: true,
  target: 'es2022',
  outdir: 'dist/public/build',
  define: { CODE_LOUNGE_VERCEL: 'true' },
});
