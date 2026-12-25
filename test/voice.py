"""Voice, walkie-talkie and chat between separate browsers, with the real page script, the real room server and real WebRTC.
The game itself is left out so distances can be set exactly. Each browser plays a different fake microphone tone."""
import math,struct,tempfile,wave
from browsers import *
SHIM='''async([base,code,name])=>{ // stands in for the game: same messages as scripts/coop/comms.gd
 const w=new WebSocket(base.replace('http','ws')+'/ws/'+code);window.W=w;window.LOG=[];window.TALK=[];let me={};const say=o=>w.readyState===1&&w.send(JSON.stringify(o));window.SAY=say;
 w.onopen=()=>say({t:'hello',v:'HL-0.3',name,tok:window.TOK||''});
 w.onmessage=e=>{if(typeof e.data!=='string'||e.data==='q')return;const o=JSON.parse(e.data);window.LOG.push(o);if(o.t==='welcome'){me=o;window.TOK=o.tok}
  if(o.t==='roster')HL.recv(JSON.stringify({t:'room',on:true,code,uid:me.uid,night:false,lang:0,p:o.p.map(p=>({peer:p.peer,uid:p.uid,name:p.name,col:'#ccc',voice:p.voice,away:p.away}))}));
  if(['welcome','chat','sig','err','host','left','talk'].includes(o.t))HL.recv(e.data)};
 clearInterval(window.IV);window.IV=setInterval(()=>{const s=HL.poll();if(s)for(const d of JSON.parse(s)){if(d.t==='send')say(d.d);if(d.t==='mic')say({t:'voice',on:d.on});if(d.t==='lv')window.LV=d.p}if(window.POS)HL.recv(JSON.stringify(window.POS))},100);
 window.T=m=>{HL.talk(m);say({t:'talk',m})};
 window.pow=f=>{let best=0;for(const a of window.__an){const c=a.context;if(!a.big){a.fftSize=8192;a.smoothingTimeConstant=0;a.big=1}const d=new Float32Array(a.frequencyBinCount);a.getFloatFrequencyData(d);const i=Math.round(f/c.sampleRate*a.fftSize);let m=-200;for(let k=i-2;k<=i+2;k++)m=Math.max(m,d[k]);best=Math.max(best,m<-150?0:Math.pow(10,m/20))}return best};
 await new Promise(r=>setTimeout(r,900));return me.uid}'''
F=[500,800,1300,2100]
def tone(f):
    p=tempfile.mktemp('.wav');w=wave.open(p,'wb');w.setnchannels(1);w.setsampwidth(2);w.setframerate(48000)
    w.writeframes(b''.join(struct.pack('<h',int(9000*math.sin(2*math.pi*f*i/48000)*(.75+.25*math.sin(i/2400)))) for i in range(96000)));w.close();return p
class V:
    async def open(s,pw,i,allow=True):
        s.i=i;a=['--autoplay-policy=no-user-gesture-required','--disable-features=WebRtcHideLocalIpsWithMdns','--use-fake-device-for-media-stream',f'--use-file-for-fake-audio-capture={tone(F[i])}']+(['--use-fake-ui-for-media-stream'] if allow else [])
        s.b=await pw.chromium.launch(args=a);s.c=await s.b.new_context();await s.c.add_init_script(open(H+'/probe.js').read());s.p=await s.c.new_page();s.err=[];s.p.on('pageerror',lambda e:s.err.append(str(e)));return s
    async def enter(s,code):
        await s.p.goto(BASE+'/poster.jpg');await s.p.add_script_tag(content=open(H+'/../web/comms.js').read());s.uid=await s.p.evaluate(SHIM,[BASE,code,'P%d'%s.i]);return s
    async def js(s,x): return await s.p.evaluate(x)
    async def hear(s,f,n=9): # loudest the tone gets over about a second
        return max([await s._h(f) for _ in range(n)])
    async def _h(s,f): v=await s.js(f'pow({f})');await asyncio.sleep(.11);return v
    async def pos(s,o,jam=0): await s.js('window.POS='+json.dumps({'t':'pos','night':True,'jam':jam,'vol':1,'p':o}))
def at(d,radio=0,wall=0,x=None,jam=0): return {'d':d,'x':0 if x is None else x,'z':-d if x is None else 0,'wall':wall,'radio':radio,'hear':1 if d<24 or radio else 0,'jam':jam}
async def until(f,t=15):
    e=time.time()+t
    while time.time()<e:
        if await f(): return True
        await asyncio.sleep(.3)
    return False
async def voice():
    req=urllib.request.Request(BASE+'/api/rooms',method='POST');code=json.load(urllib.request.urlopen(req))['code'];other=json.load(urllib.request.urlopen(urllib.request.Request(BASE+'/api/rooms',method='POST')))['code']
    async with async_playwright() as pw:
        A,B,C=[await (await V().open(pw,i,i!=2)).enter(code) for i in range(3)];X=await (await V().open(pw,3)).enter(other)
        ck('nobody is asked for a microphone until they press the button',await A.js("HL.st.mic===null"))
        for v in(A,B,X): await v.p.click('#talk button.main')
        ck('microphones on',await until(lambda:A.js('!!HL.st.mic')) and await until(lambda:B.js('!!HL.st.mic')));ck('microphone can be chosen',await A.js("document.querySelectorAll('#talk select option').length>0"))
        await C.p.click('#talk button.main');ck('a blocked microphone is explained, and does not break anything',await until(lambda:C.js("document.querySelector('#talk [role=status]').textContent.includes('blocked')")))
        conn="[...HL.st.people.values()].filter(p=>p.uid!==HL.st.uid&&p.state==='ok').length"
        for v in(A,B,C): ck(f'{"ABC"[v.i]} has direct voice links to both others',await until(lambda:_eq(v,conn,2),20),await v.js("[...HL.st.people.values()].map(p=>[p.name,p.state,p.pc&&p.pc.connectionState])"))
        q=await B.hear(F[0]);await A.js('T(1)');await asyncio.sleep(1);l=await B.hear(F[0]);ck(f'silent until the key is held, then B hears A ({q:.4f} then {l:.4f})',q<.0007 and l>.002);ck('C hears A without a microphone of their own',await C.hear(F[0])>.002);ck('speaking light comes on',await B.js("[...document.querySelectorAll('#talk .dot')].some(d=>d.classList.contains('on'))"))
        await B.js('T(1)');await asyncio.sleep(1);a,b=await C.hear(F[0]),await C.hear(F[1]);ck(f'two people at once are both heard ({a:.3f}, {b:.3f})',a>.002 and b>.002);ck('nobody hears themselves',await A.hear(F[0])<.0007);ck('another room hears nothing',await X.hear(F[0])<.0007 and await X.js("[...HL.st.people.values()].length")==1)
        await B.js('T(0)');ids={v:str(await v.js("[...HL.st.people.values()].find(p=>p.uid===HL.st.uid).peer")) for v in(A,B,C)};lv=[]
        async def far(d,radio=0,m=1,wall=0,jam=0,x=None):
            await A.pos({ids[B]:at(d,radio,wall),ids[C]:at(d,radio,wall)});await B.pos({ids[A]:at(d,radio,wall,x,jam),ids[C]:at(3)});await A.js(f'T({m})');await asyncio.sleep(1.1);return await B.hear(F[0])
        for d in(1,5,10,16,21,30): lv.append(round(await far(d),4))
        ck(f'quieter with distance: 1, 5, 10, 16, 21, 30 m = {lv}',all(lv[i]>lv[i+1]*1.05 for i in range(4)) and lv[5]<.0007)
        t="(async()=>{let n=0;for(const p of HL.st.people.values())if(p.pc)(await p.pc.getStats()).forEach(r=>{if(r.type==='outbound-rtp')n+=r.bytesSent});return n})()";s0=await A.js(t);await asyncio.sleep(2);s1=await A.js(t);ck(f'nothing at all is sent to people too far to hear ({s1-s0} bytes in 2 s)',s1-s0<200)
        wl=await far(5,wall=1);ck(f'a wall muffles ({lv[1]} then {wl:.4f})',wl<lv[1]*.7)
        r0=await far(90,1,1);r=await far(90,1,2);ck(f'walkie-talkie carries over 90 m, talking normally does not ({r0:.4f}, {r:.4f})',r0<.0007 and r>.002);s0=await A.js(t);await asyncio.sleep(3);s1=await A.js(t);print(f'     voice upload while talking to one person: {(s1-s0)*8/3000:.0f} kbit/s',flush=True)
        n0=await B.js("pow(1900)");ck('walkie without a radio on the other side is silent',await far(90,0,2)<.0007)
        await far(90,1,2,jam=1);d=[await B._h(F[0]) for _ in range(40)];ck(f'interference breaks up the signal ({min(d):.4f} to {max(d):.4f})',max(d)>min(d)*2.2);ck('but the voice link itself stays connected',await A.js(conn)==2);cl=await far(90,1,2);ck(f'and it clears afterwards ({cl:.4f})',cl>.002)
        await far(2);await B.p.click('#talk button[aria-pressed=false]',force=True) if await B.js("!document.getElementById('talk').classList.contains('play')") else await B.js("[...document.querySelectorAll('#talk button[aria-pressed]')][0].click()");await asyncio.sleep(.8);ck('muting one person silences them',await B.hear(F[0])<.0007);await B.js("[...document.querySelectorAll('#talk button[aria-pressed=true]')].forEach(b=>b.click())");await asyncio.sleep(.8);ck('and unmuting brings them back',await B.hear(F[0])>.002)
        await A.js("SAY({t:'chat',s:'text still works'})");ck('chat works beside voice',await until(lambda:C.js("document.querySelector('#talk .log').textContent.includes('text still works')"),5))
        # reconnect: the socket drops, voice does not; then a whole page refresh
        await A.js("W.close()");await asyncio.sleep(1);ck('voice survives a dropped room connection',await B.hear(F[0])>.002);await A.js(f"({SHIM})(['{BASE}','{code}','P0'])");await A.js('T(1)');await asyncio.sleep(1.5);ck('and carries on after reconnecting',await B.hear(F[0])>.002)
        tok=await A.js('TOK');await A.p.goto(BASE+'/poster.jpg');await A.js(f'window.TOK="{tok}"');await A.p.add_script_tag(content=open(H+'/../web/comms.js').read());await A.js(f"({SHIM})(['{BASE}','{code}','P0'])");await A.p.click('#talk button.main');ck('after a page refresh the voice links are made again',await until(lambda:_eq(A,conn,2),20),await A.js("[...HL.st.people.values()].map(p=>[p.name,p.state])"))
        await A.pos({ids[B]:at(2),ids[C]:at(2)});await A.js('T(1)');await asyncio.sleep(1.5);ck('and are heard',await B.hear(F[0])>.002);await A.p.click('#talk button:has-text("Turn off voice")') if await A.js("!document.getElementById('talk').classList.contains('play')") else await A.js('HL.micOff()');await asyncio.sleep(1);ck('turning voice off really stops the microphone',await B.hear(F[0])<.0007 and await A.js('HL.st.mic===null'))
        ck('no page errors',not(A.err+B.err+C.err+X.err),(A.err+B.err+C.err+X.err)[:3])
        for v in(A,B,C,X): await v.b.close()
async def _eq(v,x,n): return await v.js(x)==n
if __name__=='__main__':
    srv=None if 'BASE' in os.environ else subprocess.Popen(['node',H+'/../dev/server.mjs','8791',H+'/../public'],env={**os.environ,'HL_TEST':'1'},stdout=subprocess.DEVNULL);time.sleep(1)
    try: asyncio.run(voice())
    finally:
        if srv: srv.kill()
    import browsers as g;print(f'RESULT {"FAIL" if g.bad else "PASS"}  {g.ok} passed, {g.bad} failed');sys.exit(bool(g.bad))
