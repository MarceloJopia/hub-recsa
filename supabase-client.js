// Cliente público de Supabase para Hub Recsa (GitHub Pages).
// La clave publishable es pública; los permisos deben protegerse con RLS y políticas.
(function(){
  const SUPABASE_URL="https://rysadhmdnkckpbtsteuk.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY="sb_publishable_rVTsqbVpoN0yW6QkAjH-Zg_wb2Rk0LW";

  if(!window.supabase||typeof window.supabase.createClient!=="function"){
    console.error("No se pudo cargar Supabase JS.");
    window.recsaSupabase=null;
    return;
  }
  window.recsaSupabase=window.supabase.createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY);
})();