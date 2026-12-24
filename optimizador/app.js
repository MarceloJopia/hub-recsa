const { partFitsAtTrim, fitsWithoutTrim, optimizeGroup, hubExportGroups, hubExportRows } =
  window.RecsaCuts;
const $ = (s) => document.querySelector(s),
  cols = [
    "Grupo",
    "Módulo",
    "Nombre de pieza",
    "Material",
    "Espesor",
    "Cantidad",
    "Largo",
    "Ancho",
  ];
let sourceExcelBase64 = null,
  editedCells = {},
  raw = [],
  sheets = [],
  placed = [],
  profiles = loadProfiles(),
  groupChoices = {},
  excludedGroups = {},
  excludedMaterials = {},
  pieceOverrides = {},
  editingPieceId = null,
  editingListedRow = null,
  workflowStep = 1,
  active = 0,
  editingId = null,
  pendingPlan = null,
  manualMode = false,
  manualProfileId = null,
  manualPreviewMarker = null,
  manualResultsMarker = null;
const file = $("#file"),
  run = $("#optimize");
function loadProfiles() {
  try {
    return JSON.parse(localStorage.getItem("recsa-board-profiles") || "[]");
  } catch {
    return [];
  }
}
function profileToCloud(p) {
  return {
    id: String(p.id),
    name: String(p.name),
    material: String(p.material),
    thickness: num(p.thickness),
    length: num(p.length),
    width: num(p.width),
    rotate: !!p.rotate,
    updated_at: new Date().toISOString(),
  };
}
function profileFromCloud(p) {
  return {
    id: String(p.id),
    name: String(p.name),
    material: String(p.material),
    thickness: Number(p.thickness),
    length: Number(p.length),
    width: Number(p.width),
    rotate: !!p.rotate,
  };
}
function setProfileSyncStatus(text, isError = false) {
  const node = $("#profileSyncStatus");
  if (node) {
    node.textContent = text;
    node.classList.toggle("error", isError);
  }
}
function persistProfiles(changed) {
  try {
    localStorage.setItem("recsa-board-profiles", JSON.stringify(profiles));
  } catch {
    $("#message").textContent = "No se pudieron guardar los perfiles en este navegador.";
    return false;
  }
  const cloud = window.recsaSupabase;
  if (cloud && changed)
    cloud
      .from("board_profiles")
      .upsert([profileToCloud(changed)], { onConflict: "id" })
      .then(({ error }) => {
        if (error)
          setProfileSyncStatus(
            "No se pudo guardar en la biblioteca compartida. El cambio quedó solo en este equipo hasta recuperar conexión.",
            true,
          );
        else
          setProfileSyncStatus(
            "Biblioteca compartida actualizada. Los demás equipos la recibirán al actualizar.",
            false,
          );
      });
  return true;
}
let profileSyncInProgress = false;
async function syncSharedProfiles(migrateLocal = false) {
  const cloud = window.recsaSupabase;
  if (!cloud) {
    setProfileSyncStatus("No se pudo iniciar Supabase; los perfiles quedan en este equipo.", true);
    return;
  }
  if (
    profileSyncInProgress ||
    manualMode ||
    document.activeElement?.closest(".profile-picker, #profileForm")
  )
    return;
  profileSyncInProgress = true;
  try {
    let { data, error } = await cloud
      .from("board_profiles")
      .select("*")
      .order("name", { ascending: true });
    if (error) throw error;
    let remote = data || [];
    if (migrateLocal) {
      const ids = new Set(remote.map((p) => String(p.id))),
        localOnly = loadProfiles().filter((p) => !ids.has(String(p.id)));
      if (localOnly.length) {
        const result = await cloud
          .from("board_profiles")
          .upsert(localOnly.map(profileToCloud), { onConflict: "id" });
        if (result.error) throw result.error;
        const refreshed = await cloud
          .from("board_profiles")
          .select("*")
          .order("name", { ascending: true });
        if (refreshed.error) throw refreshed.error;
        remote = refreshed.data || [];
      }
    }
    if (manualMode) return;
    const incoming = remote.map(profileFromCloud);
    const unchanged = JSON.stringify(incoming) === JSON.stringify(profiles);
    profiles = incoming;
    try {
      localStorage.setItem("recsa-board-profiles", JSON.stringify(profiles));
    } catch {}
    setProfileSyncStatus(
      "Biblioteca compartida · " +
        profiles.length +
        " tableros · se actualiza automáticamente entre equipos.",
      false,
    );
    if (!unchanged) renderProfiles();
  } catch (error) {
    console.error("No se pudo sincronizar la biblioteca de tableros:", error);
    setProfileSyncStatus(
      "No se pudo acceder a la tabla compartida. Ejecuta la configuración SQL de Supabase y vuelve a cargar.",
      true,
    );
  } finally {
    profileSyncInProgress = false;
  }
}
async function deleteSharedProfile(id) {
  const cloud = window.recsaSupabase;
  if (!cloud) return;
  const { error } = await cloud.from("board_profiles").delete().eq("id", String(id));
  if (error)
    setProfileSyncStatus(
      "No se pudo eliminar de la biblioteca compartida; revisa la conexión.",
      true,
    );
  else setProfileSyncStatus("Tablero eliminado de la biblioteca compartida.", false);
}
function encodeExcelBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
function decodeExcelBase64(value) {
  const binary = atob(value),
    bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}
function esc(v) {
  return String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}
function norm(v) {
  return String(v ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}
function num(v) {
  if (typeof v === "number") return v;
  let t = String(v ?? "")
    .trim()
    .replace(/\s/g, "")
    .replace(/\.(?=\d{3}(?:\D|$))/g, "")
    .replace(",", ".")
    .match(/-?\d+(?:\.\d+)?/);
  return t ? Number(t[0]) : NaN;
}
function sameThickness(a, b) {
  return Math.abs(num(a) - num(b)) < 0.001 || norm(a) === norm(b);
}
function pieceLabel(p) {
  const module = String(p.module || "").trim(),
    name = String(p.name || "").trim();
  return [module, name].filter(Boolean).join(" · ");
}
function wrapPieceLabel(text, maxChars) {
  const words = String(text || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean),
    tokens = [];
  for (const word of words) {
    if (word.length <= maxChars) {
      tokens.push(word);
      continue;
    }
    for (let i = 0; i < word.length; i += maxChars) tokens.push(word.slice(i, i + maxChars));
  }
  const lines = [];
  let line = "";
  for (const token of tokens) {
    if (line && line.length + 1 + token.length > maxChars) {
      lines.push(line);
      line = token;
    } else line += (line ? " " : "") + token;
  }
  if (line) lines.push(line);
  return lines;
}
function pieceLabelSvg(p, x, y, w, h, minFont, maxFont, fill = "#213a32") {
  const vertical = h > w * 1.5 && h > minFont * 4,
    boxW = vertical ? h : w,
    boxH = vertical ? w : h,
    cx = x + w / 2,
    cy = y + h / 2,
    pad = Math.min(boxW * 0.12, boxH * 0.12, minFont * 0.35);
  if (boxW < minFont * 2.2 || boxH < minFont * 1.6) return "";
  const availableW = Math.max(1, boxW - pad * 2),
    availableH = Math.max(1, boxH - pad * 2);
  let font = Math.min(maxFont, Math.max(minFont, boxH * 0.32)),
    lines = [];
  for (let attempt = 0; attempt < 20; attempt++) {
    const capacity = Math.max(3, Math.floor(availableW / (font * 0.62)));
    lines = wrapPieceLabel(pieceLabel(p), capacity);
    if (lines.length * font * 1.12 <= availableH || font <= minFont) break;
    font = Math.max(minFont, font - 1);
  }
  const lineHeight = font * 1.12,
    startY = cy - ((lines.length - 1) * lineHeight) / 2,
    tspans = lines
      .map((line, i) => `<tspan x="${cx}" y="${startY + i * lineHeight}">${esc(line)}</tspan>`)
      .join(""),
    textWidth = Math.max(...lines.map((line) => line.length)) * font * 0.58,
    backW = Math.min(availableW, textWidth + font * 0.9),
    backH = Math.min(availableH, lines.length * lineHeight + font * 0.55),
    back = `<rect x="${cx - backW / 2}" y="${cy - backH / 2}" width="${backW}" height="${backH}" rx="${font * 0.15}" fill="#fff" fill-opacity=".98"/>`;
  return `<g${vertical ? ` transform="rotate(-90 ${cx} ${cy})"` : ""}>${back}<text x="${cx}" y="${cy}" text-anchor="middle" dominant-baseline="middle" font-size="${font}" fill="${fill}">${tspans}</text></g>`;
}
function pieceColumns(rows) {
  const header = (rows[0] || []).map(norm),
    isGrouped = header.some((v) => v.includes("grupo")),
    ix = isGrouped
      ? {
          group: 0,
          module: 1,
          name: 2,
          material: 3,
          thickness: 4,
          quantity: 5,
          length: 6,
          width: 7,
        }
      : {
          group: -1,
          module: 0,
          name: 1,
          material: 2,
          thickness: 3,
          quantity: 4,
          length: 5,
          width: 6,
        };
  return ix;
}
function pieces(rows) {
  const out = [], ix = pieceColumns(rows);
  rows.slice(1).forEach((r, i) => {
    let q = num(r[ix.quantity]),
      l = num(r[ix.length]),
      w = num(r[ix.width]);
    if (![q, l, w].every(Number.isFinite) || q <= 0 || l <= 0 || w <= 0) return;
    for (let n = 0; n < Math.floor(q); n++) {
      const id = `${i + 2}-${n}`,
        piece = {
          id,
          group: ix.group >= 0 ? String(r[ix.group] ?? "").trim() : "",
          module: String(r[ix.module] ?? ""),
          name: String(r[ix.name] || `Pieza fila ${i + 2}`),
          material: String(r[ix.material] || "Sin material"),
          thickness: String(r[ix.thickness] || "Sin espesor"),
          length: l,
          width: w,
        };
      out.push({ ...piece, ...pieceOverrides[id] });
    }
  });
  return out;
}
function groupPieces() {
  let map = new Map();
  for (const p of pieces(raw).filter(
    (p) => (!p.group || !excludedGroups[norm(p.group)]) && !excludedMaterials[norm(p.material)],
  )) {
    let key = `${norm(p.material)}|||${norm(p.thickness)}`;
    if (!map.has(key))
      map.set(key, { key, material: p.material, thickness: p.thickness, parts: [] });
    map.get(key).parts.push(p);
  }
  return [...map.values()];
}
async function downloadSegmentedExcel(status, forHub = false) {
  status.hidden = false;
  status.className = "status";
  status.textContent = "Preparando Excel…";
  try {
    if (!raw.length || !sourceExcelBase64)
      throw Error("Carga el archivo .xlsx original en Piezas para conservar los colores y formatos.");
    if (!window.JSZip)
      throw Error("No se pudo cargar el procesador de Excel. Revisa tu conexión y recarga la página.");
    const zip = await JSZip.loadAsync(decodeExcelBase64(sourceExcelBase64));
    const parseXml = (text) => {
      const doc = new DOMParser().parseFromString(text, "application/xml");
      if (doc.getElementsByTagName("parsererror").length)
        throw Error("El archivo Excel contiene XML inválido.");
      return doc;
    };
    const xmlString = (doc) => new XMLSerializer().serializeToString(doc),
      ns = "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
      relNs = "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
      pkgRelNs = "http://schemas.openxmlformats.org/package/2006/relationships",
      ctNs = "http://schemas.openxmlformats.org/package/2006/content-types";
    const workbookDoc = parseXml(await zip.file("xl/workbook.xml").async("string")),
      relsDoc = parseXml(await zip.file("xl/_rels/workbook.xml.rels").async("string")),
      typesDoc = parseXml(await zip.file("[Content_Types].xml").async("string")),
      sharedFile = zip.file("xl/sharedStrings.xml"),
      sharedDoc = sharedFile ? parseXml(await sharedFile.async("string")) : null;
    const sharedValues = sharedDoc
      ? [...sharedDoc.getElementsByTagNameNS(ns, "si")].map((si) =>
          [...si.getElementsByTagNameNS(ns, "t")].map((t) => t.textContent).join(""),
        )
      : [];
    const local = (node) => node.localName || node.nodeName.split(":").pop(),
      children = (node, name) =>
        [...node.childNodes].filter((child) => child.nodeType === 1 && local(child) === name),
      normalizePath = (value) => {
        const result = [];
        for (const part of value.split("/")) {
          if (!part || part === ".") continue;
          if (part === "..") result.pop();
          else result.push(part);
        }
        return result.join("/");
      };
    const sheetsNode = workbookDoc.getElementsByTagNameNS(ns, "sheets")[0],
      sourceSheetNode = children(sheetsNode, "sheet")[0];
    if (!sourceSheetNode) throw Error("El archivo no contiene hojas de cálculo.");
    const relId =
        sourceSheetNode.getAttributeNS(relNs, "id") || sourceSheetNode.getAttribute("r:id"),
      sourceRel = children(relsDoc.documentElement, "Relationship").find(
        (rel) => rel.getAttribute("Id") === relId,
      );
    if (!sourceRel) throw Error("No se pudo localizar la hoja original.");
    const target = sourceRel.getAttribute("Target"),
      sourcePath = normalizePath(target.startsWith("/") ? target.slice(1) : "xl/" + target),
      sourceFile = zip.file(sourcePath);
    if (!sourceFile) throw Error("No se pudo abrir la hoja original.");
    const sourceDoc = parseXml(await sourceFile.async("string")),
      sourceRoot = sourceDoc.documentElement,
      sourceSheetData = sourceDoc.getElementsByTagNameNS(ns, "sheetData")[0],
      sourceRows = children(sourceSheetData, "row");
    const columnNumber = (ref) => {
        let letters =
            String(ref || "")
              .match(/[A-Z]+/i)?.[0]
              ?.toUpperCase() || "",
          number = 0;
        for (const char of letters) number = number * 26 + char.charCodeAt(0) - 64;
        return number;
      },
      columnLetters = (number) => {
        let out = "";
        while (number) {
          const remainder = (number - 1) % 26;
          out = String.fromCharCode(65 + remainder) + out;
          number = Math.floor((number - 1) / 26);
        }
        return out;
      },
      cellAt = (row, col) =>
        children(row, "c").find((cell) => columnNumber(cell.getAttribute("r")) === col);
    const parseCellRef = (ref) => {
      const match = String(ref || "").match(/^([A-Z]+)([0-9]+)/i);
      return match ? { col: columnNumber(match[1]), row: Number(match[2]) } : null;
    };
    const cellText = (cell) => {
      if (!cell) return "";
      const type = cell.getAttribute("t"),
        value = children(cell, "v")[0]?.textContent || "";
      if (type === "s") return sharedValues[Number(value)] || "";
      if (type === "inlineStr")
        return [...cell.getElementsByTagNameNS(ns, "t")].map((t) => t.textContent).join("");
      return value;
    };
    const headerKeys = [
      "grupo",
      "modulo",
      "nombre de pieza",
      "material",
      "espes",
      "cant",
      "largo",
      "ancho",
    ];
    let headerRow = null;
    for (const row of sourceRows) {
      const values = Array.from({ length: 8 }, (_, i) => norm(cellText(cellAt(row, i + 1))));
      if (headerKeys.filter((key) => values.some((value) => value.includes(key))).length >= 5) {
        headerRow = row;
        break;
      }
    }
    if (!headerRow) throw Error("No se encontró la fila de encabezados en la hoja original.");
    const sourceMergeRefs = children(
      children(sourceRoot, "mergeCells")[0] || sourceRoot,
      "mergeCell",
    )
      .map((node) => node.getAttribute("ref"))
      .filter(Boolean);
    const headerNumber = Number(headerRow.getAttribute("r")),
      rowsByNumber = new Map(sourceRows.map((row) => [Number(row.getAttribute("r")), row])),
      hasGroup = norm(cellText(cellAt(headerRow, 1))).includes("grupo"),
      moduleCol = hasGroup ? 1 : 0,
      materialCol = hasGroup ? 3 : 2,
      thicknessCol = hasGroup ? 4 : 3,
      data = raw
        .slice(1)
        .map((row, index) => ({ row, sourceRow: rowsByNumber.get(headerNumber + index + 1) }))
        .filter(
          (item) => item.sourceRow && item.row.some((value) => String(value ?? "").trim() !== ""),
        );
    const modules = new Map(),
      boards = new Map(),
      groupOrder = new Map();
    for (const item of data) {
      const group = hasGroup ? String(item.row[0] ?? "").trim() : "",
        module = String(item.row[moduleCol] ?? "").trim(),
        key = `${norm(group)}|||${norm(module)}`;
      if (!groupOrder.has(norm(group))) groupOrder.set(norm(group), groupOrder.size);
      if (!modules.has(key)) modules.set(key, { group, module, items: [] });
      modules.get(key).items.push(item);
      const material = String(item.row[materialCol] ?? "Sin material").trim() || "Sin material",
        thickness = String(item.row[thicknessCol] ?? "Sin espesor").trim() || "Sin espesor",
        boardKey = `${norm(material)}|||${norm(thickness)}`;
      if (!boards.has(boardKey)) boards.set(boardKey, { material, thickness, items: [] });
      boards.get(boardKey).items.push(item);
    }
    const dimension = children(sourceRoot, "dimension")[0]?.getAttribute("ref") || "",
      dimensionCol = columnNumber(dimension.split(":").pop()),
      colsNode = children(sourceRoot, "cols")[0],
      colDefs = colsNode ? children(colsNode, "col") : [],
      lastCol = Math.max(
        16,
        dimensionCol,
        colDefs.reduce((max, col) => Math.max(max, Number(col.getAttribute("max") || 0)), 0),
      );
    for (const name of ["Por módulo", "Por plancha"]) {
      const old = children(sheetsNode, "sheet").find(
        (sheet) => sheet.getAttribute("name") === name,
      );
      if (old) {
        const oldId = old.getAttributeNS(relNs, "id") || old.getAttribute("r:id"),
          oldRel = children(relsDoc.documentElement, "Relationship").find(
            (rel) => rel.getAttribute("Id") === oldId,
          );
        old.remove();
        if (oldRel) {
          const oldTarget = oldRel.getAttribute("Target"),
            oldPath = normalizePath(
              oldTarget.startsWith("/") ? oldTarget.slice(1) : "xl/" + oldTarget,
            );
          zip.remove(oldPath);
          for (const override of children(typesDoc.documentElement, "Override"))
            if (override.getAttribute("PartName") === `/${oldPath}`) override.remove();
          oldRel.remove();
        }
      }
    }
    const rewriteCell = (row, colIndex, value, doc) => {
      let cell = cellAt(row, colIndex);
      if (!cell) {
        cell = doc.createElementNS(ns, "c");
        cell.setAttribute("r", `${columnLetters(colIndex)}${row.getAttribute("r")}`);
        const next = children(row, "c").find(
          (item) => columnNumber(item.getAttribute("r")) > colIndex,
        );
        row.insertBefore(cell, next || null);
      }
      for (const child of [...cell.childNodes]) cell.removeChild(child);
      if (typeof value === "number") {
        cell.setAttribute("t", "n");
        const number = doc.createElementNS(ns, "v");
        number.textContent = String(value);
        cell.appendChild(number);
        return;
      }
      cell.setAttribute("t", "inlineStr");
      const inline = doc.createElementNS(ns, "is"),
        text = doc.createElementNS(ns, "t");
      text.textContent = String(value ?? "");
      if (/^\s|\s$/.test(text.textContent)) text.setAttribute("xml:space", "preserve");
      inline.appendChild(text);
      cell.appendChild(inline);
    };
    // Apply only changed cells before cloning the two grouped sheets.
    for (const [index, columns] of Object.entries(editedCells)) {
      const row = rowsByNumber.get(headerNumber + Number(index));
      if (!row) throw Error("No se encontró la fila editada en la plantilla.");
      for (const col of columns) rewriteCell(row, col + 1, raw[index][col], sourceDoc);
    }
    if (Object.keys(editedCells).length) zip.file(sourcePath, xmlString(sourceDoc));
    const setRowNumber = (row, num) => {
      row.setAttribute("r", String(num));
      for (const cell of children(row, "c"))
        cell.setAttribute("r", cell.getAttribute("r").replace(/\d+$/, String(num)));
    };
    const freezeFormulaCells = (row) => {
      for (const cell of children(row, "c"))
        for (const formula of children(cell, "f")) cell.removeChild(formula);
      return row;
    };
    const buildSheet = (sections, kind) => {
      const doc = sourceDoc.cloneNode(true),
        root = doc.documentElement,
        sheetData = children(root, "sheetData")[0];
      for (const child of [...sheetData.childNodes]) sheetData.removeChild(child);
      let outRow = 1;
      const outputRowsBySource = new Map(),
        trackRow = (sourceRow, targetRow) => {
          const sourceNumber = Number(sourceRow.getAttribute("r")),
            targetNumber = Number(targetRow.getAttribute("r"));
          if (!outputRowsBySource.has(sourceNumber)) outputRowsBySource.set(sourceNumber, []);
          outputRowsBySource.get(sourceNumber).push(targetNumber);
        };
      for (const section of sections) {
        const heading = freezeFormulaCells(headerRow.cloneNode(true));
        setRowNumber(heading, outRow++);
        trackRow(headerRow, heading);
        if (kind === "module") {
          if (hasGroup) {
            rewriteCell(heading, 1, section.group, doc);
            rewriteCell(heading, 2, section.module, doc);
          } else rewriteCell(heading, 1, section.module, doc);
        } else {
          rewriteCell(heading, 1, section.material, doc);
          rewriteCell(heading, 2, `${section.thickness} mm`, doc);
        }
        sheetData.appendChild(heading);
        for (const item of section.items) {
          const row = freezeFormulaCells(item.sourceRow.cloneNode(true));
          setRowNumber(row, outRow++);
          trackRow(item.sourceRow, row);
          sheetData.appendChild(row);
        }
        if (section !== sections[sections.length - 1])
          for (let blank = 0; blank < 2; blank++) {
            const spacer = doc.createElementNS(ns, "row");
            spacer.setAttribute("r", String(outRow++));
            for (let col = 1; col <= lastCol; col++) {
              const cell = doc.createElementNS(ns, "c");
              cell.setAttribute("r", columnLetters(col) + (outRow - 1));
              spacer.appendChild(cell);
            }
            sheetData.appendChild(spacer);
          }
      }
      const maxRef = `${columnLetters(lastCol)}${Math.max(1, outRow - 1)}`,
        dimensionNode = children(root, "dimension")[0];
      if (dimensionNode) dimensionNode.setAttribute("ref", `A1:${maxRef}`);
      for (const name of [
        "autoFilter",
        "mergeCells",
        "conditionalFormatting",
        "tableParts",
        "hyperlinks",
        "drawing",
        "legacyDrawing",
        "legacyDrawingHF",
        "extLst",
      ])
        for (const node of children(root, name)) root.removeChild(node);
      const mappedMergeRefs = [];
      for (const sourceRef of sourceMergeRefs) {
        const refs = sourceRef.split(":"),
          start = parseCellRef(refs[0]),
          end = parseCellRef(refs[1] || refs[0]);
        if (!start || !end) continue;
        if (start.row === end.row) {
          if (start.col === end.col) continue;
          for (const targetRow of outputRowsBySource.get(start.row) || [])
            mappedMergeRefs.push(
              columnLetters(start.col) + targetRow + ":" + columnLetters(end.col) + targetRow,
            );
        } else {
          const targetRows = [];
          let contiguous = true;
          for (let sourceRow = start.row; sourceRow <= end.row; sourceRow++) {
            const copies = outputRowsBySource.get(sourceRow);
            if (!copies || copies.length !== 1) {
              contiguous = false;
              break;
            }
            targetRows.push(copies[0]);
          }
          if (
            contiguous &&
            targetRows.every((row, index) => index === 0 || row === targetRows[index - 1] + 1)
          )
            mappedMergeRefs.push(
              columnLetters(start.col) +
                targetRows[0] +
                ":" +
                columnLetters(end.col) +
                targetRows[targetRows.length - 1],
            );
        }
      }
      if (mappedMergeRefs.length) {
        const mergeNode = doc.createElementNS(ns, "mergeCells");
        mergeNode.setAttribute("count", String(mappedMergeRefs.length));
        for (const ref of mappedMergeRefs) {
          const cell = doc.createElementNS(ns, "mergeCell");
          cell.setAttribute("ref", ref);
          mergeNode.appendChild(cell);
        }
        const afterMerge = [
            "phoneticPr",
            "conditionalFormatting",
            "dataValidations",
            "hyperlinks",
            "printOptions",
            "pageMargins",
            "pageSetup",
            "headerFooter",
            "rowBreaks",
            "colBreaks",
            "customProperties",
            "cellWatches",
            "ignoredErrors",
            "smartTags",
            "drawing",
            "legacyDrawing",
            "legacyDrawingHF",
            "picture",
            "oleObjects",
            "controls",
            "webPublishItems",
            "tableParts",
            "extLst",
          ],
          insertBefore = [...root.childNodes].find(
            (node) => node.nodeType === 1 && afterMerge.includes(local(node)),
          );
        root.insertBefore(mergeNode, insertBefore || null);
      }
      return doc;
    };
    const relationIds = new Set(
      children(relsDoc.documentElement, "Relationship").map((rel) => rel.getAttribute("Id")),
    );
    let nextRel = 1;
    while (relationIds.has(`rId${nextRel}`)) nextRel++;
    let nextSheetId =
        children(sheetsNode, "sheet").reduce(
          (max, sheet) => Math.max(max, Number(sheet.getAttribute("sheetId") || 0)),
          0,
        ) + 1,
      nextFile =
        Math.max(
          0,
          ...Object.keys(zip.files).map((path) =>
            Number(path.match(/^xl\/worksheets\/sheet(\d+)\.xml$/)?.[1] || 0),
          ),
        ) + 1;
    const addSheet = (name, sections, kind) => {
      const path = `xl/worksheets/sheet${nextFile++}.xml`,
        rid = `rId${nextRel++}`,
        sheet = workbookDoc.createElementNS(ns, "sheet");
      sheet.setAttribute("name", name);
      sheet.setAttribute("sheetId", String(nextSheetId++));
      sheet.setAttributeNS(relNs, "r:id", rid);
      sheetsNode.appendChild(sheet);
      const rel = relsDoc.createElementNS(pkgRelNs, "Relationship");
      rel.setAttribute("Id", rid);
      rel.setAttribute("Type", `${relNs}/worksheet`);
      rel.setAttribute("Target", path.slice(3));
      relsDoc.documentElement.appendChild(rel);
      const override = typesDoc.createElementNS(ctNs, "Override");
      override.setAttribute("PartName", `/${path}`);
      override.setAttribute(
        "ContentType",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml",
      );
      typesDoc.documentElement.appendChild(override);
      zip.file(path, xmlString(buildSheet(sections, kind)));
    };
    addSheet(
      "Por módulo",
      [...modules.values()].sort(
        (a, b) =>
          groupOrder.get(norm(a.group)) - groupOrder.get(norm(b.group)) ||
          a.module.localeCompare(b.module, "es"),
      ),
      "module",
    );
    addSheet(
      "Por plancha",
      [...boards.values()].sort(
        (a, b) =>
          a.material.localeCompare(b.material, "es") ||
          a.thickness.localeCompare(b.thickness, "es"),
      ),
      "board",
    );
    zip.file("xl/workbook.xml", xmlString(workbookDoc));
    zip.file("xl/_rels/workbook.xml.rels", xmlString(relsDoc));
    zip.file("[Content_Types].xml", xmlString(typesDoc));
    const blob = await zip.generateAsync({
        type: "blob",
        mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      }),
      link = document.createElement("a"),
      project = (activeProject?.name || "Proyecto RECSA").replace(/[<>:"/\\|?*]/g, " ").trim();
    if (forHub) return blob;
    link.href = URL.createObjectURL(blob);
    link.download = `${project || "Proyecto RECSA"} - listado separado.xlsx`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    status.textContent = "Excel listo para descargar con las hojas Por módulo y Por plancha.";
    status.className = "status success";
  } catch (error) {
    if (forHub) throw error;
    status.textContent = "No se pudo crear el Excel separado. " + error.message;
    status.className = "status error";
  }
}
function csv(text, sep) {
  let out = [],
    row = [],
    f = "",
    q = false;
  for (let i = 0; i < text.length; i++) {
    let c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        f += '"';
        i++;
      } else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === sep) {
      row.push(f);
      f = "";
    } else if (c === "\n") {
      row.push(f.replace(/\r$/, ""));
      out.push(row);
      row = [];
      f = "";
    } else f += c;
  }
  if (f || row.length) {
    row.push(f.replace(/\r$/, ""));
    out.push(row);
  }
  return out;
}
function updateRun() {
  let groups = groupPieces();
  run.disabled = groups.length === 0;
  if (raw.length) renderGroupChoices(groups);
}
function counted(n, singular, plural = singular + "s") {
  return n + " " + (n === 1 ? singular : plural);
}
function preview(rows, reset = true, scrollToLatest = false, editingOnly = false) {
  const listBefore = $("#pieceListScroll");
  const scrollTop = reset ? 0 : listBefore?.scrollTop || 0;
  const scrollLeft = reset ? 0 : listBefore?.scrollLeft || 0;
  if (reset) {
    editingListedRow = null;
    pieceOverrides = {};
  }
  const ix = pieceColumns(rows);
  const valid = pieces(rows),
    entries = new Map();
  valid.forEach((p) => {
    const rowIndex = Number(p.id.split("-")[0]) - 1;
    if (!entries.has(rowIndex)) entries.set(rowIndex, { piece: p, count: 0 });
    entries.get(rowIndex).count++;
  });
  $("#preview").classList.remove("hidden");
  $("#excelTools").classList.remove("hidden");
  $("#preview").innerHTML =
    `<p><b>${counted(valid.length, "pieza válida", "piezas válidas")}</b> · ${counted(entries.size, "fila")}</p><div id="pieceListScroll" class="piece-list-scroll"><table class="piece-list-table"><thead><tr><th>Grupo</th><th>Módulo</th><th>Pieza</th><th>Material</th><th>Espesor</th><th>Cant.</th><th>Largo</th><th>Ancho</th><th></th></tr></thead><tbody>${[
      ...entries,
    ]
      .map(([rowIndex, entry]) => {
        const p = entry.piece;
        if (editingListedRow === rowIndex) {
          const textField = (key, label) => ix[key] < 0 ? "—" :
            `<input class="piece-list-edit-input" type="text" name="${key}" aria-label="${label}" value="${esc(rows[rowIndex][ix[key]])}">`;
          return `<tr class="piece-list-editing">
            <td>${textField("group", "Grupo")}</td>
            <td>${textField("module", "Módulo")}</td>
            <td>${textField("name", "Pieza")}</td>
            <td>${textField("material", "Material")}</td>
            <td>${textField("thickness", "Espesor")}</td>
            <td>
            <input class="piece-list-edit-input" name="quantity" type="number" min="1" step="1" value="${entry.count}" aria-label="Cantidad"></td>
            <td>
            <input class="piece-list-edit-input" name="length" type="number" step="any" value="${num(rows[rowIndex][ix.length])}" aria-label="Largo en milímetros"></td>
            <td>
            <input class="piece-list-edit-input" name="width" type="number" step="any" value="${num(rows[rowIndex][ix.width])}" aria-label="Ancho en milímetros"></td>
            <td class="piece-remove-actions">
            <button type="button" data-save-listed-row="${rowIndex}">Guardar</button>
            <button type="button" data-cancel-listed-row>Cancelar</button></td>
            </tr>`;
        }
        return `<tr>
          <td>${esc(p.group || "—")}</td>
          <td>${esc(p.module || "—")}</td>
          <td>${esc(p.name)}</td>
          <td>${esc(p.material)}</td>
          <td>${esc(p.thickness)}</td>
          <td>${entry.count}</td>
          <td>${esc(p.length)}</td>
          <td>${esc(p.width)}</td>
          <td class="piece-remove-actions">
          <button type="button" data-edit-listed-row="${rowIndex}" title="Editar toda esta fila">Editar</button>
          <button type="button" class="piece-remove-row" data-remove-row="${rowIndex}" title="Quitar toda esta fila">Quitar</button></td>
          </tr>`;
      })
      .join("")}</tbody></table></div>`;
  if (reset) {
    groupChoices = {};
    excludedGroups = {};
    excludedMaterials = {};
  }
  $("#preview")
    .querySelectorAll("[data-remove-row]")
    .forEach(
      (button) =>
        (button.onclick = () => removeListedPiece(Number(button.dataset.removeRow), true)),
    );
  $("#preview")
    .querySelectorAll("[data-edit-listed-row]")
    .forEach(
      (button) =>
        (button.onclick = () => {
          editingListedRow = Number(button.dataset.editListedRow);
          preview(raw, false, false, true);
          $("#preview .piece-list-editing input[name=name]").focus({ preventScroll: true });
        }),
    );
  $("#preview")
    .querySelectorAll("[data-cancel-listed-row]")
    .forEach(
      (button) =>
        (button.onclick = () => {
          editingListedRow = null;
          preview(raw, false, false, true);
        }),
    );
  $("#preview")
    .querySelectorAll("[data-save-listed-row]")
    .forEach(
      (button) =>
        (button.onclick = () =>
          saveListedPiece(Number(button.dataset.saveListedRow), button.closest("tr"))),
    );
  const list = $("#pieceListScroll");
  list.scrollTop = scrollToLatest ? list.scrollHeight : scrollTop;
  list.scrollLeft = scrollLeft;
  if (editingOnly) return;
  $("#results").classList.add("hidden");
  $("#exceptions").classList.add("hidden");
  renderGroupChoices(groupPieces());
  updateRun();
}
function saveListedPiece(rowIndex, row) {
  const target = raw[rowIndex], ix = pieceColumns(raw);
  if (!target) return;
  const changes = new Map();
  for (const input of row.querySelectorAll("input")) {
    const col = ix[input.name];
    let value = input.value.trim();
    if (input.type === "number") {
      value = input.valueAsNumber;
      if (!(value > 0) || (input.name === "quantity" && !Number.isSafeInteger(value))) {
        input.setCustomValidity(input.name === "quantity" ? "Ingresa una cantidad entera positiva." : "Ingresa una medida mayor que cero.");
        input.reportValidity();
        input.oninput = () => input.setCustomValidity("");
        return;
      }
      if (value === num(target[col])) continue;
    } else {
      if (value === String(target[col] ?? "").trim()) continue;
      if (input.name === "thickness" && /^\d+([.,]\d+)?$/.test(value)) value = Number(value.replace(",", "."));
    }
    changes.set(col, value);
  }
  if (!changes.size) {
    editingListedRow = null;
    preview(raw, false, false, true);
    return;
  }
  const prefix = `${rowIndex + 1}-`;
  const overrides = Object.keys(pieceOverrides).filter(id => id.startsWith(prefix));
  if (overrides.length && !confirm("Esta fila tiene piezas editadas en Resultado. ¿Reemplazar esos cambios individuales por los datos de la fila?")) return;
  for (const id of overrides) delete pieceOverrides[id];
  for (const [col, value] of changes) target[col] = value;
  if (sourceExcelBase64) editedCells[rowIndex] = [...new Set([...(editedCells[rowIndex] || []), ...changes.keys()])];
  editingPieceId = null;
  editingListedRow = null;
  sheets = [];
  placed = [];
  pendingPlan = null;
  preview(raw, false);
  setWorkflowStep(1);
  if (manualMode) {
    $("#manualOptimize").disabled = !pieces(raw).length;
    $("#manualPrint").classList.add("hidden");
    $("#manualResultPrompt").classList.remove("hidden");
  }
  const status = $(manualMode ? "#manualStatus" : "#status");
  status.textContent = "Fila actualizada. Vuelve a optimizar para recalcular el plano.";
  status.className = manualMode ? "manual-status success" : "status success";
  $("#message").textContent = "";
  saveActiveProject();
}
function removeListedPiece(rowIndex, removeRow = false) {
  const row = raw[rowIndex];
  if (!row) return;
  const header = (raw[0] || []).map(norm),
    isGrouped = header.some((value) => value.includes("grupo")),
    quantityIndex = isGrouped ? 5 : 4,
    quantity = Math.floor(num(row[quantityIndex]));
  if (quantity <= 0) return;
  const prefix = `${rowIndex + 1}-`;
  if (removeRow || quantity <= 1) {
    row[quantityIndex] = 0;
    Object.keys(pieceOverrides).forEach((id) => {
      if (id.startsWith(prefix)) delete pieceOverrides[id];
    });
  } else {
    row[quantityIndex] = quantity - 1;
    delete pieceOverrides[`${rowIndex + 1}-${quantity - 1}`];
  }
  if (sourceExcelBase64) {
    sourceExcelBase64 = null;
    $("#excelTools").classList.add("hidden");
  }
  sheets = [];
  placed = [];
  pendingPlan = null;
  editingPieceId = null;
  editingListedRow = null;
  preview(raw, false);
  setWorkflowStep(1);
  $("#status").textContent = removeRow
    ? "Fila retirada del cálculo."
    : "Se quitó una pieza de la fila.";
  $("#status").className = "status success";
  $("#message").textContent = "";
  if (manualMode) {
    $("#manualOptimize").disabled = !pieces(raw).length;
    $("#manualPrint").classList.add("hidden");
    $("#manualResultPrompt").classList.remove("hidden");
  }
  saveActiveProject();
}

function addManualPiece(event) {
  event.preventDefault();
  const form = event.currentTarget,
    data = new FormData(form),
    quantity = num(data.get("quantity")),
    length = num(data.get("length")),
    width = num(data.get("width")),
    thickness = String(data.get("thickness") || "").trim();
  if (
    !Number.isInteger(quantity) ||
    quantity < 1 ||
    ![length, width].every(Number.isFinite) ||
    length <= 0 ||
    width <= 0 ||
    !thickness
  ) {
    $("#status").textContent = "Revisa cantidad, espesor, largo y ancho antes de agregar la pieza.";
    $("#status").className = "status error";
    return;
  }
  if (!raw.length) raw = [cols];
  const headers = (raw[0] || cols).map(norm),
    find = (term, fallback) => {
      const index = headers.findIndex((header) => header.includes(term));
      return index >= 0 ? index : fallback;
    },
    groupIndex = find("grupo", -1),
    moduleIndex = find("modulo", groupIndex >= 0 ? 1 : 0),
    nameIndex = find("nombre", groupIndex >= 0 ? 2 : 1),
    materialIndex = find("material", groupIndex >= 0 ? 3 : 2),
    thicknessIndex = find("espes", groupIndex >= 0 ? 4 : 3),
    quantityIndex = find("cant", groupIndex >= 0 ? 5 : 4),
    lengthIndex = find("largo", groupIndex >= 0 ? 6 : 5),
    widthIndex = find("ancho", groupIndex >= 0 ? 7 : 6),
    row = Array.from({ length: Math.max(headers.length, groupIndex >= 0 ? 8 : 7) }, () => "");
  if (groupIndex >= 0) row[groupIndex] = String(data.get("group") || "MANUAL").trim();
  row[moduleIndex] = String(data.get("module") || "").trim();
  row[nameIndex] = String(data.get("name") || "Pieza manual").trim();
  row[materialIndex] = String(data.get("material") || "").trim();
  row[thicknessIndex] = thickness;
  row[quantityIndex] = quantity;
  row[lengthIndex] = length;
  row[widthIndex] = width;
  raw.push(row);
  sheets = [];
  placed = [];
  pendingPlan = null;
  editingPieceId = null;
  preview(raw, false, true);
  setWorkflowStep(1);
  $("#status").textContent =
    `Agregadas ${quantity} pieza(s) de ${row[nameIndex]} · ${length} × ${width} mm.`;
  $("#status").className = "status success";
  $("#exceptions").classList.add("hidden");
  $("#message").textContent = "";
  form.elements.quantity.value = "";
  form.elements.length.value = "";
  form.elements.width.value = "";
  form.elements.length.focus();
  saveActiveProject();
}
function renderGroupChoices(groups = groupPieces()) {
  const box = $("#groupProfiles"),
    allGroups = [
      ...new Map(
        pieces(raw)
          .filter((p) => p.group)
          .map((p) => [norm(p.group), String(p.group).trim()]),
      ).entries(),
    ],
    allMaterials = [
      ...new Map(
        pieces(raw).map((p) => {
          const key = norm(p.material);
          return [key, { key, material: p.material }];
        }),
      ).values(),
    ];
  if (!raw.length || (!groups.length && !allGroups.length)) {
    box.classList.add("hidden");
    return;
  }
  box.classList.remove("hidden");
  const groupMarkup = allGroups.length
    ? `<div class="group-toggle-section"><h3>Grupos incluidos en el plano</h3><p>Desmarca los grupos que todavía no quieras cortar. Sus piezas siguen guardadas en el proyecto.</p><div class="group-toggle-list">${allGroups
        .map(([key, label]) => {
          const count = pieces(raw).filter((p) => norm(p.group) === key).length;
          return `<label class="group-toggle"><input type="checkbox" data-included-group="${esc(key)}" ${excludedGroups[key] ? "" : "checked"}><span><b>${esc(label)}</b><small>${count} piezas</small></span></label>`;
        })
        .join("")}</div></div>`
    : "";
  const materialMarkup = allMaterials.length
    ? '<div class="group-toggle-section material-toggle-section"><h3>Materiales incluidos en el cálculo</h3><p>Desmarca un material para excluir todas sus piezas del cálculo. Seguirán guardadas en el proyecto.</p><div class="group-toggle-list">' +
      allMaterials
        .map((item) => {
          const count = pieces(raw).filter((p) => norm(p.material) === item.key).length;
          return (
            '<label class="group-toggle"><input type="checkbox" data-included-material="' +
            esc(item.key) +
            '" ' +
            (excludedMaterials[item.key] ? "" : "checked") +
            "><span><b>" +
            esc(item.material) +
            "</b><small>" +
            count +
            " piezas</small></span></label>"
          );
        })
        .join("") +
      "</div></div>"
    : "";
  const profilesMarkup = groups.length
    ? `<h3>Materiales y espesores detectados</h3>${groups
        .map((g) => {
          let matches = profiles.filter((p) => sameThickness(p.thickness, g.thickness));
          let exact = matches.filter((p) => norm(p.material) === norm(g.material));
          let current = groupChoices[g.key];
          if (!matches.some((p) => p.id === current))
            current = exact.length === 1 ? exact[0].id : "";
          groupChoices[g.key] = current;
          let chosen = profiles.find((p) => p.id === current);
          let state = chosen
            ? `Tablero asignado: ${esc(chosen.name)}`
            : exact.length > 1
              ? "Hay varios perfiles coincidentes; selecciona uno"
              : `No existe perfil coincidente: material ${esc(g.material)}, espesor ${esc(g.thickness)} mm`;
          return `<div class="group-row ${chosen ? "" : "missing"}">
            <span>
            <b>${esc(g.material)} · ${esc(g.thickness)} mm</b>
            <small>${counted(g.parts.length, "pieza")} · ${state}</small>
            <button type="button" class="secondary change-thickness" data-change-thickness="${esc(g.key)}">Cambiar espesor</button></span>
            <div class="profile-picker" data-profile-picker="${esc(g.key)}">
            <input type="search" data-profile-search="${esc(g.key)}" data-selected="${chosen ? "true" : "false"}" value="${chosen ? esc(`${chosen.name} · ${chosen.material} · ${chosen.length} × ${chosen.width} mm`) : ""}" placeholder="${matches.length ? "Buscar tablero compatible…" : "No hay perfil creado para este espesor"}" autocomplete="off" ${matches.length ? "" : "disabled"}>
            <div class="profile-picker-options hidden">
            <button type="button" data-profile-clear="${esc(g.key)}">Sin asignar tablero</button>
            ${matches.map((p) => `<button type="button" data-profile-option="${esc(g.key)}" data-profile-id="${esc(p.id)}">${esc(p.name)} · ${esc(p.material)} · ${p.length} × ${p.width} mm · giro ${p.rotate ? "sí" : "no"}</button>`).join("")}</div></div></div>`;
        })
        .join(
          "",
        )}${groups.some((g) => !profiles.some((p) => sameThickness(p.thickness, g.thickness))) ? '<p class="group-warning">Falta crear un perfil para uno o más espesores detectados. El nombre del material puede variar; asigna el tablero correcto a cada grupo.</p>' : ""}`
    : '<p class="group-warning">No hay grupos activos para optimizar. Activa al menos un grupo para continuar.</p>';
  box.innerHTML = groupMarkup + materialMarkup + profilesMarkup;
  box.querySelectorAll("[data-included-group]").forEach((input) =>
    input.addEventListener("change", () => {
      const key = input.dataset.includedGroup;
      if (input.checked) delete excludedGroups[key];
      else excludedGroups[key] = true;
      pendingPlan = null;
      editingPieceId = null;
      $("#exceptions").classList.add("hidden");
      $("#results").classList.add("hidden");
      sheets = [];
      placed = [];
      setWorkflowStep(2);
      updateRun();
      saveActiveProject();
    }),
  );
  box.querySelectorAll("[data-included-material]").forEach((input) =>
    input.addEventListener("change", () => {
      const key = input.dataset.includedMaterial;
      if (input.checked) delete excludedMaterials[key];
      else excludedMaterials[key] = true;
      pendingPlan = null;
      editingPieceId = null;
      $("#exceptions").classList.add("hidden");
      $("#results").classList.add("hidden");
      sheets = [];
      placed = [];
      setWorkflowStep(2);
      updateRun();
      saveActiveProject();
    }),
  );
  box.querySelectorAll("[data-change-thickness]").forEach((button) =>
    button.addEventListener("click", () => {
      const group = groupPieces().find((item) => item.key === button.dataset.changeThickness);
      if (!group) return;
      const value = prompt(
        `Nuevo espesor en mm para ${group.material} (actual: ${group.thickness} mm):`,
        String(group.thickness),
      );
      if (value === null) return;
      const thickness = num(value);
      if (!Number.isFinite(thickness) || thickness <= 0) {
        alert("Ingresa un espesor válido mayor que cero.");
        return;
      }
      group.parts.forEach((piece) => {
        pieceOverrides[piece.id] = { ...pieceOverrides[piece.id], thickness: String(thickness) };
      });
      pendingPlan = null;
      editingPieceId = null;
      sheets = [];
      placed = [];
      $("#exceptions").classList.add("hidden");
      $("#results").classList.add("hidden");
      setWorkflowStep(2);
      updateRun();
      saveActiveProject();
    }),
  );
  box.querySelectorAll("[data-profile-search]").forEach((input) => {
    const picker = input.closest(".profile-picker"),
      list = picker.querySelector(".profile-picker-options"),
      filter = () => {
        const query = norm(input.value);
        list.classList.remove("hidden");
        list.querySelectorAll("button").forEach((option) => {
          option.hidden = !!query && !norm(option.textContent).includes(query);
        });
      };
    input.addEventListener("focus", () => {
      if (input.dataset.selected === "true") {
        input.value = "";
        input.dataset.selected = "false";
      }
      filter();
    });
    input.addEventListener("input", filter);
    input.addEventListener("blur", () =>
      setTimeout(() => {
        list.classList.add("hidden");
        const selected = profiles.find(
          (profile) => profile.id === groupChoices[input.dataset.profileSearch],
        );
        if (selected) {
          input.value = `${selected.name} · ${selected.material} · ${selected.length} × ${selected.width} mm`;
          input.dataset.selected = "true";
        }
      }, 150),
    );
  });
  box.querySelectorAll("[data-profile-option]").forEach((option) =>
    option.addEventListener("click", () => {
      groupChoices[option.dataset.profileOption] = option.dataset.profileId;
      pendingPlan = null;
      $("#exceptions").classList.add("hidden");
      $("#results").classList.add("hidden");
      setWorkflowStep(2);
      updateRun();
      saveActiveProject();
    }),
  );
  box.querySelectorAll("[data-profile-clear]").forEach((button) =>
    button.addEventListener("click", () => {
      groupChoices[button.dataset.profileClear] = "";
      pendingPlan = null;
      $("#exceptions").classList.add("hidden");
      $("#results").classList.add("hidden");
      setWorkflowStep(2);
      updateRun();
      saveActiveProject();
    }),
  );
}
async function loadFile(f) {
  if (!f) return;
  try {
    let rows;
    if (/\.csv$|\.tsv$/i.test(f.name)) {
      sourceExcelBase64 = null;
      let content = await f.text();
      rows = csv(
        content,
        /\.tsv$/i.test(f.name) ? "\t" : content.split(/\r?\n/)[0].includes(";") ? ";" : ",",
      );
    } else {
      if (!window.XLSX)
        throw Error(
          "No se pudo cargar el lector Excel. Revisa tu conexión a Internet y vuelve a abrir la página.",
        );
      const fileBuffer = await f.arrayBuffer();
      sourceExcelBase64 = /\.xlsx$/i.test(f.name) ? encodeExcelBase64(fileBuffer) : null;
      let wb = XLSX.read(fileBuffer, { type: "array" });
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], {
        header: 1,
        defval: "",
        raw: true,
      });
    }
    let header = -1;
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      let v = (rows[i] || []).slice(0, 8).map(norm);
      if (
        [
          "grupo",
          "modulo",
          "nombre de pieza",
          "material",
          "espes",
          "cant",
          "largo",
          "ancho",
        ].filter((a) => v.some((x) => x.includes(a))).length >= 5
      ) {
        header = i;
        break;
      }
    }
    if (header > 0) rows = rows.slice(header);
    raw = rows;
    editedCells = {};
    if (!pieces(rows).length)
      throw Error(
        "No encontré piezas con cantidad, largo y ancho válidos en las columnas F, G y H.",
      );
    preview(rows);
    setWorkflowStep(1);
    $("#status").textContent =
      `${f.name} · ${pieces(rows).length} piezas · se leen A–H; desde I en adelante se ignora.`;
    $("#status").className = "status success";
    $("#message").textContent = "";
    saveActiveProject();
  } catch (e) {
    raw = [];
    sourceExcelBase64 = null;
    pendingPlan = null;
    run.disabled = true;
    $("#results").classList.add("hidden");
    $("#exceptions").classList.add("hidden");
    $("#preview").classList.add("hidden");
    $("#excelTools").classList.add("hidden");
    $("#groupProfiles").classList.add("hidden");
    $("#status").textContent = e.message;
    $("#status").className = "status error";
  }
}
file.addEventListener("change", (e) => loadFile(e.target.files[0]));
$("#drop").addEventListener("dragover", (e) => {
  e.preventDefault();
  $("#drop").classList.add("drag");
});
$("#drop").addEventListener("dragleave", () => $("#drop").classList.remove("drag"));
$("#drop").addEventListener("drop", (e) => {
  e.preventDefault();
  $("#drop").classList.remove("drag");
  loadFile(e.dataTransfer.files[0]);
});
$("#sampleBtn").onclick = () => {
  sourceExcelBase64 = null;
  raw = [
    cols,
    ["Cocina", "Mueble cocina", "Costado", "Melamina blanca", "18", 2, 720, 560],
    ["Cocina", "Mueble cocina", "Repisa", "Melamina blanca", "18", 3, 560, 480],
    ["Closets", "Cajonera", "Frente", "Melamina roble", "18", 2, 680, 180],
  ];
  preview(raw);
  setWorkflowStep(1);
  $("#status").textContent = "Ejemplo de muestra cargado · puedes reemplazarlo con tu plantilla.";
  $("#status").className = "status success";
};
function renderProfiles() {
  let box = $("#profileList"),
    query = norm($("#profileSearch")?.value || ""),
    count = $("#profileCount");
  if (count)
    count.textContent =
      profiles.length + " " + (profiles.length === 1 ? "tablero guardado" : "tableros guardados");
  let visible = profiles.filter((p) =>
    norm([p.name, p.material, p.thickness, p.length, p.width].join(" ")).includes(query),
  );
  if (!profiles.length)
    box.innerHTML =
      '<div class="profile-empty">Todavía no hay tableros guardados. Crea el primero para asignarlo a un material.</div>';
  else if (!visible.length)
    box.innerHTML =
      '<div class="profile-empty">No hay tableros que coincidan con la búsqueda.</div>';
  else
    box.innerHTML = visible
      .map(
        (p) =>
          `<div class="profile-item">
            <div><strong>${esc(p.name)}</strong>
            <small>${esc(p.material)} · ${esc(p.thickness)} mm · ${p.length} × ${p.width} mm · giro: ${p.rotate ? "sí" : "no"}</small></div>
            <div class="profile-actions">
            <button type="button" data-edit="${esc(p.id)}">Editar</button>
            <button type="button" class="delete" data-delete="${esc(p.id)}">Eliminar</button></div></div>`,
      )
      .join("");
  box
    .querySelectorAll("[data-edit]")
    .forEach((b) => (b.onclick = () => editProfile(b.dataset.edit)));
  box.querySelectorAll("[data-delete]").forEach(
    (b) =>
      (b.onclick = () => {
        let p = profiles.find((x) => x.id === b.dataset.delete);
        if (!p || !confirm(`¿Eliminar el tablero "${p.name}"?`)) return;
        profiles = profiles.filter((x) => x.id !== p.id);
        persistProfiles();
        deleteSharedProfile(p.id);
        renderProfiles();
      }),
  );
  updateRun();
}
const profileFields = Array.from(document.querySelectorAll("#profileForm input[required]"));
function profileFeedback(input, validate) {
  const hint = document.getElementById(input.id + "Hint");
  hint.dataset.example ??= hint.textContent;
  const numeric = input.type === "number";
  const invalid = numeric
    ? !Number.isFinite(input.valueAsNumber) || input.valueAsNumber <= 0
    : !input.value.trim();
  const showError = validate && invalid;
  input.setAttribute("aria-invalid", String(showError));
  hint.classList.toggle("is-error", showError);
  hint.textContent = showError
    ? numeric ? "Ingresa una medida mayor que 0." : "Completa este campo."
    : hint.dataset.example;
  return !invalid;
}
for (const field of profileFields) {
  field.addEventListener("input", () => profileFeedback(field, field.getAttribute("aria-invalid") === "true"));
}
function clearProfileForm() {
  editingId = null;
  $("#profileForm").classList.add("hidden");
  for (const field of profileFields) {
    field.value = "";
    profileFeedback(field, false);
  }
  $("#profileRotate").checked = false;
  $("#saveProfile").textContent = "Guardar tablero";
}
$("#profileSearch").addEventListener("input", renderProfiles);
$("#addProfile").onclick = () => {
  $("#profileLibrary").open = true;
  clearProfileForm();
  $("#profileForm").classList.remove("hidden");
  $("#profileName").focus();
};
$("#cancelProfile").onclick = clearProfileForm;
function editProfile(id) {
  let p = profiles.find((x) => x.id === id);
  if (!p) return;
  editingId = id;
  $("#profileName").value = p.name;
  $("#profileMaterial").value = p.material;
  $("#profileThickness").value = p.thickness;
  $("#profileL").value = p.length;
  $("#profileW").value = p.width;
  $("#profileRotate").checked = p.rotate;
  profileFields.forEach(field => profileFeedback(field, false));
  $("#saveProfile").textContent = "Guardar cambios";
  $("#profileForm").classList.remove("hidden");
  $("#profileForm").scrollIntoView({ behavior: "smooth", block: "center" });
}
$("#saveProfile").onclick = () => {
  const invalid = profileFields.filter(field => !profileFeedback(field, true));
  if (invalid.length) {
    invalid[0].focus();
    return;
  }
  let p = {
    id: editingId || `profile-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    name: $("#profileName").value.trim(),
    material: $("#profileMaterial").value.trim(),
    thickness: $("#profileThickness").valueAsNumber,
    length: $("#profileL").valueAsNumber,
    width: $("#profileW").valueAsNumber,
    rotate: $("#profileRotate").checked,
  };
  $("#message").textContent = "";
  if (editingId) profiles = profiles.map((x) => (x.id === editingId ? p : x));
  else profiles.push(p);
  if (!persistProfiles(p)) return;
  clearProfileForm();
  renderProfiles();
};
function optimizeNow() {
  let level = $("#optimizationLevel").value,
    k = Number($("#kerf").value),
    t = Number($("#trim").value);
  if (![k, t].every(Number.isFinite) || k < 0 || t < 0) {
    $("#message").textContent = "Revisa el ancho del disco y el recorte perimetral.";
    return;
  }
  let groups = groupPieces(),
    missing = groups.filter((g) => !profiles.some((p) => p.id === groupChoices[g.key]));
  let exceptions = [];
  for (const g of groups) {
    let profile = profiles.find((p) => p.id === groupChoices[g.key]);
    if (!profile) continue;
    for (const p of g.parts)
      if (t > 0 && !partFitsAtTrim(p, profile, t, k) && fitsWithoutTrim(p, profile, k))
        exceptions.push({
          ...p,
          profileId: profile.id,
          profile,
          fit: fitsWithoutTrim(p, profile, k),
          decision: null,
        });
  }
  pendingPlan = { groups, missing, exceptions, k, t, level };
  $("#results").classList.add("hidden");
  $("#message").textContent = "";
  if (exceptions.length) {
    renderExceptions();
    $("#exceptions").classList.remove("hidden");
    $("#exceptions").scrollIntoView({ behavior: "smooth", block: "center" });
  } else {
    $("#exceptions").classList.add("hidden");
    finalizeOptimization();
  }
}

async function calculateWithFeedback(button, calculate) {
  const label = button.innerHTML;
  return HubUI.busy(button, async () => {
    button.textContent = "Calculando…";
    try {
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      calculate();
    } catch (error) {
      console.error("No se pudo optimizar", error);
      HubUI.notify("No se pudo calcular el corte. Revisa las medidas y vuelve a intentarlo.", true);
    } finally {
      button.innerHTML = label;
    }
  });
}
run.onclick = () => calculateWithFeedback(run, optimizeNow);
function renderExceptions() {
  let box = $("#exceptionList");
  box.innerHTML = pendingPlan.exceptions
    .map((p, i) => {
      let l = p.fit.rotated ? p.width : p.length,
        w = p.fit.rotated ? p.length : p.width,
        edge = [];
      if (Math.abs(l - p.profile.length) < 0.01) edge.push("largo completo");
      if (Math.abs(w - p.profile.width) < 0.01) edge.push("ancho completo");
      let edgeText = edge.length
        ? ` Coincide con el ${edge.join(" y ")} del tablero; no se descuenta disco en ese canto.`
        : "";
      return `<article class="exception-item ${p.decision === "accept" ? "approved" : p.decision === "reject" ? "rejected" : ""}">
        <div><strong>${esc(p.name)} · ${p.length} × ${p.width} mm</strong>
        <small>En la plantilla: material/tablero ${esc(p.material)}, espesor ${esc(p.thickness)} mm. Perfil: ${esc(p.profile.name)} (${p.profile.thickness} mm), ${p.profile.length} × ${p.profile.width} mm. Con recorte perimetral no cabe (área útil ${Math.max(0, p.profile.length - pendingPlan.t)} × ${Math.max(0, p.profile.width - pendingPlan.t)} mm); sin recorte sí cabe${p.fit.rotated ? " girada" : ""}.${edgeText}<br>¿Reservar una plancha sin recorte perimetral para esta pieza?</small></div>
        <div class="exception-controls">
        <button type="button" data-choice="accept" data-index="${i}" class="${p.decision === "accept" ? "selected" : ""}">Confirmar</button>
        <button type="button" data-choice="reject" data-index="${i}" class="reject ${p.decision === "reject" ? "selected" : ""}">Rechazar</button></div>
        </article>`;
    })
    .join("");
  box.querySelectorAll("[data-choice]").forEach(
    (b) =>
      (b.onclick = () => {
        pendingPlan.exceptions[Number(b.dataset.index)].decision = b.dataset.choice;
        renderExceptions();
      }),
  );
  $("#applyExceptions").disabled = !pendingPlan.exceptions.every((p) => p.decision);
  $("#applyExceptions").textContent =
    `Aplicar decisiones y optimizar (${pendingPlan.exceptions.filter((p) => p.decision === "accept").length} sin recorte)`;
}
$("#applyExceptions").onclick = finalizeOptimization;

var hubExportFocusTarget = null,
  hubExportBodyOverflow = "";
function setHubExportVisibility(visible) {
  document.querySelectorAll(".hub-export-action").forEach(b => b.hidden = !visible);
}
let hubSending = false;
function closeHubMaterialExport() {
  if (hubSending) return;
  var modal = document.getElementById("hubMaterialExportModal");
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  modal.setAttribute("aria-hidden", "true");
  document.body.style.overflow = hubExportBodyOverflow;
  if (hubExportFocusTarget && hubExportFocusTarget.focus) hubExportFocusTarget.focus();
}
async function openHubMaterialExport(event) {
  const kind = event.currentTarget.dataset.hubFile || "";
  var cloud = window.recsaSupabase,
    modal = document.getElementById("hubMaterialExportModal"),
    select = document.getElementById("hubExportProject"),
    status = document.getElementById("hubExportMessage"),
    confirmButton = document.getElementById("hubExportConfirm"),
    summary = document.getElementById("hubExportSummary"),
    preview = document.getElementById("hubExportPreview");
  if (!modal || !cloud || !cloud.auth) {
    setHubExportVisibility(false);
    return;
  }
  var rows = hubExportRows(sheets);
  if (!rows.length) {
    status.textContent = "Primero calcula una optimización para exportar las planchas.";
    status.className = "hub-export-message error";
    return;
  }
  hubExportFocusTarget = document.activeElement;
  hubExportBodyOverflow = document.body.style.overflow;
  document.body.style.overflow = "hidden";
  modal.hidden = false;
  modal.setAttribute("aria-hidden", "false");
  status.textContent = "Comprobando sesión y proyectos…";
  status.className = "hub-export-message";
  confirmButton.disabled = true;
  confirmButton.dataset.kind = kind;
  confirmButton.textContent = kind ? "Subir archivo" : "Agregar al listado";
  $("#hubExportTitle").textContent = event.currentTarget.textContent.replace("↗", "").trim();
  select.disabled = false;
  select.innerHTML = "";
  summary.textContent =
    "Se agregará un elemento por cada tipo de plancha, con su cantidad. El resto de la lista del proyecto se conserva.";
  preview.innerHTML = hubExportGroups(sheets)
    .map(function (group) {
      var profile = group.profile,
        caption = String(profile.name || profile.material || "Tablero"),
        meta =
          (profile.material ? String(profile.material) : "Material") +
          (profile.thickness ? " · " + profile.thickness + " mm" : "");
      return (
        "<li><strong>" +
        esc(caption) +
        "</strong><span>" +
        group.sheets.length +
        " " +
        (group.sheets.length === 1 ? "plancha" : "planchas") +
        " · " +
        esc(meta) +
        "</span></li>"
      );
    })
    .join("");
  try {
    if (kind) {
      summary.textContent = "Se guardará en Archivos del proyecto para todo el equipo.";
      preview.innerHTML = "<li><strong>" + esc(hubFileName(kind)) + "</strong><span>" +
        (kind === "pdf" ? sheets.length + " pág." : "Por módulo y por plancha") + "</span></li>";
      if (kind === "excel" && (!raw.length || !sourceExcelBase64))
        throw Error("Carga el .xlsx original en Piezas para generar el listado separado.");
    }
    var auth = await cloud.auth.getUser();
    if (modal.hidden || confirmButton.dataset.kind !== kind) return;
    if (auth.error || !auth.data || !auth.data.user) {
      setHubExportVisibility(false);
      throw new Error("Inicia sesión en Hub Recsa para enviar materiales.");
    }
    const result = await HubUI.fetchRows(() =>
      cloud
        .from("hub_projects")
        .select("id,name")
        .is("archived_at", null)
        .order("name")
        .order("id"),
    );
    if (result.error) throw result.error;
    var projects = result.data || [];
    if (modal.hidden || confirmButton.dataset.kind !== kind) return;
    select.innerHTML = "";
    if (!projects.length) {
      status.textContent =
        "No hay proyectos activos en el Hub para seleccionar. Crea uno primero en Proyectos.";
      status.className = "hub-export-message error";
      return;
    }
    var placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = "Selecciona un proyecto…";
    select.appendChild(placeholder);
    projects.forEach(function (project) {
      var option = document.createElement("option");
      option.value = project.id;
      option.textContent = project.name || "Proyecto sin nombre";
      select.appendChild(option);
    });
    status.textContent =
      "Cada tipo de plancha se agregará como un elemento con su cantidad total y quedará pendiente de compra.";
    status.className = "hub-export-message";
    if (kind) status.textContent = "Selecciona el proyecto que recibirá el archivo.";
    confirmButton.disabled = false;
    select.focus();
  } catch (error) {
    status.textContent = error.message || "No se pudieron cargar los proyectos del Hub.";
    status.className = "hub-export-message error";
  }
}
async function exportHubMaterialsToProject() {
  var cloud = window.recsaSupabase,
    select = document.getElementById("hubExportProject"),
    status = document.getElementById("hubExportMessage"),
    button = document.getElementById("hubExportConfirm"),
    projectId = select.value,
    rows = hubExportRows(sheets);
  if (!projectId) {
    status.textContent = "Selecciona un proyecto del Hub.";
    status.className = "hub-export-message error";
    return;
  }
  if (!rows.length) {
    status.textContent = "No hay planchas calculadas para exportar.";
    status.className = "hub-export-message error";
    return;
  }
  button.disabled = true;
  const kind = button.dataset.kind;
  hubSending = true;
  select.disabled = true;
  status.textContent = kind ? "Preparando archivo…" : "Enviando materiales…";
  status.className = "hub-export-message";
  try {
    var auth = await cloud.auth.getUser();
    if (auth.error || !auth.data || !auth.data.user) {
      setHubExportVisibility(false);
      throw new Error("Tu sesión venció. Inicia sesión de nuevo en Hub Recsa.");
    }
    var projectResult = await cloud
      .from("hub_projects")
      .select("id,name")
      .eq("id", projectId)
      .is("archived_at", null)
      .maybeSingle();
    if (projectResult.error) throw projectResult.error;
    if (!projectResult.data)
      throw new Error(
        "Ese proyecto ya no está disponible. Cierra esta ventana y vuelve a elegir uno.",
      );
    if (kind) {
      await uploadHubFile(cloud, projectId, auth.data.user.id, kind, status);
      status.textContent = "Archivo guardado en “" + projectResult.data.name + "”.";
      status.className = "hub-export-message success";
      button.textContent = "Subido";
      return;
    }
    var existing = await cloud
      .from("hub_project_material_items")
      .select("sort_order")
      .eq("project_id", projectId);
    if (existing.error) throw existing.error;
    var start =
        (existing.data || []).reduce(function (max, row) {
          return Math.max(max, Number(row.sort_order) || 0);
        }, -1) + 1,
      totalSheets = rows.reduce(function (sum, row) {
        return sum + Number(row.quantity || 0);
      }, 0),
      records = rows.map(function (row, index) {
        return {
          project_id: projectId,
          name: row.name,
          link: null,
          purchased: false,
          sort_order: start + index,
        };
      });
    var inserted = await cloud.from("hub_project_material_items").insert(records);
    if (inserted.error) throw inserted.error;
    status.textContent =
      "Se agregaron " +
      rows.length +
      " " +
      (rows.length === 1 ? "material" : "materiales") +
      " para " +
      totalSheets +
      " " +
      (totalSheets === 1 ? "plancha" : "planchas") +
      " al listado de “" +
      (projectResult.data.name || "Proyecto") +
      "”. Quedaron por comprar.";
    status.className = "hub-export-message success";
    button.textContent = "Agregado";
    button.disabled = true;
  } catch (error) {
    var message = String((error && error.message) || "No se pudieron agregar las planchas.");
    if (
      !kind && /hub_project_material_items|hub_project_materials|does not exist|schema cache|foreign key/i.test(
        message,
      )
    )
      message =
        "No está disponible la lista de materiales del Hub. Verifica que se haya ejecutado supabase/project-materials.sql.";
    status.textContent = message;
    status.className = "hub-export-message error";
    button.disabled = false;
    select.disabled = false;
  } finally {
    hubSending = false;
  }
}

function renderBoardSummary() {
  const profilesUsed = [...new Map(sheets.map((s) => [s.profile.id, s.profile])).values()];
  $("#boardSummary").innerHTML = `<p class="eyebrow">RESUMEN PARA COMPRA</p>${profilesUsed
    .map((p) => {
      let normal = sheets.filter((s) => s.profile.id === p.id && !s.trimless).length,
        special = sheets.filter((s) => s.profile.id === p.id && s.trimless).length,
        total = normal + special;
      return `<div class="board-chip"><strong>${esc(p.name)} - ${total} Pl</strong><small>${esc(p.material || p.name)} · ${esc(p.thickness)} mm<br>${normal} con recorte · ${special} sin recorte</small></div>`;
    })
    .join("")}`;
}
function finalizeOptimization() {
  if (!pendingPlan) return;
  const { groups, missing, k, t, exceptions, level = "easy" } = pendingPlan,
    allDetected = pieces(raw),
    activeDetected = allDetected.filter(
      (p) => (!p.group || !excludedGroups[norm(p.group)]) && !excludedMaterials[norm(p.material)],
    ),
    excludedCount = allDetected.length - activeDetected.length;
  const exceptionIds = new Set(exceptions.map((p) => p.id));
  const accepted = exceptions.filter((p) => p.decision === "accept");
  const rejected = exceptions.filter((p) => p.decision === "reject");
  const byProfile = new Map();
  sheets = [];
  let oversized = [];
  for (const g of groups) {
    const profile = profiles.find((p) => p.id === groupChoices[g.key]);
    if (!profile) continue;
    if (!byProfile.has(profile.id))
      byProfile.set(profile.id, {
        key: profile.id,
        material: profile.material,
        thickness: profile.thickness,
        parts: [],
        profile,
      });
    byProfile.get(profile.id).parts.push(...g.parts.filter((p) => !exceptionIds.has(p.id)));
  }
  for (const g of byProfile.values()) {
    const acceptedForProfile = accepted.filter((p) => p.profile.id === g.profile.id);
    let exceptionSheets = [];
    if (acceptedForProfile.length) {
      const exceptionGroup = { ...g, parts: acceptedForProfile };
      const exceptionResult = optimizeGroup(exceptionGroup, g.profile, 0, k, "easy");
      exceptionSheets = exceptionResult.out;
      oversized.push(
        ...exceptionResult.oversized.map((p) => ({
          ...p,
          profile: g.profile,
          usableL: g.profile.length,
          usableW: g.profile.width,
        })),
      );
    }
    if (g.parts.length) {
      const result = optimizeGroup(g, g.profile, t, k, level, exceptionSheets);
      sheets.push(...result.out);
      oversized.push(
        ...result.oversized.map((p) => ({
          ...p,
          profile: g.profile,
          usableL: g.profile.length - t,
          usableW: g.profile.width - t,
        })),
      );
    } else sheets.push(...exceptionSheets);
  }
  placed = sheets.flatMap((s) => {
    let localIndex = sheets.filter((x) => x.profile.id === s.profile.id).indexOf(s) + 1;
    return s.parts.map((p) => ({
      ...p,
      material: p.material,
      thickness: p.thickness,
      sheet: localIndex,
      profile: s.profile.name,
      profileId: s.profile.id,
      trimless: s.trimless,
    }));
  });
  $("#exceptions").classList.add("hidden");
  $("#results").classList.remove("hidden");
  setWorkflowStep(3);
  $("#message").textContent = "";
  const levelNames = { easy: "Fácil", medium: "Medio", optimal: "Óptimo" };
  $("#caption").textContent =
    `${counted(sheets.length, "plancha")} · Nivel ${levelNames[level] || "Fácil"} · ${counted(pieces(raw).length, "pieza detectada", "piezas detectadas")}${excludedCount ? " · " + excludedCount + " excluidas por grupo" : ""}${missing.length ? " · " + missing.length + " sin tablero" : ""}${oversized.length ? " · " + oversized.length + " fuera de formato" : ""}${rejected.length ? " · " + rejected.length + " rechazadas" : ""}`;
  renderBoardSummary();
  let total = sheets.reduce((a, s) => a + s.L * s.W, 0),
    area = sheets.reduce((a, s) => a + s.area, 0);
  $("#metrics").innerHTML = [
    ["Planchas requeridas", sheets.length, "separadas por perfil"],
    ["Piezas distribuidas", placed.length, `de ${activeDetected.length} activas`],
    ["Sin tablero", missing.length, "combinaciones material/espesor"],
    ["Fuera de formato", oversized.length, "no caben ni sin recorte"],
    ["Rechazadas", rejected.length, "omitidas por decisión"],
    [
      "Uso superficie",
      total ? Math.round((area / total) * 100) + "%" : "0%",
      "área piezas / área planchas",
    ],
  ]
    .map(
      (x) =>
        `<div class="metric"><span>${x[0]}</span><strong>${x[1]}</strong><small>${x[2]}</small></div>`,
    )
    .join("");
  let messages = [];
  if (missing.length)
    messages.push(
      `<li><b>Perfil pendiente:</b> ${missing
        .map((g) => {
          let exact = profiles.filter(
            (p) => norm(p.material) === norm(g.material) && sameThickness(p.thickness, g.thickness),
          );
          return exact.length
            ? `hay ${exact.length} perfil(es) para material ${esc(g.material)} · espesor ${esc(g.thickness)} mm; selecciona uno`
            : `no existe perfil para material ${esc(g.material)} · espesor ${esc(g.thickness)} mm`;
        })
        .join("; ")}. Crea o asigna el tablero correspondiente arriba.</li>`,
    );
  if (oversized.length)
    messages.push(
      ...oversized.map(
        (p) =>
          `<li>
            <b>No cabe: ${esc(p.name)}.</b> En la plantilla indica material/tablero <b>${esc(p.material)}</b> y espesor <b>${esc(p.thickness)} mm</b>; perfil seleccionado: <b>${esc(p.profile.name)} (${esc(p.profile.thickness)} mm)</b>, formato ${p.profile.length} × ${p.profile.width} mm. Pieza ${p.length} × ${p.width} mm; espacio útil por corte ${Math.max(0, p.usableL)} × ${Math.max(0, p.usableW)} mm.</li>`,
      ),
    );
  if (rejected.length)
    messages.push(
      ...rejected.map(
        (p) =>
          `<li><b>No incluida por decisión:</b> ${esc(p.name)} · tablero/material ${esc(p.material)} · espesor ${esc(p.thickness)} mm. Rechazaste reservar tablero sin recorte perimetral.</li>`,
      ),
    );
  let alert = $("#alerts");
  if (messages.length) {
    alert.className = "alerts";
    alert.innerHTML = `<h3>Revisar antes de cortar</h3><ul>${messages.join("")}</ul>${accepted.length ? `<p><b>Excepciones confirmadas:</b> ${accepted.length} pieza(s) se ubicaron en plancha(s) sin recorte perimetral.</p>` : ""}`;
  } else {
    alert.className = "alerts ok";
    alert.innerHTML = `<h3>Todos los materiales tienen tablero y las piezas caben en sus formatos.</h3>${accepted.length ? `<p>${accepted.length} pieza(s) confirmadas en plancha(s) sin recorte perimetral.</p>` : ""}`;
  }
  pendingPlan = null;
  active = 0;
  renderNav();
  renderSheet();
  renderCutTable();
  saveActiveProject();
  $("#results").scrollIntoView({ behavior: "smooth", block: "start" });
}
function renderNav() {
  let groups = [];
  for (let i = 0; i < sheets.length; i++) {
    let s = sheets[i],
      g = groups.find((x) => x.profile.id === s.profile.id);
    if (!g) {
      g = { profile: s.profile, indices: [] };
      groups.push(g);
    }
    g.indices.push(i);
  }
  let current = sheets[active]?.profile.id || groups[0]?.profile.id,
    currentGroup = groups.find((g) => g.profile.id === current),
    position = currentGroup?.indices.indexOf(active) ?? -1;
  $("#nav").innerHTML = `<div class="profile-tabs">
      ${groups.map((g) => `<button class="${g.profile.id === current ? "active" : ""}" data-profile="${g.profile.id}">${esc(g.profile.name)} · ${counted(g.indices.length, "plancha")}</button>`).join("")}</div>
      <div class="sheet-tabs">
      <div class="sheet-arrows">
      <button class="sheet-arrow" type="button" data-step="-1" aria-label="Plancha anterior" ${position <= 0 ? "disabled" : ""}>←</button>
      <button class="sheet-arrow" type="button" data-step="1" aria-label="Plancha siguiente" ${position < 0 || position >= currentGroup.indices.length - 1 ? "disabled" : ""}>→</button></div>
      <div class="sheet-numbers">${currentGroup ? currentGroup.indices.map((index, i) => `<button class="${index === active ? "active" : ""}" data-sheet="${index}">${i + 1}</button>`).join("") : ""}</div></div>`;
  $("#nav")
    .querySelectorAll("[data-profile]")
    .forEach(
      (b) =>
        (b.onclick = () => {
          let group = groups.find((g) => g.profile.id === b.dataset.profile);
          if (group) {
            active = group.indices[0];
            renderNav();
            renderSheet();
          }
        }),
    );
  $("#nav")
    .querySelectorAll("[data-sheet]")
    .forEach(
      (b) =>
        (b.onclick = () => {
          active = Number(b.dataset.sheet);
          renderNav();
          renderSheet();
        }),
    );
  $("#nav")
    .querySelectorAll("[data-step]")
    .forEach(
      (b) =>
        (b.onclick = () => {
          if (b.disabled || !currentGroup) return;
          active = currentGroup.indices[position + Number(b.dataset.step)];
          renderNav();
          renderSheet();
        }),
    );
}
function deriveCutAxes(sheet) {
  const parts = sheet.parts.map((p) => ({ x: p.x, y: p.y, w: p.cutW, h: p.cutH })),
    axes = [],
    kerf = Math.max(0, Number(sheet.k) || 0),
    eps = 0.01;
  const preferredAxis =
    sheet.cutPreference === "longitudinal" ? "y" : sheet.cutPreference === "crosswise" ? "x" : null;
  function split(items, region, depth) {
    if (items.length < 2 || depth >= parts.length) return;
    const options = [];
    for (const axis of ["x", "y"]) {
      const start = axis === "x" ? region.x : region.y,
        end = start + (axis === "x" ? region.w : region.h),
        edges = [
          ...new Set(items.flatMap((p) => (axis === "x" ? [p.x, p.x + p.w] : [p.y, p.y + p.h]))),
        ].sort((a, b) => a - b),
        candidates = new Set();
      if (kerf <= eps) for (const edge of edges) candidates.add(edge);
      for (let i = 0; i < edges.length - 1; i++)
        if (edges[i + 1] - edges[i] + eps >= kerf) candidates.add((edges[i] + edges[i + 1]) / 2);
      for (const coord of candidates) {
        if (coord <= start + eps || coord >= end - eps) continue;
        const before = [],
          after = [];
        let valid = true;
        for (const p of items) {
          const a = axis === "x" ? p.x : p.y,
            b = a + (axis === "x" ? p.w : p.h);
          if (b <= coord - kerf / 2 + eps) before.push(p);
          else if (a >= coord + kerf / 2 - eps) after.push(p);
          else {
            valid = false;
            break;
          }
        }
        if (!valid || !before.length || !after.length) continue;
        const lowArea = before.reduce((sum, p) => sum + p.w * p.h, 0),
          highArea = after.reduce((sum, p) => sum + p.w * p.h, 0),
          total = lowArea + highArea,
          imbalance =
            Math.abs(lowArea - highArea) / (total || 1) +
            (0.2 * Math.abs(before.length - after.length)) / items.length;
        const childA =
          axis === "x"
            ? { x: region.x, y: region.y, w: coord - kerf / 2 - region.x, h: region.h }
            : { x: region.x, y: region.y, w: region.w, h: coord - kerf / 2 - region.y };
        const childB =
          axis === "x"
            ? { x: coord + kerf / 2, y: region.y, w: end - coord - kerf / 2, h: region.h }
            : { x: region.x, y: coord + kerf / 2, w: region.w, h: end - coord - kerf / 2 };
        options.push({
          axis,
          coord,
          before,
          after,
          childA,
          childB,
          directionRank: preferredAxis ? (axis === preferredAxis ? 0 : 1) : 0,
          score: imbalance + (axis === "x" ? 0 : 0.0001),
        });
      }
    }
    if (!options.length) return;
    options.sort((a, b) => a.directionRank - b.directionRank || a.score - b.score);
    const cut = options[0];
    axes.push({ axis: cut.axis, coord: cut.coord, region: { ...region }, order: axes.length + 1 });
    split(cut.before, cut.childA, depth + 1);
    split(cut.after, cut.childB, depth + 1);
  }
  if (parts.length > 1) {
    const rootRegion = { x: 0, y: 0, w: sheet.L, h: sheet.W };
    if (preferredAxis) {
      const occupiedEnd = Math.max(
          ...parts.map((p) => (preferredAxis === "x" ? p.x + p.w : p.y + p.h)),
        ),
        boardLimit = preferredAxis === "x" ? sheet.L : sheet.W,
        boundaryCoord = occupiedEnd + kerf / 2;
      if (boundaryCoord > eps && boundaryCoord < boardLimit - eps) {
        axes.push({
          axis: preferredAxis,
          coord: boundaryCoord,
          region: { ...rootRegion },
          order: 1,
          boundary: true,
        });
        if (preferredAxis === "x") rootRegion.w = boundaryCoord;
        else rootRegion.h = boundaryCoord;
      }
    }
    split(parts, rootRegion, 0);
  }
  return axes;
}
const GROUP_COLORS = [
  "#E53935",
  "#1E88E5",
  "#7CB342",
  "#D81B60",
  "#6D4C41",
  "#3949AB",
  "#F9A825",
  "#00838F",
  "#F4511E",
  "#546E7A",
  "#8E24AA",
  "#C0CA33",
];
function groupColorEntries() {
  const unique = new Map();
  for (const p of pieces(raw)) {
    const key = norm(p.group);
    if (key && !unique.has(key)) unique.set(key, String(p.group).trim());
  }
  const used = new Set();
  return [...unique.entries()]
    .sort((a, b) => a[0].localeCompare(b[0], "es"))
    .map(([key, label], i) => {
      const fixed = key.includes("cocina")
          ? "#FF9100"
          : key.includes("closet")
            ? "#7B2CF6"
            : key.includes("logia")
              ? "#00A878"
              : null,
        color =
          fixed && !used.has(fixed)
            ? fixed
            : GROUP_COLORS.find((candidate) => !used.has(candidate)) ||
              "hsl(" + Math.round((i * 137.508 + 23) % 360) + " 88% 42%)";
      used.add(color);
      return { key, label, color };
    });
}
const ECONOMY_SHADES = [
  "#f3f3f3",
  "#e8e8e8",
  "#f8f8f8",
  "#ededed",
  "#e3e3e3",
  "#f5f5f5",
  "#eaeaea",
  "#fafafa",
];
function printGroupColors(economy = false) {
  return groupColorEntries().map((entry, index) => ({
    ...entry,
    color: economy ? ECONOMY_SHADES[index % ECONOMY_SHADES.length] : entry.color,
  }));
}
function isFullBoardCut(c, s) {
  const eps = 0.01;
  return c.axis === "x"
    ? Math.abs(c.region.y) < eps && Math.abs(c.region.h - s.W) < eps
    : Math.abs(c.region.x) < eps && Math.abs(c.region.w - s.L) < eps;
}
function groupColor(group, entries) {
  const key = norm(group);
  if (!key) return "#e8ecea";
  return entries.find((x) => x.key === key)?.color || "#e8ecea";
}
function cutEndpointArrows(x1, y1, x2, y2, size = 5, color = "#111111", width = 1.4) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (!len) return "";
  const ux = (x2 - x1) / len,
    uy = (y2 - y1) / len,
    px = -uy,
    py = ux,
    wing = size * 0.55,
    sx1 = x1 - ux * size + px * wing,
    sy1 = y1 - uy * size + py * wing,
    sx2 = x1 - ux * size - px * wing,
    sy2 = y1 - uy * size - py * wing,
    ex1 = x2 + ux * size + px * wing,
    ey1 = y2 + uy * size + py * wing,
    ex2 = x2 + ux * size - px * wing,
    ey2 = y2 + uy * size - py * wing;
  return `<path d="M${sx1} ${sy1} L${x1} ${y1} L${sx2} ${sy2} M${ex1} ${ey1} L${x2} ${y2} L${ex2} ${ey2}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
}
function groupLegendMarkup(parts, entries, ink = "#43564e") {
  const present = new Set(parts.map((p) => norm(p.group)).filter(Boolean));
  return entries
    .filter((x) => present.has(x.key))
    .map(
      (x) =>
        `<span class="group-key" style="color:${ink}"><svg viewBox="0 0 12 12" aria-hidden="true"><rect x=".8" y=".8" width="10.4" height="10.4" fill="#fff" stroke="${x.color}" stroke-width="2"/></svg><span>${esc(x.label)}</span></span>`,
    )
    .join("");
}
function renderSheet() {
  const s = sheets[active];
  if (!s) {
    $("#sheetTitle").textContent = "Sin placas";
    $("#sheetInfo").textContent = "";
    $("#drawing").innerHTML = "";
    $("#cutLegend").textContent = "";
    return;
  }
  const localIndex = sheets.filter((x) => x.profile.id === s.profile.id).indexOf(s) + 1,
    totalForProfile = sheets.filter((x) => x.profile.id === s.profile.id).length;
  $("#sheetTitle").textContent =
    `Plancha ${localIndex} · ${s.profile.name}${manualMode ? "" : " · " + s.g.thickness + " mm"}`;
  $("#sheetInfo").textContent =
    `${s.L} × ${s.W} mm · ${counted(s.parts.length, "pieza")} · tablero ${localIndex} de ${totalForProfile} · giro ${s.profile.rotate ? "permitido" : "bloqueado"} · ${s.trimless ? "SIN RECORTE PERIMETRAL" : "recorte perimetral aplicado"}`;
  const scale = 900 / s.L,
    sw = s.L * scale,
    sh = s.W * scale,
    colors = groupColorEntries();
  const blocks = s.parts
    .map((p, i) => {
      const x = p.x * scale,
        y = p.y * scale,
        w = p.cutW * scale,
        h = p.cutH * scale,
        name = pieceLabel(p),
        lengthHorizontal = !p.rotated,
        bottomNumber = Math.round(lengthHorizontal ? p.length : p.width),
        rightNumber = Math.round(lengthHorizontal ? p.width : p.length),
        nameFont = Math.max(9, Math.min(13, w / (name.length * 0.58), h * 0.23)),
        dimFont = 15,
        edge = groupColor(p.group, colors);
      const numbers = `<text x="${x + 4}" y="${y + h - 4}" text-anchor="start" dominant-baseline="auto" font-size="${dimFont}" font-weight="500" fill="#142c25">${bottomNumber}</text><text transform="translate(${x + w - 4} ${y + 4}) rotate(90)" text-anchor="start" dominant-baseline="hanging" font-size="${dimFont}" font-weight="500" fill="#142c25">${rightNumber}</text>`;
      const label = pieceLabelSvg(p, x, y, w, h, 9, 16);
      return `<g><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="${edge}" stroke-width="2.5"/><title>${esc(name)} · largo ${Math.round(p.length)} mm · ancho ${Math.round(p.width)} mm${p.rotated ? " · girada 90°" : ""}</title>${label}${numbers}</g>`;
    })
    .join("");
  const cuts = deriveCutAxes(s).filter((c) => isFullBoardCut(c, s)),
    cutMarks = cuts
      .map((c) => {
        let x1, y1, x2, y2;
        if (c.axis === "x") {
          x1 = x2 = c.coord * scale;
          y1 = c.region.y * scale;
          y2 = (c.region.y + c.region.h) * scale;
        } else {
          x1 = c.region.x * scale;
          x2 = (c.region.x + c.region.w) * scale;
          y1 = y2 = c.coord * scale;
        }
        return `<g><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#4a4a4a" stroke-width="1.6" stroke-dasharray="12 8" opacity=".9"/>${cutEndpointArrows(x1, y1, x2, y2, 5, "#111111", 1.5)}</g>`;
      })
      .join("");
  const completeCuts = cuts.length === s.parts.length - 1;
  const cutNote =
      s.parts.length < 2
        ? "No hay cortes internos para esta plancha."
        : completeCuts
          ? "Ejes discontinuos: cortes guillotina a lo largo completo de la plancha."
          : "Ejes discontinuos: solo cortes que atraviesan toda la plancha.",
    legend = groupLegendMarkup(s.parts, colors, "#43564e");
  $("#cutLegend").innerHTML =
    `${cutNote}${legend ? `<span class="group-legend">${legend}</span>` : ""}`;
  $("#drawing").innerHTML =
    `<svg viewBox="-10 -10 ${sw + 20} ${sh + 20}" role="img"><rect width="${sw}" height="${sh}" fill="#fbfcfb" stroke="#879a91"/>${blocks}${cutMarks}</svg>`;
}
function renderCutTable() {
  let groups = [];
  for (const p of placed) {
    let g = groups.find((x) => x.id === p.profileId);
    if (!g) {
      let profile = profiles.find((x) => x.id === p.profileId);
      g = {
        id: p.profileId,
        name: p.profile,
        material: profile?.material || p.material,
        thickness: profile?.thickness || p.thickness,
        rows: [],
      };
      groups.push(g);
    }
    g.rows.push(p);
  }
  $("#cuts").innerHTML =
    groups
      .map(
        (g) =>
          `<section class="cut-group"><h4>${esc(g.name)}${manualMode ? "" : " · " + esc(g.material) + " · " + esc(g.thickness) + " mm"}</h4><table><thead><tr><th>Placa</th><th>Grupo</th><th>Módulo</th><th>Pieza</th><th>Medida de corte</th><th>Girado</th><th>Recorte</th><th></th></tr></thead><tbody>${g.rows
            .sort((a, b) => a.sheet - b.sheet || a.name.localeCompare(b.name))
            .map(
              (p) =>
                `<tr>
                  <td>${p.sheet}</td>
                  <td>${esc(p.group)}</td>
                  <td>${esc(p.module)}</td>
                  <td>${esc(p.name)}</td>
                  <td>${Math.round(p.cutW)} × ${Math.round(p.cutH)} mm</td>
                  <td>${p.rotated ? "Sí" : "No"}</td>
                  <td>${p.trimless ? "Sin recorte" : "Aplicado"}</td>
                  <td>
                  <button type="button" class="secondary edit-piece-button" data-edit-piece="${esc(p.id)}">Editar</button></td>
                  </tr>
                  ${
                    editingPieceId === p.id
                      ? `<tr class="piece-edit-row">
                  <td colspan="8">
                  <form data-piece-form="${esc(p.id)}">
                  <div class="piece-edit-grid">
                  <label>Grupo<input name="group" value="${esc(p.group)}"></label>
                  <label>Módulo<input name="module" value="${esc(p.module)}"></label>
                  <label>Pieza<input name="name" value="${esc(p.name)}"></label>
                  <label>Material<input name="material" value="${esc(p.material)}"></label>
                  <label>Espesor (mm)<input name="thickness" value="${esc(p.thickness)}"></label>
                  <label>Largo (mm)<input name="length" type="number" min="1" step="0.1" value="${p.length}"></label>
                  <label>Ancho (mm)<input name="width" type="number" min="1" step="0.1" value="${p.width}"></label></div>
                  <div class="piece-edit-actions">
                  <small>El cambio se aplicará a esta pieza en el proyecto; luego vuelve a optimizar.</small>
                  <button type="button" class="secondary" data-cancel-piece>Cancelar</button>
                  <button type="submit" class="save-button">Guardar pieza</button></div></form></td>
                  </tr>`
                      : ""
                  }`,
            )
            .join("")}</tbody></table></section>`,
      )
      .join("") || '<p class="note">No hay piezas asignadas a tableros para mostrar.</p>';
  $("#cuts")
    .querySelectorAll("[data-edit-piece]")
    .forEach(
      (button) =>
        (button.onclick = () => {
          editingPieceId = button.dataset.editPiece;
          renderCutTable();
        }),
    );
  $("#cuts")
    .querySelectorAll("[data-cancel-piece]")
    .forEach(
      (button) =>
        (button.onclick = () => {
          editingPieceId = null;
          renderCutTable();
        }),
    );
  $("#cuts")
    .querySelectorAll("[data-piece-form]")
    .forEach(
      (form) =>
        (form.onsubmit = (event) => {
          event.preventDefault();
          savePieceEdit(form.dataset.pieceForm, form);
        }),
    );
}
function savePieceEdit(id, form) {
  const data = new FormData(form),
    length = num(data.get("length")),
    width = num(data.get("width"));
  if (!Number.isFinite(length) || !Number.isFinite(width) || length <= 0 || width <= 0) {
    $("#message").textContent = "Largo y ancho deben ser mayores que cero.";
    return;
  }
  pieceOverrides[id] = {
    group: String(data.get("group") || "").trim(),
    module: String(data.get("module") || "").trim(),
    name: String(data.get("name") || "").trim() || "Pieza sin nombre",
    material: String(data.get("material") || "").trim() || "Sin material",
    thickness: String(data.get("thickness") || "").trim() || "Sin espesor",
    length,
    width,
  };
  editingPieceId = null;
  pendingPlan = null;
  sheets = [];
  placed = [];
  $("#results").classList.add("hidden");
  $("#exceptions").classList.add("hidden");
  if (manualMode) {
    preview(raw, false);
    $("#manualPrint").classList.add("hidden");
    $("#manualResultPrompt").classList.remove("hidden");
    $("#manualStatus").textContent = "Pieza actualizada. Vuelve a calcular el plano.";
    $("#manualStatus").className = "manual-status";
  } else {
    setWorkflowStep(2);
    updateRun();
  }
  $("#message").textContent =
    "Pieza actualizada en el proyecto. Revisa el perfil si cambió material/espesor y vuelve a optimizar.";
  saveActiveProject();
}
document.querySelectorAll(".hub-export-action").forEach(b => b.addEventListener("click", openHubMaterialExport));
document.getElementById("hubExportClose").addEventListener("click", closeHubMaterialExport);
document.getElementById("hubExportCancel").addEventListener("click", closeHubMaterialExport);
document.getElementById("hubExportConfirm").addEventListener("click", exportHubMaterialsToProject);
document.getElementById("hubMaterialExportModal").addEventListener("click", function (event) {
  if (event.target.id === "hubMaterialExportModal") closeHubMaterialExport();
});
document.addEventListener("keydown", function (event) {
  if (event.key === "Escape") closeHubMaterialExport();
});
$("#exportCurrentPdf").onclick = () => {
  if (sheets[active]) downloadPdf(sheets[active].profile.id);
};
$("#export").onclick = () => {
  let rows = [
    [
      "Placa",
      "Tablero",
      "Material",
      "Espesor",
      "Grupo",
      "Módulo",
      "Pieza",
      "Largo corte mm",
      "Ancho corte mm",
      "X mm",
      "Y mm",
      "Girado",
      "Recorte perimetral",
    ],
    ...[...placed]
      .sort(
        (a, b) =>
          profiles.findIndex((p) => p.id === a.profileId) -
            profiles.findIndex((p) => p.id === b.profileId) || a.sheet - b.sheet,
      )
      .map((p) => [
        p.sheet,
        p.profile,
        p.material,
        p.thickness,
        p.group,
        p.module,
        p.name,
        Math.round(p.cutW),
        Math.round(p.cutH),
        Math.round(p.x),
        Math.round(p.y),
        p.rotated ? "Sí" : "No",
        p.trimless ? "Sin recorte" : "Aplicado",
      ]),
  ];
  let data =
      "\ufeff" +
      rows
        .map((r) => r.map((v) => '"' + String(v ?? "").replace(/"/g, '""') + '"').join(";"))
        .join("\r\n"),
    a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: "text/csv;charset=utf-8" }));
  a.download = "recsa-plan-cortes.csv";
  a.click();
  URL.revokeObjectURL(a.href);
};
let projectStorageMode = "local",
  projectUserId = null,
  projectSyncQueue = Promise.resolve(),
  projects = loadProjects("recsa-cut-projects"),
  activeProject = null;
function setWorkflowStep(step) {
  const target = Number(step);
  if (target === 3 && $("#results").classList.contains("hidden")) return;
  workflowStep = target;
  $("#resultExcelStatus").hidden = true;
  document
    .querySelectorAll("[data-workflow-panel]")
    .forEach((panel) =>
      panel.classList.toggle(
        "workflow-panel-hidden",
        Number(panel.dataset.workflowPanel) !== target,
      ),
    );
  document.querySelectorAll("[data-workflow-target]").forEach((button) => {
    const active = Number(button.dataset.workflowTarget) === target;
    button.classList.toggle("active", active);
    if (button.classList.contains("workflow-step")) {
      if (active) button.setAttribute("aria-current", "step");
      else button.removeAttribute("aria-current");
    }
    if (button.dataset.workflowTarget === "3")
      button.disabled = $("#results").classList.contains("hidden");
  });
}
document
  .querySelectorAll("[data-workflow-target]")
  .forEach((button) =>
    button.addEventListener("click", () => setWorkflowStep(button.dataset.workflowTarget)),
  );
function loadProjects(key = "recsa-cut-projects") {
  try {
    return JSON.parse(localStorage.getItem(key) || "[]");
  } catch {
    return [];
  }
}
function projectCacheKey() {
  return projectUserId ? "recsa-cut-projects-user-" + projectUserId : "recsa-cut-projects";
}
function updateSyncLabel(label, warning = false) {
  const status = $("#cutSync");
  status.textContent = label;
  status.classList.toggle("warning", warning);
}
function setProjectStorageStatus(text, error = false) {
  updateSyncLabel(
    projectStorageMode === "account"
      ? error
        ? "Revisa el guardado"
        : "En tu cuenta"
      : projectStorageMode === "account-cache"
        ? "Sin sincronizar"
        : "En este navegador",
    error,
  );
  const node = $("#projectStorageStatus");
  if (node) {
    node.textContent = text;
    node.classList.toggle("error", error);
  }
}
function projectToDatabase(project) {
  return {
    id: String(project.id),
    user_id: projectUserId,
    name: String(project.name || "Proyecto"),
    state: project.state || {},
    created_at: project.createdAt || new Date().toISOString(),
    updated_at: project.updatedAt || new Date().toISOString(),
  };
}
function projectFromDatabase(row) {
  return {
    unsynced: false,
    id: String(row.id),
    name: String(row.name || "Proyecto"),
    state: row.state || {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
async function initializeProjectStorage() {
  const cloud = window.recsaSupabase;
  if (!cloud || !cloud.auth) {
    projectStorageMode = "local";
    projects = loadProjects();
    setProjectStorageStatus(
      "Tus proyectos se guardan en este navegador. Inicia sesión en el Hub para compartir materiales.",
    );
    renderProjects();
    return;
  }
  let auth;
  try {
    auth = await cloud.auth.getUser();
  } catch (error) {
    auth = { error };
  }
  if (auth.error && auth.error.name !== "AuthSessionMissingError") {
    projectStorageMode = "local";
    projects = loadProjects();
    setProjectStorageStatus(
      "No se pudo comprobar la cuenta. Los proyectos siguen guardándose en este navegador.",
      true,
    );
    renderProjects();
    return;
  }
  const user = auth.data?.user;
  if (!user) {
    projectStorageMode = "local";
    projectUserId = null;
    projects = loadProjects();
    setProjectStorageStatus("Sin sesión: los proyectos se guardan solo en este navegador.");
    renderProjects();
    return;
  }
  projectUserId = user.id;
  projectStorageMode = "account";
  setHubExportVisibility(true);
  setProjectStorageStatus("Cargando los proyectos privados de tu cuenta…");
  const cached = loadProjects(projectCacheKey());
  let result;
  try {
    result = await HubUI.fetchRows(() =>
      cloud
        .from("cut_projects")
        .select("id,user_id,name,state,created_at,updated_at")
        .order("updated_at", { ascending: false })
        .order("id"),
    );
  } catch (error) {
    result = { error };
  }
  if (result.error) {
    projectStorageMode = "account-cache";
    projects = cached;
    setProjectStorageStatus(
      "No se pudo cargar tu cuenta. Los cambios se guardarán en este navegador hasta que vuelvas a conectarte.",
      true,
    );
    renderProjects();
    return;
  }
  let remote = (result.data || []).map(projectFromDatabase);
  const byId = new Map(remote.map((p) => [p.id, p]));
  const pending = [];
  for (const draft of cached) {
    const server = byId.get(String(draft.id));
    if (!server && draft.unsynced !== false) {
      pending.push(draft);
      continue;
    }
    if (!draft.unsynced || !server || Date.parse(server.updatedAt) === Date.parse(draft.updatedAt))
      continue;
    // No sobrescribimos la edición de otra sesión con una versión sin sincronizar.
    pending.push({
      ...draft,
      id: "recovered-" + draft.id + "-" + Date.parse(draft.updatedAt),
      name: draft.name + " (copia recuperada)",
    });
  }
  if (pending.length) {
    let uploaded;
    try {
      uploaded = await cloud
        .from("cut_projects")
        .upsert(pending.map(projectToDatabase), { onConflict: "user_id,id" });
    } catch (error) {
      uploaded = { error };
    }
    if (uploaded.error) {
      projectStorageMode = "account-cache";
      projects = [...remote, ...pending];
      setProjectStorageStatus(
        "No se pudo sincronizar la copia de esta cuenta. Los cambios siguen guardados aquí y se intentará de nuevo al cargar.",
        true,
      );
      renderProjects();
      return;
    }
    let refreshed;
    try {
      refreshed = await HubUI.fetchRows(() =>
        cloud
          .from("cut_projects")
          .select("id,user_id,name,state,created_at,updated_at")
          .order("updated_at", { ascending: false })
          .order("id"),
      );
    } catch (error) {
      refreshed = { error };
    }
    if (refreshed.error) {
      projectStorageMode = "account-cache";
      projects = [...remote, ...pending];
      setProjectStorageStatus(
        "La copia se envió, pero no se pudo actualizar la lista. Recarga para verificar.",
        true,
      );
      renderProjects();
      return;
    }
    remote = (refreshed.data || []).map(projectFromDatabase);
  }
  projects = remote;
  try {
    localStorage.setItem(projectCacheKey(), JSON.stringify(projects));
  } catch {}
  const guestProjects = loadProjects("recsa-cut-projects"),
    importButton = $("#importLocalProjects");
  importButton.hidden = !guestProjects.length;
  setProjectStorageStatus(
    "Con sesión: los proyectos se guardan en tu cuenta y solo tú puedes verlos." +
      (guestProjects.length
        ? " Hay " + guestProjects.length + " proyecto(s) locales que puedes importar."
        : ""),
  );
  renderProjects();
}
async function importLocalProjects() {
  const guest = loadProjects("recsa-cut-projects");
  if (!guest.length || !projectUserId || projectStorageMode !== "account") return;
  if (
    !confirm(
      "Se copiarán " +
        guest.length +
        " proyecto(s) de este navegador a tu cuenta personal. ¿Continuar?",
    )
  )
    return;
  const existing = new Set(projects.map((p) => String(p.id))),
    copies = guest.map((p) => ({
      ...p,
      id: existing.has(String(p.id))
        ? "project-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8)
        : String(p.id),
    })),
    { error } = await window.recsaSupabase
      .from("cut_projects")
      .upsert(copies.map(projectToDatabase), { onConflict: "user_id,id" });
  if (error) {
    setProjectStorageStatus(
      "No se pudieron importar los proyectos locales. Siguen guardados en este navegador.",
      true,
    );
    return;
  }
  projects = [...projects, ...copies];
  try {
    localStorage.setItem(projectCacheKey(), JSON.stringify(projects));
    localStorage.removeItem("recsa-cut-projects");
  } catch {}
  $("#importLocalProjects").hidden = true;
  setProjectStorageStatus("Proyectos locales importados a tu cuenta personal.");
  renderProjects();
}
function persistProjects(changed) {
  const key = projectCacheKey();
  if (changed && projectUserId) changed.unsynced = true;
  let cached = true;
  try {
    localStorage.setItem(key, JSON.stringify(projects));
  } catch {
    cached = false;
    if (projectStorageMode !== "account") {
      updateSyncLabel("Sin guardar", true);
      HubUI.notify("No hay espacio para guardar los cambios en este navegador.", true);
      return false;
    }
  }
  if (projectStorageMode === "account" && projectUserId && projects.length) {
    if (!changed) return true;
    const rows = [structuredClone(projectToDatabase(changed))],
      cloud = window.recsaSupabase;
    updateSyncLabel("Guardando…");
    projectSyncQueue = projectSyncQueue
      .then(async () => {
        const { error } = await cloud
          .from("cut_projects")
          .upsert(rows, { onConflict: "user_id,id" });
        if (error) throw error;
        if (changed.updatedAt === rows[0].updated_at) {
          changed.unsynced = false;
          try {
            localStorage.setItem(key, JSON.stringify(projects));
          } catch {}
        }
        if (projects.some((p) => p.unsynced)) return;
        setProjectStorageStatus(
          "Guardado en tu cuenta personal. Solo tú puedes ver estos proyectos.",
        );
      })
      .catch((error) => {
        console.error("No se pudo sincronizar los proyectos personales:", error);
        if (cached) projectStorageMode = "account-cache";
        const message = cached
          ? "Los cambios quedaron en este navegador. Vuelve a abrir el optimizador con conexión para sincronizarlos."
          : "No se pudo guardar. Mantén esta pestaña abierta y reintenta al recuperar la conexión.";
        setProjectStorageStatus(message, true);
        HubUI.notify(message, true);
      });
  } else if (projectStorageMode === "local")
    setProjectStorageStatus("Sin sesión: los proyectos se guardan solo en este navegador.");
  return true;
}
function projectResultSnapshot() {
  if ($("#results").classList.contains("hidden")) return null;
  return {
    sheets: sheets.map((s) => ({ ...s, g: { thickness: s.g.thickness }, free: [] })),
    placed,
    caption: $("#caption").textContent,
    metrics: $("#metrics").innerHTML,
    alertsClass: $("#alerts").className,
    alerts: $("#alerts").innerHTML,
  };
}
function saveActiveProject() {
  if (!activeProject) return;
  const saved = activeProject;
  if (!projects.includes(saved)) {
    if (!manualMode || raw.length < 2) return;
    projects.push(saved);
  }
  if (manualMode) {
    const name = $("#manualProjectName").value.trim();
    if (name) saved.name = name;
  }
  saved.state = {
    mode: manualMode ? "manual" : "template",
    raw,
    sourceExcelBase64,
    editedCells,
    groupChoices,
    excludedGroups,
    excludedMaterials,
    pieceOverrides,
    settings: manualMode
      ? { kerf: $("#manualKerf").value, trim: "0", level: $("#manualOptimizationLevel").value }
      : { kerf: $("#kerf").value, trim: $("#trim").value, level: $("#optimizationLevel").value },
    manualBoard: manualMode
      ? {
          material: $("#manualBoardMaterial").value,
          thickness: $("#manualBoardThickness").value,
          length: $("#manualBoardLength").value,
          width: $("#manualBoardWidth").value,
          rotate: $("#manualBoardRotate").checked,
        }
      : null,
    manualProfileId: manualMode ? manualProfileId : null,
    result: projectResultSnapshot(),
  };
  saved.updatedAt = new Date().toISOString();
  activeProject = saved;
  persistProjects(saved);
}
$("#pastCuts").addEventListener("click", enterTemplateMode);
$("#cutSearch").addEventListener("input", renderProjects);
function renderProjects() {
  const box = $("#projectList"),
    ordered = projects
      .filter((p) => HubUI.matches($("#cutSearch").value, p.name))
      .sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
  if (!ordered.length && projects.length) {
    box.innerHTML = '<div class="ui-empty">No hay proyectos con ese nombre.</div>';
    return;
  }
  if (!ordered.length) {
    box.innerHTML =
      '<div class="project-empty">Todavía no tienes proyectos. Crea uno para comenzar una optimización.</div>';
    return;
  }
  box.innerHTML = ordered
    .map((p) => {
      const state = p.state || {},
        boardCount = state.result?.sheets?.length || 0,
        rows = Array.isArray(state.raw) ? state.raw : [],
        parts = pieces(rows),
        pieceCount = parts.length,
        materialCount = new Set(
          parts.map((piece) => `${norm(piece.material)}|||${norm(piece.thickness)}`),
        ).size,
        date = new Date(p.updatedAt || p.createdAt).toLocaleDateString("es-CL"),
        hasResult = boardCount > 0;
      return `<article class="project-item" data-project-card="${esc(p.id)}" role="link" tabindex="0" aria-label="Abrir proyecto ${esc(p.name)}">
        <div class="project-card-head">
        <span class="project-icon">${HubUI.icon(p.state?.mode === "manual" ? "bounding-box-circles" : "file-earmark-excel")}</span>
        <div class="project-main">
        <h2>${esc(p.name)}</h2>
        <small>Actualizado ${esc(date)} · ${counted(pieceCount, "pieza")}</small></div>
        <span class="project-state ${hasResult ? "ready" : ""}">${hasResult ? "Optimizado" : "En preparación"}</span></div>
        <div class="project-stats">
        <div class="project-stat">
        <span>Materiales</span><strong>${materialCount}</strong>
        <small>${materialCount === 1 ? "tipo detectado" : "tipos detectados"}</small></div>
        <div class="project-stat">
        <span>Planchas</span><strong>${boardCount}</strong>
        <small>${boardCount === 1 ? "plancha" : "planchas"} de todos los materiales</small></div></div>
        <div class="project-actions">
        <button type="button" data-open-project="${esc(p.id)}">Abrir proyecto <span>→</span></button>
        <button type="button" class="delete" data-delete-project="${esc(p.id)}" aria-label="Eliminar ${esc(p.name)}" title="Eliminar proyecto">Eliminar</button></div>
        </article>`;
    })
    .join("");
  box
    .querySelectorAll("[data-open-project]")
    .forEach((b) => (b.onclick = () => openProject(b.dataset.openProject)));
  box.querySelectorAll("[data-project-card]").forEach((card) => {
    const open = () => openProject(card.dataset.projectCard);
    card.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;
      open();
    });
    card.addEventListener("keydown", (e) => {
      if (e.target !== card) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
  });
  box.querySelectorAll("[data-delete-project]").forEach(
    (b) =>
      (b.onclick = async () => {
        const p = projects.find((x) => x.id === b.dataset.deleteProject);
        if (!p || !confirm(`¿Eliminar el proyecto "${p.name}" y su optimización guardada?`)) return;
        if (projectStorageMode === "account-cache") {
          setProjectStorageStatus(
            "No se puede eliminar mientras la base de datos está desconectada; vuelve a cargar cuando tengas conexión.",
            true,
          );
          return;
        }
        if (projectStorageMode === "account" && projectUserId) {
          await projectSyncQueue;
          if (projectStorageMode !== "account") {
            setProjectStorageStatus(
              "No se pudo confirmar la sincronización; no se eliminó el proyecto.",
              true,
            );
            return;
          }
          const { error } = await window.recsaSupabase
            .from("cut_projects")
            .delete()
            .eq("id", String(p.id))
            .eq("user_id", projectUserId);
          if (error) {
            setProjectStorageStatus(
              "No se pudo eliminar el proyecto de la cuenta. Revisa tu conexión e inténtalo otra vez.",
              true,
            );
            return;
          }
        }
        projects = projects.filter((x) => x.id !== p.id);
        try {
          localStorage.setItem(projectCacheKey(), JSON.stringify(projects));
        } catch {}
        renderProjects();
      }),
  );
}
function showHome() {
  activeProject = null;
  pendingPlan = null;
  $("#projectWorkspace").classList.add("hidden");
  $("#home").classList.remove("hidden");
  renderProjects();
}
document.querySelectorAll("[data-segmented-excel]").forEach((button) => {
  const status = button.closest("#results") ? $("#resultExcelStatus") : $("#status");
  button.onclick = () => HubUI.busy(button, () => downloadSegmentedExcel(status));
});
$("#manualPieceForm").addEventListener("submit", addManualPiece);
$("#chooseManualMode").addEventListener("click", () => enterManualMode());
$("#chooseTemplateMode").addEventListener("click", enterTemplateMode);
$("#backToModes").addEventListener("click", () => {
  $("#home").classList.add("hidden");
  $("#modeHome").classList.remove("hidden");
});
$("#manualBack").addEventListener("click", leaveManualMode);
$("#manualQuickForm").addEventListener("submit", addQuickManualPiece);
$("#manualProjectName").addEventListener("change", () => {
  if (manualMode) saveActiveProject();
});
[
  "manualBoardMaterial",
  "manualBoardThickness",
  "manualBoardLength",
  "manualBoardWidth",
  "manualKerf",
  "manualOptimizationLevel",
  "manualBoardRotate",
].forEach((id) =>
  $("#" + id).addEventListener("change", () => {
    if (manualMode) {
      const material = $("#manualBoardMaterial").value.trim(),
        thickness = $("#manualBoardThickness").value;
      if (material && num(thickness) > 0)
        raw.slice(1).forEach((row) => {
          row[3] = material;
          row[4] = thickness;
        });
      if (pieces(raw).length) {
        sheets = [];
        placed = [];
        pendingPlan = null;
        preview(raw, false);
        $("#manualPrint").classList.add("hidden");
        $("#manualResultPrompt").classList.remove("hidden");
        $("#manualStatus").className = "manual-status";
        $("#manualStatus").textContent =
          "Las medidas o los ajustes cambiaron. Vuelve a optimizar para actualizar el plano.";
      }
      saveActiveProject();
    }
  }),
);
$("#manualOptimize").addEventListener("click", (e) =>
  calculateWithFeedback(e.currentTarget, optimizeManual),
);
$("#manualPrint").addEventListener("click", () => {
  if (sheets[active]) downloadPdf(sheets[active].profile.id);
});
function createProject() {
  const name = $("#projectName").value.trim();
  if (!name) {
    $("#projectName").focus();
    return;
  }
  const now = new Date().toISOString(),
    project = {
      id: `project-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name,
      createdAt: now,
      updatedAt: now,
      state: {
        raw: [],
        groupChoices: {},
        settings: { kerf: "3.2", trim: "10", level: "medium" },
        result: null,
      },
    };
  projects.push(project);
  if (!persistProjects(project)) {
    projects = projects.filter((p) => p.id !== project.id);
    alert("No se pudo guardar el proyecto en este navegador.");
    return;
  }
  $("#projectForm").classList.add("hidden");
  $("#projectName").value = "";
  $("#cutSearch").value = "";
  openProject(project.id);
}
// Los resultados anteriores guardaban fragmentos HTML. Solo conservamos su formato de texto.
function restoreSummary(host, html) {
  const fragment = document.createElement("template");
  fragment.innerHTML = html || "";
  const tags = new Set(["DIV", "SPAN", "STRONG", "SMALL", "H3", "P", "B", "UL", "LI", "BR"]);
  for (const node of fragment.content.querySelectorAll("*")) {
    if (!tags.has(node.tagName)) {
      node.remove();
      continue;
    }
    const metric = node.tagName === "DIV" && node.classList.contains("metric");
    for (const attr of [...node.attributes]) node.removeAttribute(attr.name);
    if (metric) node.className = "metric";
  }
  host.replaceChildren(fragment.content);
}
function restoreProjectResult(result) {
  if (!result) return;
  const legacyMedium = String(result.caption || "").includes("nivel Medio");
  sheets = (result.sheets || []).map((sheet) =>
    sheet.cutPreference
      ? sheet
      : legacyMedium
        ? { ...sheet, cutPreference: "longitudinal" }
        : sheet,
  );
  placed = result.placed || [];
  active = 0;
  $("#caption").textContent = result.caption || "";
  renderBoardSummary();
  restoreSummary($("#metrics"), result.metrics);
  $("#alerts").className = ["alerts", "alerts ok"].includes(result.alertsClass)
    ? result.alertsClass
    : "alerts hidden";
  restoreSummary($("#alerts"), result.alerts);
  $("#results").classList.remove("hidden");
  setWorkflowStep(3);
  renderNav();
  renderSheet();
  renderCutTable();
}
function openProject(id) {
  const project = projects.find((p) => p.id === id);
  if (!project) return;
  const state = project.state || {};
  if (state.mode === "manual") {
    enterManualMode(project);
    return;
  }
  manualMode = false;
  restoreManualLayout();
  editingListedRow = null;
  activeProject = project;
  pendingPlan = null;
  file.value = "";
  document.getElementById("message").textContent = "";
  $("#manualWorkspace").classList.add("hidden");
  $("#home").classList.add("hidden");
  $("#projectWorkspace").classList.remove("hidden");
  $("#workspaceTitle").textContent = project.name;
  $("#projectBadge").textContent = "PROYECTO · RECSA";
  $("#kerf").value = state.settings?.kerf ?? "3.2";
  $("#trim").value = state.settings?.trim ?? "10";
  $("#optimizationLevel").value = state.settings?.level || "medium";
  $("#exceptions").classList.add("hidden");
  $("#results").classList.add("hidden");
  $("#profileForm").classList.add("hidden");
  raw = Array.isArray(state.raw) ? state.raw : [];
  sourceExcelBase64 = state.sourceExcelBase64 || null;
  editedCells = state.editedCells || {};
  setWorkflowStep(raw.length ? 2 : 1);
  groupChoices = {};
  sheets = [];
  placed = [];
  if (raw.length) {
    preview(raw);
    setWorkflowStep(1);
    groupChoices = { ...(state.groupChoices || {}) };
    excludedGroups = { ...(state.excludedGroups || {}) };
    excludedMaterials = { ...(state.excludedMaterials || {}) };
    pieceOverrides = { ...(state.pieceOverrides || {}) };
    renderGroupChoices(groupPieces());
    $("#status").textContent =
      `Proyecto guardado · ${pieces(raw).length} piezas · puedes cargar una nueva plantilla para reemplazarla.`;
    $("#status").className = "status success";
    restoreProjectResult(state.result);
    if (!state.result) setWorkflowStep(2);
  } else {
    $("#preview").classList.add("hidden");
    $("#groupProfiles").classList.add("hidden");
    $("#status").textContent =
      "Usaremos las columnas A–G: módulo, pieza, material, espesor, cantidad, largo y ancho.";
    $("#status").className = "status";
    $("#message").textContent = "";
    run.disabled = true;
  }
}
$("#createProject").onclick = () => {
  $("#projectForm").classList.remove("hidden");
  $("#projectName").focus();
};
$("#cancelProject").onclick = () => {
  $("#projectForm").classList.add("hidden");
  $("#projectName").value = "";
};
$("#saveProject").onclick = createProject;
$("#projectName").addEventListener("keydown", (e) => {
  if (e.key === "Enter") createProject();
});
$("#backHome").onclick = showHome;
function restoreManualLayout() {
  const previewEl = $("#preview"),
    resultsEl = $("#results");
  if (manualPreviewMarker?.parentNode) {
    manualPreviewMarker.parentNode.insertBefore(previewEl, manualPreviewMarker);
    manualPreviewMarker.remove();
    manualPreviewMarker = null;
  }
  if (manualResultsMarker?.parentNode) {
    manualResultsMarker.parentNode.insertBefore(resultsEl, manualResultsMarker);
    manualResultsMarker.remove();
    manualResultsMarker = null;
  }
}
function enterManualMode(projectToOpen = null) {
  if (activeProject && (!projectToOpen || activeProject.id !== projectToOpen.id))
    saveActiveProject();
  manualMode = true;
  const state = projectToOpen?.state || {},
    isExisting = !!projectToOpen,
    now = new Date().toISOString();
  if (isExisting) {
    activeProject = projectToOpen;
    manualProfileId = state.manualProfileId || `manual-runtime-${projectToOpen.id}`;
    raw = Array.isArray(state.raw) ? state.raw : [cols];
    groupChoices = { ...(state.groupChoices || {}) };
    excludedGroups = { ...(state.excludedGroups || {}) };
    excludedMaterials = { ...(state.excludedMaterials || {}) };
    pieceOverrides = { ...(state.pieceOverrides || {}) };
  } else {
    const id = `manual-project-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    manualProfileId = `manual-runtime-${id}`;
    raw = [cols];
    sourceExcelBase64 = null;
    sheets = [];
    placed = [];
    groupChoices = {};
    excludedGroups = {};
    excludedMaterials = {};
    pieceOverrides = {};
    projectToOpen = {
      id,
      name: "Proyecto",
      createdAt: now,
      updatedAt: now,
      state: { mode: "manual", raw: [cols] },
    };
    activeProject = projectToOpen;
  }
  sourceExcelBase64 = null;
  sheets = [];
  placed = [];
  pendingPlan = null;
  editingPieceId = null;
  editingListedRow = null;
  const previewEl = $("#preview"),
    resultsEl = $("#results");
  if (!manualPreviewMarker) {
    manualPreviewMarker = document.createComment("preview-home");
    previewEl.parentNode.insertBefore(manualPreviewMarker, previewEl);
  }
  if (!manualResultsMarker) {
    manualResultsMarker = document.createComment("results-home");
    resultsEl.parentNode.insertBefore(manualResultsMarker, resultsEl);
  }
  $("#manualPieceListHost").appendChild(previewEl);
  $("#manualResultHost").appendChild(resultsEl);
  const board = state.manualBoard || {};
  $("#manualProjectName").value = isExisting ? projectToOpen.name || "Proyecto" : "Proyecto";
  $("#manualOptimizationLevel").value = state.settings?.level || "medium";
  $("#manualKerf").value = state.settings?.kerf ?? "3.2";
  $("#manualBoardMaterial").value = board.material || "Mármol";
  $("#manualBoardThickness").value = board.thickness || "20";
  $("#manualBoardLength").value = board.length || "3200";
  $("#manualBoardWidth").value = board.width || "1600";
  $("#manualBoardRotate").checked = board.rotate !== false;
  if (isExisting && board.material) {
    profiles = profiles.filter((item) => item.id !== manualProfileId);
    profiles.push({
      id: manualProfileId,
      name: `${board.material} ${board.thickness} mm`,
      material: board.material,
      thickness: num(board.thickness),
      length: num(board.length),
      width: num(board.width),
      rotate: board.rotate !== false,
    });
  }
  $("#modeHome").classList.add("hidden");
  $("#home").classList.add("hidden");
  $("#projectWorkspace").classList.add("hidden");
  $("#manualWorkspace").classList.remove("hidden");
  $("#manualOptimize").disabled = !pieces(raw).length;
  $("#manualStatus").textContent = isExisting
    ? "Proyecto manual cargado · los cambios se guardan automáticamente."
    : "Agrega las medidas de la primera pieza para comenzar.";
  $("#manualStatus").className = "manual-status success";
  $("#manualResultPrompt").classList.toggle("hidden", !!state.result);
  $("#manualPrint").classList.toggle("hidden", !state.result);
  $("#results").classList.add("hidden");
  $("#results").classList.remove("workflow-panel-hidden");
  setWorkflowStep(state.result ? 3 : 1);
  preview(raw, false);
  if (isExisting && state.result) {
    restoreProjectResult(state.result);
    $("#manualResultPrompt").classList.add("hidden");
    $("#manualPrint").classList.remove("hidden");
  }
  if (!isExisting) $("#manualProjectName").focus();
}
function enterTemplateMode() {
  $("#cutSearch").value = "";
  renderProjects();
  $("#modeHome").classList.add("hidden");
  $("#manualWorkspace").classList.add("hidden");
  $("#home").classList.remove("hidden");
  $("#projectWorkspace").classList.add("hidden");
}
function leaveManualMode() {
  $("#manualQuickForm").reset();
  manualMode = false;
  restoreManualLayout();
  profiles = profiles.filter((profile) => profile.id !== manualProfileId);
  manualProfileId = null;
  activeProject = null;
  raw = [];
  sheets = [];
  placed = [];
  pendingPlan = null;
  groupChoices = {};
  excludedGroups = {};
  excludedMaterials = {};
  pieceOverrides = {};
  $("#manualWorkspace").classList.add("hidden");
  $("#home").classList.add("hidden");
  $("#projectWorkspace").classList.add("hidden");
  $("#modeHome").classList.remove("hidden");
  $("#results").classList.add("hidden");
  $("#manualPrint").classList.add("hidden");
  $("#preview").classList.add("hidden");
  $("#excelTools").classList.add("hidden");
}
function addQuickManualPiece(event) {
  event.preventDefault();
  const form = event.currentTarget,
    data = new FormData(form),
    name = String(data.get("name") || "").trim(),
    length = num(data.get("length")),
    width = num(data.get("width")),
    quantity = num(data.get("quantity"));
  if (
    !name ||
    ![length, width, quantity].every(Number.isFinite) ||
    length <= 0 ||
    width <= 0 ||
    !Number.isInteger(quantity) ||
    quantity < 1
  ) {
    $("#manualStatus").textContent = "Revisa el nombre, las medidas y la cantidad.";
    $("#manualStatus").className = "manual-status error";
    return;
  }
  if (!raw.length) raw = [cols];
  raw.push([
    "MANUAL",
    "",
    name,
    $("#manualBoardMaterial").value.trim() || "Mármol",
    String(num($("#manualBoardThickness").value) || 20),
    quantity,
    length,
    width,
  ]);
  sheets = [];
  placed = [];
  pendingPlan = null;
  editingPieceId = null;
  preview(raw, false, true);
  setWorkflowStep(1);
  $("#manualResultPrompt").classList.remove("hidden");
  $("#manualPrint").classList.add("hidden");
  $("#manualStatus").textContent =
    `${counted(pieces(raw).length, "pieza")} en el listado. Se agregó ${name} · ${length} × ${width} mm.`;
  $("#manualStatus").className = "manual-status success";
  $("#manualOptimize").disabled = !pieces(raw).length;
  form.elements.name.value = "";
  form.elements.length.value = "";
  form.elements.width.value = "";
  form.elements.quantity.value = "1";
  form.elements.name.focus();
  saveActiveProject();
}
function prepareManualOptimization() {
  const material = $("#manualBoardMaterial").value.trim(),
    thickness = num($("#manualBoardThickness").value),
    length = num($("#manualBoardLength").value),
    width = num($("#manualBoardWidth").value),
    kerf = num($("#manualKerf").value),
    valid = pieces(raw);
  if (!valid.length) {
    $("#manualStatus").textContent = "Agregue al menos una pieza antes de optimizar.";
    $("#manualStatus").className = "manual-status error";
    return false;
  }
  if (
    !material ||
    ![thickness, length, width, kerf].every(Number.isFinite) ||
    thickness <= 0 ||
    length <= 0 ||
    width <= 0 ||
    kerf < 0
  ) {
    $("#manualStatus").textContent =
      "Revise material, espesor, dimensiones de la plancha y ancho de disco.";
    $("#manualStatus").className = "manual-status error";
    return false;
  }
  const name = $("#manualProjectName").value.trim() || "Corte manual";
  activeProject.name = name;
  const profile = {
    id: manualProfileId,
    name: `${material} ${thickness} mm`,
    material,
    thickness,
    length,
    width,
    rotate: $("#manualBoardRotate").checked,
  };
  profiles = profiles.filter((item) => item.id !== manualProfileId);
  profiles.push(profile);
  raw.slice(1).forEach((row) => {
    row[3] = material;
    row[4] = String(thickness);
  });
  groupChoices = { [`${norm(material)}|||${norm(thickness)}`]: manualProfileId };
  excludedGroups = {};
  excludedMaterials = {};
  pieceOverrides = {};
  $("#kerf").value = kerf;
  $("#trim").value = "0";
  $("#optimizationLevel").value = $("#manualOptimizationLevel").value;
  $("#workspaceTitle").textContent = name;
  $("#manualResultPrompt").classList.add("hidden");
  $("#manualStatus").textContent =
    `Optimizando ${counted(valid.length, "pieza")} en ${length} × ${width} mm…`;
  $("#manualStatus").className = "manual-status";
  updateRun();
  return true;
}
function optimizeManual() {
  if (!prepareManualOptimization()) return;
  optimizeNow();
  if (!$("#results").classList.contains("hidden")) {
    $("#results").classList.remove("workflow-panel-hidden");
    $("#manualResultPrompt").classList.add("hidden");
    $("#manualPrint").classList.remove("hidden");
    $("#manualStatus").textContent =
      "Cálculo terminado. Revisa el plano antes de imprimir o guardar en PDF.";
    $("#manualStatus").className = "manual-status success";
  } else {
    $("#manualStatus").textContent =
      $("#message").textContent ||
      "No se pudo completar la optimización. Revise las medidas ingresadas.";
    $("#manualStatus").className = "manual-status error";
  }
}
function printSheetSvg(s, index, total, colors = printGroupColors(false)) {
  const x0 = 70,
    y0 = 55,
    L = s.L,
    W = s.W,
    turnBoard = W > L,
    boardW = turnBoard ? W : L,
    boardH = turnBoard ? L : W,
    bottom = y0 + boardH + 65,
    right = x0 + boardW + 65,
    viewW = boardW + 230,
    viewH = boardH + 170,
    ink = "#000000",
    edge = "#000000";
  const blocks = s.parts
    .map((p) => {
      const x = x0 + (turnBoard ? p.y : p.x),
        y = y0 + (turnBoard ? p.x : p.y),
        w = turnBoard ? p.cutH : p.cutW,
        h = turnBoard ? p.cutW : p.cutH,
        name = pieceLabel(p),
        lengthHorizontal = turnBoard ? p.rotated : !p.rotated,
        bottomNumber = Math.round(lengthHorizontal ? p.length : p.width),
        rightNumber = Math.round(lengthHorizontal ? p.width : p.length),
        dimFont = 44,
        label = pieceLabelSvg(p, x, y, w, h, 18, 34, "#000000");
      return `<g>
        <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="${groupColor(p.group, colors)}" stroke-width="3"/><title>${esc(name)} · largo ${Math.round(p.length)} mm · ancho ${Math.round(p.width)} mm${p.rotated ? " · girada 90°" : ""}</title>${label}<text x="${x + 14}" y="${y + h - 10}" text-anchor="start" font-size="${dimFont}" font-weight="500" fill="${ink}">${bottomNumber}</text>
        <text transform="translate(${x + w - 10} ${y + 10}) rotate(90)" text-anchor="start" dominant-baseline="hanging" font-size="${dimFont}" font-weight="500" fill="${ink}">${rightNumber}</text></g>`;
    })
    .join("");
  const cutLines = deriveCutAxes(s)
    .filter((c) => isFullBoardCut(c, s))
    .map((c) => {
      let x1, y1, x2, y2;
      if (!turnBoard) {
        if (c.axis === "x") {
          x1 = x2 = x0 + c.coord;
          y1 = y0 + c.region.y;
          y2 = y0 + c.region.y + c.region.h;
        } else {
          x1 = x0 + c.region.x;
          x2 = x0 + c.region.x + c.region.w;
          y1 = y2 = y0 + c.coord;
        }
      } else {
        if (c.axis === "x") {
          x1 = x0 + c.region.y;
          x2 = x0 + c.region.y + c.region.h;
          y1 = y2 = y0 + c.coord;
        } else {
          x1 = x2 = x0 + c.coord;
          y1 = y0 + c.region.x;
          y2 = y0 + c.region.x + c.region.w;
        }
      }
      return (
        '<g><line x1="' +
        x1 +
        '" y1="' +
        y1 +
        '" x2="' +
        x2 +
        '" y2="' +
        y2 +
        '" stroke="#4a4a4a" stroke-width="2.6" stroke-dasharray="28 18" opacity=".95"/>' +
        cutEndpointArrows(x1, y1, x2, y2, 26, ink, 4) +
        "</g>"
      );
    })
    .join("");
  const horizontalLabel = turnBoard ? `ANCHO ${W} mm` : `LARGO ${L} mm`,
    verticalLabel = turnBoard ? `LARGO ${L} mm` : `ANCHO ${W} mm`;
  return `<svg class="sheet-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewW} ${viewH}" role="img" aria-label="Plano de corte plancha ${index + 1} de ${total}">
    <defs><marker id="arrow${index}" markerWidth="8" markerHeight="8" refX="5" refY="3" orient="auto-start-reverse" markerUnits="userSpaceOnUse">
    <path d="M0,0 L6,3 L0,6" fill="none" stroke="${ink}" stroke-width="1.2"/></marker></defs>
    <rect x="${x0}" y="${y0}" width="${boardW}" height="${boardH}" fill="#fff" stroke="${ink}" stroke-width="3"/>${blocks}${cutLines}<line x1="${x0}" y1="${y0 + boardH + 12}" x2="${x0}" y2="${bottom - 10}" stroke="${ink}" stroke-width="1.5"/>
    <line x1="${x0 + boardW}" y1="${y0 + boardH + 12}" x2="${x0 + boardW}" y2="${bottom - 10}" stroke="${ink}" stroke-width="1.5"/>
    <line x1="${x0 + 12}" y1="${bottom}" x2="${x0 + boardW - 12}" y2="${bottom}" stroke="${ink}" stroke-width="2" marker-start="url(#arrow${index})" marker-end="url(#arrow${index})"/>
    <text x="${x0 + 8}" y="${bottom + 28}" text-anchor="start" font-size="24" font-weight="700" fill="${ink}">${horizontalLabel}</text>
    <line x1="${x0 + boardW + 12}" y1="${y0}" x2="${right - 10}" y2="${y0}" stroke="${ink}" stroke-width="1.5"/>
    <line x1="${x0 + boardW + 12}" y1="${y0 + boardH}" x2="${right - 10}" y2="${y0 + boardH}" stroke="${ink}" stroke-width="1.5"/>
    <line x1="${right}" y1="${y0 + 12}" x2="${right}" y2="${y0 + boardH - 12}" stroke="${ink}" stroke-width="2" marker-start="url(#arrow${index})" marker-end="url(#arrow${index})"/>
    <text x="${right + 78}" y="${y0 - 18}" text-anchor="end" font-size="24" font-weight="700" fill="${ink}">${verticalLabel}</text>
    </svg>`;
}
function downloadPdf(profileId) {
  if (!profileId) return;
  const profileSheets = sheets.filter((s) => s.profile.id === profileId);
  if (!profileSheets.length) return;
  const popup = window.open("", "_blank", "width=1200,height=850");
  if (!popup) {
    HubUI.notify("Permite las ventanas emergentes para generar el plano PDF.", true);
    return;
  }
  const printColors = printGroupColors(false),
    name = activeProject?.name || "Proyecto RECSA",
    profileName = profiles.find((p) => p.id === profileId)?.name || "Tablero",
    pdfName = name + " - " + profileName + " - Planos de corte",
    pages = profileSheets
      .map(
        (s, i) =>
          `<section class="page"><header><div class="header-main"><div class="header-title"><p>RECSA · PLANO DE CORTE</p><h1>${esc(name)}</h1><strong>${esc(s.profile.name)} · ${esc(s.profile.thickness)} mm · ${s.L} × ${s.W} mm${s.trimless ? " · SIN RECORTE PERIMETRAL" : ""}</strong></div><div class="group-legend header-group-legend">${groupLegendMarkup(
            sheets
              .filter((sheet) => sheet.profile.id === s.profile.id)
              .flatMap((sheet) => sheet.parts),
            printColors,
            "#000000",
          )}</div></div><b>PLANCHA ${i + 1} DE ${profileSheets.length}</b></header>${printSheetSvg(s, i, profileSheets.length, printColors)}<footer>${esc(s.profile.name)} · ${esc(s.profile.thickness)} mm · ${s.L} × ${s.W} mm · ${s.parts.length} piezas · Página ${i + 1} de ${profileSheets.length} · Ejes discontinuos: cortes a lo largo completo de la plancha</footer></section>`,
      )
      .join("");
  popup.document.open();
  popup.document.write(
    `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>${esc(pdfName)}</title><link rel="stylesheet" href="${new URL("print.css?v=0.2.0", document.baseURI).href}"></head><body class="">${pages}<script>window.onload=()=>setTimeout(()=>window.print(),500)<\/script></body></html>`,
  );
  popup.document.close();
}
document
  .getElementById("sampleBtn")
  .addEventListener("click", () => setTimeout(saveActiveProject, 0));
["kerf", "trim", "optimizationLevel"].forEach((id) =>
  document.getElementById(id).addEventListener("change", saveActiveProject),
);
$("#importLocalProjects").addEventListener("click", importLocalProjects);
const entryButtons = ["#chooseManualMode", "#chooseTemplateMode", "#pastCuts"].map((id) => $(id));
entryButtons.forEach((b) => (b.disabled = true));
initializeProjectStorage()
  .catch(() =>
    setProjectStorageStatus("No se pudieron cargar tus proyectos. Revisa la conexión.", true),
  )
  .finally(() => entryButtons.forEach((b) => (b.disabled = false)));
if (window.recsaSupabase && window.recsaSupabase.auth)
  window.recsaSupabase.auth.onAuthStateChange(function (_event, session) {
    setHubExportVisibility(!!(session && session.user));
  });
renderProfiles();
setWorkflowStep(1);
syncSharedProfiles(true);
setInterval(() => syncSharedProfiles(false), 30000);
window.addEventListener("focus", () => syncSharedProfiles(false));
