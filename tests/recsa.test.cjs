const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { optimizeGroup, partFitsAtTrim, hubExportRows } = require("../optimizador/cuts.js");
const read = (file) => readFileSync(path.resolve(__dirname, "..", file), "utf8");
const window = {};
vm.runInNewContext(read("ui.js"), {
  window,
  URL,
  document: {
    currentScript: { src: "https://example.test/hub/ui.js" },
    getElementById: () => null,
    addEventListener() {},
  },
});
const ui = window.HubUI;

test("Buscador global excluye documentos base y contactos en taller", async () => {
  const readHub = read("hub.js");
  const tables = {
    hub_project_material_items: [{project_id:"p",name:"Tablero",id:"m"}],
    hub_project_files: [
      {project_id:"p",category:"otro",original_name:"Cotización.pdf"},
      {project_id:"p",category:"plano",original_name:"Corte.pdf",id:"f"},
      {project_id:"x",category:"plano",original_name:"Otro.pdf"}
    ]
  };
  const context = {workshop:true,HubUI:ui,window:{recsaSupabase:{from(table) {
    assert.notEqual(table,"hub_contacts");
    return {select(){return this},in(){return this},order(){return this},range(){return {data:tables[table]}}};
  }}}};
  const get = vm.runInNewContext(readHub.slice(readHub.indexOf("async function relatedResults"),readHub.indexOf("async function searchProjects"))+"relatedResults",context);
  const result = await get([{id:"p",name:"Cocina"}]);
  assert.equal(result.partial,false);
  assert.deepEqual(Array.from(result.extras,x=>x.target),["m","f"]);
});

test("Agenda distingue compras urgentes y entregas al cambiar de año", () => {
  const src = read("home.js");
  const context = {HubUI:ui,localDate:()=>"2026-12-31",icon:()=>"",row:p=>p.name,stages:ui.stages,due:ui.due};
  const agenda = vm.runInNewContext(src.slice(src.indexOf("function agenda("),src.indexOf("function focusPanels("))+"agenda",context);
  const projects = ["2026-12-31","2027-01-01","2027-01-02"].map((date,i)=>({name:"P"+i,priority:{date},delivery_date:date}));
  const html = agenda(projects,projects,true,true);
  assert.match(html,/id="tasks-0"[^>]*>P0P1<\/section>/);
  assert.match(html,/id="tasks-2"[^>]*>P0P1<\/section>/);
});

test("Compras prioriza fabricación hasta que comienza instalación", () => {
  const project = {
    stage_timelines: {
      in_progress: { start_date: "2026-01-02" },
      installation_start: "2026-01-10",
    },
    delivery_date: "2026-01-15",
  };
  assert.equal(ui.purchasePriority(project).date, "2026-01-02");
  assert.equal(ui.purchasePriority({ ...project, status: "done" }).date, "2026-01-10");
});

test("Compras deja al final los proyectos sin fecha", () => {
  const missing = { priority: ui.purchasePriority({}) };
  assert.equal(missing.priority.label, "Sin fecha");
  assert.ok(ui.byPriority(missing, { priority: { date: "2027-01-01" } }) > 0);
});
test("PDF del Hub: un documento, contador propio por material y espesor", async () => {
  const headers = [], plans = [];
  const ctx = { fillRect(){}, drawImage(){}, fillText(text){ headers.push(text); } };
  const canvas = { getContext: () => ctx, toBlob: cb => cb(new Blob(["jpg"])) };
  const pdf = {
    addPage: () => ({drawImage(){}}), embedJpg: async () => ({}), save: async () => [],
  };
  const PDFLib = { PDFDocument: { create: async () => pdf } };
  const sheets = [18,15,15,15,15,15].map(thickness => ({
    profile: { id: "encina-" + thickness, name: "Encina", thickness },
    L: 2400, W: 1500, parts: [],
  }));
  const scope = {
    sheets, PDFLib, window: { PDFLib }, Blob, URL, activeProject: { name: "Escritorio" },
    document: {createElement: () => canvas}, Image: class {async decode(){}},
    printGroupColors: () => [], hubExportGroups: require("../optimizador/cuts.js").hubExportGroups,
    printSheetSvg(s,i,total) {
      plans.push([s.profile.thickness, i+1, total]);
      return '<svg viewBox="0 0 2400 1500"></svg>';
    },
  };
  vm.runInNewContext(read("optimizador/hub-files.js"), scope);
  assert.equal(scope.hubFileName("pdf"), "PLANO DE CORTE - Escritorio.pdf");
  assert.equal(scope.hubFileName("excel"), "Escritorio - listado separado.xlsx");
  await scope.hubCutPdf({});
  assert.deepEqual(plans, [[18,1,1],[15,1,5],[15,2,5],[15,3,5],[15,4,5],[15,5,5]]);
  assert.deepEqual(headers.filter(h => h.startsWith("Plancha ")),
    plans.map(([,n,total]) => "Plancha " + n + " / " + total));
  assert.equal(headers.filter(h => h === "Material 2 de 2").length,5);
});
test("Foto de perfil: vista previa, cancelar, guardar y volver a iniciales", async () => {
  const source = read("hub.js");
  const nodes = {};
  const field = id => nodes[id] ||= {
    classList: { toggle(){} }, replaceChildren(img){ this.image = img; },
  };
  const jpeg = "data:image/jpeg;base64,/9j/test";
  let stored = null;
  const db = {
    from(){ return this; }, select(){ return this; }, eq(key,id){
      assert.equal(key,"user_id"); assert.equal(id,"u"); return this;
    },
    maybeSingle(){ return { data:{ avatar_jpeg:stored } }; },
    update(row){ stored = row.avatar_jpeg; return this; }, single(){ return {}; },
  };
  const canvas = { getContext:()=>({fillRect(){}, drawImage(){}}), toDataURL:()=>jpeg };
  const ctx = {
    window:{recsaSupabase:db}, signedInUser:{id:"u"}, userName:"Ana", initials:()=>"A",
    document:{getElementById:field,createElement:()=>canvas}, Image:class {},
    createImageBitmap:async()=>({width:500,height:300,close(){}}),
  };
  vm.runInNewContext(source.slice(source.indexOf("let avatar ="),source.indexOf("let profileAuthUser =")),ctx);
  await ctx.fetchPhoto("u",{isConnected:true,querySelector:field});
  const input = field("#photoInput");
  input.files = [{type:"image/png",size:1024}];
  await input.onchange();
  assert.equal(stored,null);
  assert.equal(field("#photoPreview").image.src,jpeg);
  field("#photoCancel").onclick();
  assert.equal(field("#photoSave").hidden,true);
  await input.onchange();
  await field("#photoSave").onclick();
  assert.equal(stored,jpeg);
  assert.equal(field("hubAvatar").image.src,jpeg);
  field("#photoRemove").onclick();
  assert.equal(stored,jpeg);
  await field("#photoSave").onclick();
  assert.equal(stored,null);
  assert.equal(field("hubAvatar").textContent,"A");
});
const materials = { exports: {} };
vm.runInNewContext(read("materials.js"), { module: materials, HubUI: ui });
const { renameItem, nameButton } = materials.exports;

test("El lápiz solo actualiza el nombre en la fila y el proyecto originales", async () => {
  const item = {
    id: "i1",
    project_id: "p1",
    name: 'Canto "V"',
    purchased: true,
    link: "https://example.test",
  };
  const edits = [],
    where = {};
  const db = {
    from(table) {
      assert.equal(table, "hub_project_material_items");
      return this;
    },
    update(patch) {
      edits.push({ ...patch });
      return this;
    },
    eq(key, value) {
      where[key] = value;
      return this;
    },
    select() {
      return this;
    },
    maybeSingle() {
      return { data: { id: "i1" } };
    },
  };
  assert.match(nameButton(item), /Canto &quot;V&quot;/);
  await assert.rejects(renameItem(db, item, "    "), /nombre/);
  await assert.rejects(renameItem(db, item, "a".repeat(161)), /160/);
  assert.equal(await renameItem(db, item, "  " + item.name), false);
  assert.equal(await renameItem(db, item, "  Canto verde  "), true);
  assert.deepEqual(where, { id: "i1", project_id: "p1", name: 'Canto "V"' });
  assert.deepEqual(edits, [{ name: "Canto verde" }]);
  assert.equal(item.link, "https://example.test");
  assert.equal(item.purchased, true);
  db.maybeSingle = () => ({ data: null });
  await assert.rejects(renameItem(db, item, "Conflicto"), /cambió/);
  db.maybeSingle = () => ({ error: { message: "error" } });
  await assert.rejects(renameItem(db, item, "Error"), /guardar/);
  assert.equal(item.name, "Canto verde");
});

test("Buscar por cliente y proyecto ignora tildes, mayúsculas y orden", () => {
  assert.equal(ui.matches("  diaz COCINA  ", "Cocina Las Condes", "Laura Díaz"), true);
  assert.equal(ui.matches("Díaz puerta", "Cocina Las Condes", "Laura Díaz"), false);
  assert.equal(ui.escape('A&B <x> "cliente"'), "A&amp;B &lt;x&gt; &quot;cliente&quot;");
});
test("La fecha local conserva el día y el año del taller", () => {
  assert.equal(ui.localDate(new Date(2026, 11, 31, 23, 55)), "2026-12-31");
  assert.equal(ui.due(ui.localDate()), "Hoy");
  assert.equal(ui.due(null), "Sin fecha");
});
test("Los botones bloquean dobles envíos y se recuperan tras un error", async () => {
  const attrs = new Map();
  const button = {
    disabled: false,
    getAttribute: (k) => attrs.get(k),
    setAttribute: (k, v) => attrs.set(k, v),
    removeAttribute: (k) => attrs.delete(k),
  };
  let calls = 0;
  const task = async () => {
    calls++;
    await Promise.resolve();
    throw Error("sin conexión");
  };
  const first = ui.busy(button, task);
  assert.equal(button.disabled, true);
  await ui.busy(button, task);
  await assert.rejects(first, /sin conexión/);
  assert.equal(calls, 1);
  assert.equal(button.disabled, false);
  assert.equal(attrs.size, 0);
});
test("Las listas largas se leen completas, en grupos de 100 proyectos", async () => {
  const ids = Array.from({ length: 101 }, (_, i) => i);
  const { data, error } = await ui.fetchRows(
    (group) => ({
      range: (from, to) => ({
        data: group.flatMap((id) => Array(11).fill(id)).slice(from, to + 1),
      }),
    }),
    ids,
  );
  assert.equal(error, null);
  assert.equal(data.length, 1111);
  assert.equal(data.at(-1), 100);
  const fail = await ui.fetchRows(() => ({
    range: () => ({ error: { message: "falló la consulta" } }),
  }));
  assert.equal(fail.data, null);
  assert.equal(fail.error.message, "falló la consulta");
});
const profile = {
  id: "encina",
  name: "Encina 15 mm",
  material: "Encina",
  thickness: 15,
  length: 3200,
  width: 1600,
  rotate: true,
};
test("El listado de compras agrupa por tablero y distingue el espesor", () => {
  const sheets = Array.from({ length: 5 }, () => ({ profile }));
  sheets.push({ profile: { ...profile, id: "encina18", name: "Encina 18 mm", thickness: 18 } });
  const rows = hubExportRows(sheets);
  assert.deepEqual(
    rows.map((r) => r.name),
    ["Encina 15 mm — 5 planchas", "Encina 18 mm — 1 plancha"],
  );
  assert.deepEqual(
    rows.map((r) => r.quantity),
    [5, 1],
  );
});
test("El ajuste de una pieza respeta giro, margen y ancho del disco", () => {
  const rotated = { length: 1300, width: 2900 };
  assert.equal(partFitsAtTrim(rotated, profile, 0, 3.2), true);
  assert.equal(partFitsAtTrim(rotated, profile, 0, 3.2, false), false);
  assert.equal(partFitsAtTrim({ length: 3200, width: 1600 }, profile, 0, 3.2), true);
  assert.equal(partFitsAtTrim({ length: 3200, width: 1600 }, profile, 10, 3.2), false);
  assert.equal(partFitsAtTrim({ length: 3199, width: 1500 }, profile, 0, 3.2), false);
});
for (const level of ["easy", "medium", "optimal"]) {
  test(
    "El plano " + level + " ubica seis piezas sin solaparse y separa la sobredimensionada",
    () => {
      const parts = Array.from({ length: 6 }, (_, id) => ({
        id,
        name: "Costado",
        length: 800,
        width: 400,
      }));
      parts.push({ id: 6, name: "No cabe", length: 4000, width: 3300 });
      const { out, oversized } = optimizeGroup({ parts }, profile, 0, 3.2, level);
      assert.equal(out.length, 1);
      assert.deepEqual(
        oversized.map((p) => p.id),
        [6],
      );
      const placed = out[0].parts;
      assert.deepEqual(placed.map((p) => p.id).sort(), [0, 1, 2, 3, 4, 5]);
      for (const [i, p] of placed.entries()) {
        assert.ok(
          p.x >= 0 && p.y >= 0 && p.x + p.cutW <= profile.length && p.y + p.cutH <= profile.width,
        );
        for (const q of placed.slice(0, i)) {
          const gap = Math.max(
            q.x - p.x - p.cutW,
            p.x - q.x - q.cutW,
            q.y - p.y - p.cutH,
            p.y - q.y - q.cutH,
          );
          assert.ok(gap >= 3.2 - 1e-6);
        }
      }
    },
  );
}
test("Todas las referencias locales de las páginas apuntan a archivos existentes", () => {
  for (const file of ["index.html", "optimizador/index.html"]) {
    const html = read(file);
    for (const [, url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      if (!url || /^(https?:|#|mailto:|\/)/.test(url)) continue;
      const local = decodeURIComponent(url.split(/[?#]/)[0]);
      assert.ok(
        readFileSync(
          path.resolve(
            __dirname,
            "..",
            path.dirname(file),
            local,
            local.endsWith("/") ? "index.html" : "",
          ),
        ).length,
        url,
      );
    }
  }
});

const notices = { exports: {} };
vm.runInNewContext(read("notices.js"), { module: notices, HubUI: ui });
const { buildFeed, label, day } = notices.exports;
const me = "f37dba2d-0000-4d1b-b54b-ad196fc9881b";
const fixture = {
  projects: [{ id: 1, status: "planned", start_date: "2026-12-01", delivery_date: "2026-12-20" }],
  signals: [
    {
      id: "a",
      project_id: 1,
      created_by: "other",
      description: "Revisar @[Ana](" + me + ")",
      created_at: "2026-12-02",
      signal_type: "alert",
    },
  ],
  requests: [],
  people: [],
};
test("Una mención funciona con alertas silenciadas y no duplica la alerta", () => {
  for (const prefs of [{}, { alert: false }]) {
    const feed = buildFeed(fixture, me, prefs, "2026-12-03");
    assert.equal(feed.length, 1);
    assert.equal(feed[0].type, "mention");
  }
  assert.equal(label(fixture.signals[0].description), "Revisar @Ana");
  assert.equal(buildFeed(fixture, me, { alert: false, mention: false }, "2026-12-03").length, 0);
  assert.equal(buildFeed(fixture, "other", {}, "2026-12-03").length, 0);
});
test("El Gantt solo avisa después del último día, distingue una entrega y respeta Listo", () => {
  const data = { ...fixture, signals: [] };
  assert.equal(day(new Date("2026-12-11T01:15:00Z")), "2026-12-10");
  assert.equal(buildFeed(data, me, {}, "2026-12-10").length, 0);
  assert.equal(buildFeed(data, me, {}, "2026-12-11")[0].type, "stage");
  assert.equal(buildFeed(data, me, {}, "2026-12-21").length, 2);
  data.signals = [{ project_id: 1, signal_type: "ready" }];
  assert.equal(buildFeed(data, me, {}, "2026-12-21").length, 1);
  assert.equal(buildFeed(data, me, { delivery: false }, "2026-12-21").length, 0);
});
test("Una importación produce un solo aviso de compra y respeta las preferencias", () => {
  const row = {
    project_id: 1,
    actor_id: "other",
    event_text: "Agregó el material Encina",
    created_at: "2026-12-03T12:10:00Z",
  };
  const data = { ...fixture, signals: [], requests: [row, row, { ...row, actor_id: me }] };
  const feed = buildFeed(data, me, {}, "2026-12-03");
  assert.equal(feed.length, 1);
  assert.match(feed[0].message, /2 materiales/);
  assert.equal(buildFeed(data, me, { material: false }, "2026-12-03").length, 0);
});

test("Calendario separa coincidencias incluso en el día de entrega y reutiliza filas libres", () => {
  const { days, bars } = ui.calendarWeek("2026-12-28", [
    { from: "2026-12-01", to: "2026-12-31" },
    { from: "2026-12-31", to: "2026-12-31" },
    { from: "2027-01-01", to: "2027-01-04" },
    { from: "2027-01-04", to: "2027-01-05" },
  ]);
  assert.equal(days[6], "2027-01-03");
  assert.deepEqual(
    Array.from(bars, (x) => [x.start, x.end, x.lane]),
    [
      [0, 3, 0],
      [3, 3, 1],
      [4, 6, 0],
    ],
  );
});
test("El calendario conserva una instalación programada aunque el proyecto siga en venta", () => {
  const p = {
    status: "backlog",
    start_date: "2026-12-01",
    delivery_date: "2026-12-31",
    stage_timelines: { done: { start_date: "2026-12-17", end_date: "2026-12-18" } },
  };
  const r = ui.stageTimelineFor(p).done;
  const { bars } = ui.calendarWeek("2026-12-14", [{ from: r.start_date, to: r.end_date }]);
  assert.equal(bars[0].start, 3);
  assert.equal(bars[0].end, 4);
  assert.equal(p.status, "backlog");
});

test("Tandas independientes, sin rellenar huecos ni perder fechas en otras etapas", () => {
  const first = { start_date: "2026-12-10", end_date: "2026-12-11" },
    second = { start_date: "2026-12-23", end_date: "2026-12-24" };
  const project = {
    start_date: "2026-12-01",
    delivery_date: "2026-12-31",
    stage_timelines: {
      in_progress: ui.stageRange([first, second]),
      done: ui.stageRange([second, first]),
    },
  };
  const ranges = ui.stageTimelineFor(project);
  assert.equal(ranges.done.end_date, second.end_date);
  assert.equal(ranges.done.start_date, first.start_date);
  const parts = ui.stageParts(ranges.in_progress);
  assert.equal(
    ui.calendarWeek(
      "2026-12-14",
      parts.map((r) => ({ from: r.start_date, to: r.end_date })),
    ).bars.length,
    0,
  );
  parts[1].start_date = "2026-12-22";
  ranges.in_progress = ui.stageRange(parts);
  const saved = ui.stageTimelineFor({
    ...project,
    stage_timelines: JSON.parse(JSON.stringify(ranges)),
  });
  assert.equal(saved.in_progress.parts[1].start_date, "2026-12-22");
  assert.equal(saved.in_progress.parts[0].end_date, first.end_date);
  assert.equal(saved.done.parts[0].start_date, second.start_date);
  assert.equal(ui.stageRange(parts.slice(0, 1)).end_date, first.end_date);
  assert.throws(() => ui.stageRange([]));
  assert.throws(() => ui.stageRange([{ start_date: second.start_date, end_date: first.end_date }]));
});

test("El nombre de una tanda sobrevive al dividir, cambiar fechas y volver a una sola", () => {
  const project = { start_date: "2026-12-01", delivery_date: "2026-12-31" };
  const readParts = (parts) =>
    ui.stageParts(
      ui.stageTimelineFor({
        ...project,
        stage_timelines: { in_progress: JSON.parse(JSON.stringify(ui.stageRange(parts))) },
      }).in_progress,
    );
  const a = { start_date: "2026-12-01", end_date: "2026-12-05", name: "  cocina  " };
  const b = { start_date: "2026-12-10", end_date: "2026-12-15", name: "closets" };
  const single = readParts([a]);
  assert.equal(single[0].name, "cocina");
  const both = readParts([...single, b]);
  assert.equal(both[1].name, "closets");
  assert.equal(readParts([{ ...both[1], start_date: "2026-12-11" }])[0].name, "closets");
  assert.equal(readParts([{ ...a, name: "  " }])[0].name, undefined);
});

test("Inicio, venta e instalación se reflejan en el Gantt sin alterar las tandas posteriores", () => {
  const p = {
    start_date: "2026-12-01",
    sale_date: "2026-12-12",
    delivery_date: "2026-12-30",
    stage_timelines: {
      installation_start: "2026-12-19",
      done: ui.stageRange([
        { name: "closets", start_date: "2026-12-26", end_date: "2026-12-29" },
        { name: "cocina", start_date: "2026-12-20", end_date: "2026-12-22" },
      ]),
    },
  };
  const t = ui.stageTimelineFor(p);
  assert.equal(t.backlog.start_date, p.start_date);
  assert.equal(t.backlog.end_date, p.sale_date);
  assert.equal(t.planned.start_date, p.sale_date);
  assert.equal(t.done.start_date, ui.installationStart(p));
  assert.equal(t.done.parts[0].start_date, "2026-12-26");
  assert.equal(t.done.parts[1].name, "cocina");
  assert.equal(ui.validMilestones(p, "2026-12-31"), false);
  assert.equal(ui.validMilestones(p, "2026-12-11"), false);
  assert.equal(ui.validMilestones(p, p.sale_date), true);
  assert.equal(ui.installationStart({ stage_timelines: { done: t.done } }), "2026-12-19");
  assert.equal(ui.installationStart({}), "");
});

test("Listo cierra Desarrollo en el día chileno sin adelantar Fabricación", () => {
  const p = { status: "planned", start_date: "2026-12-01", sale_date: "2026-12-08",
    delivery_date: "2026-12-30", stage_timelines: { installation_start: "2026-12-26" } };
  const before = ui.stageTimelineFor(p);
  for (const day of ["10", "21"]) {
    const saved = ui.readyTimeline(p, "2026-12-" + (+day + 1) + "T01:00:00Z");
    const after = ui.stageTimelineFor({ ...p, stage_timelines: saved });
    assert.equal(after.planned.end_date, "2026-12-" + day);
    assert.equal(after.planned.start_date, p.sale_date);
    assert.deepEqual(after.in_progress, before.in_progress);
    assert.deepEqual(after.done, before.done);
  }
});

test("Cerrar Diseño conserva la fecha comercial y el inicio de Desarrollo", () => {
  const p = { status: "backlog", start_date: "2026-12-01", sale_date: "2026-12-12",
    delivery_date: "2026-12-30" };
  const saved = ui.readyTimeline(p, "2026-12-08T16:00:00Z");
  const t = ui.stageTimelineFor({ ...p, stage_timelines: saved });
  assert.equal(t.backlog.end_date, "2026-12-08");
  assert.equal(t.planned.start_date, p.sale_date);
});

test("Listo conserva tandas previas y evita inventar fechas si hay tandas futuras", () => {
  const p = { status: "in_progress", start_date: "2026-12-01", delivery_date: "2026-12-30",
    stage_timelines: { in_progress: ui.stageRange([
      { name: "Cocina", start_date: "2026-12-09", end_date: "2026-12-11" },
      { name: "Closets", start_date: "2026-12-14", end_date: "2026-12-21" },
    ]) } };
  const saved = ui.readyTimeline(p, "2026-12-16T15:00:00Z");
  assert.deepEqual(saved.in_progress.parts[0], p.stage_timelines.in_progress.parts[0]);
  assert.equal(saved.in_progress.parts[1].name, "Closets");
  assert.equal(saved.in_progress.parts[1].end_date, "2026-12-16");
  assert.equal(ui.readyTimeline(p, "2026-12-12T15:00:00Z"), null);
  assert.equal(ui.readyTimeline({ ...p, delivery_date: null }, "2026-12-16T15:00:00Z"), null);
});

test("Gantt: entrega vencida fuera del periodo, barra histórica y exclusión de archivados", () => {
  const source = read("projects.js");
  const project = { id: "p", status: "planned", name: "Cocina",
    start_date: "2026-12-01", delivery_date: "2026-12-07" };
  const context = {
    Date: class extends Date { constructor(...args) { super(...(args.length ? args : [2026, 11, 16])); } },
    projects: [project, { ...project, name: "Archivado", archived_at: "2026-12-08" }],
    HubUI: ui, readOnly: false, ganttScale: "week", prefs: { week: 12, day: 14 },
    periodOptions: { week: [12], day: [14] }, shiftPeriods: 0, ganttMotion: "",
    ganttStageFilter: "all", expandedGanttProjects: {}, stageTimelineFor: ui.stageTimelineFor,
    esc: String, dateISO: ui.localDate, parseDate: s => new Date(s + "T00:00:00"),
    safeColor: () => "#ffffff", STATUSES: ui.stages, projectActiveSignals: () => [], ganttSignalMarkup: () => "",
    stageFilter: () => "", ganttMarkerLegend: () => "", authUser: null,
  };
  const render = () => vm.runInNewContext(
    source.slice(source.indexOf("function stageDelay("), source.indexOf("function ganttSignalMarkup(")) +
    source.slice(source.indexOf("function startWeek("), source.indexOf("function stagePosition(")) +
    source.slice(source.indexOf("function overdueRow("), source.indexOf("function renderDetailHost(")) +
    "gantt()", context);
  for (const scale of ["day", "week"]) {
    context.ganttScale = scale;
    context.shiftPeriods = 0;
    const row = render();
    assert.match(row, /9 días de atraso/);
    assert.doesNotMatch(row, /Archivado|gantt-bar-label/);
    context.shiftPeriods = scale === "day" ? -11 : -2;
    assert.match(render(), /gantt-bar-label/);
    assert.doesNotMatch(render(), /gantt-overdue/);
  }
  context.shiftPeriods = 0;
  project.delivery_date = "2026-12-31";
  project.stage_timelines = { planned: ui.stageRange([
    { start_date: "2026-12-03", end_date: "2026-12-05" },
    { start_date: "2026-12-08", end_date: "2026-12-15" },
  ]) };
  assert.match(render(), /Etapa 2: Desarrollo .*1 día de atraso/);
  assert.doesNotMatch(render(), /gantt-overdue/);
  project.stage_timelines.planned.parts[1].end_date = "2026-12-16";
  assert.doesNotMatch(render(), /is-late/);
  project.stage_timelines.planned.parts[1].end_date = "2026-12-12";
  context.ganttStageFilter = "planned";
  assert.match(render(), /4 días de atraso/);
  context.ganttStageFilter = "all";
  context.projectActiveSignals = () => [{signal_type: "ready"}];
  assert.doesNotMatch(render(), /is-late/);
  context.projectActiveSignals = () => [];
  project.status = "in_progress";
  assert.doesNotMatch(render(), /is-late/);
});

test("Solo administración puede simular vistas. Taller queda en lectura incluso con vista previa almacenada", () => {
  const code = read("hub.js");
  const toggle = { replaceChildren(o){ this.options = [o]; }, add(o){ this.options.push(o); } };
  const context = {
    HubUI: {}, viewToggle: toggle, viewPreview: {}, document: { body: { classList: { toggle(){} } } },
    Option: function(name,value){ this.value = value; }, PREVIEW_KEY: "view",
    sessionStorage: {getItem: () => "admin"},
  };
  vm.runInNewContext(code.slice(code.indexOf("HubUI.visibleProjects ="),code.indexOf("window.HubAccessPreview =")) + code.slice(code.indexOf("function updateAccessPreview"),code.indexOf("function updateProfilePreviewControls")),context);
  for (const hub_role of ["maestro","ayudante","admin","diseñador"]) {
    context.setAccessPreviewUser("supabase",{app_metadata:{hub_role}},[{role_key:"diseñador",name:"Diseñador"}]);
    assert.equal(context.previewEligible, hub_role === "admin");
    assert.equal(context.workshop, ["maestro","ayudante"].includes(hub_role));
    const projects = ["backlog","planned","in_progress","done"].map(status => ({status}));
    assert.deepEqual(context.HubUI.visibleProjects(projects), context.workshop ? projects.slice(1) : projects);
  }
});
test("Taller solo recibe planos y documentos finales, sin cotizaciones", () => {
  const base = ui.baseFile;
  for(const category of ["rectificacion","foto_video"]) assert.equal(base({category}), true);
  assert.equal(base({category:"otro",original_name:"Cotización.pdf"}), true);
  assert.equal(base({category:"plano",original_name:"Plano.pdf"}), false);
});
