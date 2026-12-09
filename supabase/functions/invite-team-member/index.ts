import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://marcelojopia.github.io",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const roles: Record<string, string> = {
  "jefe": "jefe",
  "diseñador": "diseñador",
  "maestro": "maestro",
  "ayudante": "ayudante",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Método no permitido." }, 405);

  const url = Deno.env.get("SUPABASE_URL");
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const keyMap = Deno.env.get("SUPABASE_SECRET_KEYS");
  const secretKey = secret || (keyMap ? JSON.parse(keyMap).default : "");
  if (!url || !secretKey) return json({ error: "Falta configurar Supabase en la función." }, 500);

  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "Debes iniciar sesión." }, 401);

  const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const authResult = await admin.auth.getUser(token);
  if (authResult.error || !authResult.data.user) return json({ error: "La sesión no es válida." }, 401);
  const caller = authResult.data.user;
  const callerRole = String(caller.app_metadata?.hub_role || "").trim().toLowerCase();
  const bootstrapEmail = (Deno.env.get("HUB_TEAM_ADMIN_EMAIL") || "").trim().toLowerCase();
  const inviteManagerEmail = (Deno.env.get("HUB_TEAM_INVITER_EMAIL") || "").trim().toLowerCase();
  const callerEmail = String(caller.email || "").trim().toLowerCase();
  const isAdmin = ["admin", "administrador"].includes(callerRole) ||
    (!!bootstrapEmail && callerEmail === bootstrapEmail);
  const canInvite = isAdmin || (!!inviteManagerEmail && callerEmail === inviteManagerEmail);
  const canManageTeam = isAdmin || callerRole === "jefe" ||
    (!!inviteManagerEmail && callerEmail === inviteManagerEmail);

  let body: { action?: unknown; display_name?: unknown; email?: unknown; cargo?: unknown; profile_id?: unknown };
  try { body = await req.json(); } catch { return json({ error: "Solicitud inválida." }, 400); }
  const action = String(body.action || "invite").trim().toLowerCase();

  if (action === "permissions") return json({ canManageTeam, canInvite });

  if (action === "create_person" || action === "archive_person" || action === "restore_person") {
    if (!canManageTeam) return json({ error: "Solo administración, jefaturas o la cuenta autorizada puede administrar el equipo." }, 403);
  } else if (action === "invite") {
    if (!canInvite) return json({ error: "Solo administración o la cuenta autorizada puede enviar invitaciones." }, 403);
  } else {
    return json({ error: "Acción no reconocida." }, 400);
  }

  if (action === "create_person") {
    const displayName = String(body.display_name || "").trim();
    const cargo = String(body.cargo || "").trim();
    if (!displayName || displayName.length > 120 || !roles[cargo.toLowerCase()]) {
      return json({ error: "Revisa el nombre y selecciona un cargo válido." }, 400);
    }
    const created = await admin.from("hub_user_profiles").insert({
      user_id: null,
      display_name: displayName,
      email: "",
      phone: "",
      cargo,
      active: true,
      archived_at: null,
      created_by: caller.id,
    }).select("id,display_name,cargo").single();
    if (created.error) {
      console.error("No se pudo crear la persona del equipo:", created.error.message);
      return json({ error: "No se pudo agregar la persona. Verifica que ejecutaste supabase/team-directory-management.sql." }, 500);
    }
    return json({ created: true, person: created.data });
  }

  if (action === "archive_person" || action === "restore_person") {
    const profileId = String(body.profile_id || "").trim();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(profileId)) {
      return json({ error: "No se encontró la persona seleccionada." }, 400);
    }
    const existing = await admin.from("hub_user_profiles").select("id,user_id,display_name").eq("id", profileId).maybeSingle();
    if (existing.error) {
      console.error("No se pudo buscar la persona del equipo:", existing.error.message);
      return json({ error: "No se pudo cargar la persona. Verifica la actualización de la base de datos." }, 500);
    }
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
    if (changed.error) {
      console.error("No se pudo actualizar la persona del equipo:", changed.error.message);
      return json({ error: "No se pudo actualizar la lista del equipo." }, 500);
    }
    if (!changed.data) return json({ error: "La persona ya no está en el directorio." }, 404);
    return json({ updated: true, active });
  }

  const displayName = String(body.display_name || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const cargo = String(body.cargo || "").trim();
  const role = roles[cargo.toLowerCase()];
  if (!displayName || displayName.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !role) {
    return json({ error: "Revisa el nombre, correo y cargo." }, 400);
  }
  if (email === callerEmail) return json({ error: "Ese correo ya es tu cuenta." }, 409);

  const redirectTo = Deno.env.get("HUB_INVITE_REDIRECT_URL") || "https://marcelojopia.github.io/hub-recsa/?accept-invite=1";
  const invited = await admin.auth.admin.inviteUserByEmail(email, {
    redirectTo,
    data: { display_name: displayName, cargo },
  });
  if (invited.error || !invited.data.user) {
    return json({ error: invited.error?.message || "No se pudo crear la invitación." }, 400);
  }
  const invitedUser = invited.data.user;
  const metadata = { ...(invitedUser.app_metadata || {}), hub_role: role };
  const roleResult = await admin.auth.admin.updateUserById(invitedUser.id, { app_metadata: metadata });
  if (roleResult.error) return json({ error: "La invitación fue creada, pero no se pudo asignar el cargo de acceso." }, 500);

  const profileResult = await admin.from("hub_user_profiles").upsert({
    user_id: invitedUser.id,
    display_name: displayName,
    email,
    phone: "",
    cargo,
    active: true,
    archived_at: null,
  }, { onConflict: "user_id" });
  if (profileResult.error) {
    console.error("Invitación enviada, pero falló el perfil:", profileResult.error.message);
    return json({ error: "La invitación fue enviada, pero no se pudo completar el perfil del integrante." }, 500);
  }
  return json({ invited: true, email });
});
