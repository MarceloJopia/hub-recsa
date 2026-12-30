(() => {
  "use strict";
  let loading;
  function loadPdf() {
    if (window.PDFLib) return Promise.resolve(window.PDFLib);
    if (!loading) loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js";
      script.onload = () => resolve(window.PDFLib);
      script.onerror = () => { loading = null; reject(new Error("PDF no disponible")); };
      document.head.append(script);
    });
    return loading;
  }

  async function build(name, items, summary) {
    const { PDFDocument, PageSizes } = await loadPdf();
    const pdf = await PDFDocument.create();
    pdf.setTitle(name);
    const [width, height] = PageSizes.A4;
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(width * 3);
    canvas.height = Math.ceil(height * 3);
    const ctx = canvas.getContext("2d");
    ctx.scale(3, 3);
    const left = 36, right = width - left, divider = left + 86, bottom = height - 55;
    const ink = "#162f44";
    function lines(text, max) {
      const result = [];
      let line = "";
      for (const word of text.trim().split(/\s+/)) {
        if (line && ctx.measureText(line + " " + word).width > max) {
          result.push(line);
          line = "";
        }
        if (line) line += " ";
        for (const char of word) {
          if (ctx.measureText(line + char).width > max) {
            result.push(line);
            line = "";
          }
          line += char;
        }
      }
      return [...result, line];
    }
    function rule(x, y, x2, y2) {
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    if (summary) {
      const teal = "#006e78", muted = "#4b6478", edge = "#c4d2dc";
      const date = new Date().toLocaleDateString("es-CL");
      const span = right - left;
      const write = (str, x, y, font = "12px Arial", color = ink) => {
        ctx.font = font;
        ctx.fillStyle = color;
        ctx.fillText(str, x, y);
      };
      function wrap(value, max, font = "12px Arial") {
        ctx.font = font;
        return (String(value || "").trim() || "Por definir").split(/\r?\n/).flatMap(t => lines(t, max));
      }
      const title = wrap(name, span, "bold 20px Arial");
      const short = title.length > 1 ? title[0] + "…" : title[0];
      let y;
      function start() {
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, width + 1, height + 1);
        ctx.strokeStyle = edge;
        ctx.lineWidth = 0.7;
        write("HUB RECSA    /    RESUMEN DE PROYECTO", left, 40, "bold 10px Arial", teal);
        write(date, right - 56, 40, "10px Arial", muted);
        rule(left, 51, right, 51);
        y = 63;
        if (pdf.getPageCount()) {
          write(short, left, y + 10, "bold 12px Arial");
          y += 21;
        }
      }
      async function finish() {
        rule(left, bottom + 12, right, bottom + 12);
        write("Recsa   /   Proyectos", left, height - 24, "10px Arial", muted);
        write("Página " + (pdf.getPageCount() + 1), right - 52, height - 24, "10px Arial", muted);
        const img = await pdf.embedPng(canvas.toDataURL("image/png"));
        pdf.addPage([width, height]).drawImage(img, { x: 0, y: 0, width, height });
      }
      async function space(n) {
        if (y + n <= bottom) return;
        await finish();
        start();
      }
      function heading(label) {
        write(label, left, y + 20, "bold 14px Arial", teal);
        y += 30;
      }
      start();
      for (const line of title) {
        await space(25);
        write(line, left, y + 18, "bold 20px Arial");
        y += 25;
      }
      for (const [label, value] of [["Cliente", summary.client], ["Dirección", summary.address]]) {
        const parts = wrap(value, span - 75);
        for (const [i, line] of parts.entries()) {
          await space(18);
          if (!i) write(label, left, y + 14, "bold 11px Arial", muted);
          write(line, left + 75, y + 14);
          y += 18;
        }
      }
      await space(66);
      ctx.fillStyle = "#edf4f7";
      ctx.fillRect(left, y + 12, span, 47);
      ["Inicio", "Venta", "Inicio instalación", "Entrega"].forEach((label, i) => {
        const x = left + 11 + i * span / 4;
        const day = summary.dates[i]?.slice(0, 10).split("-").reverse().join("-");
        write(label, x, y + 29, "10px Arial", muted);
        write(day || "Por definir", x, y + 47, "bold 12px Arial");
      });
      y += 66;
      await space(48);
      heading("Descripción");
      for (const line of wrap(summary.description?.trim() || "Sin descripción.", span)) {
        await space(17);
        write(line, left, y + 12);
        y += 17;
      }
      async function table(label, headers, rows, split, empty) {
        function header() {
          heading(label);
          ctx.fillStyle = "#e8f1f3";
          ctx.fillRect(left, y, span, 23);
          write(headers[0], left + 9, y + 15, "bold 10px Arial");
          write(headers[1], left + split + 9, y + 15, "bold 10px Arial");
          y += 23;
        }
        if (!rows.length) {
          await space(52);
          heading(label);
          write(empty, left, y + 12, "12px Arial", muted);
          y += 22;
          return;
        }
        let needsHeader = true;
        for (const [key, value] of rows) {
          const check = typeof key === "boolean";
          const a = check ? [] : wrap(key, split - 18);
          const b = wrap(value, span - split - 18);
          const n = Math.max(a.length, b.length);
          for (let i = 0; i < n;) {
            const needed = Math.min(630, (n - i) * 16 + 12);
            if (y + needed + (needsHeader ? 53 : 0) > bottom) {
              await finish();
              start();
              needsHeader = true;
            }
            if (needsHeader) header();
            needsHeader = false;
            const top = y;
            if (check && !i) {
              const x = left + split / 2 - 6;
              ctx.strokeStyle = ink;
              ctx.strokeRect(x, y + 8, 12, 12);
              if (key) {
                ctx.lineWidth = 1.8;
                rule(x + 2, y + 14, x + 5, y + 17);
                rule(x + 5, y + 17, x + 10, y + 10);
                ctx.lineWidth = 0.7;
              }
              ctx.strokeStyle = edge;
            }
            y += 6;
            while (i < n && y + 22 <= bottom) {
              if (a[i]) write(a[i], left + 9, y + 12);
              if (b[i]) write(b[i], left + split + 9, y + 12);
              y += 16;
              i++;
            }
            y += 6;
            rule(left + split, top, left + split, y);
            rule(left, y, right, y);
          }
        }
      }
      await table("Materiales del proyecto", ["Sector", "Material o color"],
        summary.definitions.map(d => [d.sector, d.colors]), 160, "Sin materiales definidos.");
      const bought = items.filter(item => item.purchased).length;
      await table("Lista de compras" + (items.length ? "   ·   " + bought + " de " + items.length + " comprados" : ""),
        ["Comprado", "Artículo"], items.map(item => [!!item.purchased, item.name]), 78, "Sin artículos en la lista.");
      await finish();
      return pdf.save();
    }
    ctx.font = "bold 20px Arial";
    const title = lines(name, right - left);
    ctx.font = "14px Arial";
    const rows = items.map(item => ({
      text: lines(item.name, right - divider - 22), checked: item.purchased
    }));
    const bought = items.filter(item => item.purchased).length;
    const date = new Date().toLocaleDateString("es-CL");
    let i = 0;
    while (i < rows.length) {
      ctx.fillStyle = "white";
      ctx.fillRect(0, 0, width + 1, height + 1);
      ctx.fillStyle = ink;
      ctx.font = "bold 11px Arial";
      ctx.fillText("HUB RECSA   /   LISTA DE MATERIALES", left, 42);
      ctx.fillText(date, right - ctx.measureText(date).width, 42);
      ctx.font = "bold 20px Arial";
      title.forEach((line, n) => ctx.fillText(line, left, 72 + n * 24));
      const top = 64 + title.length * 24;
      ctx.fillStyle = "#e9eff3";
      ctx.fillRect(left, top, right - left, 30);
      ctx.fillStyle = ink;
      ctx.font = "bold 12px Arial";
      ctx.fillText("Comprado", left + 12, top + 19);
      ctx.fillText("Material", divider + 11, top + 19);
      let y = top + 30;
      ctx.strokeStyle = "#8795a0";
      ctx.lineWidth = 0.7;
      rule(left, y, right, y);
      ctx.font = "14px Arial";
      while (i < rows.length) {
        const row = rows[i];
        const h = Math.max(36, 18 * row.text.length + 14);
        if (y + h > bottom) {
          if (y === top + 30) throw new Error("Texto demasiado largo");
          break;
        }
        const x = left + 35, mid = y + h / 2;
        ctx.save();
        ctx.strokeStyle = "#222";
        ctx.lineWidth = 1;
        ctx.strokeRect(x, mid - 8, 16, 16);
        if (row.checked) {
          ctx.lineWidth = 2;
          rule(x + 3, mid, x + 7, mid + 4);
          rule(x + 7, mid + 4, x + 14, mid - 5);
        }
        ctx.restore();
        row.text.forEach((line, n) => ctx.fillText(line, divider + 11, y + 22 + n * 18));
        y += h;
        rule(left, y, right, y);
        i++;
      }
      rule(divider, top, divider, y);
      ctx.strokeRect(left, top, right - left, y - top);
      ctx.font = "11px Arial";
      ctx.fillText(`${bought} de ${items.length} comprados al imprimir`, left, height - 30);
      ctx.fillText("Página " + (pdf.getPageCount() + 1), right - 58, height - 30);
      const image = await pdf.embedPng(canvas.toDataURL("image/png"));
      pdf.addPage([width, height]).drawImage(image, { x: 0, y: 0, width, height });
    }
    return pdf.save();
  }

  window.MaterialPrint = {
    button: count => `<button type="button" class="print-materials" data-action="print-materials"
      title="Descargar listado en PDF para imprimir" ${count ? "" : "disabled"}>Imprimir listado</button>`,
    download(button, project, list, summary) {
      if (!project || (!summary && !list.length)) return;
      const name = project.name || "Proyecto";
      const items = list.map(({ name, purchased }) => ({ name, purchased }));
      return HubUI.busy(button, async () => {
        try {
          const bytes = await build(name, items, summary);
          const link = document.createElement("a");
          link.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
          link.download = (summary ? "RESUMEN DE PROYECTO - " : "LISTA DE MATERIALES - ") + name.replace(/[\\/:*?"<>|]/g, "-") + ".pdf";
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        } catch {
          HubUI.notify("No se pudo generar el PDF. Vuelve a intentarlo.", true);
        }
      });
    }
  };
})();
