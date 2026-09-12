import fs from 'node:fs';
import { createClient } from '@libsql/client';

const env = {};
for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
  if (!m) continue;
  let v = m[2].trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
  env[m[1]] = v;
}
const db = createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });
const wanted = ['cj_api_key','cj_email','cj_password','zendrop_api_key','zendrop_api_base'];
const res = await db.execute({sql:`SELECT key,value FROM settings WHERE key IN (${wanted.map(()=>'?').join(',')})`,args:wanted});
const s=Object.fromEntries(res.rows.map(r=>[String(r.key),String(r.value??'')]));
const queries = [
  'flying bird cat toy',
  'rotary cheese vegetable grater',
  'electric food chopper',
  'dog carrier backpack',
  'electric spinning dish brush',
  'garlic ginger press mincer',
  'long handle floor scrubber brush',
  'micro pressure cooker',
  'meatball maker spoon',
  'japanese deep fryer pot',
  'fruit vegetable washing machine',
  'egg spinner',
  'electric serum comb',
  'portable pet water bottle',
  'portable heat sealing bag clip',
  'automatic pet water fountain',
];
const STOP=new Set(['the','and','for','with','portable','electric','automatic','machine','maker']);
const toks=x=>new Set(x.toLowerCase().replace(/[^a-z0-9 ]/g,' ').split(/\s+/).filter(w=>w.length>2&&!STOP.has(w)));
const rank=(q,rows)=>{const qt=toks(q);return rows.map(r=>{const title=String(r.productNameEn??r.title??r.name??'');const tt=toks(title);const shared=[...qt].filter(x=>tt.has(x)).length;return {...r,_title:title,_shared:shared,_coverage:qt.size?shared/qt.size:0}}).sort((a,b)=>b._shared-a._shared||b._coverage-a._coverage)};
let cjToken='';
if(s.cj_api_key|| (s.cj_email&&s.cj_password)){
 const auth=await fetch('https://developers.cjdropshipping.com/api2.0/v1/authentication/getAccessToken',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(s.cj_api_key?{apiKey:s.cj_api_key}:{email:s.cj_email,password:s.cj_password})});
 if(auth.ok){const j=await auth.json();cjToken=j?.data?.accessToken||'';}
}
const out=[];
for(const q of queries){
 const row={query:q,cj:[],zendrop:[]};
 if(cjToken){const u=new URL('https://developers.cjdropshipping.com/api2.0/v1/product/list');u.searchParams.set('productName',q);u.searchParams.set('pageNum','1');u.searchParams.set('pageSize','20');const r=await fetch(u,{headers:{'CJ-Access-Token':cjToken}});if(r.ok){const j=await r.json();const ranked=rank(q,j?.data?.list||[]).slice(0,3);row.cj=ranked.map(x=>({id:x.pid,title:x._title,price:Number(x.sellPrice)||null,image:x.productImage||null,shared:x._shared,coverage:x._coverage,url:`https://cjdropshipping.com/product/${x.pid}.html`}));}}
 if(s.zendrop_api_key){try{const u=new URL((s.zendrop_api_base||'https://api.zendrop.com/v1').replace(/\/$/,'')+'/catalog');u.searchParams.set('query',q);u.searchParams.set('limit','20');u.searchParams.set('page','1');const r=await fetch(u,{headers:{Authorization:`Bearer ${s.zendrop_api_key}`,Accept:'application/json'}});if(r.ok&&(r.headers.get('content-type')||'').includes('json')){const j=await r.json();const ranked=rank(q,j?.data??j?.products??j?.items??[]).slice(0,3);row.zendrop=ranked.map(x=>({id:x.id,title:x._title,price:Number(x.price??x.variants?.[0]?.price)||null,image:x.images?.[0]?.src??x.images?.[0]?.url??x.image??null,shared:x._shared,coverage:x._coverage,url:`https://app.zendrop.com/products/${x.id}`}));}}catch{}}
 out.push(row); console.log(q, 'CJ',row.cj[0]?.title||'-','Zendrop',row.zendrop[0]?.title||'-');
 await new Promise(r=>setTimeout(r,1200));
}
fs.writeFileSync('_progress/tiktok-supplier-results.json',JSON.stringify(out,null,2));
