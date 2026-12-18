'use strict';
const $=id=>document.getElementById(id);
const config=window.EXAM_CONFIG||{};
const url=(config.supabaseUrl||'').replace(/\/$/,'');
const api=url+'/functions/v1/quick-action';
let client=null,session=null,course='MON',state=null;
const names={MON:'Teoría y Política Monetaria',POL:'Políticas Públicas'};
const statusName={activo:'En curso',enviado:'Enviado normalmente',tiempo_agotado:'Tiempo agotado',cerrado_docente:'Cerrado por el docente'};
const eventName={inicio:'Comenzó evaluación',avance:'Avanzó de pregunta',tiempo_pregunta:'Tiempo vencido en pregunta',
 pestana_oculta:'Salió de la pestaña',pestana_visible:'Regresó a la pestaña',
 fullscreen_salida:'Salió de pantalla completa',fullscreen_entrada:'Regresó a pantalla completa',
 pagina_cerrada:'Cerró o recargó la página',pagina_reabierta:'Regresó a la página',
 reanudacion:'Reanudó el intento',conexion_inestable:'Conexión inestable',
 conexion_restaurada:'Conexión restablecida',finalizacion:'Finalizó evaluación'};
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function message(t,kind='error'){$('panelMsg').className='notice '+kind;$('panelMsg').textContent=t}
function fmt(t){return t?new Date(t).toLocaleString('es-PE',{timeZone:'America/Lima',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}):'—'}
function duration(start,end){return start&&end?Math.round((Date.parse(end)-Date.parse(start))/1000)+' s':'—'}
async function invoke(action,params={}){
 if(!session?.access_token)throw new Error('Inicie sesión como docente.');
 const r=await fetch(api,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+session.access_token},
  body:JSON.stringify({action,...params}),cache:'no-store'});
 const j=await r.json();if(!r.ok||j.error)throw new Error(j.error||'Error de conexión.');return j;
}
function studentList(){return (state?.estudiantes||[]).filter(s=>s.curso===course&&($('includeTests').checked||!s.es_prueba)).sort((a,b)=>a.nombre.localeCompare(b.nombre,'es'))}
function studentAttempts(s){return (state?.intentos||[]).filter(a=>a.estudiante_id===s.id)
 .sort((a,b)=>b.generacion-a.generacion||Date.parse(b.iniciado_at)-Date.parse(a.iniciado_at))}
function lastAttempt(s){return studentAttempts(s)[0]||null}
function eventsFor(id){return (state?.eventos||[]).filter(e=>e.intento_id===id).sort((a,b)=>Date.parse(a.creado_at)-Date.parse(b.creado_at))}
function incidentStats(id){
 const e=eventsFor(id);
 const tab=e.filter(x=>x.tipo==='pestana_oculta'),full=e.filter(x=>x.tipo==='fullscreen_salida');
 const others=e.filter(x=>x.tipo==='pagina_cerrada');
 const latest=[...tab,...full,...others].sort((a,b)=>Date.parse(b.creado_at)-Date.parse(a.creado_at))[0];
 return {tab:tab.length,full:full.length,other:others.length,latest};
}
function render(){
 if(!state)return;
 document.querySelectorAll('[data-course]').forEach(b=>b.classList.toggle('active',b.dataset.course===course));
 $('courseTitle').textContent=names[course];
 const conf=state.cursos.find(c=>c.id===course);
 $('courseStatus').textContent=conf?.activo?'Habilitado para los estudiantes del curso.':'Cerrado para alumnos reales; las cuentas PRUEBA siguen disponibles.';
 $('courseToggle').textContent=conf?.activo?'Deshabilitar examen':'Habilitar examen';
 $('courseToggle').classList.toggle('danger',Boolean(conf?.activo));
 const students=studentList(),a=students.map(s=>lastAttempt(s)).filter(Boolean);
 const incidents=a.filter(x=>{const i=incidentStats(x.id);return i.tab+i.full+i.other>0}).length;
 $('stats').innerHTML=[['Estudiantes',students.length],['En evaluación',a.filter(x=>x.estado==='activo').length],
  ['Finalizados',a.filter(x=>x.estado!=='activo').length],['Con salidas registradas',incidents]]
  .map(([label,n])=>`<div class="kpi"><div class="number">${n}</div><div class="lbl">${label}</div></div>`).join('');
 $('studentsBody').innerHTML=students.map((s,k)=>{
  const x=lastAttempt(s),i=x?incidentStats(x.id):{tab:0,full:0,other:0,latest:null};
  const label=x?statusName[x.estado]||x.estado:'No iniciado';
  return `<tr><td>${k+1}</td><td><strong>${esc(s.nombre)}</strong><div class="muted small">${esc(s.codigo_universitario)}${s.es_prueba?' · PRUEBA':''}</div></td>
   <td><span class="badge">${esc(label)}</span></td><td>${fmt(x?.iniciado_at)}</td><td>${fmt(x?.finalizado_at)}</td>
   <td>${x?.posicion||'—'}</td><td>${i.tab}</td><td>${i.full}</td>
   <td>${i.latest?'P'+i.latest.posicion+' · '+fmt(i.latest.creado_at):'—'}</td>
   <td>${x?.nota==null?'—':Number(x.nota).toFixed(2)}</td><td>${x?.nota_penalizada==null?'—':Number(x.nota_penalizada).toFixed(2)}</td><td>${x?.preguntas_penalizadas??'—'}</td>
   <td><div class="stack">
     ${x?`<button data-act="detalle" data-id="${esc(x.id)}" class="subtle-button">Respuestas y actividad</button>`:''}
     <button data-act="contingencia" data-id="${esc(s.id)}" class="subtle-button">Contingencia</button>
     <button data-act="reintento" data-id="${esc(s.id)}" class="subtle-button">${s.es_prueba?'Reiniciar PRUEBA':'Autorizar reintento'}</button>
   </div></td></tr>`;
 }).join('');
 $('detailPanel').classList.add('hidden');
}
async function refresh(){try{state=await invoke('admin_resumen');render();$('panelMsg').classList.add('hidden')}catch(e){message(e.message)}}
$('authForm').addEventListener('submit',async event=>{
 event.preventDefault();$('authBtn').disabled=true;
 try{
  if(!window.supabase)throw new Error('No cargó Supabase Auth. Revise Internet.');
  if(!url||url.includes('REEMPLAZAR')||!config.publishableKey||config.publishableKey.includes('REEMPLAZAR'))
    throw new Error('Debe configurar public/config.js con su proyecto de Supabase.');
  client=window.supabase.createClient(url,config.publishableKey,{auth:{persistSession:true,autoRefreshToken:true}});
  const {data,error}=await client.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});
  if(error)throw error;
  session=data.session;$('authPanel').classList.add('hidden');$('dashboard').classList.remove('hidden');
  await refresh();
 }catch(e){$('authMsg').className='notice error';$('authMsg').textContent=e.message}
 finally{$('authBtn').disabled=false}
});
$('logoutBtn').addEventListener('click',async()=>{if(client)await client.auth.signOut();session=null;state=null;
 $('dashboard').classList.add('hidden');$('authPanel').classList.remove('hidden')});
document.querySelectorAll('[data-course]').forEach(b=>b.addEventListener('click',()=>{course=b.dataset.course;render()}));
$('includeTests').addEventListener('change',render);
$('refreshBtn').addEventListener('click',refresh);
$('courseToggle').addEventListener('click',async()=>{
 const active=Boolean(state?.cursos.find(c=>c.id===course)?.activo);
 if(!confirm((active?'Deshabilitar':'Habilitar')+' el examen de '+names[course]+'?'))return;
try{await invoke('admin_toggle_curso',{curso:course,activo:!active});await refresh();message('Estado actualizado.','ok')}catch(e){message(e.message)}
});
$('studentsBody').addEventListener('click',async event=>{
 const b=event.target.closest('button[data-act]');if(!b)return;
 try{
  if(b.dataset.act==='detalle'){
   const r=await invoke('admin_detalle',{intento_id:b.dataset.id});const qs=Object.fromEntries(r.preguntas.map(q=>[q.id,q]));
   $('detailTitle').textContent='Respuestas y registro de actividad';
   $('detailBody').innerHTML=r.items.map(it=>{
    const q=qs[it.pregunta_id];if(!q)return '';
    const marked=it.respuesta_original===null?'(sin respuesta)':q.opciones[it.respuesta_original];
    const correct=q.opciones[q.correcta],inc=eventsFor(b.dataset.id).some(ev=>ev.posicion===it.posicion&&['pestana_oculta','fullscreen_salida','pagina_cerrada'].includes(ev.tipo));
    const kind=it.respuesta_original===null?'Sin responder':it.respuesta_original===q.correcta?'Correcta':'Incorrecta';
    return `<tr><td>${it.posicion}</td><td>${esc(q.enunciado)}</td><td>${esc(marked)}</td><td>${esc(correct)}</td><td>${esc(kind)}</td><td>${inc?'Sí':'No'}</td><td>${fmt(it.respondido_at)}</td></tr>`;
   }).join('');
   $('eventsBody').innerHTML=r.eventos.map(e=>`<tr><td>${fmt(e.creado_at)}</td><td>${esc(eventName[e.tipo]||e.tipo)}</td><td>${e.posicion}</td><td>${esc(e.detalle||'')}</td></tr>`).join('');
   $('detailPanel').classList.remove('hidden');$('detailPanel').scrollIntoView({behavior:'smooth'});return;
  }
  const s=state.estudiantes.find(x=>x.id===b.dataset.id);if(!s)throw new Error('Estudiante inexistente.');
  if(b.dataset.act==='contingencia'){
   if(!confirm('Activar el código de contingencia de '+s.nombre+'? Se deshabilitará el principal. No concede otro intento.'))return;
   const r=await invoke('admin_contingencia',{estudiante_id:s.id,habilitado:true});message(r.nota,'ok');return;
  }
  if(b.dataset.act==='reintento'){
   const reason=s.es_prueba?'Prueba docente: nuevo ensayo':prompt('Motivo de la autorización para '+s.nombre+' (mínimo 8 caracteres):');
   if(!reason)return;
   if(!confirm(s.es_prueba?'Restablecer la cuenta PRUEBA y conservar su historial?':'Autorizar un NUEVO intento? Se habilitará el código de contingencia.'))return;
   const r=await invoke('admin_reintento',{estudiante_id:s.id,motivo:reason});await refresh();message(r.nota,'ok');return;
  }
 }catch(e){message(e.message)}
});
$('closeDetail').addEventListener('click',()=>{$('detailPanel').classList.add('hidden')});
function makeRows(v){
 const students=v.estudiantes.filter(s=>s.curso===course&&($('includeTests').checked||!s.es_prueba));
 const studentMap=Object.fromEntries(students.map(x=>[x.id,x]));
 const attempts=v.intentos.filter(x=>studentMap[x.estudiante_id]);
 const attemptMap=Object.fromEntries(attempts.map(x=>[x.id,x]));
 const questions=Object.fromEntries(v.preguntas.map(x=>[x.id,x]));
 const events=(v.eventos||[]).filter(x=>attemptMap[x.intento_id]);
 const eByAttempt={};for(const e of events)(eByAttempt[e.intento_id]??=[]).push(e);
 const result=[];
 for(const s of students){
  const list=attempts.filter(a=>a.estudiante_id===s.id).sort((a,b)=>a.generacion-b.generacion);
  if(!list.length){result.push({'Código universitario':s.codigo_universitario,'Estudiante':s.nombre,'Intento':'',
   'Estado':'No iniciado','Comenzó (Perú)':'','Terminó (Perú)':'','Duración':'',
   'Correctas':'','Incorrectas':'','No respondidas':'','Nota /20':'','Nota con penalidades /20':'','Preguntas penalizadas':'',
   'Salidas pestaña':'','Salidas pantalla completa':'','Cierres/recargas página':'',
   'Última salida (Perú)':'','Pregunta al salir':'','Motivo de finalización':''});continue}
  for(const a of list){
   const inc=eByAttempt[a.id]||[],tabs=inc.filter(e=>e.tipo==='pestana_oculta'),
   full=inc.filter(e=>e.tipo==='fullscreen_salida'),away=inc.filter(e=>e.tipo==='pagina_cerrada');
   const last=[...tabs,...full,...away].sort((x,y)=>Date.parse(y.creado_at)-Date.parse(x.creado_at))[0];
   result.push({'Código universitario':s.codigo_universitario,'Estudiante':s.nombre,'Intento':a.generacion,
    'Estado':statusName[a.estado]||a.estado,'Comenzó (Perú)':fmt(a.iniciado_at),'Terminó (Perú)':fmt(a.finalizado_at),
    'Duración':duration(a.iniciado_at,a.finalizado_at),'Correctas':a.correctas??'',
    'Incorrectas':a.respondidas==null?'':a.respondidas-(a.correctas||0),
    'No respondidas':a.respondidas==null?'':20-a.respondidas,'Nota /20':a.nota??'',
    'Nota con penalidades /20':a.nota_penalizada??'','Preguntas penalizadas':a.preguntas_penalizadas??'',
    'Salidas pestaña':tabs.length,'Salidas pantalla completa':full.length,'Cierres/recargas página':away.length,
    'Última salida (Perú)':fmt(last?.creado_at),'Pregunta al salir':last?.posicion||'',
    'Motivo de finalización':a.motivo||''});
  }
 }
 const detail=v.items.filter(i=>attemptMap[i.intento_id]).sort((a,b)=>a.posicion-b.posicion).map(i=>{
  const a=attemptMap[i.intento_id],s=studentMap[a.estudiante_id],q=questions[i.pregunta_id];if(!q)return null;
  return {'Estudiante':s.nombre,'Código universitario':s.codigo_universitario,'Intento':a.generacion,
   'Pregunta':i.posicion,'Tema':q.tema,'Enunciado':q.enunciado,
   'Respuesta marcada':i.respuesta_original===null?'(no respondida)':q.opciones[i.respuesta_original],
   'Respuesta correcta':q.opciones[q.correcta],
   'Resultado':i.respuesta_original===null?'No respondida':i.respuesta_original===q.correcta?'Correcta':'Incorrecta',
   'Penalizada por salida':(eByAttempt[i.intento_id]||[]).some(e=>e.posicion===i.posicion&&['pestana_oculta','fullscreen_salida','pagina_cerrada'].includes(e.tipo))?'Sí':'No',
   'Tiempo asignado (s)':i.segundos_asignados,
   'Abierta (Perú)':fmt(i.abierto_at),'Respondida (Perú)':fmt(i.respondido_at)};
 }).filter(Boolean);
 const eventRows=events.sort((a,b)=>Date.parse(a.creado_at)-Date.parse(b.creado_at)).map(e=>{
  const at=attemptMap[e.intento_id],s=studentMap[at.estudiante_id];return {'Estudiante':s.nombre,'Código universitario':s.codigo_universitario,
   'Intento':at.generacion,'Hora del evento (Perú)':fmt(e.creado_at),'Evento':eventName[e.tipo]||e.tipo,
   'Pregunta abierta':e.posicion,'Detalle técnico':e.detalle||''};
 });
 return {result,detail,eventRows};
}
function addSheet(wb,name,rows,widths){
 const ws=window.XLSX.utils.json_to_sheet(rows.length?rows:[{Sin_registros:'No hay registros'}]);
 const head=window.XLSX.utils.decode_range(ws['!ref']);
 for(let c=0;c<=head.e.c;c++){
  const cell=ws[window.XLSX.utils.encode_cell({r:0,c})];
  if(cell)cell.s={font:{name:'Arial',sz:11,bold:true,color:{rgb:'FFFFFF'}},
   fill:{patternType:'solid',fgColor:{rgb:'141414'}},
   alignment:{vertical:'center',horizontal:'left',wrapText:true}};
 }
 ws['!cols']=widths.map(w=>({wch:w}));ws['!rows']=[{hpt:33}];
 ws['!autofilter']={ref:ws['!ref']};
 window.XLSX.utils.book_append_sheet(wb,ws,name);
}
$('exportBtn').addEventListener('click',async()=>{
 $('exportBtn').disabled=true;
 try{
  if(!window.XLSX)throw new Error('No cargó el módulo de Excel.');
  const all=await invoke('admin_exportar'),r=makeRows(all);
  const wb=window.XLSX.utils.book_new();
  addSheet(wb,'RESULTADOS',r.result,[21,40,9,23,23,23,14,13,14,17,12,17,23,24,20,23,23,23,19,40]);
  addSheet(wb,'RESPUESTAS',r.detail,[40,21,9,11,23,75,47,47,17,22,24,24]);
  addSheet(wb,'ACTIVIDAD',r.eventRows,[40,21,9,25,33,19,60]);
  window.XLSX.writeFile(wb,'RESULTADOS_'+course+'_'+new Date().toISOString().slice(0,10)+'.xlsx');
  message('Excel descargado: resultados, respuestas e incidencias, con hora de Perú.','ok');
 }catch(e){message(e.message)}finally{$('exportBtn').disabled=false}
});
