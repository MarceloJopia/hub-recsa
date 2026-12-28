(function () {
  "use strict";

  let activePreviewRefresh = null;
  window.addEventListener("hub-access-view-change", function () {
    if (typeof activePreviewRefresh === "function") activePreviewRefresh();
  });

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (char) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
    });
  }
  function initials(name) {
    return String(name || "?")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(function (part) {
        return part[0] || "";
      })
      .join("")
      .toUpperCase();
  }
  function notice(element, text, isError) {
    if (!element) return;
    element.textContent = text;
    element.classList.toggle("error", !!isError);
  }
  async function invoke(client, body) {
    const result = await client.functions.invoke("invite-team-member", { body: body });
    if (result.error) {
      let message = result.error.message;
      try {
        const payload = await result.error.context.json();
        message = payload.error || message;
      } catch (error) {}
      throw new Error(message);
    }
    if (result.data && result.data.error) throw new Error(result.data.error);
    return result.data || {};
  }

  async function render(host, client, { saved = {} } = {}) {
    host.innerHTML = [
      '<section class="team-page"><div class="team-layout">',
      '<div class="team-admin-stack">',
      '<section class="team-panel hidden" id="teamInvitePanel"><h2>Invitar integrante</h2><p>Enviaremos un correo para que configure su contraseña y active su cuenta.</p>',
      '<form class="team-form" id="teamInviteForm"><label>Nombre<input name="display_name" maxlength="120" required placeholder="Nombre y apellido"></label>',
      '<label>Correo electrónico<input name="email" type="email" maxlength="254" required placeholder="nombre@recsa.cl"></label>',
      '<label>Cargo<select name="cargo" required><option value="">Cargando cargos…</option></select></label>',
      '<div class="team-notice" id="teamInviteNotice" role="status"></div><button class="primary" type="submit">Enviar invitación</button></form>',
      '<div class="team-hint">La persona recibirá un enlace para crear su contraseña e ingresar a la plataforma.</div></section>',
      '<section class="team-panel hidden" id="teamManualPanel"><h2>Agregar sin invitación</h2><p>Crea un registro para una persona del taller que no usará la plataforma.</p>',
      '<form class="team-form" id="teamManualForm"><label>Nombre<input name="display_name" maxlength="120" required placeholder="Ej. Manuelito"></label>',
      '<label>Cargo<select name="cargo" required><option value="">Cargando cargos…</option></select></label>',
      '<div class="team-notice" id="teamManualNotice" role="status"></div><button class="primary" type="submit">Agregar a la lista</button></form>',
      '<div class="team-hint">No se crea una cuenta ni se envía un correo. El perfil queda solo para organización administrativa.</div></section>',
      "</div>",
      '<div class="team-right-stack">',
      '<section class="team-panel"><div class="team-list-head"><h2 id="teamRosterTitle">Integrantes registrados</h2><div class="team-roster-tools">',
      '<span class="team-count" id="teamCount">Cargando…</span><button class="team-action-button" id="teamArchiveToggle" type="button" hidden>Ver archivados</button></div></div>',
      HubUI.search("teamSearch", "Buscar integrante, correo o cargo"),
      '<p class="team-empty" id="teamNoMatch" hidden>Sin coincidencias.</p>',
      '<div class="team-notice" id="teamRosterNotice" role="status"></div><div id="teamRoster" class="team-loading" role="status"><span class="ui-spinner"></span> Cargando integrantes…</div>',
      '<div class="team-hint">Quitar una persona la oculta de la lista, pero no elimina ni bloquea su cuenta de acceso. Puedes restaurarla desde “Ver archivados”.</div></section>',
      '<details class="team-panel team-roles-panel hidden" id="teamRolesPanel"><summary class="team-roles-toggle"><span><strong>Cargos del equipo</strong><small>Administra los cargos disponibles para perfiles e invitaciones.</small></span><span class="team-roles-chevron" aria-hidden="true">⌄</span></summary>',
      '<div class="team-roles-content"><form class="team-role-create" id="teamRoleCreateForm"><label>Nuevo cargo<input name="name" maxlength="60" required placeholder="Ej. Encargado de taller"></label>',
      '<label class="team-role-check"><input name="admin_permissions" type="checkbox"><span><strong>Permisos de administrador</strong><small>Este cargo podrá administrar cargos, equipo y opciones administrativas.</small></span></label>',
      '<div class="team-notice" id="teamRolesNotice" role="status"></div><button class="primary" type="submit">Agregar cargo</button></form>',
      '<p>Arrastra los cargos para ordenar la jerarquía del equipo. El orden no cambia los permisos.</p>',
      '<ul class="team-role-list" id="teamRoleList"><li class="team-loading">Cargando cargos…</li></ul>',
      '<div class="team-hint">Los cambios de permisos se aplican a las cuentas que tengan asignado ese cargo después de actualizar su sesión.</div></div></details>',
      "</div></div></section>",
    ].join("");

    const invitePanel = host.querySelector("#teamInvitePanel");
    const manualPanel = host.querySelector("#teamManualPanel");
    const rolesPanel = host.querySelector("#teamRolesPanel");
    const inviteForm = host.querySelector("#teamInviteForm");
    const manualForm = host.querySelector("#teamManualForm");
    const createRoleForm = host.querySelector("#teamRoleCreateForm");
    const inviteNotice = host.querySelector("#teamInviteNotice");
    const manualNotice = host.querySelector("#teamManualNotice");
    const rolesNotice = host.querySelector("#teamRolesNotice");
    const roster = host.querySelector("#teamRoster");
    const input = host.querySelector("#teamSearch");
    input.value = saved.query || "";
    function searchRoster() {
      const rows = [...roster.querySelectorAll("tbody tr")];
      let shown = 0;
      for (const row of rows) {
        row.hidden = !HubUI.matches(input.value, row.textContent);
        if (!row.hidden) shown++;
      }
      host.querySelector("#teamNoMatch").hidden = !rows.length || !!shown;
    }
    input.addEventListener("input", searchRoster);
    const rosterNotice = host.querySelector("#teamRosterNotice");
    const roleList = host.querySelector("#teamRoleList");
    const count = host.querySelector("#teamCount");
    const title = host.querySelector("#teamRosterTitle");
    const archiveToggle = host.querySelector("#teamArchiveToggle");
    let roles = [];
    let canManageTeam = false,
      canInvite = false,
      canManageRoles = false,
      showArchived = !!saved.showArchived;

    function renderCargoOptions() {
      const options =
        '<option value="">Por definir</option>' +
        roles
          .map(function (role) {
            return '<option value="' + esc(role.name) + '">' + esc(role.name) + "</option>";
          })
          .join("");
      [inviteForm, manualForm].forEach(function (form) {
        const select = form.querySelector('[name="cargo"]');
        const previous = select.value;
        select.innerHTML = options;
        select.value = roles.some(function (role) {
          return role.name === previous;
        })
          ? previous
          : "";
        select.disabled = !roles.length;
      });
    }
    function renderRoleList() {
      if (!roles.length) {
        roleList.innerHTML =
          '<li class="team-empty">Aún no hay cargos. Agrega el primero arriba.</li>';
        renderCargoOptions();
        return;
      }
      roleList.innerHTML = roles
        .map(function (role) {
          const assigned = Number(role.assigned_count || 0);
          const permission = role.admin_permissions
            ? '<span class="team-role-badge admin">Permisos de administrador</span>'
            : '<span class="team-role-badge">Permisos estándar</span>';
          return (
            '<li class="team-role-item" data-role-item data-role-id="' +
            esc(role.id) +
            '">' +
            '<div class="team-role-summary" data-role-summary>' +
            '<button type="button" class="role-grip" title="Arrastra o usa las flechas del teclado" aria-label="Mover ' +
            esc(role.name) + ' con las flechas arriba y abajo" aria-keyshortcuts="ArrowUp ArrowDown">' +
            '<span aria-hidden="true"></span></button><div class="role-info"><strong>' +
            esc(role.name) +
            '</strong><div class="team-role-meta">' +
            permission +
            "<span>" +
            assigned +
            " asignadas</span></div></div>" +
            '<div class="team-roster-tools">' +
            '<button class="team-action-button" type="button" data-role-edit>Editar</button>' +
            '<button class="team-action-button remove" type="button" data-role-delete ' +
            (assigned ? 'disabled title="Primero cambia el cargo asignado a las personas."' : "") +
            ">Eliminar</button></div></div>" +
            '<form class="team-role-editor" data-role-editor hidden><label>Nombre del cargo<input name="name" maxlength="60" required value="' +
            esc(role.name) +
            '"></label>' +
            '<label class="team-role-check"><input name="admin_permissions" type="checkbox" ' +
            (role.admin_permissions ? "checked" : "") +
            "><span><strong>Permisos de administrador</strong><small>Habilita la administración de cargos y opciones administrativas.</small></span></label>" +
            '<div class="team-role-editor-actions"><button class="primary" type="submit">Guardar cambios</button><button class="team-action-button" type="button" data-role-cancel>Cancelar</button></div></form></li>'
          );
        })
        .join("");
      renderCargoOptions();
    }
    async function loadRoles() {
      if (!client) {
        notice(rolesNotice, "Supabase no está disponible.", true);
        return;
      }
      try {
        const response = await invoke(client, { action: "list_roles" });
        roles = response.roles || [];
      } catch (edgeError) {
        const result = await client
          .from("hub_job_roles")
          .select("id,role_key,name,admin_permissions,can_manage_team")
          .order("name", { ascending: true });
        if (result.error) {
          roleList.innerHTML =
            '<li class="team-empty">No se pudo cargar el catálogo. Ejecuta supabase/job-roles.sql en Supabase.</li>';
          notice(
            rolesNotice,
            "Primero ejecuta supabase/job-roles.sql y despliega la versión actualizada de invite-team-member.",
            true,
          );
          return;
        }
        roles = (result.data || []).map(function (role) {
          return Object.assign({ assigned_count: 0 }, role);
        });
      }
      const { data } = await client.from("hub_job_roles").select("id,sort_order");
      const order = new Map((data || []).map(r => [r.id, r.sort_order]));
      roles.sort((a, b) => (order.get(a.id) ?? Infinity) - (order.get(b.id) ?? Infinity));
      renderRoleList();
    }
    async function loadPermissions() {
      if (!client) return;
      let serverPermissions = {};
      try {
        serverPermissions = await invoke(client, { action: "permissions" });
      } catch (error) {
        console.warn("No se pudieron consultar los permisos del equipo:", error);
      }
      let appRole = "";
      try {
        const auth = await client.auth.getUser();
        appRole = String(auth.data?.user?.app_metadata?.hub_role || "")
          .trim()
          .toLowerCase();
      } catch (error) {}
      const workerPreview = window.HubAccessPreview?.isWorkerView() === true;
      if (workerPreview) showArchived = false;
      const roleDefinition = roles.find(function (role) {
        return String(role.role_key || "").toLowerCase() === appRole;
      });
      canManageRoles =
        !workerPreview &&
        (serverPermissions.canManageRoles === true ||
          (roleDefinition
            ? roleDefinition.admin_permissions
            : ["admin", "administrador"].includes(appRole)));
      canManageTeam = !workerPreview && canManageRoles;
      canInvite = !workerPreview && canManageRoles;
      invitePanel.classList.toggle("hidden", !canInvite);
      manualPanel.classList.toggle("hidden", !canManageTeam);
      rolesPanel.classList.toggle("hidden", !canManageRoles);
      const teamPage = host.querySelector(".team-page");
      if (teamPage) teamPage.classList.toggle("worker-view", !canInvite && !canManageTeam);
      archiveToggle.hidden = !canManageTeam;
    }

    function accessBadge(person, statuses, expired) {
      if (!person.user_id) return '<span class="team-access-badge no-access">Sin acceso</span>';
      if (!canManageTeam) return '<span class="team-access-badge no-access">Con cuenta</span>';
      const pending = statuses.get(person.user_id);
      if (pending === true && expired && !showArchived)
        return `<div class="team-roster-tools"><span class="team-access-badge pending">Invitación vencida</span>
          <button type="button" class="team-action-button remove" data-member-action="resend_invite"
            data-profile-id="${esc(person.id)}" data-email="${esc(person.email)}" data-expires="${expired}"
            title="Reenviar invitación" aria-label="Reenviar invitación a ${esc(person.display_name)}">${HubUI.icon("arrow-clockwise")}</button></div>`;
      if (pending === true)
        return '<span class="team-access-badge pending" title="Invitación enviada. Aún no ha creado su contraseña.">Pendiente</span>';
      if (pending === false)
        return '<span class="team-access-badge has-access">Acceso a la plataforma</span>';
      return '<span class="team-access-badge no-access" title="No se pudo consultar el estado de la invitación.">Sin verificar</span>';
    }

    let sortBy = saved.sortBy || "cargo", direction = saved.direction || 1;
    host.snapshot = () => ({ query: input.value, sortBy, direction, showArchived });
    const collator = new Intl.Collator("es", { sensitivity: "base", numeric: true });
    function sortRoster() {
      const body = roster.querySelector("tbody");
      if (!body) return;
      const ranks = new Map(roles.map((r, i) => [r.name.toLowerCase(), i]));
      const rank = row => ranks.get(row.dataset.cargo.toLowerCase()) ?? ranks.size;
      const byName = (a, b) => collator.compare(a.dataset.name, b.dataset.name);
      const rows = [...body.rows].sort((a, b) => {
        const diff = sortBy === "cargo" ? rank(a) - rank(b)
          : sortBy === "access" ? Number(a.dataset.access) - Number(b.dataset.access)
          : byName(a, b);
        return direction * diff || byName(a, b);
      });
      body.append(...rows);
      for (const button of roster.querySelectorAll("[data-team-sort]")) {
        const active = button.dataset.teamSort === sortBy;
        const th = button.closest("th");
        if (active) th.setAttribute("aria-sort", direction === 1 ? "ascending" : "descending");
        else th.removeAttribute("aria-sort");
        button.querySelector("span").textContent = active ? (direction === 1 ? "↑" : "↓") : "↕";
      }
    }
    function sortHeader(key, label) {
      return `<th scope="col"><button type="button" data-team-sort="${key}">${label} <span aria-hidden="true"></span></button></th>`;
    }
    let rosterRequest = 0, expiryTimer;
    async function loadRoster() {
      const request = ++rosterRequest;
      clearTimeout(expiryTimer);
      if (!client) {
        roster.innerHTML = '<div class="team-empty">No se pudo conectar con Supabase.</div>';
        return;
      }
      const directory = columns => client
        .from("hub_user_profiles")
        .select(columns)
        .eq("active", !showArchived)
        .order("display_name", { ascending: true });
      const columns = "id,user_id,display_name,email,cargo,active,archived_at";
      let result = await directory(columns + ",avatar_jpeg");
      if (result.error?.message?.includes("avatar_jpeg")) result = await directory(columns);
      if (result.error) {
        roster.innerHTML =
          '<div class="team-empty">No se pudo cargar el equipo. Ejecuta supabase/team-directory-management.sql en Supabase.</div>';
        count.textContent = "";
        return;
      }
      const rows = result.data || [];
      count.textContent = rows.length + (showArchived ? " archivados" : " integrantes");
      title.textContent = showArchived ? "Personas archivadas" : "Integrantes registrados";
      archiveToggle.textContent = showArchived ? "Ver integrantes activos" : "Ver archivados";
      if (!rows.length) {
        roster.innerHTML =
          '<div class="team-empty">' +
          (showArchived ? "No hay personas archivadas." : "Aún no hay integrantes registrados.") +
          "</div>";
        return;
      }
      const statuses = new Map();
      if (canManageTeam) {
        const { data, error } = await client.rpc("hub_invitation_status");
        if (!error && canManageTeam) {
          for (const row of data || []) statuses.set(row.member_id, row.pending);
        }
      }
      const expired = new Map();
      let refreshIn = Infinity;
      if (canManageTeam && !showArchived) {
        const ids = rows.filter(p => statuses.get(p.user_id) === true).map(p => p.user_id);
        try {
          for (let i = 0; i < ids.length; i += 50) {
            const result = await invoke(client, { action: "invitation_expiry", member_ids: ids.slice(i, i + 50) });
            for (const entry of result.invitations || []) {
              const delay = entry.expires - result.now;
              if (delay <= 0) expired.set(entry.member_id, entry.expires);
              else refreshIn = Math.min(refreshIn, delay);
            }
          }
        } catch {
          if (request === rosterRequest) notice(rosterNotice, "No se pudo verificar el vencimiento de las invitaciones.", true);
        }
      }
      if (request !== rosterRequest || !roster.isConnected) return;
      if (Number.isFinite(refreshIn)) expiryTimer = setTimeout(() => {
        if (roster.isConnected && request === rosterRequest) loadRoster();
      }, refreshIn + 1000);
      const actionsHead = canManageTeam ? "<th>Acciones</th>" : "";
      const body = rows
        .map(function (person) {
          const name = person.display_name || "Sin nombre";
          const hasAccount = !!person.user_id;
          const pending = statuses.get(person.user_id);
          const access = !hasAccount ? 3 : !canManageTeam || pending === false ? 0 :
            expired.has(person.user_id) ? 2 : pending ? 1 : 4;
          const action = canManageTeam
            ? '<td><div class="team-roster-tools"><button class="team-action-button ' +
              (showArchived ? "restore" : "remove") +
              '" type="button" data-member-action="' +
              (showArchived ? "restore_person" : "archive_person") +
              '" data-profile-id="' +
              esc(person.id) +
              '" data-name="' +
              esc(name) +
              '">' +
              (showArchived ? "Restaurar" : "Quitar") +
              "</button>" +
              (showArchived && !person.active
                ? `<button type="button" class="team-action-button remove" data-member-action="delete_profile"
                     data-profile-id="${esc(person.id)}" data-archive="${esc(person.archived_at)}"
                     data-account="${hasAccount}" data-name="${esc(name)}" data-email="${esc(person.email)}"
                     aria-label="Eliminar perfil de ${esc(name)}">Eliminar</button>`
                : "") +
              "</div></td>"
            : "";
          return (
            `<tr data-name="${esc(name)}" data-cargo="${esc(person.cargo)}" data-access="${access}"><td><div class="team-person"><span class="team-avatar">` +
            (person.avatar_jpeg?.startsWith("data:image/jpeg;base64,/9j/")
              ? '<img alt="" src="' + esc(person.avatar_jpeg) + '">'
              : esc(initials(name))) +
            '</span><span class="team-name">' +
            esc(name) +
            "</span></div></td>" +
            '<td class="team-email">' +
            esc(hasAccount ? person.email || "Correo pendiente" : "Sin cuenta de acceso") +
            "</td>" +
            '<td><span class="team-cargo">' +
            esc(person.cargo || "Por definir") +
            "</span></td>" +
            "<td>" + accessBadge(person, statuses, expired.get(person.user_id)) + "</td>" +
            action +
            "</tr>"
          );
        })
        .join("");
      roster.innerHTML =
        '<div class="team-table-wrap"><table class="team-table"><thead><tr>' +
        sortHeader("name", "Integrante") + "<th>Correo</th>" +
        sortHeader("cargo", "Cargo") + sortHeader("access", "Acceso") +
        actionsHead +
        "</tr></thead><tbody>" +
        body +
        "</tbody></table></div>";
      sortRoster();
      searchRoster();
      host.lastUpdated?.();
    }

    createRoleForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (!canManageRoles) {
        notice(rolesNotice, "Solo administración puede crear cargos.", true);
        return;
      }
      const data = new FormData(createRoleForm);
      const name = String(data.get("name") || "").trim();
      const adminPermissions = data.get("admin_permissions") === "on";
      const button = createRoleForm.querySelector('button[type="submit"]');
      if (!name) return;
      button.disabled = true;
      notice(rolesNotice, "Creando cargo…", false);
      try {
        await invoke(client, {
          action: "create_role",
          name: name,
          admin_permissions: adminPermissions,
        });
        createRoleForm.reset();
        notice(rolesNotice, "Cargo creado.", false);
        await loadRoles();
        await loadPermissions();
      } catch (error) {
        notice(rolesNotice, error.message || "No se pudo crear el cargo.", true);
      } finally {
        button.disabled = false;
      }
    });

    let ordering = false, drag = null;
    function canMove() {
      if (ordering || !canManageRoles || drag) return false;
      if (roleList.querySelector("[data-role-editor]:not([hidden])")) {
        notice(rolesNotice, "Guarda o cancela la edición antes de ordenar.", true);
        return false;
      }
      return true;
    }
    async function moveRole(from, to) {
      if (!canMove() || from === to || !roles[from] || !roles[to]) return;
      const next = roles.slice();
      next.splice(to, 0, ...next.splice(from, 1));
      ordering = true;
      roleList.setAttribute("aria-busy", "true");
      notice(rolesNotice, "Guardando orden…", false);
      try {
        const { error } = await client.rpc("hub_order_roles", { role_ids: next.map(r => r.id) });
        if (error) throw error;
        roles = next;
        renderRoleList();
        roleList.children[to].querySelector(".role-grip").focus({ preventScroll: true });
        if (sortBy === "cargo") sortRoster();
        notice(rolesNotice, "Orden guardado.", false);
        window.dispatchEvent(new CustomEvent("hub-catalog-change", { detail: roles }));
      } catch (error) {
        renderRoleList();
        notice(rolesNotice, error.code === "PGRST202" ? "Falta aplicar supabase/hub-role-order.sql." :
          error.message || "No se pudo guardar el orden.", true);
      } finally {
        ordering = false;
        roleList.removeAttribute("aria-busy");
      }
    }
    function updateDrag(y) {
      const { item, offset, others } = drag;
      const center = y - offset + item.offsetHeight / 2;
      const before = others.find(row => {
        const rect = row.getBoundingClientRect();
        return center < rect.top + rect.height / 2;
      });
      if (item.nextElementSibling !== (before || null)) roleList.insertBefore(item, before || null);
      item.style.transform = "";
      item.style.transform = "translateY(" + (y - offset - item.getBoundingClientRect().top) + "px)";
    }
    roleList.addEventListener("pointerdown", event => {
      const grip = event.target.closest(".role-grip");
      if (!grip || !event.isPrimary || event.button !== 0 || !canMove()) return;
      const item = grip.closest("[data-role-item]");
      const rows = [...roleList.children];
      roleList.setPointerCapture(event.pointerId);
      drag = { item, id: event.pointerId, from: rows.indexOf(item),
        offset: event.clientY - item.getBoundingClientRect().top, others: rows.filter(r => r !== item) };
      item.classList.add("is-moving");
    });
    roleList.addEventListener("pointermove", event => {
      if (drag && drag.id === event.pointerId) updateDrag(event.clientY);
    });
    function finishDrag(event) {
      if (!drag || (event.pointerId != null && drag.id !== event.pointerId)) return;
      const { item, from, id } = drag;
      drag = null;
      if (roleList.hasPointerCapture(id)) roleList.releasePointerCapture(id);
      item.classList.remove("is-moving");
      item.style.transform = "";
      if (event.type !== "pointerup" || !canManageRoles) return renderRoleList();
      moveRole(from, [...roleList.children].indexOf(item));
    }
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
      roleList.addEventListener(type, finishDrag);
    roleList.addEventListener("keydown", event => {
      if (event.key === "Escape" && drag) return finishDrag(event);
      if (!event.target.closest(".role-grip") || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const from = [...roleList.children].indexOf(event.target.closest("[data-role-item]"));
      moveRole(from, from + (event.key === "ArrowUp" ? -1 : 1));
    });
    roleList.addEventListener("click", async function (event) {
      if (ordering || drag || !canManageRoles) return event.preventDefault();
      const button = event.target.closest("button");
      if (!button || button.matches(".role-grip")) return;
      const item = button.closest("[data-role-item]");
      if (!item) return;
      const editor = item.querySelector("[data-role-editor]");
      const summary = item.querySelector("[data-role-summary]");
      if (button.hasAttribute("data-role-edit")) {
        summary.hidden = true;
        editor.hidden = false;
        editor.querySelector('[name="name"]').focus();
        return;
      }
      if (button.hasAttribute("data-role-cancel")) {
        if (editor.dataset.draft && !confirm("¿Descartar los cambios del cargo?")) return;
        editor.reset();
        editor.hidden = true;
        summary.hidden = false;
        return;
      }
      if (button.hasAttribute("data-role-delete")) {
        const role = roles.find(function (entry) {
          return entry.id === item.dataset.roleId;
        });
        if (!role || button.disabled) return;
        if (
          !window.confirm("¿Eliminar el cargo " + role.name + "? Esta acción no se puede deshacer.")
        )
          return;
        button.disabled = true;
        notice(rolesNotice, "Eliminando cargo…", false);
        try {
          await invoke(client, { action: "delete_role", role_id: role.id });
          notice(rolesNotice, "Cargo eliminado.", false);
          await loadRoles();
        } catch (error) {
          notice(rolesNotice, error.message || "No se pudo eliminar el cargo.", true);
          button.disabled = false;
        }
      }
    });
    roleList.addEventListener("submit", async function (event) {
      const form = event.target.closest("[data-role-editor]");
      if (!form) return;
      event.preventDefault();
      const item = form.closest("[data-role-item]");
      const role = roles.find(function (entry) {
        return entry.id === item.dataset.roleId;
      });
      if (!role) return;
      const data = new FormData(form);
      const name = String(data.get("name") || "").trim();
      const adminPermissions = data.get("admin_permissions") === "on";
      const button = form.querySelector('button[type="submit"]');
      button.disabled = true;
      notice(rolesNotice, "Guardando cargo…", false);
      try {
        await invoke(client, {
          action: "update_role",
          role_id: role.id,
          name: name,
          admin_permissions: adminPermissions,
        });
        notice(rolesNotice, "Cargo actualizado.", false);
        await loadRoles();
        await loadPermissions();
        await loadRoster();
        window.dispatchEvent(new CustomEvent("hub-catalog-change", { detail: roles }));
      } catch (error) {
        const message = error.message === "No se pudo guardar el cargo."
          ? "No se pudo guardar el cargo. Verifica que se aplicó hub-role-order.sql y que el nombre no está en uso."
          : error.message || "No se pudo guardar el cargo.";
        notice(rolesNotice, message, true);
        button.disabled = false;
      }
    });

    inviteForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (!client) {
        notice(inviteNotice, "Supabase no está disponible.", true);
        return;
      }
      const data = new FormData(inviteForm);
      const payload = {
        display_name: String(data.get("display_name") || "").trim(),
        email: String(data.get("email") || "").trim(),
        cargo: String(data.get("cargo") || "").trim(),
      };
      const button = inviteForm.querySelector('button[type="submit"]');
      if (!payload.display_name || !payload.email || !payload.cargo) return;
      button.disabled = true;
      notice(inviteNotice, "Enviando invitación…", false);
      try {
        await invoke(client, payload);
        notice(inviteNotice, "Invitación enviada a " + payload.email + ".", false);
        inviteForm.reset();
        renderCargoOptions();
        await loadRoster();
      } catch (error) {
        notice(inviteNotice, error.message || "No se pudo enviar la invitación.", true);
        console.error("Error invitando integrante:", error);
      } finally {
        button.disabled = false;
      }
    });

    manualForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (!client || !canManageTeam) {
        notice(manualNotice, "Tu cuenta no tiene permiso para agregar personas al equipo.", true);
        return;
      }
      const data = new FormData(manualForm);
      const payload = {
        action: "create_person",
        display_name: String(data.get("display_name") || "").trim(),
        cargo: String(data.get("cargo") || "").trim(),
      };
      const button = manualForm.querySelector('button[type="submit"]');
      if (!payload.display_name || !payload.cargo) return;
      button.disabled = true;
      notice(manualNotice, "Agregando persona…", false);
      try {
        await invoke(client, payload);
        notice(
          manualNotice,
          payload.display_name + " se agregó sin acceso a la plataforma.",
          false,
        );
        manualForm.reset();
        renderCargoOptions();
        await loadRoster();
        await loadRoles();
      } catch (error) {
        notice(manualNotice, error.message || "No se pudo agregar la persona.", true);
        console.error("Error agregando persona al equipo:", error);
      } finally {
        button.disabled = false;
      }
    });

    function confirmDeletion(button) {
      const dialog = document.createElement("dialog");
      dialog.className = "part-editor";
      dialog.setAttribute("aria-labelledby", "deleteProfileTitle");
      const { name, email, account } = button.dataset;
      dialog.innerHTML = `<form method="dialog">
        <h2 id="deleteProfileTitle">¿Seguro que quieres eliminar el perfil definitivamente?</h2>
        <p><strong>${esc(name)}</strong> ${email ? "(" + esc(email) + ")" : ""}</p>
        <p>El perfil se eliminará del equipo y no podrás restaurarlo.</p>
        ${account === "true" ? "<p>La cuenta o invitación seguirá vigente. Al entrar en Configuración se puede crear un perfil nuevo.</p>" : ""}
        <footer><button type="submit" value="cancel" autofocus>Cancelar</button>
        <button type="submit" value="delete" class="team-action-button remove">Eliminar definitivamente</button></footer>
      </form>`;
      document.body.append(dialog);
      return new Promise(resolve => {
        dialog.onclose = () => {
          dialog.remove();
          resolve(dialog.returnValue === "delete");
        };
        dialog.showModal();
      });
    }
    archiveToggle.addEventListener("click", async function () {
      showArchived = !showArchived;
      notice(rosterNotice, "", false);
      await loadRoster();
    });
    roster.addEventListener("click", async function (event) {
      const header = event.target.closest("[data-team-sort]");
      if (header) {
        direction = sortBy === header.dataset.teamSort ? -direction : 1;
        sortBy = header.dataset.teamSort;
        sortRoster();
        return;
      }
      const button = event.target.closest("[data-member-action]");
      if (!button || !canManageTeam) return;
      const action = button.dataset.memberAction;
      const name = button.dataset.name || "esta persona";
      if (action === "resend_invite") {
        if (showArchived || !window.confirm("¿Reenviar la invitación a " + button.dataset.email + "?")) return;
        button.disabled = true;
        notice(rosterNotice, "Reenviando invitación…", false);
        try {
          const result = await invoke(client, { action, profile_id: button.dataset.profileId,
            expires: Number(button.dataset.expires) });
          if (!result.sent) throw new Error("No se confirmó el reenvío.");
          notice(rosterNotice, "Invitación reenviada a " + button.dataset.email + ".", false);
          await loadRoster();
        } catch (error) {
          notice(rosterNotice, error.message || "No se pudo reenviar la invitación.", true);
          button.disabled = false;
        }
        return;
      }
      if (action === "delete_profile") {
        if (!showArchived || !await confirmDeletion(button)) return;
        if (!canManageTeam || !showArchived || !button.isConnected) return;
        const controls = button.closest("td").querySelectorAll("button");
        controls.forEach(control => control.disabled = true);
        notice(rosterNotice, "Eliminando perfil…", false);
        try {
          const { error } = await client.rpc("hub_delete_archived_profile", {
            profile_id: button.dataset.profileId,
            expected_archive: button.dataset.archive || null,
          });
          if (error) throw error;
        } catch (error) {
          controls.forEach(control => control.disabled = false);
          notice(rosterNotice, error.code === "PGRST202"
            ? "Falta aplicar supabase/hub-delete-archived-profile.sql."
            : error.message || "No se pudo eliminar el perfil.", true);
          return;
        }
        notice(rosterNotice, "Perfil eliminado definitivamente.", false);
        await loadRoster();
        return;
      }
      if (
        action === "archive_person" &&
        !window.confirm(
          "¿Quitar a " +
            name +
            " de la lista de trabajo? Podrás restaurarla después. Esto no elimina ni bloquea su cuenta de acceso.",
        )
      )
        return;
      button.disabled = true;
      notice(
        rosterNotice,
        action === "archive_person" ? "Quitando de la lista…" : "Restaurando persona…",
        false,
      );
      try {
        await invoke(client, { action: action, profile_id: button.dataset.profileId });
        notice(
          rosterNotice,
          action === "archive_person"
            ? "La persona se quitó de la lista."
            : "La persona se restauró en la lista.",
          false,
        );
        await loadRoster();
        await loadRoles();
      } catch (error) {
        notice(rosterNotice, error.message || "No se pudo actualizar la lista.", true);
        button.disabled = false;
        console.error("Error actualizando la lista del equipo:", error);
      }
    });

    activePreviewRefresh = async function () {
      if (!host.querySelector("#teamRolesPanel")) return;
      if (window.HubAccessPreview?.isWorkerView()) showArchived = false;
      await loadPermissions();
      await loadRoster();
    };
    await loadRoles();
    await loadPermissions();
    await loadRoster();
  }
  window.HubTeam = {
    render,
    destroy() {
      activePreviewRefresh = null;
    },
  };
})();
