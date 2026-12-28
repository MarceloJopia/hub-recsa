(function () {
  "use strict";
  // Ambas listas usan el mismo editor. El ID del formulario mantiene el borrador
  // al refrescar la lista, incluso si otra persona añade o quita una fila.
  function nameButton(item) {
    return (
      '<button class="material-name-edit" type="button" data-action="edit-material-name" data-item-id="' +
      HubUI.escape(item.id) +
      '" title="Editar nombre" aria-label="Editar nombre de ' +
      HubUI.escape(item.name) +
      '">' +
      HubUI.icon("pencil") +
      "</button>"
    );
  }

  async function renameItem(db, item, value) {
    const name = value.trim();
    if (!name || name.length > 160) throw Error("Escribe un nombre de hasta 160 caracteres.");
    if (name === item.name) return false;
    const { error, data } = await db
      .from("hub_project_material_items")
      .update({ name })
      .eq("project_id", item.project_id)
      .eq("id", item.id)
      .eq("name", item.name)
      .select("id")
      .maybeSingle();
    if (error) throw Error("No se pudo guardar el nombre. Vuelve a intentarlo.");
    if (!data) throw Error("El material cambió o se eliminó. Cancela y revisa la lista.");
    item.name = name;
    return true;
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { nameButton, renameItem };
    return;
  }

  function createNameEditor() {
    let editing = null;
    function row(item) {
      if (!editing || editing.id !== item.id) return "";
      return (
        '<li class="material-name-row"><form class="material-name-form" id="renameMaterial-' +
        HubUI.escape(item.id) +
        '"><input name="materialName" aria-label="Nombre del material" required maxlength="160" value="' +
        HubUI.escape(editing.name) +
        '"><button type="submit" title="Guardar nombre" aria-label="Guardar nombre">' +
        HubUI.icon("check-lg") +
        '</button><button type="button" title="Cancelar edición" aria-label="Cancelar edición">' +
        HubUI.icon("x-lg") +
        '</button><small role="alert" hidden></small></form></li>'
      );
    }
    function open(button, items, db, draw, refresh) {
      const item = items.find((x) => String(x.id) === button.dataset.itemId);
      if (!item) return;
      if (editing) {
        const current = document.getElementById("renameMaterial-" + editing.id);
        if (current) {
          current.elements.materialName.focus();
          return;
        }
      }
      const list = button.closest("ul");
      editing = item;
      draw();
      const form = document.getElementById("renameMaterial-" + item.id);
      if (!form) return;
      const input = form.elements.materialName;
      const save = form.querySelector('button[type="submit"]');
      const cancel = form.querySelector('button[type="button"]');
      const message = form.querySelector("small");
      function close() {
        if (!form.isConnected || editing !== item) return;
        editing = null;
        draw();
        list
          .querySelector(
            '[data-action="edit-material-name"][data-item-id="' + CSS.escape(item.id) + '"]',
          )
          ?.focus({ preventScroll: true });
      }
      cancel.onclick = close;
      form.onkeydown = (event) => {
        if (event.key !== "Escape" || event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (!save.disabled) close();
      };
      form.onsubmit = (event) => {
        event.preventDefault();
        event.stopPropagation();
        HubUI.busy(save, async () => {
          cancel.disabled = input.readOnly = true;
          message.hidden = true;
          try {
            const previous = item.name;
            const changed = await renameItem(db, item, input.value);
            if (!form.isConnected || editing !== item) return;
            close();
            if (changed) {
              const saved = {...item};
              await refresh();
              HubUI.notify("Nombre actualizado.", false, async () => {
                if (window.HubAccessPreview.readOnly()) throw Error();
                await renameItem(db, saved, previous);
                await refresh();
              });
            }
          } catch (error) {
            message.textContent = error.message || "No se pudo guardar. Inténtalo de nuevo.";
            message.hidden = false;
            input.focus();
          } finally {
            cancel.disabled = input.readOnly = false;
          }
        });
      };
      input.focus({ preventScroll: true });
      input.select();
    }
    return { row, open, reset: () => (editing = null) };
  }

  function createController() {
    const nameEditor = createNameEditor();
    let request = 0,
      query = "",
      order = "priority",
      filter = "pending";

    var host = null,
      client = null,
      projects = [],
      cardsByProject = {},
      itemsByProject = {},
      activeProjectId = null,
      realtimeChannel = null,
      reloadTimer = null,
      showAddForm = false,
      showAddLink = false,
      pendingAddName = "",
      pendingAddLink = "";
    var pageMessage = "",
      pageMessageIsError = false,
      modalMessage = "",
      modalMessageIsError = false;
    var statusMeta = {
      pendiente: { label: "Pendiente", className: "pending" },
      por_comprar: { label: "Por comprar", className: "buying" },
      listo: { label: "Listo", className: "ready" },
    };

    function esc(value) {
      return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
      });
    }
    function projectColor(value) {
      return /^#[0-9a-f]{6}$/i.test(String(value || "")) ? String(value).toUpperCase() : "#FF7A59";
    }
    function normalizeLink(value) {
      var raw = String(value || "").trim();
      if (!raw) return "";
      try {
        var url = new URL(raw);
        if (url.protocol !== "http:" && url.protocol !== "https:") return false;
        return url.href;
      } catch (error) {
        return false;
      }
    }
    function statusInfo(value) {
      return statusMeta[value] || statusMeta.pendiente;
    }
    function projectById(id) {
      return (
        projects.find(function (project) {
          return String(project.id) === String(id);
        }) || null
      );
    }
    function projectCard(id) {
      return cardsByProject[String(id)] || { project_id: id, status: "pendiente" };
    }
    function projectItems(id) {
      return itemsByProject[String(id)] || [];
    }
    function setMessage(message, isError, isModal) {
      if (isModal) {
        modalMessage = message;
        modalMessageIsError = !!isError;
      } else {
        pageMessage = message;
        pageMessageIsError = !!isError;
      }
      draw();
    }
    function pageShell() {
      host.innerHTML =
        '<section class="materials-page">' +
        '<div class="materials-toolbar"><div class="ui-filter">' +
        HubUI.search("filterMaterials", "Buscar proyecto o material") +
        '<select aria-label="Estado de compra" id="materialState"><option value="all">Todos los estados</option><option value="pending">Por comprar</option><option value="listo">Listos</option></select>' +
        '<select aria-label="Ordenar materiales" id="purchaseOrder"><option value="priority">Por urgencia</option><option value="name">Por nombre</option></select></div><span class="materials-project-count" id="materialsProjectCount">Cargando…</span></div>' +
        '<div class="materials-notice" id="materialsPageNotice" role="status" hidden></div>' +
        '<div class="materials-grid" id="materialsGrid"><div class="materials-loading" role="status"><span class="ui-spinner"></span> Cargando listas…</div></div>' +
        '<div class="materials-modal-host" id="materialsModalHost"></div>' +
        "</section>";
      host.querySelector("#materialState").value = filter;
      host.querySelector("#purchaseOrder").value = order;
      host.oninput = (e) => {
        if (e.target.id === "filterMaterials") {
          query = e.target.value;
          draw();
        }
      };
      host.onclick = handleClick;
      host.onchange = handleChange;
      host.onsubmit = handleSubmit;
      host.onkeydown = function (event) {
        if (event.key === "Escape" && activeProjectId) {
          if (!HubUI.allowClose(host.querySelector("#materialsModalHost"))) return;
          activeProjectId = null;
          modalMessage = "";
          draw();
          return;
        }
        var card = event.target.closest('.materials-card[role="button"]');
        if (card && event.target === card && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          activeProjectId = card.dataset.id;
          showAddForm = false;
          showAddLink = false;
          pendingAddName = "";
          pendingAddLink = "";
          modalMessage = "";
          modalMessageIsError = false;
          draw();
        }
      };
    }

    function itemIcon() {
      return HubUI.icon("link-45deg");
    }

    function boughtCount(list) {
      return list.filter(function (item) {
        return item.purchased === true;
      }).length;
    }
    function purchaseDates(project) {
      const stages = HubUI.stageTimelineFor(project);
      const saved = project.stage_timelines || {};
      const installation = HubUI.installationStart(project);
      const dates = [
        ["Fabricación", stages.in_progress?.start_date || saved.in_progress?.start_date, !saved.in_progress?.start_date],
        ["Instalación", stages.done?.start_date || installation, !installation],
        ["Entrega", project.delivery_date, false],
      ];
      return '<dl class="purchase-dates">' + dates.map(([label, date, estimated]) => {
        const value = date
          ? `<time datetime="${esc(date)}">${esc(HubUI.dateLabel(date))}</time>`
          : "Sin fecha";
        const note = estimated && date ? "<small>Estimada</small>" : "";
        return `<div><dt>${label}</dt><dd>${value}${note}</dd></div>`;
      }).join("") + "</dl>";
    }
    function cardMarkup(project) {
      var id = String(project.id),
        list = projectItems(id),
        bought = boughtCount(list),
        progress = list.length ? Math.round((bought / list.length) * 100) : 0;
      var card = projectCard(id),
        state = statusInfo(card.status),
        color = projectColor(project.color);
      return (
        '<article class="materials-card" role="button" tabindex="0" aria-label="Abrir lista de materiales de ' +
        esc(project.name) +
        '" data-action="open-card" data-id="' +
        esc(id) +
        '" style="--project-color:' +
        color +
        '">' +
        '<div class="materials-card-top"><span class="materials-status ' +
        state.className +
        '">' +
        state.label +
        '</span><span class="materials-card-dot" style="background-color:' +
        color +
        '" aria-label="Color del proyecto" title="Color del proyecto"></span></div>' +
        "<h2>" +
        esc(project.name) +
        "</h2>" +
        (order === "priority" && bought < list.length && project.priority.date
          ? `<p class="purchase-priority ${project.priority.date < HubUI.localDate() ? "past" : ""}">${esc(project.priority.label)} · ${esc(HubUI.due(project.priority.date))}</p>` : "") +
        (project.description
          ? '<p class="materials-card-description">' + esc(project.description) + "</p>"
          : '<p class="materials-card-description muted">Sin descripción del proyecto.</p>') +
        purchaseDates(project) +
        '<div class="materials-card-progress"><div class="materials-progress-track"><span style="width:' +
        progress +
        '%"></span></div><small>' +
        (list.length
          ? bought + "/" + list.length + " artículos comprados"
          : "0/0 artículos comprados") +
        "</small></div>" +
        '<span class="materials-open-card" aria-hidden="true">Abrir lista <span aria-hidden="true">→</span></span>' +
        "</article>"
      );
    }

    function itemMarkup(item) {
      const editor = nameEditor.row(item);
      if (editor) return editor;
      var link = normalizeLink(item.link);
      var linkControl =
        '<button class="materials-item-link' +
        (link ? " has-link" : "") +
        '" type="button" data-action="edit-link" data-id="' +
        esc(item.id) +
        '" title="' +
        (link ? "Cambiar enlace del material" : "Agregar enlace al material") +
        '" aria-label="' +
        (link ? "Cambiar enlace del material" : "Agregar enlace al material") +
        '">' +
        itemIcon() +
        "</button>";
      var openLink = link
        ? '<a class="materials-item-open-link" href="' +
          esc(link) +
          '" target="_blank" rel="noopener noreferrer" title="Abrir enlace del material" aria-label="Abrir enlace del material">↗</a>'
        : "";
      return (
        '<li class="materials-item' +
        (item.purchased ? " purchased" : "") +
        '">' +
        '<label class="materials-item-name"><input type="checkbox" ' + (window.HubAccessPreview?.readOnly() ? "disabled " : "") + 'data-action="toggle-item" data-id="' +
        esc(item.id) +
        '" ' +
        (item.purchased ? "checked" : "") +
        "><span>" +
        esc(item.name) +
        "</span></label>" +
        '<div class="materials-item-tools">' +
        nameButton(item) +
        linkControl +
        openLink +
        '<button class="materials-item-delete" type="button" data-action="delete-item" data-id="' +
        esc(item.id) +
        '" aria-label="Eliminar material" title="Eliminar material">×</button></div>' +
        "</li>"
      );
    }
    function modalMarkup(project) {
      var id = String(project.id),
        list = projectItems(id),
        card = projectCard(id),
        state = statusInfo(card.status);
      var bought = boughtCount(list),
        percent = list.length ? Math.round((bought / list.length) * 100) : 0;
      var complete = list.length > 0 && bought === list.length;
      var statusControl;
      if (list.length) {
        statusControl =
          '<div class="materials-status-readonly"><span class="materials-status ' +
          state.className +
          '">' +
          state.label +
          "</span><small>El estado se actualiza automáticamente.</small></div>";
      } else {
        statusControl =
          '<label class="materials-status-field">Estado de materiales<select data-action="status" data-project-id="' +
          esc(id) +
          '">' +
          '<option value="pendiente" ' +
          (card.status === "pendiente" ? "selected" : "") +
          ">Pendiente</option>" +
          '<option value="por_comprar" ' +
          (card.status === "por_comprar" ? "selected" : "") +
          ">Por comprar</option>" +
          "</select><small>Al agregar un artículo, pasará a “Por comprar”.</small></label>";
      }
      var progress = list.length ? bought + "/" + list.length + " elementos" : "0 elementos";
      var itemsMarkup = list.length
        ? list.map(itemMarkup).join("")
        : '<li class="materials-checklist-empty">Agrega los materiales y accesorios que hay que comprar para este proyecto.</li>';
      var addControl = showAddForm
        ? '<form class="materials-add-form" id="materialsAddForm" data-project-id="' +
          esc(id) +
          '">' +
          '<div class="materials-add-row"><input name="name" aria-label="Nombre del material" maxlength="160" required placeholder="Añade un elemento" value="' +
          esc(pendingAddName) +
          '" autofocus>' +
          '<button class="materials-add-link-toggle" type="button" data-action="toggle-add-link" aria-expanded="' +
          showAddLink +
          '" title="Agregar enlace de referencia" aria-label="Agregar enlace de referencia">' +
          itemIcon() +
          "</button>" +
          '<button class="materials-add-button" type="submit">Añadir</button><button class="materials-add-cancel" type="button" data-action="cancel-add">Cancelar</button></div>' +
          (showAddLink
            ? '<label class="materials-add-link-field"><span>Enlace de referencia (opcional)</span><input name="link" type="url" maxlength="2048" placeholder="https://..." value="' +
              esc(pendingAddLink) +
              '"></label>'
            : "") +
          "</form>"
        : '<button class="materials-add-toggle" type="button" data-action="add-item">＋ Añade un elemento</button>';
      return (
        '<div class="materials-modal-backdrop">' +
        '<section class="materials-modal" data-project-id="' +
        esc(id) +
        '" role="dialog" aria-modal="true" aria-labelledby="materialsModalTitle">' +
        '<button class="materials-modal-close" type="button" data-action="close-modal" aria-label="Cerrar">×</button>' +
        '<div class="materials-modal-heading"><div><span class="materials-modal-eyebrow">MATERIALES DEL PROYECTO</span><h2 id="materialsModalTitle">' +
        esc(project.name) +
        '</h2><button class="quick-dates" data-route="projects" type="button">Abrir proyecto</button></div>' +
        statusControl +
        "</div>" +
        '<section class="materials-checklist-panel">' +
        '<div class="materials-checklist-heading">' +
        '<span class="materials-checklist-check' +
        (complete ? " complete" : "") +
        '" aria-label="' +
        (complete ? "Lista completa" : "Lista pendiente") +
        '">' +
        (complete ? "✓" : "") +
        "</span>" +
        '<div class="materials-checklist-title"><h3>Lista de materiales</h3><small>' +
        progress +
        "</small></div>" +
        '<strong class="materials-checklist-percent">' +
        percent +
        "%</strong>" +
        MaterialPrint.button(list.length) +
        "</div>" +
        '<div class="materials-checklist-progress" role="progressbar" aria-valuenow="' +
        percent +
        '" aria-valuemin="0" aria-valuemax="100" aria-label="Avance de compra"><span style="width:' +
        percent +
        '%"></span></div>' +
        '<div class="materials-modal-notice" id="materialsModalNotice" role="status" ' +
        (modalMessage ? "" : "hidden") +
        ">" +
        esc(modalMessage) +
        "</div>" +
        '<ul class="materials-checklist">' +
        itemsMarkup +
        "</ul>" +
        addControl +
        "</section>" +
        '<p class="materials-modal-footnote">Marca cada artículo al comprarlo. Usa el lápiz para cambiar el nombre y el vínculo para guardar el enlace del producto.</p>' +
        "</section></div>"
      );
    }
    function draw() {
      if (!host) return;
      var grid = host.querySelector("#materialsGrid");
      if (!grid) return;
      var counter = host.querySelector("#materialsProjectCount");
      const visible = projects.filter((p) => {
        const items = projectItems(p.id);
        if (!items.length) return false;
        const state = items.some(item => !item.purchased) ? "pending" : "listo";
        return (
          (filter === "all" || filter === state) &&
          HubUI.matches(query, p.name, p.client_name, ...items.map((i) => i.name))
        );
      });
      if (counter)
        counter.textContent = visible.length + (visible.length === 1 ? " proyecto" : " proyectos");
      var notice = host.querySelector("#materialsPageNotice");
      if (notice) {
        notice.textContent = pageMessage;
        notice.className = "materials-notice" + (pageMessageIsError ? " error" : "");
        notice.hidden = !pageMessage;
      }
      if (pageMessageIsError && !projects.length) {
        grid.innerHTML =
          '<div class="ui-failure"><button data-action="retry-materials">Reintentar</button></div>';
      } else {
        var ordered = visible.slice().sort(function (a, b) {
          if (order === "name") return a.name.localeCompare(b.name, "es");
          return Number(a.complete) - Number(b.complete) || HubUI.byPriority(a,b);
        });
        const markup =
          ordered.map(cardMarkup).join("") ||
          (query || filter !== "all"
            ? '<div class="ui-empty">No hay listas que coincidan con tu búsqueda o estado.<button data-action="clear-materials">Ver todas</button></div>'
            : '<div class="materials-empty">Aún no hay listas de compra. Agrega materiales desde Proyectos para verlos aquí.</div>');
        if (grid.rendered !== markup) {
          grid.innerHTML = markup;
          grid.rendered = markup;
        }
      }
      var modalHost = host.querySelector("#materialsModalHost");
      var active = activeProjectId ? projectById(activeProjectId) : null;
      renderModal(modalHost, active);
    }

    function renderModal(modalHost, active) {
      if (!modalHost) return;
      if (!active) {
        nameEditor.reset();
        if (modalHost.firstChild && history.state?.projectId) history.replaceState({}, "", location.href);
        if (modalHost.firstChild) modalHost.innerHTML = "";
        return;
      }
      var current = modalHost.querySelector(".materials-modal");
      if (current && current.dataset.projectId === String(active.id)) {
        var template = document.createElement("template");
        template.innerHTML = modalMarkup(active);
        var next = template.content.querySelector(".materials-modal");
        if (!next) return;
        HubUI.patchDialog(current, next);
        return;
      }
      modalHost.innerHTML = modalMarkup(active);
    }

    function showUnavailable(message) {
      if (activeProjectId && projectById(activeProjectId)) {
        modalMessage = message;
        modalMessageIsError = true;
      } else {
        pageMessage = message;
        pageMessageIsError = true;
      }
      draw();
    }

    function scheduleRealtimeReload() {
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(function () {
        if (host) load();
      }, 300);
    }
    function subscribeRealtime() {
      if (!client || !client.channel) return;
      realtimeChannel = client
        .channel("hub-project-materials-" + Date.now())
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "hub_project_materials" },
          scheduleRealtimeReload,
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "hub_project_material_items" },
          scheduleRealtimeReload,
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "hub_projects" },
          scheduleRealtimeReload,
        )
        .subscribe(host.watchSync?.("materials"));
    }
    function destroy() {
      if (reloadTimer) {
        clearTimeout(reloadTimer);
        reloadTimer = null;
      }
      if (realtimeChannel && client && client.removeChannel) client.removeChannel(realtimeChannel);
      realtimeChannel = null;
      host = null;
      client = null;
      activeProjectId = null;
      showAddForm = false;
    }
    async function load() {
      if (!host) return;
      const seq = ++request;
      try {
        const result = await HubUI.fetchRows(() =>
          client
            .from("hub_projects")
            .select("id,name,client_name,description,color,start_date,sale_date,delivery_date,stage_timelines,status")
            .is("archived_at", null)
            .order("created_at", { ascending: true })
            .order("id"),
        );
        if (seq !== request || !host) return;
        if (result.error) throw result.error;
        const list = HubUI.visibleProjects(result.data || []),
          ids = list.map((p) => p.id);
        const cards = {},
          items = {};
        for (let i = 0; i < ids.length; i += 100) {
          const group = ids.slice(i, i + 100);
          const [statuses, rows] = await Promise.all([
            client
              .from("hub_project_materials")
              .select("project_id,status,updated_at")
              .in("project_id", group),
            HubUI.fetchRows(() =>
              client
                .from("hub_project_material_items")
                .select("id,project_id,name,link,purchased,sort_order,created_at")
                .in("project_id", group)
                .order("sort_order", { ascending: true })
                .order("created_at", { ascending: true })
                .order("id"),
            ),
          ]);
          if (seq !== request || !host) return;
          if (statuses.error || rows.error) throw statuses.error || rows.error;
          for (const card of statuses.data) cards[card.project_id] = card;
          for (const row of rows.data) (items[row.project_id] ??= []).push(row);
        }
        projects = list;
        cardsByProject = cards;
        itemsByProject = items;
        for (const p of projects) {
          p.priority = HubUI.purchasePriority(p);
          p.complete = projectItems(p.id).every(i => i.purchased);
        }
        pageMessage = "";
        pageMessageIsError = false;
        if (activeProjectId && !projectById(activeProjectId)) {
          activeProjectId = null;
          HubUI.notify("Este proyecto ya no está activo.", true);
        }
        draw();
      } catch (error) {
        if (seq === request && host)
          showUnavailable(
            "No se pudieron actualizar las listas. Revisa la conexión e inténtalo de nuevo.",
          );
      }
    }

    async function refreshKeepingOpen() {
      await load();
    }
    async function handleSubmit(event) {
      if (window.HubAccessPreview?.readOnly()) return event.preventDefault();
      if (!event.target.matches("#materialsAddForm")) return;
      event.preventDefault();
      var form = event.target,
        projectId = form.dataset.projectId;
      var data = new FormData(form),
        name = String(data.get("name") || "").trim(),
        rawLink = String(data.get("link") || "").trim(),
        link = normalizeLink(rawLink);
      if (!name) return;
      if (link === false) {
        pendingAddName = name;
        pendingAddLink = rawLink;
        setMessage("Ingresa un enlace que comience con http:// o https://.", true, true);
        return;
      }
      pendingAddName = name;
      pendingAddLink = rawLink;
      var button = form.querySelector('button[type="submit"]');
      if (button.disabled) return;
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      try {
        var result = await client.from("hub_project_material_items").insert({
          project_id: projectId,
          name: name,
          link: link || null,
          purchased: false,
          sort_order: projectItems(projectId).length,
        });
        if (result.error) throw result.error;
        showAddForm = false;
        showAddLink = false;
        pendingAddName = "";
        pendingAddLink = "";
        modalMessage = "Artículo agregado. El estado quedó en “Por comprar”.";
        modalMessageIsError = false;
        await refreshKeepingOpen();
      } catch (error) {
        console.error("No se pudo agregar el artículo:", error);
        setMessage(
          error.message || "No se pudo agregar el artículo. Revisa la conexión.",
          true,
          true,
        );
      } finally {
        button.disabled = false;
        button.removeAttribute("aria-busy");
      }
    }

    async function handleChange(event) {
      var target = event.target;
      if (target.id === "purchaseOrder") {
        order = target.value;
        draw();
        return;
      }
      if (target.id === "materialState") {
        filter = target.value;
        draw();
        return;
      }
      if (window.HubAccessPreview?.readOnly()) return;
      if (target.matches('[data-action="toggle-item"]')) {
        const value = target.checked;
        target.disabled = true;
        target.setAttribute("aria-busy", "true");
        try {
          var result = await client
            .from("hub_project_material_items")
            .update({ purchased: value })
            .eq("id", target.dataset.id).select("id").single();
          if (result.error) throw result.error;
          modalMessage = "Lista actualizada.";
          modalMessageIsError = false;
          await refreshKeepingOpen();
          if (host) HubUI.materialUndo(client, target.dataset.id, value, refreshKeepingOpen);
        } catch (error) {
          target.checked = !value;
          console.error("No se pudo actualizar el artículo:", error);
          setMessage(error.message || "No se pudo guardar el check de compra.", true, true);
        } finally {
          target.disabled = false;
          target.removeAttribute("aria-busy");
        }
        return;
      }
      if (target.matches('[data-action="status"]')) {
        var projectId = target.dataset.projectId;
        if (projectItems(projectId).length) return;
        var status = target.value;
        if (status !== "pendiente" && status !== "por_comprar") return;
        target.disabled = true;
        target.setAttribute("aria-busy", "true");
        try {
          var update = await client
            .from("hub_project_materials")
            .update({ status: status })
            .eq("project_id", projectId);
          if (update.error) throw update.error;
          modalMessage = "Estado actualizado.";
          modalMessageIsError = false;
          await refreshKeepingOpen();
        } catch (error) {
          console.error("No se pudo cambiar el estado:", error);
          setMessage(error.message || "No se pudo actualizar el estado de materiales.", true, true);
        } finally {
          target.disabled = false;
          target.removeAttribute("aria-busy");
        }
      }
    }

    async function handleClick(event) {
      if (event.target.closest("[data-route=projects]")) return HubUI.navigate("projects",{ projectId:activeProjectId, section:"shopping" });
      if ((event.target.matches(".materials-modal-backdrop") || event.target.closest('[data-action="close-modal"]')) &&
          !HubUI.allowClose(host.querySelector("#materialsModalHost"))) return;
      if (event.target.closest('[data-action="retry-materials"]'))
        return HubUI.busy(event.target, load);
      if (event.target.closest('[data-action="clear-materials"]')) {
        filter = "all";
        query = "";
        host.querySelector("#materialState").value = "all";
        host.querySelector("#filterMaterials").value = "";
        draw();
        return;
      }
      if (event.target.classList && event.target.classList.contains("materials-modal-backdrop")) {
        activeProjectId = null;
        modalMessage = "";
        draw();
        return;
      }
      var button = event.target.closest("[data-action]");
      if (!button) return;
      var action = button.dataset.action;
      if (action === "print-materials")
        return MaterialPrint.download(button, projectById(activeProjectId), projectItems(activeProjectId));
      if (window.HubAccessPreview?.readOnly() && !["open-card","close-modal"].includes(action)) return;
      if (action === "open-card") {
        activeProjectId = button.dataset.id;
        showAddForm = false;
        showAddLink = false;
        pendingAddName = "";
        pendingAddLink = "";
        modalMessage = "";
        modalMessageIsError = false;
        draw();
        return;
      }
      if (action === "close-modal") {
        activeProjectId = null;
        showAddForm = false;
        showAddLink = false;
        pendingAddName = "";
        pendingAddLink = "";
        modalMessage = "";
        draw();
        return;
      }
      if (action === "add-item") {
        showAddForm = true;
        showAddLink = false;
        pendingAddName = "";
        pendingAddLink = "";
        modalMessage = "";
        modalMessageIsError = false;
        draw();
        var nameInput = host.querySelector('#materialsAddForm [name="name"]');
        if (nameInput) nameInput.focus();
        return;
      }
      if (action === "cancel-add") {
        showAddForm = false;
        showAddLink = false;
        pendingAddName = "";
        pendingAddLink = "";
        modalMessage = "";
        draw();
        return;
      }
      if (action === "toggle-add-link") {
        var form = host.querySelector("#materialsAddForm");
        if (form) {
          pendingAddName = form.elements.name.value;
          pendingAddLink = form.elements.link ? form.elements.link.value : "";
        }
        showAddLink = !showAddLink;
        draw();
        var nextFocus = host.querySelector(
          showAddLink ? '#materialsAddForm [name="link"]' : '#materialsAddForm [name="name"]',
        );
        if (nextFocus) nextFocus.focus();
        return;
      }
      if (action === "edit-material-name") {
        modalMessage = "";
        nameEditor.open(button, projectItems(activeProjectId), client, draw, () => {
          modalMessage = "Nombre actualizado.";
          modalMessageIsError = false;
          return refreshKeepingOpen();
        });
        return;
      }
      if (action === "edit-link") {
        var itemId = button.dataset.id,
          item = null;
        Object.keys(itemsByProject).some(function (key) {
          item =
            itemsByProject[key].find(function (row) {
              return String(row.id) === String(itemId);
            }) || null;
          return !!item;
        });
        if (!item) return;
        var entered = window.prompt(
          "Enlace de referencia (deja vacío para quitarlo):",
          item.link || "",
        );
        if (entered === null) return;
        var link = normalizeLink(entered);
        if (link === false) {
          setMessage("Ingresa un enlace que comience con http:// o https://.", true, true);
          return;
        }
        button.disabled = true;
        try {
          var result = await client
            .from("hub_project_material_items")
            .update({ link: link || null })
            .eq("id", itemId);
          if (result.error) throw result.error;
          modalMessage = link ? "Enlace guardado." : "Enlace eliminado.";
          modalMessageIsError = false;
          await refreshKeepingOpen();
        } catch (error) {
          console.error("No se pudo guardar el enlace:", error);
          setMessage(error.message || "No se pudo guardar el enlace.", true, true);
        }
        return;
      }
      if (action === "delete-item") {
        if (!window.confirm("¿Eliminar este material de la lista?")) return;
        button.disabled = true;
        try {
          var result = await client
            .from("hub_project_material_items")
            .delete()
            .eq("id", button.dataset.id);
          if (result.error) throw result.error;
          modalMessage = "Artículo eliminado.";
          modalMessageIsError = false;
          await refreshKeepingOpen();
        } catch (error) {
          console.error("No se pudo eliminar el artículo:", error);
          setMessage(error.message || "No se pudo eliminar el artículo.", true, true);
        }
      }
    }

    function render(container, supabaseClient, options = {}) {
      destroy();
      host = container;
      client = supabaseClient || null;
      projects = [];
      cardsByProject = {};
      itemsByProject = {};
      activeProjectId = null;
      showAddForm = false;
      showAddLink = false;
      pendingAddName = "";
      pendingAddLink = "";
      pageMessage = "";
      pageMessageIsError = false;
      modalMessage = "";
      modalMessageIsError = false;
      filter = options.filter || options.saved?.filter || "pending";
      query = options.saved?.query || "";
      order = options.saved?.order || "priority";
      host.snapshot = () => ({ filter, query, order });
      activeProjectId = options.projectId || null;
      pageShell();
      host.querySelector("#filterMaterials").value = query;
      subscribeRealtime();
      load().then(() => host?.restorePosition?.());
    }

    return { render, destroy };
  }
  let current;
  function destroy() {
    current?.destroy();
    current = null;
  }
  window.HubMaterials = {
    nameButton,
    createNameEditor,
    destroy,
    render(...args) {
      destroy();
      current = createController();
      current.render(...args);
    },
  };
})();
