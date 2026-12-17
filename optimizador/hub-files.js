"use strict";

function hubFileName(kind) {
  const project = activeProject?.name?.trim() || "Proyecto RECSA";
  return kind === "pdf" ? "PLANO DE CORTE - " + project + ".pdf" : project + " - listado separado.xlsx";
}

async function hubCutPdf(status) {
  if (!window.PDFLib) {
    await new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js";
      script.onload = resolve;
      script.onerror = () => reject(Error("No se pudo cargar el generador PDF. Revisa tu conexión."));
      document.head.append(script);
    });
  }
  const pdf = await PDFLib.PDFDocument.create();
  const colors = printGroupColors(false);
  const canvas = document.createElement("canvas");
  canvas.width = 3200;
  canvas.height = 2263;
  const ctx = canvas.getContext("2d");
  // El mismo orden y contador por perfil que en la vista de tableros.
  const batches = hubExportGroups(sheets);
  const pages = batches.flatMap((batch, group) =>
    batch.sheets.map((s, i) => ({ s, i, group, total: batch.sheets.length })),
  );
  for (const { s, i, group, total } of pages) {
    const counter = "Plancha " + (i + 1) + " / " + total;
    const material = s.profile.name || s.profile.material || "Tablero";
    status.textContent = material + " · " + counter;
    const svg = printSheetSvg(s, i, total, colors);
    const [, w, h] = svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/);
    const scale = Math.min(3100 / w, 1900 / h);
    const width = Math.round(w * scale), height = Math.round(h * scale);
    const sized = svg.replace("<svg ", '<svg width="' + width + '" height="' + height + '" font-family="Arial" ');
    const url = URL.createObjectURL(new Blob([sized], { type: "image/svg+xml" }));
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(image, (3200 - width) / 2, 220 + (1900 - height) / 2);
    } finally {
      URL.revokeObjectURL(url);
    }
    ctx.fillStyle = "#19334b";
    ctx.font = "bold 56px Arial";
    ctx.fillText(activeProject?.name || "Proyecto RECSA", 55, 78, 2400);
    ctx.fillText(counter, 2530, 78, 610);
    ctx.font = "bold 46px Arial";
    ctx.fillText(material + " · " + s.profile.thickness + " mm", 55, 145, 1460);
    ctx.font = "38px Arial";
    ctx.fillText(s.L + " × " + s.W + " mm · " + s.parts.length + " piezas" +
      (s.trimless ? " · Sin recorte perimetral" : ""), 1550, 145, 910);
    ctx.font = "bold 38px Arial";
    ctx.fillText("Material " + (group + 1) + " de " + batches.length, 2530, 145, 610);
    const groups = colors.filter(c => s.parts.some(p => norm(p.group) === c.key));
    ctx.font = "34px Arial";
    groups.forEach((group, j) => {
      const cell = 3090 / groups.length, x = 55 + j * cell;
      ctx.fillStyle = group.color;
      ctx.fillRect(x, 178, 30, 30);
      ctx.fillStyle = "#19334b";
      ctx.fillText(group.label, x + 42, 206, cell - 50);
    });
    ctx.fillText("RECSA · Plano de corte · Ejes discontinuos: cortes a lo largo completo de la plancha", 55, 2210);
    const page = pdf.addPage([842, 595]);
    const jpeg = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.96));
    if (!jpeg) throw Error("No se pudo generar el plano.");
    page.drawImage(await pdf.embedJpg(await jpeg.arrayBuffer()), { width: 842, height: 595 });
  }
  return new Blob([await pdf.save()], { type: "application/pdf" });
}

async function uploadHubFile(cloud, projectId, userId, kind, status) {
  const isPdf = kind === "pdf";
  const blob = isPdf ? await hubCutPdf(status) : await downloadSegmentedExcel(status, true);
  if (!blob?.size) throw Error("No se pudo generar el archivo.");
  if (blob.size > 50 * 1024 * 1024) throw Error("El archivo supera el límite de 50 MB.");
  const path = projectId + "/" + crypto.randomUUID() + (isPdf ? ".pdf" : ".xlsx");
  const bucket = cloud.storage.from("hub-project-files");
  status.textContent = "Subiendo archivo…";
  const result = await bucket.upload(path, blob, { contentType: blob.type });
  if (result.error) throw result.error;
  const meta = await cloud.from("hub_project_files").insert({
    project_id: projectId, original_name: hubFileName(kind), storage_path: path,
    category: isPdf ? "plano" : "otro", category_label: isPdf ? "" : "Listado de piezas",
    content_type: blob.type, size_bytes: blob.size, uploaded_by: userId,
  });
  if (meta.error) {
    await bucket.remove([path]);
    throw meta.error;
  }
}
