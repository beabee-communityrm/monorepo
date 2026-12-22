import { nuxtUiConfig } from '@beabee/vue/lib/nuxt-ui.config';

import vueI18n from '@intlify/unplugin-vue-i18n/vite';
import ui from '@nuxt/ui/vite';
import replace from '@rollup/plugin-replace';
import vue from '@vitejs/plugin-vue';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { type Plugin, defineConfig, loadEnv } from 'vite';
import VueRouter from 'vue-router/vite';

const require = createRequire(import.meta.url);
const LOCALE_PATH = resolve(
  dirname(require.resolve('@beabee/locale/package.json')),
  'dist/locales-with-fallback'
);

export default ({ command, mode }) => {
  const env = loadEnv(mode, resolve(process.cwd(), '../../'), '');

  const plugins = [
    ui(nuxtUiConfig),
    // VueRouter must be placed before Vue plugin
    VueRouter({
      // Enable typed routes - generate in src/typings directory
      dts: 'src/typings/typed-router.d.ts',
      // Configure route block lang (same as vite-plugin-pages default)
      routeBlockLang: 'yaml',
    }),
    vue(),
    vueI18n({
      include: LOCALE_PATH,
      strictMessage: false,
    }),
  ];

  // Keep this in sync with tsconfig.build.json -> compilerOptions.paths (# subpath imports)
  const alias = {
    '#components/': `${resolve(__dirname, './src/components')}/`,
    '#composables/': `${resolve(__dirname, './src/composables')}/`,
    '#constants/': `${resolve(__dirname, './src/constants')}/`,
    '#layouts/': `${resolve(__dirname, './src/layouts')}/`,
    '#lib/': `${resolve(__dirname, './src/lib')}/`,
    '#pages/': `${resolve(__dirname, './src/pages')}/`,
    '#shared-queries/': `${resolve(__dirname, './src/shared-queries')}/`,
    '#store/': `${resolve(__dirname, './src/store')}/`,
    '#type/': `${resolve(__dirname, './src/type')}/`,
    '#utils/': `${resolve(__dirname, './src/utils')}/`,
    '#enums/': `${resolve(__dirname, './src/enums')}/`,

    '#components': `${resolve(__dirname, './src/components/index')}`,
    '#layouts': `${resolve(__dirname, './src/layouts/index')}`,
    '#lib': `${resolve(__dirname, './src/lib/index')}`,
    '#pages': `${resolve(__dirname, './src/pages/index')}`,
    '#store': `${resolve(__dirname, './src/store/index')}`,
    '#type': `${resolve(__dirname, './src/type/index')}`,
    '#utils': `${resolve(__dirname, './src/utils/index')}`,
    '#enums': `${resolve(__dirname, './src/enums/index')}`,

    '#env': `${resolve(__dirname, './src/env')}`,
    '#assets': `${resolve(__dirname, './src/assets')}`,
  };

  // The dev server runs on the stack's host, so it shares the stack's session
  const devServerUrl = new URL(env.BEABEE_AUDIENCE || 'http://localhost');
  devServerUrl.port = env.VITE_DEV_SERVER_PORT || '3000';

  /*
   * Use environment variables when developing locally
   * On production, the environment variables are replaced in the Dockerfile on each request using `./docker-entrypoint.sh`.
   * Keep this in sync with the placeholders in `./docker-entrypoint.sh`.
   */
  if (command === 'serve') {
    plugins.push(
      replace({
        values: {
          // In Docker this is the router application URL
          // In Vite this is the Vite dev server URL with hot module reloading
          // and proxy API requests to the router application URL
          __appUrl__: devServerUrl.origin,
          __apiUrl__: '/api/1.0/',
          __revision__: env.REVISION || 'dev',
          __version__: env.VERSION || 'dev',
          __appsignalKey__: env.BEABEE_APPSIGNAL_KEY || '',
          __captchafoxKey__: env.BEABEE_CAPTCHAFOX_KEY || '',
          __maptilerKey__: env.BEABEE_MAPTILER_KEY || '',
          __matomoUrl__: env.BEABEE_MATOMO_URL || '',
          __matomoSiteId__: env.BEABEE_MATOMO_SITE_ID || '',
          __cnrMode__: env.BEABEE_CNR_MODE || '',
        },
        preventAssignment: true,
      }) as Plugin
    );
  }

  return defineConfig({
    clearScreen: false,
    build: {
      outDir: 'dist',
      sourcemap: true,
    },
    resolve: {
      alias,
    },
    plugins,
    optimizeDeps: {
      include: [
        'maplibre-gl',
        'vue-maplibre-gl',
        '@maptiler/geocoding-control/maplibregl',
      ],
    },
    server: {
      port: Number(devServerUrl.port),
      // Proxy API requests to the backend via router service (nginx)
      proxy: {
        '^/(api|login|favicon.png)': {
          // Node doesn't resolve *.localhost everywhere, so this goes to localhost
          target: `http://localhost:${env.ROUTER_PORT || 3002}`,
          changeOrigin: true,
          cookieDomainRewrite: devServerUrl.hostname,
        },
      },
    },
  });
};
