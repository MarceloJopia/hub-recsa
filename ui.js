(function () {
  "use strict";
  const root = new URL(".", document.currentScript.src);
  const icon = (name) =>
    '<svg class="ui-icon" aria-hidden="true"><use href="' +
    root +
    "assets/icons.svg?v=0.2.8#" +
    name +
    '"></use></svg>';
  const escape = (value) =>
    String(value ?? "").replace(
      /[&<>"']/g,
      (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
    );
  const normalize = (value) =>
    String(value ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  const matches = (query, ...values) =>
    normalize(query)
      .split(/\s+/)
      .every((word) => normalize(values.join(" ")).includes(word));
  const stages = [
    { id: "backlog", label: "Venta / Diseño", icon: "pencil-square", tone: "#1769af" },
    {
      id: "planned",
      label: "Desarrollo / Dimensionado",
      icon: "bounding-box-circles",
      tone: "#7556bb",
    },
    { id: "in_progress", label: "Fabricación", icon: "tools", tone: "#b96110" },
    { id: "done", label: "Instalación", icon: "house-door", tone: "#078275" },
  ];
  function localDate(date = new Date()) {
    return [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
  }
  function dateLabel(date) {
    if (!date) return "Sin fecha";
    return new Date(date + "T12:00:00").toLocaleDateString("es-CL", {
      day: "numeric",
      month: "short",
      ...(date.slice(0, 4) !== localDate().slice(0, 4) ? { year: "numeric" } : {}),
    });
  }
  function due(date) {
    const days = (Date.parse(date) - Date.parse(localDate())) / 86400000;
    if (!Number.isFinite(days)) return "Sin fecha";
    if (days === 0) return "Hoy";
    if (days === 1) return "Mañana";
    return dateLabel(date);
  }
  const loading = (text) =>
    '<div class="ui-loading" role="status"><span class="ui-spinner"></span>' +
    escape(text) +
    "</div>";
  const search = (id, placeholder) =>
    '<label class="ui-search">' +
    icon("search") +
    '<input type="search" autocomplete="off" id="' +
    id +
    '" aria-label="' +
    escape(placeholder) +
    '" placeholder="' +
    escape(placeholder) +
    '"></label>';
  let notice, timeout;
  function notify(message, error = false, undo = null) {
    clearTimeout(timeout);
    notice?.remove();
    notice = document.createElement("div");
    notice.setAttribute("role", error ? "alert" : "status");
    notice.className = "ui-toast" + (error ? " error" : "");
    notice.textContent = message;
    const toast = notice;
    if (undo) {
      const button = document.createElement("button");
      button.textContent = "Deshacer";
      button.type = "button";
      button.onclick = async () => {
        clearTimeout(timeout);
        button.disabled = true;
        try {
          await undo();
          notify("Cambio deshecho.");
        } catch {
          notify("No se pudo deshacer. Actualiza la vista para comprobar el estado.", true);
        }
      };
      toast.append(button);
    }
    document.body.append(toast);
    timeout = setTimeout(() => toast.remove(), undo ? 8500 : error ? 6000 : 2700);
  }
  function materialUndo(client, id, value, refresh) {
    notify(value ? "Material marcado como comprado." : "Material marcado por comprar.", false, async () => {
      if (window.HubAccessPreview.readOnly()) throw Error();
      const result = await client.from("hub_project_material_items").update({ purchased: !value })
        .eq("id", id).eq("purchased", value).select("id").single();
      if (result.error) throw result.error;
      await refresh();
    });
  }
  function dirty(scope) {
    if (!scope) return false;
    return [...scope.querySelectorAll("form")].some(form => form.dataset.changed === "true" ||
      [...form.elements].some(el => {
        if (!el.name || el.disabled || el.type === "file") return false;
        if (el.tagName === "SELECT") {
          const index = [...el.options].findIndex(o => o.defaultSelected);
          return el.selectedIndex !== Math.max(0, index);
        }
        if (el.type === "checkbox" || el.type === "radio") return el.checked !== el.defaultChecked;
        return el.defaultValue !== undefined && el.value !== el.defaultValue;
      }));
  }
  function allowClose(scope) {
    return !dirty(scope) || confirm("Hay cambios sin guardar. ¿Quieres descartarlos y cerrar?");
  }
  async function busy(control, task) {
    if (!control) return task();
    if (control.getAttribute("aria-busy") === "true") return;
    const original = control.disabled;
    control.disabled = true;
    control.setAttribute("aria-busy", "true");
    try {
      return await task();
    } finally {
      control.disabled = original;
      control.removeAttribute("aria-busy");
    }
  }
  function readable(color) {
    if (!/^#[a-f0-9]{6}$/i.test(color)) return "#172636";
    const [r, g, b] = color
      .slice(1)
      .match(/../g)
      .map((part) => {
        const c = parseInt(part, 16) / 255;
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      });
    return r * 0.2126 + g * 0.7152 + b * 0.0722 > 0.179 ? "#101820" : "#ffffff";
  }
  // Un diálogo activo conserva el foco y evita que el teclado y la rueda muevan el tablero.
  let activeDialog, opener;
  const tabbable =
    'button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex="0"]';
  const focusables = (dialog) =>
    [...dialog.querySelectorAll(tabbable), ...document.querySelectorAll(".ui-toast button")].filter(
      (el) => el.getClientRects().length && el.tabIndex >= 0,
    );
  function syncModal() {
    const dialog = document.querySelector(
      '#hubScreen:not(.hidden) [role="dialog"],body > :not(#hubScreen) [role="dialog"],.contacts-modal,.project-modal,.materials-modal',
    );
    if (dialog === activeDialog) return;
    if (!activeDialog && dialog) opener = document.activeElement;
    activeDialog = dialog;
    document.body.classList.toggle("overlay-open", !!dialog);
    if (dialog) {
      dialog.setAttribute("role", "dialog");
      dialog.setAttribute("aria-modal", "true");
      if (!dialog.hasAttribute("aria-labelledby") && !dialog.hasAttribute("aria-label"))
        dialog.setAttribute("aria-label", dialog.querySelector("h2,h3")?.textContent || "Detalle");
      if (!dialog.contains(document.activeElement)) {
        dialog.tabIndex = -1;
        (dialog.querySelector("[autofocus]") || dialog).focus({ preventScroll: true });
      }
    } else {
      if (opener?.isConnected) opener.focus({ preventScroll: true });
      opener = null;
    }
  }
  document.addEventListener("keydown", (event) => {
    if (!activeDialog || event.key !== "Tab") return;
    const list = focusables(activeDialog);
    const first = list[0],
      last = list.at(-1);
    if (!first) {
      event.preventDefault();
      return;
    }
    if (
      !list.includes(document.activeElement) ||
      document.activeElement === (event.shiftKey ? first : last)
    ) {
      event.preventDefault();
      (event.shiftKey ? last : first).focus();
    }
  });
  if (document.getElementById("hubScreen"))
    new MutationObserver(syncModal).observe(document.body, { childList: true, subtree: true });

  // Solo actualiza lo que cambió. Los campos de un formulario abierto pertenecen al usuario
  // hasta que lo guarda o lo cancela, incluso si llega una actualización de tiempo real.
  function patchDialog(current, next) {
    const focus = document.activeElement;
    const selection =
      focus?.matches("input,textarea") && focus.selectionStart !== null
        ? [focus.selectionStart, focus.selectionEnd]
        : null;
    const sections =
      ".project-detail-main,.project-detail-layout,.project-detail-sidebar,.project-detail-top,.materials-checklist";
    const positions = [current, ...current.querySelectorAll(sections)].map((el) => [
      el,
      el.scrollTop,
    ]);
    function sync(a, b) {
      if (a.isEqualNode(b)) {
        if (a.nodeName === "INPUT" && a.type === "checkbox") a.checked = b.checked;
        return;
      }
      if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName || a.id !== b.id) {
        a.replaceWith(b);
        return;
      }
      if (a.nodeType === Node.TEXT_NODE) {
        a.nodeValue = b.nodeValue;
        return;
      }
      if (a.nodeType !== Node.ELEMENT_NODE) return;
      if (a.tagName === "FORM" && a.id && a.elements.length === b.elements.length) return;
      for (const attr of [...a.attributes]) {
        if (attr.name === "open" && a.tagName === "DETAILS") continue;
        if (!b.hasAttribute(attr.name)) a.removeAttribute(attr.name);
      }
      for (const attr of b.attributes)
        if (a.getAttribute(attr.name) !== attr.value) a.setAttribute(attr.name, attr.value);
      if (a.tagName === "INPUT" && a.type === "checkbox") a.checked = b.checked;
      const children = [...b.childNodes];
      for (const [index, child] of children.entries()) {
        const prev = a.childNodes[index];
        if (!prev) a.append(child);
        else if (child.nodeName === "FORM" && child.id && prev.id !== child.id)
          a.insertBefore(child, prev);
        else sync(prev, child);
      }
      while (a.childNodes.length > children.length) a.lastChild.remove();
    }
    // Las secciones que pueden aparecer o desaparecer antes de un formulario no deben
    // desplazarlo. Se conservan sus nodos también cuando cambia el historial.
    const forms = [...current.querySelectorAll("form[id]")]
      .map((form) => [form, next.querySelector("#" + CSS.escape(form.id))])
      .filter(([a, b]) => b && a.elements.length === b.elements.length);
    for (const [form, replacement] of forms) {
      const marker = document.createElement("span");
      marker.dataset.draft = form.id;
      form.replaceWith(marker);
      replacement.replaceWith(marker.cloneNode());
    }
    const nodes = [...next.childNodes];
    for (const [i, node] of nodes.entries()) {
      const old = current.childNodes[i];
      if (old) sync(old, node);
      else current.append(node);
    }
    while (current.childNodes.length > nodes.length) current.lastChild.remove();
    for (const [form] of forms)
      current.querySelector('[data-draft="' + form.id + '"]')?.replaceWith(form);
    if (focus?.isConnected && current.contains(focus) && document.activeElement !== focus)
      focus.focus({ preventScroll: true });
    if (selection && focus.isConnected) focus.setSelectionRange(...selection);
    positions.forEach(([node, y]) => {
      if (node.isConnected) node.scrollTop = y;
    });
  }

  // Cada página se ordena por una clave estable. Agrupamos los IDs para acotar la URL.
  async function fetchRows(query, ids = null) {
    const data = [];
    const pageSize = 1000;
    const groups = ids ?? [null];
    for (let i = 0; i < groups.length; i += 100) {
      const batch = groups.slice(i, i + 100);
      for (let offset = 0; ; offset += pageSize) {
        const page = await query(batch).range(offset, offset + pageSize - 1);
        if (page.error) return { data: null, error: page.error };
        data.push(...page.data);
        if (page.data.length < pageSize) break;
      }
    }
    return { data, error: null };
  }

  // La ficha de atrasos y el Gantt utilizan los mismos plazos por etapa.
  // Fechas ISO inclusivas, de lunes a domingo. Una fila puede reutilizarse después de la entrega.
  function calendarWeek(monday, items) {
    const date = new Date(monday + "T12:00:00");
    const days = Array.from({ length: 7 }, () => {
      const iso = localDate(date);
      date.setDate(date.getDate() + 1);
      return iso;
    });
    const lanes = [],
      bars = [];
    for (const item of items) {
      const { from, to } = item;
      if (from > days[6] || to < monday) continue;
      const start = from < monday ? 0 : days.indexOf(from),
        end = to > days[6] ? 6 : days.indexOf(to);
      let lane = lanes.findIndex((last) => last < start);
      if (lane < 0) lane = lanes.length;
      lanes[lane] = end;
      bars.push({ ...item, start, end, lane });
    }
    return { days, bars };
  }
  // Las etapas antiguas sin tandas siguen siendo un único intervalo.
  function stageParts(range) {
    if (!range) return [];
    return range.parts?.length ? range.parts : [range];
  }
  function stageRange(parts) {
    if (!parts.length) throw new Error("La etapa necesita al menos una tanda.");
    const dates = parts.map(({ start_date, end_date, name }) => {
      if (!start_date || !end_date || start_date > end_date)
        throw new Error("Revisa las fechas de la tanda.");
      const label = typeof name === "string" ? name.trim() : "";
      return label ? { start_date, end_date, name: label } : { start_date, end_date };
    });
    if (dates.length === 1) return dates[0];
    return {
      start_date: dates.reduce(
        (v, d) => (d.start_date < v ? d.start_date : v),
        dates[0].start_date,
      ),
      end_date: dates.reduce((v, d) => (d.end_date > v ? d.end_date : v), dates[0].end_date),
      parts: dates,
    };
  }
  function installationStart(p) {
    const saved = p?.stage_timelines || {};
    return Object.hasOwn(saved, "installation_start")
      ? saved.installation_start || ""
      : saved.done?.start_date || "";
  }
  function validMilestones({ start_date, sale_date, delivery_date }, installation) {
    const dates = [start_date, sale_date, installation, delivery_date].filter(Boolean);
    return dates.every((date, i) => !i || date >= dates[i - 1]);
  }
  function alignBoundary(range, key, date) {
    if (!date || !range || range[key] === date) return range;
    const parts = stageParts(range).map((part) => ({ ...part }));
    const target = parts.find((part) => part[key] === range[key]);
    target[key] = date;
    if (target.start_date > target.end_date) target.start_date = target.end_date = date;
    return stageRange(parts);
  }
  function readyTimeline(p, timestamp) {
    const stage = p.status;
    const range = stageTimelineFor(p)[stage];
    if (!range || stage === "done" || !timestamp) return null;
    const day = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "America/Santiago",
    }).format(new Date(timestamp));
    if (day < p.start_date || (stage === "planned" && p.sale_date > day)) return null;
    const saved = p.stage_timelines || {};
    const parts = stageParts(range);
    if (saved[stage] && parts.some(part => part.start_date > day)) return null;
    const closed = parts.map(part => ({
      ...part,
      start_date: part.start_date > day ? day : part.start_date,
      end_date: part.end_date > day ? day : part.end_date,
    }));
    const last = closed[parts.findIndex(part => part.end_date === range.end_date)];
    last.end_date = day;
    const timelines = { ...saved, [stage]: stageRange(closed) };
    // La venta sigue fijando el inicio de Desarrollo, aunque Diseño termine antes.
    if (stage === "backlog") timelines.backlog.closedForSale = p.sale_date || null;
    return timelines;
  }
  function stageTimelineFor(p) {
    var result = {},
      start = dateFromISO(p.start_date),
      end = dateFromISO(p.delivery_date),
      saved = p.stage_timelines && typeof p.stage_timelines === "object" ? p.stage_timelines : {};
    if (!start || !end || end < start) return result;
    var total = Math.max(1, Math.round((end - start) / 86400000) + 1);
    stages.forEach(function (stage, index) {
      var value = saved[stage.id],
        from = value && dateFromISO(value.start_date),
        to = value && dateFromISO(value.end_date);
      if (from && to && to >= from) {
        result[stage.id] =
          Array.isArray(value.parts) &&
          value.parts.length &&
          value.parts.every((d) => d?.start_date && d.end_date && d.start_date <= d.end_date)
            ? stageRange(value.parts)
            : stageRange([
                { start_date: localDate(from), end_date: localDate(to), name: value.name },
              ]);
        return;
      }
      var offsetStart = Math.floor((total * index) / stages.length),
        offsetEnd = Math.max(offsetStart, Math.floor((total * (index + 1)) / stages.length) - 1);
      if (index === stages.length - 1) offsetEnd = total - 1;
      var a = new Date(start),
        b = new Date(start);
      a.setDate(a.getDate() + offsetStart);
      b.setDate(b.getDate() + offsetEnd);
      result[stage.id] = { start_date: localDate(a), end_date: localDate(b) };
    });
    const sale = p.sale_date >= p.start_date && p.sale_date <= p.delivery_date ? p.sale_date : null;
    result.backlog = alignBoundary(result.backlog, "start_date", p.start_date);
    if (!sale || saved.backlog?.closedForSale !== sale)
      result.backlog = alignBoundary(result.backlog, "end_date", sale);
    result.planned = alignBoundary(result.planned, "start_date", sale);
    const install = installationStart(p);
    if (install >= p.start_date && install <= p.delivery_date) {
      if (!saved.done) result.done.end_date = p.delivery_date;
      result.done = alignBoundary(result.done, "start_date", install);
    }
    return result;
  }

  function dateFromISO(value) {
    return value ? new Date(value + "T12:00:00") : null;
  }
  function purchasePriority(p) {
    const range = stageTimelineFor(p);
    const fabrication = range.in_progress?.start_date || p.stage_timelines?.in_progress?.start_date;
    const installation = range.done?.start_date || installationStart(p);
    const choices = [
      ...(p.status === "done" ? [] : [["Fabricación", fabrication, !p.stage_timelines?.in_progress?.start_date]]),
      ["Instalación", installation, !installationStart(p)],
      ["Entrega", p.delivery_date, false],
    ].filter(([,date]) => date).sort((a,b) => a[1].localeCompare(b[1]));
    const [label, date, estimated] = choices[0] || [];
    return { date: date || "", label: date ? label + (estimated ? " estimada" : "") : "Sin fecha" };
  }
  function byPriority(a, b) {
    return (a.priority.date || "9999").localeCompare(b.priority.date || "9999") ||
      (a.delivery_date || "9999").localeCompare(b.delivery_date || "9999") ||
      a.name.localeCompare(b.name, "es");
  }
  const baseFile = f => ["rectificacion","foto_video"].includes(f.category) ||
    /cotiz/i.test([f.original_name, f.category_label, f.storage_path].join(" "));
  window.HubUI = {
    baseFile,
    dirty, allowClose, materialUndo,
    purchasePriority, byPriority,
    calendarWeek,
    installationStart,
    validMilestones,
    alignBoundary,
    stageTimelineFor,
    readyTimeline,
    stageParts,
    stageRange,
    fetchRows,
    patchDialog,
    icon,
    escape,
    normalize,
    matches,
    stages,
    localDate,
    dateLabel,
    due,
    loading,
    search,
    notify,
    busy,
    readable,
  };
})();
