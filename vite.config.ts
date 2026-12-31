import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vitest/config';

const certDir = path.resolve(__dirname, '.certs');
const keyPath = path.join(certDir, 'key.pem');
const certPath = path.join(certDir, 'cert.pem');
const httpsConfig =
  fs.existsSync(keyPath) && fs.existsSync(certPath)
    ? {
        key: fs.readFileSync(keyPath),
        cert: fs.readFileSync(certPath),
      }
    : undefined;

export default defineConfig({
  base: './',
  server: {
    host: true,
    port: 5173,
    https: httpsConfig,
  },
  preview: {
    host: true,
    port: 4173,
    https: httpsConfig,
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
