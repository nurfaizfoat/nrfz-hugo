(function () {
  "use strict";

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  // 1. Theme toggle (follows system by default, persists user choice)
  var root = document.documentElement;
  var savedTheme = localStorage.getItem("pk-theme");
  var prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  if (savedTheme === "dark" || (!savedTheme && prefersDark)) {
    root.setAttribute("data-theme", "dark");
  }

  var themeBtn = document.getElementById("theme-toggle");
  if (themeBtn) {
    themeBtn.addEventListener("click", function () {
      var next = root.getAttribute("data-theme") === "dark" ? "light" : "dark";
      if (next === "dark") {
        root.setAttribute("data-theme", "dark");
      } else {
        root.removeAttribute("data-theme");
      }
      localStorage.setItem("pk-theme", next);
    });
  }

  // =========================================================================
  // 2. 1:1 Web Port of Papankunci's KeyboardView.kt Voice-Bar Visualizers
  //    (DOT_MATRIX, WAVE, and GLOW)
  // =========================================================================
  var canvas = document.getElementById("viz-canvas");
  var voicePill = document.getElementById("pk-voice-pill");
  var ctx = canvas ? canvas.getContext("2d") : null;

  // Offscreen buffer for Glow's PorterDuff.Mode.DST_IN radial beam masking
  var glowLayer = document.createElement("canvas");
  var glowCtx = glowLayer.getContext("2d");

  var vizMode = "dots"; // 'dots' | 'wave' | 'glow'
  var userHolding = false;
  var previewUntilMs = performance.now() + 2600; // Brief auto-demo on load, then settles to true idle
  var wasRecording = false;

  // Exact DotMatrix constants from KeyboardView.kt
  var MATRIX_ROWS = 6;
  var MATRIX_INACTIVE_OPACITY = 0.2;
  var MATRIX_BASELINE_ROWS = 2;
  var MATRIX_CAPACITIES_27 = [
    1, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 6, 6, 6, 5, 5, 4, 4, 3, 3, 2, 2, 1, 1, 1
  ];
  var cachedCols = -1;
  var cachedCaps = [];

  function capacitiesFor(columns) {
    if (columns === cachedCols) return cachedCaps;
    var last = MATRIX_CAPACITIES_27.length - 1;
    var result = new Array(columns);
    for (var col = 0; col < columns; col++) {
      var pos = columns === 1 ? last / 2 : (col / (columns - 1)) * last;
      var lower = clamp(Math.floor(pos), 0, last);
      var upper = Math.min(lower + 1, last);
      var frac = pos - lower;
      var val = MATRIX_CAPACITIES_27[lower] * (1 - frac) + MATRIX_CAPACITIES_27[upper] * frac;
      result[col] = clamp(Math.round(val), 1, MATRIX_ROWS);
    }
    cachedCols = columns;
    cachedCaps = result;
    return result;
  }

  function startRow(count) {
    return Math.round((MATRIX_ROWS - count) / 2);
  }

  function horizontalOpacity(column, columns) {
    var center = (columns - 1) / 2;
    var unit = Math.max(1, (columns - 1) / 2);
    var normalized = Math.abs(column - center) / unit;
    if (normalized <= 0.155) return 1.0;
    if (normalized <= 0.385) return 0.8;
    if (normalized <= 0.615) return 0.6;
    return 0.4;
  }

  function noise(seed) {
    var v = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
    return (v - Math.floor(v)) * 2 - 1;
  }

  function activeCounts(amplitude, timeSec, capacities) {
    var level = clamp(amplitude, 0, 1);
    var columns = capacities.length;
    if (level >= 0.95) return capacities.slice();
    var result = new Array(columns);
    var center = Math.floor((columns - 1) / 2);
    var previous = 1;
    var jitterFrame = Math.floor(timeSec * 25);
    for (var col = 0; col <= center; col++) {
      var capacity = capacities[col];
      var baseline = Math.min(MATRIX_BASELINE_ROWS, capacity);
      var weight = 0.85 + 0.15 * (1 - Math.abs(col - center) / Math.max(1, center));
      var jitter = noise(col + jitterFrame * 17) * 0.45 * level;
      var count = clamp(
        Math.round(baseline + level * (capacity - baseline) * weight + jitter),
        Math.max(previous, baseline),
        capacity
      );
      result[col] = count;
      result[columns - 1 - col] = count;
      previous = count;
    }
    return result;
  }

  function drawMatrixKey(c, w, h, dpr, inputLevel, timeSec) {
    var insetX = 1 * dpr;
    var insetY = 2 * dpr;
    var keyWidth = Math.max(1, w - 2 * insetX);
    var keyHeight = Math.max(1, h - 2 * insetY);
    var dotSize = keyHeight / (MATRIX_ROWS + (MATRIX_ROWS - 1) * 0.5);
    var preferredGap = dotSize * 0.5;
    var columns = Math.floor((keyWidth + preferredGap) / (dotSize + preferredGap));
    if (columns % 2 === 0) columns--;
    columns = Math.max(3, columns);
    var dotGap = Math.max(0.5 * dpr, (keyWidth - columns * dotSize) / (columns - 1));

    var capacities = capacitiesFor(columns);
    var counts = activeCounts(inputLevel, timeSec, capacities);
    var step = dotSize + dotGap;

    for (var col = 0; col < columns; col++) {
      var count = counts[col];
      var start = startRow(count);
      var horiz = horizontalOpacity(col, columns);
      for (var row = 0; row < MATRIX_ROWS; row++) {
        var opacity;
        if (row < start || row >= start + count) {
          opacity = MATRIX_INACTIVE_OPACITY;
        } else {
          var center = start + (count - 1) / 2;
          var dist = Math.abs(row - center);
          var vert = dist <= 0.5 ? 1.0 : dist <= 1.5 ? 0.8 : dist <= 2.5 ? 0.6 : 0.4;
          opacity = Math.min(horiz, vert);
        }
        c.fillStyle = "rgba(52, 183, 241, " + opacity.toFixed(3) + ")";
        c.fillRect(insetX + col * step, insetY + row * step, dotSize, dotSize);
      }
    }
  }

  // Exact Wave constants & layers from KeyboardView.kt
  var TWO_PI = 6.2831855;
  var WAVE_MAX_AMPLITUDE = 0.92;
  var WAVE_TAPER_POWER = 2.8;
  var WAVE_CREST_SHARPEN = 1.2;
  var WAVE_PHASE_BASE = 2.0;
  var WAVE_PHASE_RANGE = 2.4;
  var WAVE_DECAY_RATE = 6.0;
  var WAVE_SETTLE_SECONDS = 0.75;
  var WAVE_EDGE_FADE = 0.20;

  // Derived from #34B7F1 (S=0.78, V=0.945): base sky-blue, hue 125° green, hue 2° red
  var waveLayers = [
    { rgb: "52, 183, 241", gain: 1.6, speed: 1.00, ampScale: 1.00, attack: 5.0, alpha: 170 / 255, phaseOffset: 0.0 },
    { rgb: "52, 241, 68",  gain: 1.1, speed: 0.66, ampScale: 0.80, attack: 3.2, alpha: 125 / 255, phaseOffset: 1.1 },
    { rgb: "241, 58, 52",  gain: 2.2, speed: 1.42, ampScale: 0.60, attack: 7.2, alpha: 115 / 255, phaseOffset: 2.3 }
  ];
  var waveComponents = [
    { cycles: 0.95, speed: 0.55, offset: 0.00, weight: 0.90 },
    { cycles: 1.60, speed: 0.90, offset: 1.70, weight: 0.85 },
    { cycles: 2.40, speed: 0.62, offset: 3.10, weight: 0.60 },
    { cycles: 3.30, speed: 1.05, offset: 4.20, weight: 0.35 }
  ];
  var waveLevels = [0, 0, 0];
  var wavePhases = [0, 0, 0];
  var waveSettling = false;
  var waveSettleProgress = 0;

  function waveShape(u, phase) {
    var total = 0;
    var weights = 0;
    for (var i = 0; i < waveComponents.length; i++) {
      var comp = waveComponents[i];
      var angle = u * comp.cycles * TWO_PI + comp.offset - phase * comp.speed;
      total += Math.abs(Math.sin(angle)) * comp.weight;
      weights += comp.weight;
    }
    var body = Math.pow(total / weights, WAVE_CREST_SHARPEN);
    var taper = Math.pow(Math.max(0, Math.sin(Math.PI * u)), WAVE_TAPER_POWER);
    return body * taper;
  }

  function traceWaveRibbon(c, left, width, centerY, amplitude, phase) {
    var samples = 64;
    var step = 1 / samples;
    c.beginPath();
    var prevX = left;
    var prevY = centerY - waveShape(0, phase) * amplitude;
    c.moveTo(prevX, prevY);
    for (var i = 1; i <= samples; i++) {
      var u = i * step;
      var x = left + u * width;
      var y = centerY - waveShape(u, phase) * amplitude;
      c.quadraticCurveTo(prevX, prevY, (prevX + x) * 0.5, (prevY + y) * 0.5);
      prevX = x;
      prevY = y;
    }
    c.lineTo(prevX, prevY);

    prevX = left + width;
    prevY = centerY + waveShape(1, phase) * amplitude;
    c.lineTo(prevX, prevY);
    for (var j = samples - 1; j >= 0; j--) {
      var u2 = j * step;
      var x2 = left + u2 * width;
      var y2 = centerY + waveShape(u2, phase) * amplitude;
      c.quadraticCurveTo(prevX, prevY, (prevX + x2) * 0.5, (prevY + y2) * 0.5);
      prevX = x2;
      prevY = y2;
    }
    c.closePath();
  }

  function makeEdgeFadeGradient(c, left, right, rgb, alpha) {
    var g = c.createLinearGradient(left, 0, right, 0);
    var a = clamp(alpha, 0, 1).toFixed(4);
    g.addColorStop(0, "rgba(" + rgb + ", 0)");
    g.addColorStop(WAVE_EDGE_FADE, "rgba(" + rgb + ", " + a + ")");
    g.addColorStop(1 - WAVE_EDGE_FADE, "rgba(" + rgb + ", " + a + ")");
    g.addColorStop(1, "rgba(" + rgb + ", 0)");
    return g;
  }

  function drawWaveKey(c, w, h, dpr, delta, recording, inputLevel) {
    var insetX = 2 * dpr;
    var top = 2 * dpr;
    var bottom = h - 2 * dpr;
    var left = insetX;
    var right = w - insetX;
    var width = right - left;
    var halfHeight = (bottom - top) / 2;
    if (width <= 0 || halfHeight <= 0) return;
    var centerY = (top + bottom) / 2;

    if (recording) {
      for (var i = 0; i < waveLayers.length; i++) {
        var layer = waveLayers[i];
        var ease = 1 - Math.exp(-delta * layer.attack);
        waveLevels[i] += (inputLevel - waveLevels[i]) * ease;
        var resp = clamp(waveLevels[i] * layer.gain, 0, 1);
        wavePhases[i] += delta * (WAVE_PHASE_BASE + WAVE_PHASE_RANGE * resp) * layer.speed;
      }
    } else if (waveSettling) {
      waveSettleProgress = Math.min(1, waveSettleProgress + delta / WAVE_SETTLE_SECONDS);
      for (var k = 0; k < waveLayers.length; k++) {
        waveLevels[k] *= Math.exp(-delta * WAVE_DECAY_RATE);
        wavePhases[k] += delta * WAVE_PHASE_BASE * 0.6 * waveLayers[k].speed;
      }
      if (waveSettleProgress >= 1) {
        waveLevels = [0, 0, 0];
        waveSettling = false;
      }
    } else {
      waveLevels = [0, 0, 0];
    }

    var settle = 1;
    if (waveSettling) {
      var p = waveSettleProgress;
      settle = 1 - p * p * (3 - 2 * p);
    }

    c.lineJoin = "round";
    c.lineCap = "round";

    for (var idx = waveLayers.length - 1; idx >= 0; idx--) {
      var lyr = waveLayers[idx];
      var responsive = clamp(waveLevels[idx] * lyr.gain, 0, 1);
      var breath = recording ? 1 + 0.045 * Math.sin(wavePhases[idx] * 0.9 + idx) : 1;
      var amplitude = halfHeight * WAVE_MAX_AMPLITUDE * lyr.ampScale * Math.sqrt(responsive) * breath * settle;
      var layerFade = idx === 0 ? 1 : clamp(amplitude / (2 * dpr), 0, 1);
      if (layerFade <= 0) continue;
      var layerAlpha = lyr.alpha * layerFade;

      traceWaveRibbon(c, left, width, centerY, amplitude, wavePhases[idx] + lyr.phaseOffset);

      // Soft halo stroke
      c.strokeStyle = makeEdgeFadeGradient(c, left, right, lyr.rgb, layerAlpha * 0.12);
      c.lineWidth = 6 * dpr;
      c.stroke();

      // Ribbon fill
      c.fillStyle = makeEdgeFadeGradient(c, left, right, lyr.rgb, layerAlpha * 0.32);
      c.fill();

      // Crisp edge stroke
      c.strokeStyle = makeEdgeFadeGradient(c, left, right, lyr.rgb, layerAlpha);
      c.lineWidth = 1.2 * dpr;
      c.stroke();
    }
  }

  // Exact Glow state & travelling perimeter beam from KeyboardView.kt
  var glowLevel = 0;
  var glowPresence = 0;
  var glowSweepTime = 0;
  var glowPulsePhase = 0;

  // Point on rounded-rect perimeter for fraction 0..1, starting bottom-centre (phase + 0.5)
  function pointOnRoundRect(w, h, r, fraction) {
    var straightW = Math.max(0, w - 2 * r);
    var straightH = Math.max(0, h - 2 * r);
    var arc = 0.5 * Math.PI * r;
    var total = 2 * straightW + 2 * straightH + 4 * arc;
    // Start at top-left after top-left corner, clockwise:
    var d = ((fraction % 1) + 1) % 1 * total;
    if (d < straightW) return [r + d, 0];
    d -= straightW;
    if (d < arc) {
      var a1 = -Math.PI / 2 + (d / arc) * (Math.PI / 2);
      return [w - r + Math.cos(a1) * r, r + Math.sin(a1) * r];
    }
    d -= arc;
    if (d < straightH) return [w, r + d];
    d -= straightH;
    if (d < arc) {
      var a2 = (d / arc) * (Math.PI / 2);
      return [w - r + Math.cos(a2) * r, h - r + Math.sin(a2) * r];
    }
    d -= arc;
    if (d < straightW) return [w - r - d, h];
    d -= straightW;
    if (d < arc) {
      var a3 = Math.PI / 2 + (d / arc) * (Math.PI / 2);
      return [r + Math.cos(a3) * r, h - r + Math.sin(a3) * r];
    }
    d -= arc;
    if (d < straightH) return [0, h - r - d];
    d -= straightH;
    var a4 = Math.PI + (d / Math.max(0.001, arc)) * (Math.PI / 2);
    return [r + Math.cos(a4) * r, r + Math.sin(a4) * r];
  }

  function strokeRoundRect(c, x, y, w, h, r) {
    c.beginPath();
    if (c.roundRect) {
      c.roundRect(x, y, w, h, r);
    } else {
      c.rect(x, y, w, h);
    }
    c.stroke();
  }

  function applyGlowMask(gc, w, h, ox, oy, radiusNorm, stops) {
    gc.save();
    gc.globalCompositeOperation = "destination-in";
    gc.translate(ox, oy);
    gc.scale(w, h);
    var rg = gc.createRadialGradient(0, 0, 0, 0, 0, Math.max(0.01, radiusNorm));
    for (var i = 0; i < stops.length; i++) {
      rg.addColorStop(stops[i][0], "rgba(255,255,255," + stops[i][1] + ")");
    }
    gc.fillStyle = rg;
    gc.fillRect(-2, -2, 4, 4);
    gc.restore();
  }

  function drawGlowKey(c, w, h, dpr, delta, recording, inputLevel) {
    if (recording) {
      var rate = inputLevel > glowLevel ? 14 : 5;
      glowLevel += (inputLevel - glowLevel) * (1 - Math.exp(-delta * rate));
    } else {
      glowLevel += (0 - glowLevel) * (1 - Math.exp(-delta * 10));
    }
    glowLevel = clamp(glowLevel, 0, 1);
    var response = Math.pow(Math.min(1, glowLevel * 1.5), 0.60);
    glowPulsePhase += delta * (10.5 + 15.0 * response);

    var target = recording ? 1 : 0;
    var step = delta / 0.4;
    glowPresence = target > glowPresence
      ? Math.min(1, glowPresence + step)
      : Math.max(0, glowPresence - step);
    if (recording) glowSweepTime += delta;

    if (glowPresence <= 0.01) return;

    if (glowLayer.width !== w || glowLayer.height !== h) {
      glowLayer.width = w;
      glowLayer.height = h;
    }

    var inset = 1.6 * dpr;
    var radius = 8 * dpr;
    var bandRadius = Math.max(1, radius - inset);
    var bx = inset;
    var by = inset;
    var bw = w - inset * 2;
    var bh = h - inset * 2;

    var fraction = ((glowSweepTime / 6) + 0.5) % 1;
    var origin = pointOnRoundRect(bw, bh, bandRadius, fraction);
    var ox = bx + origin[0];
    var oy = by + origin[1];

    var throb = 0.5 - 0.5 * Math.sin(glowPulsePhase);
    var pulse = 1 - 0.5 * response * throb;
    var voice = (1 + 1.2 * response) * (0.80 + 0.20 * pulse);
    var presence = glowPresence * (0.80 + 0.20 * response) * pulse;

    var paletteGrad;
    if (glowCtx.createConicGradient) {
      paletteGrad = glowCtx.createConicGradient(0, w * 0.5, h * 0.5);
      // Periodic ±30° hue curve around #0EA0FF (blue -> cyan -> azure -> royal blue -> blue)
      paletteGrad.addColorStop(0.00, "#0066ff");
      paletteGrad.addColorStop(0.25, "#0ea0ff");
      paletteGrad.addColorStop(0.50, "#00e5ff");
      paletteGrad.addColorStop(0.75, "#0ea0ff");
      paletteGrad.addColorStop(1.00, "#0066ff");
    } else {
      paletteGrad = "#0ea0ff";
    }

    // Pass 1: Wide + outer + inner blurred sweep halo masked around (ox, oy)
    glowCtx.clearRect(0, 0, w, h);
    glowCtx.save();
    glowCtx.strokeStyle = paletteGrad;
    glowCtx.lineCap = "round";
    glowCtx.lineJoin = "round";

    glowCtx.filter = "blur(" + (14 * dpr).toFixed(1) + "px)";
    glowCtx.globalAlpha = clamp(presence * 0.36, 0, 1);
    glowCtx.lineWidth = 9.0 * dpr * voice;
    strokeRoundRect(glowCtx, bx, by, bw, bh, bandRadius);

    glowCtx.filter = "blur(" + (7 * dpr).toFixed(1) + "px)";
    glowCtx.globalAlpha = clamp(presence * 0.82, 0, 1);
    glowCtx.lineWidth = 5.0 * dpr * voice;
    strokeRoundRect(glowCtx, bx, by, bw, bh, bandRadius);

    glowCtx.filter = "blur(" + (1.6 * dpr).toFixed(1) + "px)";
    glowCtx.globalAlpha = clamp(presence, 0, 1);
    glowCtx.lineWidth = 3.4 * dpr * voice;
    strokeRoundRect(glowCtx, bx, by, bw, bh, bandRadius);

    var heat = clamp((response - 0.55) / 0.45, 0, 1) * (1 - throb);
    if (heat > 0.01) {
      glowCtx.strokeStyle = "#bfe8ff";
      glowCtx.globalAlpha = clamp(glowPresence * heat * pulse, 0, 1);
      glowCtx.lineWidth = 2.2 * dpr * voice;
      strokeRoundRect(glowCtx, bx, by, bw, bh, bandRadius);
    }
    glowCtx.filter = "none";
    glowCtx.restore();

    applyGlowMask(glowCtx, w, h, ox, oy, 0.90 * (0.92 + 0.08 * pulse), [
      [0.00, 1.00],
      [0.15, 0.95],
      [0.40, 0.78],
      [0.68, 0.47],
      [0.88, 0.14],
      [1.00, 0.00]
    ]);
    c.drawImage(glowLayer, 0, 0);

    // Pass 2: Tight bright crest over the exact travelling origin
    glowCtx.clearRect(0, 0, w, h);
    glowCtx.save();
    glowCtx.filter = "blur(" + (1.6 * dpr).toFixed(1) + "px)";
    glowCtx.strokeStyle = paletteGrad;
    glowCtx.globalAlpha = clamp(presence * 0.95, 0, 1);
    glowCtx.lineWidth = 2.4 * dpr * voice;
    strokeRoundRect(glowCtx, bx, by, bw, bh, bandRadius);

    glowCtx.strokeStyle = "#d9f2ff";
    glowCtx.globalAlpha = clamp(presence * 0.90, 0, 1);
    glowCtx.lineWidth = 2.0 * dpr * voice;
    strokeRoundRect(glowCtx, bx, by, bw, bh, bandRadius);
    glowCtx.filter = "none";
    glowCtx.restore();

    applyGlowMask(glowCtx, w, h, ox, oy, (0.10 + 0.10 * response) * (0.90 + 0.10 * pulse), [
      [0.00, 1.00],
      [0.35, 0.75],
      [0.70, 0.25],
      [1.00, 0.00]
    ]);
    c.drawImage(glowLayer, 0, 0);
  }

  // Natural human syllable cadence envelope while speaking/previewing
  function simulatedVoiceLevel(t) {
    var phraseGate = Math.sin(t * 2.1) > -0.65 ? 1 : 0.08;
    var syl1 = Math.max(0, Math.sin(t * 9.4));
    var syl2 = Math.max(0, Math.sin(t * 14.7 + 1.1)) * 0.65;
    var env = (0.18 + 0.62 * syl1 + 0.30 * syl2) * phraseGate;
    return clamp(env, 0, 1);
  }

  var vizTabs = document.getElementById("viz-tabs");
  if (vizTabs) {
    vizTabs.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-viz]");
      if (!btn) return;
      vizMode = btn.getAttribute("data-viz");
      if (vizMode !== "wave") waveSettling = false;
      if (vizMode !== "glow") glowLevel = 0;
      // Play a 2.6s voice sample whenever switching styles so user sees both motion & idle settle
      previewUntilMs = performance.now() + 2600;
      if (vizMode === "glow") {
        glowSweepTime = 0;
        glowPulsePhase = 0;
      }
      Array.prototype.forEach.call(vizTabs.querySelectorAll(".seg-btn"), function (b) {
        b.classList.toggle("is-active", b === btn);
      });
    });
  }

  // 10 Bahasa Melayu sentences + 5 Manglish (Malay-English code-switching) sentences
  var samplePhrases = [
    // 10 Malay sentences
    "Saya dalam perjalanan ke pejabat sekarang, mungkin sampai dalam lima belas minit lagi.",
    "Jangan lupa bawa payung petang nanti sebab cuaca nampak macam nak hujan lebat.",
    "Terima kasih banyak atas bantuan tadi, urusan kita jadi jauh lebih mudah hari ini.",
    "Nanti malam kita makan dekat kedai biasa, sudah lama tidak berkumpul ramai-ramai.",
    "Tolong semak semula dokumen perjanjian ini sebelum kita hantar kepada pelanggan esok pagi.",
    "Kereta sudah siap diservis pagi tadi, petang nanti boleh terus ambil di bengkel.",
    "Semua pemprosesan suara berjalan terus di dalam telefon tanpa sambungan internet.",
    "Esok pagi kita bertolak awal sedikit supaya tidak tersangkut dalam kesesakan jalan raya.",
    "Boleh tolong belikan roti dan susu segar masa singgah di kedai runcit nanti?",
    "Mesyuarat mingguan kita ditangguhkan ke hari Khamis pukul dua setengah petang.",
    // 5 Manglish sentences
    "Esok kita jumpa dekat office pukul 10 pagi, bring the design deck sekali.",
    "Tolong check PR tadi bila free, I dah fix bug dekat voice bar tu.",
    "On the way balik sekarang, nak tapau nasi lemak or kopi sekali tak?",
    "Meeting tadi drag sampai pukul lima, nanti lepas dinner baru I reply email client tu.",
    "Best gila keyboard ni sebab semua speech model run offline dalam phone, zero lag."
  ];
  var lastPhrase = "";

  function pickRandomPhrase() {
    var current = editor ? editor.textContent.trim() : lastPhrase;
    var candidates = samplePhrases.filter(function (p) { return p !== current; });
    var chosen = candidates[Math.floor(Math.random() * candidates.length)];
    lastPhrase = chosen;
    return chosen;
  }

  var editor = document.getElementById("demo-editor");
  var talkBtn = document.getElementById("talk-btn");
  var fadeTimer = null;

  function transitionEditorText(nextText) {
    if (!editor) return;
    if (fadeTimer) clearTimeout(fadeTimer);
    editor.classList.add("is-fading-out");
    fadeTimer = setTimeout(function () {
      editor.textContent = nextText;
      // Force reflow so the ease-in fade always triggers cleanly
      void editor.offsetWidth;
      editor.classList.remove("is-fading-out");
    }, 185);
  }

  var talkTimer = null;
  function startTalking() {
    if (userHolding) return;
    userHolding = true;
    waveSettling = false;
    waveSettleProgress = 0;
    if (vizMode === "glow" && glowPresence <= 0.01) {
      glowSweepTime = 0;
      glowPulsePhase = 0;
    }
    if (talkBtn) {
      talkBtn.classList.add("is-listening");
      talkBtn.textContent = "Listening…";
    }
  }

  function stopTalking(commitSample) {
    if (!userHolding) return;
    userHolding = false;
    previewUntilMs = 0;
    if (talkBtn) {
      talkBtn.classList.remove("is-listening");
      talkBtn.textContent = "Hold to talk";
    }
    if (commitSample && editor) {
      transitionEditorText(pickRandomPhrase());
    }
  }

  if (talkBtn) {
    talkBtn.addEventListener("pointerdown", function (e) {
      e.preventDefault();
      if (talkTimer) clearTimeout(talkTimer);
      startTalking();
    });
    window.addEventListener("pointerup", function () {
      if (userHolding) stopTalking(true);
    });
    talkBtn.addEventListener("click", function (e) {
      if (e.detail === 0) {
        startTalking();
        talkTimer = setTimeout(function () { stopTalking(true); }, 1600);
      }
    });
  }

  function syncCanvasSize() {
    if (!canvas) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var rect = canvas.getBoundingClientRect();
    var w = Math.max(200, Math.round(rect.width * dpr));
    var h = Math.max(36, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      cachedCols = -1;
    }
  }
  window.addEventListener("resize", syncCanvasSize);
  syncCanvasSize();

  var lastTs = 0;
  function renderFrame(ts) {
    if (!ctx || !canvas) return;
    var delta = lastTs === 0 ? 1 / 60 : clamp((ts - lastTs) / 1000, 0, 0.1);
    lastTs = ts;
    var timeSec = ts * 0.001;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);

    var recording = userHolding || ts < previewUntilMs;
    if (wasRecording && !recording) {
      if (vizMode === "wave" && (waveLevels[0] > 0.01 || waveLevels[1] > 0.01 || waveLevels[2] > 0.01)) {
        waveSettling = true;
        waveSettleProgress = 0;
      }
    }
    wasRecording = recording;

    // Match drawIdleToolbar border rule in KeyboardView.kt (lines 1093-1096)
    if (voicePill) {
      if (vizMode === "glow") {
        voicePill.style.borderColor = "transparent";
      } else {
        voicePill.style.borderColor = recording ? "#34b7f1" : "#2f334d";
      }
    }

    var inputLevel = recording ? simulatedVoiceLevel(timeSec) : 0;

    var w = canvas.width;
    var h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (vizMode === "dots") {
      drawMatrixKey(ctx, w, h, dpr, inputLevel, timeSec);
    } else if (vizMode === "wave") {
      drawWaveKey(ctx, w, h, dpr, delta, recording, inputLevel);
    } else if (vizMode === "glow") {
      drawGlowKey(ctx, w, h, dpr, delta, recording, inputLevel);
    }

    requestAnimationFrame(renderFrame);
  }
  requestAnimationFrame(renderFrame);

  // =========================================================================
  // 3. Interactive Keyboard Keys & ?123 Symbols Page
  // =========================================================================
  var rowsEl = document.getElementById("pk-rows");
  var shifted = false;
  var symbolsPage = false;

  var lettersLayout = [
    ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
    ["a", "s", "d", "f", "g", "h", "j", "k", "l"],
    ["SHIFT", "z", "x", "c", "v", "b", "n", "m", "BACK"],
    ["SYM", "😀", ",", "SPACE", ".", "ENTER"]
  ];

  var symbolsLayout = [
    ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
    ["@", "#", "$", "_", "&", "-", "+", "(", ")", "/"],
    ["*", "\"", "'", ":", ";", "!", "?", "%", "BACK"],
    ["SYM", "😀", ",", "SPACE", ".", "ENTER"]
  ];

  function renderKeys() {
    if (!rowsEl) return;
    var layout = symbolsPage ? symbolsLayout : lettersLayout;
    rowsEl.innerHTML = "";

    layout.forEach(function (row, rIdx) {
      var rowDiv = document.createElement("div");
      rowDiv.className = "pk-row" + (!symbolsPage && rIdx === 1 ? " pk-row-home" : "");

      row.forEach(function (token) {
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "pk-key";

        if (token === "SHIFT") {
          btn.className += " pk-key-special pk-key-wide";
          btn.textContent = "⇧";
          btn.setAttribute("data-action", "shift");
          if (shifted) btn.style.color = "var(--brand)";
        } else if (token === "BACK") {
          btn.className += " pk-key-special pk-key-wide";
          btn.textContent = "⌫";
          btn.setAttribute("data-action", "backspace");
        } else if (token === "SYM") {
          btn.className += " pk-key-special pk-key-sym";
          btn.textContent = symbolsPage ? "ABC" : "?123";
          btn.setAttribute("data-action", "symbols");
        } else if (token === "SPACE") {
          btn.className += " pk-key-space";
          btn.innerHTML = "<span></span>";
          btn.setAttribute("data-key", " ");
        } else if (token === "ENTER") {
          btn.className += " pk-key-special pk-key-enter";
          btn.textContent = "↵";
          btn.setAttribute("data-key", "\n");
        } else if (token === "😀") {
          btn.className += " pk-key-special pk-key-emoji";
          btn.textContent = "😀";
          btn.setAttribute("data-key", "😀");
        } else {
          var ch = !symbolsPage && shifted ? token.toUpperCase() : token;
          btn.textContent = ch;
          btn.setAttribute("data-key", ch);
        }

        rowDiv.appendChild(btn);
      });

      rowsEl.appendChild(rowDiv);
    });
  }

  if (rowsEl) {
    rowsEl.addEventListener("click", function (e) {
      var btn = e.target.closest("button");
      if (!btn || !editor) return;
      var action = btn.getAttribute("data-action");
      var key = btn.getAttribute("data-key");

      if (action === "shift") {
        shifted = !shifted;
        renderKeys();
      } else if (action === "symbols") {
        symbolsPage = !symbolsPage;
        renderKeys();
      } else if (action === "backspace") {
        editor.textContent = Array.from(editor.textContent).slice(0, -1).join("");
      } else if (key !== null) {
        editor.textContent += key;
        if (shifted) {
          shifted = false;
          renderKeys();
        }
      }
    });
  }

  // =========================================================================
  // 4. Interactive AI Polish Demo
  // =========================================================================
  var polishRewrites = {
    natural: "Nanti I send balik report tu lepas lunch, okay? Sorry lambat sikit sebab tadi meeting drag.",
    formal: "Saya akan menghantar semula laporan tersebut selepas waktu makan tengah hari. Maaf atas sedikit kelewatan kerana mesyuarat tadi berlarutan.",
    casual: "Nanti lepas lunch I send balik report tu ya! Sorry lambat sikit, meeting tadi drag pula."
  };
  var toneNames = {
    natural: "Natural",
    formal: "Formal",
    casual: "Casual"
  };
  var rawOriginal = "nanti i send balik report tu lepas lunch ok sorry lambat sikit sebab tadi meeting drag";
  var currentStyle = "natural";

  var polishTabs = document.getElementById("polish-tabs");
  var polishOutput = document.getElementById("polish-output");
  var polishRaw = document.getElementById("polish-raw");
  var polishInputSurface = document.getElementById("polish-input-surface");
  var polishInputTag = document.getElementById("polish-input-tag");
  var polishTonePill = document.getElementById("polish-tone-pill");
  var polishApply = document.getElementById("polish-apply-btn");
  var polishDismiss = document.getElementById("polish-dismiss-btn");
  var polishStatus = document.getElementById("polish-status");

  function swapTextSmooth(el, nextText) {
    if (!el) return;
    el.classList.add("is-swapping");
    setTimeout(function () {
      el.textContent = nextText;
      void el.offsetWidth;
      el.classList.remove("is-swapping");
    }, 150);
  }

  function resetInputToRaw() {
    if (polishInputSurface) polishInputSurface.classList.remove("is-applied");
    if (polishInputTag) {
      polishInputTag.classList.remove("is-applied");
      polishInputTag.textContent = "Dictated input";
    }
    if (polishRaw && polishRaw.textContent !== rawOriginal) {
      swapTextSmooth(polishRaw, rawOriginal);
    }
  }

  if (polishTabs && polishOutput) {
    polishTabs.addEventListener("click", function (e) {
      var btn = e.target.closest("[data-style]");
      if (!btn) return;
      currentStyle = btn.getAttribute("data-style");
      Array.prototype.forEach.call(polishTabs.querySelectorAll(".seg-btn"), function (b) {
        b.classList.toggle("is-active", b === btn);
      });
      if (polishTonePill) polishTonePill.textContent = toneNames[currentStyle] || currentStyle;
      swapTextSmooth(polishOutput, polishRewrites[currentStyle]);
      resetInputToRaw();
      if (polishStatus) polishStatus.textContent = "Text-only · keeps your language";
    });
  }

  if (polishApply && polishRaw && polishStatus) {
    polishApply.addEventListener("click", function () {
      if (polishInputSurface) polishInputSurface.classList.add("is-applied");
      if (polishInputTag) {
        polishInputTag.classList.add("is-applied");
        polishInputTag.textContent = "✓ Applied to message";
      }
      swapTextSmooth(polishRaw, polishRewrites[currentStyle]);
      polishStatus.textContent = "Replaced dictated span cleanly";
    });
  }

  if (polishDismiss && polishRaw && polishStatus) {
    polishDismiss.addEventListener("click", function () {
      resetInputToRaw();
      polishStatus.textContent = "Kept your original dictated words";
    });
  }
})();
