(function () {
  "use strict";
  const { icon, escape: esc, stages, dateLabel, localDate, due, loading } = HubUI;
  const quota = 1024 ** 3;
  function storageLabel(bytes) {
    const u = ["B", "KB", "MB", "GB"];
    let i = 0,
      value = bytes;
    while (value >= 1024 && i < u.length - 1) {
      value /= 1024;
      i++;
    }
    return value.toLocaleString("es-CL", { maximumFractionDigits: 2 }) + " " + u[i];
  }
  async function pages(query, host) {
    if (!host.isConnected) return [];
    const result = await HubUI.fetchRows(query);
    if (result.error) throw result.error;
    return result.data;
  }
  async function storage(host, client) {
    const field = host.querySelector("#storage");
    try {
      const files = await pages(
        () => client.from("hub_project_files").select("size_bytes").order("id"),
        host,
      );
      const bytes = files.reduce((total, f) => total + Number(f.size_bytes || 0), 0);
      const pct = (bytes / quota) * 100;
      const caption =
        (pct > 0 && pct < 0.01
          ? "< 0,01"
          : pct.toLocaleString("es-CL", { maximumFractionDigits: 2 })) + " %";
      field.innerHTML =
        "<strong>" +
        storageLabel(bytes) +
        " de 1 GB · " +
        esc(caption) +
        '</strong><progress max="100" value="' +
        Math.min(100, pct) +
        '" aria-label="Uso estimado de archivos"></progress>';
      if (pct >= 80) field.classList.add("warning");
    } catch {
      field.textContent = "Uso de archivos no disponible.";
    }
  }
  function row(p, materials) {
    const color = /^#[a-f0-9]{6}$/i.test(p.color) ? p.color : "#fa795d";
    const overdue = p.delivery_date && p.delivery_date < localDate();
    const label = p.context || (materials
      ? p.total
        ? p.priority.date ? p.priority.label + " · " + due(p.priority.date) : "Por comprar"
        : "Sin lista de compra"
      : p.client_name || "Cliente por definir");
    const value = materials
      ? '<span class="overview-ratio">' + p.bought + " / " + p.total + "</span>"
      : '<time class="' +
        (overdue ? "late" : "") +
        '" title="' +
        esc(dateLabel(p.delivery_date)) +
        '">' +
        (overdue ? "Venció · " : "") +
        esc(due(p.delivery_date)) +
        "</time>";
    return (
      '<button class="overview-row" data-go="' +
      (materials || p.purchase ? "materials" : "projects") +
      '" data-id="' +
      esc(p.id) +
      '" data-section="' + (p.section || "") + '"><i style="background:' +
      color +
      '"></i><span class="overview-copy"><strong>' +
      esc(p.name) +
      "</strong><small>" +
      esc(label) +
      "</small></span>" +
      value +
      icon("chevron-right") +
      "</button>"
    );
  }
  function panel(title, view, label, rows, empty) {
    return (
      '<section class="overview-panel"><header><h2>' +
      title +
      '</h2><button data-go="' +
      view +
      '">' +
      label +
      " " +
      icon("arrow-right") +
      "</button></header>" +
      (rows
        .slice(0, 6)
        .map((p) => row(p, view === "materials"))
        .join("") || "<p>" + empty + "</p>") +
      (rows.length > 6 ? `<details class="more-tasks"><summary>Ver ${rows.length - 6} más</summary>${rows.slice(6).map(p => row(p,view === "materials")).join("")}</details>` : "") +
      "</section>"
    );
  }
  function agenda(projects, pending, signalsOK, materialsOK) {
    const today = localDate();
    const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0,10);
    const items = [
      ["calendar3","Entregas",projects.filter(p => [today,tomorrow].includes(p.delivery_date))],
      ["clock-history","Etapas atrasadas",signalsOK && projects.flatMap(p => {
        const end = HubUI.stageTimelineFor(p)[p.status]?.end_date;
        if (!end || end >= today || p.ready || p.ready_for_next_stage) return [];
        const days = (Date.parse(today)-Date.parse(end))/86400000;
        return [{...p,context:(stages.find(s => s.id === p.status)?.label || "Etapa") + " · " + days + (days===1?" día":" días") + " de atraso"}];
      })],
      ["cart3","Compras urgentes",materialsOK && pending.filter(p => p.priority.date && p.priority.date <= tomorrow)
        .map(p => ({...p,purchase:true,context:p.priority.label + " · " + due(p.priority.date)}))],
      ["exclamation-triangle","Alertas",signalsOK && projects.filter(p => p.alert).map(p => ({...p,section:"signals"}))],
      ["check2-circle","Para avanzar",signalsOK && projects.filter(p => p.ready || p.ready_for_next_stage).map(p => ({...p,section:"signals"}))],
    ];
    return `<section class="agenda"><header><h2>Hoy y mañana</h2><button data-refresh>${icon("arrow-clockwise")} Actualizar</button></header>
      <div>${items.map(([symbol,title,rows],i) => `<button class="task-filter" data-task="${i}" aria-expanded="false" aria-controls="tasks-${i}" ${rows ? "" : "disabled"}>
      ${icon(symbol)}${title}<b>${rows ? rows.length : "—"}</b></button>`).join("")}</div>
      ${items.map(([,title,rows],i) => `<section id="tasks-${i}" hidden aria-label="${title}">${rows && rows.map(p=>row(p,p.purchase)).join("") || "<p>No hay proyectos en esta categoría.</p>"}</section>`).join("")}</section>`;
  }
  function focusPanels(projects, pending, role, signalsOK, materialsOK) {
    const today = localDate();
    const workshop = window.HubAccessPreview.readOnly();
    const execution = projects.filter(p => ["in_progress","done"].includes(p.status));
    const issues = projects.flatMap(p => {
      const notes = [];
      const end = HubUI.stageTimelineFor(p)[p.status]?.end_date;
      if (p.alert) notes.push("Alerta");
      if (p.delivery_date < today && p.delivery_date) notes.push("Entrega vencida");
      else if (end && end < today && !p.ready && !p.ready_for_next_stage && signalsOK)
        notes.push("Etapa atrasada");
      if (p.waiting) notes.push("Pendiente");
      return notes.length ? [{ ...p, context: notes.join(" · "), section: p.alert || p.waiting ? "signals" : "" }] : [];
    });
    const list = (title, rows, empty) => panel(title, "projects", "Proyectos", rows, empty);
    issues.sort((a,b) => Number(!!b.alert) - Number(!!a.alert));
    const attention = list("Requieren atención", issues, signalsOK ? "Sin atrasos ni alertas activas." : "Señales no disponibles.");
    const purchases = materialsOK ? panel("Compras prioritarias", "materials", "Ver listas", pending,
      "No hay compras pendientes.") : '<div class="ui-failure">Compras no disponibles.</div>';
    const deliveries = panel("Próximas entregas", "calendar", "Calendario",
      projects.filter(p => p.delivery_date && p.delivery_date >= today), "Sin entregas próximas.");
    const production = list("Fabricación e instalación", execution.map(p => ({ ...p,
      context: stages.find(s => s.id === p.status).label + (p.ready ? " · Listo para avanzar" : "") })),
      "No hay proyectos en ejecución.");
    if (workshop) return production + list("Archivos finales",
      projects.filter(p => p.files).map(p => ({ ...p, section:"files", context:p.files === 1 ? "1 archivo final" : p.files + " archivos finales" })),
      "No hay documentos finales disponibles.") + attention + deliveries;
    if (/compra|abastec|adquisici/.test(role)) return purchases + attention + deliveries;
    if (/jefe|jefatura|supervisor/.test(role)) return production + deliveries + attention + purchases;
    if (/disen|design/.test(role)) return list("Diseño y desarrollo",
      projects.filter(p => ["backlog","planned"].includes(p.status)).map(p => ({ ...p,
        context: stages.find(s => s.id === p.status).label })), "Sin proyectos en estas etapas.") +
      attention + deliveries + purchases;
    return attention + deliveries + purchases + production;
  }
  function overview(projects, materialsOK, options, signalsOK, filesOK) {
    const pending = projects.filter(p => p.total > p.bought).sort(HubUI.byPriority);
    const role = HubUI.normalize(options.role + " " + options.roleName);
    const prefs = HubUI.preferences();
    const byId = new Map(projects.map(p => [p.id, p]));
    const shortcuts = (title, ids, symbol) => {
      const rows = ids.map(id => byId.get(id)).filter(Boolean);
      return rows.length ? `<section class="quick-projects"><h2>${icon(symbol)}${title}</h2><div>${rows.map(p =>
        `<button type="button" data-go="projects" data-id="${esc(p.id)}" title="${esc(p.name)}">${esc(p.name)}</button>`).join("")}</div></section>` : "";
    };
    const total = projects.reduce((n, p) => n + p.total, 0);
    const bought = projects.reduce((n, p) => n + p.bought, 0);
    const percent = total ? Math.round((100 * bought) / total) : 0;
    const count = projects.length;
    const stats = stages.filter(s => !window.HubAccessPreview.readOnly() || s.id !== "backlog").map((stage) => {
      const value = projects.filter((p) => p.status === stage.id).length;
      return (
        '<button class="overview-stage" style="--tone:' +
        stage.tone +
        '" data-go="projects" data-stage="' +
        stage.id +
        '"><span>' +
        icon(stage.icon) +
        "</span><div>" +
        esc(stage.label) +
        "</div><strong>" +
        value +
        "</strong></button>"
      );
    });
    const primary =
      '<button class="overview-active" data-go="projects"><span>Proyectos activos</span><strong>' +
      count +
      "</strong><small>Ver proyectos " +
      icon("arrow-right") +
      "</small></button>";
    const purchase = materialsOK
      ? '<button class="overview-purchase" data-go="materials" data-filter="pending"><div><span>Proyectos con materiales pendientes</span><strong>' +
        pending.length +
        "</strong><small>" +
        bought +
        " de " +
        total +
        ' artículos comprados</small></div><span class="overview-ring" style="--pct:' +
        percent +
        '%"><b>' +
        percent +
        "%</b></span></button>"
      : '<div class="ui-failure">No se pudieron cargar las compras.<button data-refresh>Reintentar</button></div>';
    return (
      '<section class="overview">' +
      agenda(projects,pending,signalsOK,materialsOK) +
      shortcuts("Fijados", prefs.pinned,"pin-angle") + shortcuts("Recientes", prefs.recent,"clock-history") +
      '<div class="overview-summary">' +
      primary +
      purchase +
      '</div><div class="overview-stages">' +
      stats.join("") +
      '</div><div class="overview-panels">' +
      focusPanels(projects, pending, role, signalsOK, materialsOK) +
      "</div>" +
      (!signalsOK || !filesOK ? '<p role="status">No se pudieron consultar ' +
        [!signalsOK && "las señales", !filesOK && "los archivos"].filter(Boolean).join(" ni ") + '.</p>' : "") +
      '<footer class="overview-storage">' +
      icon("hdd-stack") +
      '<div><strong>Archivos del Hub</strong><small>Estimación de adjuntos del taller sobre 1 GB de referencia.</small></div><div id="storage">Calculando…</div><button data-refresh class="secondary" title="Actualizar resumen">' +
      icon("arrow-clockwise") +
      " Actualizar</button></footer></section>"
    );
  }
  function render(host, client, options = {}) {
    let selectedTask = options.saved?.task;
    host.snapshot = () => ({task:selectedTask});
    host.innerHTML = loading("Cargando el resumen del taller…");
    async function load() {
      try {
        const projects = HubUI.visibleProjects(await pages(
          () =>
            client
              .from("hub_projects")
              .select("id,name,client_name,status,start_date,sale_date,stage_timelines,ready_for_next_stage,delivery_date,color")
              .is("archived_at", null)
              .order("delivery_date", { ascending: true, nullsFirst: false })
              .order("id"),
          host,
        ));
        const byId = new Map(projects.map(p => [p.id, Object.assign(p, { bought: 0, total: 0 })]));
        for (const p of projects) p.priority = HubUI.purchasePriority(p);
        const ids = [...byId.keys()];
        const signals = HubUI.fetchRows(batch => client.from("hub_project_signals")
          .select("project_id,signal_type").in("project_id",batch).is("resolved_at",null).order("id"), ids);
        const files = window.HubAccessPreview.readOnly() ? HubUI.fetchRows(batch => client.from("hub_project_files")
          .select("project_id,category,category_label,original_name,storage_path").in("project_id",batch)
          .in("category",["plano","otro"]).order("id"),ids) : null;
        let materialsOK = true;
        try {
          for (let i = 0; i < projects.length; i += 100) {
            const ids = projects.slice(i, i + 100).map((p) => p.id);
            const items = await pages(
                () =>
                  client
                    .from("hub_project_material_items")
                    .select("project_id,purchased")
                    .in("project_id", ids)
                    .order("id"),
                host,
              );
            for (const item of items) {
              const p = byId.get(item.project_id);
              p.total++;
              if (item.purchased) p.bought++;
            }
          }
        } catch {
          materialsOK = false;
        }
        const [alerts, docs] = await Promise.all([signals,files]);
        if (!host.isConnected) return;
        for (const s of alerts.data || []) {
          const p = byId.get(s.project_id);
          if (!p) continue;
          if (s.signal_type === "ready") p.ready = true;
          if (s.signal_type === "alert") p.alert = true;
          if (s.signal_type === "pending") p.waiting = true;
        }
        for (const f of docs?.data || []) {
          const p = byId.get(f.project_id);
          if (p && !HubUI.baseFile(f)) p.files = (p.files || 0) + 1;
        }
        host.lastUpdated?.();
        host.innerHTML = overview(projects, materialsOK, options, !alerts.error, !docs?.error);
        if (selectedTask != null) host.querySelector('[data-task="' + Number(selectedTask) + '"]')?.click();
        if (!window.HubAccessPreview.readOnly()) storage(host, client);
      } catch (error) {
        host.innerHTML =
          '<div class="ui-failure" role="alert">No se pudo actualizar el resumen.<button data-refresh>Reintentar</button></div>';
      }
    }
    host.onclick = (e) => {
      const button = e.target.closest("button");
      if (!button) return;
      if (button.hasAttribute("data-task")) {
        const open = button.getAttribute("aria-expanded") === "false";
        selectedTask = open ? button.dataset.task : null;
        for (const tab of host.querySelectorAll("[data-task]")) {
          const selected = tab === button && open;
          tab.setAttribute("aria-expanded",String(selected));
          host.querySelector("#tasks-" + tab.dataset.task).hidden = !selected;
        }
        return;
      }
      if (button.hasAttribute("data-refresh")) return HubUI.busy(button, load);
      const { go, stage, id, filter, section } = button.dataset;
      if (go) HubUI.navigate(go, { stage, projectId: id, filter, section, reset: !id });
    };
    return load();
  }
  window.HubHome = { render };
})();
