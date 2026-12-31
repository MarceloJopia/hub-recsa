(function () {
  "use strict";
  function createController() {
    const readOnly = window.HubAccessPreview?.readOnly() === true;
    const isBase = HubUI.baseFile;

    let boardQuery = "",
      boardStage = "all",
      detailRequest = 0,
      detailLoading = false;
    const STATUSES = HubUI.stages;
    const visibleStages = readOnly ? STATUSES.filter(s => s.id !== "backlog") : STATUSES;
    const nameEditor = HubMaterials.createNameEditor();
    var projects = [],
      client = null,
      authUser = null,
      host = null,
      loadToken = 0,
      mode = "board",
      shiftPeriods = 0,
      ganttScale = "week",
      ganttMotion = "",
      showForm = false,
      showArchived = false,
      editingId = null,
      errorText = "",
      detailProjectId = null,
      detailPortal = null,
      detailScrollY = 0,
      detailBodyStyles = null,
      projectMaterials = {},
      materialItems = {},
      summaryReady = false,
      projectFilesCount = {},
      detailFiles = [],
      detailHistory = [],
      detailMessage = "",
      detailMessageError = false,
      fileUploadMessage = "",
      fileUploadMessageError = false,
      fileUploadBusy = false,
      descriptionEditing = false,
      descriptionCollapsed = false,
      materialDefinitionsEditing = false,
      materialDefinitionDraft = [],
      materialDefinitionSchemaReady = false,
      materialAddOpen = false,
      inlineProjectEditing = false,
      stageSchemaReady = false,
      projectSignals = {},
      signalsSchemaReady = false,
      signalFormOpen = false,
      expandedGanttProjects = {},
      ganttStartDate = "",
      ganttWindowDays = 0,
      ganttStageFilter = "all",
      stageDrag = null,
      projectBarDrag = null,
      realtimeChannel = null,
      signalRealtimeChannel = null,
      reloadTimer = null,
      renderBatchDepth = 0,
      renderBatchPending = false,
      projectRefreshPromise = null,
      projectRefreshQueued = false,
      projectRefreshMessage = "";
    function projectSignalsFor(p) {
      var id = String((p && p.id) || ""),
        list = Array.isArray(projectSignals[id]) ? projectSignals[id].slice() : [];
      if (!signalsSchemaReady && !list.length) {
        if (p && p.alert_text)
          list.push({
            id: "legacy-alert-" + id,
            project_id: id,
            signal_type: "alert",
            severity: "alert",
            description: p.alert_text,
            resolved_at: null,
            legacy: true,
          });
        if (p && p.ready_for_next_stage && nextStageName(p.status))
          list.push({
            id: "legacy-ready-" + id,
            project_id: id,
            signal_type: "ready",
            description: "Listo para pasar a " + nextStageName(p.status),
            resolved_at: null,
            legacy: true,
          });
      }
      return list;
    }
    function projectActiveSignals(p) {
      return projectSignalsFor(p).filter(function (s) {
        return !s.resolved_at;
      });
    }
    function signalLabel(s) {
      if (s.signal_type === "ready") return "Listo para siguiente etapa";
      if (s.signal_type === "pending") {
        var m = {
          materiales: "Materiales",
          rectificacion: "Rectificación",
          aprobacion: "Aprobación",
          compra: "Compra",
          otro: "Otro",
        };
        return "Pendiente de " + (m[s.pending_category] || "otro");
      }
      return "Alerta";
    }
    function signalIcon(s) {
      return HubUI.icon(s.signal_type === "ready" ? "check2-circle" :
        s.signal_type === "pending" ? "clock-history" : "exclamation-triangle");
    }
    function signalClass(s) {
      return s.signal_type === "ready"
        ? "ready"
        : s.signal_type === "pending"
          ? "pending"
          : "alert-alert";
    }
    function signalMarkers(p, signals = projectActiveSignals(p)) {
      return signals
        .map(function (s) {
          var label = signalLabel(s),
            d = s.description ? " · " + HubNotices.label(s.description) : "";
          return (
            '<span class="project-signal-icon signal-' +
            esc(signalClass(s)) +
            '" title="' +
            esc(label + d) +
            '" aria-label="' +
            esc(label + d) +
            '">' +
            signalIcon(s) +
            "</span>"
          );
        })
        .join("");
    }
    function labelDateTime(value) {
      var date = new Date(value);
      return isNaN(date.getTime())
        ? ""
        : new Intl.DateTimeFormat("es-CL", { dateStyle: "short", timeStyle: "short" }).format(date);
    }
    function renderSignalRow(s, active) {
      var label = signalLabel(s),
        disabled = s.legacy || (authUser && !signalsSchemaReady);
      return (
        '<li class="project-signal-row signal-' +
        esc(signalClass(s)) +
        (active ? " is-active" : " is-resolved") +
        '"><span class="project-signal-row-icon" aria-hidden="true">' +
        signalIcon(s) +
        '</span><div class="project-signal-row-copy"><strong>' +
        esc(label) +
        "</strong>" +
        (s.description ? "<p>" + esc(HubNotices.label(s.description)) + "</p>" : "") +
        (s.created_at ? "<small>" + esc(labelDateTime(s.created_at)) + "</small>" : "") +
        '</div><button type="button" data-action="toggle-project-signal" data-signal-id="' +
        esc(s.id) +
        '" data-signal-active="' +
        (active ? "true" : "false") +
        '" ' +
        (disabled
          ? 'disabled title="Aplica supabase/hub-project-signals.sql para editar señales"'
          : "") +
        ">" +
        (active ? "Desactivar" : "Reactivar") +
        "</button></li>"
      );
    }
    function projectSignalsPanel(p) {
      var list = projectSignalsFor(p),
        active = list.filter(function (s) {
          return !s.resolved_at;
        }),
        resolved = list.filter(function (s) {
          return !!s.resolved_at;
        }),
        next = nextStageName(p.status),
        readyDisabled =
          !next ||
          active.some(function (s) {
            return s.signal_type === "ready";
          });
      var form = signalFormOpen
        ? '<form class="project-signal-form" id="projectSignalForm"><label>Tipo de señal<select name="signal_type" data-action="project-signal-type"><option value="alert">Alerta</option><option value="pending">Pendiente de…</option><option value="ready" ' +
          (readyDisabled ? 'disabled title="Solo disponible cuando hay una etapa siguiente"' : "") +
          ">Listo para siguiente etapa</option></select></label>" +
          '<div data-signal-fields="alert">' +
          '<label>¿Qué se debe advertir?<textarea name="description" maxlength="500" required placeholder="Describe el problema o cambio"></textarea></label></div>' +
          '<div data-signal-fields="pending" hidden>' +
          '<label>Pendiente de<select name="pending_category">' +
          '<option value="materiales">Materiales</option>' +
          '<option value="rectificacion">Rectificación</option>' +
          '<option value="aprobacion">Aprobación</option>' +
          '<option value="compra">Compra</option>' +
          '<option value="otro">Otro</option></select></label>' +
          '<label>Detalle (opcional)<textarea name="pending_description" maxlength="500" placeholder="Agrega un detalle"></textarea></label></div>' +
          '<p data-signal-fields="ready" hidden>Quedará marcado como listo para ' +
          esc(next || "la siguiente etapa") +
          ". El Gantt registrará hoy como fin de la etapa actual sin mover el proyecto.</p>" +
          HubNotices.picker() +
          '<div class="project-signal-form-actions"><button class="project-detail-primary" type="submit" ' +
          (authUser && !signalsSchemaReady
            ? 'disabled title="Aplica supabase/hub-project-signals.sql"'
            : "") +
          '>Activar señal</button><button class="project-detail-cancel" type="button" data-action="cancel-project-signal">Cancelar</button></div></form>'
        : "";
      return (
        '<section class="project-signals-panel"><div class="project-detail-section-head"><h3>Señales y pendientes</h3><button class="project-signal-add" type="button" data-action="new-project-signal" ' +
        (signalFormOpen ? "disabled" : "") +
        ">＋ Añadir</button></div>" +
        (authUser && !signalsSchemaReady
          ? '<p class="project-signals-migration" role="status">Para gestionar señales compartidas, ejecuta <code>supabase/hub-project-signals.sql</code> en Supabase.</p>'
          : "") +
        '<ul class="project-signals-list">' +
        (active.length
          ? active
              .map(function (s) {
                return renderSignalRow(s, true);
              })
              .join("")
          : '<li class="project-signals-empty">No hay señales activas.</li>') +
        "</ul>" +
        (resolved.length
          ? '<details class="project-signals-resolved"><summary>Resueltas (' +
            resolved.length +
            ')</summary><ul class="project-signals-list">' +
            resolved
              .map(function (s) {
                return renderSignalRow(s, false);
              })
              .join("") +
            "</ul></details>"
          : "") +
        form +
        "</section>"
      );
    }
    async function refreshAfterSignal(p, signal, message) {
      HubNotices.refresh();
      if (signal.signal_type !== "ready") return refreshProjectData(message);
      let warning = "";
      try {
        const { data, error } = await client.from("hub_projects")
          .select("id,status,start_date,sale_date,delivery_date,stage_timelines,updated_at")
          .eq("id", p.id).single();
        if (error || data.status !== p.status) throw error || Error("Cambio de etapa");
        const timelines = HubUI.readyTimeline(data, signal.updated_at || signal.created_at);
        if (!timelines) {
          warning = "Revisa las fechas del proyecto y las tandas futuras para ajustar el Gantt.";
        } else {
          const result = await client.from("hub_projects").update({ stage_timelines: timelines })
            .eq("id", data.id).eq("status", data.status).eq("updated_at", data.updated_at)
            .select("id").single();
          if (result.error) throw result.error;
          message += " Fin de etapa actualizado en el Gantt.";
        }
      } catch {
        warning = "No se pudo actualizar el Gantt. Revisa las fechas de la etapa.";
      }
      if (warning) HubUI.notify(message + " " + warning, true);
      await refreshProjectData(warning ? message + " " + warning : message);
    }
    async function saveProjectSignal(e) {
      e.preventDefault();
      var form = e.target,
        p = projects.find(function (x) {
          return String(x.id) === String(detailProjectId);
        });
      if (!p) return;
      var fd = new FormData(form),
        type = String(fd.get("signal_type") || "alert"),
        severity = "alert",
        category = String(fd.get("pending_category") || "materiales"),
        description = String(
          type === "pending" ? fd.get("pending_description") || "" : fd.get("description") || "",
        ).trim();
      if (type === "alert" && !description) {
        var field = form.querySelector('[name="description"]');
        if (field) field.focus();
        return;
      }
      if (
        type === "ready" &&
        (!nextStageName(p.status) ||
          projectActiveSignals(p).some(function (s) {
            return s.signal_type === "ready";
          }))
      ) {
        detailMessage = "Esta señal no está disponible para el proyecto.";
        detailMessageError = true;
        draw();
        return;
      }
      if (!authUser || !signalsSchemaReady) {
        detailMessage =
          "Ejecuta supabase/hub-project-signals.sql en Supabase y vuelve a cargar para habilitar las señales.";
        detailMessageError = true;
        draw();
        return;
      }
      try {
        const { data: signal, error } = await client.from("hub_project_signals").insert({
          project_id: p.id,
          signal_type: type,
          severity: type === "alert" ? severity : null,
          pending_category: type === "pending" ? category : null,
          description: HubNotices.tag(description, fd.getAll("notifyUser")),
          created_by: authUser.id,
        }).select("signal_type,created_at").single();
        if (error) throw error;
        signalFormOpen = false;
        await refreshAfterSignal(p, signal, "Señal activada.");
      } catch (error) {
        detailMessage = error.message || "No se pudo activar la señal.";
        detailMessageError = true;
        draw();
      }
    }
    async function setProjectSignalActive(id, active) {
      var p = projects.find(function (x) {
          return String(x.id) === String(detailProjectId);
        }),
        s =
          p &&
          projectSignalsFor(p).find(function (x) {
            return String(x.id) === String(id);
          });
      if (!p || !s) return;
      if (
        active &&
        s.signal_type === "ready" &&
        projectActiveSignals(p).some(function (x) {
          return x.signal_type === "ready" && String(x.id) !== String(id);
        })
      ) {
        detailMessage = "Ya hay otra señal LISTO activa para este proyecto.";
        detailMessageError = true;
        draw();
        return;
      }
      if (s.legacy) {
        detailMessage = "Aplica supabase/hub-project-signals.sql para gestionar esta señal.";
        detailMessageError = true;
        draw();
        return;
      }
      try {
        const { data: signal, error } = await client
          .from("hub_project_signals")
          .update({ resolved_at: active ? null : new Date().toISOString() })
          .eq("id", id)
          .eq("project_id", p.id).select("signal_type,updated_at").single();
        if (error) throw error;
        if (active) return await refreshAfterSignal(p, signal, "Señal reactivada.");
        HubNotices.refresh();
        await refreshProjectData("Señal desactivada.");
      } catch (error) {
        detailMessage = error.message || "No se pudo actualizar la señal.";
        detailMessageError = true;
        draw();
      }
    }
    function esc(v) {
      return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
        return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
      });
    }
    function safeColor(v) {
      return /^#[0-9a-f]{6}$/i.test(String(v || "")) ? String(v).toUpperCase() : "#FF7A59";
    }
    function blendProjectColor(from, to, ratio) {
      var a = safeColor(from).slice(1),
        b = safeColor(to).slice(1),
        out = "#";
      for (var i = 0; i < 6; i += 2) {
        var x = parseInt(a.slice(i, i + 2), 16),
          y = parseInt(b.slice(i, i + 2), 16);
        out += Math.round(x * (1 - ratio) + y * ratio)
          .toString(16)
          .padStart(2, "0");
      }
      return out.toUpperCase();
    }
    function stageColorPalette(color) {
      var base = safeColor(color);
      return [
        blendProjectColor(base, "#FFFFFF", 0.78),
        blendProjectColor(base, "#FFFFFF", 0.34),
        blendProjectColor(base, "#000000", 0.25),
        blendProjectColor(base, "#777777", 0.4),
      ];
    }
    var PROJECT_COLOR_SWATCHES = [
      ["#FF0000", "Rojo"],
      ["#FF7A59", "Naranjo"],
      ["#FFFF00", "Amarillo"],
      ["#7FFF00", "Verde lima"],
      ["#00C853", "Verde"],
      ["#00D9BD", "Turquesa"],
      ["#0052FF", "Azul"],
      ["#A100E8", "Morado"],
      ["#E600A9", "Fucsia"],
      ["#FFFFFF", "Blanco"],
      ["#111111", "Negro"],
    ];
    function projectColorPickerMarkup(color) {
      var value = safeColor(color);
      return (
        '<div class="project-color-field project-color-picker"><div class="project-color-picker-head"><span>Color del proyecto</span><span class="project-color-current" data-color-preview style="background-color:' +
        value +
        '" title="Color seleccionado"></span></div><input type="hidden" name="color" value="' +
        value +
        '"><div class="project-color-swatches" role="group" aria-label="Colores disponibles">' +
        PROJECT_COLOR_SWATCHES.map(function (item) {
          var selected = item[0].toUpperCase() === value.toUpperCase();
          return (
            '<button type="button" class="project-color-swatch' +
            (selected ? " is-selected" : "") +
            '" data-project-color="' +
            item[0] +
            '" aria-label="' +
            item[1] +
            '" aria-pressed="' +
            selected +
            '" title="' +
            item[1] +
            '"><span style="background-color:' +
            item[0] +
            '"></span></button>'
          );
        }).join("") +
        '<button type="button" class="project-color-custom" data-action="open-custom-project-color" aria-label="Elegir otro color" title="Elegir otro color"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 5v14M5 12h14"/></svg></button><input type="color" class="project-color-native" data-custom-project-color value="' +
        value +
        '" aria-label="Elegir un color personalizado" tabindex="-1"></div><small>También identifica la barra en Calendario.</small></div>'
      );
    }
    function setProjectColor(field, value) {
      if (!field) return;
      var color = safeColor(value),
        hidden = field.querySelector('input[name="color"]'),
        preview = field.querySelector("[data-color-preview]"),
        custom = field.querySelector("[data-custom-project-color]");
      if (hidden && hidden.value !== color) {
        hidden.value = color;
        hidden.form.dataset.changed = "true";
      }
      if (preview) {
        preview.style.backgroundColor = color;
        preview.title = "Color seleccionado: " + color;
      }
      if (custom) custom.value = color;
      field.querySelectorAll("[data-project-color]").forEach(function (button) {
        var selected = button.dataset.projectColor.toUpperCase() === color.toUpperCase();
        button.classList.toggle("is-selected", selected);
        button.setAttribute("aria-pressed", String(selected));
      });
    }
    function parseDate(v) {
      if (!v) return null;
      var p = String(v).split("-").map(Number);
      return p.length === 3 ? new Date(p[0], p[1] - 1, p[2]) : null;
    }
    function labelDate(v) {
      var d = parseDate(v);
      return d
        ? new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "short" }).format(d)
        : "Sin fecha";
    }
    function note() {
      const n = host.querySelector(".project-storage-note");
      if (!n) return;
      n.hidden = !errorText;
      n.classList.toggle("error", !!errorText);
      n.innerHTML = errorText
        ? esc(errorText) + ' <button type="button" data-action="retry-load">Reintentar</button>'
        : "";
    }

    function toolbarActions() {
      if (mode !== "board") return "";
      if (!authUser) return '<button class="project-add-button" disabled>Nuevo proyecto</button>';
      return (
        (showArchived
          ? ""
          : '<button type="button" class="project-add-button" data-action="new">' +
            HubUI.icon("plus-lg") +
            " Nuevo proyecto</button>") +
        '<button type="button" class="project-archive-toggle" data-action="toggle-archive">' +
        (showArchived ? "← Proyectos activos" : HubUI.icon("archive") + " Ver completados") +
        "</button>"
      );
    }

    function handleChange(e) {
      if (readOnly && e.target.matches("[data-change-stage],[data-project-file-input],[data-action=toggle-project-material]")) return;
      var target = e.target,
        action = target && target.dataset && target.dataset.action;
      if (target.id === "filterStage") {
        boardStage = target.value;
        draw();
        return;
      }
      if (target.matches("[data-jump-date]") && target.value) {
        const day = parseDate(target.value);
        if (!day || day.getFullYear() < 1000 || day.getFullYear() > 9999) return;
        if (prefs.gantt === "month") {
          const now = new Date();
          monthOffset = (day.getFullYear() - now.getFullYear()) * 12 + day.getMonth() - now.getMonth();
        } else {
          shiftPeriods = periodsTo(day, ganttScale);
        }
        draw();
        return;
      }
      if (target.matches("[data-periods]")) {
        prefs[ganttScale] = Number(target.value);
        rememberViews();
        return;
      }
      if (target.matches("[data-change-stage]")) {
        const p = projects.find(
          (item) => String(item.id) === (target.dataset.rowId || detailProjectId),
        );
        if (!p || target.value === p.status) return;
        const update = { id: p.id, status: target.value };
        if (stageSchemaReady) update.ready_for_next_stage = false;
        HubUI.busy(target, async () => {
          if (!(await saveProject(update, false))) {
            target.value = p.status;
            HubUI.notify("No se pudo actualizar la etapa.", true);
          }
        });
        return;
      }
      if (target && target.matches("[data-project-file-input]")) {
        if (target.files?.length) uploadProjectFiles(target.files, target.dataset.fileGroup);
        return;
      }
      if (target && target.matches("[data-gantt-stage-filter]")) {
        ganttStageFilter = target.value || "all";
        ganttMotion = "";
        draw();
        return;
      }
      if (target && target.matches('[data-action="project-signal-type"]')) {
        var sf = target.closest("#projectSignalForm"),
          type = target.value;
        sf.querySelectorAll("[data-signal-fields]").forEach(function (group) {
          var visible = group.dataset.signalFields === type;
          group.hidden = !visible;
          group.querySelectorAll('[name="description"]').forEach(function (field) {
            field.required = visible && field.name === "description";
          });
        });
        return;
      }
      if (target && target.matches("[data-custom-project-color]")) {
        setProjectColor(target.closest(".project-color-field"), target.value);
        return;
      }
      if (action === "project-file-category") {
        var customForm = target.closest("#projectFileForm"),
          custom = customForm && customForm.querySelector('[name="category_label"]');
        if (custom) {
          var showCustom = target.value === "otro";
          custom.hidden = !showCustom;
          custom.required = showCustom;
          custom.style.display = showCustom ? "" : "none";
          if (!showCustom) custom.value = "";
        }
        return;
      }
      if (action === "toggle-project-material" && target.dataset.itemId) {
        if (!client) {
          detailMessage = "Inicia sesión para actualizar los materiales.";
          detailMessageError = true;
          draw();
          return;
        }
        HubUI.busy(target, () => updateMaterial(target.dataset.itemId, { purchased: !!target.checked }));
      }
    }

    async function saveInlineProject(e) {
      e.preventDefault();
      var form = e.target,
        fd = new FormData(form),
        p = projects.find(function (x) {
          return String(x.id) === String(detailProjectId);
        });
      if (!p) return;
      var start = String(fd.get("start_date") || ""),
        sale = String(fd.get("sale_date") || ""),
        delivery = String(fd.get("delivery_date") || "");
      if (delivery && start && delivery < start) {
        alert("La fecha de entrega debe ser igual o posterior a la fecha de inicio.");
        return;
      }
      if (delivery && sale && delivery < sale) {
        alert("La fecha de entrega debe ser igual o posterior a la fecha de venta.");
        return;
      }
      var data = {
        id: p.id,
        name: String(fd.get("name") || "").trim(),
        client_name: String(fd.get("client_name") || "").trim(),
        address: String(fd.get("address") || "").trim(),
        start_date: start || null,
        sale_date: sale || null,
        delivery_date: delivery || null,
        color: safeColor(fd.get("color")),
      };
      if (!applyDates(data, fd, p)) return;
      await saveProject(data, false, function () {
        inlineProjectEditing = false;
        detailMessage = "Proyecto actualizado.";
        detailMessageError = false;
      });
    }
    function projectMaterialDefinitions(p) {
      var list = p && Array.isArray(p.material_definitions) ? p.material_definitions : [];
      return list
        .map(function (row) {
          return {
            sector: String((row && row.sector) || ""),
            colors: String((row && row.colors) || ""),
          };
        })
        .filter(function (row) {
          return row.sector || row.colors;
        });
    }
    function readMaterialDefinitionForm(form) {
      return Array.prototype.map.call(
        form.querySelectorAll(".project-material-definition-row"),
        function (row) {
          return {
            sector: String(row.querySelector('[name="sector"]').value || "").trim(),
            colors: String(row.querySelector('[name="colors"]').value || "").trim(),
          };
        },
      );
    }
    function materialDefinitionsSection(p) {
      var rows = materialDefinitionsEditing
          ? materialDefinitionDraft
          : projectMaterialDefinitions(p),
        canEdit = !(authUser && !materialDefinitionSchemaReady),
        header =
          '<div class="project-detail-section-head"><div><h3>Definición de materiales</h3><p class="project-definition-help">Asigna el material o color de cada sector.</p></div>' +
          (materialDefinitionsEditing
            ? ""
            : '<button class="project-inline-pencil" type="button" data-action="edit-material-definitions" aria-label="Editar definición de materiales" title="Editar definición de materiales" ' +
              (!canEdit ? "disabled" : "") +
              '><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 4 4M4 20l4.4-.9L19 8.5a2.8 2.8 0 0 0-4-4L4.4 15.1 4 20Z"/></svg></button>') +
          "</div>",
        tableHead =
          '<div class="project-material-definition-head"><span>Sector</span><span>Colores</span><span></span></div>';
      if (materialDefinitionsEditing) {
        var editRows = rows
          .map(function (row, index) {
            return (
              '<div class="project-material-definition-row"><input name="sector" maxlength="100" required aria-label="Sector" placeholder="Ej. Cocina bases" value="' +
              esc(row.sector || "") +
              '"><input name="colors" maxlength="160" required aria-label="Color o material" placeholder="Ej. Melamina taupe" value="' +
              esc(row.colors || "") +
              '"><button type="button" data-action="remove-material-definition" data-index="' +
              index +
              '" aria-label="Quitar sector" title="Quitar sector">×</button></div>'
            );
          })
          .join("");
        return (
          '<section class="project-detail-section project-material-definition-section">' +
          header +
          '<form id="projectMaterialDefinitionsForm">' +
          tableHead +
          '<div class="project-material-definition-rows">' +
          (editRows ||
            '<p class="project-detail-muted">Agrega un sector y define su color o material.</p>') +
          '</div><button type="button" class="project-definition-add" data-action="append-material-definition">＋ Añade un sector</button><div class="project-definition-actions"><button class="project-detail-primary" type="submit">Guardar definición</button><button class="project-detail-cancel" type="button" data-action="cancel-material-definitions">Cancelar</button></div></form></section>'
        );
      }
      var displayRows = rows.length
        ? '<div class="project-material-definition-head"><span>Sector</span><span>Colores</span></div><div class="project-material-definition-rows">' +
          rows
            .map(function (row) {
              return (
                '<div class="project-material-definition-read-row"><span>' +
                esc(row.sector) +
                "</span><span>" +
                esc(row.colors) +
                "</span></div>"
              );
            })
            .join("") +
          "</div>"
        : '<p class="project-detail-muted">Aún no hay sectores definidos para este proyecto.</p>';
      return (
        '<section class="project-detail-section project-material-definition-section">' +
        header +
        displayRows +
        '<button type="button" class="project-definition-add" data-action="add-material-definition" ' +
        (!canEdit ? "disabled" : "") +
        ">" +
        "＋ Añade un sector</button>" +
        (!canEdit
          ? '<p class="project-definition-warning">Ejecuta supabase/hub-project-material-definitions.sql en Supabase para guardar esta definición.</p>'
          : "") +
        "</section>"
      );
    }
    async function saveMaterialDefinitions(e) {
      e.preventDefault();
      var form = e.target,
        p = projects.find(function (x) {
          return String(x.id) === String(detailProjectId);
        });
      if (!p) return;
      if (authUser && !materialDefinitionSchemaReady) {
        detailMessage =
          "Ejecuta supabase/hub-project-material-definitions.sql y recarga la página para guardar la definición.";
        detailMessageError = true;
        draw();
        return;
      }
      var rows = readMaterialDefinitionForm(form);
      if (
        rows.some(function (row) {
          return !row.sector || !row.colors;
        })
      ) {
        alert("Completa el sector y su color o material, o quita la fila vacía.");
        return;
      }
      rows = rows.filter(function (row) {
        return row.sector || row.colors;
      });
      await saveProject({ id: p.id, material_definitions: rows }, false, function () {
        materialDefinitionsEditing = false;
        materialDefinitionDraft = [];
        detailMessage = "Definición de materiales actualizada.";
        detailMessageError = false;
      });
    }
    async function saveProjectDescription(e) {
      e.preventDefault();
      var form = e.target,
        p = projects.find(function (x) {
          return String(x.id) === String(detailProjectId);
        });
      if (!p) return;
      var description = String(new FormData(form).get("description") || "").trim();
      await saveProject({ id: p.id, description: description }, false, function () {
        descriptionEditing = false;
        detailMessage = "Descripción actualizada.";
        detailMessageError = false;
      });
    }
    function uploadErrorMessage(error, fileName) {
      var message = String(
          (error && error.message) || (error && error.error) || "Error desconocido",
        ),
        lower = message.toLowerCase();
      if (/row-level security|permission denied|not authorized|unauthorized/.test(lower))
        return (
          "No se pudo subir «" +
          fileName +
          "»: Supabase bloqueó los permisos. Revisa las políticas de Storage del SQL de archivos. (" +
          message +
          ")"
        );
      if (/bucket not found|bucket does not exist/.test(lower))
        return "No existe el bucket «hub-project-files». Ejecuta el SQL de archivos en Supabase.";
      if (/payload too large|file size|maximum allowed|exceed.*size/.test(lower))
        return "«" + fileName + "» supera el límite de tamaño configurado en Supabase (50 MB).";
      if (/quota|storage.*limit|limit.*storage/.test(lower))
        return (
          "Supabase rechazó «" +
          fileName +
          "» por alcanzar el límite de almacenamiento. Revisa Usage en Supabase."
        );
      return "No se pudo subir «" + fileName + "»: " + message;
    }
    async function addProjectMaterial(e) {
      e.preventDefault();
      var form = e.target,
        name = String(new FormData(form).get("name") || "").trim(),
        rawLink = String(new FormData(form).get("link") || "").trim();
      if (!name) return;
      var link = normalizeLink(rawLink);
      if (link === false) {
        detailMessage = "El enlace debe comenzar con http:// o https://.";
        detailMessageError = true;
        draw();
        return;
      }
      if (!client || !authUser) {
        detailMessage = "Inicia sesión para guardar materiales compartidos.";
        detailMessageError = true;
        draw();
        return;
      }
      var current = projectItemsFor(detailProjectId),
        sortOrder =
          current.reduce(function (max, item) {
            return Math.max(max, Number(item.sort_order) || 0);
          }, -1) + 1;
      try {
        var result = await client.from("hub_project_material_items").insert({
          project_id: detailProjectId,
          name: name,
          link: link || null,
          sort_order: sortOrder,
        });
        if (result.error) throw result.error;
        materialAddOpen = false;
        await refreshProjectData("Material agregado a la lista.");
      } catch (error) {
        detailMessage = error.message || "No se pudo agregar el material.";
        detailMessageError = true;
        draw();
      }
    }
    const installationStart = HubUI.installationStart;
    function installationField(p) {
      return (
        '"></label><label>Inicio instalación<input name="installation_start" type="date" value="' +
        esc(installationStart(p))
      );
    }
    function applyDates(data, fd, p) {
      const install = String(fd.get("installation_start") || "");
      if (
        p &&
        install === installationStart(p) &&
        ["start_date", "sale_date", "delivery_date"].every((k) => (p[k] || null) === data[k])
      )
        return true;
      if (!HubUI.validMilestones(data, install)) {
        alert(
          "Revisa el orden de las fechas. Inicio, venta, inicio de instalación y entrega deben estar en orden cronológico.",
        );
        return false;
      }
      const saved = p?.stage_timelines || {};
      if (install !== installationStart(p)) {
        if (!stageSchemaReady) {
          alert("No se pudieron cargar las etapas. Vuelve a intentar.");
          return false;
        }
        data.stage_timelines = { ...saved, installation_start: install || null };
        if (saved.done && install) {
          const updated = HubUI.alignBoundary(saved.done, "start_date", install);
          if (updated.start_date !== install) {
            alert(
              "Hay otra tanda de instalación que comienza antes. Ajusta sus fechas en el Gantt.",
            );
            return false;
          }
          data.stage_timelines.done = updated;
        }
      }
      if (data.sale_date && p?.sale_date !== data.sale_date) {
        const stages = stageTimelineFor({ ...p, ...data });
        if (
          stages.backlog &&
          (stages.backlog.end_date !== data.sale_date ||
            stages.planned.start_date !== data.sale_date)
        ) {
          alert("Revisa las tandas de venta y desarrollo en el Gantt antes de cambiar la venta.");
          return false;
        }
      }
      return true;
    }
    function handleSubmit(e) {
      if (readOnly) return e.preventDefault();
      const form = e.target;
      const actions = {
        projectForm: saveForm,
        projectInlineForm: saveInlineProject,
        projectSignalForm: saveProjectSignal,
        projectDescriptionForm: saveProjectDescription,
        projectMaterialDefinitionsForm: saveMaterialDefinitions,
        projectMaterialForm: addProjectMaterial,
      };
      if (!Object.hasOwn(actions, form.id)) return;
      e.preventDefault();
      const btn = e.submitter || form.querySelector('button[type="submit"]');
      HubUI.busy(btn, async () => {
        await actions[form.id](e);
        if (errorText || detailMessageError) HubUI.notify(errorText || detailMessage, true);
      }).catch(() =>
        HubUI.notify("No se pudo guardar. Revisa la conexión e inténtalo nuevamente.", true),
      );
    }

    function shell() {
      const filters =
        mode === "board"
          ? '<div class="ui-filter">' +
            HubUI.search("filterProjects", "Buscar proyecto o cliente") +
            '<select id="filterStage" aria-label="Filtrar por etapa"><option value="all">Todas las etapas</option>' +
            visibleStages.map(
              (s) =>
                '<option value="' +
                s.id +
                '" ' +
                (boardStage === s.id ? "selected" : "") +
                ">" +
                s.label +
                "</option>",
            ).join("") +
            "</select></div>"
          : "";
      host.oninput = (e) => {
        if (e.target.id === "filterProjects") {
          boardQuery = e.target.value;
          draw();
        }
      };
      host.innerHTML =
        '<section class="projects-page"><div class="projects-toolbar">' +
        viewButtons() +
        filters +
        '<div class="project-toolbar-actions">' +
        toolbarActions() +
        '</div></div><p class="project-storage-note" role="status"><span class="ui-spinner"></span> Cargando proyectos…</p><div class="project-form-wrap"></div><div id="projectWorkspace"></div><div class="project-detail-wrap"></div></section>';
      if (mode === "board") host.querySelector("#filterProjects").value = boardQuery;
      host.onclick = click;
      host.onchange = handleChange;
      host.onsubmit = handleSubmit;
      host.onpointerdown = beginStageResize;
      host.onpointermove = function (e) {
        if (projectBarDrag) moveProjectBarResize(e);
        else if (stageDrag) moveStageResize(e);
        else handleGanttHover(e);
      };
      host.onpointerup = function () {
        if (projectBarDrag) endProjectBarResize();
        else endStageResize();
      };
      host.onpointercancel = cancelStageResize;
      host.onmouseleave = hideGanttHover;
      host.onkeydown = function (e) {
        if (e.altKey && ["ArrowUp", "ArrowDown"].includes(e.key) &&
            e.target.matches('.project-card[draggable="true"]') && !readOnly && !showArchived) {
          e.preventDefault();
          const up = e.key === "ArrowUp";
          const neighbor = up ? e.target.previousElementSibling : e.target.nextElementSibling;
          if (neighbor) prioritize(e.target.dataset.projectId, neighbor.dataset.projectId, !up);
          return;
        }
        if (e.key === "Escape") {
          if (!HubUI.allowClose(detailProjectId ? detailPortal : host.querySelector(".project-form-wrap"))) return;
          if (detailProjectId) {
            detailProjectId = null;
            detailFiles = [];
            detailHistory = [];
            draw();
            return;
          }
          if (showForm) {
            showForm = false;
            editingId = null;
            draw();
            return;
          }
        }
        if (
          (e.key === "Enter" || e.key === " ") &&
          e.target.matches(".project-card[data-project-id]")
        ) {
          e.preventDefault();
          openProjectDetail(e.target.dataset.projectId);
        }
      };
      host.ondragstart = dragStart;
      host.ondragover = dragOver;
      host.ondragleave = dragLeave;
      host.ondrop = drop;
      host.ondragend = clearCardDrag;
    }

    function materialStatus(value) {
      var labels = {
        pendiente: { label: "Pendiente", className: "pending" },
        por_comprar: { label: "Por comprar", className: "buying" },
        listo: { label: "Listo", className: "ready" },
      };
      return labels[value] || labels.pendiente;
    }
    function projectItemsFor(id) {
      return materialItems[String(id)] || [];
    }
    function projectProgress(id) {
      var list = projectItemsFor(id),
        bought = list.filter(function (item) {
          return item.purchased === true;
        }).length;
      return { total: list.length, bought: bought };
    }
    function signalStripe(types) {
      if (!types.size) return "";
      const segments = ["alert", "pending", "ready"]
        .filter(type => types.has(type))
        .map(type => `<span class="stripe-${type}"></span>`)
        .join("");
      return `<div class="project-signal-stripe" aria-hidden="true">${segments}</div>`;
    }
    function card(p) {
      const signals = projectActiveSignals(p);
      const types = new Set(signals.map(s => s.signal_type));
      var id = String(p.id),
        progress = projectProgress(id),
        status = materialStatus((projectMaterials[id] || {}).status || "pendiente"),
        color = safeColor(p.color),
        actions = showArchived
          ? '<button type="button" data-action="restore-project" data-id="' +
            esc(id) +
            '">Reabrir</button><button type="button" class="danger" data-action="delete-project" data-id="' +
            esc(id) +
            '">Eliminar definitivamente</button>'
          : '<button type="button" data-action="edit" data-id="' +
            esc(id) +
            '">' +
            HubUI.icon("pencil") +
            ' Editar</button><button type="button" data-action="archive-project" data-id="' +
            esc(id) +
            '">' +
            HubUI.icon("check-circle-fill") +
            " Terminar</button>";
      return (
        '<article style="--project-color:' +
        color +
        '" class="project-card' +
        (types.has("alert") ? " has-project-alert" : "") +
        '" role="group" tabindex="0" aria-label="Abrir proyecto ' +
        esc(p.name) +
        '" draggable="' +
        (!showArchived && !readOnly) +
        '" ' + (!readOnly && !showArchived ? 'aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" title="Arrastra para ordenar tu tablero o usa Alt + ↑ / ↓" ' : '') +
        'data-action="open-project" data-project-id="' +
        esc(id) +
        '">' + signalStripe(types) + '<div class="project-card-head"><h3>' +
        esc(p.name) +
        '</h3><div class="project-card-markers">' +
        signalMarkers(p, signals) +
        '<span class="project-color-dot" style="background-color:' +
        color +
        '" title="Color del proyecto" aria-label="Color del proyecto"></span></div></div><p class="project-card-client">' +
        HubUI.icon("person") +
        " <strong>" +
        esc(p.client_name || "Cliente por definir") +
        '</strong></p><p class="project-card-address">' +
        HubUI.icon("geo-alt") +
        " " +
        esc(p.address || "Dirección por definir") +
        '</p><div class="project-card-dates"><div class="project-card-date"><small>Inicio</small><b>' +
        esc(p.start_date ? labelDate(p.start_date) : "Por definir") +
        '</b></div><div class="project-card-date"><small>Venta</small><b>' +
        esc(p.sale_date ? labelDate(p.sale_date) : "Por definir") +
        '</b></div><div class="project-card-date"><small>Inicio instalación</small><b>' +
        esc(installationStart(p) ? labelDate(installationStart(p)) : "Por definir") +
        '</b></div><div class="project-card-date' +
        (p.delivery_date && p.delivery_date < HubUI.localDate() && !showArchived
          ? " overdue"
          : "") +
        '"><small>Entrega</small><b>' +
        esc(p.delivery_date ? labelDate(p.delivery_date) : "Por definir") +
        '</b></div></div>' +
        (readOnly || showArchived ? "" : '<button class="quick-dates" type="button" data-action="edit-table-date" data-field="delivery_date">' + HubUI.icon("calendar-event") + ' Editar fechas</button>') +
        '<div class="project-card-summary"><span class="project-card-files" title="Archivos adjuntos">' +
        HubUI.icon("paperclip") +
        " <span>Archivos</span><b>" +
        Number(projectFilesCount[id] || 0) +
        '</b></span><span class="project-card-materials"><span class="materials-status ' +
        status.className +
        '">' +
        status.label +
        "</span><b>" +
        progress.bought +
        "/" +
        progress.total +
        "</b></span></div>" +
        (showArchived ? '<span class="project-archive-badge">Completado</span>' : "") +
        '<div class="project-card-actions">' +
        actions +
        "</div></article>"
      );
    }

    const tableColumns = [
      ["name", "Proyecto"],
      ["client_name", "Cliente"],
      ["status", "Etapa"],
      ["start_date", "Inicio"],
      ["sale_date", "Venta"],
      ["installation_start", "Inicio de instalación"],
      ["delivery_date", "Entrega"],
    ];
    let orderBy = "name",
      direction = 1,
      monthOffset = 0;
    const prefs = { board: "board", gantt: "gantt", day: 14, week: 12, scale: "week" };
    const preferenceKey = () => "recsa.views." + authUser.id;
    function restoreViews() {
      try {
        const p = JSON.parse(localStorage.getItem(preferenceKey()) || "{}");
        if (p.board === "table") prefs.board = p.board;
        if (p.gantt === "month") prefs.gantt = p.gantt;
        if (p.scale === "day") ganttScale = prefs.scale = p.scale;
        for (const unit of ["day", "week"])
          if (periodOptions[unit].includes(p[unit])) prefs[unit] = p[unit];
      } catch {}
    }
    function rememberViews() {
      if (authUser)
        try {
          localStorage.setItem(preferenceKey(), JSON.stringify(prefs));
        } catch {}
      draw();
    }
    function viewButtons() {
      const views =
        mode === "board"
          ? [
              ["board", "Tablero"],
              ["table", "Tabla"],
            ]
          : [
              ["gantt", "Gantt"],
              ["month", "Calendario"],
            ];
      const compact = mode === "board" && prefs.board === "board" ?
        `<button type="button" data-compact aria-pressed="${HubUI.preferences().compact}" title="Mostrar menos detalles en las tarjetas">${HubUI.icon("list")} Compacto</button>` : "";
      return `<div class="gantt-scale-toggle view-picker" role="group" aria-label="Vista">${views.map(([id, label]) => `<button type="button" data-view="${id}" aria-pressed="${prefs[mode] === id}">${label}</button>`).join("")}</div>` + compact;
    }
    const milestones = tableColumns.slice(3);
    const milestoneValue = (p, key) =>
      key === "installation_start" ? installationStart(p) : p[key] || "";

    function dateCells(p) {
      return milestones.map(([key, label]) => {
        const value = milestoneValue(p, key);
        const late = !showArchived && key === "delivery_date" && value && value < HubUI.localDate();
        const title = esc(`Editar ${label.toLowerCase()} de ${p.name}`);
        const edit = readOnly || showArchived ? "" :
          `<button type="button" class="table-date-edit" data-action="edit-table-date"
            data-field="${key}" title="${title}" aria-label="${title}">${HubUI.icon("pencil")}</button>`;
        return `<td class="${late ? "late" : ""}"><span class="table-date">${esc(HubUI.dateLabel(value))}${edit}</span></td>`;
      }).join("");
    }

    function editTableDate(button) {
      const id = button.closest("[data-project-id]").dataset.projectId;
      const p = projects.find(row => String(row.id) === id);
      if (readOnly || showArchived || !p || p.archived_at) return;
      const dialog = document.createElement("dialog");
      dialog.className = "part-editor";
      dialog.setAttribute("aria-label", "Editar fechas del proyecto");
      dialog.innerHTML = `<form><h2>Editar fechas</h2><p>${esc(p.name)}</p>
        ${milestones.map(([key, label]) => `<label>${label}
          <input type="date" name="${key}" value="${esc(milestoneValue(p, key))}"
            ${key === button.dataset.field ? "autofocus" : ""}></label>`).join("")}
        <small role="alert"></small><footer><button type="button">Cancelar</button>
        <button type="submit" class="project-add-button">Guardar</button></footer></form>`;
      const form = dialog.querySelector("form");
      dialog.onkeydown = e => e.stopPropagation();
      dialog.oncancel = event => { if (!HubUI.allowClose(dialog)) event.preventDefault(); };
      dialog.onclose = () => dialog.remove();
      form.querySelector("button").onclick = () => dialog.close();
      form.onsubmit = async e => {
        e.preventDefault();
        const save = form.querySelector('[type="submit"]');
        if (save.disabled || readOnly) return;
        const fd = new FormData(form);
        const data = {};
        for (const [key] of milestones) {
          if (key !== "installation_start") data[key] = fd.get(key) || null;
        }
        if (!applyDates(data, fd, p)) return;
        for (const key of Object.keys(data)) {
          if (data[key] === (p[key] ?? null)) delete data[key];
        }
        if (!Object.keys(data).length) return dialog.close();
        save.disabled = true;
        save.textContent = "Guardando…";
        try {
          if (await saveProject({ id: p.id, ...data }, false)) {
            dialog.close();
            return;
          }
        } catch (error) {
          console.error(error);
        }
        form.querySelector("small").textContent = "No se pudieron guardar las fechas. Inténtalo de nuevo.";
        save.disabled = false;
        save.textContent = "Guardar";
      };
      document.body.append(dialog);
      dialog.showModal();
    }

    function projectTable(list) {
      const value = (p) =>
        orderBy === "installation_start"
          ? installationStart(p)
          : orderBy === "status"
            ? String(STATUSES.findIndex((s) => s.id === p.status))
            : p[orderBy];
      const collator = new Intl.Collator("es", { numeric: true, sensitivity: "base" });
      list.sort((a, b) => {
        const x = value(a),
          y = value(b);
        if (!x || !y) return Number(!x) - Number(!y);
        return direction * collator.compare(x, y);
      });
      const heads = tableColumns
        .map(([key, label]) => {
          const active = key === orderBy;
          return `<th scope="col" ${active ? 'aria-sort="' + (direction === 1 ? "ascending" : "descending") + '"' : ""}><button data-sort="${key}" title="${label}">${key === "installation_start" ? "Instalación" : label} <span aria-hidden="true">${active ? (direction === 1 ? "↑" : "↓") : "↕"}</span></button></th>`;
        })
        .join("");
      const rows = list
        .map((p) => {
          const id = esc(p.id),
            name = esc(p.name),
            progress = projectProgress(p.id);
          const stage = readOnly || showArchived
            ? esc(STATUSES.find((s) => s.id === p.status)?.label || "—")
            : `<select aria-label="Etapa de ${name}" data-change-stage data-row-id="${id}">${STATUSES.map((s) => `<option value="${s.id}" ${p.status === s.id ? "selected" : ""}>${esc(s.label)}</option>`).join("")}</select>`;
          return `<tr data-action="open-project" data-project-id="${id}">
          <td><button class="table-name${safeColor(p.color) === "#FFFFFF" ? " white-marker" : ""}" style="--tone:${safeColor(p.color)}">${name}</button>${ganttSignalMarkup(p)}</td>
          <td>${esc(p.client_name || "—")}</td><td>${stage}</td>
          ${dateCells(p)}
          <td>${progress.total ? progress.bought + " / " + progress.total : "—"}</td>
          <td>${Number(projectFilesCount[p.id] || 0)}</td></tr>`;
        })
        .join("");
      return `<div class="project-grid-scroll"><table class="project-grid" aria-label="Proyectos"><thead><tr>${heads}<th>Comprados</th><th>Archivos</th></tr></thead><tbody>${rows}</tbody></table></div>`;
    }
    const periodOptions = { day: [7, 10, 14, 21, 28, 31], week: [8, 10, 11, 12, 13, 14, 15, 16] };
    function periodsTo(day, scale) {
      const week = scale === "week";
      const stamp = d => Date.parse(dateISO(week ? startWeek(d) : d));
      return (stamp(day) - stamp(new Date())) / (86400000 * (week ? 7 : 1));
    }
    function stageFilter() {
      return `<label class="gantt-stage-filter">Etapa<select data-gantt-stage-filter aria-label="Filtrar por etapa"><option value="all">Todas</option>${visibleStages.map((s) => `<option value="${s.id}" ${s.id === ganttStageFilter ? "selected" : ""}>${esc(s.label)}</option>`).join("")}</select></label>
        <label class="gantt-stage-filter">Ir a fecha<input type="date" data-jump-date min="1000-01-01" max="9999-12-31"></label>`;
    }
    function calendar() {
      const now = new Date(),
        today = dateISO(now),
        first = new Date(now.getFullYear(), now.getMonth() + monthOffset, 1);
      const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
      const title = first.toLocaleDateString("es-CL", { month: "long", year: "numeric" });
      const items = [],
        missing = [];
      for (const p of projects) {
        if (p.archived_at) continue;
        const range =
          ganttStageFilter === "all"
            ? { start_date: p.start_date, end_date: p.delivery_date }
            : stageTimelineFor(p)[ganttStageFilter];
        if (!range?.start_date || !range.end_date || range.start_date > range.end_date)
          missing.push(p);
        else
          HubUI.stageParts(range).forEach((part, i, parts) =>
            items.push({
              p,
              from: part.start_date,
              to: part.end_date,
              name: part.name
                ? part.name + " · " + p.name
                : parts.length > 1
                  ? "T" + (i + 1) + " · " + p.name
                  : p.name,
            }),
          );
      }
      items.sort((a, b) => a.from.localeCompare(b.from) || b.to.localeCompare(a.to));
      let grid = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"]
        .map((d) => `<strong>${d}</strong>`)
        .join("");
      const open = (p) => `data-action="open-project" data-project-id="${esc(p.id)}"`;
      for (
        let monday = dateISO(startWeek(first));
        monday <= dateISO(last);
        monday = isoShift(monday, 7)
      ) {
        const { days, bars } = HubUI.calendarWeek(monday, items);
        grid +=
          '<div class="month-week">' +
          days
            .map(
              (day, i) =>
                `<time datetime="${day}" style="grid-column:${i + 1}" class="${day === today ? "today" : day.slice(0, 7) !== dateISO(first).slice(0, 7) ? "outside" : ""}"><span>${Number(day.slice(-2))}</span></time>`,
            )
            .join("");
        for (const { p, name, from, to, start, end, lane } of bars) {
          const info = esc(name + " · " + HubUI.dateLabel(from) + " – " + HubUI.dateLabel(to));
          grid += `<button ${open(p)} title="${info}" aria-label="${info}" style="grid-column:${start + 1}/${end + 2};grid-row:${lane + 2};--tone:${safeColor(p.color)}">${esc(name)}</button>`;
        }
        grid += "</div>";
      }
      return `<div class="gantt-controls"><div class="gantt-controls-main"><strong class="month-title">${title}</strong>${stageFilter()}</div><div class="gantt-controls-actions"><button data-month="-1">← Mes anterior</button><button data-month="0">Hoy</button><button data-month="1">Mes siguiente →</button></div></div>
        <div class="month-scroll"><div class="month-grid">${grid}</div></div>
        ${missing.length ? '<p class="gantt-note">Sin fechas completas · ' + missing.map((p) => `<button ${open(p)}>${esc(p.name)}</button>`).join(" ") + "</p>" : ""}`;
    }
    function stageCards(status) {
      const list = projects.filter(p => !p.archived_at && p.status === status);
      const order = HubUI.preferences().boardOrder?.[status] || [];
      const ranks = new Map(order.map((id, i) => [id, i]));
      return list.sort((a,b) => (ranks.get(a.id) ?? order.length) - (ranks.get(b.id) ?? order.length));
    }
    function prioritize(id, anchor, after) {
      const p = projects.find(item => item.id === id);
      if (readOnly || showArchived || !p || p.archived_at || id === anchor) return;
      const original = stageCards(p.status).map(item => item.id);
      const next = original.filter(key => key !== id);
      const index = next.indexOf(anchor);
      if (index < 0) return;
      next.splice(index + Number(after), 0, id);
      if (original.every((key,i) => key === next[i])) return;
      HubUI.setPreferences({boardOrder: {...HubUI.preferences().boardOrder, [p.status]: next}});
      draw();
      host.querySelector('.project-card[data-project-id="' + CSS.escape(id) + '"]')?.scrollIntoView({block:"nearest",inline:"nearest"});
      HubUI.notify("Prioridad actualizada en tu tablero.");
    }
    function board() {
      var visible = projects.filter(function (p) {
        return (
          !!p.archived_at === showArchived &&
          (boardStage === "all" || boardStage === p.status) &&
          HubUI.matches(boardQuery, p.name, p.client_name, p.address)
        );
      });
      if (!visible.length && (boardQuery || boardStage !== "all"))
        return '<div class="ui-empty">No hay proyectos con estos filtros.<button data-action="reset-filters">Ver todos</button></div>';
      if (!visible.length)
        return (
          '<div class="projects-empty">' +
          (showArchived
            ? "No hay proyectos completados."
            : "Todavía no hay proyectos. Usa “Nuevo proyecto” para crear el primero.") +
          "</div>"
        );
      const shown = new Set(visible.map(p => p.id));
      return prefs.board === "table"
        ? projectTable(visible)
        : '<div class="kanban-board' + (HubUI.preferences().compact ? " compact-board" : "") +
            (boardStage === "all" ? "" : " single-stage") +
            '">' +
            visibleStages.filter((s) => boardStage === "all" || s.id === boardStage)
              .map(function (s) {
                var list = !showArchived ? stageCards(s.id).filter(p => shown.has(p.id)) : visible.filter(function (p) {
                  return (p.status || "backlog") === s.id;
                });
                return (
                  '<section class="kanban-column" style="--tone:' +
                  s.tone +
                  '" data-status="' +
                  s.id +
                  '"><header class="kanban-column-head"><h2>' +
                  HubUI.icon(s.icon) +
                  s.label +
                  '</h2><span class="kanban-count">' +
                  list.length +
                  '</span></header><div class="kanban-cards">' +
                  (list.length
                    ? list.map(card).join("")
                    : '<div class="kanban-empty">' +
                      (showArchived
                        ? "Sin proyectos completados en esta etapa"
                        : "Suelta aquí un proyecto") +
                      "</div>") +
                  "</div></section>"
                );
              })
              .join("") +
            "</div>";
    }

    function fileCategory(value, custom) {
      return value === "otro" && String(custom || "").trim()
        ? String(custom).trim()
        : {
            rectificacion: "Rectificación",
            foto_video: "Foto / video",
            plano: "Plano",
            otro: "Otro",
          }[value] || "Otro";
    }
    function formatBytes(value) {
      var n = Number(value || 0);
      if (n < 1024) return n + " B";
      if (n < 1048576) return (n / 1024).toFixed(0) + " KB";
      return (n / 1048576).toFixed(1) + " MB";
    }
    function timeLabel(value) {
      var d = new Date(value);
      return isNaN(d.getTime())
        ? "Fecha desconocida"
        : new Intl.DateTimeFormat("es-CL", { dateStyle: "medium", timeStyle: "short" }).format(d);
    }
    function normalizeLink(value) {
      var raw = String(value || "").trim();
      if (!raw) return "";
      try {
        var u = new URL(raw);
        return u.protocol === "https:" || u.protocol === "http:" ? u.href : false;
      } catch (e) {
        return false;
      }
    }
    async function openProjectDetail(id, edit, section, target) {
      if (!projects.some((p) => String(p.id) === String(id))) {
        HubUI.notify("El proyecto ya no está disponible.", true);
        return;
      }
      signalFormOpen = false;
      nameEditor.reset();
      detailLoading = true;
      detailProjectId = String(id);
      HubUI.trackProject(detailProjectId);
      inlineProjectEditing = !!edit;
      descriptionEditing = false;
      descriptionCollapsed = false;
      materialDefinitionsEditing = false;
      materialDefinitionDraft = [];
      detailFiles = [];
      detailHistory = [];
      detailMessage = "";
      detailMessageError = false;
      fileUploadMessage = "";
      fileUploadMessageError = false;
      fileUploadBusy = false;
      materialAddOpen = false;
      draw();
      if (edit) {
        var nameField = detailPortal.querySelector("#projectInlineForm [name=name]");
        if (nameField) nameField.focus();
      }
      await loadProjectDetail();
      if (section && detailProjectId === String(id)) {
        const attr = section === "files" ? "data-preview-id" : "data-item-id";
        const item = target && detailPortal.querySelector("[" + attr + '="' + CSS.escape(target) + '"]');
        if (item) highlight(item.closest("li,article") || item);
        else jumpToSection(section);
      }
    }

    async function loadProjectDetail() {
      if (!detailProjectId || !client || !authUser) {
        draw();
        return;
      }
      const request = ++detailRequest,
        id = detailProjectId;
      const outdated = () => !host || request !== detailRequest || id !== detailProjectId;
      try {
        var results = await Promise.all([
          HubUI.fetchRows(() =>
            client
              .from("hub_project_files")
              .select(
                "id,project_id,original_name,storage_path,category,category_label,content_type,size_bytes,uploaded_by,created_at",
              )
              .eq("project_id", id)
              .order("created_at", { ascending: false })
              .order("id"),
          ),
          client
            .from("hub_project_activity")
            .select("id,project_id,event_text,actor_id,created_at")
            .eq("project_id", id)
            .order("created_at", { ascending: false })
            .limit(60),
        ]);
        if (outdated()) return;
        if (results[0].error) {
          var fileError = results[0].error;
          throw new Error(
            "No se pudieron cargar los archivos" +
              (fileError.code ? " (" + fileError.code + ")" : "") +
              ": " +
              (fileError.message || "error de Supabase"),
          );
        }
        if (results[1].error) {
          var historyError = results[1].error;
          throw new Error(
            "No se pudo cargar el historial" +
              (historyError.code ? " (" + historyError.code + ")" : "") +
              ": " +
              (historyError.message || "error de Supabase"),
          );
        }
        const history = (results[1].data || []).filter(h => !readOnly || !/archivo/i.test(h.event_text));
        const ids = [...new Set(history.map((item) => item.actor_id).filter(Boolean))];
        const names = new Map();
        if (ids.length) {
          try {
            const { data } = await client
              .from("hub_user_profiles")
              .select("user_id,display_name")
              .in("user_id", ids);
            for (const person of data || []) names.set(person.user_id, person.display_name);
          } catch {}
        }
        if (outdated()) return;
        const files = await Promise.all(
          (results[0].data || []).filter(f => !readOnly || !isBase(f)).map(async function (file) {
            try {
              var signed = await client.storage
                .from("hub-project-files")
                .createSignedUrl(file.storage_path, 3600);
              file.signed_url = (signed.data && signed.data.signedUrl) || "";
            } catch (e) {
              file.signed_url = "";
            }
            return file;
          }),
        );
        if (outdated()) return;
        detailFiles = files;
        detailHistory = history.map((item) => ({ ...item, author: names.get(item.actor_id) }));
        detailLoading = false;
        draw();
      } catch (error) {
        if (outdated()) return;
        detailLoading = false;
        detailMessage = error.message || "No se pudieron cargar los archivos y el historial.";
        detailMessageError = true;
        draw();
      }
    }

    function bootstrapFileIcon(file) {
      const name = String(file.original_name || "").toLowerCase(),
        type = file.content_type || "";
      let format = "file-earmark-text";
      if (/\.pdf$/.test(name) || type.includes("pdf")) format = "file-earmark-pdf";
      else if (/\.(xlsx?|xlsm|csv)$/.test(name) || type.includes("spreadsheet"))
        format = "file-earmark-excel";
      else if (/\.(docx?|rtf)$/.test(name)) format = "file-earmark-word";
      else if (/\.(zip|rar|7z)$/.test(name)) format = "file-earmark-zip";
      else if (type.startsWith("image/")) format = "file-earmark-image";
      return '<span class="' + format + '">' + HubUI.icon(format) + "</span>";
    }

    function previewKind(file) {
      const type = (file.content_type || "").toLowerCase();
      const name = file.original_name || "";
      if (type === "application/pdf" || /\.pdf$/i.test(name)) return "pdf";
      if (type.startsWith("image/") || /\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(name)) return "img";
      if (type.startsWith("video/") || /\.(mp4|webm|mov|m4v|ogv)$/i.test(name)) return "video";
      return "";
    }
    let viewer = null;
    async function openViewer(file, kind) {
      viewer?.close();
      const dialog = document.createElement("dialog");
      viewer = dialog;
      dialog.className = "attachment-viewer";
      dialog.setAttribute("aria-label", file.original_name);
      dialog.innerHTML = `<header><strong>${esc(file.original_name)}</strong>
        <a href="${esc(file.signed_url)}" target="_blank" rel="noopener noreferrer" title="Abrir en otra pestaña" aria-label="Abrir en otra pestaña">${HubUI.icon("arrow-up-right")}</a>
        <button type="button" title="Descargar" aria-label="Descargar">${HubUI.icon("download")}</button>
        <button type="button" autofocus aria-label="Cerrar vista previa">${HubUI.icon("x-lg")}</button></header>
        <div class="attachment-content"><p role="status">Cargando archivo…</p></div>`;
      const [download, close] = dialog.querySelectorAll("button");
      download.onclick = () => HubUI.busy(download, () => downloadFile(file));
      close.onclick = () => dialog.close();
      dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
      dialog.onkeydown = e => e.stopPropagation();
      const content = dialog.querySelector(".attachment-content");
      const media = document.createElement(kind === "pdf" ? "iframe" : kind);
      const status = content.querySelector("p");
      const failed = () => {
        status.textContent = "No se pudo mostrar el archivo. Puedes descargarlo o abrirlo en otra pestaña.";
        content.replaceChildren(status);
      };
      let objectURL;
      dialog.onclose = () => {
        if (viewer === dialog) viewer = null;
        if (kind === "video") media.pause();
        dialog.remove();
        if (objectURL) URL.revokeObjectURL(objectURL);
      };
      document.body.append(dialog);
      dialog.showModal();
      media.title = file.original_name;
      media.onerror = failed;
      media.onload = media.onloadedmetadata = () => status.remove();
      if (kind === "video") {
        media.controls = true;
        media.playsInline = true;
      }
      if (kind === "pdf") {
        if (navigator.pdfViewerEnabled === false) return failed();
        try {
          const { data, error } = await client.storage.from("hub-project-files").download(file.storage_path);
          if (error || !data || !(await data.slice(0, 1024).text()).includes("%PDF-")) return failed();
          if (!dialog.open) return;
          objectURL = URL.createObjectURL(data.slice(0, data.size, "application/pdf"));
        } catch { return failed(); }
      }
      media.src = objectURL || file.signed_url;
      content.append(media);
    }
    function filePreview(file) {
      var url = file.signed_url || "",
        type = previewKind(file);
      if (url && type === "img")
        return (
          '<span class="project-file-preview"><img src="' +
          esc(url) +
          '" alt="' +
          esc(file.original_name) +
          '" loading="lazy"></span>'
        );
      if (url && type === "video")
        return (
          '<span class="project-file-preview video-still"><video muted playsinline tabindex="-1" aria-hidden="true" src="' +
          esc(url) +
          '" preload="metadata"></video></span>'
        );
      return '<span class="project-file-preview">' + bootstrapFileIcon(file) + "</span>";
    }
    function projectFilePicker(group) {
      return (
        '<label class="project-file-add' +
        (fileUploadBusy ? " is-busy" : "") +
        '" aria-label="Añadir archivo a ' +
        (group === "base" ? "Base" : "Archivos") +
        '" title="Añadir archivo"><span aria-hidden="true">＋</span><input type="file" name="files" multiple data-project-file-input data-file-group="' +
        group +
        '" aria-label="Buscar archivos en ' +
        (group === "base" ? "Base" : "Archivos") +
        '" ' +
        (fileUploadBusy ? "disabled" : "") +
        "></label>"
      );
    }
    function fileOptions(file) {
      const id = esc(file.id);
      const name = esc(file.original_name || "Archivo");
      const option = (action, icon, label) =>
        `<button type="button" data-action="${action}" data-file-id="${id}">${HubUI.icon(icon)}${label}</button>`;
      return `<button type="button" class="file-options-trigger" data-action="file-options"
        popovertarget="options-${id}" aria-controls="options-${id}" aria-expanded="false" aria-label="Opciones de ${name}" title="Opciones del archivo">
        ${HubUI.icon("three-dots")}</button>
        <div popover="auto" class="file-options" id="options-${id}" role="group" aria-label="Opciones de ${name}">
          ${readOnly ? "" : option("rename-file", "pencil", "Editar")}
          <a ${file.signed_url ? `href="${esc(file.signed_url)}" target="_blank" rel="noopener noreferrer"` : 'aria-disabled="true"'}>${HubUI.icon("arrow-up-right")}Abrir</a>
          ${option("download-file", "download", "Descargar")}
          ${readOnly ? "" : option("delete-project-file", "trash3", "Borrar")}
        </div>`;
    }
    function showFileOptions(trigger) {
      const panel = trigger.nextElementSibling;
      if (panel.matches(":popover-open")) return panel.hidePopover();
      const rect = trigger.getBoundingClientRect();
      panel.showPopover();
      trigger.setAttribute("aria-expanded", "true");
      panel.style.left = Math.max(8, Math.min(rect.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 8)) + "px";
      panel.style.top = Math.max(8, rect.bottom + panel.offsetHeight + 12 > innerHeight
        ? rect.top - panel.offsetHeight - 4 : rect.bottom + 4) + "px";
      const close = () => panel.hidePopover();
      const scroll = trigger.closest(".project-file-tile").parentElement;
      const onScroll = e => {
        if (e.target.contains(scroll)) close();
      };
      document.addEventListener("scroll", onScroll, true);
      window.addEventListener("resize", close);
      panel.onbeforetoggle = e => {
        if (e.newState !== "closed") return;
        trigger.setAttribute("aria-expanded", "false");
        document.removeEventListener("scroll", onScroll, true);
        window.removeEventListener("resize", close);
      };
      panel.querySelector("button, a[href]").focus({ preventScroll: true });
    }
    async function downloadFile(file) {
      try {
        const { data, error } = await client.storage.from("hub-project-files").download(file.storage_path);
        if (error || !data) throw error;
        const link = document.createElement("a");
        link.href = URL.createObjectURL(data);
        link.download = file.original_name || "Archivo";
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      } catch {
        HubUI.notify("No se pudo descargar el archivo. Inténtalo de nuevo.", true);
      }
    }
    function fileMarkup(file) {
      var name = String(file.original_name || "Archivo"),
        url = file.signed_url || "";
      return (
        '<article class="project-file-card project-file-tile" data-preview-id="' + esc(file.id) + '"><a ' +
        (url
          ? 'href="' + esc(url) + '" target="_blank" rel="noopener noreferrer"'
          : 'aria-disabled="true" title="No se pudo abrir el archivo"') +
        ">" +
        filePreview(file) +
        '<span class="project-file-meta"><strong title="' +
        esc(name) +
        '">' +
        esc(name) +
        "</strong><small>" +
        esc(isBase(file) && /cotiz/i.test(file.original_name) ? "Cotización" : fileCategory(file.category, file.category_label)) +
        " · " +
        esc(formatBytes(file.size_bytes)) +
        '</small></span></a>' + fileOptions(file) + '</article>'
      );
    }

    function projectFilesGroup(group, title, hint, files) {
      return (
        '<section class="project-files-group" data-drop-group="' + group + '"><h4>' +
        title +
        " <small>" +
        hint +
        '</small></h4><div class="project-files-group-body">' +
        files.map(fileMarkup).join("") +
        (readOnly ? "" : projectFilePicker(group)) +
        "</div></section>"
      );
    }
    function projectFilesMarkup() {
      var baseFiles = detailFiles.filter(isBase),
        otherFiles = detailFiles.filter(f => !isBase(f)),
        feedback = fileUploadMessage
          ? '<p class="project-upload-message' +
            (fileUploadMessageError ? " error" : "") +
            '" role="' +
            (fileUploadMessageError ? "alert" : "status") +
            '">' +
            esc(fileUploadMessage) +
            "</p>"
          : "";
      return (
        '<section class="project-detail-section project-files-section"><div class="project-detail-section-head"><h3>Archivos <span class="project-section-count">' +
        detailFiles.length +
        '</span></h3>' +
        (readOnly ? "" : '<small>Arrastra archivos a cada sección o usa el botón +</small>') +
        '</div><div class="project-files-groups">' +
        (readOnly ? "" : projectFilesGroup("base", "Archivos base", "(cotización, rectificación, fotos, etc.)", baseFiles)) +
        projectFilesGroup(
          "documents",
          "Archivos finales",
          "(plano, despiece, etc.)",
          otherFiles,
        ) +
        "</div>" +
        feedback +
        "</section>"
      );
    }
    function historyMarkup() {
      if (!detailHistory.length)
        return '<p class="project-history-empty">Los cambios aparecerán aquí con su fecha.</p>';
      return (
        '<ol class="project-history-list">' +
        detailHistory
          .map(function (item) {
            const actor =
              item.author ||
              (item.actor_id && item.actor_id === authUser?.id
                ? authUser.user_metadata?.display_name || "Tú"
                : "Autor no disponible");
            return (
              '<li class="project-history-item"><p>' +
              esc(HubNotices.label(item.event_text)) +
              "</p><small>" +
              esc(actor) +
              " · " +
              esc(timeLabel(item.created_at)) +
              "</small></li>"
            );
          })
          .join("") +
        "</ol>"
      );
    }
    const sections = {
      description: [".project-detail-description-card","Descripción"],
      definitions: [".project-material-definition-section","Definiciones"],
      files: [".project-files-section","Archivos"],
      shopping: [".project-shopping","Materiales"],
      signals: [".project-signals-panel","Señales"],
      history: [".project-history","Historial"],
    };
    function sectionNav(p, total) {
      const pinned = HubUI.preferences().pinned.includes(String(p.id));
      const counts = { files: detailLoading ? null : detailFiles.length, shopping: total, signals: projectActiveSignals(p).length };
      const links = Object.entries(sections).map(([key,[,label]]) =>
        `<button type="button" data-jump="${key}" ${key === "files" && detailLoading ? "disabled" : ""}>${label}${counts[key] != null ? " (" + counts[key] + ")" : ""}</button>`).join("");
      return `<nav class="project-jumps" aria-label="Secciones del proyecto">
        <div>${links}${p.archived_at ? "" : `<button type="button" data-route="calendar">${HubUI.icon("calendar3")} Ver Gantt</button>
          <button type="button" data-route="materials">${HubUI.icon("cart3")} Lista de compra</button>`}</div>
        <button type="button" data-action="project-summary" aria-label="Descargar resumen del proyecto en PDF"
          title="Descargar resumen del proyecto en PDF">${HubUI.icon("download")} Resumen PDF</button>
        <button type="button" data-pin aria-pressed="${pinned}" title="${pinned ? "Desfijar de Inicio" : "Fijar en Inicio"}" aria-label="${pinned ? "Desfijar de Inicio" : "Fijar en Inicio"}">${HubUI.icon("pin-angle")}</button>
        <button type="button" data-copy-link aria-label="Copiar enlace del proyecto" title="Copiar enlace del proyecto">${HubUI.icon("link-45deg")}</button>
      </nav>`;
    }
    function highlight(el) {
      el.tabIndex = -1;
      el.focus({preventScroll:true});
      el.scrollIntoView({block:"center",inline:"nearest"});
      el.classList.add("hub-target");
      setTimeout(() => el.classList.remove("hub-target"),4000);
    }
    function jumpToSection(key) {
      if (!Object.hasOwn(sections,key)) return;
      if (key === "description" && descriptionCollapsed) {
        descriptionCollapsed = false;
        draw();
      }
      const el = detailPortal?.querySelector(sections[key][0]);
      if (!el) return;
      el.tabIndex = -1;
      el.focus({ preventScroll:true });
      el.scrollIntoView({ block:"start", behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
        el.animate([{boxShadow:"0 0 0 2px #087e96"},{boxShadow:"0 0 0 2px transparent"}], {duration:1300});
    }
    function descriptionSection(p) {
      const text = p.description || "";
      const editing = descriptionEditing && !readOnly;
      const collapsed = !editing && descriptionCollapsed && !!text;
      const edit = readOnly || editing ? "" :
        `<button type="button" data-action="edit-description" aria-label="Editar descripción">${HubUI.icon("pencil")} ${text ? "Editar" : "Agregar"}</button>`;
      const toggle = !text || editing ? "" :
        `<button type="button" data-action="toggle-description" aria-expanded="${!collapsed}" aria-controls="projectDescriptionText" aria-label="${collapsed ? "Mostrar descripción" : "Contraer descripción"}" title="${collapsed ? "Mostrar descripción" : "Contraer descripción"}">${HubUI.icon("chevron-down")}</button>`;
      return `<section class="project-detail-section project-detail-description-card" aria-labelledby="projectDescriptionTitle">
        <div class="project-detail-description-head">
          <h3 id="projectDescriptionTitle">Descripción del proyecto</h3>${edit}${toggle}
        </div>
        ${editing ? `<form class="project-description-form" id="projectDescriptionForm">
          <textarea name="description" rows="6" aria-labelledby="projectDescriptionTitle" placeholder="Agrega detalles, acuerdos o indicaciones para el equipo.">${esc(text)}</textarea>
          <div class="project-description-actions"><button class="project-detail-cancel" type="button" data-action="cancel-description">Cancelar</button><button class="project-detail-primary" type="submit">Guardar</button></div>
        </form>` : `<p id="projectDescriptionText" ${collapsed ? "hidden" : ""}>${text ? esc(text) : '<span class="project-detail-muted">Sin descripción.</span>'}</p>`}
      </section>`;
    }
    function detailMarkup(p) {
      var id = String(p.id),
        items = projectItemsFor(id),
        progress = projectProgress(id),
        status = materialStatus((projectMaterials[id] || {}).status || "pendiente"),
        percent = progress.total ? Math.round((progress.bought / progress.total) * 100) : 0;
      var rows = items.length
        ? items
            .map(function (item) {
              const editor = nameEditor.row(item);
              if (editor) return editor;
              var link = normalizeLink(item.link);
              return (
                '<li class="' +
                (item.purchased ? "purchased" : "") +
                '"><label><input type="checkbox" ' + (readOnly ? "disabled " : "") + 'data-action="toggle-project-material" data-item-id="' +
                esc(item.id) +
                '" ' +
                (item.purchased ? "checked" : "") +
                "> <span>" +
                esc(item.name) +
                "</span></label>" +
                HubMaterials.nameButton(item) +
                (link
                  ? '<a class="project-material-link" href="' +
                    esc(link) +
                    '" target="_blank" rel="noopener noreferrer" title="Abrir enlace">↗</a>'
                  : "") +
                '<button type="button" class="project-material-link-edit" data-action="material-link" data-item-id="' +
                esc(item.id) +
                '" title="Agregar o editar enlace">' +
                HubUI.icon("link-45deg") +
                '</button><button type="button" class="project-material-delete" data-action="delete-project-material" data-item-id="' +
                esc(item.id) +
                '" title="Quitar material" aria-label="Quitar ' +
                esc(item.name) +
                '">×</button></li>'
              );
            })
            .join("")
        : '<li class="project-detail-muted">Agrega aquí los materiales que se comprarán.</li>';
      var add = materialAddOpen
        ? '<form class="project-material-add" id="projectMaterialForm"><input name="name" maxlength="160" required placeholder="Añade un elemento"><input name="link" type="url" maxlength="2048" placeholder="Enlace (opcional)"><button type="submit">Añadir</button><button type="button" class="project-detail-cancel" data-action="cancel-project-material">Cancelar</button></form>'
        : '<button type="button" class="project-detail-primary project-material-add-toggle" data-action="add-project-material">＋ Añade un elemento</button>';
      var editForm = inlineProjectEditing
        ? '<form class="project-inline-form" id="projectInlineForm"><label>Nombre del proyecto<input name="name" maxlength="120" required value="' +
          esc(p.name) +
          '"></label><div class="project-inline-fields"><label>Cliente<input name="client_name" maxlength="160" value="' +
          esc(p.client_name || "") +
          '"></label><label>Dirección<input name="address" maxlength="240" value="' +
          esc(p.address || "") +
          '"></label><label>Inicio<input name="start_date" type="date" value="' +
          esc(p.start_date || "") +
          '"></label><label>Venta<input name="sale_date" type="date" value="' +
          esc(p.sale_date || "") +
          installationField(p) +
          '"></label><label>Entrega<input name="delivery_date" type="date" value="' +
          esc(p.delivery_date || "") +
          '"></label>' +
          projectColorPickerMarkup(p.color) +
          '</div><div class="project-inline-actions"><button class="project-detail-primary" type="submit">Guardar cambios</button><button class="project-detail-cancel" type="button" data-action="cancel-inline-edit">Cancelar</button></div></form>'
        : "";
      var title = inlineProjectEditing
        ? ""
        : '<h2 id="projectDetailTitle">' +
          esc(p.name) +
          '</h2><button class="project-inline-pencil" type="button" data-action="edit-detail" aria-label="Editar encabezado del proyecto" title="Editar encabezado del proyecto"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 4 4M4 20l4.4-.9L19 8.5a2.8 2.8 0 0 0-4-4L4.4 15.1 4 20Z"/></svg></button>';
      const stageControl = readOnly ? "<strong>" + esc(STATUSES.find(s => s.id === p.status)?.label) + "</strong>" : p.archived_at
        ? ""
        : '<label class="project-detail-stage">Etapa<select data-change-stage aria-label="Cambiar etapa del proyecto">' +
          STATUSES.map(
            (s) =>
              '<option value="' +
              s.id +
              '" ' +
              (s.id === p.status ? "selected" : "") +
              ">" +
              s.label +
              "</option>",
          ).join("") +
          "</select></label>";
      var meta = inlineProjectEditing
        ? editForm
        : '<div class="project-detail-meta"><span>Cliente: <strong>' +
          esc(p.client_name || "Por definir") +
          "</strong></span><span>Dirección: <strong>" +
          esc(p.address || "Por definir") +
          "</strong></span><span>Inicio: <strong>" +
          esc(p.start_date ? labelDate(p.start_date) : "Por definir") +
          "</strong></span><span>Venta: <strong>" +
          esc(p.sale_date ? labelDate(p.sale_date) : "Por definir") +
          "</strong></span><span>Inicio instalación: <strong>" +
          esc(installationStart(p) ? labelDate(installationStart(p)) : "Por definir") +
          "</strong></span><span>Entrega: <strong>" +
          esc(p.delivery_date ? labelDate(p.delivery_date) : "Por definir") +
          "</strong></span></div>";
      return (
        '<div class="project-detail-backdrop"><section class="project-detail-dialog" data-active-project="' + esc(p.id) + '" role="dialog" aria-modal="true" aria-label="Detalle: ' +
        esc(p.name) +
        '"><header class="project-detail-top"><div class="project-detail-top-copy"><span class="project-detail-eyebrow">Detalle del proyecto</span><div class="project-detail-titleline"><span class="project-color-dot" style="background-color:' +
        safeColor(p.color) +
        '" aria-label="Color del proyecto"></span>' +
        title +
        signalMarkers(p) +
        "</div>" +
        meta +
        '</div><button class="project-detail-close" type="button" data-action="close-detail" aria-label="Cerrar"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button></header>' +
        sectionNav(p, progress.total) +
        '<div class="project-detail-layout"><main class="project-detail-main">' +
        descriptionSection(p) +
        materialDefinitionsSection(p) +
        (detailLoading ? HubUI.loading("Cargando archivos…") : projectFilesMarkup()) +
        '<section class="project-detail-section project-shopping"><div class="project-detail-section-head"><h3>Materiales</h3><div class="project-material-state">' +
        MaterialPrint.button(progress.total) + '<span class="materials-status ' +
        status.className +
        '">' +
        status.label +
        '</span></div></div><div class="project-material-progress"><div class="project-material-progress-track" role="progressbar" aria-valuenow="' +
        percent +
        '" aria-valuemin="0" aria-valuemax="100"><span style="width:' +
        percent +
        '%"></span></div><small>' +
        progress.bought +
        "/" +
        progress.total +
        ' comprados</small></div><ul class="project-material-list">' +
        rows +
        "</ul>" +
        add +
        "</section>" +
        (detailMessage
          ? '<p class="project-detail-message' +
            (detailMessageError ? " error" : "") +
            '" role="status">' +
            esc(detailMessage) +
            "</p>"
          : "") +
        '</main><aside class="project-detail-sidebar">' +
        projectSignalsPanel(p) +
        '<section class="project-history"><h3>Historial de edición</h3>' +
        (detailLoading ? HubUI.loading("Cargando historial…") : historyMarkup()) +
        '</section></aside></div><footer class="project-detail-actions">' +
        stageControl +
        '<span class="project-detail-action-spacer"></span>' +
        (p.archived_at
          ? '<button type="button" data-action="restore-project" data-id="' +
            esc(id) +
            '">Reabrir proyecto</button>'
          : '<button type="button" data-action="archive-project" data-id="' +
            esc(id) +
            '">Terminar proyecto</button>') +
        '<button type="button" class="project-detail-primary" data-action="close-detail">Cerrar</button></footer></section></div>'
      );
    }

    async function refreshProjectData(message) {
      if (message) projectRefreshMessage = message;
      if (projectRefreshPromise) {
        projectRefreshQueued = true;
        return projectRefreshPromise;
      }
      var keep = detailProjectId;
      beginProjectRenderBatch();
      projectRefreshPromise = (async function () {
        try {
          do {
            projectRefreshQueued = false;
            await load();
            if (keep && detailProjectId === keep) await loadProjectDetail();
          } while (projectRefreshQueued);
          if (projectRefreshMessage && keep === detailProjectId) {
            detailMessage = projectRefreshMessage;
            detailMessageError = false;
          }
          draw();
        } finally {
          projectRefreshPromise = null;
          projectRefreshMessage = "";
          endProjectRenderBatch();
        }
      })();
      return projectRefreshPromise;
    }
    async function updateMaterial(itemId, changes) {
      try {
        var r = await client.from("hub_project_material_items").update(changes).eq("id", itemId).select("id").single();
        if (r.error) throw r.error;
        await refreshProjectData("Lista de materiales actualizada.");
        if (host && "purchased" in changes)
          HubUI.materialUndo(client, itemId, changes.purchased, () => refreshProjectData("Compra actualizada."));
      } catch (error) {
        detailMessage = error.message || "No se pudo actualizar el material.";
        detailMessageError = true;
        draw();
      }
    }
    async function deleteMaterial(itemId) {
      try {
        var r = await client.from("hub_project_material_items").delete().eq("id", itemId);
        if (r.error) throw r.error;
        await refreshProjectData("Material quitado de la lista.");
      } catch (error) {
        detailMessage = error.message || "No se pudo quitar el material.";
        detailMessageError = true;
        draw();
      }
    }
    async function deleteProjectFile(file) {
      try {
        var storage = await client.storage.from("hub-project-files").remove([file.storage_path]);
        if (storage.error) throw storage.error;
        var r = await client.from("hub_project_files").delete().eq("id", file.id);
        if (r.error) throw r.error;
        await refreshProjectData("Archivo eliminado.");
      } catch (error) {
        detailMessage = error.message || "No se pudo eliminar el archivo.";
        detailMessageError = true;
        draw();
      }
    }
    function setupFileDrops(portal) {
      let highlighted;
      function highlight(zone) {
        if (zone === highlighted) return;
        highlighted?.classList.remove("file-drop-active");
        highlighted = zone;
        zone?.classList.add("file-drop-active");
      }
      portal.ondragover = portal.ondragenter = portal.ondrop = e => {
        if (!e.dataTransfer?.types.includes("Files")) return;
        e.preventDefault();
        e.stopPropagation();
        const zone = !readOnly && !fileUploadBusy && e.target.closest("[data-drop-group]");
        if (e.type === "drop") {
          highlight(null);
          if (zone) uploadProjectFiles(e.dataTransfer.files, zone.dataset.dropGroup);
        } else {
          e.dataTransfer.dropEffect = zone ? "copy" : "none";
          highlight(zone || null);
        }
      };
      portal.ondragleave = e => {
        if (!highlighted?.contains(e.relatedTarget)) highlight(null);
      };
    }
    async function uploadProjectFiles(selection, group) {
      const files = Array.from(selection);
      const projectId = detailProjectId;
      if (readOnly || fileUploadBusy || !projectId || !files.length || !["base","documents"].includes(group)) return;
      if (!client || !authUser) {
        fileUploadMessage = "Inicia sesión para subir archivos.";
        fileUploadMessageError = true;
        draw();
        return;
      }
      fileUploadBusy = true;
      fileUploadMessage =
        "Subiendo " + files.length + " archivo" + (files.length === 1 ? "" : "s") + "…";
      fileUploadMessageError = false;
      draw();
      var uploaded = [],
        failures = [];
      for (var i = 0; i < files.length; i++) {
        var file = files[i];
        if (file.size > 52428800) {
          failures.push("«" + file.name + "» supera el límite de 50 MB por archivo.");
          continue;
        }
        var category =
            group === "base" || /cotiz/i.test(file.name)
              ? /^(image|video)\//i.test(file.type)
                ? "foto_video"
                : "rectificacion"
              : "otro",
          customCategory =
            group === "documents" ? file.name.replace(/\.[^/.]+$/, "").trim() || "Archivo" : "",
          safeName =
            file.name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "archivo",
          path = projectId + "/" + crypto.randomUUID() + "-" + safeName;
        try {
          var result = await client.storage.from("hub-project-files").upload(path, file, {
            contentType: file.type || "application/octet-stream",
            upsert: false,
          });
          if (result.error) throw result.error;
          var meta = await client.from("hub_project_files").insert({
            project_id: projectId,
            original_name: file.name,
            storage_path: path,
            category: category,
            category_label: customCategory,
            content_type: file.type || null,
            size_bytes: file.size,
            uploaded_by: (authUser && authUser.id) || null,
          });
          if (meta.error) {
            await client.storage.from("hub-project-files").remove([path]);
            throw meta.error;
          }
          uploaded.push(file.name);
        } catch (error) {
          failures.push(uploadErrorMessage(error, file.name));
        }
      }
      if (detailProjectId !== projectId) return;
      fileUploadBusy = false;
      if (failures.length) {
        fileUploadMessage =
          (uploaded.length ? "Subidos: " + uploaded.join(", ") + ". " : "") +
          failures.slice(0, 3).join(" ");
        if (failures.length > 3)
          fileUploadMessage += " Y " + (failures.length - 3) + " error(es) más.";
        fileUploadMessageError = true;
      } else {
        fileUploadMessage =
          uploaded.length === 1
            ? "Archivo subido: " + uploaded[0]
            : "Se subieron " + uploaded.length + " archivos.";
        fileUploadMessageError = false;
      }
      await refreshProjectData();
    }
    function nextStageName(status) {
      var index = STATUSES.findIndex(function (s) {
        return s.id === (status || "backlog");
      });
      return index >= 0 && index < STATUSES.length - 1 ? STATUSES[index + 1].label : "";
    }
    function stageDelay(p, todayISO) {
      const end = stageTimelineFor(p)[p.status]?.end_date;
      if (!end || end >= todayISO || p.ready_for_next_stage ||
          projectActiveSignals(p).some(s => s.signal_type === "ready")) return null;
      const days = (Date.parse(todayISO) - Date.parse(end)) / 86400000;
      return { end, text: days + (days === 1 ? " día de atraso" : " días de atraso") };
    }
    function ganttStageNumberBadge(p, todayISO) {
      const stageId = p.status || "backlog";
      var index = STATUSES.findIndex(function (stage) {
          return stage.id === stageId;
        }),
        stage = STATUSES[index >= 0 ? index : 0],
        number = index >= 0 ? index + 1 : 1;
      const delay = stageDelay(p, todayISO);
      const label = "Etapa " + number + ": " + stage.label;
      if (!delay) return `<span class="gantt-stage-number" title="${esc(label)}" aria-label="${esc(label)}">${number}</span>`;
      const detail = delay.text + " · Fin previsto: " + HubUI.dateLabel(delay.end);
      return `<span class="gantt-stage-number is-late" tabindex="0" role="img"
        aria-label="${esc(label + " · " + detail)}">${number}
        <span class="stage-delay-tip" aria-hidden="true">${esc(stage.label)} · ${esc(detail)}</span></span>`;
    }
    function ganttSignalMarkup(p) {
      var list = projectActiveSignals(p);
      if (!list.length) return "";
      return (
        '<span class="gantt-status-signals">' +
        list
          .map(function (s) {
            var label = signalLabel(s),
              d = s.description ? " · " + HubNotices.label(s.description) : "";
            return (
              '<span class="gantt-signal-icon gantt-signal-' +
              esc(signalClass(s)) +
              '" title="' +
              esc(label + d) +
              '" aria-label="' +
              esc(label + d) +
              '">' +
              signalIcon(s) +
              "</span>"
            );
          })
          .join("") +
        "</span>"
      );
    }
    function ganttMarkerLegend() {
      return (
        '<div class="gantt-marker-legend" aria-label="Significado de las etapas y señales"><span class="gantt-marker-legend-title">Etapa actual</span>' +
        STATUSES.map(function (stage, index) {
          if (!visibleStages.includes(stage)) return "";
          return (
            '<span class="gantt-legend-stage"><span class="gantt-stage-number" aria-hidden="true">' +
            (index + 1) +
            "</span>" +
            esc(stage.label) +
            "</span>"
          );
        }).join("") +
        '<span class="gantt-legend-stage"><span class="gantt-stage-number is-late" aria-hidden="true">!</span>Etapa atrasada</span>' +
        `<span class="gantt-legend-signal signal-ready">${signalIcon({signal_type:"ready"})} Listo para avanzar</span>
         <span class="gantt-legend-signal signal-alert-alert">${signalIcon({signal_type:"alert"})} Alerta</span>
         <span class="gantt-legend-signal signal-pending">${signalIcon({signal_type:"pending"})} Pendiente</span></div>`
      );
    }
    const stageTimelineFor = HubUI.stageTimelineFor;
    function dateISO(d) {
      return (
        d.getFullYear() +
        "-" +
        String(d.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(d.getDate()).padStart(2, "0")
      );
    }
    function hideGanttHover() {
      if (!host) return;
      host.querySelectorAll(".gantt-date-tooltip").forEach(function (t) {
        t.hidden = true;
      });
    }
    function handleGanttHover(e) {
      if (!host) return;
      var chart = e.target.closest && e.target.closest(".gantt-chart");
      if (!chart) {
        hideGanttHover();
        return;
      }
      var tip = chart.querySelector(".gantt-date-tooltip");
      if (!tip) return;
      var line = e.target.closest(".gantt-today-line");
      var resizeHandle =
        e.target.closest && e.target.closest("[data-project-resize],[data-stage-resize]");
      var bar = e.target.closest(".gantt-bar,.gantt-stage-bar");
      if (!bar && !line && resizeHandle) bar = chart.querySelector(".gantt-bar,.gantt-stage-bar");
      var label = "";
      if (line) {
        label = "Hoy · " + (line.dataset.date || chart.dataset.today || "");
      } else if (bar) {
        var from = parseDate(bar.dataset.dateStart),
          to = parseDate(bar.dataset.dateEnd),
          rect = bar.getBoundingClientRect();
        var ratio = rect.width
          ? Math.max(0, Math.min(0.999, (e.clientX - rect.left) / rect.width))
          : 0;
        if (from && to) {
          var count = Math.max(1, Math.round((to - from) / 86400000) + 1),
            date = new Date(from);
          date.setDate(date.getDate() + Math.floor(ratio * count));
          label = new Intl.DateTimeFormat("es-CL", {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric",
          }).format(date);
        }
      }
      if (!label) {
        tip.hidden = true;
        return;
      }
      tip.textContent = bar?.dataset.partName ? bar.dataset.partName + " · " + label : label;
      tip.hidden = false;
      var box = chart.getBoundingClientRect();
      tip.style.left = Math.max(45, Math.min(chart.clientWidth - 45, e.clientX - box.left)) + "px";
    }
    function startWeek(d) {
      var x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
      x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
      return x;
    }
    function stagePosition(bar, startIso, endIso) {
      var base = parseDate(ganttStartDate),
        from = parseDate(startIso),
        to = parseDate(endIso);
      if (!base || !from || !to || !ganttWindowDays) return;
      var left = Math.max(0, (Math.round((from - base) / 86400000) / ganttWindowDays) * 100),
        right = Math.min(100, ((Math.round((to - base) / 86400000) + 1) / ganttWindowDays) * 100);
      bar.style.left = left + "%";
      bar.style.width = Math.max(0, right - left) + "%";
    }
    function isoShift(iso, days) {
      var d = parseDate(iso);
      if (!d) return iso;
      d.setDate(d.getDate() + days);
      return dateISO(d);
    }
    function projectBarBounds(startIso, endIso) {
      var base = parseDate(ganttStartDate),
        from = parseDate(startIso),
        to = parseDate(endIso);
      if (!base || !from || !to) return { left: 0, width: 0 };
      var left = Math.max(0, (Math.round((from - base) / 86400000) / ganttWindowDays) * 100),
        right = Math.min(100, ((Math.round((to - base) / 86400000) + 1) / ganttWindowDays) * 100);
      return { left: left, width: Math.max(0, right - left) };
    }
    function moveProjectBarVisual(drag) {
      var bounds = projectBarBounds(drag.start, drag.end);
      drag.bar.style.left = bounds.left + "%";
      drag.bar.style.width = bounds.width + "%";
      if (drag.startHandle) drag.startHandle.style.left = bounds.left + "%";
      if (drag.endHandle)
        drag.endHandle.style.left = Math.min(100, bounds.left + bounds.width) + "%";
      drag.bar.dataset.dateStart = drag.start;
      drag.bar.dataset.dateEnd = drag.end;
      var visibleStart = parseDate(drag.start),
        visibleEnd = parseDate(drag.end),
        windowStart = parseDate(ganttStartDate),
        windowEnd = new Date(windowStart);
      windowEnd.setDate(windowEnd.getDate() + ganttWindowDays - 1);
      if (visibleStart < windowStart) visibleStart = windowStart;
      if (visibleEnd > windowEnd) visibleEnd = windowEnd;
      drag.bar.dataset.dateStart = dateISO(visibleStart);
      drag.bar.dataset.dateEnd = dateISO(visibleEnd);
      drag.bar.title = "Proyecto: " + labelDate(drag.start) + " – " + labelDate(drag.end);
    }
    function beginProjectBarResize(e, handle) {
      if (!handle || e.button !== 0 || savingParts) return;
      var id = String(handle.dataset.projectId),
        p = projects.find(function (x) {
          return String(x.id) === id;
        }),
        chart = handle.closest(".gantt-chart"),
        bar = chart && chart.querySelector(".gantt-bar"),
        start = parseDate(p && p.start_date),
        end = parseDate(p && p.delivery_date);
      if (!p || !chart || !bar || !start || !end) return;
      e.preventDefault();
      try {
        host.setPointerCapture(e.pointerId);
      } catch (err) {}
      projectBarDrag = {
        id: id,
        edge: handle.dataset.projectResize,
        startX: e.clientX,
        chartWidth: Math.max(1, chart.clientWidth),
        windowDays: ganttWindowDays,
        start: dateISO(start),
        end: dateISO(end),
        initialStart: dateISO(start),
        initialEnd: dateISO(end),
        saleDate: p.sale_date || "",
        install: installationStart(p),
        bar: bar,
        startHandle: chart.querySelector('[data-project-resize="start"]'),
        endHandle: chart.querySelector('[data-project-resize="end"]'),
        moved: false,
      };
    }
    function moveProjectBarResize(e) {
      if (!projectBarDrag) return;
      var drag = projectBarDrag,
        delta = Math.round(((e.clientX - drag.startX) / drag.chartWidth) * drag.windowDays);
      if (drag.edge === "start") {
        drag.start = isoShift(drag.initialStart, delta);
        const maxStart =
          (drag.saleDate >= drag.initialStart && drag.saleDate) || drag.install || drag.initialEnd;
        if (drag.start > maxStart) drag.start = maxStart;
        drag.end = drag.initialEnd;
      } else {
        drag.start = drag.initialStart;
        drag.end = isoShift(drag.initialEnd, delta);
        var minEnd = drag.initialStart;
        if (drag.saleDate && drag.saleDate > minEnd) minEnd = drag.saleDate;
        if (drag.install > minEnd) minEnd = drag.install;
        if (drag.end < minEnd) drag.end = minEnd;
      }
      drag.moved = drag.start !== drag.initialStart || drag.end !== drag.initialEnd;
      moveProjectBarVisual(drag);
      e.preventDefault();
    }
    async function endProjectBarResize() {
      if (!projectBarDrag) return;
      var drag = projectBarDrag;
      projectBarDrag = null;
      if (!drag.moved) return;
      var p = projects.find(function (x) {
        return String(x.id) === drag.id;
      });
      if (!p) return;
      var changes = { id: p.id };
      if (drag.edge === "start") changes.start_date = drag.start;
      else changes.delivery_date = drag.end;
      if (!(await saveProject(changes, false))) {
        cancelStageResize();
        draw();
      }
    }
    function beginStageResize(e) {
      if (readOnly) return;
      if (
        e.target.closest &&
        e.target.closest(".gantt-bar,.gantt-stage-bar,[data-project-resize],[data-stage-resize]")
      )
        hideGanttHover();
      var projectHandle = e.target.closest && e.target.closest("[data-project-resize]");
      if (projectHandle) {
        beginProjectBarResize(e, projectHandle);
        return;
      }
      var handle = e.target.closest && e.target.closest("[data-stage-resize]");
      if (!handle || e.button !== 0 || savingParts) return;
      var id = String(handle.dataset.projectId),
        stage = handle.dataset.stageId,
        p = projects.find(function (x) {
          return String(x.id) === id;
        });
      if (!p || (authUser && !stageSchemaReady)) return;
      var bar = handle.closest(".gantt-stage-bar"),
        chart = handle.closest(".gantt-chart"),
        timeline = stageTimelineFor(p)[stage],
        partIndex = Number(bar.dataset.partIndex),
        range = HubUI.stageParts(timeline)[partIndex],
        start = parseDate(range && range.start_date),
        end = parseDate(range && range.end_date),
        projectStart = parseDate(p.start_date),
        projectEnd = parseDate(p.delivery_date);
      if (!bar || !chart || !start || !end || !projectStart || !projectEnd) return;
      e.preventDefault();
      try {
        host.setPointerCapture(e.pointerId);
      } catch (err) {}
      stageDrag = {
        id: id,
        stage: stage,
        partIndex,
        original: JSON.stringify(timeline),
        edge: handle.dataset.stageResize,
        startX: e.clientX,
        chartWidth: Math.max(1, chart.clientWidth),
        windowDays: ganttWindowDays,
        rangeStart: dateISO(start),
        rangeEnd: dateISO(end),
        initialRangeStart: dateISO(start),
        initialRangeEnd: dateISO(end),
        projectStart: dateISO(projectStart),
        projectEnd: dateISO(projectEnd),
        bar: bar,
        moved: false,
      };
    }
    function moveStageResize(e) {
      if (!stageDrag) return;
      var drag = stageDrag,
        delta = Math.round(((e.clientX - drag.startX) / drag.chartWidth) * drag.windowDays),
        low = drag.projectStart,
        high = drag.projectEnd;
      if (drag.edge === "start") {
        var next = isoShift(drag.initialRangeStart, delta);
        if (next < low) next = low;
        if (next > drag.initialRangeEnd) next = drag.initialRangeEnd;
        drag.rangeStart = next;
        drag.rangeEnd = drag.initialRangeEnd;
      } else {
        drag.rangeStart = drag.initialRangeStart;
        var finish = isoShift(drag.initialRangeEnd, delta);
        if (finish > high) finish = high;
        if (finish < drag.initialRangeStart) finish = drag.initialRangeStart;
        drag.rangeEnd = finish;
      }
      drag.moved =
        drag.rangeStart !== drag.initialRangeStart || drag.rangeEnd !== drag.initialRangeEnd;
      drag.bar.dataset.dateStart = drag.rangeStart;
      drag.bar.dataset.dateEnd = drag.rangeEnd;
      var stageName = drag.bar.parentElement.parentElement.querySelector(".gantt-stage-name span"),
        name = stageName
          ? stageName.textContent
          : (
              STATUSES.find(function (s) {
                return s.id === drag.stage;
              }) || {}
            ).label || "Etapa";
      drag.bar.title = name + ": " + labelDate(drag.rangeStart) + " – " + labelDate(drag.rangeEnd);
      stagePosition(drag.bar, drag.rangeStart, drag.rangeEnd);
      e.preventDefault();
    }
    async function endStageResize() {
      if (!stageDrag) return;
      var drag = stageDrag;
      stageDrag = null;
      if (!drag.moved) return;
      var p = projects.find(function (x) {
        return String(x.id) === drag.id;
      });
      if (!p) return;
      const parts = HubUI.stageParts(stageTimelineFor(p)[drag.stage]).slice();
      parts[drag.partIndex] = {
        ...parts[drag.partIndex],
        start_date: drag.rangeStart,
        end_date: drag.rangeEnd,
      };
      await saveParts(p, drag.stage, parts, drag.original);
    }
    function cancelStageResize() {
      const space = host?.querySelector("#projectWorkspace");
      if (space) space.rendered = null;
      if (projectBarDrag) {
        projectBarDrag = null;
        draw();
        return;
      }
      if (!stageDrag) return;
      stageDrag = null;
      draw();
    }
    let savingParts = false;
    async function saveParts(p, stage, parts, original) {
      if (savingParts) return false;
      const latest = projects.find((item) => item.id === p.id);
      if (
        !latest ||
        JSON.stringify(stageTimelineFor(latest)[stage]) !== original ||
        latest.start_date !== p.start_date ||
        latest.delivery_date !== p.delivery_date
      ) {
        HubUI.notify("Las fechas cambiaron. Vuelve a abrir la etapa.", true);
        cancelStageResize();
        draw();
        return false;
      }
      const previous = stageTimelineFor(latest)[stage];
      const range = HubUI.stageRange(parts);
      const timelines = { ...latest.stage_timelines, [stage]: range };
      const changes = { id: p.id, stage_timelines: timelines };
      if (stage === "done") timelines.installation_start = range.start_date;
      if (stage === "backlog" && range.start_date !== previous.start_date)
        changes.start_date = range.start_date;
      if (stage === "backlog" && range.end_date !== previous.end_date)
        changes.sale_date = range.end_date;
      if (stage === "planned" && range.start_date !== previous.start_date)
        changes.sale_date = range.start_date;
      const next = { ...latest, ...changes };
      const dates = stageTimelineFor(next);
      if (
        ((changes.sale_date || changes.start_date || stage === "done") &&
          !HubUI.validMilestones(next, installationStart(next))) ||
        (changes.sale_date &&
          (dates.backlog.end_date !== next.sale_date ||
            dates.planned.start_date !== next.sale_date))
      ) {
        HubUI.notify("Revisa las fechas de inicio, venta e instalación y las demás tandas.", true);
        cancelStageResize();
        draw();
        return false;
      }
      savingParts = true;
      try {
        const ok = await saveProject(changes, false);
        if (!ok) {
          const space = host?.querySelector("#projectWorkspace");
          if (space) space.rendered = null;
          draw();
          HubUI.notify("No se pudieron guardar las fechas.", true);
        }
        return ok;
      } finally {
        savingParts = false;
      }
    }
    function partEditor(control) {
      const { projectId, stageId, part } = control.dataset;
      const p = projects.find((p) => String(p.id) === projectId);
      if (!p || !stageSchemaReady || savingParts) return;
      const range = stageTimelineFor(p)[stageId],
        parts = HubUI.stageParts(range).slice();
      const original = JSON.stringify(range),
        adding = part === "add",
        index = adding ? parts.length : Number(part);
      const label = STATUSES.find((s) => s.id === stageId).label;
      const next = isoShift(range.end_date, 1);
      const suggested =
        next > p.delivery_date ? p.delivery_date : next < p.start_date ? p.start_date : next;
      const selected = parts[index] || { start_date: suggested, end_date: suggested };
      const dialog = document.createElement("dialog");
      dialog.className = "part-editor";
      dialog.setAttribute("aria-labelledby", "partTitle");
      const limits = `min="${esc(p.start_date)}" max="${esc(p.delivery_date)}" required`;
      dialog.innerHTML = `<form><small>${esc(p.name)}</small>
      <h2 id="partTitle">${esc(label)} · Tanda ${index + 1}</h2>
      <p>Plazo del proyecto · ${esc(HubUI.dateLabel(p.start_date))} – ${esc(HubUI.dateLabel(p.delivery_date))}</p>
      <label class="part-name-field">Nombre de la tanda (opcional)<input name="partName" type="text" value="${esc(selected.name || "")}" placeholder="Cocina, closets…" autocomplete="off"></label>
      <div><label>Inicio<input type="date" name="from" value="${esc(selected.start_date)}" ${limits}></label>
      <label>Término<input type="date" name="to" value="${esc(selected.end_date)}" ${limits}></label></div>
      <footer>${!adding && parts.length > 1 ? '<button type="button" class="remove-part">Eliminar tanda</button>' : ""}
      <button type="button" class="cancel-part">Cancelar</button><button type="submit" class="project-add-button">${adding ? "Agregar tanda" : "Guardar"}</button></footer></form>`;
      host.append(dialog);
      dialog.oncancel = event => { if (!HubUI.allowClose(dialog)) event.preventDefault(); };
      dialog.onclose = () => dialog.remove();
      dialog.querySelector(".cancel-part").onclick = () => dialog.close();
      const form = dialog.querySelector("form"),
        { from, to } = form.elements;
      from.onchange = () => {
        if (to.value < from.value) to.value = from.value;
      };
      form.oninput = () => to.setCustomValidity("");
      form.onsubmit = async (e) => {
        e.preventDefault();
        if (to.value < from.value) {
          to.setCustomValidity("El término debe ser igual o posterior al inicio.");
          to.reportValidity();
          return;
        }
        const updated = parts.slice();
        updated[index] = {
          start_date: from.value,
          end_date: to.value,
          name: form.elements.partName.value.trim(),
        };
        await HubUI.busy(e.submitter, async () => {
          if (await saveParts(p, stageId, updated, original)) dialog.close();
        });
      };
      const remove = dialog.querySelector(".remove-part");
      if (remove)
        remove.onclick = () => {
          if (
            !confirm(
              "¿Eliminar la tanda " +
                (selected.name ? "“" + selected.name + "”" : index + 1) +
                " de " +
                label +
                "?",
            )
          )
            return;
          HubUI.busy(remove, async () => {
            if (
              await saveParts(
                p,
                stageId,
                parts.filter((_, i) => i !== index),
                original,
              )
            )
              dialog.close();
          });
        };
      dialog.showModal();
    }
    function partControls(p, stage, index, count, filtered) {
      if (!stageSchemaReady) return "";
      const attrs = `type="button" data-project-id="${esc(p.id)}" data-stage-id="${stage.id}"`;
      const title = esc(stage.label + " de " + p.name);
      return `<div class="part-actions">
        <button ${attrs} data-part="${index}" aria-label="Editar tanda ${index + 1} de ${title}" title="Editar nombre y fechas de la tanda ${index + 1}">${filtered && count > 1 ? index + 1 + "/" + count : HubUI.icon("pencil")}</button>
        ${index === 0 || filtered ? `<button ${attrs} data-part="add" aria-label="Agregar tanda de ${title}" title="Agregar tanda de ${title}">${HubUI.icon("plus-lg")}</button>` : ""}
      </div>`;
    }
    function partBar(p, stage, range, index, count, filtered) {
      const { left, width } = projectBarBounds(range.start_date, range.end_date);
      if (width <= 0) return "";
      const end = isoShift(ganttStartDate, ganttWindowDays - 1);
      const color = stageColorPalette(p.color)[STATUSES.indexOf(stage)];
      const title = esc(
        stage.label +
          (range.name ? " " + range.name : count > 1 ? " · Tanda " + (index + 1) : "") +
          " · " +
          p.name +
          " · " +
          labelDate(range.start_date) +
          " – " +
          labelDate(range.end_date),
      );
      const attrs = `data-project-id="${esc(p.id)}" data-stage-id="${stage.id}"`;
      const handle = (edge, side, label) =>
        stageSchemaReady
          ? `<span class="gantt-stage-resize ${side}" data-stage-resize="${edge}" ${attrs} aria-label="Ajustar ${label} de ${title}"></span>`
          : "";
      return `<span class="gantt-stage-bar stage-${stage.id} ${filtered ? "gantt-filtered-stage-bar" : stage.id === p.status ? "is-active" : ""}"
        ${attrs} data-part-index="${index}" data-part-name="${esc(range.name || "")}" data-date-start="${range.start_date < ganttStartDate ? ganttStartDate : esc(range.start_date)}" data-date-end="${range.end_date > end ? end : esc(range.end_date)}"
        style="left:${left}%;width:${width}%;background-color:${color}" title="${title}">
        ${range.start_date >= ganttStartDate ? handle("start", "left", "inicio") : ""}
        ${range.end_date <= end ? handle("end", "right", "término") : ""}</span>`;
    }
    function stageMarkup(p, todayLabel, tx, todayISO) {
      const ranges = stageTimelineFor(p);
      const delay = stageDelay(p, todayISO);
      const line =
        tx >= 0 && tx < 100
          ? `<span class="gantt-today-line" data-date="${esc(todayLabel)}" style="left:${tx}%"></span>`
          : "";
      const rows = visibleStages.map((stage) => {
        const parts = HubUI.stageParts(ranges[stage.id]),
          active = stage.id === p.status;
        return parts
          .map(
            (range, i) => `<div class="gantt-stage-row${active ? " is-active" : ""}">
          <div class="gantt-stage-name"><span>${esc(stage.label)}${range.name ? " " + esc(range.name) : parts.length > 1 ? " · " + (i + 1) : ""}
          ${active && i === 0 ? (delay ? '<small class="stage-late-text">' + delay.text + '</small>' : "<small>Etapa actual</small>") : ""}</span>${partControls(p, stage, i, parts.length, false)}</div>
          <div class="gantt-chart" data-today="${esc(todayLabel)}">${line}${partBar(p, stage, range, i, parts.length, false)}<span class="gantt-date-tooltip" role="tooltip" hidden></span></div></div>`,
          )
          .join("");
      }).join("");
      return (
        rows +
        '<p class="gantt-stage-hint">' +
        (stageSchemaReady
          ? "Usa + para agregar otra tanda a una etapa. Edita el nombre y las fechas con el lápiz o arrastra los extremos de cada barra."
          : "No se pudieron cargar las fechas editables de las etapas.") +
        "</p>"
      );
    }
    function overdueRow(p, todayISO, delay) {
      const days = (Date.parse(todayISO) - Date.parse(p.delivery_date)) / 86400000;
      const id = esc(p.id);
      return `<div class="gantt-row gantt-project-row${delay ? "" : " gantt-overdue"}">
        <div class="gantt-name">
          <button type="button" class="gantt-project-name" title="Abrir ${esc(p.name)}"
            data-action="open-project" data-project-id="${id}">${esc(p.name)}</button>
          ${ganttStageNumberBadge(p, todayISO)}${ganttSignalMarkup(p)}
        </div>
        <div class="gantt-delay">
          <strong>${delay ? delay.text : days + (days === 1 ? " día de atraso" : " días de atraso")}</strong>
          <span>${delay ? "Fin de etapa" : "Entrega prevista"} · ${esc(HubUI.dateLabel(delay?.end || p.delivery_date))}</span>
          ${p.start_date ? `<button type="button" data-gantt-delivery="${esc(delay?.end || p.delivery_date)}"
            aria-label="Ver plazo de ${esc(p.name)}">← Ver plazo</button>` : ""}
        </div>
      </div>`;
    }
    function gantt() {
      var today = new Date();
      today.setHours(0, 0, 0, 0);
      var start = new Date(today),
        periodDays = ganttScale === "day" ? 1 : 7,
        periods = prefs[ganttScale];
      if (ganttScale === "week") start = startWeek(today);
      start.setDate(start.getDate() + shiftPeriods * periodDays);
      var days = periods * periodDays,
        endRange = new Date(start);
      endRange.setDate(endRange.getDate() + days);
      ganttStartDate = dateISO(start);
      ganttWindowDays = days;
      var headers = [];
      for (var i = 0; i < periods; i++) {
        var d = new Date(start);
        d.setDate(d.getDate() + i * periodDays);
        var label = new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "short" }).format(d),
          full = new Intl.DateTimeFormat("es-CL", {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric",
          }).format(d);
        if (periodDays === 1 && periods > 14) label = String(d.getDate());
        headers.push('<div class="gantt-week" title="' + esc(full) + '">' + esc(label) + "</div>");
      }
      var dated = [],
        unscheduled = [];
      const todayISO = dateISO(today);
      const isOverdue = p => p.delivery_date && p.delivery_date < todayISO &&
        p.delivery_date < ganttStartDate;
      if (ganttStageFilter === "all") {
        projects
          .filter(function (p) {
            return !p.archived_at;
          })
          .forEach(function (p) {
            var a = parseDate(p.start_date),
              b = parseDate(p.delivery_date);
            if (isOverdue(p)) {
              dated.push({ p, overdue: true });
              return;
            }
            if (!a || !b) {
              unscheduled.push(p);
              return;
            }
            if (b < start || a >= endRange) return;
            var left = Math.max(0, (Math.round((a - start) / 86400000) / days) * 100),
              right = Math.min(100, ((Math.round((b - start) / 86400000) + 1) / days) * 100),
              visibleStart = a < start ? new Date(start) : new Date(a),
              visibleEnd = b >= endRange ? new Date(endRange.getTime() - 86400000) : new Date(b);
            dated.push({
              p: p,
              left: left,
              width: Math.max(0, right - left),
              dateStart: dateISO(visibleStart),
              dateEnd: dateISO(visibleEnd),
              canResizeStart: a >= start,
              canResizeEnd: b < endRange,
            });
          });
      } else {
        projects
          .filter(function (p) {
            return !p.archived_at;
          })
          .forEach(function (p) {
            const parts = HubUI.stageParts(stageTimelineFor(p)[ganttStageFilter]);
            const before = dated.length;
            parts.forEach((range, index) => {
              if (range.end_date >= ganttStartDate && range.start_date < dateISO(endRange))
                dated.push({ p, range, index, count: parts.length });
            });
            if (dated.length === before && p.status === ganttStageFilter) {
              const delay = stageDelay(p, todayISO);
              if (isOverdue(p)) dated.push({ p, overdue: true });
              else if (delay && delay.end < ganttStartDate) dated.push({ p, overdue: true, delay });
            }
          });
      }
      var todayLabel = new Intl.DateTimeFormat("es-CL", {
          weekday: "long",
          day: "numeric",
          month: "long",
          year: "numeric",
        }).format(today),
        tx = (Math.round((today - start) / 86400000) / days) * 100;
      var rows = dated
        .map(function (x) {
          if (x.overdue) return overdueRow(x.p, todayISO, x.delay);
          var id = String(x.p.id);
          if (ganttStageFilter !== "all") {
            const stage = STATUSES.find((s) => s.id === ganttStageFilter);
            const bar = partBar(x.p, stage, x.range, x.index, x.count, true);
            return (
              '<div class="gantt-row gantt-project-row gantt-filtered-row"><div class="gantt-name"><button type="button" class="gantt-project-name" title="Abrir ' +
              esc(x.p.name) +
              '" data-action="open-project" data-project-id="' +
              esc(id) +
              '">' +
              esc(x.p.name) +
              (x.range.name
                ? '<small class="part-caption">' + esc(x.range.name) + "</small>"
                : "") +
              "</button>" +
              ganttStageNumberBadge(x.p, todayISO) +
              ganttSignalMarkup(x.p) +
              partControls(x.p, stage, x.index, x.count, true) +
              '</div><div class="gantt-chart" data-today="' +
              esc(todayLabel) +
              '">' +
              (tx >= 0 && tx <= 100
                ? '<span class="gantt-today-line" data-date="' +
                  esc(todayLabel) +
                  '" title="Hoy: ' +
                  esc(todayLabel) +
                  '" style="left:' +
                  tx +
                  '%"></span>'
                : "") +
              bar +
              '<span class="gantt-date-tooltip" role="tooltip" hidden></span></div></div>'
            );
          }
          var expanded = !!expandedGanttProjects[id];
          return (
            '<div class="gantt-row gantt-project-row"><div class="gantt-name"><button class="gantt-project-toggle" type="button" data-action="toggle-gantt-stages" data-project-id="' +
            esc(id) +
            '" aria-expanded="' +
            expanded +
            '" aria-label="' +
            (expanded ? "Ocultar" : "Mostrar") +
            " procesos de " +
            esc(x.p.name) +
            '">' +
            (expanded ? "▾" : "▸") +
            '</button><button type="button" class="gantt-project-name" title="Abrir ' +
            esc(x.p.name) +
            '" data-action="open-project" data-project-id="' +
            esc(id) +
            '">' +
            esc(x.p.name) +
            "</button>" +
            (readOnly ? "" : `<button class="gantt-quick-date" type="button" data-action="edit-table-date" data-project-id="${esc(id)}" data-field="start_date" aria-label="Editar fechas de ${esc(x.p.name)}">${HubUI.icon("pencil")}</button>`) +
            ganttStageNumberBadge(x.p, todayISO) +
            ganttSignalMarkup(x.p) +
            '</div><div class="gantt-chart" data-today="' +
            esc(todayLabel) +
            '">' +
            (tx >= 0 && tx <= 100
              ? '<span class="gantt-today-line" data-date="' +
                esc(todayLabel) +
                '" title="Hoy: ' +
                esc(todayLabel) +
                '" style="left:' +
                tx +
                '%"></span>'
              : "") +
            '<span class="gantt-bar status-' +
            esc(x.p.status || "backlog") +
            '" data-action="toggle-gantt-stages" data-project-id="' +
            esc(id) +
            '" data-date-start="' +
            esc(x.dateStart) +
            '" data-date-end="' +
            esc(x.dateEnd) +
            '" style="left:' +
            x.left +
            "%;width:" +
            x.width +
            "%;background-color:" +
            safeColor(x.p.color) +
            ";color:" +
            HubUI.readable(safeColor(x.p.color)) +
            '" title="Haz clic para desplegar los procesos de ' +
            esc(x.p.name) +
            '"><span class="gantt-bar-label">' +
            esc(x.p.name) +
            "</span></span>" +
            (x.canResizeStart
              ? '<span class="gantt-project-resize left" data-project-resize="start" data-project-id="' +
                esc(id) +
                '" style="left:' +
                x.left +
                '%" role="button" tabindex="0" aria-label="Ajustar inicio del proyecto"></span>'
              : "") +
            (x.canResizeEnd
              ? '<span class="gantt-project-resize right" data-project-resize="end" data-project-id="' +
                esc(id) +
                '" style="left:' +
                Math.min(100, x.left + x.width) +
                '%" role="button" tabindex="0" aria-label="Ajustar entrega del proyecto"></span>'
              : "") +
            '<span class="gantt-date-tooltip" role="tooltip" hidden></span></div></div>' +
            (expanded ? stageMarkup(x.p, todayLabel, tx, todayISO) : "")
          );
        })
        .join("");
      if (!rows)
        rows =
          '<div class="gantt-row"><div class="gantt-name">' +
          (ganttStageFilter === "all"
            ? "Sin proyectos con fechas en este periodo"
            : "Sin proyectos con fechas de " +
              esc(
                (
                  STATUSES.find(function (stage) {
                    return stage.id === ganttStageFilter;
                  }) || {}
                ).label || "la etapa",
              )) +
          '</div><div class="gantt-chart"></div></div>';
      var scaleLabel = "Desde el ",
        stepLabel = ganttScale === "day" ? "día" : "semana",
        stepDuration = (ganttScale === "day" ? "un " : "una ") + stepLabel,
        motionClass = ganttMotion ? " gantt-shift-" + ganttMotion : "";
      ganttMotion = "";
      return (
        '<div class="gantt-controls"><div class="gantt-controls-main"><strong>' +
        scaleLabel +
        esc(new Intl.DateTimeFormat("es-CL", { day: "numeric", month: "long" }).format(start)) +
        '</strong><div class="gantt-scale-toggle" role="group" aria-label="Escala del calendario"><button type="button" data-gantt-scale="day" aria-pressed="' +
        (ganttScale === "day") +
        '">Días</button><button type="button" data-gantt-scale="week" aria-pressed="' +
        (ganttScale === "week") +
        '">Semanas</button></div><label class="gantt-stage-filter">Mostrar<select data-periods aria-label="Intervalo visible">' +
        periodOptions[ganttScale]
          .map(
            (n) =>
              '<option value="' +
              n +
              '" ' +
              (n === periods ? "selected" : "") +
              ">" +
              n +
              (ganttScale === "day" ? " días" : " semanas") +
              "</option>",
          )
          .join("") +
        "</select></label>" +
        stageFilter() +
        '</div><div class="gantt-controls-actions"><button type="button" data-shift="-1" aria-label="Retroceder ' +
        stepDuration +
        '">← ' +
        stepLabel +
        '</button><button type="button" data-shift="0">Hoy</button><button type="button" data-shift="1" aria-label="Avanzar ' +
        stepDuration +
        '">' +
        stepLabel +
        ' →</button></div></div><p class="gantt-note">' +
        (ganttStageFilter === "all"
          ? "Cada barra cubre de inicio a entrega. Arrastra sus extremos para ajustar el plazo y haz clic para mostrar los procesos."
          : "Mostrando solo las barras de " +
            esc(
              (
                STATUSES.find(function (stage) {
                  return stage.id === ganttStageFilter;
                }) || {}
              ).label || "la etapa seleccionada",
            ) +
            ". Arrastra sus extremos para ajustar las fechas.") +
        (ganttStageFilter !== "all" && authUser && !stageSchemaReady
          ? " Ejecuta supabase/hub-project-stages.sql para guardar ajustes de etapa."
          : "") +
        "</p>" +
        ganttMarkerLegend() +
        '<div class="gantt-scroll' +
        motionClass +
        '"><div class="gantt-table" style="--cell-width:' +
        (periodDays === 1 && periods > 14 ? 30 : 54) +
        "px;--gantt-periods:" +
        periods +
        '"><div class="gantt-head"><div class="gantt-head-name">Proyecto / proceso</div><div class="gantt-weeks">' +
        headers.join("") +
        "</div></div>" +
        rows +
        "</div>" +
        (unscheduled.length
          ? '<div class="gantt-unscheduled"><h3>Fechas de inicio o entrega por definir</h3>' +
            unscheduled
              .map(function (p) {
                return `<button class="gantt-unscheduled-item" data-action="open-project" data-project-id="${esc(p.id)}">${esc(p.name)}</button>`;
              })
              .join("") +
            "</div>"
          : "") +
        "</div>"
      );
    }

    function renderDetailHost(wrap, active) {
      if (!active) {
        if (history.state?.projectId) history.replaceState({}, "", location.href);
        if (wrap.firstElementChild && location.hash.startsWith("#projects/"))
          history.replaceState({}, "", "#projects");
        viewer?.close();
        wrap.innerHTML = "";
        return;
      }
      var holder = document.createElement("div");
      holder.innerHTML = detailMarkup(active);
      var next = holder.firstElementChild;
      if (!next) return;
      next.dataset.projectId = String(active.id);
      var previous = wrap.querySelector(".project-detail-backdrop");
      if (previous && previous.dataset.projectId === String(active.id)) {
        var oldDialog = previous.querySelector(".project-detail-dialog"),
          newDialog = next.querySelector(".project-detail-dialog");
        if (!oldDialog || !newDialog) return;
        HubUI.patchDialog(oldDialog, newDialog);
      } else {
        wrap.innerHTML = "";
        wrap.appendChild(next);
        var dialog = next.querySelector(".project-detail-dialog");
        if (dialog) {
          dialog.classList.add("project-detail-enter");
          setTimeout(function () {
            dialog.classList.remove("project-detail-enter");
          }, 260);
        }
      }
    }

    function ensureDetailPortal() {
      if (detailPortal && document.body.contains(detailPortal)) return detailPortal;
      detailPortal = document.createElement("div");
      detailPortal.className = "project-detail-wrap project-detail-portal";
      detailPortal.onclick = click;
      setupFileDrops(detailPortal);
      detailPortal.onchange = handleChange;
      detailPortal.onsubmit = handleSubmit;
      detailPortal.onkeydown = function (e) {
        if (e.key === "Escape" && detailPortal.querySelector(".file-options:popover-open")) {
          e.preventDefault();
          const panel = detailPortal.querySelector(".file-options:popover-open");
          panel.hidePopover();
          panel.previousElementSibling.focus();
          return;
        }
        if (e.key === "Escape" && detailProjectId) {
          e.preventDefault();
          if (!HubUI.allowClose(detailPortal)) return;
          detailProjectId = null;
          detailFiles = [];
          detailHistory = [];
          inlineProjectEditing = false;
          descriptionEditing = false;
          materialDefinitionsEditing = false;
          materialDefinitionDraft = [];
          draw();
        }
      };
      document.body.appendChild(detailPortal);
      return detailPortal;
    }
    function setProjectDetailScrollLock(locked) {
      var body = document.body,
        screen = document.getElementById("hubScreen");
      if (!body) return;
      var isLocked = body.classList.contains("project-detail-open");
      if (locked) {
        if (isLocked) return;
        detailScrollY = window.pageYOffset || document.documentElement.scrollTop || 0;
        detailBodyStyles = {
          position: body.style.position,
          top: body.style.top,
          left: body.style.left,
          right: body.style.right,
          width: body.style.width,
        };
        body.classList.add("project-detail-open");
        document.documentElement.classList.add("project-detail-open");
        if (screen) screen.classList.add("project-detail-open");
        body.style.position = "fixed";
        body.style.top = -detailScrollY + "px";
        body.style.left = "0";
        body.style.right = "0";
        body.style.width = "100%";
        return;
      }
      if (!isLocked) return;
      body.classList.remove("project-detail-open");
      document.documentElement.classList.remove("project-detail-open");
      if (screen) screen.classList.remove("project-detail-open");
      if (detailBodyStyles) {
        body.style.position = detailBodyStyles.position || "";
        body.style.top = detailBodyStyles.top || "";
        body.style.left = detailBodyStyles.left || "";
        body.style.right = detailBodyStyles.right || "";
        body.style.width = detailBodyStyles.width || "";
        detailBodyStyles = null;
      }
      window.scrollTo(0, detailScrollY);
    }
    function draw() {
      if (renderBatchDepth) {
        renderBatchPending = true;
        return;
      }
      drawNow();
    }
    function beginProjectRenderBatch() {
      renderBatchDepth++;
    }
    function endProjectRenderBatch() {
      if (renderBatchDepth) renderBatchDepth--;
      if (!renderBatchDepth && renderBatchPending) {
        renderBatchPending = false;
        drawNow();
      }
    }
    function drawNow() {
      if (!host || !host.querySelector(".projects-page")) return;
      var wrap = host.querySelector(".project-form-wrap"),
        space = host.querySelector("#projectWorkspace"),
        detailWrap = host.querySelector(".project-detail-wrap"),
        actions = host.querySelector(".project-toolbar-actions"),
        p =
          editingId &&
          projects.find(function (x) {
            return x.id === editingId;
          });
      if (mode === "board") {
        const button = host.querySelector("[data-compact]");
        if (button) {
          button.hidden = prefs.board !== "board";
          button.setAttribute("aria-pressed", String(HubUI.preferences().compact));
        }
      }
      if (actions && actions.dataset.mode !== String(showArchived) + !!authUser) {
        actions.dataset.mode = String(showArchived) + !!authUser;
        actions.innerHTML = toolbarActions();
      }
      if (showForm) {
        if (!wrap.firstElementChild)
          wrap.innerHTML =
            '<div class="project-modal-backdrop"><section class="project-modal" role="dialog" aria-modal="true" aria-label="Formulario de proyecto"><button type="button" class="project-modal-close" data-action="cancel" aria-label="Cerrar">×</button><form class="project-form" id="projectForm"><h2>' +
            (p ? "Editar proyecto" : "Nuevo proyecto") +
            '</h2><div class="project-form-grid"><label>Nombre del proyecto<input name="name" maxlength="120" required value="' +
            esc(p && p.name) +
            '" placeholder="Ej. Instalación cocina Vicuña"></label><label>Cliente<input name="client_name" maxlength="160" value="' +
            esc(p && p.client_name) +
            '" placeholder="Nombre del cliente"></label><label>Dirección<input name="address" maxlength="240" value="' +
            esc(p && p.address) +
            '" placeholder="Dirección del proyecto"></label><label>Fecha de inicio<input name="start_date" type="date" value="' +
            esc(p && p.start_date) +
            '"></label><label>Fecha de venta<input name="sale_date" type="date" value="' +
            esc(p && p.sale_date) +
            installationField(p) +
            '"></label><label>Fecha de entrega<input name="delivery_date" type="date" value="' +
            esc(p && p.delivery_date) +
            '"></label>' +
            projectColorPickerMarkup(p && p.color) +
            '<label class="project-description-field">Descripción del proyecto<textarea rows="5" name="description" placeholder="Agrega detalles, acuerdos o indicaciones para el equipo.">' +
            esc(p && p.description) +
            '</textarea></label></div><div class="project-form-actions"><button type="button" class="project-cancel" data-action="cancel">Cancelar</button><button type="submit" class="project-save">' +
            (p ? "Guardar cambios" : "Crear proyecto") +
            "</button></div></form></section></div>";
      } else wrap.innerHTML = "";
      host
        .querySelectorAll("[data-view]")
        .forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.view === prefs[mode])));
      var workspaceHtml =
        errorText && !projects.length
          ? ""
          : mode === "board"
            ? board()
            : prefs.gantt === "month"
              ? calendar()
              : gantt();
      if (space.rendered !== workspaceHtml && !stageDrag && !projectBarDrag) {
        const old = space.querySelector(
            ".gantt-scroll,.kanban-board,.project-grid-scroll,.month-scroll",
          ),
          left = old?.scrollLeft || 0,
          top = old?.scrollTop || 0;
        const focus = space.contains(document.activeElement) ? document.activeElement : null;
        space.innerHTML = workspaceHtml;
        space.rendered = workspaceHtml;
        const next = space.querySelector(
          ".gantt-scroll,.kanban-board,.project-grid-scroll,.month-scroll",
        );
        if (next) {
          next.scrollLeft = left;
          next.scrollTop = top;
        }
        if (focus) {
          const key = [
            "data-month",
            "data-sort",
            "data-periods",
            "data-row-id",
            "data-shift",
            "data-gantt-scale",
            "data-gantt-stage-filter",
            "data-project-id",
          ].find((k) => focus.hasAttribute(k));
          if (key)
            space
              .querySelector("[" + key + '="' + CSS.escape(focus.getAttribute(key)) + '"]')
              ?.focus({ preventScroll: true });
        }
      }
      var active =
        detailProjectId &&
        projects.find(function (x) {
          return String(x.id) === String(detailProjectId);
        });
      if (active) {
        renderDetailHost(ensureDetailPortal(), active);
        setProjectDetailScrollLock(true);
      } else {
        if (detailPortal) renderDetailHost(detailPortal, null);
        setProjectDetailScrollLock(false);
      }
      note();
    }

    async function currentUser() {
      if (!client || !client.auth) return null;
      try {
        var r = await client.auth.getUser();
        return r && r.data ? r.data.user : null;
      } catch (e) {
        return null;
      }
    }
    function withTimeout(promise, ms, message) {
      return new Promise(function (resolve, reject) {
        var timer = setTimeout(function () {
          reject(new Error(message));
        }, ms);
        Promise.resolve(promise).then(
          function (value) {
            clearTimeout(timer);
            resolve(value);
          },
          function (error) {
            clearTimeout(timer);
            reject(error);
          },
        );
      });
    }
    async function load() {
      if (!host) return;
      var token = ++loadToken;
      errorText = "";
      try {
        const verified = await withTimeout(
          currentUser(),
          10000,
          "No se pudo confirmar la sesión con Supabase. Recarga la página e inténtalo de nuevo.",
        );
        if (token !== loadToken) return;
        if (!verified)
          throw new Error(
            "No se pudo verificar la sesión. Revisa la conexión o vuelve a ingresar.",
          );
        const changedUser = authUser?.id !== verified.id;
        authUser = verified;
        if (changedUser) restoreViews();
      } catch (error) {
        if (token !== loadToken || !host || !host.querySelector(".projects-page")) return;
        errorText = error.message;
        draw();
        return;
      }
      if (token !== loadToken || !host || !host.querySelector(".projects-page")) return;
      var retainedStageData = {};
      projects.forEach(function (project) {
        retainedStageData[String(project.id)] = {
          stage_timelines: project.stage_timelines,
          ready_for_next_stage: project.ready_for_next_stage,
        };
      });
      var r;
      var projectColumns =
        "id,name,client_name,address,description,status,start_date,sale_date,delivery_date,color,alert_text,archived_at,created_at,updated_at";
      try {
        r = await withTimeout(
          HubUI.fetchRows(() =>
            client
              .from("hub_projects")
              .select(projectColumns + ",material_definitions")
              .order("created_at", { ascending: true })
              .order("id"),
          ),
          12000,
          "La consulta de proyectos tardó demasiado. Revisa la conexión con Supabase e inténtalo de nuevo.",
        );
        materialDefinitionSchemaReady = !r.error;
        if (
          r.error &&
          String(r.error.message || "")
            .toLowerCase()
            .indexOf("material_definitions") >= 0
        ) {
          materialDefinitionSchemaReady = false;
          r = await withTimeout(
            HubUI.fetchRows(() =>
              client
                .from("hub_projects")
                .select(projectColumns)
                .order("created_at", { ascending: true })
                .order("id"),
            ),
            12000,
            "La consulta de proyectos tardó demasiado. Revisa la conexión con Supabase e inténtalo de nuevo.",
          );
        }
      } catch (error) {
        if (token !== loadToken || !host || !host.querySelector(".projects-page")) return;
        errorText = error.message || "No se pudieron cargar los proyectos.";
        draw();
        return;
      }
      if (token !== loadToken || !host || !host.querySelector(".projects-page")) return;
      if (r.error) {
        errorText =
          "No se pudieron cargar los proyectos: " +
          (r.error.message || "revisa las columnas y permisos de hub_projects.");
        draw();
        return;
      }
      projects = HubUI.visibleProjects(r.data || []);
      if (readOnly && detailProjectId && !projects.some(p => String(p.id) === detailProjectId)) detailProjectId = null;
      projects.forEach(function (project) {
        if (!Array.isArray(project.material_definitions)) project.material_definitions = [];
        var retained = retainedStageData[String(project.id)];
        if (retained) {
          project.stage_timelines = retained.stage_timelines || {};
          project.ready_for_next_stage = retained.ready_for_next_stage === true;
        }
      });
      var ids = projects.map(function (p) {
        return p.id;
      });
      if (!ids.length) {
        draw();
        return;
      }
      summaryReady = false;
      var extraTimer = setTimeout(function () {
        if (token !== loadToken || !host || !host.querySelector(".projects-page")) return;
        errorText =
          "Los proyectos ya cargaron, pero los datos de materiales o archivos están demorando. Puedes seguir usando la vista y recargar para actualizar esos detalles.";
        draw();
      }, 10000);
      return withTimeout(
        Promise.all([
          HubUI.fetchRows(
            (batch) =>
              client
                .from("hub_project_materials")
                .select("project_id,status")
                .in("project_id", batch)
                .order("project_id"),
            ids,
          ),
          HubUI.fetchRows(
            (batch) =>
              client
                .from("hub_project_material_items")
                .select("id,project_id,name,link,purchased,sort_order,created_at")
                .in("project_id", batch)
                .order("sort_order", { ascending: true })
                .order("created_at", { ascending: true })
                .order("id"),
            ids,
          ),
          HubUI.fetchRows(
            (batch) =>
              client
                .from("hub_project_files")
                .select("project_id,category,category_label,original_name,storage_path")
                .in("project_id", batch)
                .order("id"),
            ids,
          ),
          HubUI.fetchRows(
            (batch) =>
              client
                .from("hub_projects")
                .select("id,stage_timelines,ready_for_next_stage")
                .in("id", batch)
                .order("id"),
            ids,
          ),
          HubUI.fetchRows(
            (batch) =>
              client
                .from("hub_project_signals")
                .select(
                  "id,project_id,signal_type,severity,pending_category,description,resolved_at,created_by,created_at,updated_at",
                )
                .in("project_id", batch)
                .order("id"),
            ids,
          ),
        ]),
        15000,
        "La consulta de materiales, archivos y señales tardó demasiado. Revisa la conexión con Supabase.",
      )
        .then(function (results) {
          clearTimeout(extraTimer);
          if (token !== loadToken || !host || !host.querySelector(".projects-page")) return;
          projectMaterials = {};
          materialItems = {};
          projectFilesCount = {};
          var extraErrors = [];
          if (results[0].error || results[1].error)
            extraErrors.push("No se pudo actualizar la lista de materiales.");
          else {
            (results[0].data || []).forEach(function (x) {
              projectMaterials[String(x.project_id)] = x;
            });
            (results[1].data || []).forEach(function (x) {
              var k = String(x.project_id);
              if (!materialItems[k]) materialItems[k] = [];
              materialItems[k].push(x);
            });
          }
          if (results[2].error) extraErrors.push("No se pudo consultar el número de archivos.");
          else {
            (results[2].data || []).forEach(function (x) {
              if (readOnly && isBase(x)) return;
              var k = String(x.project_id);
              projectFilesCount[k] = (projectFilesCount[k] || 0) + 1;
            });
          }
          if (results[3].error) {
            stageSchemaReady = false;
            extraErrors.push("No se pudieron actualizar las fechas por etapa.");
          } else {
            stageSchemaReady = true;
            var stageInfo = {};
            (results[3].data || []).forEach(function (x) {
              stageInfo[String(x.id)] = x;
            });
            projects.forEach(function (p) {
              var info = stageInfo[String(p.id)] || {};
              p.stage_timelines = info.stage_timelines || {};
              p.ready_for_next_stage = info.ready_for_next_stage === true;
            });
          }
          signalsSchemaReady = !results[4].error;
          projectSignals = {};
          if (signalsSchemaReady)
            (results[4].data || []).forEach(function (s) {
              var key = String(s.project_id);
              if (!projectSignals[key]) projectSignals[key] = [];
              projectSignals[key].push(s);
            });
          setupSignalRealtime();
          errorText = extraErrors.join(" ");
          summaryReady = !results[1].error && !results[0].error;
          draw();
        })
        .catch(function (error) {
          clearTimeout(extraTimer);
          if (token !== loadToken || !host || !host.querySelector(".projects-page")) return;
          errorText =
            "Los proyectos cargaron, pero falló la consulta de materiales o archivos: " +
            (error.message || "inténtalo de nuevo.");
          draw();
        });
    }

    async function saveProject(data, remove, afterSave) {
      if (readOnly) return false;
      const previous = projects.find(p => p.id === data.id);
      const dates = ["start_date","sale_date","delivery_date","stage_timelines"];
      const reversible = previous && !remove &&
        Object.keys(data).some(k => k !== "id") &&
        Object.keys(data).every(k => ["id","status","archived_at","ready_for_next_stage","name","client_name","address","color","description","material_definitions",...dates].includes(k));
      const statusNode = document.createElement("span");
      statusNode.className = "saving-status";
      statusNode.setAttribute("role","status");
      statusNode.textContent = "Guardando…";
      document.body.append(statusNode);
      var keep = detailProjectId;
      beginProjectRenderBatch();
      try {
        if (!authUser) {
          errorText = "Confirma tu sesión antes de guardar.";
          draw();
          return false;
        }
        var r;
        if (remove) {
          var fileRows = await client
            .from("hub_project_files")
            .select("storage_path")
            .eq("project_id", data.id);
          if (fileRows.error) {
            errorText = "No se pudieron preparar los archivos del proyecto para eliminar.";
            draw();
            return false;
          }
          var paths = (fileRows.data || []).map(function (x) {
            return x.storage_path;
          });
          if (paths.length) {
            var removed = await client.storage.from("hub-project-files").remove(paths);
            if (removed.error) {
              errorText =
                "No se pudieron eliminar los archivos del proyecto. " + removed.error.message;
              draw();
              return false;
            }
          }
          r = await client.from("hub_projects").delete().eq("id", data.id);
        } else if (data.id) {
          let change = client.from("hub_projects").update(data).eq("id", data.id);
          if (reversible) change = change.eq("updated_at", previous.updated_at);
          r = await change.select("updated_at").single();
        }
        else r = await client.from("hub_projects").insert(data);
        if (r.error) {
          errorText = r.error.code === "PGRST116" ? "El proyecto cambió. Actualiza la vista antes de volver a intentarlo." :
            "No se pudo guardar en la base compartida. Revisa la conexión y los permisos.";
          HubUI.notify(errorText, true);
          draw();
          return false;
        }
        if (!host) return true;
        await load();
        if (keep && detailProjectId === keep) await loadProjectDetail();
        if (typeof afterSave === "function" && keep === detailProjectId) afterSave();
        draw();
        if (reversible && host) {
          const undo = {};
          for (const key of Object.keys(data)) if (key !== "id") undo[key] = previous[key];
          const label = "name" in data ? "Proyecto actualizado." : dates.some(k => k in data) ? "Fechas actualizadas." :
            "description" in data ? "Descripción actualizada." :
            "material_definitions" in data ? "Definición de materiales actualizada." :
            "status" in data ? "Etapa actualizada." : data.archived_at ? "Proyecto completado." : "Proyecto reabierto.";
          HubUI.notify(label, false, async () => {
            if (!host || window.HubAccessPreview.readOnly()) throw Error();
            const result = await client.from("hub_projects").update(undo)
              .eq("id", data.id).eq("updated_at", r.data.updated_at).select("id").single();
            if (result.error) throw result.error;
            await refreshProjectData();
          });
        } else if (host && !errorText) HubUI.notify(remove ? "Proyecto eliminado." : "Cambios guardados.");
        return true;
      } catch (error) {
        errorText = "No se pudo guardar el cambio. Revisa tu conexión.";
        draw();
        return false;
      } finally {
        statusNode.remove();
        endProjectRenderBatch();
      }
    }

    async function saveForm(e) {
      e.preventDefault();
      var form = e.target,
        fd = new FormData(form),
        name = String(fd.get("name") || "").trim(),
        start = String(fd.get("start_date") || ""),
        sale = String(fd.get("sale_date") || ""),
        delivery = String(fd.get("delivery_date") || "");
      if (delivery && start && delivery < start) {
        alert("La fecha de entrega debe ser igual o posterior a la fecha de inicio.");
        return;
      }
      if (delivery && sale && delivery < sale) {
        alert("La fecha de entrega debe ser igual o posterior a la fecha de venta.");
        return;
      }
      var data = {
        name: name,
        client_name: String(fd.get("client_name") || "").trim(),
        address: String(fd.get("address") || "").trim(),
        description: String(fd.get("description") || "").trim(),
        start_date: start || null,
        sale_date: sale || null,
        delivery_date: delivery || null,
        color: safeColor(fd.get("color")),
      };
      if (
        !applyDates(
          data,
          fd,
          projects.find((item) => item.id === editingId),
        )
      )
        return;
      if (editingId) data.id = editingId;
      else data.status = "backlog";
      await saveProject(data, false, function () {
        showForm = false;
        editingId = null;
        detailProjectId = null;
      });
    }
    function click(e) {
      const actionNode = e.target.closest("[data-action],[data-part]");
      if ((e.target.matches(".project-detail-backdrop,.project-modal-backdrop") ||
          ["close-detail","archive-project","restore-project","cancel"].includes(actionNode?.dataset.action)) &&
          !HubUI.allowClose(detailProjectId ? detailPortal : host.querySelector(".project-form-wrap"))) return;
      if (e.target.closest("[data-compact]")) {
        HubUI.setPreferences({ compact: !HubUI.preferences().compact });
        draw();
        return;
      }
      if (["cancel-inline-edit","cancel-description","cancel-material-definitions","cancel-project-material","cancel-project-signal"].includes(actionNode?.dataset.action) &&
          !HubUI.allowClose(actionNode.closest("form")?.parentElement)) return;
      const route = e.target.closest("[data-route]");
      if (route && detailProjectId) return HubUI.navigate(route.dataset.route, {projectId:detailProjectId, locate:true});
      const jump = e.target.closest("[data-jump]");
      if (jump) return jumpToSection(jump.dataset.jump);
      if (e.target.closest("[data-pin]")) {
        const { pinned } = HubUI.preferences();
        const remove = pinned.includes(detailProjectId);
        HubUI.setPreferences({ pinned: remove ? pinned.filter(id => id !== detailProjectId) : [detailProjectId,...pinned] });
        draw();
        HubUI.notify(remove ? "Proyecto desfijado." : "Proyecto fijado en Inicio.");
        return;
      }
      if (e.target.closest("[data-copy-link]")) {
        const url = location.origin + location.pathname + "#projects/" + detailProjectId;
        navigator.clipboard.writeText(url).then(() => HubUI.notify("Enlace copiado. Se requiere acceso al proyecto."),
          () => prompt("Copia el enlace del proyecto", url));
        return;
      }
      if (actionNode?.dataset.action === "toggle-description") {
        descriptionCollapsed = !descriptionCollapsed;
        draw();
        return;
      }
      if (actionNode?.dataset.action === "project-summary") {
        const project = projects.find(p => String(p.id) === String(detailProjectId));
        if (!project || (authUser && !summaryReady))
          return HubUI.notify("La lista de compras aún no está disponible. Espera o recarga el proyecto.", true);
        if (detailPortal.querySelector('form[data-changed="true"]'))
          return HubUI.notify("Guarda los cambios del proyecto antes de descargar el resumen.", true);
        return MaterialPrint.download(actionNode, project, projectItemsFor(detailProjectId), {
          client: project.client_name,
          address: project.address,
          description: project.description,
          dates: [project.start_date, project.sale_date, installationStart(project), project.delivery_date],
          definitions: projectMaterialDefinitions(project),
        });
      }
      if (actionNode?.dataset.action === "print-materials") {
        const project = projects.find(p => String(p.id) === String(detailProjectId));
        return MaterialPrint.download(actionNode, project, projectItemsFor(detailProjectId));
      }
      const previewLink = e.target.closest("[data-preview-id] a[href]");
      e.target.closest(".file-options")?.hidePopover();
      if (previewLink && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
        const id = previewLink.closest("[data-preview-id]").dataset.previewId;
        const file = detailFiles.find(f => String(f.id) === id);
        if (file && previewKind(file)) {
          e.preventDefault();
          if (!readOnly || !isBase(file)) openViewer(file, previewKind(file));
          return;
        }
      }
      if (actionNode?.dataset.action === "file-options") { e.preventDefault(); return showFileOptions(actionNode); }
      if (actionNode?.dataset.action === "download-file") {
        const file = detailFiles.find(f => String(f.id) === actionNode.dataset.fileId);
        if (file && !(readOnly && isBase(file))) downloadFile(file);
        return;
      }
      if (readOnly && actionNode && !["open-project","close-detail","toggle-archive","toggle-gantt-stages","reset-filters","retry-load"].includes(actionNode.dataset.action)) return;
      if (actionNode?.dataset.action === "edit-table-date") return editTableDate(actionNode);
      const partControl = e.target.closest("[data-part]");
      if (partControl) {
        partEditor(partControl);
        return;
      }
      if (e.target.closest("[data-change-stage]")) return;
      const control = e.target.closest("[data-view],[data-month],[data-sort]");
      if (control) {
        const { view, month, sort } = control.dataset;
        if (view) {
          if (mode === "gantt" && prefs.gantt !== view) {
            const now = new Date();
            if (view === "month" && ganttStartDate) {
              const start = parseDate(ganttStartDate);
              monthOffset = shiftPeriods ? (start.getFullYear() - now.getFullYear()) * 12 + start.getMonth() - now.getMonth() : 0;
            } else if (view === "gantt") {
              shiftPeriods = monthOffset ? periodsTo(new Date(now.getFullYear(), now.getMonth() + monthOffset, 1), ganttScale) : 0;
            }
          }
          prefs[mode] = view;
          rememberViews();
          return;
        }
        if (sort) {
          direction = orderBy === sort ? -direction : 1;
          orderBy = sort;
        }
        if (month !== undefined) monthOffset = Number(month) ? monthOffset + Number(month) : 0;
        draw();
        return;
      }
      if (e.target.closest('[data-action="retry-load"]')) {
        HubUI.busy(e.target, load);
        return;
      }
      if (e.target.closest('[data-action="reset-filters"]')) {
        boardStage = "all";
        boardQuery = "";
        host.querySelector("#filterStage").value = "all";
        host.querySelector("#filterProjects").value = "";
        draw();
        return;
      }
      if (e.target.classList && e.target.classList.contains("project-modal-backdrop")) {
        showForm = false;
        editingId = null;
        draw();
        return;
      }
      if (e.target.classList && e.target.classList.contains("project-detail-backdrop")) {
        detailProjectId = null;
        detailFiles = [];
        detailHistory = [];
        inlineProjectEditing = false;
        descriptionEditing = false;
        materialDefinitionsEditing = false;
        materialDefinitionDraft = [];
        draw();
        return;
      }
      var projectColor = e.target.closest("[data-project-color]");
      if (projectColor) {
        setProjectColor(
          projectColor.closest(".project-color-field"),
          projectColor.dataset.projectColor,
        );
        return;
      }
      var scaleButton = e.target.closest("[data-gantt-scale]");
      if (scaleButton) {
        var scale = scaleButton.dataset.ganttScale;
        if (scale === "day" || scale === "week") {
          if (scale === ganttScale) return;
          shiftPeriods = periodsTo(parseDate(ganttStartDate), scale);
          ganttScale = scale;
          ganttMotion = "scale";
          prefs.scale = scale;
          rememberViews();
        }
        return;
      }
      const delivery = e.target.closest("[data-gantt-delivery]");
      if (delivery) {
        const day = parseDate(delivery.dataset.ganttDelivery);
        const week = ganttScale === "week";
        const anchor = week ? startWeek(new Date()) : new Date();
        const target = week ? startWeek(day) : day;
        const gap = Date.parse(dateISO(target)) - Date.parse(dateISO(anchor));
        shiftPeriods = gap / (86400000 * (week ? 7 : 1)) - Math.floor(prefs[ganttScale] / 2);
        ganttStageFilter = "all";
        ganttMotion = "previous";
        draw();
        return;
      }
      var sh = e.target.closest("[data-shift]");
      if (sh) {
        var n = Number(sh.dataset.shift);
        if (n === 0) {
          shiftPeriods = 0;
          ganttMotion = "";
        } else {
          shiftPeriods += n;
          ganttMotion = n < 0 ? "previous" : "next";
        }
        draw();
        return;
      }
      var b = e.target.closest("[data-action]");
      if (!b) return;
      if (b.dataset.action === "open-custom-project-color") {
        var colorField = b.closest(".project-color-field"),
          colorInput = colorField && colorField.querySelector("[data-custom-project-color]"),
          current = colorField && colorField.querySelector('input[name="color"]');
        if (colorInput) {
          if (current) colorInput.value = current.value;
          try {
            if (colorInput.showPicker) colorInput.showPicker();
            else colorInput.click();
          } catch (error) {
            colorInput.click();
          }
        }
        return;
      }
      if (b.dataset.action === "open-project") {
        openProjectDetail(b.dataset.projectId);
        return;
      }
      if (b.dataset.action === "new-project-signal") {
        signalFormOpen = true;
        draw();
        var st = detailPortal.querySelector("#projectSignalForm [name=signal_type]");
        if (st) st.focus();
        return;
      }
      if (b.dataset.action === "cancel-project-signal") {
        signalFormOpen = false;
        draw();
        return;
      }
      if (b.dataset.action === "toggle-project-signal") {
        HubUI.busy(b, () =>
          setProjectSignalActive(b.dataset.signalId, b.dataset.signalActive !== "true"),
        );
        return;
      }
      if (b.dataset.action === "toggle-gantt-stages") {
        var ganttId = String(b.dataset.projectId || "");
        expandedGanttProjects[ganttId] = !expandedGanttProjects[ganttId];
        draw();
        return;
      }
      if (b.dataset.action === "new") {
        showForm = true;
        editingId = null;
        detailProjectId = null;
        draw();
        var input = host.querySelector('[name="name"]');
        if (input) input.focus();
      } else if (b.dataset.action === "cancel") {
        showForm = false;
        editingId = null;
        draw();
      } else if (b.dataset.action === "edit") {
        openProjectDetail(b.dataset.id, true);
      } else if (b.dataset.action === "close-detail") {
        detailProjectId = null;
        detailFiles = [];
        detailHistory = [];
        inlineProjectEditing = false;
        descriptionEditing = false;
        materialDefinitionsEditing = false;
        materialDefinitionDraft = [];
        draw();
      } else if (b.dataset.action === "edit-detail") {
        inlineProjectEditing = true;
        draw();
        var nameField = detailPortal.querySelector("#projectInlineForm [name=name]");
        if (nameField) nameField.focus();
      } else if (b.dataset.action === "cancel-inline-edit") {
        inlineProjectEditing = false;
        draw();
      } else if (b.dataset.action === "edit-description") {
        descriptionCollapsed = false;
        descriptionEditing = true;
        draw();
        var descriptionField = detailPortal.querySelector(
          "#projectDescriptionForm [name=description]",
        );
        if (descriptionField) descriptionField.focus();
      } else if (b.dataset.action === "cancel-description") {
        descriptionEditing = false;
        draw();
      } else if (b.dataset.action === "edit-material-definitions") {
        var specProject = projects.find(function (x) {
          return String(x.id) === String(detailProjectId);
        });
        if (!specProject) return;
        if (authUser && !materialDefinitionSchemaReady) {
          detailMessage =
            "Ejecuta supabase/hub-project-material-definitions.sql y recarga la página para editar.";
          detailMessageError = true;
          draw();
          return;
        }
        materialDefinitionDraft = projectMaterialDefinitions(specProject).map(function (row) {
          return { sector: row.sector, colors: row.colors };
        });
        materialDefinitionsEditing = true;
        draw();
      } else if (b.dataset.action === "add-material-definition") {
        var specProject = projects.find(function (x) {
          return String(x.id) === String(detailProjectId);
        });
        if (!specProject) return;
        if (authUser && !materialDefinitionSchemaReady) {
          detailMessage =
            "Ejecuta supabase/hub-project-material-definitions.sql y recarga la página para editar.";
          detailMessageError = true;
          draw();
          return;
        }
        materialDefinitionDraft = projectMaterialDefinitions(specProject).map(function (row) {
          return { sector: row.sector, colors: row.colors };
        });
        materialDefinitionDraft.push({ sector: "", colors: "" });
        materialDefinitionsEditing = true;
        draw();
        var sectorInput = detailPortal.querySelector(
          "#projectMaterialDefinitionsForm .project-material-definition-row:last-child [name=sector]",
        );
        if (sectorInput) sectorInput.focus();
      } else if (b.dataset.action === "append-material-definition") {
        var specsForm = detailPortal.querySelector("#projectMaterialDefinitionsForm");
        materialDefinitionDraft = specsForm
          ? readMaterialDefinitionForm(specsForm)
          : materialDefinitionDraft;
        materialDefinitionDraft.push({ sector: "", colors: "" });
        draw();
        var newSector = detailPortal.querySelector(
          "#projectMaterialDefinitionsForm .project-material-definition-row:last-child [name=sector]",
        );
        if (newSector) newSector.focus();
      } else if (b.dataset.action === "remove-material-definition") {
        var removeForm = detailPortal.querySelector("#projectMaterialDefinitionsForm");
        materialDefinitionDraft = removeForm
          ? readMaterialDefinitionForm(removeForm)
          : materialDefinitionDraft;
        materialDefinitionDraft.splice(Number(b.dataset.index), 1);
        draw();
        detailPortal.querySelector("#projectMaterialDefinitionsForm").dataset.changed = "true";
      } else if (b.dataset.action === "cancel-material-definitions") {
        materialDefinitionsEditing = false;
        materialDefinitionDraft = [];
        draw();
      } else if (b.dataset.action === "add-project-material") {
        materialAddOpen = true;
        draw();
        var materialInput = detailPortal.querySelector("#projectMaterialForm [name=name]");
        if (materialInput) materialInput.focus();
      } else if (b.dataset.action === "cancel-project-material") {
        materialAddOpen = false;
        draw();
      } else if (b.dataset.action === "edit-material-name") {
        nameEditor.open(b, projectItemsFor(detailProjectId), client, draw, () =>
          refreshProjectData("Nombre actualizado."),
        );
      } else if (b.dataset.action === "material-link") {
        var item = (materialItems[String(detailProjectId)] || []).find(function (x) {
          return String(x.id) === String(b.dataset.itemId);
        });
        if (item) {
          var raw = prompt("Enlace de referencia (déjalo vacío para quitarlo):", item.link || "");
          if (raw !== null) {
            var link = normalizeLink(raw);
            if (link === false) {
              alert("El enlace debe comenzar con http:// o https://.");
              return;
            }
            updateMaterial(item.id, { link: link || null });
          }
        }
      } else if (b.dataset.action === "delete-project-material") {
        var mi = (materialItems[String(detailProjectId)] || []).find(function (x) {
          return String(x.id) === String(b.dataset.itemId);
        });
        if (mi && confirm("¿Quitar “" + mi.name + "” de la lista de materiales?"))
          deleteMaterial(mi.id);
      } else if (b.dataset.action === "rename-file") {
        const file = detailFiles.find(f => String(f.id) === b.dataset.fileId);
        if (!file) return;
        const old = file.original_name;
        const ext = old.match(/\.[^.]+$/)?.[0] || "";
        const base = old.slice(0, old.length - ext.length);
        const id = detailProjectId;
        const dialog = document.createElement("dialog");
        dialog.className = "part-editor";
        dialog.setAttribute("aria-label", "Renombrar archivo");
        dialog.innerHTML = '<form><h2>Renombrar archivo</h2><label>Nuevo nombre<input type="text" required maxlength="240"></label>' +
          '<p></p><footer><button type="button">Cancelar</button><button type="submit" class="project-add-button">Guardar</button></footer></form>';
        const input = dialog.querySelector("input");
        input.value = base;
        const note = dialog.querySelector("p");
        note.textContent = ext ? "Se conserva la extensión " + ext : "";
        dialog.onkeydown = e => e.stopPropagation();
        dialog.oncancel = event => { if (!HubUI.allowClose(dialog)) event.preventDefault(); };
      dialog.onclose = () => dialog.remove();
        dialog.querySelector("button").onclick = () => dialog.close();
        dialog.querySelector("form").onsubmit = async e => {
          e.preventDefault();
          const value = input.value.trim();
          const name = value.toLowerCase().endsWith(ext.toLowerCase()) ? value : value + ext;
          if (!value || /[\\/]/.test(value) || name.toLowerCase() === ext.toLowerCase()) {
            note.textContent = "Escribe un nombre válido.";
            return;
          }
          if (name === old) return dialog.close();
          const save = dialog.querySelector('[type="submit"]');
          if (save.disabled) return;
          save.disabled = true;
          note.textContent = "Guardando…";
          try {
            const { error } = await client.from("hub_project_files")
              .update({ original_name: name }).eq("id", file.id).eq("project_id", id)
              .eq("original_name", old).select("id").single();
            if (error) throw error;
            dialog.close();
            if (detailProjectId === id && host) await loadProjectDetail();
          } catch (error) {
            save.disabled = false;
            note.textContent = error.code === "42501" ? "Falta habilitar el cambio de nombre en Supabase." : "No se pudo cambiar el nombre. Actualiza el proyecto e inténtalo de nuevo.";
          }
        };
        document.body.append(dialog);
        dialog.showModal();
        input.select();
      } else if (b.dataset.action === "delete-project-file") {
        var fi = detailFiles.find(function (x) {
          return String(x.id) === String(b.dataset.fileId);
        });
        if (fi && confirm("¿Eliminar el archivo “" + fi.original_name + "”?"))
          deleteProjectFile(fi);
      } else if (b.dataset.action === "toggle-archive") {
        showArchived = !showArchived;
        showForm = false;
        editingId = null;
        detailProjectId = null;
        inlineProjectEditing = false;
        draw();
      } else if (b.dataset.action === "archive-project") {
        var archiveProject = projects.find(function (x) {
          return x.id === b.dataset.id;
        });
        detailProjectId = null;
        inlineProjectEditing = false;
        if (archiveProject)
          saveProject({ id: archiveProject.id, archived_at: new Date().toISOString() }, false);
      } else if (b.dataset.action === "restore-project") {
        var restoreProject = projects.find(function (x) {
          return x.id === b.dataset.id;
        });
        detailProjectId = null;
        inlineProjectEditing = false;
        if (restoreProject) saveProject({ id: restoreProject.id, archived_at: null }, false);
      } else if (b.dataset.action === "delete-project") {
        var removeProject = projects.find(function (x) {
          return x.id === b.dataset.id;
        });
        if (
          removeProject &&
          confirm(
            "¿Eliminar definitivamente “" +
              removeProject.name +
              "”? Se borrarán sus archivos y materiales. Esta acción no se puede deshacer.",
          )
        )
          saveProject({ id: removeProject.id }, true);
      }
    }

    let draggedCard = null;
    function clearMarkers() {
      host?.querySelectorAll(".kanban-column.drag-over,.project-card[data-insert]").forEach(el => {
        el.classList.remove("drag-over");
        delete el.dataset.insert;
      });
    }
    function clearCardDrag() {
      clearMarkers();
      draggedCard = null;
    }
    function insertion(column, e) {
      const target = e.target.closest(".project-card");
      if (target) {
        const rect = target.getBoundingClientRect();
        return {target, after: e.clientY >= rect.top + rect.height / 2};
      }
      const cards = [...column.querySelectorAll(".project-card")];
      const next = cards.find(card => {
        const r = card.getBoundingClientRect();
        return e.clientY < r.top || (e.clientY <= r.bottom && e.clientX < r.left);
      });
      return {target: next || cards.at(-1), after: !next};
    }
    function dragStart(e) {
      if (readOnly || showArchived) return e.preventDefault();
      var c = e.target.closest(".project-card[data-project-id]");
      if (c) {
        draggedCard = c;
        e.dataTransfer.setData("text/plain", c.dataset.projectId);
        e.dataTransfer.effectAllowed = "move";
      }
    }
    function dragOver(e) {
      if (!draggedCard || readOnly || showArchived) return;
      var c = e.target.closest(".kanban-column[data-status]");
      if (c) {
        e.preventDefault();
        clearMarkers();
        if (c.contains(draggedCard)) {
          const {target, after} = insertion(c, e);
          if (target && target !== draggedCard) target.dataset.insert = after ? "after" : "before";
        } else c.classList.add("drag-over");
        e.dataTransfer.dropEffect = "move";
      }
    }
    function dragLeave(e) {
      var c = e.target.closest("[data-status]");
      if (c && !c.contains(e.relatedTarget)) clearMarkers();
    }
    function drop(e) {
      if (!draggedCard || readOnly || showArchived) return;
      const source = draggedCard;
      clearCardDrag();
      var c = e.target.closest(".kanban-column[data-status]");
      if (!c) return;
      e.preventDefault();
      c.classList.remove("drag-over");
      var id = source.dataset.projectId,
        p = projects.find(function (x) {
          return x.id === id;
        });
      if (!p || p.archived_at || !host.contains(source)) return;
      if (p.status === c.dataset.status) {
        const {target, after} = insertion(c, e);
        if (target) prioritize(id, target.dataset.projectId, after);
      } else {
        var update = { id: id, status: c.dataset.status };
        if (stageSchemaReady) update.ready_for_next_stage = false;
        saveProject(update, false);
      }
    }
    function destroy() {
      clearCardDrag();
      loadToken++;
      detailRequest++;
      clearTimeout(reloadTimer);
      detailProjectId = null;
      if (realtimeChannel) client?.removeChannel?.(realtimeChannel);
      if (signalRealtimeChannel) client?.removeChannel?.(signalRealtimeChannel);
      viewer?.close();
      if (detailPortal) detailPortal.remove();
      setProjectDetailScrollLock(false);
      host = null;
    }
    function render(entry, container, sb, options = {}) {
      const saved = options.saved || {};
      const stage = options.stage || saved.boardStage;
      boardStage = visibleStages.some(s => s.id === stage) ? stage : "all";
      boardQuery = saved.boardQuery || "";
      showArchived = !!saved.showArchived;
      orderBy = saved.orderBy || "name";
      direction = saved.direction || 1;
      shiftPeriods = saved.shiftPeriods || 0;
      monthOffset = saved.monthOffset || 0;
      expandedGanttProjects = saved.expandedGanttProjects || {};
      ganttStageFilter = saved.ganttStageFilter || "all";
      host = container;
      host.snapshot = () => ({ boardQuery, boardStage, showArchived, orderBy, direction,
        shiftPeriods, monthOffset, expandedGanttProjects, ganttStageFilter });
      client = sb;
      mode = entry === "calendar" ? "gantt" : "board";
      shell();
      load().then(() => {
        if (!host) return;
        host.restorePosition?.();
        if (options.locate && mode === "gantt") {
          const p = projects.find(p => p.id === options.projectId && !p.archived_at);
          if (!p) return HubUI.notify("Proyecto no disponible.",true);
          prefs.gantt = "gantt";
          ganttStageFilter = "all";
          shiftPeriods = periodsTo(parseDate(p.start_date) || parseDate(p.delivery_date) || new Date(), ganttScale);
          expandedGanttProjects[p.id] = true;
          draw();
          const name = host.querySelector('[data-action="open-project"][data-project-id="' + CSS.escape(p.id) + '"]');
          if (name) highlight(name.closest(".gantt-row") || name);
        } else if (options.projectId) openProjectDetail(options.projectId, false, options.section, options.target);
      });
      if (client && client.channel) {
        realtimeChannel = client
          .channel("hub-project-detail-" + Date.now())
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "hub_projects" },
            scheduleReload,
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "hub_project_materials" },
            scheduleReload,
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "hub_project_material_items" },
            scheduleReload,
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "hub_project_files" },
            scheduleReload,
          )
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "hub_project_activity" },
            scheduleReload,
          )
          .subscribe(host.watchSync?.("projects"));
      }
    }

    function setupSignalRealtime() {
      if (signalRealtimeChannel || !host || !signalsSchemaReady || !client || !client.channel)
        return;
      signalRealtimeChannel = client
        .channel("hub-project-signals-" + Date.now())
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "hub_project_signals" },
          scheduleReload,
        )
        .subscribe(host.watchSync?.("signals"));
    }

    function scheduleReload() {
      if (!host) return;
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(function () {
        reloadTimer = null;
        if (!host) return;
        refreshProjectData().catch(function (error) {
          errorText = error.message || "No se pudieron actualizar los proyectos.";
          draw();
        });
      }, 350);
    }

    return { render, destroy };
  }
  let current;
  function destroy() {
    current?.destroy();
    current = null;
  }
  window.HubProjects = {
    destroy,
    render(...args) {
      destroy();
      current = createController();
      current.render(...args);
    },
  };
})();
