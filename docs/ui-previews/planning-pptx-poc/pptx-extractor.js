/**
 * 浏览器端纯离线 .pptx 配色主题 & 版式 DNA 萃取器
 * 仅解压 ppt/theme/*.xml 与 ppt/slides/*.xml（跳过大体积音视频/图片），
 * 100MB+ 真实企划 PPT 也可在 1~2 秒内完成配色聚类、对比度校准与版式骨架统计。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.PptxDnaExtractor = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  function hexToRgb(hex) {
    const h = String(hex || '').replace(/^#/, '').trim();
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
    return {
      r: parseInt(h.slice(0, 2), 16),
      g: parseInt(h.slice(2, 4), 16),
      b: parseInt(h.slice(4, 6), 16)
    };
  }

  function rgbToHex(r, g, b) {
    const clamp = v => Math.max(0, Math.min(255, Math.round(v)));
    return [clamp(r), clamp(g), clamp(b)].map(v => v.toString(16).padStart(2, '0')).join('').toUpperCase();
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
        case g: h = (b - r) / d + 2; break;
        case b: h = (r - g) / d + 4; break;
      }
      h *= 60;
    }
    return { h, s, l };
  }

  function luminance(hex) {
    const rgb = hexToRgb(hex);
    if (!rgb) return 0.5;
    const toLin = v => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * toLin(rgb.r) + 0.7152 * toLin(rgb.g) + 0.0722 * toLin(rgb.b);
  }

  function mixHex(hexA, hexB, ratioA) {
    const a = hexToRgb(hexA), b = hexToRgb(hexB);
    if (!a || !b) return hexA || 'FFFFFF';
    const rb = 1 - ratioA;
    return rgbToHex(a.r * ratioA + b.r * rb, a.g * ratioA + b.g * rb, a.b * ratioA + b.b * rb);
  }

  function isChromatic(hex) {
    const rgb = hexToRgb(hex);
    if (!rgb) return false;
    const { s, l } = rgbToHsl(rgb.r, rgb.g, rgb.b);
    return s >= 0.22 && l >= 0.12 && l <= 0.86;
  }

  function hueDistance(hexA, hexB) {
    const a = hexToRgb(hexA), b = hexToRgb(hexB);
    if (!a || !b) return 0;
    const ha = rgbToHsl(a.r, a.g, a.b).h;
    const hb = rgbToHsl(b.r, b.g, b.b).h;
    const d = Math.abs(ha - hb);
    return Math.min(d, 360 - d);
  }

  function colorDistance(hexA, hexB) {
    const a = hexToRgb(hexA), b = hexToRgb(hexB);
    if (!a || !b) return 999;
    return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
  }

  function parseXmlString(xmlStr) {
    const parser = new DOMParser();
    return parser.parseFromString(xmlStr, 'application/xml');
  }

  function getByLocalName(node, localName) {
    const out = [];
    const all = node.getElementsByTagName('*');
    for (let i = 0; i < all.length; i++) {
      if (all[i].localName === localName) out.push(all[i]);
    }
    return out;
  }

  function directChild(node, localName) {
    if (!node || !node.childNodes) return null;
    for (let i = 0; i < node.childNodes.length; i++) {
      const c = node.childNodes[i];
      if (c.nodeType === 1 && c.localName === localName) return c;
    }
    return null;
  }

  function resolveColorFromFill(solidFill, scheme) {
    if (!solidFill) return null;
    const srgb = directChild(solidFill, 'srgbClr');
    if (srgb && srgb.getAttribute('val')) {
      const v = srgb.getAttribute('val').toUpperCase();
      return /^[0-9A-F]{6}$/.test(v) ? v : null;
    }
    const sch = directChild(solidFill, 'schemeClr');
    if (sch && sch.getAttribute('val')) {
      const key = sch.getAttribute('val');
      const alias = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' }[key] || key;
      const mapped = scheme[alias];
      return mapped && /^[0-9A-F]{6}$/.test(mapped) ? mapped : null;
    }
    return null;
  }

  function synthesizeTheme(name, scheme, fillCounts, tableCounts, bgCounts, fonts) {
    // 合并高频色彩（表头与形状填充加权）
    const score = {};
    const addScore = (hex, w) => {
      if (!hex || !/^[0-9A-F]{6}$/.test(hex)) return;
      score[hex] = (score[hex] || 0) + w;
    };
    Object.entries(fillCounts).forEach(([c, n]) => addScore(c, n));
    Object.entries(tableCounts).forEach(([c, n]) => addScore(c, n * 1.4));
    ['accent1', 'accent2', 'accent3', 'accent4'].forEach((k, i) => {
      if (scheme[k]) addScore(scheme[k], Math.max(4, 14 - i * 3));
    });

    const rankedAll = Object.entries(score).sort((a, b) => b[1] - a[1]);
    // 去重相近色得到调色板候选
    const rawSwatches = [];
    for (const [hex] of rankedAll) {
      if (hex === 'FFFFFF' || hex === '000000') continue;
      if (rawSwatches.every(x => colorDistance(x, hex) > 26)) {
        rawSwatches.push(hex);
      }
      if (rawSwatches.length >= 12) break;
    }

    // 判别是否为暗色底 PPT
    let darkBgVotes = 0, lightBgVotes = 0;
    Object.entries(bgCounts).forEach(([hex, n]) => {
      if (luminance(hex) < 0.22) darkBgVotes += n;
      else lightBgVotes += n;
    });
    const isDark = darkBgVotes > lightBgVotes && darkBgVotes >= 3;

    // 挑选主色 primary（高频且具备色彩饱和度，避免纯黄太刺眼作浅底文字）
    const chromaticRanked = rankedAll.filter(([c]) => isChromatic(c));
    let primary = chromaticRanked.length ? chromaticRanked[0][0] : (scheme.accent1 || '2563EB');
    // 如果是极亮纯黄 (FFFF00)，退居其次
    if (luminance(primary) > 0.78 && chromaticRanked.length > 1) {
      const alt = chromaticRanked.find(([c]) => luminance(c) <= 0.72);
      if (alt) primary = alt[0];
    }

    // 挑选强调色 accent（色相差异 >= 28° 且饱和度足够）
    let accent = null;
    for (const [c] of chromaticRanked) {
      if (c !== primary && hueDistance(c, primary) >= 28 && luminance(c) <= 0.78) {
        accent = c;
        break;
      }
    }
    if (!accent) {
      accent = mixHex(primary, isDark ? 'F59E0B' : '0EA5E9', 0.35);
    }

    // 挑选表头底色：优先看素材里实际高频非白表头色
    const rankedTbl = Object.entries(tableCounts)
      .filter(([c]) => c !== 'FFFFFF' && luminance(c) < 0.55)
      .sort((a, b) => b[1] - a[1]);
    const tableHeaderBg = rankedTbl.length
      ? rankedTbl[0][0]
      : (isDark ? '1E293B' : mixHex(primary, '0F172A', 0.65));

    const primaryDark = isDark ? mixHex(primary, '0B1120', 0.75) : mixHex(primary, '0F172A', 0.62);
    const coverBg = isDark ? '060A14' : (luminance(tableHeaderBg) < 0.28 ? tableHeaderBg : mixHex(primary, '0F172A', 0.32));
    const bg = isDark ? '0B1120' : mixHex(primary, 'FFFFFF', 0.025);
    const surface = isDark ? '151F32' : 'FFFFFF';
    const surfaceAlt = isDark ? '1E293B' : mixHex(primary, 'FFFFFF', 0.085);
    const tableStripe = isDark ? '111A2E' : mixHex(primary, 'FFFFFF', 0.045);
    const border = isDark ? '334155' : mixHex(primary, 'CBD5E1', 0.16);
    const tableHeaderText = luminance(tableHeaderBg) < 0.45 ? 'FFFFFF' : '0F172A';

    const theme = {
      id: 'extracted-' + Date.now().toString(36),
      name: name.slice(0, 14),
      desc: `素材萃取 · 主色 #${primary} / 辅色 #${accent}${fonts.major ? ' · ' + fonts.major : ''}`,
      isDark,
      bg,
      surface,
      surfaceAlt,
      coverBg,
      coverText: 'F8FAFC',
      coverMuted: mixHex(coverBg, 'FFFFFF', 0.28),
      primary,
      primaryDark,
      accent,
      text: isDark ? 'F1F5F9' : '18181B',
      muted: isDark ? '94A3B8' : '52525B',
      border,
      tableHeaderBg,
      tableHeaderText,
      tableStripe,
      semantic: isDark
        ? { greenBg: '064E3B', greenText: '6EE7B7', amberBg: '78350F', amberText: 'FDE68A', redBg: '7F1D1D', redText: 'FCA5A5', blueBg: '1E3A8A', blueText: '93C5FD', purpleBg: '4C1D95', purpleText: 'DDD6FE' }
        : { greenBg: 'DCFCE7', greenText: '166534', amberBg: 'FEF3C7', amberText: '92400E', redBg: 'FEE2E2', redText: '991B1B', blueBg: 'DBEAFE', blueText: '1E40AF', purpleBg: 'F3E8FF', purpleText: '6B21A8' },
      chartColors: [primary, accent, primaryDark, '14B8A6']
    };

    return { theme, rawSwatches };
  }

  async function extractFromFile(file, JSZipLib) {
    const t0 = performance.now();
    const zip = await JSZipLib.loadAsync(file);
    const names = Object.keys(zip.files);

    // 1. 解析 theme1.xml
    const themeFiles = names.filter(n => /^ppt\/theme\/theme\d+\.xml$/.test(n)).sort();
    const scheme = {};
    const fonts = { major: '', minor: '' };
    if (themeFiles.length) {
      const xml = await zip.files[themeFiles[0]].async('string');
      const doc = parseXmlString(xml);
      const cs = getByLocalName(doc, 'clrScheme')[0];
      if (cs) {
        for (let i = 0; i < cs.childNodes.length; i++) {
          const ch = cs.childNodes[i];
          if (ch.nodeType !== 1) continue;
          const srgb = getByLocalName(ch, 'srgbClr')[0];
          const sys = getByLocalName(ch, 'sysClr')[0];
          const val = (srgb && srgb.getAttribute('val')) || (sys && (sys.getAttribute('lastClr') || sys.getAttribute('val')));
          if (val) scheme[ch.localName] = val.toUpperCase();
        }
      }
      const maj = getByLocalName(doc, 'majorFont')[0];
      if (maj) {
        const ea = directChild(maj, 'ea') || directChild(maj, 'latin');
        fonts.major = (ea && ea.getAttribute('typeface')) || '';
      }
      const min = getByLocalName(doc, 'minorFont')[0];
      if (min) {
        const ea = directChild(min, 'ea') || directChild(min, 'latin');
        fonts.minor = (ea && ea.getAttribute('typeface')) || '';
      }
    }

    // 2. 扫描所有 slide XML（完全跳过 ppt/media 里的图片视频）
    const slideFiles = names
      .filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => parseInt(a.match(/(\d+)/)[1], 10) - parseInt(b.match(/(\d+)/)[1], 10));

    const fillCounts = {};
    const tableCounts = {};
    const bgCounts = {};
    const dnaStats = { totalSlides: slideFiles.length, tableSlides: 0, multiTableSlides: 0, cardMatrixSlides: 0, imageSlides: 0, chartSlides: 0 };

    for (const sf of slideFiles) {
      const xml = await zip.files[sf].async('string');
      const doc = parseXmlString(xml);

      const bgs = getByLocalName(doc, 'bg');
      if (bgs.length) {
        const f = getByLocalName(bgs[0], 'solidFill')[0];
        const c = resolveColorFromFill(f, scheme);
        if (c) bgCounts[c] = (bgCounts[c] || 0) + 1;
      }

      const sps = getByLocalName(doc, 'sp');
      for (const sp of sps) {
        const spPr = directChild(sp, 'spPr');
        const sfEl = directChild(spPr, 'solidFill');
        const c = resolveColorFromFill(sfEl, scheme);
        if (c) fillCounts[c] = (fillCounts[c] || 0) + 1;
      }

      const tbls = getByLocalName(doc, 'tbl');
      for (const tbl of tbls) {
        const tcPrs = getByLocalName(tbl, 'tcPr');
        for (const tp of tcPrs) {
          const sfEl = directChild(tp, 'solidFill');
          const c = resolveColorFromFill(sfEl, scheme);
          if (c) tableCounts[c] = (tableCounts[c] || 0) + 1;
        }
      }

      const pics = getByLocalName(doc, 'pic').length;
      const grps = getByLocalName(doc, 'grpSp').length;
      const gfs = getByLocalName(doc, 'graphicFrame').length;

      if (tbls.length >= 2) dnaStats.multiTableSlides += 1;
      else if (tbls.length === 1) dnaStats.tableSlides += 1;
      if (gfs > tbls.length) dnaStats.chartSlides += 1;
      if (tbls.length === 0 && (grps >= 3 || sps.length >= 18)) dnaStats.cardMatrixSlides += 1;
      if (pics >= 3) dnaStats.imageSlides += 1;
    }

    const baseName = file.name.replace(/\.pptx$/i, '').replace(/^【[^】]+】/, '').replace(/[-_]?20\d{6}.*$/, '').trim() || '自定义萃取';
    const { theme, rawSwatches } = synthesizeTheme(baseName, scheme, fillCounts, tableCounts, bgCounts, fonts);
    const elapsedMs = Math.round(performance.now() - t0);

    return { theme, rawSwatches, dnaStats, fonts, scheme, elapsedMs, fileName: file.name };
  }

  return { extractFromFile, synthesizeTheme, mixHex, luminance };
});
