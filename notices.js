(function () {
  "use strict";
  const { icon, escape: esc, stageTimelineFor, fetchRows, dateLabel } = HubUI;
  const types = {
    mention: ["Menciones", "Cuando alguien te etiqueta en una señal.", "at"],
    alert: ["Alertas", "Cuando otra persona crea una alerta en el taller.", "exclamation-triangle"],
    material: [
      "Solicitudes de materiales",
      "Cuando el equipo agrega artículos a una lista de compra.",
      "cart3",
    ],
    stage: [
      "Etapas atrasadas",
      "Cuando la etapa actual supera su fecha de término en el Gantt.",
      "clock-history",
    ],
    delivery: [
      "Entregas vencidas",
      "Cuando un proyecto activo supera su fecha de entrega.",
      "calendar-event",
    ],
  };
  // La mención viaja con la señal. El ID conserva el destinatario si cambia de nombre.
  const token = /@\[([^\]\r\n]+)\]\(([0-9a-f-]{36})\)/gi;
  function label(text) {
    return String(text || "").replace(token, "@$1");
  }
  function day(now = new Date()) {
    const fmt = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "America/Santiago",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    return fmt.format(now);
  }
  function buildFeed({ projects, signals, requests, people }, me, prefs, today = day()) {
    const feed = [],
      ready = new Set(),
      byProject = new Map(projects.filter((p) => !p.archived_at).map((p) => [p.id, p]));
    const actor = (id) => people.find((p) => p.user_id === id)?.display_name || "Equipo";
    function add(type, key, project, message, when) {
      if (prefs[type] === false) return;
      feed.push({ type, key: type + "-" + key, project, message, when });
    }
    for (const s of signals) {
      const p = byProject.get(s.project_id);
      if (!p || s.resolved_at) continue;
      if (s.signal_type === "ready") ready.add(p.id);
      if (s.created_by === me) continue;
      const tags = [...String(s.description || "").matchAll(token)];
      const mentioned = tags.some((match) => match[2] === me);
      const text =
        String(s.description || "")
          .replace(token, "")
          .trim() ||
        (s.signal_type === "ready"
          ? "Listo para avanzar"
          : "Pendiente de " + (s.pending_category || "revisión"));
      if (mentioned && prefs.mention !== false)
        add("mention", s.id, p, actor(s.created_by) + " te mencionó · " + text, s.created_at);
      else if (s.signal_type === "alert")
        add("alert", s.id, p, actor(s.created_by) + " · " + text, s.created_at);
    }
    // Una importación puede crear varias filas en la misma transacción.
    const groups = new Map();
    for (const r of requests) {
      if (!byProject.has(r.project_id) || r.actor_id === me) continue;
      const key = [r.project_id, r.created_at, r.actor_id].join("-");
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }
    for (const [key, items] of groups) {
      const r = items[0];
      const what =
        items.length > 1
          ? items.length + " materiales"
          : r.event_text.replace(/^Agregó el material /, "");
      add(
        "material",
        key,
        byProject.get(r.project_id),
        actor(r.actor_id) + " agregó " + what,
        r.created_at,
      );
    }
    for (const p of byProject.values()) {
      const due = p.delivery_date,
        end = stageTimelineFor(p)[p.status]?.end_date;
      if (end && end < today && !ready.has(p.id) && !p.ready_for_next_stage) {
        const title = HubUI.stages.find((s) => s.id === p.status)?.label;
        add(
          "stage",
          p.id + p.status + end,
          p,
          title + " · Debía terminar el " + dateLabel(end),
          end,
        );
      }
      if (due && due < today)
        add("delivery", p.id + due, p, "Entrega prevista para el " + dateLabel(due), due);
    }
    return feed.sort((a, b) => Date.parse(b.when) - Date.parse(a.when));
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = { buildFeed, label, day };
    return;
  }
  const $ = (selector) => document.querySelector(selector),
    bell = $("#noticeBell"),
    dialog = $("#inbox"),
    list = $("#inboxList");
  let session = null,
    unreadOnly = false;
  function picker() {
    const s = session;
    if (!s) return "";
    const options = s.people.filter((p) => p.user_id && p.user_id !== s.me && p.active !== false);
    return (
      '<details class="mention-picker"><summary>' +
      icon("at") +
      " Etiquetar al equipo</summary><div>" +
      (options
        .map(
          (p) =>
            '<label><input type="checkbox" name="notifyUser" value="' +
            esc(p.user_id) +
            '"><span>' +
            esc(p.display_name || "Integrante") +
            (p.cargo ? " · " + esc(p.cargo) : "") +
            "</span></label>",
        )
        .join("") ||
        "<small>" +
          (s.teamError
            ? "No se pudo cargar el equipo."
            : s.loading
              ? "Cargando equipo…"
              : "No hay otras cuentas activas.") +
          "</small>") +
      "</div></details>"
    );
  }
  function tag(text, ids) {
    const tags = session.people
      .filter((p) => ids.includes(p.user_id) && p.user_id !== session.me && p.active !== false)
      .map(
        (p) =>
          "@[" +
          String(p.display_name || "Integrante")
            .replace(/[\[\]\r\n]/g, " ")
            .trim() +
          "](" +
          p.user_id +
          ")",
      );
    return [text, ...tags].join(" ").trim();
  }
  function settings() {
    const host = $("#noticePrefs"),
      s = session;
    if (!host || !s) return;
    host.innerHTML =
      '<div><p class="eyebrow">Mi cuenta</p><h2>Notificaciones</h2><p class="settings-help">Elige qué avisos quieres recibir en la campana del Hub. Las menciones son independientes de las alertas generales.</p></div>' +
      Object.entries(types)
        .map(
          ([key, [title, desc, image]]) =>
            '<label class="notice-pref">' +
            icon(image) +
            "<span><b>" +
            title +
            "</b><small>" +
            desc +
            '</small></span><input type="checkbox" role="switch" aria-label="' +
            title +
            '" name="' +
            key +
            '" ' +
            (s.prefs[key] !== false ? "checked" : "") +
            "></label>",
        )
        .join("") +
      '<small role="status">Los cambios se guardan automáticamente en tu cuenta.</small>';
    host.onchange = async (e) => {
      const input = e.target;
      if (!Object.hasOwn(types, input.name) || session !== s) return;
      const info = host.querySelector('[role="status"]'),
        next = { ...s.prefs, [input.name]: input.checked };
      const controls = host.querySelectorAll("input");
      controls.forEach((el) => (el.disabled = true));
      info.textContent = "Guardando…";
      try {
        const { error } = await s.db.auth.updateUser({ data: { recsa_notices: next } });
        if (error) throw error;
        if (session !== s) return;
        s.prefs = next;
        info.textContent = "Preferencias guardadas.";
        draw();
        if (!host.isConnected) settings();
      } catch {
        input.checked = !input.checked;
        info.textContent = "No pudimos guardar este cambio. Vuelve a intentarlo.";
      } finally {
        controls.forEach((el) => (el.disabled = false));
      }
    };
  }
  function mark(items) {
    const s = session;
    for (const item of items) s.read.add(item.key);
    try {
      localStorage.setItem(s.key, JSON.stringify([...s.read].slice(-1200)));
    } catch {}
    draw();
  }
  function draw() {
    const s = session;
    if (!s) return;
    s.feed = buildFeed(s, s.me, s.prefs);
    const pending = s.feed.filter((item) => !s.read.has(item.key)),
      badge = bell.querySelector("span");
    badge.hidden = !pending.length;
    badge.textContent = pending.length > 99 ? "99+" : String(pending.length);
    bell.setAttribute(
      "aria-label",
      pending.length ? "Notificaciones, " + pending.length + " sin leer" : "Notificaciones",
    );
    if (!dialog.open) return;
    const items = unreadOnly ? pending : s.feed;
    $('[data-inbox="read"]').disabled = !pending.length;
    $('[data-inbox="unread"]').setAttribute("aria-pressed", String(unreadOnly));
    $('[data-inbox="all"]').setAttribute("aria-pressed", String(!unreadOnly));
    const empty = s.loading
      ? "Cargando avisos…"
      : unreadOnly
        ? "Estás al día"
        : "No hay notificaciones activas";
    const markup =
      (s.error
        ? '<button class="notice-retry" data-inbox="retry">No se pudo actualizar. Reintentar</button>'
        : "") +
      (items
        .map((item) => {
          const [title, , image] = types[item.type],
            fresh = !s.read.has(item.key);
          const when = item.when.length === 10 ? item.when : day(new Date(item.when));
          return (
            '<button type="button" class="notice-row ' +
            item.type +
            (fresh ? " fresh" : "") +
            '" data-key="' +
            esc(item.key) +
            '">' +
            icon(image) +
            "<span><small>" +
            (fresh ? '<i aria-label="Sin leer"></i>' : "") +
            title +
            " · " +
            esc(when === day() ? "Hoy" : dateLabel(when)) +
            "</small><strong>" +
            esc(item.project.name) +
            "</strong><span>" +
            esc(item.message) +
            "</span></span>" +
            icon("chevron-right") +
            "</button>"
          );
        })
        .join("") || '<p class="notice-empty">' + icon("check2-circle") + empty + "</p>");
    if (list.dataset.content !== markup) {
      list.innerHTML = markup;
      list.dataset.content = markup;
    }
  }
  async function refresh() {
    const s = session;
    if (!s || document.hidden) return;
    if (s.busy) {
      s.again = true;
      return;
    }
    s.busy = true;
    const { db } = s;
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    try {
      const queries = {
        projects: () =>
          db
            .from("hub_projects")
            .select("id,name,status,stage_timelines,start_date,delivery_date,ready_for_next_stage")
            .is("archived_at", null)
            .order("id"),
        signals: () =>
          db
            .from("hub_project_signals")
            .select("id,project_id,created_at,created_by,signal_type,description,pending_category")
            .is("resolved_at", null)
            .order("id"),
        requests: () =>
          db
            .from("hub_project_activity")
            .select("id,actor_id,project_id,event_text,created_at")
            .gte("created_at", since)
            .like("event_text", "Agregó el material %")
            .order("id"),
        people: () =>
          db
            .from("hub_user_profiles")
            .select("user_id,display_name,cargo,active")
            .eq("active", true)
            .order("display_name")
            .order("user_id"),
      };
      const results = await Promise.allSettled(Object.values(queries).map((q) => fetchRows(q)));
      if (session !== s) return;
      s.error = false;
      Object.keys(queries).forEach((key, i) => {
        const result = results[i].value;
        if (result?.data) s[key] = key === "projects" ? HubUI.visibleProjects(result.data) : result.data;
        else s.error = true;
        if (key === "people") s.teamError = !result?.data;
      });
      s.loading = false;
      const pickerEl = $(".mention-picker");
      if (pickerEl && !pickerEl.querySelector("input")) {
        const wrap = document.createElement("div");
        wrap.innerHTML = picker();
        pickerEl.lastElementChild.replaceChildren(...wrap.querySelector("details>div").childNodes);
      }
      draw();
    } finally {
      s.busy = false;
      if (s.again && session === s) {
        s.again = false;
        refresh();
      }
    }
  }
  function start(user) {
    stop();
    const key = "hub-read-v1-" + user.id;
    let read = new Set();
    try {
      read = new Set(JSON.parse(localStorage.getItem(key) || "[]"));
    } catch {}
    const s = (session = {
      me: user.id,
      db: window.recsaSupabase,
      read,
      key,
      projects: [],
      signals: [],
      people: [],
      requests: [],
      loading: true,
      prefs: user.user_metadata?.recsa_notices || {},
    });
    s.timer = setInterval(refresh, 120000);
    if (s.db.channel) {
      s.channel = s.db.channel("hub-inbox-" + Date.now());
      const update = () => {
        clearTimeout(s.delay);
        s.delay = setTimeout(() => {
          if (session === s) refresh();
        }, 600);
      };
      for (const table of ["hub_projects", "hub_project_signals", "hub_project_material_items"]) {
        s.channel.on("postgres_changes", { event: "*", schema: "public", table }, update);
      }
      s.channel.subscribe();
    }
    draw();
    refresh();
  }
  function stop() {
    if (!session) return;
    const s = session;
    session = null;
    clearInterval(s.timer);
    clearTimeout(s.delay);
    if (s.channel) s.db.removeChannel(s.channel);
    dialog.close();
    list.replaceChildren();
    delete list.dataset.content;
    bell.querySelector("span").hidden = true;
    bell.setAttribute("aria-label", "Notificaciones");
  }
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("storage", (e) => {
    if (session && e.key === session.key) {
      try {
        session.read = new Set(JSON.parse(e.newValue || "[]"));
        draw();
      } catch {}
    }
  });
  $('[data-inbox="settings"]').innerHTML = icon("gear");
  $('[data-inbox="close"]').innerHTML = icon("x-lg");
  bell.onclick = () => {
    if (!session) return;
    unreadOnly = false;
    dialog.showModal();
    draw();
    list.scrollTop = 0;
    refresh();
  };
  dialog.onclick = (e) => {
    if (e.target === dialog) {
      const r = dialog.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
        dialog.close();
      return;
    }
    const button = e.target.closest("button");
    if (!button || !session) return;
    const action = button.dataset.inbox;
    if (action === "settings") {
      dialog.close();
      HubUI.navigate("config");
      $("#noticePrefs")?.focus();
      return;
    }
    if (action === "close") return dialog.close();
    if (action === "retry") return HubUI.busy(button, refresh);
    if (action === "read") return mark(session.feed);
    if (action === "all" || action === "unread") {
      unreadOnly = action === "unread";
      draw();
      list.scrollTop = 0;
      return;
    }
    const item = session.feed.find((n) => n.key === button.dataset.key);
    if (item) {
      dialog.close();
      mark([item]);
      HubUI.navigate(item.type === "material" ? "materials" : "projects", {
        projectId: item.project.id,
      });
    }
  };
  window.HubNotices = { start, stop, refresh, settings, picker, tag, label };
})();
