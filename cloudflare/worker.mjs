import {DurableObject} from 'cloudflare:workers';
import {handleRpc,readJson,response,matches,validId,VERSIONS} from './protocol.mjs';
const MAX=64, TTL=24*3600000, LEASE=120000;
// One private owner queue, bound to this worker only. SQLite transactions are synchronous.
export class ShadowRelay extends DurableObject {
 constructor(ctx,env){super(ctx,env);this.sql=ctx.storage.sql;this.sql.exec('CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, question TEXT NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL, lease TEXT, expires INTEGER, result TEXT)');this.sql.exec('CREATE TABLE IF NOT EXISTS heartbeat (id INTEGER PRIMARY KEY, at INTEGER, ready INTEGER)');}
 clean(now){this.sql.exec('DELETE FROM jobs WHERE created < ?',now-TTL);this.sql.exec("UPDATE jobs SET state='error', result=?, question='' WHERE state='running' AND expires < ?",JSON.stringify({error:'RELAY_LEASE_EXPIRED'}),now);}
 status(){const now=Date.now();const [h]=this.sql.exec('SELECT at,ready FROM heartbeat WHERE id=1').toArray();return {worker:'linux-shadow-final-mcp',agentOnline:!!h&&now-h.at<95000,lastContact:h?new Date(h.at).toISOString():null,modelConfigured:!!h?.ready,physicalHostVerified:false};}
 ask(id,question){const now=Date.now();this.clean(now);const [row]=this.sql.exec('SELECT state,question FROM jobs WHERE id=?',id).toArray();if(row)return row.question&&row.question!==question?{error:'REQUEST_ID_CONFLICT'}:{requestId:id,state:row.state};const n=this.sql.exec('SELECT COUNT(*) AS n FROM jobs').one().n;if(n>=MAX)return {error:'RELAY_LIMIT'};const status=this.status();if(!status.agentOnline)return {error:'AGENT_OFFLINE'};if(!status.modelConfigured)return {error:'MODEL_NOT_CONFIGURED'};this.sql.exec("INSERT INTO jobs(id,question,state,created) VALUES (?,?,'queued',?)",id,question,now);return {requestId:id,state:'queued'};}
 result(id){this.clean(Date.now());const [r]=this.sql.exec('SELECT state,result FROM jobs WHERE id=?',id).toArray();return r?{requestId:id,state:r.state,...(r.result?JSON.parse(r.result):{})}:{error:'NOT_FOUND'};}
 claim(ready){const now=Date.now();this.clean(now);this.sql.exec('INSERT OR REPLACE INTO heartbeat(id,at,ready) VALUES (1,?,?)',now,ready?1:0);if(!ready)return null;const [r]=this.sql.exec("SELECT id,question FROM jobs WHERE state='queued' ORDER BY created LIMIT 1").toArray();if(!r)return null;const lease=crypto.randomUUID();this.sql.exec("UPDATE jobs SET state='running',lease=?,expires=? WHERE id=?",lease,now+LEASE,r.id);return {requestId:r.id,question:r.question,lease};}
 complete(id,lease,result){this.clean(Date.now());const [r]=this.sql.exec('SELECT state,lease FROM jobs WHERE id=?',id).toArray();if(!r||r.state!=='running'||r.lease!==lease)return {error:'INVALID_LEASE'};this.sql.exec('UPDATE jobs SET state=?,result=?,question=\'\',lease=NULL WHERE id=?',result.error?'error':'done',JSON.stringify(result),id);return {ok:true};}
}
export default {async fetch(req,env){
 const p=new URL(req.url); if(p.search)return response({error:'No query parameters'},400);
 if(p.pathname==='/health'&&req.method==='GET')return response({status:'ok',service:'linux-shadow-final-mcp',modelInference:false});
 if(req.headers.has('origin'))return response({error:'Browser origins not permitted'},403);
 const isAgent=p.pathname==='/relay/claim'||p.pathname==='/relay/complete';
 if(!isAgent&&p.pathname!=='/mcp')return response({error:'Not found'},404);
 const token=isAgent?env.SHADOW_RELAY_AGENT_TOKEN:env.SHADOW_MCP_TOKEN;
 if(!token||token.length<32||env.SHADOW_MCP_TOKEN===env.SHADOW_RELAY_AGENT_TOKEN)return response({error:'NOT_CONFIGURED'},503);
 if(!await matches(req,token))return response({error:'Unauthorized'},401,{'WWW-Authenticate':'Bearer'});
 if(req.method!=='POST')return response({error:'Method not allowed'},405,{Allow:'POST'});
 const version=req.headers.get('mcp-protocol-version');if(!isAgent&&version&&!VERSIONS.includes(version))return response({error:'Unsupported protocol version'},400);
 let b;try{b=await readJson(req,isAgent?65536:16384);}catch{return response({error:'Invalid or oversized JSON'},400);}
 const queue=env.RELAY.getByName('private-owner');
 if(p.pathname==='/mcp')return handleRpc(b,(n,a)=>n==='shadow_status'?queue.status():n==='shadow_ask'?queue.ask(a.requestId,a.question):queue.result(a.requestId));
 if(p.pathname==='/relay/claim')return response({job:await queue.claim(b?.ready===true)});
 if(!validId(b?.requestId)||typeof b.lease!=='string'||b.lease.length>80||!b.result||typeof b.result!=='object')return response({error:'Invalid result'},400);
 const r=b.result;
 const result=typeof r.error==='string'?{error:r.error.slice(0,100)}:typeof r.text==='string'&&typeof r.model==='string'?{text:r.text.slice(0,10000),model:r.model.slice(0,100),provider:'gemini'}:null;
 if(!result)return response({error:'Invalid result'},400);
 return response(await queue.complete(b.requestId,b.lease,result));
}};
