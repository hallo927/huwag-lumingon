#!/usr/bin/env python3
"""Builds the browser game into online/public.
usage: python3 online/build.py --godot /path/to/godot --template /path/to/web_nothreads_release.zip [--work DIR] [--text DIR]
Works on a copy, so the desktop project is never changed. --text also writes a copy whose data files are plain text."""
import argparse, base64, gzip, hashlib, json, os, re, shutil, subprocess, sys
A=argparse.ArgumentParser();A.add_argument('--godot',required=True);A.add_argument('--template',required=True);A.add_argument('--work',default='/tmp/huwag_web');A.add_argument('--text');A.add_argument('--pack-only',action='store_true');a=A.parse_args()
H=os.path.dirname(os.path.abspath(__file__));P=os.path.dirname(H);W=os.path.abspath(a.work);O=W+'_out'
KEEP=re.compile(r'^(dress|skin|asphalt|ground|lady|face|hair)')            # full detail where people look closely
def run(*c): 
    r=subprocess.run(c,capture_output=True,text=True)
    bad=[l for l in (r.stdout+r.stderr).split('\n') if re.search(r'SCRIPT ERROR|Parse Error|ERROR: .*(export|template)',l)]
    if bad: print('\n'.join(bad[:10]))
    return r.returncode
if not a.pack_only:
    os.makedirs(W,exist_ok=True);os.makedirs(O,exist_ok=True)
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
                elif not os.path.exists(y) or os.path.getsize(x)!=os.path.getsize(y) or os.path.getmtime(x)>os.path.getmtime(y): shutil.copy2(x,y)
    for r,_,fs in os.walk(os.path.join(W,'scripts')):                      # files that no longer exist
        for f in fs:
            if not os.path.exists(os.path.join(P,os.path.relpath(os.path.join(r,f),W))): os.remove(os.path.join(r,f))
    g=open(os.path.join(P,'project.godot')).read().replace('"Forward Plus"','"GL Compatibility"').replace('driver/enable_input=true\n','')
    g=g.replace('[rendering]\n','[rendering]\n\nrenderer/rendering_method="gl_compatibility"\nrenderer/rendering_method.web="gl_compatibility"\n',1);open(os.path.join(W,'project.godot'),'w').write(g)
    e=open(os.path.join(H,'web','export_presets.web.cfg')).read();e=re.sub(r'custom_template/release=".*"',lambda _:f'custom_template/release="{os.path.abspath(a.template)}"',e);e=re.sub(r'export_path=".*"',lambda _:f'export_path="{O}/godot.html"',e);open(os.path.join(W,'export_presets.cfg'),'w').write(e)
    run(a.godot,'--headless','--path',W,'--import');run(a.godot,'--headless','--path',W,'--export-release','Web')
S=8<<20
def pack(out,text):
    d=os.path.join(out,'data');shutil.rmtree(d,ignore_errors=True);os.makedirs(d);m={};tot=0
    for n in('wasm','pck'):
        raw=open(f'{O}/godot.{n}','rb').read();z=gzip.compress(raw,9,mtime=0);parts=[]
        for i in range(0,len(z),S if not text else 6*3*(1<<18)):
            b=z[i:i+(S if not text else 6*3*(1<<18))]
            if text: b=base64.b64encode(b)
            f=f"data/{n}-{i//(S if not text else 6*3*(1<<18))}-{hashlib.sha256(b).hexdigest()[:10]}.{'txt' if text else 'bin'}";open(os.path.join(out,f),'wb').write(b);parts.append([f,len(b)]);tot+=len(b)
        m['godot.'+n]={'size':len(raw),'type':'application/wasm' if n=='wasm' else 'application/octet-stream','parts':parts}
    h=open(os.path.join(H,'web','index.html')).read();h=re.sub(r'const FILES=.*;\n',lambda _:'const FILES='+json.dumps(m)+';\n',h,count=1);open(os.path.join(out,'index.html'),'w').write(h)
    for f in('godot.js','godot.audio.worklet.js','godot.audio.position.worklet.js'): shutil.copy(f'{O}/{f}',out)
    for f in('poster.jpg','comms.js'): shutil.copy(os.path.join(H,'web',f),out)
    shutil.copytree(os.path.join(P,'licenses'),os.path.join(out,'licenses'),dirs_exist_ok=True);shutil.copy(os.path.join(P,'ASSET_LICENSES.md'),out)
    if not text: shutil.copy(os.path.join(H,'web','_headers'),out)
    print(out,round(tot/1e6,1),'MB in',sum(len(v['parts']) for v in m.values()),'parts')
os.makedirs(os.path.join(H,'public'),exist_ok=True);pack(os.path.join(H,'public'),False)
if a.text: os.makedirs(a.text,exist_ok=True);pack(a.text,True)
