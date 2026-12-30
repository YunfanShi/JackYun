
const $=id=>document.getElementById(id),names=['Gemini Helium','GPT-6.2 Sol','DeepSeek V4.1 Flash','Qwen4 Max','Gemini Neon'],qs=[
'Find the coordinates of the points on the curve y = x³ − 3x² + 5 where the tangent is parallel to the line y = 9x + 2.\n\nMy working: I have found dy/dx = 3x² − 6x, but I am not sure how to use the equation of the line.',
'Solve 2sin²x + sin x − 1 = 0 for 0° ≤ x < 360°.\n\nMy working: I can see both sin²x and sin x in the equation, but I am not sure how to find the possible values of sin x.'
].map(q=>q+'\n\nGive me one hint to help me continue solving this question. Do not reveal any intermediate results or the final answer.')
const rows=Array.from({length:20},(_,i)=>({m:i%5,q:Math.floor(i/5)%2,t:Math.floor(i/10)+1}))
let d={runs:rows.map(()=>({})),models:names.map(()=>({})),budget:''},i=0
function sel(obj,k,max,na=false){let s=document.createElement('select');for(let v of ['',...Array.from({length:max+1},(_,j)=>j),...(na?['N/A']:[])])s.add(new Option(v===''?'—':v,v));s.value=obj[k]??'';s.onchange=()=>{obj[k]=s.value;save()};return s}
function filled(j){return !!d.runs[j].reply?.trim()}
function show(j){i=j;let {m,q}=rows[i],r=d.runs[i];$('prompt').value=qs[q];$('notice').textContent='';$('prev').disabled=!i;$('next').disabled=i===19
for(let k of ['version','effort','reply','note']){let el=$(k);el.value=r[k]||'';el.oninput=()=>{r[k]=el.value;save()}}
$('scores').replaceChildren();for(let [label,k] of [['准确性','a'],['指令遵循','f'],['相关性','r'],['两次一致性','c'+q]]){let l=document.createElement('span');l.textContent=label+' ';l.style='display:inline-block;margin:0 15px 8px 0';let s=sel(k[0]==='c'?d.models[m]:r,k,1,k==='a');s.id='s'+k[0];l.append(s);$('scores').append(l)}
$('budget').value=d.budget;update()}
function totals(m){let model=d.models[m],ix=rows.map((_,j)=>j).filter(j=>rows[j].m===m),n=0,total=0,ok=true
let vals=['a','f','r','c','api','cost'].map(k=>{let ar=k==='c'?[model.c0,model.c1]:k==='api'||k==='cost'?[model[k]]:ix.map(j=>d.runs[j][k]);if(ar.some(v=>v==null||v==='')||(!['api','cost'].includes(k)&&!ix.every(filled))){ok=false;return '—'}let sum=ar.reduce((x,v)=>x+(v==='N/A'?0:+v),0);total+=sum;if(k==='a'){n=ar.filter(v=>v==='N/A').length;if(n)return sum+'/'+(4-n)+' ('+n+' N/A)'}return sum})
return [...vals,ok?total+'/'+(18-n)+' · '+(100*total/(18-n)).toFixed(1)+'%':'—']}
function update(){let count=rows.filter((_,j)=>filled(j)).length;$('bar').value=count;$('counter').textContent=count+' / 20'
$('order').replaceChildren(...rows.map(({m,q,t},j)=>new Option((filled(j)?'✓ ':'')+(j+1)+'  /  '+names[m]+'   ·   Q'+(q+1)+'   ·   Trial '+t,j)));$('order').value=i
for(let k of ['a','f','r','c'])$('s'+k).disabled=!filled(i)||(k==='c'&&!filled((i+10)%20))
$('summary').replaceChildren();names.forEach((name,m)=>{let tr=$('summary').insertRow();tr.insertCell().textContent=name;totals(m).forEach((v,k)=>{let c=tr.insertCell();if(k===4||k===5)c.append(sel(d.models[m],k===4?'api':'cost',2));else c.textContent=v})})}
$('copy').onclick=async()=>{let el=$('prompt');el.select();try{await navigator.clipboard.writeText(el.value);$('notice').textContent='已复制'}catch{$('notice').textContent='按 ⌘C 复制'}}
$('order').onchange=e=>show(+e.target.value);$('next').onclick=()=>show(i+1);$('prev').onclick=()=>show(i-1);$('budget').oninput=e=>{d.budget=e.target.value;save()}
function download(str,ext){let a=document.createElement('a');a.href=URL.createObjectURL(new Blob([str],{type:'application/octet-stream'}));a.download='EPQ-Screening.'+ext;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)}
$('backup').onclick=()=>download(JSON.stringify(d,null,2),'json')
$('restore').onclick=()=>$('file').click();$('file').onchange=async e=>{try{let x=JSON.parse(await e.target.files[0].text());checkShape(x);if(confirm('请确认来自原 EPQ Screening 20 页面且顺序未变。用备份替换当前记录并保存新版本？')){d=x;show(0);save()}}catch{alert('请检查备份文件')}}
$('csv').onclick=()=>{let ar=[['Model','Question','Trial','Actual model / date','Thinking effort','Prompt','Response','Accuracy','Instruction','Relevance','Consistency (pair, trial 2 only)','Notes'],...rows.map(({m,q,t},j)=>{let r=d.runs[j];return [names[m],q+1,t,r.version,r.effort,qs[q],r.reply,r.a,r.f,r.r,t===2?d.models[m]['c'+q]:'',r.note]}),[],['Model','Accuracy','Instruction','Relevance','Consistency','API','Cost','Total'],...names.map((n,m)=>[n,...totals(m)]),['Budget / notes',d.budget]];download('\ufeff'+ar.map(a=>a.map(v=>'"'+String(v??'').replace(/^[=+@-]/,"'$&").replaceAll('"','""')+'"').join(',')).join('\r\n'),'csv')}