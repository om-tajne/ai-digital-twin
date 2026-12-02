#!/usr/bin/env node
/**
 * Cross-platform runner for database/seed_demo_data.py:   npm run seed
 * Prefers a local virtualenv if present, otherwise uses system python3/python/py.
 */
const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const isWin = process.platform === 'win32';

const venvCandidates = isWin
  ? [
      path.join(root, 'fastapi-backend', 'venv', 'Scripts', 'python.exe'),
      path.join(root, 'venv', 'Scripts', 'python.exe'),
    ]
  : [
      path.join(root, 'fastapi-backend', 'venv', 'bin', 'python'),
      path.join(root, 'venv', 'bin', 'python'),
    ];

function canRun(cmd, args) {
  return spawnSync(cmd, args, { cwd: root, stdio: 'ignore' }).status === 0;
}

const candidates = [
  ...venvCandidates.filter((p) => fs.existsSync(p)),
  'python3',
  'python',
  'py',
];

const python = candidates.find((cmd) => canRun(cmd, ['--version']));
if (!python) {
  console.error('Python 3.10+ was not found.');
  process.exit(1);
}

const res = spawnSync(python, ['-m', 'database.seed_demo_data'], {
  cwd: root,
  stdio: 'inherit',
});
process.exit(res.status ?? 1);
