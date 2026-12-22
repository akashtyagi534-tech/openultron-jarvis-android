import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.ultron.mobile',
  appName: 'Ultron',
  webDir: 'dist',
  android: {
    // The WebView loads only the bundled app over https://localhost.
    allowMixedContent: false,
  },
  plugins: {
    // Lets the WebView reach AI providers that refuse browser CORS.
    CapacitorHttp: { enabled: true },
  },
};

export default config;
