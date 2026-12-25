#!/bin/bash
# Publish one encrypted installer, without keeping older installers in the branch history.
set -euo pipefail
cd "$(dirname "$0")/.."
root=$PWD
ref=refs/heads/artifacts/latest
source_commit=$(git rev-parse HEAD)
remote=$(git remote get-url origin)
version=$(node -p "require('./package.json').version")
package='Cool Note.pkg'
encrypted='Cool-Note.pkg.p7m'
(cd release && shasum -a 256 "$package" | cmp - "$package.sha256")
test -s "release/$package"
git diff --quiet HEAD -- || { echo '请先提交工作区修改。' >&2; exit 1; }

temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
GIT_LFS_SKIP_SMUDGE=1 git clone -q --single-branch --branch artifacts/latest "$remote" "$temp/latest"
cd "$temp/latest"
git lfs install --local
previous=$(git rev-parse HEAD)
# Only replace the known installer snapshot. Never incorporate unrelated files or keys.
test "$(git ls-files)" = "$(printf '%s\n' .gitattributes "$package.sha256" "$encrypted" README.md SHA256SUMS VERSION recipient.crt)"
echo '61efd820e977f638671a2eaa4047b46c4c660c32db872eb88776b0a1b3f8108f  recipient.crt' | shasum -a 256 -c -
if [ "$version" = "$(cat VERSION)" ] && cmp -s "$root/release/$package.sha256" "$package.sha256"; then
  echo "Cool Note $version 已是当前安装包。"
  exit 0
fi
test "$(git ls-remote origin refs/heads/main | cut -f1)" = "$source_commit" || { echo '请先同步 main 与待发布的源码提交。' >&2; exit 1; }
node - "$version" "$source_commit" <<'JS'
const fs = require('node:fs')
const [, , version, commit] = process.argv
const old = fs.readFileSync('VERSION','utf8').trim()
function numbers(v) {
  if (!/^\d+\.\d+\.\d+$/.test(v)) throw Error('需要三段式版本号')
  return v.split('.').map(Number)
}
const before = numbers(old)
const delta = numbers(version).map((n,i) => n - before[i]).find(n => n !== 0)
if (!(delta > 0)) throw Error('仅允许发布比当前安装包更新的版本')
const readme = fs.readFileSync('README.md','utf8')
  .replace('Cool Note '+old, 'Cool Note '+version)
  .replace(/\/commit\/[0-9a-f]{40}/, '/commit/'+commit)
  .replace('，约 140 MB','')
fs.writeFileSync('README.md',readme)
fs.writeFileSync('VERSION',version+'\n')
JS
openssl smime -encrypt -binary -aes256 -in "$root/release/$package" -outform DER -out "$encrypted" recipient.crt
shasum -a 256 "$encrypted" > SHA256SUMS
cp "$root/release/$package.sha256" "$package.sha256"
git add -- README.md VERSION SHA256SUMS "$package.sha256" "$encrypted"
git show ":$encrypted" | git lfs pointer --check --stdin
# No parent commit. Upload the LFS object before atomically replacing the expected ref.
next=$(git commit-tree "$(git write-tree)" -m "Publish encrypted Cool Note $version from $source_commit")
git lfs push --object-id origin "$(awk '{print $1}' SHA256SUMS)"
git push --force-with-lease="$ref:$previous" origin "$next:$ref"
