"""Read the Paths table of a BOMStore and preserve full UTF-8 link targets.

bomutils c247002 serializes each link target as one whitespace-delimited word.
The link size and POSIX checksum use the complete name. Keep those fields and
rebuild the affected records from the signed app's actual symlinks.
"""
from pathlib import Path
from struct import unpack_from,pack,pack_into
import os
import posixpath
import stat
import subprocess

def num(raw, offset):
    return unpack_from('>I',raw,offset)[0]

def records(data):
    magic,version,_,table,size,variables,_=unpack_from('>8s6I',data)
    assert magic==b'BOMStore' and version==1 and table+size==len(data)
    def block(idx):
        assert 0 < idx < num(data,table)
        offset,length=unpack_from('>II',data,table+4+idx*8)
        assert length and offset+length<=table
        return data[offset:offset+length]
    cursor=variables+4
    paths=None
    for _ in range(num(data,variables)):
        ref,n=unpack_from('>IB',data,cursor)
        if data[cursor+5:cursor+5+n]==b'Paths':paths=block(ref)
        cursor+=5+n
    assert paths and paths[:4]==b'tree'
    nodes=[num(paths,8)]
    seen=set()
    items={}
    while nodes:
        ref=nodes.pop()
        assert ref not in seen
        seen.add(ref)
        chunk=block(ref)
        leaf,count=unpack_from('>HH',chunk)
        for i in range(count):
            first,second=unpack_from('>II',chunk,12+8*i)
            if not leaf:
                nodes.append(first)
                continue
            ident,info=unpack_from('>II',block(first))
            component=block(second)
            name=component[4:].rstrip(b'\0').decode()
            assert '/' not in name and name!='..' and ident not in items
            items[ident]=(num(component,0),name,info)
    assert len(items)==num(paths,16)
    def path(key,depth=0):
        assert depth<256
        parent,name,_=items[key]
        return posixpath.join(path(parent,depth+1),name) if parent else name
    result={}
    for ident,(_,_,ref) in items.items():
        info=block(ref)
        mode,uid,gid,_,size=unpack_from('>HIIII',info,4)
        link=info[31:31+num(info,27)].rstrip(b'\0').decode()
        assert len(info)==31+num(info,27)
        name=posixpath.normpath(path(ident))
        assert name not in result
        result[name]=(ref,mode,uid,gid,size,num(info,23),link)
    return result

def complete_links(file:Path,root:Path):
    data=file.read_bytes()
    index=records(data)
    table=num(data,16)
    changes={}
    for name,(ref,mode,_,_,size,checksum,link) in index.items():
        if not stat.S_ISLNK(mode):continue
        target=os.readlink(root/name)
        encoded=os.fsencode(target)
        assert len(encoded)==size
        if target!=link:
            assert target.startswith(link+' ')
            assert int(subprocess.check_output(['cksum'],input=encoded).split()[0])==checksum
            changes[ref]=encoded+b'\0'
    if not changes:return
    pointers=bytearray(data[table:])
    pieces=[]
    for i in range(1,num(pointers,0)):
        off,length=unpack_from('>II',pointers,4+8*i)
        if length:pieces.append((off,length,i))
    pos=0
    result=bytearray()
    for off,length,i in sorted(pieces):
        assert pos<=off and off+length<=table
        result+=data[pos:off]
        content=data[off:off+length]
        if i in changes:
            content=content[:27]+pack('>I',len(changes[i]))+changes[i]
        pack_into('>II',pointers,4+8*i,len(result),len(content))
        result+=content
        pos=off+length
    result+=data[pos:table]
    pack_into('>I',result,16,len(result))
    result+=pointers
    for name,(_,mode,_,_,_,_,link) in records(result).items():
        if stat.S_ISLNK(mode):assert os.readlink(root/name)==link
    file.write_bytes(result)
    print(f'Preserved {len(changes)} link targets containing spaces in BOMStore')
