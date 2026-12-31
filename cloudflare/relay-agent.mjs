// Outbound-only host relay. No public Linux inbound port, no execution of prompts.
const DEFAULT_URL='https://linux-shadow-final-mcp.bastilla-u6930438163.workers.dev';
export function startShadowRelay(env=process.env,fetcher=fetch){
 if(env.SHADOW_MCP_RELAY_ENABLED!=='true')return {enabled:false};
 const base=env.SHADOW_MCP_RELAY_URL||DEFAULT_URL;
 const token=env.SHADOW_RELAY_AGENT_TOKEN||'';
 if(base!==DEFAULT_URL||token.length<32){console.warn('[shadow-mcp] relay disabled: configure exact Worker URL and secret');return {enabled:false};}
 const model=env.SHADOW_MCP_GEMINI_MODEL||'gemini-3.5-flash-lite';
 const key=env.GEMINI_API_KEY||'';
 const modelValid=/^[a-zA-Z0-9._-]{1,100}$/.test(model);
 let running=false,stopped=false;
 async function post(route,body){const r=await fetcher(base+route,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('RELAY_HTTP_'+r.status);return r.json();}
 async function answer(question){
  if(!key||!modelValid)return {error:'MODEL_NOT_CONFIGURED'};
  try{const r=await fetcher('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent',{method:'POST',redirect:'error',headers:{'x-goog-api-key':key,'Content-Type':'application/json'},body:JSON.stringify({systemInstruction:{parts:[{text:'You are Bastilla Mitek, text-only interface of Linux Shadow Final. No external tools, terminal, files or live physical telemetry are available. Answer honestly; never claim an operation was executed.'}]},contents:[{role:'user',parts:[{text:question}]}],generationConfig:{maxOutputTokens:2048}}),signal:AbortSignal.timeout(45000)});if(!r.ok)return {error:'MODEL_HTTP_'+r.status};const b=await r.json();const text=b.candidates?.[0]?.content?.parts?.filter(p=>!p.thought&&typeof p.text==='string').map(p=>p.text).join('\n').trim();return text?{text:text.slice(0,10000),model:b.modelVersion||model}:{error:'MODEL_EMPTY_RESULT'};}catch{return {error:'MODEL_UNAVAILABLE'};}
 }
 async function tick(){if(running||stopped)return;running=true;try{const {job}=await post('/relay/claim',{ready:!!key&&modelValid});if(job&&typeof job.question==='string'&&job.question.length<=2000){const result=await answer(job.question);await post('/relay/complete',{requestId:job.requestId,lease:job.lease,result});}}catch{console.warn('[shadow-mcp] relay not reachable');}finally{running=false;}}
 const timer=setInterval(()=>void tick(),30000);timer.unref?.();void tick();return {enabled:true,stop(){stopped=true;clearInterval(timer);},tick};
}
