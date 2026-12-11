(function(){
"use strict";

var host=null,client=null,projects=[],cardsByProject={},itemsByProject={},activeProjectId=null,realtimeChannel=null,reloadTimer=null,showAddForm=false,showAddLink=false,pendingAddName="",pendingAddLink="";
var pageMessage="",pageMessageIsError=false,modalMessage="",modalMessageIsError=false;
var statusMeta={
  pendiente:{label:"Pendiente",className:"pending"},
  por_comprar:{label:"Por comprar",className:"buying"},
  listo:{label:"Listo",className:"ready"}
};

function esc(value){
  return String(value==null?"":value).replace(/[&<>"']/g,function(char){
    return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char];
  });
}
function projectColor(value){
  return /^#[0-9a-f]{6}$/i.test(String(value||""))?String(value).toUpperCase():"#FF7A59";
}
function normalizeLink(value){
  var raw=String(value||"").trim();
  if(!raw)return "";
  try{
    var url=new URL(raw);
    if(url.protocol!=="http:"&&url.protocol!=="https:")return false;
    return url.href;
  }catch(error){return false;}
}
function statusInfo(value){return statusMeta[value]||statusMeta.pendiente;}
function projectById(id){return projects.find(function(project){return String(project.id)===String(id);})||null;}
function projectCard(id){return cardsByProject[String(id)]||{project_id:id,status:"pendiente"};}
function projectItems(id){return itemsByProject[String(id)]||[];}
function setMessage(message,isError,isModal){
  if(isModal){modalMessage=message;modalMessageIsError=!!isError;}
  else{pageMessage=message;pageMessageIsError=!!isError;}
  draw();
}
function pageShell(){
  host.innerHTML='<section class="materials-page">'+
    '<div class="materials-toolbar"><p>Lista compartida de compra por proyecto. Al crear un proyecto, su tarjeta aparece aquí automáticamente.</p><span class="materials-project-count" id="materialsProjectCount">Cargando…</span></div>'+
    '<div class="materials-notice" id="materialsPageNotice" role="status" hidden></div>'+
    '<div class="materials-grid" id="materialsGrid"><div class="materials-loading">Cargando proyectos…</div></div>'+
    '<div class="materials-modal-host" id="materialsModalHost"></div>'+
    '</section>';
  host.onclick=handleClick;
  host.onchange=handleChange;
  host.onsubmit=handleSubmit;
  host.onkeydown=function(event){if(event.key==="Escape"&&activeProjectId){activeProjectId=null;modalMessage="";draw();return;}var card=event.target.closest('.materials-card[role="button"]');if(card&&event.target===card&&(event.key==="Enter"||event.key===" ")){event.preventDefault();activeProjectId=card.dataset.id;showAddForm=false;showAddLink=false;pendingAddName="";pendingAddLink="";modalMessage="";modalMessageIsError=false;draw();}};
}
function itemIcon(){
  return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13.5 14 9.5"/><path d="M8 16H6.5a4.5 4.5 0 0 1 0-9H11"/><path d="M13 8h4.5a4.5 4.5 0 0 1 0 9H13"/></svg>';
}
function boughtCount(list){return list.filter(function(item){return item.purchased===true;}).length;}
function cardMarkup(project){
  var id=String(project.id),list=projectItems(id),bought=boughtCount(list),progress=list.length?Math.round(bought/list.length*100):0;
  var card=projectCard(id),state=statusInfo(card.status),color=projectColor(project.color);
  return '<article class="materials-card" role="button" tabindex="0" aria-label="Abrir lista de materiales de '+esc(project.name)+'" data-action="open-card" data-id="'+esc(id)+'" style="--project-color:'+color+'">'+
    '<div class="materials-card-top"><span class="materials-status '+state.className+'">'+state.label+'</span><span class="materials-card-dot" style="background-color:'+color+'" aria-label="Color del proyecto" title="Color del proyecto"></span></div>'+
    '<h2>'+esc(project.name)+'</h2>'+
    (project.description?'<p class="materials-card-description">'+esc(project.description)+'</p>':'<p class="materials-card-description muted">Sin descripción del proyecto.</p>')+
    '<div class="materials-card-progress"><div class="materials-progress-track"><span style="width:'+progress+'%"></span></div><small>'+(list.length?bought+"/"+list.length+" artículos comprados":"0/0 artículos comprados")+'</small></div>'+
    '<span class="materials-open-card" aria-hidden="true">Abrir lista <span aria-hidden="true">→</span></span>'+
    '</article>';
}

function itemMarkup(item){
  var link=normalizeLink(item.link);
  var linkControl='<button class="materials-item-link'+(link?" has-link":"")+'" type="button" data-action="edit-link" data-id="'+esc(item.id)+'" title="'+(link?"Cambiar enlace del accesorio":"Agregar enlace al accesorio")+'" aria-label="'+(link?"Cambiar enlace del accesorio":"Agregar enlace al accesorio")+'">'+itemIcon()+'</button>';
  var openLink=link?'<a class="materials-item-open-link" href="'+esc(link)+'" target="_blank" rel="noopener noreferrer" title="Abrir enlace del accesorio" aria-label="Abrir enlace del accesorio">↗</a>':"";
  return '<li class="materials-item'+(item.purchased?" purchased":"")+'">'+
    '<label class="materials-item-name"><input type="checkbox" data-action="toggle-item" data-id="'+esc(item.id)+'" '+(item.purchased?"checked":"")+'><span>'+esc(item.name)+'</span></label>'+
    '<div class="materials-item-tools">'+linkControl+openLink+'<button class="materials-item-delete" type="button" data-action="delete-item" data-id="'+esc(item.id)+'" aria-label="Eliminar accesorio" title="Eliminar accesorio">×</button></div>'+
    '</li>';
}
function modalMarkup(project){
  var id=String(project.id),list=projectItems(id),card=projectCard(id),state=statusInfo(card.status);
  var bought=boughtCount(list),percent=list.length?Math.round(bought/list.length*100):0;
  var complete=list.length>0&&bought===list.length;
  var statusControl;
  if(list.length){
    statusControl='<div class="materials-status-readonly"><span class="materials-status '+state.className+'">'+state.label+'</span><small>El estado se actualiza automáticamente.</small></div>';
  }else{
    statusControl='<label class="materials-status-field">Estado de materiales<select data-action="status" data-project-id="'+esc(id)+'">'+
      '<option value="pendiente" '+(card.status==="pendiente"?"selected":"")+'>Pendiente</option>'+
      '<option value="por_comprar" '+(card.status==="por_comprar"?"selected":"")+'>Por comprar</option>'+
      '</select><small>Al agregar un artículo, pasará a “Por comprar”.</small></label>';
  }
  var progress=list.length?bought+"/"+list.length+" elementos":"0 elementos";
  var itemsMarkup=list.length?list.map(itemMarkup).join(""):'<li class="materials-checklist-empty">Agrega los materiales y accesorios que hay que comprar para este proyecto.</li>';
  var addControl=showAddForm?
    '<form class="materials-add-form" id="materialsAddForm" data-project-id="'+esc(id)+'">'+
      '<div class="materials-add-row"><input name="name" aria-label="Nombre del material" maxlength="160" required placeholder="Añade un elemento" value="'+esc(pendingAddName)+'" autofocus>'+
      '<button class="materials-add-link-toggle" type="button" data-action="toggle-add-link" aria-expanded="'+showAddLink+'" title="Agregar enlace de referencia" aria-label="Agregar enlace de referencia">'+itemIcon()+'</button>'+
      '<button class="materials-add-button" type="submit">Añadir</button><button class="materials-add-cancel" type="button" data-action="cancel-add">Cancelar</button></div>'+
      (showAddLink?'<label class="materials-add-link-field"><span>Enlace de referencia (opcional)</span><input name="link" type="url" maxlength="2048" placeholder="https://..." value="'+esc(pendingAddLink)+'"></label>':'')+
    '</form>':
    '<button class="materials-add-toggle" type="button" data-action="add-item">＋ Añade un elemento</button>';
  return '<div class="materials-modal-backdrop">'+
    '<section class="materials-modal" data-project-id="'+esc(id)+'" role="dialog" aria-modal="true" aria-labelledby="materialsModalTitle">'+
      '<button class="materials-modal-close" type="button" data-action="close-modal" aria-label="Cerrar">×</button>'+
      '<div class="materials-modal-heading"><div><span class="materials-modal-eyebrow">MATERIALES DEL PROYECTO</span><h2 id="materialsModalTitle">'+esc(project.name)+'</h2></div>'+statusControl+'</div>'+
      '<section class="materials-checklist-panel">'+
        '<div class="materials-checklist-heading">'+
          '<span class="materials-checklist-check'+(complete?" complete":"")+'" aria-label="'+(complete?"Lista completa":"Lista pendiente")+'">'+(complete?"✓":"")+'</span>'+
          '<div class="materials-checklist-title"><h3>Lista de materiales</h3><small>'+progress+'</small></div>'+
          '<strong class="materials-checklist-percent">'+percent+'%</strong>'+
        '</div>'+
        '<div class="materials-checklist-progress" role="progressbar" aria-valuenow="'+percent+'" aria-valuemin="0" aria-valuemax="100" aria-label="Avance de compra"><span style="width:'+percent+'%"></span></div>'+
        '<div class="materials-modal-notice" id="materialsModalNotice" role="status" '+(modalMessage?"":"hidden")+'>'+esc(modalMessage)+'</div>'+
        '<ul class="materials-checklist">'+itemsMarkup+'</ul>'+
        addControl+
      '</section>'+
      '<p class="materials-modal-footnote">Marca cada artículo al comprarlo. El icono de vínculo junto al nombre permite guardar o abrir el enlace del producto.</p>'+
    '</section></div>';
}
function draw(){
  if(!host)return;
  var grid=host.querySelector("#materialsGrid");
  if(!grid)return;
  var counter=host.querySelector("#materialsProjectCount");
  if(counter)counter.textContent=projects.length+(projects.length===1?" proyecto":" proyectos");
  var notice=host.querySelector("#materialsPageNotice");
  if(notice){
    notice.textContent=pageMessage;
    notice.className="materials-notice"+(pageMessageIsError?" error":"");
    notice.hidden=!pageMessage;
  }
  if(!projects.length){
    grid.innerHTML='<div class="materials-empty">Todavía no hay proyectos. Crea uno en “Proyectos” y aquí aparecerá su lista de compra.</div>';
  }else{
    var ordered=projects.slice().sort(function(a,b){
      var order={pendiente:0,por_comprar:1,listo:2};
      var sa=order[projectCard(a.id).status]||0,sb=order[projectCard(b.id).status]||0;
      return sa-sb||String(a.name||"").localeCompare(String(b.name||""),"es");
    });
    grid.innerHTML=ordered.map(cardMarkup).join("");
  }
  var modalHost=host.querySelector("#materialsModalHost");
  var active=activeProjectId?projectById(activeProjectId):null;
  renderModal(modalHost,active);
}
function renderModal(modalHost,active){
  if(!modalHost)return;
  if(!active){if(modalHost.firstChild)modalHost.innerHTML="";return;}
  var current=modalHost.querySelector(".materials-modal");
  if(current&&current.dataset.projectId===String(active.id)){
    var template=document.createElement("template");
    template.innerHTML=modalMarkup(active);
    var next=template.content.querySelector(".materials-modal");
    if(!next)return;
    var modalScroll=current.scrollTop;
    var oldList=current.querySelector(".materials-checklist");
    var listScroll=oldList?oldList.scrollTop:0;
    current.innerHTML=next.innerHTML;
    current.scrollTop=modalScroll;
    var newList=current.querySelector(".materials-checklist");
    if(newList)newList.scrollTop=listScroll;
    return;
  }
  modalHost.innerHTML=modalMarkup(active);
}
function showUnavailable(message){
  projects=[];cardsByProject={};itemsByProject={};
  pageMessage=message;pageMessageIsError=true;draw();
}
function scheduleRealtimeReload(){
  if(reloadTimer)clearTimeout(reloadTimer);
  reloadTimer=setTimeout(function(){if(host)load();},300);
}
function subscribeRealtime(){
  if(!client||!client.channel)return;
  realtimeChannel=client.channel("hub-project-materials-"+Date.now())
    .on("postgres_changes",{event:"*",schema:"public",table:"hub_project_materials"},scheduleRealtimeReload)
    .on("postgres_changes",{event:"*",schema:"public",table:"hub_project_material_items"},scheduleRealtimeReload)
    .on("postgres_changes",{event:"*",schema:"public",table:"hub_projects"},scheduleRealtimeReload)
    .subscribe();
}
function destroy(){
  if(reloadTimer){clearTimeout(reloadTimer);reloadTimer=null;}
  if(realtimeChannel&&client&&client.removeChannel)client.removeChannel(realtimeChannel);
  realtimeChannel=null;host=null;client=null;activeProjectId=null;showAddForm=false;
}
async function load(){
  if(!client||!client.auth){showUnavailable("Materiales requiere una sesión activa de Hub Recsa.");return;}
  try{
    var auth=await client.auth.getUser();
    if(!auth.data||!auth.data.user){showUnavailable("Inicia sesión para ver las listas de materiales compartidas.");return;}
    var projectResult=await client.from("hub_projects")
      .select("id,name,description,color,sale_date,delivery_date")
      .is("archived_at",null)
      .order("created_at",{ascending:true});
    if(projectResult.error)throw new Error("No se pudieron cargar los proyectos. Verifica que el cambio de materiales esté aplicado en Supabase.");
    projects=projectResult.data||[];
    var ids=projects.map(function(project){return project.id;});
    var cardResult=ids.length?await client.from("hub_project_materials").select("project_id,status,updated_at").in("project_id",ids):{data:[],error:null};
    if(cardResult.error)throw new Error("Falta aplicar la actualización de Supabase: supabase/project-materials.sql.");
    cardsByProject={};
    (cardResult.data||[]).forEach(function(card){cardsByProject[String(card.project_id)]=card;});
    var itemResult=ids.length?await client.from("hub_project_material_items")
      .select("id,project_id,name,link,purchased,sort_order,created_at")
      .in("project_id",ids).order("sort_order",{ascending:true}).order("created_at",{ascending:true}):{data:[],error:null};
    if(itemResult.error)throw new Error("No se pudo cargar la lista de compra. Ejecuta supabase/project-materials.sql en Supabase.");
    itemsByProject={};
    (itemResult.data||[]).forEach(function(item){
      var key=String(item.project_id);
      if(!itemsByProject[key])itemsByProject[key]=[];
      itemsByProject[key].push(item);
    });
    pageMessage="";pageMessageIsError=false;
    draw();
  }catch(error){
    console.error("No se pudieron cargar los materiales del proyecto:",error);
    showUnavailable(error.message||"No se pudieron cargar las listas de materiales.");
  }
}
async function refreshKeepingOpen(){
  await load();
}
async function handleSubmit(event){
  if(!event.target.matches("#materialsAddForm"))return;
  event.preventDefault();
  var form=event.target,projectId=form.dataset.projectId;
  var data=new FormData(form),name=String(data.get("name")||"").trim(),rawLink=String(data.get("link")||"").trim(),link=normalizeLink(rawLink);
  if(!name)return;
  if(link===false){pendingAddName=name;pendingAddLink=rawLink;setMessage("Ingresa un enlace que comience con http:// o https://.",true,true);return;}
  pendingAddName=name;pendingAddLink=rawLink;
  var button=form.querySelector('button[type="submit"]');
  button.disabled=true;
  try{
    var result=await client.from("hub_project_material_items").insert({
      project_id:projectId,name:name,link:link||null,purchased:false,sort_order:projectItems(projectId).length
    });
    if(result.error)throw result.error;
    showAddForm=false;showAddLink=false;pendingAddName="";pendingAddLink="";
    modalMessage="Artículo agregado. El estado quedó en “Por comprar”.";
    modalMessageIsError=false;
    await refreshKeepingOpen();
  }catch(error){
    console.error("No se pudo agregar el artículo:",error);
    setMessage(error.message||"No se pudo agregar el artículo. Revisa la conexión.",true,true);
  }finally{if(button.isConnected)button.disabled=false;}
}
async function handleChange(event){
  var target=event.target;
  if(target.matches('[data-action="toggle-item"]')){
    target.disabled=true;
    try{
      var result=await client.from("hub_project_material_items").update({purchased:target.checked}).eq("id",target.dataset.id);
      if(result.error)throw result.error;
      modalMessage="Lista actualizada.";
      modalMessageIsError=false;
      await refreshKeepingOpen();
    }catch(error){
      console.error("No se pudo actualizar el artículo:",error);
      setMessage(error.message||"No se pudo guardar el check de compra.",true,true);
    }
    return;
  }
  if(target.matches('[data-action="status"]')){
    var projectId=target.dataset.projectId;
    if(projectItems(projectId).length)return;
    var status=target.value;
    if(status!=="pendiente"&&status!=="por_comprar")return;
    target.disabled=true;
    try{
      var update=await client.from("hub_project_materials").update({status:status}).eq("project_id",projectId);
      if(update.error)throw update.error;
      modalMessage="Estado actualizado.";
      modalMessageIsError=false;
      await refreshKeepingOpen();
    }catch(error){
      console.error("No se pudo cambiar el estado:",error);
      setMessage(error.message||"No se pudo actualizar el estado de materiales.",true,true);
    }
  }
}
async function handleClick(event){
  if(event.target.classList&&event.target.classList.contains("materials-modal-backdrop")){
    activeProjectId=null;modalMessage="";draw();return;
  }
  var button=event.target.closest("[data-action]");
  if(!button)return;
  var action=button.dataset.action;
  if(action==="open-card"){
    activeProjectId=button.dataset.id;showAddForm=false;showAddLink=false;pendingAddName="";pendingAddLink="";modalMessage="";modalMessageIsError=false;draw();return;
  }
  if(action==="close-modal"){activeProjectId=null;showAddForm=false;showAddLink=false;pendingAddName="";pendingAddLink="";modalMessage="";draw();return;}
  if(action==="add-item"){showAddForm=true;showAddLink=false;pendingAddName="";pendingAddLink="";modalMessage="";modalMessageIsError=false;draw();var nameInput=host.querySelector('#materialsAddForm [name="name"]');if(nameInput)nameInput.focus();return;}
  if(action==="cancel-add"){showAddForm=false;showAddLink=false;pendingAddName="";pendingAddLink="";modalMessage="";draw();return;}
  if(action==="toggle-add-link"){
    var form=host.querySelector("#materialsAddForm");
    if(form){pendingAddName=form.elements.name.value;pendingAddLink=form.elements.link?form.elements.link.value:"";}
    showAddLink=!showAddLink;draw();
    var nextFocus=host.querySelector(showAddLink?'#materialsAddForm [name="link"]':'#materialsAddForm [name="name"]');if(nextFocus)nextFocus.focus();return;
  }
  if(action==="edit-link"){
    var itemId=button.dataset.id,item=null;
    Object.keys(itemsByProject).some(function(key){item=itemsByProject[key].find(function(row){return String(row.id)===String(itemId);})||null;return !!item;});
    if(!item)return;
    var entered=window.prompt("Enlace de referencia (deja vacío para quitarlo):",item.link||"");
    if(entered===null)return;
    var link=normalizeLink(entered);
    if(link===false){setMessage("Ingresa un enlace que comience con http:// o https://.",true,true);return;}
    button.disabled=true;
    try{
      var result=await client.from("hub_project_material_items").update({link:link||null}).eq("id",itemId);
      if(result.error)throw result.error;
      modalMessage=link?"Enlace guardado.":"Enlace eliminado.";
      modalMessageIsError=false;
      await refreshKeepingOpen();
    }catch(error){
      console.error("No se pudo guardar el enlace:",error);
      setMessage(error.message||"No se pudo guardar el enlace.",true,true);
    }
    return;
  }
  if(action==="delete-item"){
    if(!window.confirm("¿Eliminar este accesorio de la lista?"))return;
    button.disabled=true;
    try{
      var result=await client.from("hub_project_material_items").delete().eq("id",button.dataset.id);
      if(result.error)throw result.error;
      modalMessage="Artículo eliminado.";
      modalMessageIsError=false;
      await refreshKeepingOpen();
    }catch(error){
      console.error("No se pudo eliminar el artículo:",error);
      setMessage(error.message||"No se pudo eliminar el artículo.",true,true);
    }
  }
}
function render(container,supabaseClient){
  destroy();
  host=container;client=supabaseClient||null;projects=[];cardsByProject={};itemsByProject={};activeProjectId=null;showAddForm=false;showAddLink=false;pendingAddName="";pendingAddLink="";
  pageMessage="";pageMessageIsError=false;modalMessage="";modalMessageIsError=false;
  pageShell();subscribeRealtime();load();
}
window.HubMaterials={render:render,destroy:destroy};
})();