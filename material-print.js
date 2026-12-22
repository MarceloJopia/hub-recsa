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

  async function build(name, items) {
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
    download(button, project, list) {
      if (!project || !list.length) return;
      const name = project.name || "Proyecto";
      const items = list.map(({ name, purchased }) => ({ name, purchased }));
      return HubUI.busy(button, async () => {
        try {
          const bytes = await build(name, items);
          const link = document.createElement("a");
          link.href = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
          link.download = "LISTA DE MATERIALES - " + name.replace(/[\\/:*?"<>|]/g, "-") + ".pdf";
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 60000);
        } catch {
          HubUI.notify("No se pudo generar el PDF. Vuelve a intentarlo.", true);
        }
      });
    }
  };
})();
