import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

/**
 * Kiểm thử FE (Vitest + Testing Library + MSW). Hai project vì `apiConfigured` trong src/api.ts được tính
 * một lần lúc import từ VITE_API_BASE_URL:
 *   - demo: không có API (chế độ xem thử với src/mocks/demo-data.ts) — file *.test.ts(x)
 *   - api:  có API (http://api.test), mọi request đi qua MSW — file *.api.test.ts(x)
 *
 * Bậc kiểm thử theo vị trí file:
 *   Bậc 1 unit       src/lib/*.test.ts, src/api.api.test.ts
 *   Bậc 2 component  src/components/** /*.test.tsx, src/features/** /*.test.tsx
 *   Bậc 3 tích hợp   src/test/flows/*.test.tsx (cả App: điều hướng + state + dialog + toast)
 */
export default mergeConfig(viteConfig, defineConfig({
  test: {
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    restoreMocks: true,
    testTimeout: 15_000,
    unstubEnvs: true,
    unstubGlobals: true,
    reporters: process.env.CI ? ['default', 'junit'] : ['default'],
    outputFile: { junit: './test-results/junit.xml' },
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/components/ui/**', 'src/main.tsx', 'src/test/**', 'src/**/*.test.{ts,tsx}', 'src/vite-env.d.ts'],
      reporter: ['text-summary', 'html', 'lcov'],
      reportsDirectory: './coverage',
      // Ngưỡng tối thiểu hiện tại — nâng dần khi viết thêm test, không bao giờ hạ.
      thresholds: { lines: 35, functions: 25, branches: 20, statements: 33 },
    },
    projects: [
      {
        extends: true,
        test: {
          name: 'demo',
          environment: 'jsdom',
          include: ['src/**/*.test.{ts,tsx}'],
          exclude: ['src/**/*.api.test.{ts,tsx}'],
        },
      },
      {
        extends: true,
        test: {
          name: 'api',
          environment: 'jsdom',
          include: ['src/**/*.api.test.{ts,tsx}'],
          env: { VITE_API_BASE_URL: 'http://api.test' },
        },
      },
    ],
  },
}));
