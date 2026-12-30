// Uses JackYun Sandbox SDK postMessage bridge inside iframe, with same-origin fetch fallback.
const url='/__desktop/v1/epq/screening'
function requestViaHost(payload){
 return new Promise((resolve,reject)=>{
  const requestId='epq-'+Date.now()+'-'+Math.random().toString(36).slice(2,9)
  const timer=setTimeout(()=>{window.removeEventListener('message',onMsg);reject(Error('timeout'))},10000)
  function onMsg(event){
   const m=event.data
   if(!m||m.type!=='jackyun-sdk-res'||m.requestId!==requestId)return
   clearTimeout(timer);window.removeEventListener('message',onMsg)
   if(!m.ok)return reject(Error(String(m.error||'bridge_error')))
   const x=m.result
   if(!x||!Number.isSafeInteger(x.revision))return reject(Error('invalid revision'))
   resolve(x)
  }
  window.addEventListener('message',onMsg)
  window.parent.postMessage({type:'jackyun-sdk-req',requestId,channel:'epq',body:payload?{method:'PUT',payload}:{method:'GET'}},'*')
 })
}
async function request(payload){
 try{
  const r=await fetch(url,{method:payload?'PUT':'GET',cache:'no-store',credentials:'same-origin',headers:payload?{'Content-Type':'application/json'}:undefined,body:payload?JSON.stringify(payload):undefined,signal:AbortSignal.timeout(10000)})
  if(!r.ok)throw Error(String(r.status))
  const x=await r.json()
  if(!Number.isSafeInteger(x.revision))throw Error('invalid revision')
  return x
 }catch(directErr){
  if(typeof window!=='undefined'&&window.parent&&window.parent!==window&&typeof window.parent.postMessage==='function'){
   return requestViaHost(payload)
  }
  throw directErr
 }
}
let revision=0,pending=false,writing=false,blocked=false,timer
function save(){
 update();pending=true
 if(blocked)return
 $('status').textContent='未保存';clearTimeout(timer);timer=setTimeout(flush,500)
}
async function flush(){
 if(blocked||writing||!pending)return
 writing=true;pending=false
 try{
  const x=await request({revision,data:d})
  if(x.revision!==revision+1)throw Error('revision')
  revision=x.revision
  $('status').textContent=pending?'未保存':'已写入数据库 · v'+revision
 }catch(e){
  pending=blocked=true
  $('status').textContent=(e.message==='409'?'版本冲突':'写入失败')+'，已暂停写入。请备份 JSON，重新打开后核对。'
 }finally{writing=false;if(pending&&!blocked)flush()}
}
window.addEventListener('beforeunload',e=>{if(pending||writing){e.preventDefault();e.returnValue=''}})
document.addEventListener('visibilitychange',()=>{if(document.hidden)flush()})
async function init(){
 try{
  const x=await request()
  if(x.revision>0){checkShape(x.data);d=x.data}
  revision=x.revision
  show(Math.max(0,rows.findIndex((_,j)=>!filled(j))))
  $('status').textContent='数据库已连接 · v'+revision
  $('app').inert=false
 }catch(err){
  const el=document.getElementById('loading')
  if(el){
   el.hidden=false
   el.innerHTML='未连接 JackYun 数据库（'+(err&&err.message?String(err.message):'未知错误')+'）。 <button type="button" id="epqRetryBtn" style="margin-left:10px;padding:4px 12px;font-size:12px">重试连接</button>'
   const btn=document.getElementById('epqRetryBtn')
   if(btn)btn.onclick=()=>{el.textContent='正在重连本地数据库…';init()}
  }
  return
 }
 $('loading').hidden=true
}
function checkShape(x){
 if(!x||typeof x.budget!=='string'||!Array.isArray(x.models)||!Array.isArray(x.runs)||x.runs.length!==20||x.models.length!==5||Object.keys(x).some(k=>!['budget','runs','models'].includes(k))||new Blob([JSON.stringify(x)]).size>1048576)throw Error()
 for(const [list,keys] of [[x.models,['c0','c1','api','cost']],[x.runs,['version','reply','note','effort','a','f','r']]]){
  for(const r of list){
   if(!r||typeof r!=='object'||Array.isArray(r))throw Error()
   for(const [k,v] of Object.entries(r)){
    if(!keys.includes(k)||typeof v!=='string')throw Error()
    if(['a','f','r','c0','c1','api','cost'].includes(k)&&!['','0','1'].includes(v)&&!(v==='N/A'&&k==='a')&&!(v==='2'&&['api','cost'].includes(k)))throw Error()
   }
  }
 }
}
init()
