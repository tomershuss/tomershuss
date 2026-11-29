// Turn the single-file build into a page fragment suitable for hosts that wrap pages in their own
// <html>/<head>/<body> skeleton:  node scripts/make-artifact.cjs [dist-single/index.html] [out.html]
const fs = require('fs');
const [src = 'dist-single/index.html', out = 'dist-single/astrolabe.html'] = process.argv.slice(2);
const html = fs.readFileSync(src, 'utf8');
const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).filter((s) => s.trim());
if (!styles.length || !scripts.length) throw new Error('unexpected single-file layout');
const page = [
  '<title>Astrolabe</title>',
  `<style>${styles.join('\n')}</style>`,
  '<div id="root"></div>',
  ...scripts.map((s) => `<script type="module">${s}</script>`),
].join('\n');
fs.writeFileSync(out, page);
console.log(`wrote ${out}: ${(page.length / 1e6).toFixed(2)} MB, ${styles.length} style block(s), ${scripts.length} script(s)`);
