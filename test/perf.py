"""Start-up timing in a real browser: cold, then a repeat visit. BASE=<site> python3 perf.py [mbps] [label]
Works on any version of the page, because it watches what the page does from outside."""
import asyncio,json,os,sys,time
from playwright.async_api import async_playwright
BASE=os.environ['BASE'];MBPS=float(sys.argv[1]) if len(sys.argv)>1 else 0;LABEL=sys.argv[2] if len(sys.argv)>2 else 'run'
HOOK='''(()=>{const M=window.__m={};const mark=k=>{if(!(k in M))M[k]=Math.round(performance.now())};window.__mark=mark;
let hl;Object.defineProperty(window,'HL',{configurable:true,get:()=>hl,set:v=>{const f=v.invited;let n=0;v.invited=function(...a){if(document.getElementById('door')?.hidden||window.__started)mark('menu');return f.apply(this,a)};hl=v}});
const pl=Element.prototype.requestPointerLock;Element.prototype.requestPointerLock=function(...a){mark('night');return pl?.apply(this,a)};
let last=0,win=[];window.__f=[];const tick=t=>{if(last){window.__f.push(t-last);if(window.__f.length>4000)window.__f.shift()}last=t;requestAnimationFrame(tick)};requestAnimationFrame(tick);
window.__long=[];try{new PerformanceObserver(l=>{for(const e of l.getEntries())window.__long.push([Math.round(e.startTime),Math.round(e.duration)])}).observe({type:'longtask',buffered:true})}catch{}
addEventListener('DOMContentLoaded',()=>{mark('page');const go=document.getElementById('go'),door=document.getElementById('door');new MutationObserver(()=>{if(!go.disabled)mark('play_ready');if(door.hidden)mark('engine')}).observe(document.body,{subtree:true,attributes:true,childList:true})})})()'''
async def visit(ctx,tag):
    p=await ctx.new_page();log=[];p.on('console',lambda m:log.append(m.text));p.on('pageerror',lambda e:log.append('PAGEERROR '+str(e)));cdp=await ctx.new_cdp_session(p);await cdp.send('Network.enable');n={'b':0,'c':0,'r':0}
    cdp.on('Network.loadingFinished',lambda e:n.__setitem__('b',n['b']+e['encodedDataLength']));cdp.on('Network.requestServedFromCache',lambda e:n.__setitem__('c',n['c']+1));cdp.on('Network.requestWillBeSent',lambda e:n.__setitem__('r',n['r']+1))
    if MBPS: await cdp.send('Network.emulateNetworkConditions',{'offline':False,'latency':40,'downloadThroughput':MBPS*125000,'uploadThroughput':MBPS*30000})
    await p.goto(BASE);await p.wait_for_function("!document.getElementById('go').disabled",timeout=400000);b1=n['b'];await p.evaluate("__started=1;__c0=Math.round(performance.now())");await p.click('#go');c0=await p.evaluate('__c0')
    try:
        await p.wait_for_function("(()=>{const e=window.BOOT?.marks?.entered;if(e)__m.menu=e;return window.BOOT?.marks?!!e:__m.menu})()",timeout=240000)
        await asyncio.sleep(3);await p.evaluate("canvas.focus&&canvas.focus();__f.length=0");await asyncio.sleep(4);fm=await p.evaluate("[__f.length,__f.reduce((a,b)=>a+b,0)]")
        await p.keyboard.press('Shift');t0=await p.evaluate('Math.round(performance.now())');await p.mouse.click(1280*.12,p.viewport_size['height']-92-188+24 if True else 0)
        await asyncio.sleep(2.0);t0=await p.evaluate('Math.round(performance.now())');await p.keyboard.press('Enter');await p.wait_for_function("__m.night",timeout=240000)
        await asyncio.sleep(1);await p.evaluate("__f.length=0");await asyncio.sleep(12);fn=await p.evaluate("[__f.length,__f.reduce((a,b)=>a+b,0)]")
    except Exception as e: print('   stopped:',str(e)[:160]);fm=fm if 'fm' in dir() else [0,1];fn=[0,1];t0=0
    m=await p.evaluate('__m');long=await p.evaluate("__long.filter(l=>l[1]>200)");os.makedirs('shots',exist_ok=True)
    try: await p.screenshot(path=f'shots/{LABEL}_{tag}.png',timeout=60000)
    except Exception: pass
    r={'label':LABEL,'visit':tag,'mbps':MBPS,'page':m.get('page'),'play_ready':m.get('play_ready'),'click':c0,'engine_after_click':m.get('engine',0)-c0,'menu_after_click':m.get('menu',0)-c0,'night_after_begin':m.get('night',0)-t0,'open_to_menu':m.get('menu',0)-0,'warm':await p.evaluate("window.WARM?{hit:WARM.hit,miss:WARM.miss,made:WARM.made,blocked:Math.round(WARM.blocked)}:null"),'marks':await p.evaluate('window.BOOT?.marks||null'),'mb_before_play':round(b1/1e6,1),'mb_total':round(n['b']/1e6,1),'requests':n['r'],'from_cache':n['c'],'fps_menu':round(fm[0]/fm[1]*1000,1) if fm[1] else 0,'fps_night':round(fn[0]/fn[1]*1000,1) if fn[1] else 0,'longest_block_ms':max([l[1] for l in long] or [0]),'gpu':await p.evaluate("(()=>{const g=document.createElement('canvas').getContext('webgl2'),x=g&&g.getExtension('WEBGL_debug_renderer_info');return x?g.getParameter(x.UNMASKED_RENDERER_WEBGL):'none'})()")}
    print('PERF '+json.dumps(r),flush=True)
    for l in log:
        if l.startswith('BOOT') or 'ERROR' in l or 'PAGEERROR' in l: print('   ',l[:300])
    await p.close();return r
async def main():
    async with async_playwright() as pw:
        import tempfile
        ctx=await pw.chromium.launch_persistent_context(tempfile.mkdtemp(),args=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--autoplay-policy=no-user-gesture-required'],viewport={'width':1280,'height':720});await ctx.add_init_script(HOOK)
        await visit(ctx,'cold');await visit(ctx,'repeat');await ctx.close()
asyncio.run(main())
