"""Assemble a personal ARM64 component package on a non-Mac builder.

Requires an electron-builder --mac dir --arm64 output, rcodesign 0.29 and
bomutils mkbom. This is a development candidate, without a Developer ID.
The release path on an Apple Silicon host remains pnpm dist:mac:arm64.
"""
from pathlib import Path
from datetime import datetime, timezone
import gzip
import hashlib
import json
import os
import plistlib
import shutil
import stat
import struct
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zlib
from bom_manifest import complete_links

BASE = Path(__file__).resolve().parents[1]
RELEASE = BASE / 'release'
APP = 'Cool Note.app'
BUNDLE = 'com.coolnote.desktop'
VERSION = json.loads((BASE / 'package.json').read_text())['version']
OUTPUT = RELEASE / 'Cool Note.pkg'

def metadata(parent, key, value):
    node = ET.SubElement(parent,key)
    node.text = str(value)
    return node

def sha1(data):
    return hashlib.sha1(data).digest()

def xar(path, items):
    """Flat installer with a checksummed table and uncompressed members."""
    root = ET.Element('xar')
    toc = ET.SubElement(root,'toc')
    now = datetime.now(tz=timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
    metadata(toc,'creation-time',now)
    checksum = ET.SubElement(toc,'checksum',style='sha1')
    metadata(checksum,'offset',0)
    metadata(checksum,'size',20)
    offset=20
    for i, file in enumerate(items,1):
        node = ET.SubElement(toc,'file',id=str(i))
        for k,v in [('name',file.name), ('type','file'), ('mode','0644'), ('uid',0), ('gid',0),
                    ('user','root'),('group','wheel'),('mtime',now),('ctime',now),('atime',now)]:
            metadata(node,k,v)
        data=ET.SubElement(node,'data')
        length=file.stat().st_size
        with file.open('rb') as src:
            digest=hashlib.file_digest(src,'sha1').hexdigest()
        for k,v in [('length',length), ('offset',offset),('size',length)]:
            metadata(data,k,v)
        ET.SubElement(data,'encoding',style='application/octet-stream')
        for k in ['archived-checksum','extracted-checksum']:
            metadata(data,k,digest).set('style','sha1')
        offset+=length
    xml=ET.tostring(root,encoding='UTF-8',xml_declaration=True)
    toc_bytes=zlib.compress(xml,9)
    with path.open('xb') as dst:
        dst.write(struct.pack('>4sHHQQI',b'xar!',28,1,len(toc_bytes),len(xml),1))
        dst.write(toc_bytes)
        dst.write(sha1(toc_bytes))
        for file in items:
            with file.open('rb') as src: shutil.copyfileobj(src,dst)

def cpio(payload, root):
    """Write the portable ASCII (odc) archive used in small component packages."""
    def header(ino,mode,mtime,name,size):
        pathname=name.encode('utf8')+b'\0'
        prefix=f'070707{1:06o}{ino:06o}{mode:06o}{0:06o}{80:06o}{1:06o}{0:06o}{mtime:011o}{len(pathname):06o}{size:011o}'
        assert len(prefix)==76
        return prefix.encode('ascii')+pathname
    entries=[root]+sorted(root.rglob('*'))
    total=0
    with gzip.open(payload, 'wb',compresslevel=6) as out:
        for ino,p in enumerate(entries,1):
            st=p.lstat()
            name='.' if p==root else './'+p.relative_to(root).as_posix()
            link=os.fsencode(os.readlink(p)) if p.is_symlink() else b''
            size=st.st_size if stat.S_ISREG(st.st_mode) else len(link)
            out.write(header(ino,st.st_mode,int(st.st_mtime),name,size))
            if link:
                assert p.resolve(strict=True).is_relative_to(root/APP)
                out.write(link)
            elif size:
                with p.open('rb') as src: shutil.copyfileobj(src,out)
            total+=size
        out.write(header(0,0,0,'TRAILER!!!',0))
        out.write(b'\0'*(-out.tell()%512))
    return len(entries), (total+1023)//1024

def verify_macho(path):
    """Check thin arm64 architecture and every embedded CodeDirectory page hash."""
    with path.open('rb') as f:
        header=f.read(32)
        if header[:4]!=b'\xcf\xfa\xed\xfe':return False
        _,cpu,_,_,commands,_,_,_=struct.unpack('<8I',header)
        assert cpu==0x100000c, path
        for _ in range(commands):
            cmd,length=struct.unpack('<II',f.read(8))
            args=f.read(length-8)
            if cmd!=0x1d:continue
            start,size=struct.unpack('<II',args)
            f.seek(start)
            sig=f.read(size)
            magic,_,count=struct.unpack_from('>III',sig)
            assert magic==0xfade0cc0
            for i in range(count):
                slot,off=struct.unpack_from('>II',sig,12+8*i)
                if slot!=0:continue
                magic,_,_,flags,hashes,_,_,pages,limit,unit,kind,_,power=struct.unpack_from('>9I4B',sig,off)
                assert magic==0xfade0c02 and flags&2 and limit==start and kind==2 and unit==32, path
                block=1<<power
                assert pages==(limit+block-1)//block
                f.seek(0)
                for j in range(pages):
                    a=off+hashes+j*unit
                    assert hashlib.sha256(f.read(min(block,limit-j*block))).digest()==sig[a:a+unit],(path,j)
                return True
        raise ValueError('Missing ad-hoc signature on '+str(path))

def main():
    with tempfile.TemporaryDirectory(dir=RELEASE) as tmp:
        tmp=Path(tmp)
        root=tmp/'root'
        app=root/APP
        shutil.copytree(RELEASE/'mac-arm64'/APP,app,symlinks=True)
        info=plistlib.loads((app/'Contents/Info.plist').read_bytes())
        assert info['CFBundleIdentifier']==BUNDLE and info['CFBundleShortVersionString']==VERSION
        for p in [root]+list(root.rglob('*')):
            if not p.is_symlink():
                p.chmod(0o755 if p.is_dir() or p.stat().st_mode&0o111 else 0o644)
        subprocess.run(['rcodesign','sign',app],check=True)
        binaries=[]
        for p in [root]+list(root.rglob('*')):
            if p.is_symlink():continue
            p.chmod(0o755 if p.is_dir() or p.stat().st_mode&0o111 else 0o644)
            if p.is_file() and verify_macho(p): binaries.append(p.name)
        assert {'Cool Note','Electron Framework','cool-rename'}.issubset(binaries) and len(binaries)>=6
        print('Signed arm64 binaries with verified page hashes:',len(binaries),flush=True)
        subprocess.run(['mkbom','-u','0','-g','80',root,tmp/'Bom'],check=True)
        complete_links(tmp/'Bom',root)
        count,kib=cpio(tmp/'Payload',root)
        pkg=ET.Element('pkg-info',{'format-version':'2','identifier':BUNDLE,'version':VERSION,
            'install-location':'/Applications','auth':'root','relocatable':'false','overwrite-permissions':'true'})
        ET.SubElement(pkg,'payload',{'numberOfFiles':str(count),'installKBytes':str(kib)})
        versions=ET.SubElement(pkg,'bundle-version')
        ET.SubElement(versions,'bundle',{'id':BUNDLE,'path':'./'+APP,'CFBundleIdentifier':BUNDLE,
            'CFBundleShortVersionString':VERSION,'CFBundleVersion':str(info['CFBundleVersion'])})
        upgrades=ET.SubElement(pkg,'upgrade-bundle')
        ET.SubElement(upgrades,'bundle',{'id':BUNDLE})
        ET.SubElement(pkg,'update-bundle')
        ET.SubElement(pkg,'atomic-update-bundle')
        ET.SubElement(pkg,'strict-identifier')
        ET.SubElement(pkg,'relocate')
        (tmp/'PackageInfo').write_bytes(ET.tostring(pkg,encoding='UTF-8',xml_declaration=True))
        xar(tmp/'output',[tmp/'Bom',tmp/'PackageInfo',tmp/'Payload'])
        os.replace(tmp/'output',OUTPUT)
    with OUTPUT.open('rb') as pkg:
        digest=hashlib.file_digest(pkg,'sha256').hexdigest()
    (RELEASE/'Cool Note.pkg.sha256').write_text(f'{digest}  {OUTPUT.name}\n')
    print(OUTPUT,digest)

if __name__=='__main__': main()
