(function(){
"use strict";
function esc(v){return String(v==null?"":v).replace(/[&<>"']/g,function(c){return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c];});}
function initials(n){return String(n||"?").trim().split(/\s+/).slice(0,2).map(function(x){return x[0]||"";}).join("").toUpperCase();}
function notice(el,text,isError){if(!el)return;el.textContent=text;el.classList.toggle("error",!!isError);}
async function invoke(client,body){
 const result=await client.functions.invoke("invite-team-member",{body:body});
 if(result.error){let message=result.error.message;try{const payload=await result.error.context.json();message=payload.error||message;}catch(e){}throw new Error(message);}
 if(result.data&&result.data.error)throw new Error(result.data.error);
 return result.data||{};
}
async function render(host,client){
 host.innerHTML='<section class="team-page"><div class="team-layout"><div class="team-admin-stack"><section class="team-panel" id="teamInvitePanel"><h2>Invitar integrante</h2><p>Enviaremos un correo para que configure su contraseña y active su cuenta.</p><form class="team-form" id="teamInviteForm"><label>Nombre<input name="display_name" maxlength="120" required placeholder="Nombre y apellido"></label><label>Correo electrónico<input name="email" type="email" maxlength="254" required placeholder="nombre@recsa.cl"></label><label>Cargo<select name="cargo" required><option value="">Selecciona un cargo</option><option>Jefe</option><option>Diseñador</option><option>Maestro</option><option>Ayudante</option></select></label><div class="team-notice" id="teamInviteNotice" role="status"></div><button class="primary" type="submit">Enviar invitación</button></form><div class="team-hint">La persona recibirá un enlace para crear su contraseña e ingresar a la plataforma.</div></section><section class="team-panel hidden" id="teamManualPanel"><h2>Agregar sin invitación</h2><p>Crea un registro para una persona del taller que no usará la plataforma.</p><form class="team-form" id="teamManualForm"><label>Nombre<input name="display_name" maxlength="120" required placeholder="Ej. Manuelito"></label><label>Cargo<select name="cargo" required><option value="">Selecciona un cargo</option><option>Jefe</option><option>Diseñador</option><option>Maestro</option><option>Ayudante</option></select></label><div class="team-notice" id="teamManualNotice" role="status"></div><button class="primary" type="submit">Agregar a la lista</button></form><div class="team-hint">No se crea una cuenta ni se envía un correo. El perfil queda solo para organización administrativa.</div></section></div><section class="team-panel"><div class="team-list-head"><h2 id="teamRosterTitle">Integrantes registrados</h2><div class="team-roster-tools"><span class="team-count" id="teamCount">Cargando…</span><button class="team-action-button" id="teamArchiveToggle" type="button" hidden>Ver archivados</button></div></div><div class="team-notice" id="teamRosterNotice" role="status"></div><div id="teamRoster" class="team-loading">Cargando integrantes…</div><div class="team-hint">Quitar una persona la oculta de la lista, pero no elimina ni bloquea su cuenta de acceso. Puedes restaurarla desde “Ver archivados”.</div></section></div></section>';
 const invitePanel=host.querySelector("#teamInvitePanel"),manualPanel=host.querySelector("#teamManualPanel");
 const inviteForm=host.querySelector("#teamInviteForm"),manualForm=host.querySelector("#teamManualForm");
 const inviteNotice=host.querySelector("#teamInviteNotice"),manualNotice=host.querySelector("#teamManualNotice");
 const roster=host.querySelector("#teamRoster"),rosterNotice=host.querySelector("#teamRosterNotice");
 const count=host.querySelector("#teamCount"),title=host.querySelector("#teamRosterTitle");
 const archiveToggle=host.querySelector("#teamArchiveToggle");
 let canManage=false,canInvite=false,showArchived=false;
 async function loadPermissions(){
  if(!client)return;
  try{const data=await invoke(client,{action:"permissions"});canManage=!!data.canManageTeam;canInvite=!!data.canInvite;}catch(error){console.warn("No se pudieron consultar los permisos del equipo:",error);}
  invitePanel.classList.toggle("hidden",!canInvite);
  manualPanel.classList.toggle("hidden",!canManage);
  archiveToggle.hidden=!canManage;
 }
 async function loadRoster(){
  if(!client){roster.innerHTML='<div class="team-empty">No se pudo conectar con Supabase.</div>';return;}
  const result=await client.from("hub_user_profiles").select("id,user_id,display_name,email,cargo,active").eq("active",!showArchived).order("display_name",{ascending:true});
  if(result.error){roster.innerHTML='<div class="team-empty">No se pudo cargar el equipo. Ejecuta supabase/team-directory-management.sql en Supabase.</div>';count.textContent="";return;}
  const rows=result.data||[];
  count.textContent=rows.length+(showArchived?" archivados":" integrantes");
  title.textContent=showArchived?"Personas archivadas":"Integrantes registrados";
  archiveToggle.textContent=showArchived?"Ver integrantes activos":"Ver archivados";
  if(!rows.length){roster.innerHTML='<div class="team-empty">'+(showArchived?"No hay personas archivadas.":"Aún no hay integrantes registrados.")+'</div>';return;}
  const actionsHead=canManage?"<th>Acciones</th>":"";
  const body=rows.map(function(p){
   const name=p.display_name||"Sin nombre",hasAccount=!!p.user_id;
   const action=canManage?'<td><button class="team-action-button '+(showArchived?"restore":"remove")+'" type="button" data-member-action="'+(showArchived?"restore_person":"archive_person")+'" data-profile-id="'+esc(p.id)+'" data-name="'+esc(name)+'">'+(showArchived?"Restaurar":"Quitar")+'</button></td>':"";
   return '<tr><td><div class="team-person"><span class="team-avatar">'+esc(initials(name))+'</span><span class="team-name">'+esc(name)+'</span></div></td><td class="team-email">'+esc(hasAccount?(p.email||"Correo pendiente"):"Sin cuenta de acceso")+'</td><td><span class="team-cargo">'+esc(p.cargo||"Por definir")+'</span></td><td><span class="team-access-badge '+(hasAccount?"has-access":"no-access")+'">'+(hasAccount?"Acceso a la plataforma":"Sin acceso")+'</span></td>'+action+'</tr>';
  }).join("");
  roster.innerHTML='<div class="team-table-wrap"><table class="team-table"><thead><tr><th>Integrante</th><th>Correo</th><th>Cargo</th><th>Acceso</th>'+actionsHead+'</tr></thead><tbody>'+body+'</tbody></table></div>';
 }
 inviteForm.addEventListener("submit",async function(e){
  e.preventDefault();if(!client){notice(inviteNotice,"Supabase no está disponible.",true);return;}
  const fd=new FormData(inviteForm),payload={display_name:String(fd.get("display_name")||"").trim(),email:String(fd.get("email")||"").trim(),cargo:String(fd.get("cargo")||"").trim()},button=inviteForm.querySelector('button[type="submit"]');
  if(!payload.display_name||!payload.email||!payload.cargo)return;
  button.disabled=true;notice(inviteNotice,"Enviando invitación…",false);
  try{await invoke(client,payload);notice(inviteNotice,"Invitación enviada a "+payload.email+".",false);inviteForm.reset();await loadRoster();}
  catch(error){notice(inviteNotice,error.message||"No se pudo enviar la invitación.",true);console.error("Error invitando integrante:",error);}
  finally{button.disabled=false;}
 });
 manualForm.addEventListener("submit",async function(e){
  e.preventDefault();if(!client||!canManage){notice(manualNotice,"Tu cuenta no tiene permiso para agregar personas al equipo.",true);return;}
  const fd=new FormData(manualForm),payload={action:"create_person",display_name:String(fd.get("display_name")||"").trim(),cargo:String(fd.get("cargo")||"").trim()},button=manualForm.querySelector('button[type="submit"]');
  if(!payload.display_name||!payload.cargo)return;
  button.disabled=true;notice(manualNotice,"Agregando persona…",false);
  try{await invoke(client,payload);notice(manualNotice,payload.display_name+" se agregó sin acceso a la plataforma.",false);manualForm.reset();await loadRoster();}
  catch(error){notice(manualNotice,error.message||"No se pudo agregar la persona.",true);console.error("Error agregando persona al equipo:",error);}
  finally{button.disabled=false;}
 });
 archiveToggle.addEventListener("click",async function(){showArchived=!showArchived;notice(rosterNotice,"",false);await loadRoster();});
 roster.addEventListener("click",async function(e){
  const button=e.target.closest("[data-member-action]");if(!button||!canManage)return;
  const action=button.dataset.memberAction,name=button.dataset.name||"esta persona";
  if(action==="archive_person"&&!window.confirm("¿Quitar a "+name+" de la lista de trabajo? Podrás restaurarla después. Esto no elimina ni bloquea su cuenta de acceso."))return;
  button.disabled=true;notice(rosterNotice,action==="archive_person"?"Quitando de la lista…":"Restaurando persona…",false);
  try{await invoke(client,{action:action,profile_id:button.dataset.profileId});notice(rosterNotice,action==="archive_person"?"La persona se quitó de la lista.":"La persona se restauró en la lista.",false);await loadRoster();}
  catch(error){notice(rosterNotice,error.message||"No se pudo actualizar la lista.",true);button.disabled=false;console.error("Error actualizando la lista del equipo:",error);}
 });
 await Promise.all([loadPermissions(),loadRoster()]);
}
window.HubTeam={render:render};
})();