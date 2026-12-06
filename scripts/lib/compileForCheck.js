/*
 * Compiles the given TypeScript files (and what they import) to plain
 * JavaScript so a check script can require them. The output goes under
 * node_modules/.cache, which is not committed and where the compiled files
 * still find the project's packages.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');

module.exports = function compileForCheck(name, entries) {
  const outDir = path.join(root, 'node_modules', '.cache', name);
  fs.rmSync(outDir, { recursive: true, force: true });
  execFileSync(
    process.execPath,
    [
      require.resolve('typescript/bin/tsc'),
      ...entries,
      '--outDir',
      outDir,
      '--module',
      'commonjs',
      '--target',
      'es2019',
      '--skipLibCheck',
      '--esModuleInterop',
      '--jsx',
      'react',
    ],
    { cwd: root, stdio: 'inherit' }
  );
  return outDir;
};
