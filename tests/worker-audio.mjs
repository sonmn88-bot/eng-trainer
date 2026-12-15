// 음원 잠금 Worker 검사: 가짜 로그인 토큰·가짜 R2로 서명·만료·사이트 확인을 점검
const mod = await import(new URL("../workers/audio/src/index.js", import.meta.url));
const W = mod.default;
const enc = s => new TextEncoder().encode(s);
const b64u = b => Buffer.from(b).toString('base64url');
const kp = await crypto.subtle.generateKey({ name:'RSASSA-PKCS1-v1_5', modulusLength:2048, publicExponent:new Uint8Array([1,0,1]), hash:'SHA-256' }, true, ['sign','verify']);
const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey); jwk.kid='k1'; jwk.alg='RS256'; jwk.use='sig';
async function makeTok(over={}) {
  const now=Math.floor(Date.now()/1000);
  const h=b64u(enc(JSON.stringify({alg:'RS256',kid:'k1'})));
  const c=b64u(enc(JSON.stringify(Object.assign({aud:'eng-trainer-65cac',iss:'https://securetoken.google.com/eng-trainer-65cac',sub:'U1',iat:now,exp:now+3600},over))));
  const sig=await crypto.subtle.sign('RSASSA-PKCS1-v1_5',kp.privateKey,enc(h+'.'+c));
  return h+'.'+c+'.'+b64u(new Uint8Array(sig));
}
const registered = new Set(['U1']);
globalThis.fetch = async (u) => {
  u=String(u);
  if (u.includes('jwk')) return new Response(JSON.stringify({keys:[jwk]}),{headers:{'Cache-Control':'max-age=100'}});
  const m=/\/(uids|admins)\/([^.]+)\.json/.exec(u);
  if (m) return new Response(JSON.stringify(m[1]==='uids' && registered.has(m[2]) ? {id:'s1'} : null));
  return new Response('?',{status:404});
};
const data = new Uint8Array(1000).map((_,i)=>i%256);
const AUDIO = {
  async get(key, opt) { if (key!=='2027-suneung/01.mp3') return null; let off=0,len=data.length;
    if (opt&&opt.range){ if(opt.range.suffix){off=data.length-opt.range.suffix;len=opt.range.suffix;} else {off=opt.range.offset; len=opt.range.length??data.length-off;} }
    return { size:data.length, httpEtag:'"x"', range: opt&&opt.range?{offset:off,length:len}:undefined, body:data.slice(off,off+len) }; },
  async head(key){ return key==='2027-suneung/01.mp3'?{size:data.length,httpEtag:'"x"'}:null; }
};
const env = { FIREBASE_PROJECT:'eng-trainer-65cac', FIREBASE_DB:'https://db', ALLOWED_ORIGINS:'https://sonmn88-bot.github.io', LINK_MINUTES:'15', SIGN_KEY:'test-secret', AUDIO };
const O='https://sonmn88-bot.github.io';
let pass=0, fail=0; const ok=(c,m)=>{ if(c)pass++; else {fail++; console.log('FAIL',m);} };
const call=(path,headers={})=>W.fetch(new Request('https://w.dev'+path,{headers}),env);
const tok=await makeTok();
let r=await call('/sign?set=2027-suneung',{Origin:O,Authorization:'Bearer '+tok}); ok(r.status===200,'sign ok '+r.status);
ok(r.headers.get('Access-Control-Allow-Origin')===O,'cors');
const j=await r.json();
ok((await call('/sign?set=2027-suneung',{Origin:'https://evil.com',Authorization:'Bearer '+tok})).status===403,'bad origin');
ok((await call('/sign?set=2027-suneung',{Origin:O})).status===401,'no token');
ok((await call('/sign?set=2027-suneung',{Origin:O,Authorization:'Bearer '+await makeTok({aud:'other'})})).status===401,'wrong project');
ok((await call('/sign?set=2027-suneung',{Origin:O,Authorization:'Bearer '+await makeTok({exp:1})})).status===401,'expired token');
ok((await call('/sign?set=2027-suneung',{Origin:O,Authorization:'Bearer '+await makeTok({sub:'STRANGER'})})).status===403,'unregistered account');
ok((await call('/sign?set=../x',{Origin:O,Authorization:'Bearer '+tok})).status===400,'bad set');
const path='/a/2027-suneung/01.mp3?'+j.query;
r=await call(path,{Referer:O+'/eng-trainer/listening.html'}); ok(r.status===200 && (await r.arrayBuffer()).byteLength===1000,'serve full');
r=await call(path,{Range:'bytes=100-199'}); ok(r.status===206 && r.headers.get('Content-Range')==='bytes 100-199/1000','range');
r=await call(path,{Range:'bytes=0-1'}); ok(r.status===206 && (await r.arrayBuffer()).byteLength===2,'ios probe range');
ok((await call(path,{Referer:'https://evil.com/x'})).status===403,'hotlink referer');
ok((await call('/a/2027-suneung/01.mp3?e='+j.expires+'&s=bad')).status===403,'bad sig');
ok((await call('/a/2027-09/01.mp3?'+j.query)).status===403,'sig bound to set');
ok((await call('/a/2027-suneung/01.mp3?e=100&s=x')).status===403,'expired link');
ok((await call('/a/2027-suneung/../x.mp3?'+j.query)).status===404,'traversal');
const pre=await W.fetch(new Request('https://w.dev/sign?set=2027-suneung',{method:'OPTIONS',headers:{Origin:O}}),env); ok(pre.status===204&&pre.headers.get('Access-Control-Allow-Headers')==='Authorization','preflight');
console.log('worker tests', pass, 'passed', fail, 'failed');
process.exit(fail?1:0);
