(async function () {
  const cloud = window.recsaSupabase;
  const restricted = user => !user ||
    ["maestro", "ayudante"].includes(String(user.app_metadata?.hub_role || "").trim().toLowerCase()) ||
    ["maestro", "ayudante"].includes(sessionStorage.getItem("hub-recsa-access-preview"));
  const exit = () => location.replace("../index.html#home");
  try {
    const { data, error } = await cloud.auth.getUser();
    if (error || restricted(data.user)) return exit();
    cloud.auth.onAuthStateChange((event, session) => {
      if (restricted(session?.user)) exit();
    });
    const app = document.createElement("script");
    app.src = "app.js?v=0.3.4";
    app.onload = () => {
      document.body.hidden = false;
      document.body.style.removeProperty("display");
    };
    app.onerror = exit;
    document.head.append(app);
  } catch {
    exit();
  }
})();
