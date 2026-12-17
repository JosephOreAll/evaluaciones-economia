'use strict';
const $=id=>document.getElementById(id);
const panes=['loginPanel','instructionsPanel','examPanel','donePanel'];
const cfg=window.EXAM_CONFIG||{};
const apiURL=(cfg.supabaseUrl||'').includes('REEMPLAZAR')?'':(cfg.supabaseUrl||'').replace(/\/$/,'')+'/functions/v1/quick-action';
let examInfo=null,accessCode='',sessionToken='',attemptId='',armed=false,busy=false;
let currentPosition=0,deadlineAt=0,clock=null,returning=false;
const eventQueueKey='ex_events_pending_v2';
function show(id){panes.forEach(p=>$(p).classList.toggle('hidden',p!==id))}
function notify(id,message,type='error'){$(id).className='notice '+type;$(id).textContent=message}
function dismiss(id){$(id).className='notice hidden'}
function token(){const bytes=new Uint8Array(32);crypto.getRandomValues(bytes);return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('')}
async function call(action,args={},keepalive=false){
 if(!apiURL)throw new Error('El docente aún no ha configurado la conexión a Supabase.');
 const ctrl=new AbortController(),t=setTimeout(()=>ctrl.abort(),16000);
 try{
  const res=await fetch(apiURL,{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({action,...args}),cache:'no-store',keepalive,signal:ctrl.signal});
  const response=await res.json();
  if(!res.ok||response.error)throw new Error(response.error||'Error al comunicarse con el servidor.');
  return response;
 }finally{clearTimeout(t)}
}
function newEventId(){
 if(typeof crypto.randomUUID==='function')return crypto.randomUUID();
 const b=new Uint8Array(16);crypto.getRandomValues(b);b[6]=(b[6]&15)|64;b[8]=(b[8]&63)|128;
 const h=Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');
 return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20);
}
function storageEvents(){try{return JSON.parse(localStorage.getItem(eventQueueKey)||'[]')}catch{return []}}
function storeEvents(rows){try{localStorage.setItem(eventQueueKey,JSON.stringify(rows.slice(-120)))}catch{}}
function logEvent(tipo,detalle=''){
 if(!armed||!attemptId)return;
 const payload={action:'evento',intento_id:attemptId,token:sessionToken,tipo,
   evento_id:newEventId(),posicion_cliente:currentPosition,detalle:detalle+' | cliente='+new Date().toISOString()};
 let saved=storageEvents();saved.push(payload);storeEvents(saved);
 // Un beacon y una solicitud keepalive pueden salir de la pestana. El UUID deduplica en SQL.
 const body=JSON.stringify(payload);
 if(navigator.sendBeacon){try{navigator.sendBeacon(apiURL,new Blob([body],{type:'text/plain;charset=UTF-8'}))}catch{}}
 // En pagina visible, el flush quita eventos confirmados de la cola local.
 if(document.visibilityState==='visible')flushEvents().catch(()=>{});
 else fetch(apiURL,{method:'POST',headers:{'Content-Type':'text/plain;charset=UTF-8'},body,keepalive:true}).catch(()=>{});
}
let sendingEvents=false;
async function flushEvents(){
 if(sendingEvents||!apiURL)return;
 sendingEvents=true;
 try{
  const queue=storageEvents(),remain=[];
  for(const item of queue){
   // Un intento antiguo puede tener sesion rotada: descartar eventos no verificables, sin inventar pruebas.
   if(item.intento_id!==attemptId||item.token!==sessionToken)continue;
   try{await call('evento',item)}catch{remain.push(item)}
  }
  const newer=storageEvents().filter(it=>!queue.some(old=>old.evento_id===it.evento_id));
  storeEvents([...remain,...newer]);
 }finally{sendingEvents=false}
}
function stopClock(){if(clock)clearInterval(clock);clock=null}
function finish(state){
 if(!armed&&$('donePanel').classList.contains('hidden')===false)return;
 armed=false;stopClock();
 if(document.fullscreenElement)document.exitFullscreen().catch(()=>{});
 $('doneTitle').textContent=state==='enviado'?'Evaluación enviada':'Evaluación finalizada';
 const messages={enviado:'Sus respuestas fueron enviadas y registradas. La calificación será comunicada por el docente.',
  tiempo_agotado:'Se agotó el tiempo de la última pregunta. El sistema conservó todas las respuestas enviadas dentro de su plazo.',
  cerrado_docente:'El docente cerró esta evaluación. Consulte con él para cualquier aclaración.'};
 $('doneText').textContent=messages[state]||'El intento ha concluido.';
 show('donePanel');
}
async function loadQuestion(){
 if(!armed)return;
 const q=await call('pregunta',{intento_id:attemptId,token:sessionToken});
 if(q.estado!=='activo'){finish(q.estado);return}
 currentPosition=q.posicion;
 $('questionCount').textContent=`Pregunta ${q.posicion} de ${q.total||examInfo.total}`;
 $('allottedSeconds').textContent=`Tiempo asignado: ${q.segundos||75} segundos`;
 $('questionText').textContent=q.enunciado;
 $('progressFill').style.width=(100*q.posicion/(q.total||examInfo.total))+'%';
 $('nextBtn').textContent=currentPosition===examInfo.total?'Guardar y entregar':'Guardar y continuar';
 const opts=$('options');opts.replaceChildren();
 (q.opciones||[]).forEach((answer,i)=>{
  const lab=document.createElement('label');lab.className='option';
  const input=document.createElement('input');input.name='choice';input.type='radio';input.value=i;
  const text=document.createElement('span');text.textContent='ABCD'[i]+'.  '+answer;
  lab.append(input,text);opts.append(lab);input.addEventListener('change',()=>{$('nextBtn').disabled=false});
 });
 $('nextBtn').disabled=true;$('skipBtn').disabled=false;dismiss('examMsg');$('retryQuestion').classList.add('hidden');
 const remaining=Math.max(0,Date.parse(q.vence_at)-Date.parse(q.servidor_at));
 deadlineAt=performance.now()+remaining;stopClock();
 const tick=()=>{
  if(!armed)return;
  const sec=Math.max(0,Math.ceil((deadlineAt-performance.now())/1000));
  $('timer').textContent=`${String(Math.floor(sec/60)).padStart(2,'0')}:${String(sec%60).padStart(2,'0')}`;
  $('timer').classList.toggle('soon',sec<=15);
  if(sec<=0){stopClock();notify('examMsg','Tiempo agotado para esta pregunta. Se está cargando la siguiente.','warning');
    advance(null,true).catch(()=>{})}
 };
 tick();clock=setInterval(tick,220);
}
async function advance(answer,expired=false){
 if(!armed||busy)return;
 busy=true;stopClock();$('nextBtn').disabled=true;$('skipBtn').disabled=true;
 try{
  const pendientes=storageEvents().filter(e=>e.intento_id===attemptId&&e.token===sessionToken).slice(0,25);
  const out=await call('responder',{intento_id:attemptId,token:sessionToken,posicion:currentPosition,opcion:answer,eventos_pendientes:pendientes});
  if(out.estado!=='activo'){finish(out.estado);return}
  busy=false;await loadQuestion();
 }catch(e){
  busy=false;
  if(armed){notify('examMsg','No se pudo guardar o continuar: '+e.message+'. El tiempo del examen continúa corriendo.','error');
   $('retryQuestion').classList.remove('hidden');
   if(!expired){$('nextBtn').disabled=false;$('skipBtn').disabled=false}}
 }
}
$('loginForm').addEventListener('submit',async e=>{
 e.preventDefault();dismiss('loginMsg');$('loginButton').disabled=true;
 try{
  accessCode=$('accessCode').value.trim().toUpperCase();
  examInfo=await call('identificar',{codigo:accessCode});
  if(examInfo.estado_previo&&examInfo.estado_previo!=='activo')
   throw new Error('Esta evaluación ya concluyó. Consulte al docente.');
  $('courseEyebrow').textContent=examInfo.curso;$('examCourse').textContent=examInfo.curso;
  $('hello').textContent='Hola, '+examInfo.nombre;
  $('fullName').textContent=examInfo.nombre_completo;
  $('totalText').textContent=examInfo.total;
  $('secondsMin').textContent=examInfo.segundos_min;
  $('secondsMax').textContent=examInfo.segundos_max;
  $('understood').checked=false;$('startBtn').disabled=true;
  $('startBtn').textContent=examInfo.estado_previo==='activo'?'Reanudar evaluación':'Comenzar evaluación';
  $('resumeNotice').classList.toggle('hidden',examInfo.estado_previo!=='activo');
  show('instructionsPanel');
 }catch(err){notify('loginMsg',err.message)}finally{$('loginButton').disabled=false}
});
$('understood').addEventListener('change',()=>{$('startBtn').disabled=!$('understood').checked});
$('backBtn').addEventListener('click',()=>{show('loginPanel');dismiss('startMsg')});
$('startBtn').addEventListener('click',async()=>{
 $('startBtn').disabled=true;dismiss('startMsg');
 try{
  if(!document.fullscreenEnabled||!document.documentElement.requestFullscreen)
   throw new Error('Para iniciar, abra la página en Chrome o Edge de escritorio, que admiten pantalla completa.');
  await document.documentElement.requestFullscreen();
  if(!document.fullscreenElement)throw new Error('No fue posible entrar en pantalla completa.');
  sessionToken=token();
  const out=await call('iniciar',{codigo:accessCode,token:sessionToken});
  if(out.estado&&out.estado!=='activo'){finish(out.estado);return}
  attemptId=out.intento_id;armed=true;show('examPanel');
  if(out.reanudacion)logEvent('pagina_reabierta','Reanudación desde el código del estudiante');
  await loadQuestion();flushEvents().catch(()=>{});
 }catch(err){notify('startMsg',err.message);if(!armed&&document.fullscreenElement)document.exitFullscreen().catch(()=>{})}
 finally{$('startBtn').disabled=false}
});
$('nextBtn').addEventListener('click',()=>{
 const selected=document.querySelector('input[name="choice"]:checked');
 if(selected)advance(Number(selected.value));
});
$('skipBtn').addEventListener('click',()=>advance(null));
$('retryQuestion').addEventListener('click',async()=>{
 if(!armed)return;
 try{busy=false;await loadQuestion()}catch(err){notify('examMsg',err.message)}
});

// La vigilancia registra hechos de navegación. NO cierra ni invalida el intento.
document.addEventListener('visibilitychange',()=>{
 if(!armed)return;
 if(document.visibilityState==='hidden')logEvent('pestana_oculta','La pestaña perdió visibilidad');
 else{
  logEvent('pestana_visible','El alumno regresó a la pestaña');
  if(!returning){returning=true;loadQuestion().catch(err=>notify('examMsg',err.message))
   .finally(()=>{returning=false;flushEvents().catch(()=>{})})}
 }
});
document.addEventListener('fullscreenchange',()=>{
 if(!armed)return;
 if(!document.fullscreenElement){
  logEvent('fullscreen_salida','El modo de pantalla completa terminó');
  $('fullscreenNotice').classList.remove('hidden');
 }else{
  logEvent('fullscreen_entrada','Se restauró la pantalla completa');
  $('fullscreenNotice').classList.add('hidden');
 }
});
window.addEventListener('pagehide',()=>{
 if(armed)logEvent('pagina_cerrada','El navegador cerró, recargó o dejó la página');
});
$('restoreFullscreen').addEventListener('click',async()=>{
 try{await document.documentElement.requestFullscreen()}catch(err){notify('examMsg','No se pudo restaurar la pantalla completa: '+err.message,'warning')}
});
if(!window.isSecureContext)notify('loginMsg','Esta evaluación debe abrirse por HTTPS.','warning');
