#!/bin/bash
# Verifies the package and the extracted app without installing or changing any security setting.
set -eu
cd -- "$(dirname "$0")"
pkg="${1:-Cool Note.pkg}"
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
    echo '请在 Apple Silicon Mac 上使用原生终端。' >&2
    exit 2
fi
if [[ ! -f "$pkg" && ! -f "../release/$pkg" ]]; then
    echo '请将脚本、安装包及校验文件放在同一目录。' >&2
    exit 2
fi
if [[ ! -f "$pkg" ]]; then cd ../release; fi
test -s "$pkg.sha256"
/usr/bin/shasum -a 256 -c "$pkg.sha256"
temp="$(/usr/bin/mktemp -d -t cool-note-verify)"
trap '/bin/rm -rf -- "$temp"' EXIT
/usr/sbin/pkgutil --expand-full "$pkg" "$temp/unpacked"
app="$(/usr/bin/find "$temp/unpacked" -name 'Cool Note.app' -type d -print -quit)"
test -n "$app"
test -x "$app/Contents/MacOS/Cool Note"
test -x "$app/Contents/Resources/cool-rename"
test -s "$app/Contents/Resources/app.asar"
/usr/bin/file "$app/Contents/MacOS/Cool Note" | /usr/bin/grep -F 'arm64'
/usr/bin/file "$app/Contents/Resources/cool-rename" | /usr/bin/grep -F 'arm64'
/usr/bin/codesign --verify --strict --deep --verbose=2 "$app"
echo '包内代码签名及结构检查完成。以下为系统对安装器签名与分发许可的独立检查。'
/usr/sbin/pkgutil --check-signature "$pkg" || echo '安装器无受信任签名。'
/usr/sbin/spctl --assess --type install --verbose=4 "$pkg" || echo '系统未信任此安装包，脚本没有修改安全设置。'
