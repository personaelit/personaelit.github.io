/* Guitar Kit mini tools: a floating mini tuner and mini clarity scope for every page in this folder.
   Load with <script src="mini-tools.js" defer></script>. It docks at the bottom right, or, with
   data-host="<selector>", at the top right of that (positioned) element.
   Lives in a shadow root, so page styles and widget styles cannot touch each other. */
{
/* ---------- one microphone for page and widget ----------
   iOS Safari can mute the first capture when a page asks for the microphone a second time, so a new
   audio request gets a clone of a stream that is already live. Each clone is stopped on its own. */
const md=navigator.mediaDevices;
if(md&&md.getUserMedia){const native=md.getUserMedia.bind(md),held=new Set();
 md.getUserMedia=async c=>{if(!c||c.video||!c.audio)return native(c);
  let s=null;for(const h of held){const t=h.getAudioTracks()[0];if(!t||t.readyState!=='live')held.delete(h);else if(!t.muted&&!s)s=h.clone()}
  s=s||await native(c);held.add(s);return s}}

/* ---------- analysis: copied from clarity-scope.html, keep the two in step so scores agree ---------- */
const NOTES=['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B'];
const Q=[['',[0,4,7],1],['m',[0,3,7],1],['7',[0,4,7,10],.97],['maj7',[0,4,7,11],.96],['m7',[0,3,7,10],.96],['sus2',[0,2,7],.93],['sus4',[0,5,7],.93],['dim',[0,3,6],.9],['5',[0,7],.9]];
const QM=Object.fromEntries(Q.map(q=>[q[0],q[1]]));
const clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));

/** Radix-2 FFT with a Hann window; returns a function mapping samples to magnitudes. @param {number} n power of two */
function makeFFT(n){const lv=Math.log2(n),rev=new Uint32Array(n);for(let i=0;i<n;i++){let r=0,x=i;for(let j=0;j<lv;j++){r=(r<<1)|(x&1);x>>=1}rev[i]=r}
 const co=new Float64Array(n/2),si=new Float64Array(n/2);for(let i=0;i<n/2;i++){co[i]=Math.cos(2*Math.PI*i/n);si[i]=Math.sin(2*Math.PI*i/n)}
 const win=new Float32Array(n);for(let i=0;i<n;i++)win[i]=.5-.5*Math.cos(2*Math.PI*i/(n-1));
 const re=new Float64Array(n),im=new Float64Array(n),mag=new Float32Array(n/2);
 return x=>{for(let i=0;i<n;i++){re[rev[i]]=(x[i]||0)*win[i];im[rev[i]]=0}
  for(let size=2;size<=n;size<<=1){const h=size>>1,st=n/size;for(let i=0;i<n;i+=size){for(let j=0,k=0;j<h;j++,k+=st){const a=i+j,b=a+h,tr=re[b]*co[k]+im[b]*si[k],ti=im[b]*co[k]-re[b]*si[k];re[b]=re[a]-tr;im[b]=im[a]-ti;re[a]+=tr;im[a]+=ti}}}
  for(let i=0;i<n/2;i++)mag[i]=Math.hypot(re[i],im[i]);return mag}}

/** YIN pitch detector. Returns {f, ap} where ap is the aperiodicity (0 = perfectly periodic), or null. @param {Float32Array} b @param {number} sr */
function pitchOf(b,sr){let x=b,n=b.length;
 if(sr>32000){n=b.length>>1;x=new Float32Array(n);for(let i=0;i<n;i++)x[i]=(b[2*i]+b[2*i+1])/2;sr/=2}
 const maxT=Math.min(Math.floor(sr/60),n>>1),minT=Math.max(2,Math.floor(sr/1400)),W=n-maxT;
 const d=new Float32Array(maxT+2);
 for(let tau=1;tau<=maxT+1;tau++){let s=0;for(let i=0;i<W;i++){const v=x[i]-x[i+tau];s+=v*v}d[tau]=s}
 let run=0;d[0]=1;for(let tau=1;tau<=maxT+1;tau++){run+=d[tau];d[tau]=run?d[tau]*tau/run:1}
 let T=-1;for(let tau=minT;tau<maxT;tau++){if(d[tau]<.15){while(tau+1<maxT&&d[tau+1]<d[tau])tau++;T=tau;break}}
 if(T<0){let best=1;for(let tau=minT;tau<maxT;tau++)if(d[tau]<best){best=d[tau];T=tau}if(best>.5)return null}
 const a=d[T-1],c=d[T],e=d[T+1],den=2*(2*c-e-a),p=den?T+(e-a)/den:T;
 return{f:sr/p,ap:c}}

/** A-weighting (power) per FFT bin, so noise where the ear is most sensitive counts most. Cached. */
let awCache=null;
function aWeights(n,df){if(awCache&&awCache.n===n&&awCache.df===df)return awCache.w;const w=new Float32Array(n);
 const ra=f=>{const f2=f*f;return 148693636*f2*f2/((f2+424.36)*Math.sqrt((f2+11599.29)*(f2+544496.41))*(f2+148693636))},r1=ra(1000);
 for(let i=0;i<n;i++){const v=ra(i*df)/r1;w[i]=v*v}awCache={n,df,w};return w}
/**
 * One analysis frame: chroma for chord naming, plus the raw ingredients of clarity.
 * hnr: ear-weighted tone over noise (buzz, scrape, hiss), 70 Hz–5 kHz, in dB.
 * funds: peaks that are fundamentals (not overtones of a lower peak), with their cents off equal temperament.
 * @param {Float32Array} x samples @param {number} sr @param {Function} fft @param {number} a4 
 */
function analyze(x,sr,fft,a4){const N=x.length;let e=0;const tl=Math.min(N,4096);for(let i=N-tl;i<N;i++)e+=x[i]*x[i];const rms=Math.sqrt(e/tl);
 const mag=fft(x),df=sr/N,lo=Math.max(2,Math.ceil(70/df)),hiC=Math.min(mag.length-3,Math.floor(1400/df)),hi=Math.min(mag.length-3,Math.floor(5000/df));
 const aw=aWeights(mag.length,df);let mx=0,mxA=0,E=0;for(let i=lo;i<=hi;i++){const m=mag[i];E+=m*m*aw[i];if(m>mxA)mxA=m;if(i<=hiC&&m>mx)mx=m}
 const c=new Float32Array(12),b=new Float32Array(12);if(!mx)return{rms,c:null,b,purity:0,hnr:0,funds:[]};
 const pk=[];for(let i=lo;i<=hi;i++){const m=mag[i];if(m<mxA*.015||m<mag[i-1]||m<=mag[i+1])continue;
  const a=mag[i-1],z=mag[i+1],dd=a-2*m+z,p=dd?.5*(a-z)/dd:0,f=(i+p)*df;let pe=0;for(let k=i-2;k<=i+2;k++)pe+=mag[k]*mag[k];
  const midi=12*Math.log2(f/a4)+69,rn=Math.round(midi);pk.push({f,m,e:pe,midi,rn,dev:Math.abs(midi-rn),pc:((rn%12)+12)%12,harm:false})}
 for(const p of pk)for(const r of pk){if(r.f>=p.f*.95)break;if(r.m<mxA*.04)continue;const h=p.f/r.f,k=Math.round(h);
  if(k>=2&&k<=16&&Math.abs(1200*Math.log2(h/k))<12+k*1.5){p.harm=true;break}}
 /* chroma for naming: peaks under 1.4 kHz, overtones that fake other notes are damped */
 let tot=0,bass=null;
 for(const q of pk){if(q.f>1400||q.m<mx*.05)continue;let w=Math.sqrt(q.m/mx);
  for(const r of pk){if(r.f>=q.f)break;if(r.m<q.m*.3||r.f>1400)continue;const h=q.f/r.f;if([3,5,6].some(k=>Math.abs(h-k)<k*.02)){w*=.35;break}}
  if(q.dev>.42)continue;w*=(1-q.dev)*(q.f<350?1:Math.sqrt(350/q.f));c[q.pc]+=w;tot+=w;
  if(!bass&&q.f<300&&q.m>mx*.15)bass=q.pc+1}
 if(bass)b[bass-1]=1;
 const funds=pk.filter(p=>!p.harm&&p.dev<.45&&p.f<1500&&p.m>=mxA*.08).map(p=>({f:p.f,m:p.m,pc:p.pc,midi:p.rn,cents:(p.midi-p.rn)*100}));
 /* tone: the noise floor is read from the valleys between partials (30th percentile per band; for noise that is ~0.36 of the mean),
    then ear-weighted tonal energy over noise energy gives a harmonics-to-noise ratio in dB */
 let Nn=0;for(let b0=lo;b0<=hi;){const b1=Math.min(hi,Math.max(b0+11,Math.round(b0*1.26)));const v=[];let wsum=0;for(let i=b0;i<=b1;i++){v.push(mag[i]*mag[i]);wsum+=aw[i]}
  v.sort((p,q)=>p-q);Nn+=v[Math.floor(v.length*.3)]/.357*wsum;b0=b1+1}
 Nn=Math.min(Nn,E);const hnr=10*Math.log10((E-Nn+E*1e-4)/(Nn+E*1e-6));
 return{rms,c:tot?c:null,b,purity:E?(E-Nn)/E:0,hnr,funds}}

/** Best chord for a smoothed chroma vector. @param {Float32Array} s @param {Float32Array} sb */
function identify(s,sb){let n=0;for(const v of s)n+=v*v;n=Math.sqrt(n)||1;let bp=-1,bm=.25;for(let i=0;i<12;i++)if(sb[i]>bm){bm=sb[i];bp=i}
 let best={score:-1};for(let r=0;r<12;r++)for(const[q,iv,pr]of Q){let d=0;for(const i of iv)d+=s[(r+i)%12];const sc=d/(n*Math.sqrt(iv.length))*pr+(bp===r?.04:0);if(sc>best.score)best={root:r,q,score:sc,name:NOTES[r]+q}}
 return best}

/** Tuning score from fundamentals: for a chord, how tightly the strings agree; for one note, how close it is to pitch. */
function tuningOf(funds){if(!funds.length)return null;let W=0,mu=0;for(const p of funds){W+=p.m;mu+=p.m*p.cents}mu/=W;
 if(funds.length===1)return{score:clamp(1-(Math.abs(mu)-3)/27),spread:Math.abs(mu),mean:mu,single:true};
 let v=0;for(const p of funds)v+=p.m*(p.cents-mu)**2;const sd=Math.sqrt(v/W);
 return{score:clamp(1-(sd-3)/19),spread:sd,mean:mu,single:false}}

/* ---------- settings shared with the full tools ---------- */
const stored=k=>{try{return JSON.parse(localStorage.getItem(k)||'{}')||{}}catch(e){return{}}};
let a4=440,gate=-48;
function readSettings(){a4=+stored('gt-tuner-v1').a4||440;const s=stored('clarityscope').sens;gate=-30-(typeof s==='number'?s:.5)*36}
const word=c=>c>=.85?'Crystal clear':c>=.7?'Clear':c>=.55?'A little muddy':c>=.4?'Muddy':'Unclear';
const hueOf=c=>8+165*Math.pow(clamp(c),1.3);
const median=a=>[...a].sort((p,q)=>p-q)[a.length>>1];

/* ---------- state and analysis tick (same steps and constants as the full scope) ---------- */
const TICK=60,IN_TUNE=5;
let ctx=null,an=null,buf=null,fft=null,mic=null,timer=0,raf=0,open=false,session=0;
const fresh=()=>({sound:false,quietMs:0,level:0,s:new Float32Array(12),sb:new Float32Array(12),chord:null,cand:null,candMs:0,
 P:null,T:null,Sus:null,ring:null,clar:null,period:0,db:[],onsetT:-1,pitches:[],tune:null,tuneT:0});
let st=fresh();

function mix(){const parts=[[st.P,.5],[st.T,.35],[st.Sus,.15]].filter(x=>x[0]!=null);if(!parts.length)return;
 let W=0,C=0,mn=1;for(const[v,w]of parts){C+=v*w;W+=w;mn=Math.min(mn,v)}st.clar=.5*C/W+.5*mn}

/** Mini tuner: median of the last few single-note pitches. @param {{f:number,ap:number}|null} p @param {number} now */
function tuneTick(p,now){if(!p||p.ap>.2)return;
 if(st.pitches.length&&Math.abs(12*Math.log2(p.f/median(st.pitches)))>.6)st.pitches=[];
 st.pitches.push(p.f);if(st.pitches.length>5)st.pitches.shift();if(st.pitches.length<3)return;
 const midi=69+12*Math.log2(median(st.pitches)/a4),n=Math.round(midi);st.tune={n,cents:(midi-n)*100};st.tuneT=now}

function tick(){an.getFloatTimeDomainData(buf);const sr=ctx.sampleRate,now=performance.now()/1000;
 const fr=analyze(buf,sr,fft,a4),db=20*Math.log10(fr.rms+1e-9);st.level=clamp((db-gate)/30);
 st.db.push({t:now,db});while(st.db.length&&st.db[0].t<now-3)st.db.shift();
 const recent=st.db.filter(p=>p.t>now-.15&&p.t<now),mn=recent.length?Math.min(...recent.map(p=>p.db)):-200;
 if(db>gate&&(db-mn>8||!st.sound)){st.onsetT=now;st.Sus=null;st.ring=null}
 if(db<gate||!fr.c){st.quietMs+=TICK;for(let i=0;i<12;i++){st.s[i]*=.7;st.sb[i]*=.7}
  if(st.sound&&st.ring==null&&st.onsetT>0&&now-st.onsetT<1.5&&st.clar!=null){const pk=Math.max(...st.db.filter(q=>q.t>=st.onsetT).map(q=>q.db));
   st.ring=Math.min(12,30/Math.max(2.5,(pk-db)/Math.max(.06,now-st.onsetT)));st.Sus=clamp((st.ring-.5)/3.5);mix()}
  if(st.quietMs>350){st.sound=false;st.pitches=[]}render(now);return}
 st.quietMs=0;st.sound=true;
 let m=0;for(const v of fr.c)m=Math.max(m,v);for(let i=0;i<12;i++){st.s[i]=.55*st.s[i]+.45*fr.c[i]/m;st.sb[i]=.7*st.sb[i]+.3*fr.b[i]}
 const sm=Math.max(...st.s),second=[...st.s].sort((a,b)=>b-a)[1]/(sm||1);
 const p=pitchOf(buf.subarray(buf.length-4096),sr),g=identify(st.s,st.sb),single=second<.3||(!!p&&p.ap<.15&&second<.45);
 const label=single?'note':g.score>=.72?g.name:null;
 if(label){if(st.cand!==label){st.cand=label;st.candMs=0}st.candMs+=TICK;
  if(st.candMs>=180||!st.chord)st.chord=single?NOTES[st.s.indexOf(sm)]:g.name}
 let nf=null;if(single&&p&&p.ap<.3)nf=p.f;else{const low=fr.funds.filter(q=>q.f<450).sort((a,b)=>a.f-b.f)[0];if(low)nf=low.f;else if(p&&p.ap<.3)nf=p.f}
 if(nf)st.period=sr/nf;
 let pur=clamp((fr.hnr-8)/18);if(single&&p)pur=.7*pur+.3*clamp(1-(p.ap-.03)/.3);st.P=st.P==null?pur:.8*st.P+.2*pur;
 const mi=nf?12*Math.log2(nf/a4)+69:0,tu=tuningOf(single&&nf?[{m:1,cents:(mi-Math.round(mi))*100}]:fr.funds);
 if(tu)st.T=st.T==null?tu.score:.8*st.T+.2*tu.score;
 if(st.onsetT>0&&now-st.onsetT>.3){const pts=st.db.filter(q=>q.t>st.onsetT+.25&&q.db>gate);
  if(pts.length>=6&&pts[pts.length-1].t-pts[0].t>.3){let mt=0,mb=0;for(const q of pts){mt+=q.t;mb+=q.db}mt/=pts.length;mb/=pts.length;
   let nu=0,de=0;for(const q of pts){nu+=(q.t-mt)*(q.db-mb);de+=(q.t-mt)**2}
   st.ring=Math.min(12,30/Math.max(2.5,de?-nu/de:0));const sc=clamp((st.ring-.5)/3.5);st.Sus=st.Sus==null?sc:.75*st.Sus+.25*sc}}
 mix();tuneTick(single?p:null,now);render(now)}

/* ---------- markup ---------- */
const hostSel=document.currentScript&&document.currentScript.dataset.host,hostEl=hostSel&&document.querySelector(hostSel);
const root=document.createElement('div');root.id='kit-mini';if(hostEl)root.dataset.docked='';
const sh=root.attachShadow({mode:'open'});
sh.innerHTML=`<style>
:host{all:initial;position:fixed;z-index:999;right:max(12px,env(safe-area-inset-right,0px));bottom:max(12px,env(safe-area-inset-bottom,0px));display:flex;flex-direction:column;align-items:flex-end;gap:8px;color-scheme:dark;color:#f6ece0;font:14px/1.3 Barlow,system-ui,sans-serif;pointer-events:none}
:host([data-docked]){position:absolute;z-index:3;top:10px;bottom:auto;flex-direction:column-reverse}
@media print{:host{display:none}}
*{box-sizing:border-box;min-width:0}
[hidden]{display:none!important}
:focus-visible{outline:3px solid #2be0c0;outline-offset:2px}
#toggle,.panel{pointer-events:auto;background:#2a1812;border:1px solid #ffffff40;box-shadow:0 4px 16px #0006}
#toggle{display:inline-flex;align-items:center;gap:8px;min-width:44px;min-height:44px;padding:0 16px;border-radius:999px;color:inherit;font:600 15px Barlow,system-ui,sans-serif;cursor:pointer;touch-action:manipulation}
#toggle:hover{border-color:#f6ece0}
#toggle svg{width:22px;height:22px;flex:none}
@media(max-width:560px){:host([data-docked]) #toggle{padding:0 10px}:host([data-docked]) #toggle span{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}}
.panel{width:min(320px,calc(100vw - 24px));border-radius:16px;padding:10px 12px 12px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:12px}
section{display:flex;flex-direction:column;align-items:center;text-align:center;gap:4px}
section+section{border-left:1px solid #ffffff22;padding-left:12px}
a{color:#d9c6b3;font-weight:600;text-decoration:none;min-height:32px;display:inline-flex;align-items:center}
a:hover{color:#f6ece0;text-decoration:underline}
.face{height:96px;width:100%;position:relative;display:grid;place-items:center}
#note,#chord{font-family:"Barlow Condensed",Barlow,system-ui,sans-serif;font-weight:700;line-height:1;white-space:nowrap}
#note{font-size:60px}#note small{font-size:.4em;color:#d9c6b3}
#chord{font-size:28px;position:relative}#chord.long{font-size:20px}
canvas{position:absolute;inset:0;margin:auto;width:96px;height:96px}
.cents{position:absolute;left:0;right:0;bottom:2px;height:10px;border-radius:5px;background:#ffffff1a}
.cents::before{content:"";position:absolute;left:45%;width:10%;height:100%;background:#2be0c066}
.cents i{position:absolute;top:-3px;left:50%;width:4px;height:16px;margin-left:-2px;border-radius:2px;background:#ff7a45;transition:left .12s}
.ok .cents i{background:#2be0c0}
#tuner .face{padding-bottom:18px}
.out{font-size:13px;white-space:nowrap;font-weight:600;min-height:1.3em;font-variant-numeric:tabular-nums}
.idle .face,.idle .out{opacity:.5}
#msg{margin:8px 0 0;font-size:14px;color:#ffb394}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media (prefers-reduced-motion:reduce){.cents i{transition:none}}
</style>
<div class="panel" id="panel" role="region" aria-label="Mini tuner and clarity scope" hidden>
 <div class="two">
  <section id="tuner" class="idle"><a href="guitar-tuner.html" aria-label="Open the full tuner">Tuner ›</a>
   <div class="face"><div id="note">–</div><div class="cents" aria-hidden="true"><i id="pin"></i></div></div><div class="out" id="tuneOut">Pluck a string</div></section>
  <section id="scope" class="idle"><a href="clarity-scope.html" aria-label="Open the full clarity scope">Clarity ›</a>
   <div class="face"><canvas width="192" height="192" aria-hidden="true"></canvas><div id="chord">–</div></div><div class="out" id="clarOut">Let it ring</div></section>
 </div>
 <p id="msg" role="status" hidden></p><p class="sr" id="live" aria-live="polite"></p>
</div>
<button id="toggle" type="button" aria-expanded="false" aria-controls="panel"><svg viewBox="0 0 24 24" fill="none" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="#ffffff33" stroke-width="3"/><path d="M12 3a9 9 0 1 1-8.6 11.6" stroke="#9d8cff" stroke-width="3"/><path d="M12 15l2.5-7" stroke="#2be0c0" stroke-width="2.5"/></svg><span id="label">Tuner + clarity</span></button>`;
const $=id=>sh.getElementById(id);
(hostEl||document.body).appendChild(root);
/* leave room to scroll the end of the page clear of the button */
if(!hostEl)document.body.style.paddingBottom='calc(72px + env(safe-area-inset-bottom,0px))';

/* ---------- drawing ---------- */
const setText=(id,t)=>{const el=$(id);if(el.textContent!==t)el.textContent=t};
let lastLive='',lastLiveT=0;
function render(now){const t=st.tune;
 $('tuner').classList.toggle('idle',!t||now-st.tuneT>.4);$('scope').classList.toggle('idle',!st.sound);
 let said='';
 if(t){const c=Math.round(t.cents),ok=Math.abs(t.cents)<=IN_TUNE;
  const html=`${NOTES[((t.n%12)+12)%12]}<small>${Math.floor(t.n/12)-1}</small>`;if($('note').innerHTML!==html)$('note').innerHTML=html;
  $('pin').style.left=50+clamp(t.cents,-50,50)+'%';$('tuner').classList.toggle('ok',ok);
  setText('tuneOut',ok?'In tune':`${Math.abs(c)}¢ ${c<0?'flat':'sharp'}`);
  if(now-st.tuneT<.4)said=`${$('note').textContent}, ${ok?'in tune':`${Math.abs(c)} cents ${c<0?'flat':'sharp'}`}. `}
 if(st.chord){setText('chord',st.chord);$('chord').classList.toggle('long',st.chord.length>3)}
 if(st.clar!=null){const pc=Math.round(st.clar*100);setText('clarOut',`${pc}% ${word(st.clar)}`);$('clarOut').style.color=`hsl(${hueOf(st.clar)} 80% 68%)`;
  if(st.chord)said+=`${st.chord}, ${pc} percent, ${word(st.clar)}`}
 if(st.sound&&said&&said!==lastLive&&now-lastLiveT>3){$('live').textContent=said;lastLive=said;lastLiveT=now}}

const g2=sh.querySelector('canvas').getContext('2d'),still=matchMedia('(prefers-reduced-motion: reduce)');
let shown=0;
/** Clarity ring with the live waveform wrapped inside it, as in the full scope. */
function draw(){raf=requestAnimationFrame(draw);const C=96,R=84,c=g2;c.clearRect(0,0,192,192);
 shown+=((st.clar||0)-shown)*(still.matches?1:.12);
 c.lineCap='round';c.lineWidth=10;c.strokeStyle='#ffffff1c';c.beginPath();c.arc(C,C,R,0,Math.PI*2);c.stroke();
 if(st.clar!=null){c.strokeStyle=`hsl(${hueOf(shown)},80%,${st.sound?60:42}%)`;c.beginPath();c.arc(C,C,R,-Math.PI/2,-Math.PI/2+Math.PI*2*clamp(shown,.002,1));c.stroke()}
 if(still.matches||!st.sound||st.level<.02)return;
 const P=st.period>8?st.period:400,L=Math.min(buf.length-2,Math.round(P*clamp(Math.round(4800/P),3,10)));
 let s0=buf.length-L-1;const lim=Math.max(1,s0-Math.round(P)-2);while(s0>lim&&!(buf[s0-1]<0&&buf[s0]>=0))s0--;
 let pk=1e-6;for(let i=0;i<L;i++)pk=Math.max(pk,Math.abs(buf[s0+i]));
 const step=Math.max(1,Math.floor(L/360)),amp=9*Math.min(1,st.level*1.6);c.beginPath();
 for(let i=0;i<L;i+=step){const a=i/L*Math.PI*2-Math.PI/2,r=66+buf[s0+i]/pk*amp;c.lineTo(C+Math.cos(a)*r,C+Math.sin(a)*r)}
 c.closePath();c.lineWidth=2.5;c.strokeStyle=`rgba(157,140,255,${.3+.6*st.level})`;c.stroke()}

/* ---------- microphone ---------- */
function say(t){$('msg').textContent=t;$('msg').hidden=!t}
function resetView(){st=fresh();shown=0;lastLive='';setText('note','–');setText('chord','–');$('chord').classList.remove('long');
 setText('tuneOut','Pluck a string');setText('clarOut','Let it ring');$('clarOut').style.color='';$('pin').style.left='50%';
 $('tuner').className=$('scope').className='idle'}
async function start(){const me=++session;readSettings();resetView();say('');let stream=null;
 try{
  /* iOS Safari: create and resume the AudioContext inside the tap, before any await */
  ctx=new (window.AudioContext||window.webkitAudioContext)();const resumed=ctx.resume();
  stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:false,noiseSuppression:false,autoGainControl:false}});
  await resumed}
 catch(e){if(me===session){stop();say('The microphone is blocked here. Allow it in the browser, then open this again.')}else if(stream)stream.getTracks().forEach(t=>t.stop());return}
 /* closed again while the permission prompt was up */
 if(me!==session){stream.getTracks().forEach(t=>t.stop());return}
 an=ctx.createAnalyser();an.fftSize=8192;an.smoothingTimeConstant=0;buf=new Float32Array(an.fftSize);fft=fft||makeFFT(an.fftSize);
 const src=ctx.createMediaStreamSource(stream);src.connect(an);mic={stream,src};
 stream.getAudioTracks()[0].addEventListener('ended',()=>{if(me===session){stop();say('The microphone was disconnected. Close and open this to try again.')}});
 run()}
function run(){pause();if(!mic||document.hidden)return;timer=setInterval(tick,TICK);raf=requestAnimationFrame(draw)}
function pause(){clearInterval(timer);cancelAnimationFrame(raf)}
function stop(){session++;pause();if(mic){mic.src.disconnect();mic.stream.getTracks().forEach(t=>t.stop());mic=null}
 if(ctx){ctx.close();ctx=null}an=null}
function setOpen(v){open=v;$('panel').hidden=!v;$('toggle').setAttribute('aria-expanded',v);setText('label',v?'Close':'Tuner + clarity');v?start():stop()}

/* ---------- events ---------- */
$('toggle').addEventListener('click',()=>setOpen(!open));
/* pages use Space and Enter as shortcuts: keep the widget's own key presses from reaching them */
for(const type of['keydown','keyup'])root.addEventListener(type,e=>{if(e.key===' '||e.key==='Enter')e.stopPropagation();
 if(type==='keydown'&&e.key==='Escape'&&open){e.stopPropagation();setOpen(false);$('toggle').focus()}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&ctx)ctx.resume();run()});
addEventListener('pagehide',()=>{if(open)setOpen(false)});
}
