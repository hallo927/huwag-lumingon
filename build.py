#!/usr/bin/env python3
"""Builds the browser game into online/public.
usage: python3 online/build.py --godot /path/to/godot --template /path/to/web_nothreads_release.zip [--work DIR] [--pack-only]
Works on a copy, so the desktop project is never changed. Needs node for the compression."""
import argparse, base64, gzip, hashlib, json, os, re, shutil, subprocess, sys
A=argparse.ArgumentParser();A.add_argument('--godot',required=True);A.add_argument('--template',required=True);A.add_argument('--work',default='/tmp/huwag_web');A.add_argument('--pack-only',action='store_true');A.add_argument('--tools',action='store_true',help='keep the test scripts in, for recording shaders and testing');A.add_argument('--out');a=A.parse_args()
H=os.path.dirname(os.path.abspath(__file__));P=os.path.dirname(H);W=os.path.abspath(a.work);O=W+'_out'
KEEP=re.compile(r'^(dress|skin|asphalt|ground|lady|face|hair)')            # full detail where people look closely
def run(*c): 
    r=subprocess.run(c,capture_output=True,text=True)
    bad=[l for l in (r.stdout+r.stderr).split('\n') if re.search(r'SCRIPT ERROR|Parse Error|ERROR: .*(export|template)',l)]
    if bad: print('\n'.join(bad[:10]))
    return r.returncode
if not a.pack_only:
    os.makedirs(W,exist_ok=True);os.makedirs(O,exist_ok=True)
    changed=False;st=os.path.join(W,'.src.json');old=json.load(open(st)) if os.path.exists(st) else {};now={}
    for d in('assets','scenes','scripts','shaders','tools'):
        s=os.path.join(P,d)
        for r,_,fs in os.walk(s):
            t=os.path.join(W,os.path.relpath(r,P));os.makedirs(t,exist_ok=True)
            for f in fs:
                x,y=os.path.join(r,f),os.path.join(t,f)
                if f.endswith('.import'):
                    s_=open(x).read();n=f.split('.')[0];lim=512 if re.search(r'_[no]$',n) and not KEEP.match(n) else 0
                    s_=re.sub(r'process/size_limit=\d+',f'process/size_limit={lim}',s_)
                    if not os.path.exists(y) or open(y).read()!=s_: open(y,'w').write(s_)
                else:
                    k=os.path.relpath(x,P);now[k]=hashlib.md5(open(x,'rb').read()).hexdigest()
                    if old.get(k)!=now[k] or not os.path.exists(y):
                        shutil.copy2(x,y);changed=changed or f.endswith(('.scn','.res'))
    if changed:                                                            # packing works on originals, so bring all of them back first
        for k in now:
            if k.endswith(('.scn','.res')): shutil.copy2(os.path.join(P,k),os.path.join(W,k))
    json.dump(now,open(st,'w'))
    for r,_,fs in os.walk(os.path.join(W,'scripts')):                      # files that no longer exist
        for f in fs:
            if not os.path.exists(os.path.join(P,os.path.relpath(os.path.join(r,f),W))): os.remove(os.path.join(r,f))
    g=open(os.path.join(P,'project.godot')).read().replace('"Forward Plus"','"GL Compatibility"').replace('driver/enable_input=true\n','')
    g=g.replace('[rendering]\n','[rendering]\n\nrenderer/rendering_method="gl_compatibility"\nrenderer/rendering_method.web="gl_compatibility"\n',1);open(os.path.join(W,'project.godot'),'w').write(g)
    e=open(os.path.join(H,'web','export_presets.web.cfg')).read();e=re.sub(r'custom_template/release=".*"',lambda _:f'custom_template/release="{os.path.abspath(a.template)}"',e);e=re.sub(r'export_path=".*"',lambda _:f'export_path="{O}/godot.html"',e);open(os.path.join(W,'export_presets.cfg'),'w').write(e)
    run(a.godot,'--headless','--path',W,'--import')
    if changed: r=subprocess.run([a.godot,'--headless','--path',W,'res://tools/web_opt.tscn'],capture_output=True,text=True);print('\n'.join(l for l in r.stdout.split('\n') if 'web_opt' in l))
    run(a.godot,'--headless','--path',W,'--export-release','Web')

# ---------------------------------------------------------------- packing for a quick start
# boot: everything the menu needs.  world + sound: the night.  fine*: full-size textures (the night starts on smaller ones).  late: music for later chapters
import struct,collections,concurrent.futures as cf,tempfile
BOOTSND={'theme','ui_move','ui_ok','silence','beep','click','rain_road','wind','insects','lamp_die'}
LATESND=re.compile(r'^(mus_dawn2|mus_truth|dawn|jeep_drive|v_pasko|rooster2|karaoke_far|mus_lobby)')
def read(p):
    d=open(p,'rb').read();v,a_,b,c,fl=struct.unpack_from('<5I',d,4);base,do=struct.unpack_from('<QQ',d,24);o=do;n=struct.unpack_from('<I',d,o)[0];o+=4;F=[]
    for _ in range(n):
        l=struct.unpack_from('<I',d,o)[0];o+=4;q=d[o:o+l].rstrip(b'\0').decode();o+=l;off,sz=struct.unpack_from('<QQ',d,o);o+=16;m=d[o:o+16];o+=16;f=struct.unpack_from('<I',d,o)[0];o+=4;F.append([q,d[base+off:base+off+sz],f])
    return (v,a_,b,c,fl),F
def write(head,F):
    al=32;H=112;body=bytearray();ent=[]
    for q,b,f in F:
        body+=b'\0'*(-len(body)%al);ent.append((q,len(body),len(b),hashlib.md5(b).digest(),f));body+=b
    out=bytearray(b'GDPC'+struct.pack('<5I',*head)+struct.pack('<QQ',H,H+len(body)));out+=b'\0'*(H-len(out));out+=body;out+=struct.pack('<I',len(ent))
    for q,o,sz,m,f in ent: e=q.encode();e+=b'\0'*(-len(e)%4);out+=struct.pack('<I',len(e))+e+struct.pack('<QQ',o,sz)+m+struct.pack('<I',f)
    return bytes(out)
BLK={17:8,18:16,19:16,20:8,21:16,22:16}                                       # DXT1 DXT3 DXT5 RGTC_R RGTC_RG BPTC
def small(b,drop=2):
    """the same texture without its largest sizes: what the night starts with"""
    if b[:4]!=b'GST2': return None
    ver,w,h,fl,lim=struct.unpack_from('<4Ii',b,4);k=36;df,iw,ih,mips,fmt=struct.unpack_from('<IHHII',b,k);k+=16
    if df!=0 or fmt not in BLK or min(iw,ih)>>drop<32 or mips<=drop+2: return None
    o=k;x,y=iw,ih
    for _ in range(drop): o+=max(1,(x+3)//4)*max(1,(y+3)//4)*BLK[fmt];x=max(1,x//2);y=max(1,y//2)
    return b[:4]+struct.pack('<4Ii',ver,x,y,fl,lim)+b[24:36]+struct.pack('<IHHII',0,x,y,mips-drop,fmt)+b[o:]
def node_br(items):
    """brotli through node, a few at a time, remembered between builds"""
    c=W+'_br';os.makedirs(c,exist_ok=True);todo=[]
    def one(t):
        b,q=t;f=os.path.join(c,hashlib.sha256(b).hexdigest()[:24]+f'.{q}')
        if not os.path.exists(f):
            open(f+'.in','wb').write(b);subprocess.run(['node','-e',f"const z=require('zlib'),fs=require('fs'),b=fs.readFileSync('{f}.in'),c=z.constants;fs.writeFileSync('{f}',z.brotliCompressSync(b,{{params:{{[c.BROTLI_PARAM_QUALITY]:{q},[c.BROTLI_PARAM_LGWIN]:24,[c.BROTLI_PARAM_SIZE_HINT]:b.length}}}}))"],check=True);os.remove(f+'.in')
        return open(f,'rb').read()
    with cf.ThreadPoolExecutor(2) as ex: return list(ex.map(one,items))
def split():
    head,F=read(f'{O}/godot.pck');P=collections.defaultdict(list);fine=[];remap={}
    for q,b,f in F:
        if q.endswith('.import'):
            for x in re.findall(r'path[^=]*="res://([^"]+)"',b.decode()): remap[x]=q
    where={}
    for q,b,f in F:
        n=os.path.basename(q);src=os.path.basename(remap.get(q,q)).replace('.import','');stem=src.split('.')[0]
        if (q.startswith('tools/') or '/tools/' in q) and not a.tools: continue
        if n.endswith('.oggvorbisstr'): w='boot' if stem in BOOTSND else 'late' if LATESND.match(stem) else 'sound'
        elif n.endswith('.ctex'):
            if stem in('menu_back','missing3','icon','paper'): w='boot'
            else:
                t=small(b) if len(b)>150000 else None
                if t: fine.append((len(b),q,b,f,'res://'+remap[q][:-7]));b=t
                w='world'
        elif q.endswith('.import'): w=None
        elif re.match(r'(scenes/world|assets/(models|icons|tex|sign)/)',q): w='world'
        else: w='boot'
        where[q]=w
        if w: P[w].append([q,b,f])
    for q,b,f in F:
        if q.endswith('.import'):
            t=[where.get(x) for x in re.findall(r'path[^=]*="res://([^"]+)"',b.decode())];P[(t or ['boot'])[0] or 'boot'].append([q,b,f])
    fine.sort(key=lambda x:(not re.search(r'/(dress|skin|face|hair)',x[1]),not re.search(r'(ground|asphalt|leaves|bark|plank|plaster|concrete)_a',x[1]),not re.search(r'_a\.',x[1]),x[0]));k=0;sz=0
    for l,q,b,f,src in fine:
        if sz+l>9.5e6: k+=1;sz=0
        P[f'fine{k}'].append([q,b,f]);P.setdefault(f'_f{k}',[]).append(src);sz+=l
    for j in range(k+1): P[f'fine{j}'].append([f'fine{j}.json',json.dumps(P.pop(f'_f{j}')).encode(),0])
    return head,P
ORDER={'boot':1,'world':2,'sound':2,'late':9}
def pack(out,text):
    d=os.path.join(out,'data');shutil.rmtree(d,ignore_errors=True);os.makedirs(d);head,P=split();names=sorted(P,key=lambda n:(ORDER.get(n,5),n));raw=[write(head,P[n]) for n in names];wasm=open(f'{O}/godot.wasm','rb').read()
    z=node_br([(wasm,11)]+[(b,11 if n in('boot','world') else 9) for n,b in zip(names,raw)]);M={'files':{}};tot=0
    def put(n,b,c,ext,**kw):
        nonlocal tot
        f=f'data/{n}-{hashlib.sha256(b).hexdigest()[:12]}.{ext}';open(os.path.join(out,f),'wb').write(c);tot+=len(c);assert len(c)<24<<20,n;M['files'][n]=dict(url=f,size=len(b),wire=len(c),**kw);print(f'  {n:7} {len(b)/1e6:6.2f} MB -> {len(c)/1e6:5.2f} MB')
    put('wasm',wasm,z[0],'wasm',order=0)
    for n,b,c in zip(names,raw,z[1:]): put(n,b,c,'pack',order=ORDER.get(n,5 if n=='fine0' else 6),pack=1)
    js=open(f'{O}/godot.js').read()
    def r(a_,b_,cnt=1):
        nonlocal js
        if a_ not in js: sys.exit('the engine script changed, cannot find: '+a_[:70])
        js=js.replace(a_,b_,cnt)
    r('_glLinkProgram=program=>{program=GL.programs[program];GLctx.linkProgram(program);','_glLinkProgram=program=>{if(window.WARM&&WARM.gl===GLctx)program=WARM.link(GL.programs,program,GLctx);else{program=GL.programs[program];GLctx.linkProgram(program)}')
    r("Engine.load(basePath, this.config.fileSizes[`${basePath}.wasm`]);","loadPath = basePath; loadPromise = window.BOOT_WASM ? window.BOOT_WASM() : preloader.loadPromise(`${basePath}.wasm`, 0, true);")
    r("const cloned = new Response(response.clone().body, { 'headers': [['content-type', 'application/wasm']] });","const cloned = window.BOOT_WASM ? response : new Response(response.clone().body, { 'headers': [['content-type', 'application/wasm']] });")
    def named(n,b): f=f"data/{n[0]}-{hashlib.sha256(b).hexdigest()[:12]}.{n[1]}";open(os.path.join(out,f),'wb').write(b);return f
    M['engine']=named(('engine','js'),js.encode());sh=os.path.join(H,'web','shaders.json');import gzip;M['shaders']=named(('shaders','gz'),gzip.compress(open(sh,'rb').read() if os.path.exists(sh) else b'{"L":[],"S":[],"P":[]}',9,mtime=0))
    M['version']=hashlib.sha256(json.dumps(M,sort_keys=True).encode()).hexdigest()[:12]
    v=lambda f:hashlib.sha256(open(os.path.join(H,'web',f),'rb').read()).hexdigest()[:8]
    h=open(os.path.join(H,'web','index.html')).read()
    for f in('comms.js','warm.js','boot.js'): h=h.replace(f'src="{f}"',f'src="{f}?v={v(f)}"');shutil.copy(os.path.join(H,'web',f),out)
    open(os.path.join(out,'index.html'),'w').write(h);json.dump(M,open(os.path.join(out,'files.json'),'w'))
    for f in('godot.audio.worklet.js','godot.audio.position.worklet.js'): shutil.copy(f'{O}/{f}',out)
    for f in('poster.jpg','_headers'): shutil.copy(os.path.join(H,'web',f),out)
    for f in('godot.js',): 
        if os.path.exists(os.path.join(out,f)): os.remove(os.path.join(out,f))
    shutil.copytree(os.path.join(P0,'licenses'),os.path.join(out,'licenses'),dirs_exist_ok=True);shutil.copy(os.path.join(P0,'ASSET_LICENSES.md'),out)
    print(out,round(tot/1e6,1),'MB in',len(M['files']),'files; to the menu',round((M['files']['wasm']['wire']+M['files']['boot']['wire'])/1e6,1),'MB; to the night',round(sum(f['wire'] for f in M['files'].values() if f['order']<=2)/1e6,1),'MB')
P0=P
OUT=os.path.abspath(a.out or os.path.join(H,'public'));os.makedirs(OUT,exist_ok=True);pack(OUT,False)
