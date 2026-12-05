import { existsSync, symlinkSync } from 'node:fs'

// Dependencies resolve from the client's install; Vite looks for them beside the root.
const modules = new URL('node_modules', import.meta.url).pathname
if (!existsSync(modules)) symlinkSync(new URL('../../../client/node_modules', import.meta.url).pathname, modules)

export default {
  root: import.meta.dirname,
  define: { __SENTRY_DSN__: JSON.stringify(''), __SIGNED__: 'false', __REPO__: JSON.stringify(new URL('../../..', import.meta.url).pathname.replace(/\/$/, '')) },
  esbuild: { jsx: 'automatic' },
  server: { port: 5633, strictPort: true, fs: { allow: [new URL('../../..', import.meta.url).pathname, import.meta.dirname] } },
  optimizeDeps: { entries: ['index.html', new URL('../../../client/src/renderer/src/chat/main.tsx', import.meta.url).pathname, new URL('../../../client/src/renderer/src/remote/workspace-api.tsx', import.meta.url).pathname], include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-dev-runtime', 'react/jsx-runtime'] },
  resolve: { dedupe: ['react', 'react-dom'] },
}
