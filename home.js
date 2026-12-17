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
    const label = materials
      ? p.total
        ? "Por comprar"
        : "Sin lista de compra"
      : p.client_name || "Cliente por definir";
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
      (materials ? "materials" : "projects") +
      '" data-id="' +
      esc(p.id) +
      '"><i style="background:' +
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
      "</section>"
    );
  }
  function overview(projects, materialsOK) {
    const pending = projects.filter((p) => p.pending && p.total > p.bought);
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
      '<section class="overview"><div class="overview-summary">' +
      primary +
      purchase +
      '</div><div class="overview-stages">' +
      stats.join("") +
      '</div><div class="overview-panels">' +
      panel(
        "Próximas entregas",
        "calendar",
        "Calendario",
        projects,
        "Aún no hay proyectos activos.",
      ) +
      (materialsOK
        ? panel(
            "Materiales por resolver",
            "materials",
            "Ver listas",
            pending,
            "No hay compras pendientes.",
          )
        : "") +
      "</div>" +
      '<footer class="overview-storage">' +
      icon("hdd-stack") +
      '<div><strong>Archivos del Hub</strong><small>Estimación de adjuntos del taller sobre 1 GB de referencia.</small></div><div id="storage">Calculando…</div><button data-refresh class="secondary" title="Actualizar resumen">' +
      icon("arrow-clockwise") +
      " Actualizar</button></footer></section>"
    );
  }
  function render(host, client) {
    host.innerHTML = loading("Cargando el resumen del taller…");
    async function load() {
      try {
        const projects = HubUI.visibleProjects(await pages(
          () =>
            client
              .from("hub_projects")
              .select("id,name,client_name,status,delivery_date,color")
              .is("archived_at", null)
              .order("delivery_date", { ascending: true, nullsFirst: false })
              .order("id"),
          host,
        ));
        const byId = new Map(
          projects.map((p) => [p.id, Object.assign(p, { bought: 0, total: 0, pending: true })]),
        );
        let materialsOK = true;
        try {
          for (let i = 0; i < projects.length; i += 100) {
            const ids = projects.slice(i, i + 100).map((p) => p.id);
            const [cards, items] = await Promise.all([
              pages(
                () =>
                  client
                    .from("hub_project_materials")
                    .select("project_id,status")
                    .in("project_id", ids)
                    .order("project_id"),
                host,
              ),
              pages(
                () =>
                  client
                    .from("hub_project_material_items")
                    .select("project_id,purchased")
                    .in("project_id", ids)
                    .order("id"),
                host,
              ),
            ]);
            for (const c of cards) byId.get(c.project_id).pending = c.status !== "listo";
            for (const item of items) {
              const p = byId.get(item.project_id);
              p.total++;
              if (item.purchased) p.bought++;
            }
          }
        } catch {
          materialsOK = false;
        }
        if (!host.isConnected) return;
        host.innerHTML = overview(projects, materialsOK);
        if (!window.HubAccessPreview.readOnly()) storage(host, client);
      } catch (error) {
        host.innerHTML =
          '<div class="ui-failure" role="alert">No se pudo actualizar el resumen.<button data-refresh>Reintentar</button></div>';
      }
    }
    host.onclick = (e) => {
      const button = e.target.closest("button");
      if (!button) return;
      if (button.hasAttribute("data-refresh")) return HubUI.busy(button, load);
      const { go, stage, id, filter } = button.dataset;
      if (go) HubUI.navigate(go, { stage, projectId: id, filter });
    };
    load();
  }
  window.HubHome = { render };
})();
