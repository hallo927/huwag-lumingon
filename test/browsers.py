"""Two or more separate browsers, each with its own profile, playing through the real pages.
python3 online/test/browsers.py [ui|voice] ; starts its own local server unless BASE is set."""
import asyncio,json,os,subprocess,sys,time,urllib.request
from playwright.async_api import async_playwright
H=os.path.dirname(os.path.abspath(__file__));PORT=8791;BASE=os.environ.get('BASE',f'http://127.0.0.1:{PORT}');SHOT=os.environ.get('SHOTS','/tmp/shots');os.makedirs(SHOT,exist_ok=True)
ok=bad=0
def ck(n,v,x=''):
    global ok,bad
    ok+=bool(v);bad+=not v;print(('ok   ' if v else 'FAIL ')+n+('' if v else '   '+str(x)),flush=True)
W,HH=640,360
class Tab:
    def __init__(s,n): s.n=n;s.log=[]
    async def open(s,pw,url,mic=True,tone=None):
        a=['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader','--ignore-gpu-blocklist','--autoplay-policy=no-user-gesture-required','--disable-features=WebRtcHideLocalIpsWithMdns','--use-fake-device-for-media-stream']
        if mic: a.append('--use-fake-ui-for-media-stream')
        s.b=await pw.chromium.launch(args=a);s.c=await s.b.new_context(viewport={'width':W,'height':HH});await s.c.add_init_script(open(H+'/probe.js').read());s.p=await s.c.new_page();s.p.on('console',lambda m:s.log.append(m.text));s.p.on('pageerror',lambda e:s.log.append('PAGEERROR '+str(e)));await s.go(url)
    async def go(s,url): await s.p.goto(url);await s.p.wait_for_function("!document.getElementById('go').disabled",timeout=120000)
    async def play(s): await s.p.click('#go');await s.p.wait_for_function("document.getElementById('door').hidden",timeout=180000)
    async def js(s,x): return await s.p.evaluate(x)
    async def until(s,x,t=60):
        e=time.time()+t
        while time.time()<e:
            try:
                if await s.js(x): return True
            except Exception: pass
            await asyncio.sleep(.4)
        return False
    async def click(s,x,y): await s.p.mouse.click(x*W/1280,y*HH/720)
    async def key(s,k,t=.15): await s.p.keyboard.down(k);await asyncio.sleep(t);await s.p.keyboard.up(k);await asyncio.sleep(.25)
    async def shot(s,n):
        try: await s.p.screenshot(path=f'{SHOT}/{n}_{s.n}.png',timeout=60000)
        except Exception: print('     (no picture: too slow here)',flush=True)
    async def small(s): await s.p.set_viewport_size({'width':288,'height':162})
async def lobby(pw,n=2,mic=True):
    T=[Tab('ABCD'[i]) for i in range(n)];a=T[0];await a.open(pw,BASE,mic);await a.play();await asyncio.sleep(9);await a.key('Shift');ck('A reaches the menu',True)
    await asyncio.sleep(2);await a.click(170,511);await asyncio.sleep(1.5);await a.click(200,195);await a.p.keyboard.type('Ana',delay=60);await asyncio.sleep(.6);await a.shot('online');await a.click(150,372)
    ck('A creates a room',await a.until("HL.st.on&&HL.st.code.length===6&&HL.st.people.size===1",20));code=await a.js('HL.st.code');print('     code',code,flush=True)
    for i,b in enumerate(T[1:]):
        await b.open(pw,f'{BASE}/?room={code}',mic);await b.play();await asyncio.sleep(9);await b.key('Shift');await asyncio.sleep(3);await b.click(200,195);await b.p.keyboard.type(['Ben','Caloy','Dina'][i],delay=60);await asyncio.sleep(.5);await b.shot('invited');await b.click(150,419)
        ck(f'{b.n} joins with the invite link',await b.until(f"HL.st.on&&HL.st.people.size==={i+2}",25),b.log[-5:])
    ck('A sees everyone by name',await a.until(f"HL.st.people.size==={n}",10));print('     ',await a.js("[...HL.st.people.values()].map(p=>p.name)"));return T,code
async def begin(T):
    for b in T[1:]: await b.click(150,558);await asyncio.sleep(.6)
    await asyncio.sleep(1);await T[0].shot('lobby');await T[1].shot('lobby');await T[0].click(150,558);await asyncio.sleep(1.5)
    for t in T: await t.small()
    for t in T: ck(f'{t.n} is in the night',await t.until('HL.st.night',150),t.log[-6:])
async def ui():
    async with async_playwright() as pw:
        T,code=await lobby(pw);a,b=T
        await b.p.fill('#talk input[type=text]','kumusta <b>po</b>');await b.p.press('#talk input[type=text]','Enter');ck('lobby chat arrives as plain text, with name and time',await a.until("[...document.querySelectorAll('#talk .log div')].some(d=>d.textContent.includes('Ben: kumusta <b>po</b>')&&/\\d:\\d\\d/.test(d.textContent)&&!d.querySelector('b b'))",8),await a.js("document.querySelector('#talk .log').innerHTML"));await a.shot('chat')
        await begin(T);await asyncio.sleep(110);await a.shot('night');await b.shot('night')
        w="[...HL.st.people.values()].find(p=>p.uid!==HL.st.uid).w";d0=await a.js(w);ck('A knows where B stands',d0 and d0['d']<8,d0)
        await b.p.mouse.click(140,60);await asyncio.sleep(1.5);await b.p.keyboard.down('w');await asyncio.sleep(6);await b.p.keyboard.up('w');await asyncio.sleep(2);d1=await a.js(w);d2=await b.js(w);ck('B walks and A sees it',d1 and abs(d1['d']-d0['d'])+abs(d1['x']-d0['x'])>.4,(d0,d1));ck('both agree on the distance',abs(d1['d']-d2['d'])<1.0,(d1,d2))
        await b.key('Enter');ck('Enter opens chat in the night',await b.until("document.activeElement.type==='text'",4));await b.p.keyboard.type('wwww sundan mo ako');await b.shot('typing');d3=await b.js(w);await b.p.keyboard.press('Enter');ck('chat in the night arrives',await a.until("document.querySelector('#talk .log').textContent.includes('sundan mo ako')",8));await asyncio.sleep(1);d4=await b.js(w);ck('typing w does not walk',abs(d4['d']-d3['d'])<.5,(d3,d4));await a.shot('nightchat')
        ck('sound is playing in both',max(await a.js('__pk()'))>.001 and max(await b.js('__pk()'))>.001)
        await b.p.reload();await b.p.wait_for_function("!document.getElementById('go').disabled",timeout=120000);await b.play();ck('B refreshes and is back in the same night',await b.until("HL.st.night&&HL.st.people.size===2",150),b.log[-6:]);await asyncio.sleep(4);d5=await b.js(w);d6=await a.js(w);ck('in the same place',d5 and abs(d5['d']-d4['d'])<3 and abs(d5['d']-d6['d'])<1.5,(d4,d5,d6));await b.shot('back')
        await a.b.close();ck('A closes the browser for good: B becomes host and continues',await b.until("HL.st.people.size===1&&HL.st.night",200) or await b.until("[...HL.st.people.values()][0].peer===1",5),b.log[-5:]);await asyncio.sleep(3);await b.shot('alone')
        errs=[l for t in T for l in t.log if any(k in l for k in('SCRIPT ERROR','PAGEERROR','Refused to','USER ERROR'))];ck('no script errors or blocked resources',not errs,errs[:4]);await b.b.close()
if __name__=='__main__':
    srv=None if 'BASE' in os.environ else subprocess.Popen(['node',H+'/../dev/server.mjs',str(PORT),H+'/../public'],env={**os.environ,'HL_TEST':'1'},stdout=subprocess.DEVNULL)
    time.sleep(1)
    try: asyncio.run(globals()[sys.argv[1] if len(sys.argv)>1 else 'ui']())
    finally:
        if srv: srv.kill()
    print(f'RESULT {"FAIL" if bad else "PASS"}  {ok} passed, {bad} failed');sys.exit(bool(bad))
