"""Plays the game in a browser and writes down every shader it builds, in the order first needed.
Needs a build made with --tools. python3 record_shaders.py URL OUT.json"""
import asyncio,json,sys,time
from playwright.async_api import async_playwright
U,OUT=sys.argv[1],sys.argv[2]
A=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--autoplay-policy=no-user-gesture-required']
WANT="hands,people,down,threats,lady,village,ride,inside,places,rite,journal,items,phone,balete,night,street"
async def run(pw,args,secs,steps=None,size=(480,270)):
    b=await pw.chromium.launch(args=A);p=await b.new_page(viewport={'width':size[0],'height':size[1]});L=[];p.on('console',lambda m:L.append(m.text));await p.add_init_script(f"window.HL_ARGS={json.dumps(args)};window.NOWARM=1")
    await p.goto(U);await p.wait_for_function("BOOT.marks.engine_running",timeout=240000);await p.evaluate("document.getElementById('go').click()");n0=await p.evaluate('WARM.missing.length');cut=[n0];t=time.time();last=-1;still=0
    if steps:
        for k in steps: await k(p);cut.append(await p.evaluate('WARM.missing.length'))
    while time.time()-t<secs and not steps:
        await asyncio.sleep(5);n=await p.evaluate('WARM.missing.length');still=still+1 if n==last else 0;last=n
        if still>=7 and any('shot ' in l for l in L): break
        if any('DONE' in l or 'Error' in l and 'SCRIPT' in l for l in L[-5:]) : break
    m=await p.evaluate('WARM.missing');print(args,len(m),cut,[l for l in L if 'shot' in l][-1:],[l[:150] for l in L if 'SCRIPT' in l][:3],flush=True);await b.close();return m,cut
async def main():
    async with async_playwright() as pw:
        async def menu(p): await p.wait_for_function("BOOT.marks.menu",timeout=200000);await asyncio.sleep(25)
        async def solo(p): await p.keyboard.press('Enter');await asyncio.sleep(2);await p.keyboard.press('Enter');await asyncio.sleep(75)
        base,cut=await run(pw,[],0,[menu,solo]);order=[];cnt={}
        def add(m,stage):
            c={}
            for i,(v,f,t) in enumerate(m): k=(v,f,t);c[k]=c.get(k,0)+1; s=stage(i); 
            seen={}
            for i,(v,f,t) in enumerate(m):
                k=(v,f,t);seen[k]=seen.get(k,0)+1
                if seen[k]>cnt.get(k,0): cnt[k]=seen[k];order.append([v,f,t,stage(i)])
        add(base,lambda i:0 if i<cut[0] else 1 if i<cut[1] else 2)
        for q,w in((1,'people,threat'),(1,'ride,final'),(1,'hands'),(0,'people,threat'),(2,'people,threat'),(2,'ride,final'),(1,'world'),(0,'world'),(2,'world')):
            m,_=await run(pw,['--','--shots',str(q),w],420,None,(192,108));add(m,lambda i:3)
        L=[];li={};S=[];si={}
        def src(x):
            if x not in si:
                si[x]=len(S);r=[]
                for y in x.split('\n'):
                    if y not in li: li[y]=len(L);L.append(y)
                    r.append(li[y])
                S.append(r)
            return si[x]
        P=[[src(v),src(f),t,g] for v,f,t,g in order];json.dump({'L':L,'S':S,'P':P},open(OUT,'w'),separators=(',',':'));print('programs',len(P),'by stage',[sum(p[3]==g for p in P) for g in range(4)],'bytes',len(open(OUT).read()))
asyncio.run(main())
