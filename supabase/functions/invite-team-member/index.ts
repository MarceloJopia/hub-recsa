import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://marcelojopia.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function normalize(value) {
  return String(value || "").trim().toLocaleLowerCase();
}

function slug(value) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48);
}

function validId(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

async function getRoles(admin) {
  const result = await admin.from("hub_job_roles")
    .select("id,role_key,name,admin_permissions,can_manage_team")
    .order("name", { ascending: true });
  if (result.error) throw result.error;
  return result.data || [];
}

async function getUsers(admin) {
  const result = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (result.error) throw result.error;
  return result.data.users || [];
}

async function hasOtherAdminUser(admin, roles, excludedUserId, bootstrapEmail) {
  const users = await getUsers(admin);
  const adminKeys = new Set(roles.filter((role) => role.admin_permissions).map((role) => normalize(role.role_key)));
  return users.some((user) => {
    if (user.id === excludedUserId) return false;
    const email = normalize(user.email);
    const roleKey = normalize(user.app_metadata?.hub_role);
    return (!!bootstrapEmail && email === bootstrapEmail) || adminKeys.has(roleKey);
  });
}

async function hasRoleAssignees(admin, role) {
  const profiles = await admin.from("hub_user_profiles").select("id", { count: "exact", head: true }).eq("cargo", role.name);
  if (profiles.error) throw profiles.error;
  if ((profiles.count || 0) > 0) return true;
  const users = await getUsers(admin);
  return users.some((user) => normalize(user.app_metadata?.hub_role) === normalize(role.role_key));
}

function findRole(roles, cargo) {
  const wanted = normalize(cargo);
  return roles.find((role) => normalize(role.name) === wanted);
}

function invitationExpiry(user) {
  if (!user?.invited_at || user.email_confirmed_at || !user.confirmation_sent_at) return null;
  const seconds = Number(Deno.env.get("HUB_EMAIL_OTP_SECONDS") || "3600");
  const sent = Date.parse(user.confirmation_sent_at);
  if (!Number.isFinite(sent) || !Number.isInteger(seconds) || seconds < 1) return null;
  return sent + seconds * 1000;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const keyMap = Deno.env.get("SUPABASE_SECRET_KEYS");
  let secretKey = secret || "";
  try {
    if (!secretKey && keyMap) secretKey = JSON.parse(keyMap).default || "";
  } catch {
    return json({ error: "La configuración de claves de Supabase no es válida." }, 500);
  }
  if (!url || !secretKey) return json({ error: "Falta configurar Supabase en la función." }, 500);

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Debes iniciar sesión." }, 401);

  const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const authResult = await admin.auth.getUser(token);
  if (authResult.error || !authResult.data.user) return json({ error: "La sesión no es válida." }, 401);
  const caller = authResult.data.user;
  const callerRoleKey = normalize(caller.app_metadata?.hub_role);
  const callerEmail = normalize(caller.email);
  const bootstrapEmail = normalize(Deno.env.get("HUB_TEAM_ADMIN_EMAIL"));

  let roles;
  try {
    roles = await getRoles(admin);
  } catch (error) {
    console.error("No se pudo cargar el catálogo de cargos:", error);
    return json({ error: "No se pudo cargar el catálogo de cargos. Ejecuta supabase/job-roles.sql y vuelve a desplegar esta función." }, 500);
  }

  const callerRole = roles.find((role) => normalize(role.role_key) === callerRoleKey);
  const isAdmin = (callerRole ? callerRole.admin_permissions : ["admin", "administrador"].includes(callerRoleKey)) ||
    (!!bootstrapEmail && callerEmail === bootstrapEmail);
  const canManageTeam = isAdmin;
  const canInvite = isAdmin;
  const canEditCargo = isAdmin;

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: "Solicitud inválida." }, 400);
  }

  const action = String(body.action || "invite").trim().toLowerCase();
  if (action === "invitation_expiry" || action === "resend_invite") {
    if (!isAdmin) return json({ error: "Solo administración puede gestionar invitaciones." }, 403);
    const manager = await admin.from("hub_user_profiles").select("id")
      .eq("user_id", caller.id).eq("active", true).maybeSingle();
    if (!manager.data) return json({ error: "Se requiere un perfil administrativo activo." }, 403);
    if (action === "invitation_expiry") {
      const ids = body.member_ids;
      if (!Array.isArray(ids) || ids.length > 50 || !ids.every(validId))
        return json({ error: "Revisa los integrantes seleccionados." }, 400);
      const profiles = await admin.from("hub_user_profiles").select("user_id")
        .in("user_id", ids).eq("active", true);
      if (profiles.error) return json({ error: "No se pudieron verificar las invitaciones." }, 500);
      const invitations = [];
      for (const profile of profiles.data) {
        const { data, error } = await admin.auth.admin.getUserById(profile.user_id);
        if (error) continue;
        const expires = invitationExpiry(data.user);
        if (expires) invitations.push({ member_id: profile.user_id, expires });
      }
      return json({ invitations, now: Date.now() });
    }
    const profileId = String(body.profile_id || "");
    if (!validId(profileId)) return json({ error: "Perfil inválido." }, 400);
    const target = await admin.from("hub_user_profiles").select("user_id,email")
      .eq("id", profileId).eq("active", true).maybeSingle();
    const profile = target.data;
    if (!profile?.user_id || profile.user_id === caller.id)
      return json({ error: "El perfil no admite reenvíos." }, 409);
    const { data, error } = await admin.auth.admin.getUserById(profile.user_id);
    const user = data?.user;
    const expires = invitationExpiry(user);
    if (error || !user?.email || normalize(user.email) !== normalize(profile.email) ||
        !expires || expires > Date.now() || expires !== body.expires)
      return json({ error: "La invitación cambió o ya no está vencida. Actualiza la lista." }, 409);
    const redirectTo = Deno.env.get("HUB_INVITE_REDIRECT_URL") ||
      "https://marcelojopia.github.io/hub-recsa/?accept-invite=1";
    const sent = await admin.auth.admin.inviteUserByEmail(user.email, { redirectTo });
    if (sent.error) return json({ error: "No se pudo reenviar la invitación. Vuelve a intentarlo más tarde." }, 400);
    return json({ sent: true });
  }
  if (action === "permissions") return json({ canManageTeam, canInvite, canManageRoles: isAdmin, canEditCargo });
  if (action === "list_roles") {
    const profiles = await admin.from("hub_user_profiles").select("cargo").eq("active", true);
    if (profiles.error) return json({ error: "No se pudo consultar el uso de los cargos." }, 500);
    const assigned = new Map();
    for (const profile of profiles.data || []) {
      const key = normalize(profile.cargo);
      if (key) assigned.set(key, (assigned.get(key) || 0) + 1);
    }
    return json({
      roles: roles.map((role) => ({ ...role, assigned_count: assigned.get(normalize(role.name)) || 0 })),
    });
  }

  if (action === "create_role" || action === "update_role" || action === "delete_role") {
    if (!isAdmin) return json({ error: "Solo un administrador puede administrar los cargos." }, 403);

    if (action === "create_role") {
      const name = String(body.name || "").trim();
      const key = slug(name);
      const adminPermissions = body.admin_permissions === true;
      if (name.length < 2 || name.length > 60 || !key) return json({ error: "Ingresa un nombre de cargo válido." }, 400);
      if (roles.some((role) => normalize(role.name) === normalize(name) || normalize(role.role_key) === normalize(key))) {
        return json({ error: "Ya existe un cargo con ese nombre." }, 409);
      }
      const created = await admin.from("hub_job_roles")
        .insert({ role_key: key, name, admin_permissions: adminPermissions, can_manage_team: false })
        .select("id,role_key,name,admin_permissions,can_manage_team")
        .single();
      if (created.error) {
        console.error("No se pudo crear el cargo:", created.error.message);
        return json({ error: "No se pudo crear el cargo. Comprueba que el nombre no esté repetido." }, 409);
      }
      return json({ created: true, role: created.data });
    }

    const roleId = String(body.role_id || "").trim();
    if (!validId(roleId)) return json({ error: "No se encontró el cargo seleccionado." }, 400);
    const current = roles.find((role) => role.id === roleId);
    if (!current) return json({ error: "El cargo ya no existe." }, 404);

    if (action === "update_role") {
      const name = String(body.name || "").trim();
      const adminPermissions = body.admin_permissions === true;
      if (name.length < 2 || name.length > 60) return json({ error: "Ingresa un nombre de cargo válido." }, 400);
      if (roles.some((role) => role.id !== roleId && normalize(role.name) === normalize(name))) {
        return json({ error: "Ya existe otro cargo con ese nombre." }, 409);
      }
      if (current.admin_permissions && !adminPermissions) {
        const remainingAdmins = roles.filter((role) => role.id !== roleId && role.admin_permissions);
        const hasOther = await hasOtherAdminUser(admin, remainingAdmins, caller.id, bootstrapEmail);
        if (!hasOther) return json({ error: "Debe quedar al menos una cuenta con permisos de administrador." }, 409);
      }
      const changed = await admin.from("hub_job_roles")
        .update({ name, admin_permissions: adminPermissions })
        .eq("id", roleId)
        .select("id,role_key,name,admin_permissions,can_manage_team")
        .single();
      if (changed.error) return json({ error: "No se pudo guardar el cargo." }, 500);
      if (normalize(name) !== normalize(current.name)) {
        const renamed = await admin.from("hub_user_profiles").update({ cargo: name }).eq("cargo", current.name);
        if (renamed.error) {
          await admin.from("hub_job_roles").update({
            name: current.name,
            admin_permissions: current.admin_permissions,
          }).eq("id", roleId);
          return json({ error: "No se pudo actualizar el cargo en los perfiles existentes." }, 500);
        }
      }
      return json({ updated: true, role: changed.data });
    }

    const used = await hasRoleAssignees(admin, current);
    if (used) return json({ error: "No puedes eliminar un cargo que aún está asignado. Primero cambia o quita ese cargo de las personas." }, 409);
    if (current.admin_permissions) {
      const remainingAdmins = roles.filter((role) => role.id !== roleId && role.admin_permissions);
      const hasOther = await hasOtherAdminUser(admin, remainingAdmins, caller.id, bootstrapEmail);
      if (!hasOther) return json({ error: "Debe quedar al menos un cargo asignado con permisos de administrador." }, 409);
    }
    const removed = await admin.from("hub_job_roles").delete().eq("id", roleId);
    if (removed.error) return json({ error: "No se pudo eliminar el cargo." }, 500);
    return json({ deleted: true });
  }

  if (action === "set_cargo") {
    if (!canEditCargo) return json({ error: "Tu cuenta no tiene permiso para cambiar cargos." }, 403);
    const requestedCargo = String(body.cargo || "").trim();
    const selectedRole = requestedCargo ? findRole(roles, requestedCargo) : null;
    if (requestedCargo && !selectedRole) return json({ error: "Selecciona un cargo disponible." }, 400);
    if (selectedRole?.admin_permissions && !isAdmin) {
      return json({ error: "Solo un administrador puede asignar un cargo con permisos de administrador." }, 403);
    }

    const existing = await admin.from("hub_user_profiles")
      .select("display_name,email,phone,active,archived_at,created_by")
      .eq("user_id", caller.id)
      .maybeSingle();
    if (existing.error) {
      return json({ error: "No se pudo cargar el perfil del usuario." }, 500);
    }
    const profile = existing.data;
    const saved = await admin.from("hub_user_profiles").upsert({
      user_id: caller.id,
      display_name: profile?.display_name || String(caller.user_metadata?.display_name || caller.email || "Usuario"),
      email: String(caller.email || ""),
      phone: profile?.phone || "",
      cargo: selectedRole?.name || null,
      active: profile?.active ?? true,
      archived_at: profile?.archived_at ?? null,
      created_by: profile?.created_by ?? null,
    }, { onConflict: "user_id" });
    if (saved.error) {
      console.error("No se pudo guardar el cargo:", saved.error.message);
      return json({ error: "No se pudo guardar el cargo del perfil." }, 500);
    }
    return json({ updated: true, cargo: selectedRole?.name || null, role_key: callerRoleKey });
  }

  if (action === "create_person" || action === "archive_person" || action === "restore_person") {
    if (!canManageTeam) return json({ error: "Solo un administrador puede administrar el equipo." }, 403);
  } else if (action === "invite") {
    if (!canInvite) return json({ error: "Solo un administrador puede enviar invitaciones." }, 403);
  } else {
    return json({ error: "Acción no reconocida." }, 400);
  }

  if (action === "create_person") {
    const displayName = String(body.display_name || "").trim();
    const cargo = String(body.cargo || "").trim();
    const role = findRole(roles, cargo);
    if (!displayName || displayName.length > 120 || !role) {
      return json({ error: "Revisa el nombre y selecciona un cargo válido." }, 400);
    }
    if (role.admin_permissions && !isAdmin) {
      return json({ error: "Solo un administrador puede asignar un cargo con permisos de administrador." }, 403);
    }
    const created = await admin.from("hub_user_profiles").insert({
      user_id: null,
      display_name: displayName,
      email: "",
      phone: "",
      cargo: role.name,
      active: true,
      archived_at: null,
      created_by: caller.id,
    }).select("id,display_name,cargo").single();
    if (created.error) {
      console.error("No se pudo crear la persona del equipo:", created.error.message);
      return json({ error: "No se pudo agregar la persona. Verifica las tablas de equipo y cargos en Supabase." }, 500);
    }
    return json({ created: true, person: created.data });
  }

  if (action === "archive_person" || action === "restore_person") {
    const profileId = String(body.profile_id || "").trim();
    if (!validId(profileId)) return json({ error: "No se encontró la persona seleccionada." }, 400);
    const existing = await admin.from("hub_user_profiles")
      .select("id,user_id,display_name")
      .eq("id", profileId)
      .maybeSingle();
    if (existing.error) return json({ error: "No se pudo cargar la persona." }, 500);
    if (!existing.data) return json({ error: "La persona ya no está en el directorio." }, 404);
    if (existing.data.user_id === caller.id && action === "archive_person") {
      return json({ error: "No puedes quitar tu propio perfil del equipo." }, 409);
    }
    const active = action === "restore_person";
    const changed = await admin.from("hub_user_profiles")
      .update({ active, archived_at: active ? null : new Date().toISOString() })
      .eq("id", profileId)
      .select("id")
      .maybeSingle();
    if (changed.error) return json({ error: "No se pudo actualizar la lista del equipo." }, 500);
    if (!changed.data) return json({ error: "La persona ya no está en el directorio." }, 404);
    return json({ updated: true, active });
  }

  const displayName = String(body.display_name || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const cargo = String(body.cargo || "").trim();
  const role = findRole(roles, cargo);
  if (!displayName || displayName.length > 120 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !role) {
    return json({ error: "Revisa el nombre, correo y cargo." }, 400);
  }
  if (role.admin_permissions && !isAdmin) {
    return json({ error: "Solo un administrador puede invitar a alguien con un cargo de administrador." }, 403);
  }
  if (email === callerEmail) return json({ error: "Ese correo ya es tu cuenta." }, 409);

  const redirectTo = Deno.env.get("HUB_INVITE_REDIRECT_URL") ||
    "https://marcelojopia.github.io/hub-recsa/?accept-invite=1";
  const invited = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo,
    data: { display_name: displayName, cargo: role.name },
  });
  if (invited.error || !invited.data.user) {
    return json({ error: invited.error?.message || "No se pudo crear la invitación." }, 400);
  }
  const invitedUser = invited.data.user;
  const metadata = { ...(invitedUser.app_metadata || {}), hub_role: role.role_key };
  const roleResult = await admin.auth.admin.updateUserById(invitedUser.id, { app_metadata: metadata });
  if (roleResult.error) return json({ error: "La invitación fue creada, pero no se pudo asignar el cargo de acceso." }, 500);

  const profileResult = await admin.from("hub_user_profiles").upsert({
    user_id: invitedUser.id,
    display_name: displayName,
    email,
    phone: "",
    cargo: role.name,
    active: true,
    archived_at: null,
  }, { onConflict: "user_id" });
  if (profileResult.error) {
    console.error("Invitación enviada, pero falló el perfil:", profileResult.error.message);
    return json({ error: "La invitación fue enviada, pero no se pudo completar el perfil del integrante." }, 500);
  }
  return json({ invited: true, email });
});
