"""Read the built Mac candidate without mounting or installing it.

Needs Python >= 3.11 with libarchive-c and a native libarchive supporting XAR.
Run after scripts/candidate.py, optionally passing --asar /new/path/app.asar.
"""
import argparse
import hashlib
import json
import os
import plistlib
import posixpath
import stat
import struct
import tempfile
import zlib
from pathlib import Path, PurePosixPath
from xml.etree import ElementTree as ET

import libarchive
from bom_manifest import records
from candidate import OUTPUT, BUNDLE, APP, VERSION, verify_macho

def inspect_asar(path, expected):
    with path.open('rb') as stream:
        lengths = struct.unpack('<4I',stream.read(16))
        header = stream.read(lengths[3])
        assert hashlib.sha256(header).hexdigest() == expected
        def files(index, prefix=''):
            for name, item in index.items():
                if 'files' in item: yield from files(item['files'],prefix + name + '/')
                else: yield (prefix+name, item)
        entries = dict(files(json.loads(header)['files']))
        section = lengths[1]+8
        for name,item in entries.items():
            assert 'offset' in item and not item.get('unpacked'), name
            stream.seek(section+int(item['offset']))
            data = stream.read(item['size'])
            assert len(data) == item['size']
            if 'integrity' in item:
                assert hashlib.sha256(data).hexdigest() == item['integrity']['hash'], name
            if name=='package.json':
                assert json.loads(data)['main']=='dist/main.cjs'
        required = ['dist/main.cjs','dist/preload.cjs','dist/service.cjs','dist/renderer/index.html',
                    'dist/renderer/assets/word-engine/docx-engine.es.js',
                    'dist/renderer/licenses/index.txt','dist/renderer/licenses/Session-Connect.txt']
        assert set(required) <= entries.keys(), set(required)-entries.keys()
        assert any(f.startswith('dist/renderer/vditor/dist/js/') for f in entries)
        print(f'ASAR integrity OK, {len(entries)} files')

def check(asar):
    checksum = OUTPUT.with_suffix('.pkg.sha256').read_text().split()[0]
    with OUTPUT.open('rb') as src:
        assert checksum==hashlib.file_digest(src,'sha256').hexdigest()
        src.seek(0)
        magic,header,version,zlen,rawlen,kind=struct.unpack('>4sHHQQI',src.read(28))
        assert (magic,header,version,kind)==(b'xar!',28,1,1)
        toc=src.read(zlen)
        assert src.read(20)==hashlib.sha1(toc).digest()
        raw=zlib.decompress(toc)
        assert len(raw)==rawlen
        sums={node.findtext('name'):node.findtext('data/extracted-checksum') for node in ET.fromstring(raw).findall('toc/file')}
    with tempfile.TemporaryDirectory() as tmp:
        tmp=Path(tmp)
        with libarchive.file_reader(str(OUTPUT)) as xar:
            names=set()
            for part in xar:
                assert part.pathname in {'Bom','Payload','PackageInfo'}
                names.add(part.pathname)
                with (tmp/part.pathname).open('xb') as target:
                    # libarchive can append sparse zero padding to the next heap offset.
                    remaining=part.size
                    for data in part.get_blocks(65536):
                        assert not any(data[remaining:])
                        target.write(data[:remaining])
                        remaining=max(0,remaining-len(data))
                with (tmp/part.pathname).open('rb') as src:
                    assert hashlib.file_digest(src,'sha1').hexdigest()==sums[part.pathname]
                assert (tmp/part.pathname).stat().st_size==part.size
        assert len(names)==3
        manifest=records((tmp/'Bom').read_bytes())
        pkg=ET.parse(tmp/'PackageInfo').getroot()
        assert pkg.get('install-location')=='/Applications' and pkg.get('identifier')==BUNDLE
        assert pkg.get('version')==VERSION
        contents=APP+'/Contents/'
        binaries=[]
        links={}
        seen=set()
        with libarchive.file_reader(str(tmp/'Payload')) as archive:
            for e in archive:
                name=PurePosixPath(e.pathname)
                assert not name.is_absolute() and '..' not in name.parts
                key=str(name)
                assert key=='.' or name.parts[0]==APP
                assert key not in seen
                seen.add(key)
                assert e.uid==0 and e.gid==80 and not e.mode & (stat.S_ISUID|stat.S_ISGID)
                _,mode,uid,gid,size,crc,link=manifest[key]
                assert (mode,uid,gid)==(e.mode,e.uid,e.gid),key
                if e.issym:
                    assert link==e.linkpath and size==len(os.fsencode(link)),key
                    raw = e.linkpath
                    assert not os.path.isabs(raw)
                    final=posixpath.normpath(posixpath.join(str(name.parent),raw))
                    assert final.startswith(APP+'/')
                    links[key]=final
                elif e.isfile:
                    assert e.mode&0o004 and e.size==size,key
                    data=e.get_blocks()
                    head=next(data,b'')
                    if key==contents+'Info.plist':
                        info=plistlib.loads(head+b''.join(data))
                    if key==contents+'Resources/app.asar':
                        with (tmp/'app.asar').open('xb') as code:
                            code.write(head)
                            for buf in data: code.write(buf)
                    if head.startswith(b'\xcf\xfa\xed\xfe'):
                        path=tmp/'macho'
                        with path.open('wb') as out:
                            out.write(head)
                            for buf in data: out.write(buf)
                        assert verify_macho(path)
                        binaries.append(key)
                    if key in (contents+'MacOS/Cool Note',contents+'Resources/cool-rename'):
                        assert e.mode&0o111==0o111
                else:
                    assert e.isdir and e.mode&0o111==0o111
        assert set(manifest)==seen
        assert int(pkg.find('payload').get('numberOfFiles'))==len(seen)
        assert info['CFBundleIdentifier']==BUNDLE and info['CFBundleShortVersionString']==VERSION
        assert contents+'MacOS/Cool Note' in binaries and contents+'Resources/cool-rename' in binaries
        assert contents+'Resources/'+info['CFBundleIconFile'] in seen
        assert contents+'_CodeSignature/CodeResources' in seen
        for item in links.values():
            for _ in range(20):
                path=PurePosixPath(item)
                link=next((p for p in (path,*path.parents) if str(p) in links),None)
                if not link: break
                item=str(PurePosixPath(links[str(link)])/path.relative_to(link))
            assert item in seen and item not in links, item
        inspect_asar(tmp/'app.asar',info['ElectronAsarIntegrity']['Resources/app.asar']['hash'])
        if asar:
            with asar.open('xb') as target:target.write((tmp/'app.asar').read_bytes())
        print(f"XAR / BOM / PackageInfo / CPIO agree on all entries. {len(seen)} entries, {len(links)} symlinks, {len(binaries)} ad hoc arm64 Mach-O files")
        print("Declared OS minimum:",info.get('LSMinimumSystemVersion'))
        print("sha256",checksum)

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--asar',type=Path)
    check(parser.parse_args().asar)

