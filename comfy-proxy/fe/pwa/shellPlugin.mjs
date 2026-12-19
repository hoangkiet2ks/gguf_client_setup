import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

export default function shellPlugin() {
  return {
    name: 'imagegen-private-shell',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_options, bundle) {
      const files = ['/', '/index.html', '/manifest.webmanifest', '/app-icon.svg', '/app-icon-192.png', '/app-icon-512.png',
        ...Object.keys(bundle).filter(name => name.startsWith('assets/') && /\.(js|css)$/.test(name)).map(name => `/${name}`)];
      const template = await readFile(new URL('./shell-worker.js', import.meta.url), 'utf8');
      const hash = createHash('sha256').update(template);
      // Include HTML + public files so changes to metadata/icons also update SW.
      for (const file of Object.values(bundle)) hash.update(String(file.code || file.source || ''));
      for (const name of ['manifest.webmanifest', 'app-icon.svg', 'app-icon-192.png', 'app-icon-512.png']) hash.update(await readFile(new URL(`../public/${name}`, import.meta.url)));
      const version = hash.digest('hex').slice(0, 16);
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: template.replace('__SHELL_FILES__', JSON.stringify(files)).replace('__SHELL_CACHE__', `imagegen-shell-${version}`) });
    },
  };
}
