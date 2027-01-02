import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'ps.alrukn.wallet.citizen',
  appName: 'محفظة الركن - المواطن',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    allowNavigation: [
      'ais-dev-tuhis5gqbnnp5bbproltij-618728530458.europe-west2.run.app',
      'ais-pre-tuhis5gqbnnp5bbproltij-618728530458.europe-west2.run.app',
      '*.firebaseapp.com',
      '*.googleapis.com',
      'github.com',
    ],
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
