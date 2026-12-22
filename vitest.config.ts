import { defineConfig } from 'vitest/config';

// 各包的测试在 packages/<包名>/tests/ 下，本机服务的在 service/tests/ 下，例程端到端测试在 app/tests/ 下；界面组件不走这套
export default defineConfig({
  test: {
    include: ['packages/*/tests/**/*.test.ts', 'service/tests/**/*.test.ts', 'app/tests/**/*.test.ts'],
    environment: 'node',
    testTimeout: 120000,
    hookTimeout: 120000,
  },
});
