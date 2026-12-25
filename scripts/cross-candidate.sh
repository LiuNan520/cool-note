#!/usr/bin/env bash
# Build a private Apple Silicon candidate on Linux. No publishing, credentials or Apple services.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ELECTRON_DIST_DIR:?Set ELECTRON_DIST_DIR to the directory holding the darwin-arm64 Electron ZIP}"
for tool in node pnpm zig rcodesign mkbom python3; do command -v "$tool" >/dev/null; done
export PYTHONDONTWRITEBYTECODE=1
python3 -c 'import libarchive'
node --input-type=module <<'JS'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const manifest=JSON.parse(readFileSync('package.json','utf8'))
const file='electron-v'+manifest.devDependencies.electron+'-darwin-arm64.zip'
const sums=JSON.parse(readFileSync('node_modules/electron/checksums.json','utf8'))
const digest=createHash('sha256').update(readFileSync(join(process.env.ELECTRON_DIST_DIR,file))).digest('hex')
assert.equal(digest,sums[file])
console.log('Verified',file,digest)
JS
pnpm build
zig cc -target aarch64-macos -O2 packages/native/rename.c -o dist/cool-rename
CSC_IDENTITY_AUTO_DISCOVERY=false pnpm exec electron-builder --mac dir --arm64 --publish never \
  --config.electronDist="$ELECTRON_DIST_DIR"
python3 scripts/candidate.py
python3 scripts/check-package.py "$@"

