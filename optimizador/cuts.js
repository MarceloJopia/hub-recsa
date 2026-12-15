// Cálculo en milímetros, independiente del navegador y del almacenamiento.
(function (root) {
  "use strict";
  function newSheet(g, profile, t, k, index) {
    return {
      g,
      profile,
      L: profile.length,
      W: profile.width,
      t,
      k,
      trimless: t === 0,
      free: [{ x: 0, y: 0, w: profile.length - t, h: profile.width - t }],
      parts: [],
      area: 0,
    };
  }
  function partFitsAtTrim(p, profile, t, k, rot = profile.rotate) {
    let maxL = profile.length - t,
      maxW = profile.width - t;
    const fitsDimension = (size, available) =>
      size <= available + 1e-6 &&
      (Math.abs(size - available) < 0.01 || size + k <= available + 1e-6);
    const fit = (w, h) => fitsDimension(w, maxL) && fitsDimension(h, maxW);
    return fit(p.length, p.width) || (rot && fit(p.width, p.length));
  }
  function fitsWithoutTrim(p, profile, k) {
    const fitsDimension = (size, available) =>
      size <= available + 1e-6 &&
      (Math.abs(size - available) < 0.01 || size + k <= available + 1e-6);
    const fit = (w, h) => fitsDimension(w, profile.length) && fitsDimension(h, profile.width);
    if (fit(p.length, p.width)) return { rotated: false };
    if (profile.rotate && fit(p.width, p.length)) return { rotated: true };
    return null;
  }
  function put(ss, p, rot, k, splitMode = "vertical") {
    let best = null;
    for (let si = 0; si < ss.length; si++)
      for (let ri = 0; ri < ss[si].free.length; ri++) {
        let r = ss[si].free[ri];
        for (let turn of rot ? [false, true] : [false]) {
          let w = turn ? p.width : p.length,
            h = turn ? p.length : p.width,
            kw = r.w - w > 0.01 ? k : 0,
            kh = r.h - h > 0.01 ? k : 0,
            uw = w + kw,
            uh = h + kh;
          if (uw > r.w + 1e-6 || uh > r.h + 1e-6) continue;
          let score = (r.w * r.h - uw * uh) * 10 + Math.min(r.w - uw, r.h - uh);
          if (!best || score < best.score) best = { si, ri, r, turn, w, h, uw, uh, score };
        }
      }
    if (!best) return false;
    let s = ss[best.si],
      r = s.free.splice(best.ri, 1)[0],
      rightW = r.w - best.uw,
      bottomH = r.h - best.uh;
    if (splitMode === "vertical") {
      if (rightW > 0.01) s.free.push({ x: r.x + best.uw, y: r.y, w: rightW, h: r.h });
      if (bottomH > 0.01) s.free.push({ x: r.x, y: r.y + best.uh, w: best.uw, h: bottomH });
    } else {
      if (rightW > 0.01) s.free.push({ x: r.x + best.uw, y: r.y, w: rightW, h: best.uh });
      if (bottomH > 0.01) s.free.push({ x: r.x, y: r.y + best.uh, w: r.w, h: bottomH });
    }
    s.parts.push({
      ...p,
      x: r.x + s.t,
      y: r.y + s.t,
      cutW: best.w,
      cutH: best.h,
      rotated: best.turn,
    });
    s.area += best.w * best.h;
    return true;
  }
  function putMaxRects(ss, p, rot, k, scoreMode = "area") {
    let best = null;
    for (let si = 0; si < ss.length; si++)
      for (let ri = 0; ri < ss[si].free.length; ri++) {
        const r = ss[si].free[ri];
        for (const turn of rot ? [false, true] : [false]) {
          const w = turn ? p.width : p.length,
            h = turn ? p.length : p.width;
          const usedW = w + (r.w - w > 0.01 ? k : 0),
            usedH = h + (r.h - h > 0.01 ? k : 0);
          if (usedW > r.w + 1e-6 || usedH > r.h + 1e-6) continue;
          const dw = r.w - usedW,
            dh = r.h - usedH,
            area = r.w * r.h - usedW * usedH;
          const score =
            scoreMode === "short"
              ? Math.min(dw, dh) * 100000 + Math.max(dw, dh)
              : scoreMode === "long"
                ? Math.max(dw, dh) * 100000 + Math.min(dw, dh)
                : scoreMode === "bottom"
                  ? r.y + h + usedH * 1e-4
                  : area * 100000 + Math.min(dw, dh);
          if (!best || score < best.score) best = { si, ri, r, turn, w, h, usedW, usedH, score };
        }
      }
    if (!best) return false;
    const s = ss[best.si],
      x = best.r.x,
      y = best.r.y,
      placedRect = { x, y, w: best.usedW, h: best.usedH };
    const intersects = (a, b) =>
      a.x < b.x + b.w - 1e-6 &&
      a.x + a.w > b.x + 1e-6 &&
      a.y < b.y + b.h - 1e-6 &&
      a.y + a.h > b.y + 1e-6;
    const next = [];
    for (const r of s.free) {
      if (!intersects(r, placedRect)) {
        next.push(r);
        continue;
      }
      if (placedRect.x > r.x + 1e-6) next.push({ x: r.x, y: r.y, w: placedRect.x - r.x, h: r.h });
      if (placedRect.x + placedRect.w < r.x + r.w - 1e-6)
        next.push({
          x: placedRect.x + placedRect.w,
          y: r.y,
          w: r.x + r.w - (placedRect.x + placedRect.w),
          h: r.h,
        });
      if (placedRect.y > r.y + 1e-6) next.push({ x: r.x, y: r.y, w: r.w, h: placedRect.y - r.y });
      if (placedRect.y + placedRect.h < r.y + r.h - 1e-6)
        next.push({
          x: r.x,
          y: placedRect.y + placedRect.h,
          w: r.w,
          h: r.y + r.h - (placedRect.y + placedRect.h),
        });
    }
    s.free = [];
    for (const r of next) {
      const contains = (a, b) =>
        a.x <= b.x + 1e-6 &&
        a.y <= b.y + 1e-6 &&
        a.x + a.w >= b.x + b.w - 1e-6 &&
        a.y + a.h >= b.y + b.h - 1e-6;
      if (s.free.some((q) => contains(q, r))) continue;
      s.free = s.free.filter((q) => !contains(r, q));
      s.free.push(r);
    }
    s.parts.push({ ...p, x: x + s.t, y: y + s.t, cutW: best.w, cutH: best.h, rotated: best.turn });
    s.area += best.w * best.h;
    return true;
  }
  function cloneSheets(input) {
    return input.map((s) => ({
      ...s,
      free: s.free.map((r) => ({ ...r })),
      parts: s.parts.map((p) => ({ ...p })),
    }));
  }
  function optimizeGroup(g, profile, t, k, level = "medium", initialSheets = []) {
    const source = [...g.parts];
    const sorts = [
      (a, b) =>
        b.length * b.width - a.length * a.width ||
        Math.max(b.length, b.width) - Math.max(a.length, a.width),
      (a, b) =>
        Math.max(b.length, b.width) - Math.max(a.length, a.width) ||
        b.length * b.width - a.length * a.width,
      (a, b) =>
        b.length + b.width - (a.length + a.width) || b.length * b.width - a.length * a.width,
      (a, b) => b.length - a.length || b.width - a.width,
      (a, b) => b.width - a.width || b.length - a.length,
      (a, b) =>
        Math.min(b.length, b.width) - Math.min(a.length, a.width) ||
        b.length * b.width - a.length * a.width,
      (a, b) =>
        Math.abs(b.length / b.width - 1) - Math.abs(a.length / a.width - 1) ||
        b.length * b.width - a.length * a.width,
    ];
    // Multi-start deterministic search: preserve the established size-based
    // orders, then perturb local neighborhoods so a single greedy order does
    // not decide the number of boards. The seed keeps results repeatable.
    const seedText = source.map((p) => `${p.name}:${p.length}x${p.width}`).join("|");
    let seed = 0;
    for (let i = 0; i < seedText.length; i++)
      seed = (Math.imul(seed, 31) + seedText.charCodeAt(i)) >>> 0;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const candidates = [];
    for (const compare of sorts) {
      const base = [...source].sort(compare);
      candidates.push(base);
      for (const windowSize of level === "optimal" ? [6] : level === "medium" ? [3, 6, 12] : []) {
        const mixed = [...base];
        for (let start = 0; start < mixed.length; start += windowSize) {
          const end = Math.min(start + windowSize, mixed.length);
          for (let i = end - 1; i > start; i--) {
            const j = start + Math.floor(random() * (i - start + 1));
            [mixed[i], mixed[j]] = [mixed[j], mixed[i]];
          }
        }
        candidates.push(mixed);
      }
    }
    if (level === "easy") {
      candidates.splice(0, candidates.length, [...source].sort(sorts[0]));
    }
    const strategies =
      level === "easy"
        ? [{ type: "guillotine", split: "vertical" }]
        : level === "medium"
          ? [
              { type: "guillotine", split: "horizontal", direction: "longitudinal" },
              { type: "guillotine", split: "vertical", direction: "crosswise" },
            ]
          : [
              { type: "guillotine", split: "vertical" },
              { type: "guillotine", split: "horizontal" },
              { type: "maxrects", score: "area" },
              { type: "maxrects", score: "short" },
              { type: "maxrects", score: "long" },
              { type: "maxrects", score: "bottom" },
            ];
    let best = null;
    for (const ordered of candidates)
      for (const strategy of strategies) {
        let out = cloneSheets(initialSheets),
          oversized = [];
        for (const p of ordered) {
          let rot = profile.rotate;
          if (!partFitsAtTrim(p, profile, t, k, rot)) {
            oversized.push(p);
            continue;
          }
          let add =
            strategy.type === "maxrects"
              ? (ss, part) => putMaxRects(ss, part, rot, k, strategy.score)
              : (ss, part) => put(ss, part, rot, k, strategy.split);
          if (!add(out, p)) {
            out.push(newSheet(g, profile, t, k, out.length + 1));
            add(out, p);
          }
        }
        const freeCount = out.reduce((n, s) => n + s.free.length, 0);
        const largestRemnant = out.reduce(
            (max, s) => s.free.reduce((largest, r) => Math.max(largest, r.w * r.h), max),
            0,
          ),
          directionRank = level === "medium" ? (strategy.direction === "longitudinal" ? 0 : 1) : 0;
        if (
          !best ||
          out.length < best.out.length ||
          (out.length === best.out.length && directionRank < best.directionRank) ||
          (out.length === best.out.length &&
            directionRank === best.directionRank &&
            freeCount < best.freeCount) ||
          (out.length === best.out.length &&
            directionRank === best.directionRank &&
            freeCount === best.freeCount &&
            largestRemnant > best.largestRemnant)
        )
          best = {
            out,
            oversized,
            freeCount,
            largestRemnant,
            directionRank,
            direction: strategy.direction,
          };
      }
    if (best && level === "medium")
      best.out.forEach((sheet) => (sheet.cutPreference = best.direction));
    return best || { out: [], oversized: source };
  }

  function hubExportGroups(sheets) {
    var groups = new Map();
    (sheets || []).forEach(function (sheet) {
      var profile = sheet.profile || {},
        key = String(profile.id || profile.name || profile.material || "board");
      if (!groups.has(key)) groups.set(key, { profile: profile, sheets: [] });
      groups.get(key).sheets.push(sheet);
    });
    return Array.from(groups.values());
  }
  function hubExportRows(sheets) {
    return hubExportGroups(sheets).map(function (group) {
      var profile = group.profile,
        count = group.sheets.length,
        title = String(profile.name || profile.material || "Tablero").trim();
      return {
        name: title + " — " + count + " " + (count === 1 ? "plancha" : "planchas"),
        detail:
          String(profile.material || title) +
          (profile.thickness ? " · " + profile.thickness + " mm" : ""),
        quantity: count,
      };
    });
  }

  const core = { partFitsAtTrim, fitsWithoutTrim, optimizeGroup, hubExportGroups, hubExportRows };
  if (typeof module !== "undefined" && module.exports) module.exports = core;
  else root.RecsaCuts = core;
})(globalThis);
