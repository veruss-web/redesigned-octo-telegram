// Dependency-free test runner.
// 1. Compiles the pure modules in lib/ with the TypeScript compiler that is already a dependency of the project.
// 2. Runs tests/*.test.mjs with Node's built-in test runner (Node 20+).
import { createRequire } from 'node:module';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '.test-build');

// Only modules without React / Supabase / browser dependencies belong here.
const PURE_MODULES = ['lib/auth.ts', 'lib/customers.ts', 'lib/format.ts', 'lib/theme.ts', 'lib/products.ts', 'lib/inventory.ts', 'lib/payments.ts', 'lib/overview.ts', 'lib/pos.ts', 'lib/analytics.ts', 'lib/chart-path.ts', 'lib/branches.ts', 'lib/category-colors.ts', 'lib/stable.ts', 'lib/motion.ts', 'lib/smooth-scroll.ts',
  'lib/order-status.ts', 'lib/transaction.ts', 'lib/customer-orders.ts', 'lib/idempotency.ts', 'lib/stock.ts',
  'lib/notifications.ts', 'lib/printer/status.ts', 'lib/printer/support.ts', 'lib/printer/config.ts', 'lib/printer/probe.ts', 'lib/printer/manager.ts'];

rmSync(out, { recursive: true, force: true });
// The app resolves '@/…' through tsconfig paths; compiled test modules sit in one tree, so the alias becomes a relative path.
const relativeAlias = (file, source) =>
  source.replace(/(from\s+|import\s*\(\s*)(['"])@\/([^'"]+)\2/g, (_all, lead, quote, target) => {
    let rel = relative(dirname(file), target).split('\\').join('/');
    if (!rel.startsWith('.')) rel = `./${rel}`;
    return `${lead}${quote}${rel}${quote}`;
  });

for (const file of PURE_MODULES) {
  const source = relativeAlias(file, readFileSync(join(root, file), 'utf8'));
  const { outputText } = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 },
  });
  const dest = join(out, file.replace(/\.ts$/, '.js'));
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, outputText);
}
writeFileSync(join(out, 'package.json'), '{"type":"commonjs"}\n');

const files = readdirSync(join(root, 'tests'))
  .filter((name) => name.endsWith('.test.mjs'))
  .map((name) => join(root, 'tests', name));
const result = spawnSync(process.execPath, ['--test', ...files], {
  stdio: 'inherit',
  env: { ...process.env, MIEFLOW_BUILD: out },
});
rmSync(out, { recursive: true, force: true });
process.exit(result.status ?? 1);
