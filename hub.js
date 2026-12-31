(function () {
  const KEY = "hub-recsa-demo-user";
  const AUTH_MODE_KEY = "hub-recsa-auth-mode";
  const REMEMBER_KEY = "hub-recsa-remember-session";
  const PREVIEW_KEY = "hub-recsa-access-preview";
  const SIDEBAR_KEY = "hub-recsa-sidebar-collapsed";
  const screens = {
    login: document.getElementById("loginScreen"),
    hub: document.getElementById("hubScreen"),
    invite: document.getElementById("inviteSetupScreen"),
  };
  const details = {
    contacts: {
      title: "Contactos y empresas",
      subtitle: "Personas y empresas relacionadas con el trabajo del equipo.",
    },
    home: { title: "Inicio", subtitle: "Resumen del taller" },
    projects: { title: "Proyectos", subtitle: "Organiza el trabajo del taller por etapa." },
    calendar: {
      title: "Calendario / Gantt",
      subtitle: "Planifica las fechas de cada proyecto y sus etapas.",
    },
    users: { title: "Equipo de trabajo", subtitle: "Integrantes y organización del equipo." },
    materials: {
      title: "Materiales",
      subtitle: "Consulta las listas de compra y marca los materiales adquiridos.",
    },
    config: { title: "Configuración", subtitle: "Tu perfil y los datos de acceso a Hub Recsa." },
  };
  let userName = "Administrador";
  let workerPreview = false,
    previewEligible = false,
    currentHubView = "home";
  let profileCargoPermission = false;
  const viewPreview = document.getElementById("hubViewPreview");
  const viewToggle = document.getElementById("hubViewToggle");
  let workshop = false;
  let signedInUser;
  const dock = document.createElement("nav");
  dock.className = "mobile-dock";
  dock.setAttribute("aria-label","Accesos rápidos");
  for (const [key,name,icon] of [["home","Inicio","house-door"],["projects","Proyectos","columns-gap"],
    ["calendar","Fechas","calendar3"],["materials","Compras","cart3"]]) {
    dock.insertAdjacentHTML("beforeend",`<button type="button" data-shortcut="${key}">${HubUI.icon(icon)}${name}</button>`);
  }
  dock.onclick = e => {
    const key = e.target.closest("[data-shortcut]")?.dataset.shortcut;
    if (key) navigate(key);
  };
  screens.hub.querySelector(".hub-shell").append(dock);
  const sessions = new Map();
  let activePage = null;
  function roleKey() {
    return viewToggle.value || signedInUser?.app_metadata?.hub_role || "general";
  }
  function workspace() {
    const key = signedInUser?.id + "." + roleKey();
    if (!sessions.has(key)) {
      const settings = { pinned: [], recent: [], compact: false, contrast: false, dark:false, large:false, dense:false, changed:0 };
      let pages = new Map();
      try {
        const local = JSON.parse(localStorage.getItem("recsa.workspace." + key) || "{}");
        const cloud = signedInUser?.user_metadata?.["recsa_view_" + roleKey()];
        const saved = cloud?.changed > (local.changed || 0) ? cloud : local;
        settings.changed = Number(saved.changed) || 0;
        settings.boardOrder = {};
        for (const {id} of HubUI.stages) {
          const order = saved.boardOrder?.[id];
          if (Array.isArray(order)) settings.boardOrder[id] = order.filter(value => typeof value === "string");
        }
        for (const field of ["dark","large","dense"]) settings[field] = saved[field] === true;
        pages = new Map(JSON.parse(localStorage.getItem("recsa.pages." + key) || "[]"));
        for (const list of ["pinned","recent"])
          if (Array.isArray(saved[list])) settings[list] = saved[list].filter(id => typeof id === "string");
        settings.compact = saved.compact === true;
        settings.contrast = saved.contrast === true;
      } catch {}
      sessions.set(key, { key, pages, settings, role: roleKey() });
    }
    return sessions.get(key);
  }
  HubUI.preferences = () => workspace().settings;
  function paintSettings(settings) {
    for (const [key,css] of Object.entries({contrast:"high-contrast",dark:"night",large:"large-type",dense:"dense"}))
      document.body.classList.toggle(css, !!settings[key]);
  }
  function syncPreferences(space) {
    const user = signedInUser;
    const auth = window.recsaSupabase.auth;
    if (!auth.updateUser || !user) return;
    clearTimeout(space.timer);
    space.timer = setTimeout(async () => {
      if (signedInUser !== user) return;
      if (space.saving) return;
      space.saving = true;
      const snapshot = {...space.settings};
      const field = "recsa_view_" + space.role;
      try {
        const {error} = await auth.updateUser({data:{[field]:snapshot}});
        if (error) throw error;
        if (signedInUser === user && user.user_metadata) user.user_metadata[field] = snapshot;
      } catch {
        if (signedInUser === user) HubUI.notify("Preferencias guardadas solo en este equipo. Revisa la conexión.",true);
      } finally {
        space.saving = false;
        if (signedInUser === user && snapshot.changed !== space.settings.changed) syncPreferences(space);
      }
    },600);
  }
  HubUI.setPreferences = changes => {
    const space = workspace();
    if (Object.keys(changes).every(k => JSON.stringify(space.settings[k]) === JSON.stringify(changes[k]))) return;
    const settings = Object.assign(space.settings, changes, {changed:Date.now()});
    paintSettings(settings);
    syncPreferences(space);
    try {
      localStorage.setItem("recsa.workspace." + space.key, JSON.stringify(settings));
    } catch { HubUI.notify("No se pudieron guardar las preferencias en este navegador.", true); }
  };
  HubUI.trackProject = id => {
    const recent = HubUI.preferences().recent.filter(item => item !== id);
    HubUI.setPreferences({ recent: [id, ...recent].slice(0, 8) });
  };
  window.addEventListener("pagehide", () => capturePage(false));
  function capturePage(leaving = true) {
    if (!activePage) return;
    const { content, state } = activePage;
    state.top = main.scrollTop;
    state.left = main.scrollLeft;
    const inner = content.querySelector(".gantt-scroll,.kanban-board,.project-grid-scroll,.month-scroll");
    state.scroll = inner && [inner.scrollLeft, inner.scrollTop];
    state.filters = content.snapshot?.() || {};
    const { space } = activePage;
    try { localStorage.setItem("recsa.pages." + space.key, JSON.stringify([...space.pages])); } catch {}
    if (leaving) activePage = null;
  }
  HubUI.visibleProjects = list => workshop
    ? list.filter(p => p.status && p.status !== "backlog")
    : list;
  window.HubAccessPreview = {
    readOnly: () => workshop,
    isWorkerView: function () {
      return workerPreview;
    },
  };
  window.addEventListener("hub-catalog-change", event => {
    if (!signedInUser || !previewEligible) return;
    setAccessPreviewUser("supabase", signedInUser, event.detail);
    document.querySelector(".portal-user .user-role").textContent = roleLabel(signedInUser.app_metadata?.hub_role);
  });
  function updateAccessPreview() {
    if (!viewPreview || !viewToggle) return;
    viewPreview.hidden = !previewEligible;
    const role = viewToggle.value;
    workshop = ["maestro", "ayudante"].includes(role);
    workerPreview = workshop || (previewEligible && role !== "admin");
    document.body.classList.toggle("workshop", workshop);
  }
  let catalog = [];
  async function roleCatalog(client) {
    const query = () => client.from("hub_job_roles").select("role_key,name,admin_permissions");
    let result = await query().order("sort_order", { nullsFirst: false }).order("name");
    if (result.error) result = await query().order("name");
    return result;
  }
  function setAccessPreviewUser(authMode, user, roles = []) {
    catalog = roles;
    const key = String(user?.app_metadata?.hub_role || "").trim().toLowerCase();
    const assigned = roles.find(r => r.role_key === key);
    previewEligible = !!user && !["maestro","ayudante"].includes(key) &&
      (assigned ? !!assigned.admin_permissions : ["admin","administrador"].includes(key));
    viewToggle.replaceChildren(new Option(roles.find(r => r.role_key === "admin")?.name || "Administrador", "admin"));
    for (const r of roles)
      if (!r.admin_permissions && r.role_key !== "admin")
        viewToggle.add(new Option(r.name, r.role_key));
    for (const [id,name] of [["maestro","Maestro"],["ayudante","Ayudante"]])
      if (![...viewToggle.options].some(o => o.value === id)) viewToggle.add(new Option(name,id));
    viewToggle.value = previewEligible ? sessionStorage.getItem(PREVIEW_KEY) || "admin" : key;
    if (previewEligible && !viewToggle.value) viewToggle.value = "admin";
    if (!user) sessionStorage.removeItem(PREVIEW_KEY);
    updateAccessPreview();
  }
  function updateProfilePreviewControls() {
    const cargoSelect = document.getElementById("profileCargo");
    const help = document.getElementById("profileCargoHelp");
    if (!cargoSelect) return;
    profileCanEditCargo = profileCargoPermission && !workerPreview;
    cargoSelect.disabled = !profileCanEditCargo;
    if (help) {
      help.textContent = previewEligible && workerPreview
        ? "Vista simulada. Tus permisos reales de administrador no cambian."
        : profileCanEditCargo
          ? "Selecciona un cargo del catálogo. Administración puede mantener los cargos en Equipo de trabajo."
          : "Solo administración puede modificar el cargo.";
    }
  }
  if (viewToggle)
    viewToggle.addEventListener("change", function () {
      if (!previewEligible) return;
      if (!canLeave()) {
        viewToggle.value = activePage?.space.role || "admin";
        return;
      }
      try {
        sessionStorage.setItem(PREVIEW_KEY, viewToggle.value);
      } catch (e) {}
      updateAccessPreview();
      window.dispatchEvent(new Event("hub-access-view-change"));
      if (signedInUser) HubNotices.start(signedInUser);
      renderHubPage(currentHubView);
    });
  const hubShell = document.querySelector(".hub-shell");
  const sidebarToggle = document.getElementById("hubSidebarToggle");
  let sidebarCollapsed = false;
  function setSidebarCollapsed(collapsed) {
    sidebarCollapsed = !!collapsed;
    if (hubShell) hubShell.classList.toggle("sidebar-collapsed", sidebarCollapsed);
    if (sidebarToggle) {
      sidebarToggle.setAttribute("aria-expanded", String(!sidebarCollapsed));
      sidebarToggle.setAttribute(
        "aria-label",
        sidebarCollapsed ? "Expandir navegación" : "Contraer navegación",
      );
      sidebarToggle.title = sidebarCollapsed ? "Expandir navegación" : "Contraer navegación";

      const label = sidebarToggle.querySelector(".sidebar-collapse-label");

      if (label)
        label.textContent = sidebarCollapsed ? "Expandir navegación" : "Contraer navegación";
    }
  }
  try {
    sidebarCollapsed = localStorage.getItem(SIDEBAR_KEY) === "1";
  } catch (e) {}
  setSidebarCollapsed(sidebarCollapsed);
  if (sidebarToggle)
    sidebarToggle.addEventListener("click", function () {
      setSidebarCollapsed(!sidebarCollapsed);
      try {
        localStorage.setItem(SIDEBAR_KEY, sidebarCollapsed ? "1" : "0");
      } catch (e) {}
    });
  function show(screen) {
    Object.keys(screens).forEach(function (k) {
      screens[k].classList.toggle("hidden", k !== screen);
    });
  }
  function initials(name) {
    return (
      String(name || "A")
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map(function (x) {
          return x.charAt(0);
        })
        .join("")
        .toUpperCase() || "A"
    );
  }
  async function enterAuthenticatedUser(name, remember, user) {
    userName = (name || "Usuario").trim() || "Usuario";
    try {
      sessionStorage.setItem(KEY, userName);
      sessionStorage.setItem(AUTH_MODE_KEY, "supabase");
      if (remember) {
        localStorage.setItem(REMEMBER_KEY, "1");
        localStorage.setItem(KEY, userName);
        localStorage.setItem(AUTH_MODE_KEY, "supabase");
      } else {
        localStorage.removeItem(REMEMBER_KEY);
        localStorage.removeItem(KEY);
        localStorage.removeItem(AUTH_MODE_KEY);
      }
    } catch (e) {}
    document.getElementById("hubName").textContent = userName;
    document.getElementById("hubAvatar").textContent = initials(userName);
    const roleNode = document.querySelector(".portal-user .user-role");
    roleNode.textContent = "Cuenta registrada";
    const { data: roles } = await roleCatalog(window.recsaSupabase);
    setAccessPreviewUser("supabase", user, roles || []);
    roleNode.textContent = roleLabel(user?.app_metadata?.hub_role);
    signedInUser = user;
    avatar = null;
    fetchPhoto(user.id);
    HubNotices.start(user);
    openHub();
  }
  async function logout() {
    if (!canLeave()) return;
    capturePage();
    sessions.clear();
    paintSettings({});
    signedInUser = null;
    HubNotices.stop();
    dispose();
    finder.close();
    showMenu(false);
    document.getElementById("hubPageContent").replaceChildren();
    history.replaceState({}, "", location.pathname);
    let authMode = null;
    try {
      authMode = sessionStorage.getItem(AUTH_MODE_KEY);
      sessionStorage.removeItem(KEY);
      sessionStorage.removeItem(AUTH_MODE_KEY);
      sessionStorage.removeItem(PREVIEW_KEY);
      localStorage.removeItem(REMEMBER_KEY);
      localStorage.removeItem(KEY);
      localStorage.removeItem(AUTH_MODE_KEY);
    } catch (e) {}
    setAccessPreviewUser("logout", null);
    if (authMode === "supabase" && window.recsaSupabase) {
      try {
        await window.recsaSupabase.auth.signOut();
      } catch (err) {
        console.error("No se pudo cerrar la sesión de Supabase.", err);
      }
    }
    document.getElementById("loginForm").reset();
    document.getElementById("loginError").style.display = "none";
    show("login");
  }

  const menu = document.getElementById("menuToggle"),
    nav = document.getElementById("hubNav"),
    shade = document.querySelector(".nav-shade");
  const main = document.querySelector(".hub-main");
  function showMenu(open) {
    hubShell.classList.toggle("nav-open", open);
    shade.hidden = !open;
    menu.setAttribute("aria-expanded", String(open));
    menu.setAttribute("aria-label", open ? "Cerrar navegación" : "Abrir navegación");
    menu.innerHTML = HubUI.icon(open ? "x-lg" : "list");
    main.inert = open;
    if (open) nav.querySelector(".active")?.focus();
  }
  menu.addEventListener("click", () => showMenu(shade.hidden));
  shade.addEventListener("click", () => showMenu(false));
  matchMedia("(max-width:960px)").addEventListener("change", () => showMenu(false));
  const finder = document.querySelector(".finder"),
    finderInput = document.querySelector("#findProject"),
    finderList = document.querySelector("#finderList");
  let found = [],
    lookup = 0;
  let incomplete = false;
  function renderMatches() {
    const query = finderInput.value.trim();
    const results = found.filter(p => query ? HubUI.matches(query,p.name,p.hint) : !p.kind);
    if (query) {
      const normalized = HubUI.normalize(query);
      const rank = p => HubUI.normalize(p.name).includes(normalized) ? 0 : 1;
      results.sort((a,b) => rank(a)-rank(b));
    }
    const esc = HubUI.escape;
    finderList.innerHTML = results.slice(0,80).map(p =>
      `<button type="button" data-id="${esc(p.id)}" data-hit="${p.index}">
        ${HubUI.icon(p.icon || "folder2-open")}
        <span><strong>${esc(p.name)}</strong><small>${esc([p.kind || "Proyecto",p.hint].filter(Boolean).join(" · "))}</small></span>
        ${HubUI.icon("chevron-right")}</button>`).join("") ||
      "<p>No hay coincidencias. Prueba con otra palabra.</p>";
    if (results.length > 80) finderList.insertAdjacentHTML("beforeend","<p>Mostrando 80 resultados. Escribe más para acotar.</p>");
    if (incomplete) finderList.insertAdjacentHTML("beforeend","<p>Algunas categorías no están disponibles.</p>");
  }
  async function relatedResults(projects) {
    const client = window.recsaSupabase;
    const byId = new Map(projects.map(p => [p.id,p.name]));
    const ids = [...byId.keys()];
    const tasks = [
      HubUI.fetchRows(batch => client.from("hub_project_material_items").select("id,project_id,name")
        .in("project_id",batch).order("id"),ids),
      HubUI.fetchRows(batch => {
        const q = client.from("hub_project_files").select("id,project_id,original_name,category,category_label,storage_path")
          .in("project_id",batch);
        return (workshop ? q.in("category",["plano","otro"]) : q).order("id");
      },ids),
    ];
    if (!workshop) tasks.push(HubUI.fetchRows(() => client.from("hub_contacts")
      .select("id,name,company_name,email,phone").order("name").order("id")));
    const batches = await Promise.all(tasks.map(task => task.catch(() => ({error:true}))));
    const extras = [];
    for (const m of batches[0].data || []) if (byId.has(m.project_id))
      extras.push({kind:"Material", icon:"boxes", name:m.name, id:m.project_id, hint:byId.get(m.project_id), section:"shopping", target:m.id});
    for (const f of batches[1].data || []) {
      if (!byId.has(f.project_id) || (workshop && HubUI.baseFile(f))) continue;
      extras.push({kind:"Archivo", icon:"paperclip", name:f.original_name, id:f.project_id, hint:byId.get(f.project_id), section:"files", target:f.id});
    }
    if (!workshop) for (const c of batches[2]?.data || [])
      extras.push({kind:"Contacto",icon:"person",name:c.name,id:c.id,hint:[c.company_name,c.email,c.phone].filter(Boolean).join(" · ")});
    return {extras, partial:batches.some(b => b.error)};
  }
  async function searchProjects() {
    if (
      screens.hub.classList.contains("hidden") ||
      document.body.classList.contains("overlay-open") ||
      finder.open
    )
      return;
    showMenu(false);
    finderInput.placeholder = workshop ? "Proyecto, cliente, material o archivo…" : "Proyecto, cliente, contacto, material o archivo…";
    finderInput.value = "";
    found = [];
    finder.showModal();
    finderInput.focus();
    finderList.innerHTML = HubUI.loading("Buscando proyectos…");
    const id = ++lookup;
    try {
      const result = await HubUI.fetchRows(() =>
        window.recsaSupabase
          .from("hub_projects")
          .select("id,name,client_name,address,status")
          .is("archived_at", null)
          .order("name")
          .order("id"),
      );
      if (result.error) throw result.error;
      if (id !== lookup || !finder.open) return;
      const visible = HubUI.visibleProjects(result.data || []);
      found = visible.map((p,index) => ({id:p.id,name:p.name,index,hint:[p.client_name,p.address].filter(Boolean).join(" · ")}));
      incomplete = false;
      renderMatches();
      finderList.insertAdjacentHTML("beforeend",HubUI.loading("Buscando en otras categorías…"));
      const {extras,partial} = await relatedResults(visible);
      if (id !== lookup || !finder.open) return;
      incomplete = partial;
      for (const hit of extras) found.push({...hit,index:found.length});
      renderMatches();
    } catch (error) {
      if (id === lookup)
        finderList.innerHTML =
          '<p role="alert">No se pudo consultar el listado. Revisa la conexión e inténtalo de nuevo.</p>';
    }
  }
  finder.addEventListener("close", () => {
    if (finder.open) return;
    found = [];
    finderList.replaceChildren();
  });
  finderInput.addEventListener("input", renderMatches);
  finderList.addEventListener("click", (e) => {
    const row = e.target.closest("[data-id]");
    if (row) {
      const hit = found[Number(row.dataset.hit)];
      if (!hit) return;
      finder.close();
      if (hit.kind === "Contacto") navigate("contacts", {contact: hit, reset:true});
      else navigate("projects", { projectId: hit.id, section: hit.section, target:hit.target });
    }
  });
  finder.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      finder.close();
      return;
    }
    const hits = [...finderList.querySelectorAll("button")];
    if (e.key === "Enter" && e.target === finderInput) {
      e.preventDefault();
      hits[0]?.click();
    }
    if (["ArrowUp", "ArrowDown"].includes(e.key)) {
      e.preventDefault();
      const i = hits.indexOf(e.target);
      const step = e.key === "ArrowDown" ? 1 : -1;
      (hits[i + step] || finderInput).focus();
    }
  });
  document.getElementById("projectSearchOpen").addEventListener("click", searchProjects);
  document.getElementById("finderClose").onclick = () => finder.close();
  document.querySelector(".portal-user").onclick = () => navigate("config");
  document.getElementById("showPassword").onclick = function () {
    const input = document.getElementById("loginPassword");
    const visible = input.type === "password";
    input.type = visible ? "text" : "password";
    this.innerHTML = HubUI.icon(visible ? "eye-slash" : "eye");
    this.setAttribute("aria-label", visible ? "Ocultar contraseña" : "Mostrar contraseña");
  };
  document.addEventListener("keydown", (event) => {
    if (screens.hub.classList.contains("hidden")) return;
    if (event.key === "Escape" && !shade.hidden) {
      showMenu(false);
      menu.focus();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (!document.querySelector("dialog[open]")) searchProjects();
    }
  });
  function route() {
    const view = location.hash.slice(1).split("/")[0];
    return Object.hasOwn(details, view) ? view : "home";
  }
  function dispose() {
    document.querySelector(".ui-toast")?.remove();
    if (["projects", "calendar"].includes(currentHubView)) window.HubProjects?.destroy();
    if (currentHubView === "materials") window.HubMaterials?.destroy();
    if (currentHubView === "users") window.HubTeam?.destroy?.();
    if (currentHubView === "contacts") window.HubContacts?.destroy?.();
  }
  function openHub() {
    show("hub");
    renderHubPage(route(), linkOptions());
  }
  function linkOptions() {
    const id = location.hash.match(/^#projects\/([a-f0-9-]{36})$/i)?.[1];
    return id ? { projectId: id } : {};
  }
  function pendingChanges() {
    return HubUI.dirty(document.querySelector(".project-detail-dialog,.materials-modal,.project-modal,.contacts-modal,dialog.part-editor[open]")) ||
      !!document.querySelector("#hubPageContent form[data-draft]:not([hidden]),#photoSave:not([hidden])");
  }
  function canLeave() {
    return !pendingChanges() || confirm("Hay cambios sin guardar. ¿Quieres descartarlos y salir?");
  }
  document.addEventListener("input", e => {
    const form = e.target.closest("#profileForm,#passwordForm,.team-form,.team-role-create,.team-role-editor");
    if (form) form.dataset.draft = "true";
  });
  document.addEventListener("reset",e => { delete e.target.dataset.draft; });
  function navigate(view, options = {}) {
    if (!Object.hasOwn(details, view) || screens.hub.classList.contains("hidden")) return;
    if (!canLeave()) return;
    const previous = document.querySelector("[data-active-project],.materials-modal[data-project-id]");
    if (previous) history.replaceState({ projectId:previous.dataset.activeProject || previous.dataset.projectId }, "", location.href);
    if (location.hash !== "#" + view || previous)
      history.pushState({projectId:options.projectId,locate:options.locate,section:options.section,target:options.target}, "", location.pathname + location.search + "#" + view);
    renderHubPage(view, options);
  }
  window.addEventListener("popstate", () => {
    if (screens.hub.classList.contains("hidden")) return;
    if (!canLeave()) {
      history.pushState({}, "", "#" + currentHubView);
      return;
    }
    renderHubPage(route(), {...history.state, ...linkOptions()});
  });
  window.addEventListener("beforeunload", e => {
    if (!pendingChanges()) return;
    e.preventDefault();
    e.returnValue = true;
  });
  HubUI.navigate = navigate;
  function renderHubPage(view, options = {}) {
    capturePage();
    const { pages, settings } = workspace();
    paintSettings(settings);
    if (workshop && view === "contacts") {
      view = "home";
      history.replaceState({}, "", "#home");
    }
    showMenu(false);
    dispose();
    const old = document.getElementById("hubPageContent");
    const content = old.cloneNode(false);
    old.replaceWith(content);
    const sync = document.getElementById("workspaceSync");
    sync.hidden = true;
    content.lastUpdated = () => {
      if (!content.isConnected) return;
      sync.hidden = false;
      sync.classList.remove("paused");
      sync.textContent = "Actualizado · " + new Date().toLocaleTimeString("es-CL",{hour:"2-digit",minute:"2-digit"});
    };
    const channels = new Map();
    content.watchSync = key => status => {
      if (!content.isConnected) return;
      channels.set(key, status);
      const ready = [...channels.values()].every(value => value === "SUBSCRIBED");
      sync.hidden = false;
      sync.classList.toggle("paused", !ready);
      sync.textContent = ready ? "En tiempo real" : "Actualización en pausa · Recarga la página";
    };
    if (options.contact && !workshop) pages.set(view, {filters:{searchText:options.contact.name}});
    else if (!pages.has(view) || options.reset || options.stage || options.filter) pages.set(view, {});
    const state = pages.get(view);
    activePage = { content, state, space:workspace() };
    options = { ...options, role: roleKey(), roleName: roleLabel(roleKey()), saved: state.filters || {} };
    content.restorePosition = () => {
      if (!content.isConnected) return;
      main.scrollTop = state.top || 0;
      main.scrollLeft = state.left || 0;
      const inner = content.querySelector(".gantt-scroll,.kanban-board,.project-grid-scroll,.month-scroll");
      if (inner && state.scroll) [inner.scrollLeft, inner.scrollTop] = state.scroll;
    };
    currentHubView = view;
    main.scrollTop = 0;
    main.scrollLeft = 0;
    const d = details[view];
    document.title = d.title + " · Hub Recsa";
    document.getElementById("hubPageTitle").textContent = d.title;
    document.getElementById("hubPageSub").textContent =
      view === "home"
        ? new Date()
            .toLocaleDateString("es-CL", {
              weekday: "long",
              day: "numeric",
              month: "long",
              year: "numeric",
            })
            .replace(/^./, (s) => s.toUpperCase())
        : workshop && view === "materials" ? "Consulta las listas de compra." : d.subtitle;
    document.querySelectorAll("[data-hub-view]").forEach((b) => {
      const active = b.dataset.hubView === view;
      b.classList.toggle("active", active);
      if (active) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    });
    for (const button of dock.children) {
      if (button.dataset.shortcut === view) button.setAttribute("aria-current","page");
      else button.removeAttribute("aria-current");
    }
    const modules = {
      home: window.HubHome,
      contacts: window.HubContacts,
      users: window.HubTeam,
      materials: window.HubMaterials,
    };
    if (view === "config") {
      renderSettingsProfile();
      content.restorePosition();
      return;
    }
    if (view === "projects" || view === "calendar")
      return window.HubProjects.render(view, content, window.recsaSupabase, options);
    Promise.resolve(modules[view].render(content, window.recsaSupabase, options)).then(content.restorePosition);
  }
  let avatar = null, photoRequest = 0;
  function paintAvatar(node, photo) {
    node.textContent = initials(userName);
    if (!photo?.startsWith("data:image/jpeg;base64,/9j/")) return;
    const image = new Image();
    image.alt = "";
    image.onerror = () => {
      if (node.contains(image)) node.textContent = initials(userName);
    };
    image.src = photo;
    node.replaceChildren(image);
  }
  async function fetchPhoto(id, editor) {
    const request = ++photoRequest;
    const { data, error } = await window.recsaSupabase.from("hub_user_profiles")
      .select("avatar_jpeg").eq("user_id", id).maybeSingle();
    if (request !== photoRequest || signedInUser?.id !== id) return;
    if (!error) {
      avatar = data?.avatar_jpeg || null;
      paintAvatar(document.getElementById("hubAvatar"), avatar);
    }
    if (!editor?.isConnected) return;
    const get = key => editor.querySelector("#photo" + key);
    const input = get("Input"), choose = get("Choose"), remove = get("Remove"),
      save = get("Save"), cancel = get("Cancel"), status = get("Status");
    let draft = avatar;
    function render(message = "", failed = false) {
      paintAvatar(editor.querySelector("#photoPreview"), draft);
      choose.textContent = draft ? "Cambiar foto" : "Subir foto";
      choose.disabled = !!error;
      remove.hidden = !draft || !!error;
      save.hidden = cancel.hidden = draft === avatar;
      save.textContent = draft ? "Guardar foto" : "Confirmar eliminación";
      status.textContent = message;
      status.classList.toggle("failed", failed);
    }
    render(error ? (error.message?.includes("avatar_jpeg")
      ? "Falta habilitar las fotos de perfil en Supabase."
      : "No se pudo cargar la foto. Vuelve a abrir Configuración.") : "", !!error);
    if (error) return;
    const busy = value => {
      for (const button of [choose, remove, save, cancel]) button.disabled = value;
    };
    choose.onclick = () => input.click();
    cancel.onclick = () => { draft = avatar; render(); };
    remove.onclick = () => { draft = null; render(); };
    input.onchange = async () => {
      const file = input.files[0];
      input.value = "";
      if (!file) return;
      if (file.size > 10 * 1024 * 1024 || !["image/png","image/jpeg","image/webp"].includes(file.type))
        return render("Elige una imagen JPG, PNG o WebP de hasta 10 MB.", true);
      busy(true);
      let bitmap;
      try {
        bitmap = await createImageBitmap(file);
        const side = Math.min(bitmap.width, bitmap.height);
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 192;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, 192, 192);
        ctx.drawImage(bitmap, (bitmap.width-side)/2, (bitmap.height-side)/2, side, side, 0, 0, 192, 192);
        const jpeg = canvas.toDataURL("image/jpeg", 0.85);
        draft = jpeg.length <= 65536 ? jpeg : canvas.toDataURL("image/jpeg", 0.65);
        render();
      } catch {
        render("No se pudo leer la imagen. Prueba con otra foto.", true);
      } finally {
        bitmap?.close();
        busy(false);
      }
    };
    save.onclick = async () => {
      busy(true);
      status.textContent = "Guardando…";
      try {
        const result = await window.recsaSupabase.from("hub_user_profiles")
          .update({ avatar_jpeg: draft }).eq("user_id", id).select("user_id").single();
        if (result.error) throw result.error;
        if (signedInUser?.id !== id) return;
        avatar = draft;
        paintAvatar(document.getElementById("hubAvatar"), avatar);
        render(avatar ? "Foto guardada." : "Foto eliminada.");
      } catch {
        render("No se pudo guardar el cambio. Inténtalo nuevamente.", true);
      } finally {
        busy(false);
      }
    };
  }
  let profileAuthUser = null,
    profileCanEditCargo = false,
    profileCurrentCargo = "";
  function profileNotice(id, text, isError) {
    const box = document.getElementById(id);
    if (box) {
      box.textContent = text;
      box.className = isError ? "form-notice error" : "form-notice success";
      box.hidden = !text;
    }
  }
  function renderSettingsProfile() {
    profileCargoPermission = false;
    profileCanEditCargo = false;
    const host = document.getElementById("hubPageContent");
    host.replaceChildren(document.getElementById("settingsTemplate").content.cloneNode(true));
    for (const input of host.querySelectorAll("[data-display]")) {
      const key = input.dataset.display;
      input.checked = HubUI.preferences()[key];
      input.onchange = () => HubUI.setPreferences({ [key]: input.checked });
    }
    const profileForm = document.getElementById("profileForm"),
      passwordForm = document.getElementById("passwordForm");
    HubNotices.settings();
    loadSettingsProfile(host);
    profileForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (!profileAuthUser) return;
      const button = document.getElementById("saveProfile"),
        client = window.recsaSupabase;
      const name = document.getElementById("profileName").value.trim();
      const phone = document.getElementById("profilePhone").value.trim();
      const cargo = document.getElementById("profileCargo").value.trim();
      button.disabled = true;
      profileNotice("profileNotice", "Guardando perfil…", false);
      try {
        if (profileCanEditCargo && cargo !== profileCurrentCargo) {
          const roleUpdate = await client.functions.invoke("invite-team-member", {
            body: { action: "set_cargo", cargo: cargo },
          });
          if (roleUpdate.error) {
            let message = roleUpdate.error.message;
            try {
              const response = await roleUpdate.error.context.json();
              message = response.error || message;
            } catch (ignore) {}
            throw new Error(message || "No se pudo actualizar el cargo.");
          }
          if (roleUpdate.data?.error) throw new Error(roleUpdate.data.error);
          profileCurrentCargo = cargo;
          const refreshed = await client.auth.refreshSession();
          if (!refreshed.error && refreshed.data?.session?.user)
            profileAuthUser = refreshed.data.session.user;
        }
        const accountUpdate = await client.auth.updateUser({
          data: { display_name: name },
        });
        if (accountUpdate.error) throw accountUpdate.error;
        if (accountUpdate.data?.user) profileAuthUser = accountUpdate.data.user;
        const saved = await client
          .from("hub_user_profiles")
          .update({ display_name: name, phone: phone })
          .eq("user_id", profileAuthUser.id);
        if (saved.error) throw saved.error;
        const displayName = name || profileAuthUser.email || "Usuario";
        userName = displayName;
        try {
          sessionStorage.setItem(KEY, displayName);
          if (localStorage.getItem(REMEMBER_KEY) === "1") localStorage.setItem(KEY, displayName);
        } catch (ignore) {}
        document.getElementById("hubName").textContent = displayName;
        paintAvatar(document.getElementById("hubAvatar"), avatar);
        if (!avatar && document.getElementById("photoSave").hidden)
          paintAvatar(document.getElementById("photoPreview"), null);
        document.getElementById("profileCargoBadge").textContent = cargo || "Cargo por definir";
        document.querySelector(".portal-user .user-role").textContent =
          cargo || roleLabel(profileAuthUser.app_metadata?.hub_role);
        if (document.getElementById("profileEmail").value === profileAuthUser.email) delete profileForm.dataset.draft;
        profileNotice("profileNotice", "Perfil y cargo actualizados.", false);
      } catch (error) {
        profileNotice(
          "profileNotice",
          error.message ||
            "No se pudo actualizar el perfil. Revisa tu sesión e inténtalo de nuevo.",
          true,
        );
        console.error("Error guardando perfil Hub Recsa:", error);
      } finally {
        button.disabled = false;
      }
    });
    document.getElementById("updateEmail").addEventListener("click", async function () {
      if (!profileAuthUser) return;
      const input = document.getElementById("profileEmail"),
        email = input.value.trim(),
        button = this;
      if (!email || !input.checkValidity()) {
        input.reportValidity();
        return;
      }
      if (email.toLowerCase() === String(profileAuthUser.email || "").toLowerCase()) {
        profileNotice("profileNotice", "Ese ya es el correo actual de la cuenta.", false);
        return;
      }
      button.disabled = true;
      profileNotice("profileNotice", "Solicitando cambio de correo…", false);
      try {
        const { data, error } = await window.recsaSupabase.auth.updateUser({ email });
        if (error) throw error;
        if (document.getElementById("profileName").value === userName && document.getElementById("profilePhone").value === document.getElementById("profilePhone").defaultValue && document.getElementById("profileCargo").value === profileCurrentCargo) delete profileForm.dataset.draft;
        if (data?.user?.email && data.user.email.toLowerCase() === email.toLowerCase()) {
          profileAuthUser = data.user;
          profileNotice("profileNotice", "Correo actualizado.", false);
        } else {
          profileNotice(
            "profileNotice",
            "Solicitud enviada. Revisa tu correo y confirma el cambio; la cuenta seguirá usando la dirección actual hasta completar la confirmación.",
            false,
          );
        }
      } catch (error) {
        profileNotice(
          "profileNotice",
          "No se pudo solicitar el cambio. Revisa el correo e inténtalo de nuevo.",
          true,
        );
        console.error("Error actualizando correo de Hub Recsa:", error);
      } finally {
        button.disabled = false;
      }
    });
    passwordForm.addEventListener("submit", async function (event) {
      event.preventDefault();
      if (!profileAuthUser) return;
      const password = document.getElementById("newPassword").value,
        confirmation = document.getElementById("confirmPassword").value,
        button = document.getElementById("updatePassword");
      if (password.length < 8) {
        profileNotice("passwordNotice", "Usa al menos 8 caracteres.", true);
        return;
      }
      if (password !== confirmation) {
        profileNotice("passwordNotice", "Las contraseñas no coinciden.", true);
        return;
      }
      button.disabled = true;
      profileNotice("passwordNotice", "Actualizando contraseña…", false);
      try {
        const { error } = await window.recsaSupabase.auth.updateUser({ password });
        if (error) throw error;
        passwordForm.reset();
        profileNotice("passwordNotice", "Contraseña actualizada.", false);
      } catch (error) {
        profileNotice(
          "passwordNotice",
          "No se pudo cambiar la contraseña. Vuelve a iniciar sesión e inténtalo otra vez.",
          true,
        );
        console.error("Error actualizando contraseña de Hub Recsa:", error);
      } finally {
        button.disabled = false;
      }
    });
  }
  function roleLabel(role) {
    const key = String(role || "")
      .trim()
      .toLowerCase();
    const labels = {
      admin: "Administrador",
      administrador: "Administrador",
      jefe: "Jefatura",
      diseñador: "Diseñador",
      disenador: "Diseñador",
      designer: "Diseñador",
      maestro: "Maestro",
      ayudante: "Ayudante",
    };
    return catalog.find(r => r.role_key === key)?.name || labels[key] || "Cargo por definir";
  }
  async function loadSettingsProfile(host) {
    const client = window.recsaSupabase;
    if (!client) {
      profileNotice(
        "profileNotice",
        "Supabase no está disponible. Recarga la página e inténtalo de nuevo.",
        true,
      );
      return;
    }
    try {
      const auth = await client.auth.getUser();
      if (!host.isConnected) return;
      if (auth.error || !auth.data?.user) throw auth.error || new Error("no-session");
      profileAuthUser = auth.data.user;
      const appRole = String(profileAuthUser.app_metadata?.hub_role || "")
        .trim()
        .toLowerCase();
      const roleResult = await roleCatalog(client);
      if (!host.isConnected) return;
      if (roleResult.error)
        throw new Error(
          "No se pudo cargar el catálogo de cargos. Ejecuta supabase/job-roles.sql en Supabase.",
        );
      const roles = roleResult.data || [];
      const userRole = roles.find(function (role) {
        return String(role.role_key || "").toLowerCase() === appRole;
      });
      profileCargoPermission = userRole
        ? !!userRole.admin_permissions
        : ["admin", "administrador"].includes(appRole);
      profileCanEditCargo = profileCargoPermission && !workerPreview;
      const query = await client
        .from("hub_user_profiles")
        .select("user_id,display_name,phone,cargo")
        .eq("user_id", profileAuthUser.id)
        .maybeSingle();
      if (!host.isConnected) return;
      if (query.error) throw query.error;
      let profile = query.data;
      if (!profile) {
        const inserted = await client
          .from("hub_user_profiles")
          .insert({
            user_id: profileAuthUser.id,
            display_name: String(
              profileAuthUser.user_metadata?.display_name ||
                profileAuthUser.user_metadata?.full_name ||
                profileAuthUser.email ||
                "",
            ).trim(),
            phone: "",
          })
          .select("user_id,display_name,phone,cargo")
          .single();
        if (inserted.error) throw inserted.error;
        profile = inserted.data;
      }
      if (!host.isConnected) return;
      const escapeOption = function (value) {
        return String(value || "").replace(/[&<>"']/g, function (char) {
          return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char];
        });
      };
      const cargoSelect = document.getElementById("profileCargo");
      cargoSelect.innerHTML =
        '<option value="">Por definir</option>' +
        roles
          .map(function (role) {
            return (
              '<option value="' +
              escapeOption(role.name) +
              '">' +
              escapeOption(role.name) +
              "</option>"
            );
          })
          .join("");
      profileCurrentCargo = profile.cargo || "";
      if (
        profileCurrentCargo &&
        !roles.some(function (role) {
          return role.name === profileCurrentCargo;
        })
      ) {
        const option = document.createElement("option");
        option.value = profileCurrentCargo;
        option.textContent = profileCurrentCargo;
        cargoSelect.appendChild(option);
      }
      cargoSelect.value = profileCurrentCargo;
      document.getElementById("profileName").value = profile.display_name || "";
      fetchPhoto(profileAuthUser.id, host.querySelector(".photo-editor"));
      document.getElementById("profileEmail").value = profileAuthUser.email || "";
      document.getElementById("profilePhone").value = profile.phone || "";
      document.getElementById("profilePhone").defaultValue = profile.phone || "";
      host.lastUpdated?.();
      updateProfilePreviewControls();
      document.getElementById("profileCargoBadge").textContent =
        profile.cargo || "Cargo por definir";
      document.querySelector(".portal-user .user-role").textContent =
        profile.cargo || roleLabel(appRole);
      document.getElementById("saveProfile").disabled = false;
      document.getElementById("updateEmail").disabled = false;
      document.getElementById("updatePassword").disabled = false;
    } catch (error) {
      profileNotice(
        "profileNotice",
        error.message ||
          "No se pudo cargar tu perfil. Verifica las tablas de perfil y cargos en Supabase.",
        true,
      );
      console.error("Error cargando perfil de Hub Recsa:", error);
    }
  }
  const login = document.getElementById("loginForm");
  const recovery = document.getElementById("recoveryForm");
  const recoveryEmail = document.getElementById("recoveryEmail");
  const recoveryNotice = document.getElementById("recoveryNotice");
  const sendLink = recovery.querySelector('[type="submit"]');
  const passwordForm = document.getElementById("invitePasswordForm");
  const recoveryLink = window.hubRecovery;
  delete window.hubRecovery;
  let recoveryUserId;

  function requestRecovery(message = "") {
    show("login");
    login.classList.add("hidden");
    recovery.classList.remove("hidden");
    recoveryEmail.value = document.getElementById("loginUser").value;
    document.getElementById("loginPassword").value = "";
    recoveryNotice.textContent = message;
    sendLink.disabled = false;
    recoveryEmail.focus();
  }
  document.getElementById("forgotPassword").onclick = () => requestRecovery();
  document.getElementById("backToLogin").onclick = () => {
    recovery.classList.add("hidden");
    login.classList.remove("hidden");
    document.getElementById("loginError").style.display = "none";
    document.getElementById("loginUser").value = recoveryEmail.value;
    document.getElementById("loginUser").focus();
  };
  recoveryEmail.oninput = () => {
    recoveryNotice.textContent = "";
    sendLink.disabled = false;
  };
  recovery.onsubmit = async (event) => {
    event.preventDefault();
    if (sendLink.disabled) return;
    sendLink.disabled = recoveryEmail.disabled = true;
    document.getElementById("backToLogin").disabled = true;
    recoveryNotice.textContent = "Enviando solicitud…";
    try {
      const { error } = await window.recsaSupabase.auth.resetPasswordForEmail(recoveryEmail.value.trim(), {
        redirectTo: new URL("./", location.href).href,
      });
      if (error && error.code !== "user_not_found") throw error;
      recoveryNotice.textContent = "Si el correo está registrado, recibirás un enlace válido por una hora. Revisa también el correo no deseado.";
    } catch (error) {
      recoveryNotice.textContent = error.status === 429
        ? "Espera unos minutos antes de solicitar otro enlace."
        : "No se pudo enviar la solicitud. Inténtalo de nuevo.";
      sendLink.disabled = false;
    } finally {
      recoveryEmail.disabled = document.getElementById("backToLogin").disabled = false;
    }
  };

  async function openRecovery() {
    try {
      const auth = window.recsaSupabase.auth;
      const { data } = await auth.getSession();
      if (!recoveryLink.token || data?.session?.access_token !== recoveryLink.token) throw new Error();
      const result = await auth.getUser();
      if (!result.data?.user || result.data.user.id !== data.session.user.id) throw new Error();
      recoveryUserId = result.data.user.id;
      screens.invite.querySelector("h1").textContent = "Restablecer contraseña";
      screens.invite.querySelector(".invite-password-card > p").textContent =
        "Elige una nueva contraseña de al menos 8 caracteres para " + result.data.user.email + ".";
      passwordForm.querySelector("button").textContent = "Guardar contraseña";
      show("invite");
      document.getElementById("inviteNewPassword").focus();
    } catch {
      requestRecovery("El enlace venció o ya se usó. Solicita uno nuevo.");
    } finally {
      recoveryLink.token = null;
      history.replaceState({}, document.title, location.pathname);
    }
  }
  passwordForm.addEventListener("submit", async function (event) {
    event.preventDefault();
    const password = document.getElementById("inviteNewPassword").value,
      confirmation = document.getElementById("inviteConfirmPassword").value,
      notice = document.getElementById("invitePasswordNotice");
    if (password.length < 8) {
      notice.textContent = "Usa al menos 8 caracteres.";
      return;
    }
    if (password !== confirmation) {
      notice.textContent = "Las contraseñas no coinciden.";
      return;
    }
    if (!window.recsaSupabase) {
      notice.textContent = "No se pudo conectar. Recarga el enlace de invitación.";
      return;
    }
    const submit = this.querySelector("button");
    if (submit.disabled) return;
    submit.disabled = true;
    notice.textContent = "Guardando contraseña…";
    try {
      if (recoveryLink) {
        const current = await window.recsaSupabase.auth.getUser();
        if (!recoveryUserId || current.data?.user?.id !== recoveryUserId) {
          this.reset();
          requestRecovery("La sesión cambió o venció. Solicita otro enlace.");
          return;
        }
      }
      const result = await window.recsaSupabase.auth.updateUser({ password: password });
      if (result.error) throw result.error;
      this.reset();
      const auth = await window.recsaSupabase.auth.getUser();
      const invited = auth.data && auth.data.user;
      if (!invited) throw new Error("No hay sesión de invitación.");
      history.replaceState({}, document.title, window.location.pathname);
      await enterAuthenticatedUser(
        invited.user_metadata?.display_name || invited.email || "Usuario",
        false,
        invited,
      );
    } catch (error) {
      if (recoveryLink) {
        if (error.status === 401 || error.code === "session_not_found") {
          requestRecovery("La sesión venció. Solicita otro enlace.");
        } else {
          notice.textContent = error.code === "same_password" ? "Elige una contraseña distinta de la anterior."
            : error.code === "weak_password" ? "Elige una contraseña más segura."
            : "No se pudo guardar la contraseña. Inténtalo de nuevo.";
        }
      } else {
        notice.textContent = "El enlace venció o no está activo. Solicita una nueva invitación.";
      }
    } finally {
      submit.disabled = false;
    }
  });
  document.getElementById("loginForm").addEventListener("submit", async function (e) {
    e.preventDefault();
    const email = document.getElementById("loginUser").value.trim();
    const password = document.getElementById("loginPassword").value;
    const error = document.getElementById("loginError");
    const submit = this.querySelector('button[type="submit"]');
    error.style.display = "none";
    if (!email || !password) {
      error.textContent = "Ingresa tu correo y contraseña para continuar.";
      error.style.display = "block";
      return;
    }
    if (!window.recsaSupabase) {
      error.textContent =
        "No se pudo conectar con Supabase. Actualiza la página e inténtalo de nuevo.";
      error.style.display = "block";
      return;
    }
    submit.disabled = true;
    submit.textContent = "Validando…";
    try {
      const result = await window.recsaSupabase.auth.signInWithPassword({
        email: email,
        password: password,
      });
      if (result.error) throw result.error;
      const signedUser = result.data?.user;
      const displayName =
        signedUser?.user_metadata?.display_name || signedUser?.user_metadata?.full_name || email;
      await enterAuthenticatedUser(
        displayName,
        document.getElementById("rememberSession").checked,
        signedUser,
      );
    } catch (err) {
      error.textContent =
        "No se pudo iniciar sesión. Revisa el correo y la contraseña o confirma que la cuenta esté habilitada en Supabase.";
      error.style.display = "block";
    } finally {
      submit.disabled = false;
      submit.innerHTML = 'Ingresar <span aria-hidden="true">→</span>';
    }
  });
  document.querySelectorAll("[data-hub-view]").forEach(function (button) {
    button.addEventListener("click", function () {
      navigate(button.dataset.hubView);
    });
  });
  document.getElementById("logoutHub").addEventListener("click", logout);
  const rememberToggle = document.getElementById("rememberSession");
  let saved = null;
  let savedMode = null;
  let rememberSaved = false;
  try {
    saved = sessionStorage.getItem(KEY);
    savedMode = sessionStorage.getItem(AUTH_MODE_KEY);
    rememberSaved = localStorage.getItem(REMEMBER_KEY) === "1";
    rememberToggle.checked = rememberSaved;
  } catch (e) {}
  async function restoreRememberedSession() {
    try {
      if ((!rememberSaved && !(saved && savedMode === "supabase")) || !window.recsaSupabase) {
        show("login");
        return;
      }
      const auth = await window.recsaSupabase.auth.getUser();
      if (auth.error || !auth.data?.user)
        throw auth.error || new Error("No hay una sesión activa.");
      const name =
        auth.data.user.user_metadata?.display_name ||
        auth.data.user.user_metadata?.full_name ||
        localStorage.getItem(KEY) ||
        auth.data.user.email ||
        "Usuario";
      await enterAuthenticatedUser(name, rememberSaved, auth.data.user);
    } catch (e) {
      try {
        localStorage.removeItem(REMEMBER_KEY);
        localStorage.removeItem(KEY);
        localStorage.removeItem(AUTH_MODE_KEY);
      } catch (ignore) {}
      show("login");
    }
  }
  if (recoveryLink) {
    openRecovery();
  } else if (new URLSearchParams(window.location.search).get("accept-invite") === "1") {
    const fragment = new URLSearchParams(location.hash.slice(1));
    if (fragment.has("error") || fragment.has("error_code")) {
      passwordForm.classList.add("hidden");
      screens.invite.querySelector(".invite-password-card > p").textContent =
        "El enlace venció o ya se usó. Solicita una nueva invitación al administrador.";
      history.replaceState({}, document.title, location.pathname);
    }
    show("invite");
  } else {
    if (saved && savedMode !== "supabase") {
      try {
        sessionStorage.removeItem(KEY);
        sessionStorage.removeItem(AUTH_MODE_KEY);
      } catch (ignore) {}
    }
    restoreRememberedSession();
  }
})();
