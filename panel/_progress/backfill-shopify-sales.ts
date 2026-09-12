import fs from 'node:fs';
for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
  if (!match) continue;
  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  process.env[match[1]] = value;
}
const { execute } = await import('@/lib/db');
const { syncShopifyStore } = await import('@/lib/shopify-sales-sync');
const row = (await execute("SELECT id,shop_domain,access_token,granted_scopes FROM shopify_stores WHERE active=1 AND granted_scopes LIKE '%read_all_orders%' ORDER BY id LIMIT 1")).rows[0];
if (!row) throw new Error('No active Shopify store has read_all_orders');
const results=[];
for(let i=0;i<12;i++){
  const result=await syncShopifyStore(row as never);
  results.push(result);
  if(!result.hasMore || result.state==='error' || result.state==='rate_limited' || result.state==='reconnect_required') break;
}
console.log(JSON.stringify(results,null,2));
