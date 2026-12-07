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
  if (!token) return json({ error: "Debes iniciar sesión para invitar." }, 401);

  const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const authResult = await admin.auth.getUser(token);
  if (authResult.error || !authResult.data.user) return json({ error: "La sesión no es válida." }, 401);
  const caller = authResult.data.user;
  const callerRole = String(caller.app_metadata?.hub_role || "").toLowerCase();
  const bootstrapEmail = (Deno.env.get("HUB_TEAM_ADMIN_EMAIL") || "").trim().toLowerCase();
  const inviteManagerEmail = (Deno.env.get("HUB_TEAM_INVITER_EMAIL") || "").trim().toLowerCase();
  const isAdmin = ["admin", "administrador"].includes(callerRole) || (!!bootstrapEmail && caller.email?.toLowerCase() === bootstrapEmail);
  const canInvite = isAdmin || (!!inviteManagerEmail && caller.email?.toLowerCase() === inviteManagerEmail);
  if (!canInvite) return json({ error: "Solo administración o la cuenta autorizada puede enviar invitaciones." }, 403);

  let body: { display_name?: unknown; email?: unknown; cargo?: unknown };
  try { body = await req.json(); } catch { return json({ error: "Solicitud inválida." }, 400); }
  const displayName = String(body.display_name || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const cargo = String(body.cargo || "").trim();
  const role = roles[cargo.toLowerCase()];
  if (!displayName || displayName.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !role) {
    return json({ error: "Revisa el nombre, correo y cargo." }, 400);
  }
  if (email === caller.email?.toLowerCase()) return json({ error: "Ese correo ya es tu cuenta." }, 409);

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
  }, { onConflict: "user_id" });
  if (profileResult.error) return json({ error: "La invitación fue enviada, pero no se pudo completar el perfil del integrante." }, 500);
  return json({ invited: true, email });
});
