// Narrow, stateless JSON-RPC endpoint: no shell, arbitrary URLs or filesystem tools.
export const VERSIONS=['2025-11-25','2025-06-18','2025-03-26'];
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const idPattern=/^[A-Za-z0-9_-]{1,80}$/;
const schema={type:'object',additionalProperties:false};
export const tools=[
 {name:'shadow_status',description:'Actual relay contact and model configuration, not simulated telemetry.',inputSchema:{...schema,properties:{}}},
 {name:'shadow_ask',description:'Queue a text question to Bastilla Mitek. Poll shadow_result with the same requestId. No terminal or file access.',inputSchema:{...schema,properties:{requestId:{type:'string',pattern:idPattern.source},question:{type:'string',minLength:1,maxLength:2000}},required:['requestId','question']}},
 {name:'shadow_result',description:'Read the result of a submitted question.',inputSchema:{...schema,properties:{requestId:{type:'string',pattern:idPattern.source}},required:['requestId']}}
];
export const response=(data,status=200,headers={})=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...headers}});
export async function readJson(req,max=16384){
 if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')||'')) throw Error('CONTENT_TYPE');
 const reader=req.body?.getReader(); if(!reader) throw Error('BODY');
 let size=0; const chunks=[];
 try {for(;;){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>max){await reader.cancel();throw Error('BODY_LIMIT');}chunks.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(size);let offset=0;for(const c of chunks){bytes.set(c,offset);offset+=c.length;}
 return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
}
export function validId(id){return typeof id==='string'&&idPattern.test(id);}
export async function matches(req,token){
 if(typeof token!=='string'||token.length<32)return false;
 const a=req.headers.get('authorization')||'';if(a.length>512||!a.startsWith('Bearer '))return false;
 const enc=new TextEncoder();const [x,y]=await Promise.all([crypto.subtle.digest('SHA-256',enc.encode(a.slice(7))),crypto.subtle.digest('SHA-256',enc.encode(token))]);
 let d=0;for(let i=0;i<32;i++)d|=new Uint8Array(x)[i]^new Uint8Array(y)[i];return d===0;
}
export async function handleRpc(message,dispatch){
 const id=object(message)&&('id' in message)?message.id:null;
 const err=(code,msg)=>response({jsonrpc:'2.0',id,error:{code,message:msg}});
 const ok=result=>response({jsonrpc:'2.0',id,result});
 if(!object(message)||message.jsonrpc!=='2.0'||typeof message.method!=='string'||('id' in message&&typeof id!=='string'&&typeof id!=='number'))return err(-32600,'Invalid Request');
 if(!('id' in message))return response(null,202);
 switch(message.method){
 case 'initialize': return ok({protocolVersion:VERSIONS.includes(message.params?.protocolVersion)?message.params.protocolVersion:VERSIONS[0],capabilities:{tools:{},resources:{}},serverInfo:{name:'linux-shadow-final-mcp',version:'1.0.0'}});
 case 'ping':return ok({});
 case 'tools/list':return ok({tools});
 case 'resources/list':return ok({resources:[]});
 case 'resources/templates/list':return ok({resourceTemplates:[]});
 case 'tools/call':{
  const name=message.params?.name,args=message.params?.arguments??{};
  if(!object(args)||!tools.some(t=>t.name===name))return err(-32602,'Unknown tool or invalid arguments');
  const keys=Object.keys(args);
  if(name==='shadow_status'&&keys.length||name==='shadow_ask'&&(keys.length!==2||!validId(args.requestId)||typeof args.question!=='string'||!args.question.trim()||args.question.length>2000)||name==='shadow_result'&&(keys.length!==1||!validId(args.requestId)))return err(-32602,'Invalid arguments');
  try {const result=await dispatch(name,args);return ok({content:[{type:'text',text:JSON.stringify(result)}],isError:!!result.error});}
  catch{return ok({content:[{type:'text',text:'Relay unavailable'}],isError:true});}
 }
 default:return err(-32601,'Method not found');
 }
}
