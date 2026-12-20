(function () {
  const CARD_WIDTH = 1080;
  const CARD_HEIGHT = 1920;
  const MIN_LINES = 2;
  const MAX_LINES = 6;
  const DEFAULT_PREFILL_COUNT = 4;
  const ARTWORK_TIMEOUT_MS = 6000;

  const FONT_DISPLAY = '"Manrope", "DM Sans", "Nirmala UI", "Noto Sans Tamil", "Latha", "Kohinoor Tamil", "Tamil Sangam MN", "Segoe UI", system-ui, -apple-system, sans-serif';
  const FONT_BODY = '"DM Sans", "Manrope", "Nirmala UI", "Noto Sans Tamil", "Latha", "Kohinoor Tamil", "Tamil Sangam MN", "Segoe UI", system-ui, -apple-system, sans-serif';

  const TAMIL_PATTERN = /[\u0B80-\u0BFF]/;
  const COMPLEX_SCRIPT_PATTERN = /[\u0900-\u0DFF]/;

  const THEMES = Object.freeze([
    Object.freeze({
      id: "midnight-slate",
      label: "Midnight Slate",
      swatch: "linear-gradient(135deg, #273852 0%, #141c28 60%, #0d131d 100%)",
      bgStops: ["#0b1018", "#131c29", "#0c121b"],
      glowTop: "rgba(116, 158, 214, 0.24)",
      glowBottom: "rgba(74, 108, 156, 0.16)",
      frameFill: "rgba(255, 255, 255, 0.036)",
      frameBorder: "rgba(220, 232, 248, 0.12)",
      divider: "rgba(220, 232, 248, 0.11)",
      textPrimary: "#f3f6fb",
      textSecondary: "#9daabc",
      textMuted: "#7f8da1",
      accent: "#8eb4e3",
      accentSoft: "rgba(142, 180, 227, 0.34)",
      artworkOverlay: 0.12,
      fallbackStops: ["#2e3f57", "#1c2635", "#16212f"],
      fallbackRing: "rgba(142, 180, 227, 0.2)",
      badgeFill: "rgba(142, 180, 227, 0.12)",
      badgeBorder: "rgba(142, 180, 227, 0.28)",
      shadow: "rgba(2, 6, 12, 0.55)"
    }),
    Object.freeze({
      id: "warm-dusk",
      label: "Warm Dusk",
      swatch: "linear-gradient(135deg, #5c3c42 0%, #261c24 58%, #151116 100%)",
      bgStops: ["#151116", "#231a21", "#130f14"],
      glowTop: "rgba(226, 162, 124, 0.23)",
      glowBottom: "rgba(164, 106, 134, 0.18)",
      frameFill: "rgba(255, 245, 238, 0.038)",
      frameBorder: "rgba(242, 214, 198, 0.13)",
      divider: "rgba(242, 214, 198, 0.11)",
      textPrimary: "#faf3ee",
      textSecondary: "#bea7a3",
      textMuted: "#9c8683",
      accent: "#e7b08d",
      accentSoft: "rgba(231, 176, 141, 0.34)",
      artworkOverlay: 0.11,
      fallbackStops: ["#523740", "#2f2129", "#3c2a28"],
      fallbackRing: "rgba(231, 176, 141, 0.22)",
      badgeFill: "rgba(231, 176, 141, 0.12)",
      badgeBorder: "rgba(231, 176, 141, 0.28)",
      shadow: "rgba(10, 4, 8, 0.58)"
    }),
    Object.freeze({
      id: "accent-glow",
      label: "Accent Glow",
      swatch: "linear-gradient(135deg, #215750 0%, #122427 58%, #0b1316 100%)",
      bgStops: ["#0a1114", "#101e21", "#0b1316"],
      glowTop: "rgba(115, 224, 193, 0.24)",
      glowBottom: "rgba(54, 162, 146, 0.16)",
      frameFill: "rgba(220, 252, 243, 0.034)",
      frameBorder: "rgba(115, 224, 193, 0.18)",
      divider: "rgba(195, 238, 226, 0.12)",
      textPrimary: "#f2fbf8",
      textSecondary: "#9eb8b3",
      textMuted: "#7f9d97",
      accent: "#73e0c1",
      accentSoft: "rgba(115, 224, 193, 0.36)",
      artworkOverlay: 0.11,
      fallbackStops: ["#1f4a47", "#14262b", "#203b3c"],
      fallbackRing: "rgba(115, 224, 193, 0.22)",
      badgeFill: "rgba(115, 224, 193, 0.12)",
      badgeBorder: "rgba(115, 224, 193, 0.28)",
      shadow: "rgba(2, 10, 12, 0.58)"
    })
  ]);

  const artworkCache = new Map();
  const graphemeSegmenter = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

  const state = {
    track: null,
    lines: [],
    isSynced: false,
    activeIndex: -1,
    selectedIndices: [],
    themeId: THEMES[0].id,
    showWatermark: true,
    artworkImage: null,
    artworkAttemptedUrl: "",
    isOpen: false,
    isExporting: false,
    openToken: 0,
    returnFocusEl: null,
    statusTimerId: 0
  };

  let elements = null;

  function safeHttpsUrl(value) {
    if (typeof value !== "string" || !value) return "";
    try {
      const url = new URL(value);
      return url.protocol === "https:" ? url.href : "";
    } catch {
      return "";
    }
  }

  function makeElement(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function getThemeById(themeId) {
    return THEMES.find((item) => item.id === themeId) || THEMES[0];
  }

  function segmentGraphemes(text) {
    const value = String(text || "");
    if (!value) return [];
    if (graphemeSegmenter) {
      return Array.from(graphemeSegmenter.segment(value), (part) => part.segment);
    }
    return Array.from(value);
  }

  function hasComplexScript(text) {
    return TAMIL_PATTERN.test(text) || COMPLEX_SCRIPT_PATTERN.test(text);
  }

  function formatFont(weight, sizePx, family) {
    return `${weight} ${sizePx}px ${family}`;
  }

  function normalizeLyricLines(lines) {
    if (!Array.isArray(lines)) return [];
    return lines
      .map((line) => String(line ?? "").trim())
      .filter(Boolean);
  }

  function getSelectionBounds(totalLines) {
    const min = Math.min(MIN_LINES, totalLines);
    const max = Math.min(MAX_LINES, totalLines);
    return { min, max };
  }

  function computeInitialSelection(totalLines, activeIndex, isSynced) {
    if (totalLines <= 0) return [];
    const targetCount = Math.min(DEFAULT_PREFILL_COUNT, totalLines);
    let start = 0;
    if (isSynced && Number.isInteger(activeIndex) && activeIndex >= 0 && activeIndex < totalLines) {
      start = Math.max(0, activeIndex - 1);
      const end = Math.min(totalLines, start + targetCount);
      if (end - start < targetCount) {
        start = Math.max(0, end - targetCount);
      }
    }
    const indices = [];
    for (let i = start; i < Math.min(totalLines, start + targetCount); i += 1) {
      indices.push(i);
    }
    return indices;
  }

  function isImageCorsSafe(image) {
    if (!image || !image.naturalWidth || !image.naturalHeight) return false;
    try {
      const probe = document.createElement("canvas");
      probe.width = 1;
      probe.height = 1;
      const probeCtx = probe.getContext("2d");
      if (!probeCtx) return false;
      probeCtx.drawImage(image, 0, 0, 1, 1);
      probeCtx.getImageData(0, 0, 1, 1);
      return true;
    } catch {
      return false;
    }
  }

  function loadCorsSafeArtwork(url) {
    const safeUrl = safeHttpsUrl(url);
    if (!safeUrl) return Promise.resolve(null);
    if (artworkCache.has(safeUrl)) return artworkCache.get(safeUrl);

    const promise = new Promise((resolve) => {
      const image = new Image();
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timeoutId);
        image.onload = null;
        image.onerror = null;
        resolve(result);
      };
      const timeoutId = window.setTimeout(() => finish(null), ARTWORK_TIMEOUT_MS);

      image.crossOrigin = "anonymous";
      image.referrerPolicy = "no-referrer";
      image.decoding = "async";
      image.onload = () => {
        finish(isImageCorsSafe(image) ? image : null);
      };
      image.onerror = () => finish(null);
      image.src = safeUrl;
    });

    artworkCache.set(safeUrl, promise);
    if (artworkCache.size > 30) {
      artworkCache.delete(artworkCache.keys().next().value);
    }
    return promise;
  }

  function drawRoundedRectPath(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + width, y, x + width, y + height, r);
    ctx.arcTo(x + width, y + height, x, y + height, r);
    ctx.arcTo(x, y + height, x, y, r);
    ctx.arcTo(x, y, x + width, y, r);
    ctx.closePath();
  }

  function drawCoverImage(ctx, image, x, y, width, height) {
    const imgWidth = image.naturalWidth || image.width;
    const imgHeight = image.naturalHeight || image.height;
    if (!imgWidth || !imgHeight) return;
    const scale = Math.max(width / imgWidth, height / imgHeight);
    const drawWidth = imgWidth * scale;
    const drawHeight = imgHeight * scale;
    const offsetX = x + (width - drawWidth) / 2;
    const offsetY = y + (height - drawHeight) / 2;
    ctx.drawImage(image, offsetX, offsetY, drawWidth, drawHeight);
  }

  function drawBlurredArtworkBackdrop(ctx, image, opacity) {
    try {
      const tiny = document.createElement("canvas");
      tiny.width = 28;
      tiny.height = 50;
      const tinyCtx = tiny.getContext("2d");
      if (!tinyCtx) return;
      tinyCtx.imageSmoothingEnabled = true;
      tinyCtx.imageSmoothingQuality = "high";
      drawCoverImage(tinyCtx, image, 0, 0, tiny.width, tiny.height);
      ctx.save();
      ctx.globalAlpha = opacity;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(tiny, 0, 0, CARD_WIDTH, CARD_HEIGHT);
      ctx.restore();
    } catch {
      // Ignore backdrop failures; main gradient remains intact.
    }
  }

  function drawArtworkFallback(ctx, x, y, size, radius, theme) {
    ctx.save();
    drawRoundedRectPath(ctx, x, y, size, size, radius);
    ctx.clip();

    const grad = ctx.createLinearGradient(x, y, x + size, y + size);
    grad.addColorStop(0, theme.fallbackStops[0]);
    grad.addColorStop(0.55, theme.fallbackStops[1]);
    grad.addColorStop(1, theme.fallbackStops[2]);
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, size, size);

    const cx = x + size / 2;
    const cy = y + size / 2;

    const innerGlow = ctx.createRadialGradient(cx, cy - size * 0.14, size * 0.05, cx, cy, size * 0.6);
    innerGlow.addColorStop(0, theme.accentSoft);
    innerGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = innerGlow;
    ctx.fillRect(x, y, size, size);

    ctx.strokeStyle = theme.fallbackRing;
    ctx.lineWidth = Math.max(1.5, size * 0.015);
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.37, 0, Math.PI * 2);
    ctx.stroke();

    ctx.setLineDash([size * 0.04, size * 0.04]);
    ctx.beginPath();
    ctx.arc(cx, cy, size * 0.28, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Vector beamed eighth-note emblem (avoids platform emoji font differences)
    ctx.fillStyle = theme.accent;
    ctx.strokeStyle = theme.accent;
    const scale = size / 132;
    ctx.save();
    ctx.translate(cx - 2 * scale, cy + 4 * scale);

    ctx.beginPath();
    ctx.ellipse(-15 * scale, 18 * scale, 10.5 * scale, 8 * scale, -0.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(17 * scale, 12 * scale, 10.5 * scale, 8 * scale, -0.35, 0, Math.PI * 2);
    ctx.fill();

    ctx.lineWidth = 4.6 * scale;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-6.2 * scale, 16 * scale);
    ctx.lineTo(-6.2 * scale, -22 * scale);
    ctx.moveTo(25.8 * scale, 10 * scale);
    ctx.lineTo(25.8 * scale, -28 * scale);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-6.5 * scale, -22 * scale);
    ctx.lineTo(26 * scale, -28 * scale);
    ctx.lineTo(26 * scale, -19.5 * scale);
    ctx.lineTo(-6.5 * scale, -13.5 * scale);
    ctx.closePath();
    ctx.fill();

    ctx.restore();
    ctx.restore();
  }

  function drawPulseBadge(ctx, x, y, size, theme) {
    const radius = size * 0.27;
    ctx.save();
    drawRoundedRectPath(ctx, x, y, size, size, radius);
    ctx.fillStyle = theme.badgeFill;
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = theme.badgeBorder;
    ctx.stroke();

    // Matches assets/icons/icon.svg pulse waveform path in 128x128 viewBox
    const s = size / 128;
    ctx.beginPath();
    ctx.moveTo(x + 22 * s, y + 66 * s);
    ctx.lineTo(x + 39 * s, y + 66 * s);
    ctx.lineTo(x + 48 * s, y + 43 * s);
    ctx.lineTo(x + 64 * s, y + 87 * s);
    ctx.lineTo(x + 78 * s, y + 52 * s);
    ctx.lineTo(x + 88 * s, y + 72 * s);
    ctx.lineTo(x + 106 * s, y + 72 * s);
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = Math.max(2, 9.5 * s);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.restore();
  }

  function breakLongWord(ctx, word, maxWidth) {
    const parts = [];
    const graphemes = segmentGraphemes(word);
    let current = "";
    for (const cluster of graphemes) {
      const candidate = current + cluster;
      if (current && ctx.measureText(candidate).width > maxWidth) {
        parts.push(current);
        current = cluster;
      } else {
        current = candidate;
      }
    }
    if (current) parts.push(current);
    return parts;
  }

  function wrapLine(ctx, text, maxWidth) {
    const cleaned = String(text || "").replace(/\s+/g, " ").trim();
    if (!cleaned) return [];
    const words = cleaned.split(" ");
    const lines = [];
    let current = "";

    for (const word of words) {
      const wordWidth = ctx.measureText(word).width;
      if (wordWidth > maxWidth) {
        if (current) {
          lines.push(current);
          current = "";
        }
        const chunks = breakLongWord(ctx, word, maxWidth);
        for (let i = 0; i < chunks.length - 1; i += 1) {
          lines.push(chunks[i]);
        }
        current = chunks[chunks.length - 1] || "";
        continue;
      }
      const candidate = current ? `${current} ${word}` : word;
      if (!current || ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  }

  function truncateWithEllipsis(ctx, text, maxWidth) {
    const ellipsis = "…";
    if (ctx.measureText(text).width <= maxWidth) return text;
    const graphemes = segmentGraphemes(text);
    while (graphemes.length > 0) {
      graphemes.pop();
      const candidate = `${graphemes.join("").trimEnd()}${ellipsis}`;
      if (ctx.measureText(candidate).width <= maxWidth) return candidate;
    }
    return ellipsis;
  }

  function wrapWithMaxLines(ctx, text, maxWidth, maxLines) {
    const lines = wrapLine(ctx, text, maxWidth);
    if (lines.length <= maxLines) return lines;
    const trimmed = lines.slice(0, maxLines);
    const overflow = lines.slice(maxLines - 1).join(" ");
    trimmed[maxLines - 1] = truncateWithEllipsis(ctx, overflow, maxWidth);
    return trimmed;
  }

  function idealLyricFontSize(lineCount, hasComplex) {
    const base = lineCount <= 2 ? 64
      : lineCount === 3 ? 58
        : lineCount === 4 ? 52
          : lineCount === 5 ? 48 : 44;
    return hasComplex ? base - 4 : base;
  }

  function fitLyricsLayout(ctx, lyricLines, maxWidth, maxHeight) {
    const combinedText = lyricLines.join(" ");
    const complex = hasComplexScript(combinedText);
    const weight = complex ? 600 : 700;
    const lineHeightRatio = complex ? 1.54 : 1.4;
    const paragraphGapRatio = complex ? 0.48 : 0.44;
    let fontSize = idealLyricFontSize(lyricLines.length, complex);
    const minFontSize = 22;

    while (fontSize >= minFontSize) {
      ctx.font = formatFont(weight, fontSize, FONT_DISPLAY);
      const lineHeight = Math.round(fontSize * lineHeightRatio);
      const paragraphGap = Math.round(fontSize * paragraphGapRatio);
      const blocks = lyricLines.map((line) => wrapLine(ctx, line, maxWidth)).filter((b) => b.length > 0);
      const visualLineCount = blocks.reduce((sum, block) => sum + block.length, 0);
      const totalHeight = visualLineCount * lineHeight + Math.max(0, blocks.length - 1) * paragraphGap;
      if (totalHeight <= maxHeight || fontSize === minFontSize) {
        return { blocks, fontSize, weight, lineHeight, paragraphGap, totalHeight };
      }
      fontSize -= 2;
    }

    return { blocks: [], fontSize: minFontSize, weight, lineHeight: 42, paragraphGap: 16, totalHeight: 0 };
  }

  function drawCard(artworkOverride) {
    if (!elements || !elements.canvas) return;
    const canvas = elements.canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const theme = getThemeById(state.themeId);
    const track = state.track || { title: "Untitled", artist: "", album: "" };
    const selectedLines = state.selectedIndices
      .slice()
      .sort((a, b) => a - b)
      .map((index) => state.lines[index])
      .filter(Boolean);
    const artwork = artworkOverride === undefined ? state.artworkImage : artworkOverride;

    ctx.clearRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

    // 1. Base vertical gradient
    const bgGrad = ctx.createLinearGradient(0, 0, CARD_WIDTH, CARD_HEIGHT);
    bgGrad.addColorStop(0, theme.bgStops[0]);
    bgGrad.addColorStop(0.5, theme.bgStops[1]);
    bgGrad.addColorStop(1, theme.bgStops[2]);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

    // 2. Soft blurred artwork tint (only when CORS-safe)
    if (artwork) {
      drawBlurredArtworkBackdrop(ctx, artwork, theme.artworkOverlay);
    }

    // 3. Ambient radial theme glows
    const topGlow = ctx.createRadialGradient(
      CARD_WIDTH * 0.28,
      CARD_HEIGHT * 0.2,
      40,
      CARD_WIDTH * 0.28,
      CARD_HEIGHT * 0.2,
      CARD_WIDTH * 0.92
    );
    topGlow.addColorStop(0, theme.glowTop);
    topGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = topGlow;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

    const bottomGlow = ctx.createRadialGradient(
      CARD_WIDTH * 0.82,
      CARD_HEIGHT * 0.84,
      30,
      CARD_WIDTH * 0.82,
      CARD_HEIGHT * 0.84,
      CARD_WIDTH * 0.82
    );
    bottomGlow.addColorStop(0, theme.glowBottom);
    bottomGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = bottomGlow;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

    // Subtle edge vignette for crisp story readability
    const vignette = ctx.createRadialGradient(
      CARD_WIDTH / 2,
      CARD_HEIGHT / 2,
      CARD_WIDTH * 0.28,
      CARD_WIDTH / 2,
      CARD_HEIGHT / 2,
      CARD_HEIGHT * 0.66
    );
    vignette.addColorStop(0, "rgba(0, 0, 0, 0)");
    vignette.addColorStop(1, "rgba(2, 4, 8, 0.42)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);

    // 4. Inner minimal glass card frame (respecting Story / Status safe margins)
    const frameX = 72;
    const frameY = 178;
    const frameW = CARD_WIDTH - frameX * 2;
    const frameH = 1528;
    const frameR = 48;

    ctx.save();
    ctx.shadowColor = theme.shadow;
    ctx.shadowBlur = 72;
    ctx.shadowOffsetY = 28;
    drawRoundedRectPath(ctx, frameX, frameY, frameW, frameH, frameR);
    ctx.fillStyle = theme.frameFill;
    ctx.fill();
    ctx.restore();

    drawRoundedRectPath(ctx, frameX, frameY, frameW, frameH, frameR);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = theme.frameBorder;
    ctx.stroke();

    // Subtle inner top highlight line
    ctx.save();
    drawRoundedRectPath(ctx, frameX + 2, frameY + 2, frameW - 4, frameH - 4, frameR - 2);
    ctx.clip();
    const topSheen = ctx.createLinearGradient(0, frameY, 0, frameY + 220);
    topSheen.addColorStop(0, "rgba(255, 255, 255, 0.045)");
    topSheen.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = topSheen;
    ctx.fillRect(frameX, frameY, frameW, 220);
    ctx.restore();

    // 5. Track header (artwork + title + artist + optional album)
    const contentX = frameX + 68;
    const contentW = frameW - 136;
    const artSize = 136;
    const artX = contentX;
    const artY = frameY + 72;
    const artRadius = 26;

    ctx.save();
    ctx.shadowColor = "rgba(0, 0, 0, 0.36)";
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 14;
    drawRoundedRectPath(ctx, artX, artY, artSize, artSize, artRadius);
    ctx.fillStyle = theme.fallbackStops[1];
    ctx.fill();
    ctx.restore();

    if (artwork) {
      ctx.save();
      drawRoundedRectPath(ctx, artX, artY, artSize, artSize, artRadius);
      ctx.clip();
      drawCoverImage(ctx, artwork, artX, artY, artSize, artSize);
      ctx.restore();
    } else {
      drawArtworkFallback(ctx, artX, artY, artSize, artRadius, theme);
    }

    drawRoundedRectPath(ctx, artX, artY, artSize, artSize, artRadius);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
    ctx.stroke();

    const metaX = artX + artSize + 34;
    const metaW = contentX + contentW - metaX;
    const titleComplex = hasComplexScript(track.title || "");
    ctx.font = formatFont(titleComplex ? 600 : 700, 36, FONT_DISPLAY);
    const titleLines = wrapWithMaxLines(ctx, track.title || "Untitled", metaW, 2);
    const titleLH = titleComplex ? 52 : 46;

    const artistText = track.artist || "Local audio";
    const artistComplex = hasComplexScript(artistText);
    ctx.font = formatFont(500, 27, FONT_BODY);
    const artistLines = wrapWithMaxLines(ctx, artistText, metaW, 1);
    const artistLH = artistComplex ? 40 : 35;

    const showAlbum = Boolean(track.album && track.album.trim() && track.album.trim() !== (track.title || "").trim());
    const albumText = showAlbum ? track.album.trim() : "";
    const albumLH = hasComplexScript(albumText) ? 33 : 29;

    const totalMetaH = titleLines.length * titleLH + 8 + artistLines.length * artistLH + (showAlbum ? 6 + albumLH : 0);
    let metaY = artY + (artSize - totalMetaH) / 2;

    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = theme.textPrimary;
    ctx.font = formatFont(titleComplex ? 600 : 700, 36, FONT_DISPLAY);
    for (const line of titleLines) {
      ctx.fillText(line, metaX, metaY);
      metaY += titleLH;
    }

    metaY += 8;
    ctx.fillStyle = theme.textSecondary;
    ctx.font = formatFont(500, 27, FONT_BODY);
    for (const line of artistLines) {
      ctx.fillText(line, metaX, metaY);
      metaY += artistLH;
    }

    if (showAlbum) {
      metaY += 6;
      ctx.fillStyle = theme.textMuted;
      ctx.font = formatFont(400, 22, FONT_BODY);
      ctx.fillText(truncateWithEllipsis(ctx, albumText, metaW), metaX, metaY);
    }

    // 6. Header divider
    const dividerY = artY + artSize + 58;
    ctx.strokeStyle = theme.divider;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(contentX, dividerY);
    ctx.lineTo(contentX + contentW, dividerY);
    ctx.stroke();

    ctx.fillStyle = theme.accent;
    drawRoundedRectPath(ctx, contentX, dividerY - 1.5, 68, 4, 2);
    ctx.fill();

    // 7. Hero lyrics section (vertically balanced inside available space)
    const lyricAreaTop = dividerY + 78;
    const footerReserve = state.showWatermark ? 148 : 88;
    const lyricAreaBottom = frameY + frameH - footerReserve;
    const quoteBlockH = 66;
    const bottomRuleSpace = 54;
    const availableTextH = Math.max(240, lyricAreaBottom - lyricAreaTop - quoteBlockH - bottomRuleSpace);

    const layout = fitLyricsLayout(ctx, selectedLines, contentW, availableTextH);
    const totalHeroH = quoteBlockH + layout.totalHeight + bottomRuleSpace;
    const heroStartY = lyricAreaTop + Math.max(0, (lyricAreaBottom - lyricAreaTop - totalHeroH) / 2);

    // Decorative opening double quote mark drawn as clean geometric strokes
    ctx.save();
    ctx.fillStyle = theme.accentSoft;
    const qy = heroStartY + 12;
    for (const dx of [0, 32]) {
      ctx.beginPath();
      ctx.arc(contentX + 11 + dx, qy + 22, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(contentX + 1 + dx, qy + 20);
      ctx.quadraticCurveTo(contentX + 2 + dx, qy + 2, contentX + 20 + dx, qy - 6);
      ctx.lineWidth = 7.5;
      ctx.lineCap = "round";
      ctx.strokeStyle = theme.accentSoft;
      ctx.stroke();
    }
    ctx.restore();

    let textY = heroStartY + quoteBlockH;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillStyle = theme.textPrimary;
    ctx.font = formatFont(layout.weight, layout.fontSize, FONT_DISPLAY);

    for (let blockIdx = 0; blockIdx < layout.blocks.length; blockIdx += 1) {
      const visualLines = layout.blocks[blockIdx];
      for (const visualLine of visualLines) {
        ctx.fillText(visualLine, contentX, textY);
        textY += layout.lineHeight;
      }
      if (blockIdx < layout.blocks.length - 1) {
        textY += layout.paragraphGap;
      }
    }

    // Short accent rule below lyrics
    const ruleY = textY + 32;
    ctx.fillStyle = theme.accentSoft;
    drawRoundedRectPath(ctx, contentX, ruleY, 54, 4, 2);
    ctx.fill();

    // 8. Optional subtle "Akilan Music World" watermark footer
    if (state.showWatermark) {
      const footerY = frameY + frameH - 96;
      const badgeSize = 40;
      const gap = 14;
      const pulseText = "Akilan ";
      const musicText = "Music World";

      ctx.save();
      ctx.font = formatFont(700, 26, FONT_DISPLAY);
      const pulseWidth = ctx.measureText(pulseText).width;
      ctx.font = formatFont(500, 26, FONT_DISPLAY);
      const musicWidth = ctx.measureText(musicText).width;
      const totalWidth = badgeSize + gap + pulseWidth + musicWidth;
      const startX = (CARD_WIDTH - totalWidth) / 2;

      ctx.globalAlpha = 0.86;
      drawPulseBadge(ctx, startX, footerY, badgeSize, theme);

      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      const textCenterY = footerY + badgeSize / 2 + 1;

      ctx.font = formatFont(700, 26, FONT_DISPLAY);
      ctx.fillStyle = theme.textPrimary;
      ctx.fillText(pulseText, startX + badgeSize + gap, textCenterY);

      ctx.font = formatFont(500, 26, FONT_DISPLAY);
      ctx.fillStyle = theme.textSecondary;
      ctx.fillText(musicText, startX + badgeSize + gap + pulseWidth, textCenterY);
      ctx.restore();
    }
  }

  function dataUrlToBlob(dataUrl) {
    const parts = dataUrl.split(",");
    const mimeMatch = parts[0].match(/:(.*?);/);
    const mime = mimeMatch ? mimeMatch[1] : "image/png";
    const binary = window.atob(parts[1]);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }

  function canvasToBlobOnce(canvas) {
    return new Promise((resolve, reject) => {
      try {
        if (typeof canvas.toBlob === "function") {
          canvas.toBlob((blob) => {
            if (blob) resolve(blob);
            else reject(new Error("Could not encode card image."));
          }, "image/png");
          return;
        }
        resolve(dataUrlToBlob(canvas.toDataURL("image/png")));
      } catch (error) {
        reject(error);
      }
    });
  }

  async function exportCardBlob() {
    if (!elements || !elements.canvas) throw new Error("Canvas is unavailable.");
    drawCard();
    try {
      return await canvasToBlobOnce(elements.canvas);
    } catch (error) {
      // Final safety net: if the canvas somehow became tainted, redraw with fallback artwork.
      if (state.artworkImage && (error.name === "SecurityError" || /tainted/i.test(String(error.message)))) {
        state.artworkImage = null;
        drawCard(null);
        return canvasToBlobOnce(elements.canvas);
      }
      throw error;
    }
  }

  function buildFilename(track) {
    const raw = (track && track.title ? track.title : "lyric-card").trim().toLowerCase();
    let slug = "";
    try {
      slug = raw.replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
    } catch {
      slug = raw.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    }
    const graphemes = segmentGraphemes(slug);
    if (graphemes.length > 48) {
      slug = graphemes.slice(0, 48).join("").replace(/-+$/g, "");
    }
    return `akilan-music-world-${slug || "lyric-card"}.png`;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function setStatus(message, tone) {
    if (!elements || !elements.status) return;
    window.clearTimeout(state.statusTimerId);
    elements.status.textContent = message || "";
    elements.status.dataset.tone = tone || "info";
  }

  function setTemporaryStatus(message, tone) {
    setStatus(message, tone);
    if (message) {
      state.statusTimerId = window.setTimeout(() => {
        if (elements && elements.status.textContent === message) {
          elements.status.textContent = "";
        }
      }, 4200);
    }
  }

  function setExportBusy(busy) {
    state.isExporting = busy;
    if (!elements) return;
    const hasSelection = state.selectedIndices.length > 0;
    elements.downloadBtn.disabled = busy || !hasSelection;
    elements.shareBtn.disabled = busy || !hasSelection;
  }

  async function handleDownload() {
    if (state.isExporting || !state.selectedIndices.length) return;
    setExportBusy(true);
    setStatus("Preparing PNG…");
    try {
      const blob = await exportCardBlob();
      downloadBlob(blob, buildFilename(state.track));
      setTemporaryStatus("PNG downloaded.", "success");
    } catch {
      setTemporaryStatus("Couldn’t export this lyric card. Please try again.", "error");
    } finally {
      setExportBusy(false);
    }
  }

  async function handleShare() {
    if (state.isExporting || !state.selectedIndices.length) return;
    setExportBusy(true);
    setStatus("Preparing card to share…");
    try {
      const blob = await exportCardBlob();
      const filename = buildFilename(state.track);
      const file = typeof File === "function"
        ? new File([blob], filename, { type: "image/png" })
        : null;

      let canShareFile = false;
      if (file && typeof navigator.share === "function" && typeof navigator.canShare === "function") {
        try {
          canShareFile = navigator.canShare({ files: [file] });
        } catch {
          canShareFile = false;
        }
      }

      if (canShareFile) {
        const title = state.track && state.track.title ? state.track.title : "Akilan Music World Lyric Card";
        const artist = state.track && state.track.artist ? state.track.artist : "";
        try {
          await navigator.share({
            files: [file],
            title,
            text: artist ? `${title} — ${artist}` : title
          });
          setTemporaryStatus("Ready to share.", "success");
        } catch (error) {
          if (error && error.name === "AbortError") {
            setStatus("");
            return;
          }
          downloadBlob(blob, filename);
          setTemporaryStatus("Sharing wasn’t available — PNG downloaded instead.", "info");
        }
      } else {
        downloadBlob(blob, filename);
        setTemporaryStatus("Direct image sharing isn’t supported here — PNG downloaded instead.", "info");
      }
    } catch {
      setTemporaryStatus("Couldn’t prepare this lyric card. Please try again.", "error");
    } finally {
      setExportBusy(false);
    }
  }

  function updateThemeControls() {
    if (!elements) return;
    elements.themeGroup.querySelectorAll("[data-theme-id]").forEach((button) => {
      const selected = button.dataset.themeId === state.themeId;
      button.classList.toggle("is-selected", selected);
      button.setAttribute("aria-checked", String(selected));
    });
  }

  function updateSelectionUI() {
    if (!elements) return;
    const { min, max } = getSelectionBounds(state.lines.length);
    const selectedSet = new Set(state.selectedIndices);
    const atMax = selectedSet.size >= max;

    elements.countBadge.textContent = `${selectedSet.size} / ${max}`;
    elements.selectionHint.textContent = state.lines.length === 1
      ? "1 lyric line available."
      : `Choose ${min} to ${max} lines.`;

    elements.linesList.querySelectorAll("[data-line-index]").forEach((button) => {
      const index = Number(button.dataset.lineIndex);
      const selected = selectedSet.has(index);
      button.classList.toggle("is-selected", selected);
      button.classList.toggle("is-limit-reached", !selected && atMax);
      button.setAttribute("aria-pressed", String(selected));
    });

    setExportBusy(state.isExporting);
  }

  function renderLinesList() {
    if (!elements) return;
    elements.linesList.replaceChildren();
    state.lines.forEach((line, index) => {
      const isLive = state.isSynced && index === state.activeIndex;
      const button = makeElement("button", `lyric-pick-line${isLive ? " is-live" : ""}`);
      button.type = "button";
      button.dataset.lineIndex = String(index);
      button.setAttribute("aria-pressed", "false");

      const check = makeElement("span", "lyric-pick-check");
      check.setAttribute("aria-hidden", "true");
      const text = makeElement("span", "lyric-pick-text", line);
      button.append(check, text);

      if (isLive) {
        const badge = makeElement("span", "lyric-pick-live", "Now");
        button.append(badge);
      }

      elements.linesList.append(button);
    });
    updateSelectionUI();

    const anchorIndex = state.isSynced && state.activeIndex >= 0
      ? state.activeIndex
      : (state.selectedIndices[0] ?? 0);
    const anchorEl = elements.linesList.querySelector(`[data-line-index="${anchorIndex}"]`);
    if (anchorEl && typeof anchorEl.scrollIntoView === "function") {
      window.requestAnimationFrame(() => {
        anchorEl.scrollIntoView({ block: "center", behavior: "auto" });
      });
    }
  }

  function toggleLineSelection(index) {
    if (!Number.isInteger(index) || index < 0 || index >= state.lines.length) return;
    const { min, max } = getSelectionBounds(state.lines.length);
    const selectedSet = new Set(state.selectedIndices);

    if (selectedSet.has(index)) {
      if (selectedSet.size <= min) {
        setTemporaryStatus(
          min === 1 ? "Keep at least 1 line selected." : `Select at least ${min} lyric lines.`,
          "info"
        );
        return;
      }
      selectedSet.delete(index);
    } else {
      if (selectedSet.size >= max) {
        setTemporaryStatus(`Maximum ${max} lines selected. Uncheck one to swap.`, "info");
        return;
      }
      selectedSet.add(index);
    }

    state.selectedIndices = Array.from(selectedSet).sort((a, b) => a - b);
    updateSelectionUI();
    drawCard();
  }

  function buildModal() {
    if (elements) return elements;

    const backdrop = makeElement("div", "modal-backdrop lyric-card-backdrop");
    backdrop.id = "lyric-card-modal";
    backdrop.hidden = true;

    const dialog = makeElement("section", "lyric-card-dialog");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", "lyric-card-title");

    const header = makeElement("div", "modal-header lyric-card-header");
    const closeBtn = makeElement("button", "icon-button", "✕");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close lyric card");
    closeBtn.dataset.closeLyricCard = "true";

    const titleWrap = makeElement("div", "lyric-card-heading");
    const kicker = makeElement("span", "modal-kicker", "LYRIC CARD");
    const heading = makeElement("h2", "sr-only", "Share Lyric Card");
    heading.id = "lyric-card-title";
    titleWrap.append(kicker, heading);

    const headerSpacer = makeElement("span", "lyric-card-header-spacer", "9:16");
    headerSpacer.setAttribute("aria-hidden", "true");
    header.append(closeBtn, titleWrap, headerSpacer);

    const body = makeElement("div", "lyric-card-body");

    // Left: live 9:16 preview + export actions
    const previewCol = makeElement("div", "lyric-card-preview-col");
    const canvasFrame = makeElement("div", "lyric-card-canvas-frame");
    const canvas = document.createElement("canvas");
    canvas.width = CARD_WIDTH;
    canvas.height = CARD_HEIGHT;
    canvas.className = "lyric-card-canvas";
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Live 9:16 lyric card preview");
    canvasFrame.append(canvas);

    const actions = makeElement("div", "lyric-card-actions");
    const shareBtn = makeElement("button", "button button-primary lyric-card-action-btn");
    shareBtn.type = "button";
    shareBtn.append(makeElement("span", "", "↗"), document.createTextNode(" Share"));
    const downloadBtn = makeElement("button", "button button-quiet lyric-card-action-btn");
    downloadBtn.type = "button";
    downloadBtn.append(makeElement("span", "", "↓"), document.createTextNode(" Download PNG"));
    actions.append(shareBtn, downloadBtn);

    const metaRow = makeElement("p", "lyric-card-meta", "1080 × 1920 PNG · Story & Status ready");
    const status = makeElement("p", "lyric-card-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");

    previewCol.append(canvasFrame, actions, metaRow, status);

    // Right: themes, watermark toggle, lyric line picker
    const controlsCol = makeElement("div", "lyric-card-controls-col");

    const themeSection = makeElement("div", "lyric-control-section");
    themeSection.append(makeElement("h3", "lyric-control-label", "Theme"));
    const themeGroup = makeElement("div", "lyric-theme-grid");
    themeGroup.setAttribute("role", "radiogroup");
    themeGroup.setAttribute("aria-label", "Lyric card theme");

    THEMES.forEach((theme) => {
      const btn = makeElement("button", "lyric-theme-option");
      btn.type = "button";
      btn.dataset.themeId = theme.id;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(theme.id === state.themeId));

      const swatch = makeElement("span", "lyric-theme-swatch");
      swatch.style.background = theme.swatch;
      swatch.setAttribute("aria-hidden", "true");
      const dot = makeElement("span", "lyric-theme-dot");
      dot.style.background = theme.accent;
      swatch.append(dot);

      btn.append(swatch, makeElement("span", "lyric-theme-name", theme.label));
      themeGroup.append(btn);
    });
    themeSection.append(themeGroup);

    const watermarkRow = makeElement("label", "lyric-watermark-toggle");
    const watermarkCopy = makeElement("span", "lyric-watermark-copy");
    watermarkCopy.append(
      makeElement("span", "lyric-watermark-title", "Akilan Music World watermark"),
      makeElement("span", "lyric-watermark-sub", "Subtle footer signature on the card")
    );
    const watermarkInput = document.createElement("input");
    watermarkInput.type = "checkbox";
    watermarkInput.className = "lyric-watermark-checkbox";
    watermarkInput.checked = state.showWatermark;
    const toggleTrack = makeElement("span", "lyric-toggle-track");
    toggleTrack.setAttribute("aria-hidden", "true");
    watermarkRow.append(watermarkCopy, watermarkInput, toggleTrack);

    const linesSection = makeElement("div", "lyric-control-section lyric-lines-section");
    const linesHeader = makeElement("div", "lyric-lines-header");
    const linesTitleWrap = makeElement("div", "lyric-lines-title-wrap");
    linesTitleWrap.append(makeElement("h3", "lyric-control-label", "Lyrics"));
    const selectionHint = makeElement("span", "lyric-selection-hint", "Choose 2 to 6 lines.");
    linesTitleWrap.append(selectionHint);
    const countBadge = makeElement("span", "lyric-count-badge", "0 / 6");
    linesHeader.append(linesTitleWrap, countBadge);

    const linesList = makeElement("div", "lyric-pick-list");
    linesList.setAttribute("role", "group");
    linesList.setAttribute("aria-label", "Select lyric lines for card");
    linesSection.append(linesHeader, linesList);

    controlsCol.append(themeSection, watermarkRow, linesSection);
    body.append(previewCol, controlsCol);
    dialog.append(header, body);
    backdrop.append(dialog);
    document.body.append(backdrop);

    // Event wiring
    closeBtn.addEventListener("click", close);
    backdrop.addEventListener("click", (event) => {
      if (event.target === backdrop) close();
    });

    themeGroup.addEventListener("click", (event) => {
      const button = event.target.closest("[data-theme-id]");
      if (!button) return;
      state.themeId = button.dataset.themeId;
      updateThemeControls();
      drawCard();
    });

    watermarkInput.addEventListener("change", () => {
      state.showWatermark = watermarkInput.checked;
      drawCard();
    });

    linesList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-line-index]");
      if (!button) return;
      toggleLineSelection(Number(button.dataset.lineIndex));
    });

    shareBtn.addEventListener("click", handleShare);
    downloadBtn.addEventListener("click", handleDownload);

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && state.isOpen) {
        event.stopPropagation();
        close();
      }
    }, true);

    elements = {
      backdrop,
      dialog,
      closeBtn,
      canvas,
      shareBtn,
      downloadBtn,
      status,
      themeGroup,
      watermarkInput,
      countBadge,
      selectionHint,
      linesList
    };
    return elements;
  }

  function close() {
    if (!elements || !state.isOpen) return;
    state.isOpen = false;
    state.openToken += 1;
    window.clearTimeout(state.statusTimerId);
    elements.backdrop.hidden = true;
    setStatus("");
    if (state.returnFocusEl && typeof state.returnFocusEl.focus === "function" && !state.returnFocusEl.disabled) {
      state.returnFocusEl.focus();
    }
    state.returnFocusEl = null;
  }

  function open(options) {
    const normalizedLines = normalizeLyricLines(options && options.lines);
    if (!options || !options.track || !normalizedLines.length) return false;

    buildModal();
    const token = ++state.openToken;
    state.returnFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    state.track = {
      title: String(options.track.title || "Untitled"),
      artist: String(options.track.artist || ""),
      album: String(options.track.album || ""),
      artwork: safeHttpsUrl(options.track.artwork || "")
    };
    state.lines = normalizedLines;
    state.isSynced = Boolean(options.isSynced);
    state.activeIndex = Number.isInteger(options.activeIndex) ? options.activeIndex : -1;
    state.selectedIndices = computeInitialSelection(state.lines.length, state.activeIndex, state.isSynced);
    state.artworkImage = null;
    state.artworkAttemptedUrl = state.track.artwork;
    state.isOpen = true;

    updateThemeControls();
    elements.watermarkInput.checked = state.showWatermark;
    renderLinesList();
    setStatus("");
    elements.backdrop.hidden = false;
    drawCard();
    elements.closeBtn.focus();

    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(() => {
        if (state.isOpen && state.openToken === token) drawCard();
      }).catch(() => {});
    }

    if (state.track.artwork) {
      loadCorsSafeArtwork(state.track.artwork).then((image) => {
        if (!state.isOpen || state.openToken !== token) return;
        state.artworkImage = image;
        drawCard();
      });
    }
    return true;
  }

  function isOpen() {
    return state.isOpen;
  }

  window.PulseLyricCard = Object.freeze({ open, close, isOpen });
})();
