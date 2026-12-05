(() => {
  const video = document.getElementById("inputVideo");
  const canvas = document.getElementById("outputCanvas");
  const ctx = canvas.getContext("2d");

  const startBtn = document.getElementById("startBtn");
  const stopBtn = document.getElementById("stopBtn");
  const flipBtn = document.getElementById("flipBtn");
  const statusText = document.getElementById("statusText");
  const statusPill = document.getElementById("statusPill");
  const placeholder = document.getElementById("placeholder");
  const fpsLabel = document.getElementById("fpsLabel");

  // ==========================================
  // PENGATURAN MUSIK
  // ==========================================

  const backgroundMusic = new Audio("./assets/background.mp3");
  backgroundMusic.preload = "auto";
  backgroundMusic.loop = false;
  backgroundMusic.volume = 0.7;

  let musicIsPlaying = false;
  let gestureWasActive = false;

  function playMusicOnGesture() {
    if (musicIsPlaying) return;

    musicIsPlaying = true;
    backgroundMusic.currentTime = 0;

    backgroundMusic.play().catch(error => {
      console.warn("Musik tidak dapat diputar:", error);
      musicIsPlaying = false;
    });
  }

  backgroundMusic.addEventListener("ended", () => {
    musicIsPlaying = false;
  });

  // ==========================================
  // PENGATURAN DETEKSI
  // ==========================================

  const TIPS = [4, 8, 12, 16, 20];
  const PIPS = [2, 6, 10, 14, 18];

  const HOLD_TIME = 0.10;
  const HEART_SPAWN_EVERY = 4;
  const HEART_MAX_PARTICLES = 35;

  const palette = [
    ["#ff75b5", "#ff2e83"],
    ["#ffa6d6", "#e84393"],
    ["#d6a2ff", "#9b59b6"],
    ["#ff9e9e", "#ff4d6d"],
    ["#ffd166", "#f77f00"]
  ];

  const state = {
    stream: null,
    running: false,
    processing: false,
    starting: false,
    sessionId: 0,
    lastHands: [],
    lastMask: null,
    lastHanded: [],
    lastSeen: {
      rain: 0,
      heart: 0,
      disco: 0
    },
    power: {
      rain: 1,
      heart: 1,
      disco: 1
    },
    discoLocked: false,
    discoLockCooldownUntil: 0,
    frame: 0,
    lastFps: performance.now(),
    fpsCount: 0,
    front: true
  };

  const hearts = [];
  const drops = [];
  const discoSparks = [];

  let bolt = null;
  let boltTime = -10;
  let nextBolt = 0;
  let rainIntensity = 0;
  let discoIntensity = 0;
  let wasRain = false;

  let handsDetector = null;
  let segmenter = null;
  let raf = 0;

  const rand = (a, b) => a + Math.random() * (b - a);
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const handSize = lm => dist(lm[0], lm[9]) + 1e-6;

  // ==========================================
  // DETEKSI JARI
  // ==========================================

  function fingersUp(lm) {
    const up = [
      dist(lm[4], lm[17]) > dist(lm[3], lm[17])
    ];

    for (let i = 1; i < 5; i++) {
      up.push(
        dist(lm[TIPS[i]], lm[0]) >
        dist(lm[PIPS[i]], lm[0])
      );
    }

    return up;
  }

  function thumbDown(lm, up) {
    const size = handSize(lm);
    const folded = !up.slice(1).some(Boolean);

    const pointing =
      lm[4].y > lm[3].y &&
      lm[3].y > lm[2].y;

    const below = lm[4].y > lm[5].y + 0.35 * size;

    const vertical =
      Math.abs(lm[4].y - lm[2].y) >
      Math.abs(lm[4].x - lm[2].x);

    const apart = dist(lm[4], lm[8]) > 0.5 * size;

    return folded && pointing && below && vertical && apart;
  }

  function fingerHeart(lm, up) {
    return (
      dist(lm[4], lm[8]) < 0.45 * handSize(lm) &&
      !up[2] &&
      !up[3] &&
      !up[4]
    );
  }

  function rock(lm, up) {
    return up[1] && up[4] && !up[2] && !up[3];
  }

  // ==========================================
  // DETEKSI GESTURE HATI DUA TANGAN
  // ==========================================

  function twoHandHeart(hands) {
    if (hands.length < 2) return null;

    const [a, b] = hands;
    const ref = (handSize(a) + handSize(b)) / 2;

    if (
      dist(a[4], b[4]) < 0.8 * ref &&
      dist(a[8], b[8]) < 0.8 * ref
    ) {
      return {
        x: (a[4].x + b[4].x + a[8].x + b[8].x) / 4,
        y: (a[4].y + b[4].y + a[8].y + b[8].y) / 4
      };
    }

    return null;
  }

  // ==========================================
  // GAMBAR HATI
  // ==========================================

  function traceHeartPath(size) {
    ctx.beginPath();
    const s = size / 16;

    for (let i = 0; i <= 48; i++) {
      const t = (i / 48) * Math.PI * 2;
      const px = 16 * Math.sin(t) ** 3 * s;
      const py = -(
        13 * Math.cos(t) -
        5 * Math.cos(2 * t) -
        2 * Math.cos(3 * t) -
        Math.cos(4 * t)
      ) * s;

      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }

    ctx.closePath();
  }

  function drawHeart(x, y, size, colors, glowing = false) {
    if (size < 2) return;

    const [c1, c2] = colors;

    ctx.save();
    ctx.translate(x, y);

    const grad = ctx.createRadialGradient(
      -size * 0.2,
      -size * 0.25,
      size * 0.08,
      0,
      0,
      size * 1.15
    );
    grad.addColorStop(0, "#ffffff");
    grad.addColorStop(0.25, c1);
    grad.addColorStop(1, c2);

    traceHeartPath(size);

    if (glowing) {
      ctx.shadowBlur = size * 0.9;
      ctx.shadowColor = c2;
    }

    ctx.fillStyle = grad;
    ctx.fill();

    ctx.shadowBlur = 0;
    ctx.lineWidth = Math.max(1, size * 0.08);
    ctx.strokeStyle = "rgba(255, 255, 255, 0.78)";
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(
      -size * 0.28,
      -size * 0.18,
      size * 0.16,
      size * 0.08,
      -0.55,
      0,
      Math.PI * 2
    );
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.fill();

    ctx.restore();
  }

  function sparkle(x, y, s, color = "#fff") {
    ctx.save();
    ctx.translate(x, y);

    ctx.beginPath();
    const k = 0.24;
    const pts = [
      [0, -s],
      [s * k, -s * k],
      [s, 0],
      [s * k, s * k],
      [0, s],
      [-s * k, s * k],
      [-s, 0],
      [-s * k, -s * k]
    ];

    pts.forEach((p, i) =>
      i ? ctx.lineTo(...p) : ctx.moveTo(...p)
    );

    ctx.closePath();
    ctx.shadowBlur = s * 1.6;
    ctx.shadowColor = color;
    ctx.fillStyle = color;
    ctx.fill();

    ctx.restore();
  }

  // ==========================================
  // PARTIKEL HATI
  // ==========================================

  function spawnHearts(x, y, count, scale, celebration = false) {
    const amount = celebration ? Math.max(count, 9) : count;

    for (
      let i = 0;
      i < amount && hearts.length < HEART_MAX_PARTICLES;
      i++
    ) {
      const colors = palette[
        Math.floor(Math.random() * palette.length)
      ];

      const angle = rand(-Math.PI * 0.9, -Math.PI * 0.1);
      const spreadAngle = rand(0, Math.PI * 2);
      const speed = celebration ? rand(1.6, 4.8) : rand(0.9, 2.8);

      const vx = celebration
        ? Math.cos(spreadAngle) * speed * scale
        : Math.cos(angle) * speed * 0.65 * scale;

      const vy = celebration
        ? Math.sin(spreadAngle) * speed * scale - 1.5 * scale
        : -rand(1.8, 4.2) * scale;

      const r = Math.random();
      const kind = r < 0.68 ? "heart" : (r < 0.88 ? "spark" : "ring");

      hearts.push({
        kind,
        x: x + rand(-24, 24) * scale,
        y: y + rand(-18, 18) * scale,
        vx,
        vy,
        size: rand(
          celebration ? 10 : 9,
          celebration ? 28 : 22
        ) * scale,
        life: Math.floor(
          rand(celebration ? 48 : 34, celebration ? 95 : 68)
        ),
        maxLife: 0,
        phase: rand(0, Math.PI * 2),
        spinSpeed: rand(-0.04, 0.04),
        colors,
        rotation: rand(-0.4, 0.4)
      });

      hearts[hearts.length - 1].maxLife = hearts[hearts.length - 1].life;
    }
  }

  function drawHearts(bigPoints, scale, now) {
    for (let i = hearts.length - 1; i >= 0; i--) {
      const p = hearts[i];

      p.x += p.vx + Math.cos(p.phase * 1.4) * 1.35 * scale;
      p.y += p.vy;
      p.vy -= 0.025 * scale;
      p.vx *= 0.985;
      p.rotation += p.spinSpeed;
      p.phase += 0.12;
      p.life--;

      if (p.life <= 0) {
        hearts.splice(i, 1);
        continue;
      }

      const progress = p.life / p.maxLife;
      const fade = Math.min(1, progress * 2.2);
      const size = p.size * (0.4 + 0.6 * fade);

      ctx.save();
      ctx.globalAlpha = fade;

      if (p.kind === "heart") {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation + Math.sin(p.phase) * 0.18);
        drawHeart(0, 0, size, p.colors, true);
      } else if (p.kind === "ring") {
        const ringR = (1 - progress) * 32 * scale + 6 * scale;
        ctx.beginPath();
        ctx.arc(p.x, p.y, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = p.colors[0];
        ctx.lineWidth = Math.max(1.2, 2.5 * scale * progress);
        ctx.stroke();
      } else {
        sparkle(
          p.x,
          p.y,
          size * 0.85 * (0.5 + 0.5 * Math.sin(p.phase * 2.5)),
          p.colors[0]
        );
      }

      ctx.restore();
    }

    for (const p of bigPoints) {
      const cy = p.y - (p.grand ? 84 : 68) * scale;

      if (p.grand) {
        const beat =
          1 +
          0.18 * Math.pow(Math.abs(Math.sin(now * 4.5)), 2.2);

        const mainSize = 46 * scale * beat;

        for (let ring = 0; ring < 2; ring++) {
          const wave = ((now * 1.1 + ring * 0.5) % 1);
          ctx.save();
          ctx.globalAlpha = (1 - wave) * 0.55;
          ctx.beginPath();
          ctx.arc(p.x, cy, (24 + wave * 62) * scale, 0, Math.PI * 2);
          ctx.strokeStyle = ring === 0 ? "#ff75b5" : "#d6a2ff";
          ctx.lineWidth = 3 * scale * (1 - wave);
          ctx.stroke();
          ctx.restore();
        }

        drawHeart(
          p.x,
          cy,
          mainSize,
          ["#ff85c0", "#ff1e7a"],
          true
        );

        for (let k = 0; k < 8; k++) {
          const a = now * 1.5 + (k * Math.PI) / 4;
          const rx = 74 * scale;
          const ry = 46 * scale;
          const hx = p.x + Math.cos(a) * rx;
          const hy = cy + Math.sin(a) * ry;

          ctx.save();
          ctx.translate(hx, hy);
          ctx.rotate(Math.cos(a) * 0.45);
          drawHeart(
            0,
            0,
            (11 + 3 * Math.sin(now * 5 + k)) * scale,
            palette[k % palette.length],
            true
          );
          ctx.restore();
        }

        for (let k = 0; k < 10; k++) {
          const a = -now * 2.1 + (k * Math.PI) / 5;
          const r = 92 * scale;
          sparkle(
            p.x + Math.cos(a) * r,
            cy + Math.sin(a) * r * 0.65,
            (4 + 2.5 * Math.sin(now * 7 + k)) * scale,
            k % 2 ? "#ffe66d" : "#ffffff"
          );
        }
      } else {
        const beat =
          1 +
          0.16 * Math.pow(Math.abs(Math.sin(now * 6)), 2);
        const size = 32 * scale * beat;

        drawHeart(
          p.x,
          cy,
          size,
          ["#ff9ebb", "#f0387e"],
          true
        );

        for (let k = 0; k < 4; k++) {
          const a = now * 2.8 + (k * Math.PI) / 2;
          sparkle(
            p.x + Math.cos(a) * 44 * scale,
            cy + Math.sin(a) * 32 * scale,
            6.5 * scale,
            "#fff0f6"
          );
        }
      }
    }
  }

  // ==========================================
  // EFEK HUJAN DAN PETIR
  // ==========================================

  function jagged(x, y, steps, stepH, spread, drift = 0) {
    const pts = [[x, y]];

    for (let i = 0; i < steps; i++) {
      x += Math.floor(rand(-spread, spread + 1)) + drift;
      y += rand(stepH * 0.6, stepH * 1.2);
      pts.push([x, y]);
    }

    return pts;
  }

  function makeBolt(w, h) {
    const main = jagged(
      rand(w * 0.1, w * 0.9),
      0,
      Math.floor(rand(6, 10)),
      h / 8,
      Math.max(2, w * 0.05)
    );

    const paths = [main];

    for (let i = 0; i < 2; i++) {
      const n = Math.floor(rand(2, 5));
      const idx = Math.floor(rand(2, main.length - 1));
      const [x, y] = main[idx];

      paths.push(
        jagged(
          x,
          y,
          n,
          h / 12,
          Math.max(2, w * 0.04),
          (Math.random() < 0.5 ? -1 : 1) * w * 0.03
        )
      );
    }

    return paths;
  }

  function drawRain(active, power, now, w, h, scale) {
    rainIntensity += ((active ? 1 : 0) - rainIntensity) * 0.12;

    if (active) {
      if (!wasRain) nextBolt = now + rand(0.3, 0.8);

      for (let i = 0; i < 12 * power; i++) {
        drops.push({
          x: rand(0, w),
          y: -20,
          speed: rand(18, 32) * scale,
          len: rand(15, 35) * scale
        });
      }

      if (now >= nextBolt) {
        bolt = makeBolt(w, h);
        boltTime = now;
        nextBolt = now + rand(0.7, 2) / power;
      }
    }

    wasRain = active;

    if (rainIntensity > 0.02) {
      ctx.fillStyle = `rgba(45,75,125,${0.45 * rainIntensity})`;
      ctx.fillRect(0, 0, w, h);
    }

    ctx.strokeStyle = "rgba(160,210,255,.9)";
    ctx.lineWidth = Math.max(1, 2 * scale);

    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i];

      ctx.beginPath();
      ctx.moveTo(d.x, d.y);
      ctx.lineTo(d.x - 3 * scale, d.y + d.len);
      ctx.stroke();

      d.x -= 2 * scale;
      d.y += d.speed;

      if (d.y > h + 40) drops.splice(i, 1);
    }

    const age = now - boltTime;

    if (bolt && age < 0.35) {
      if (age < 0.2 && !(age > 0.09 && age < 0.12)) {
        for (let j = 0; j < bolt.length; j++) {
          ctx.beginPath();

          bolt[j].forEach((p, i) =>
            i ? ctx.lineTo(...p) : ctx.moveTo(...p)
          );

          ctx.strokeStyle = j
            ? "rgba(255,200,130,.8)"
            : "rgba(255,230,170,.95)";

          ctx.lineWidth = (j ? 4 : 7) * scale;
          ctx.shadowBlur = 18;
          ctx.shadowColor = "#9ddcff";
          ctx.stroke();
          ctx.shadowBlur = 0;
        }
      }

      const flash =
        0.55 * Math.max(0, 1 - age / 0.35) +
        0.25 * Math.max(0, 1 - Math.abs(age - 0.13) / 0.06);

      if (flash > 0.01) {
        ctx.fillStyle = `rgba(245,250,255,${flash})`;
        ctx.fillRect(0, 0, w, h);
      }
    }
  }

  // ==========================================
  // EFEK LAMPU SOROT + LASER METAL / ROCK
  // ==========================================

  function hsv(h, s = 1, v = 1) {
    h = ((h % 360) + 360) % 360;

    const c = v * s;
    const x = c * (1 - Math.abs((h / 60) % 2 - 1));
    const m = v - c;

    let r = 0, g = 0, b = 0;

    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];

    return `rgb(
      ${Math.round((r + m) * 255)},
      ${Math.round((g + m) * 255)},
      ${Math.round((b + m) * 255)}
    )`;
  }

  function spawnDiscoBurst(w, h, scale, count = 28) {
    const colors = [
      "#00f5ff",
      "#ff2a85",
      "#b537ff",
      "#ffe600",
      "#00ff9d"
    ];

    const cx = rand(w * 0.2, w * 0.8);
    const cy = rand(h * 0.15, h * 0.65);

    for (let i = 0; i < count; i++) {
      if (discoSparks.length >= 160) discoSparks.shift();
      const ang = rand(0, Math.PI * 2);
      const spd = rand(2.5, 9.5) * scale;
      const color = colors[Math.floor(Math.random() * colors.length)];

      discoSparks.push({
        x: cx,
        y: cy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: rand(2.2, 5.5) * scale,
        life: rand(24, 52),
        maxLife: 52,
        color,
        streak: Math.random() < 0.65
      });
    }
  }

  function drawStageSpotlights(l, w, h, scale, now, power, colors, beatPulse) {
    const spotCount = power >= 2 ? 6 : 4;
    const beamLen = Math.hypot(w, h) * 1.18;

    // Bar truss lampu di bagian atas
    l.save();
    l.fillStyle = "rgba(10, 12, 24, 0.72)";
    l.fillRect(0, 0, w, 10 * scale);
    l.restore();

    for (let i = 0; i < spotCount; i++) {
      const color = colors[(i + Math.floor(now * 0.8)) % colors.length];
      const topX = ((i + 0.5) / spotCount) * w;
      const topY = 8 * scale;

      // Sudut sapuan lampu sorot mengarah ke tengah panggung
      const aimCenter = Math.atan2(h * 0.62 - topY, w * 0.5 - topX);
      const sweep = Math.sin(now * 2.1 + i * 1.45) * 0.52;
      const angle = aimCenter * 0.55 + Math.PI * 0.22 + sweep;

      const spread = (0.16 + (power >= 2 ? 0.03 : 0)) * (0.92 + 0.08 * Math.sin(now * 6 + i));
      const leftAngle = angle - spread;
      const rightAngle = angle + spread;

      const lx = topX + Math.cos(leftAngle) * beamLen;
      const ly = topY + Math.sin(leftAngle) * beamLen;
      const rx = topX + Math.cos(rightAngle) * beamLen;
      const ry = topY + Math.sin(rightAngle) * beamLen;
      const cx = topX + Math.cos(angle) * beamLen;
      const cy = topY + Math.sin(angle) * beamLen;

      // 1. Kerucut cahaya sorot utama (volumetric beam)
      const coneGrad = l.createLinearGradient(topX, topY, cx, cy);
      coneGrad.addColorStop(0, "rgba(255, 255, 255, 0.92)");
      coneGrad.addColorStop(0.14, color);
      coneGrad.addColorStop(0.75, color);
      coneGrad.addColorStop(1, "rgba(0, 0, 0, 0)");

      l.save();
      l.globalCompositeOperation = "screen";
      l.globalAlpha = (0.24 + 0.1 * Math.sin(now * 4.5 + i)) * beatPulse;
      l.fillStyle = coneGrad;

      l.beginPath();
      l.moveTo(topX - 6 * scale, topY);
      l.lineTo(topX + 6 * scale, topY);
      l.lineTo(rx, ry);
      l.lineTo(lx, ly);
      l.closePath();
      l.fill();

      // 2. Inti sorotan lebih terang di tengah kerucut cahaya
      const coreSpread = spread * 0.42;
      const clx = topX + Math.cos(angle - coreSpread) * beamLen * 0.85;
      const cly = topY + Math.sin(angle - coreSpread) * beamLen * 0.85;
      const crx = topX + Math.cos(angle + coreSpread) * beamLen * 0.85;
      const cry = topY + Math.sin(angle + coreSpread) * beamLen * 0.85;

      l.globalAlpha = 0.18 * beatPulse;
      l.beginPath();
      l.moveTo(topX - 3 * scale, topY);
      l.lineTo(topX + 3 * scale, topY);
      l.lineTo(crx, cry);
      l.lineTo(clx, cly);
      l.closePath();
      l.fill();

      // 3. Lingkaran cahaya sorot di lantai / area bawah layar
      const tFloor = (h * 0.9 - topY) / Math.max(0.25, Math.sin(angle));
      const floorX = topX + Math.cos(angle) * tFloor;
      const floorY = h * 0.9;

      if (floorX > -80 * scale && floorX < w + 80 * scale) {
        const spotW = 68 * scale;
        const spotH = 18 * scale;

        l.save();
        l.translate(floorX, floorY);
        const floorGrad = l.createRadialGradient(0, 0, 2, 0, 0, spotW);
        floorGrad.addColorStop(0, "#ffffff");
        floorGrad.addColorStop(0.35, color);
        floorGrad.addColorStop(1, "rgba(0, 0, 0, 0)");

        l.scale(1, spotH / spotW);
        l.globalAlpha = 0.42 * beatPulse;
        l.fillStyle = floorGrad;
        l.beginPath();
        l.arc(0, 0, spotW, 0, Math.PI * 2);
        l.fill();
        l.restore();
      }

      // 4. Unit housing lampu sorot & lensa menyala di atas
      l.globalCompositeOperation = "source-over";
      l.globalAlpha = 0.95;
      l.translate(topX, topY);
      l.rotate(angle - Math.PI / 2);

      // Badan lampu sorot
      l.fillStyle = "#161b2e";
      l.strokeStyle = "rgba(255, 255, 255, 0.35)";
      l.lineWidth = 1.2 * scale;
      l.beginPath();
      l.roundRect(-8 * scale, -4 * scale, 16 * scale, 15 * scale, 3 * scale);
      l.fill();
      l.stroke();

      // Lensa lampu sorot bersinar
      l.shadowBlur = 18 * scale;
      l.shadowColor = color;
      l.fillStyle = "#ffffff";
      l.beginPath();
      l.ellipse(0, 11 * scale, 7 * scale, 3.2 * scale, 0, 0, Math.PI * 2);
      l.fill();

      l.restore();
    }
  }

  function drawDisco(active, power, now, w, h, scale, personCanvas) {
    discoIntensity += ((active ? 1 : 0) - discoIntensity) * 0.16;

    const I = discoIntensity;
    if (I < 0.02 && discoSparks.length === 0) return;

    if (active && Math.random() < 0.22 * power) {
      spawnDiscoBurst(w, h, scale, 12 * power);
    }

    const layer = document.createElement("canvas");
    layer.width = w;
    layer.height = h;
    const l = layer.getContext("2d");

    const bgGrad = l.createRadialGradient(
      w * 0.5,
      h * 0.45,
      w * 0.08,
      w * 0.5,
      h * 0.5,
      Math.hypot(w, h) * 0.72
    );
    bgGrad.addColorStop(0, "rgba(18, 6, 36, 0.12)");
    bgGrad.addColorStop(1, "rgba(4, 5, 16, 0.48)");
    l.fillStyle = bgGrad;
    l.fillRect(0, 0, w, h);

    const colors = [
      "#00f5ff",
      "#ff2a85",
      "#b537ff",
      "#ffe600",
      "#00ff9d",
      "#4d7cff"
    ];

    const beatPulse = 0.68 + 0.32 * Math.sin(now * 10);

    // 1. Lampu sorot panggung (Stage Spotlights)
    drawStageSpotlights(l, w, h, scale, now, power, colors, beatPulse);

    // 2. Cincin shockwave laser di tengah layar
    for (let rIdx = 0; rIdx < 2; rIdx++) {
      const prog = (now * 0.95 + rIdx * 0.5) % 1;
      const radius = (30 + prog * Math.min(w, h) * 0.58);
      const rColor = colors[(rIdx + Math.floor(now * 2)) % colors.length];

      l.save();
      l.globalCompositeOperation = "screen";
      l.globalAlpha = (1 - prog) * 0.45;
      l.strokeStyle = rColor;
      l.lineWidth = Math.max(1.5, (4 * (1 - prog)) * scale);
      l.shadowBlur = 18 * scale;
      l.shadowColor = rColor;
      l.beginPath();
      l.arc(w * 0.5, h * 0.5, radius, 0, Math.PI * 2);
      l.stroke();
      l.restore();
    }

    // 3. Sinar laser tajam + titik pantul (lens flare)
    const emitters = [
      [0.0, 0.0],
      [0.5, 0.0],
      [1.0, 0.0],
      [0.0, 1.0],
      [1.0, 1.0]
    ];

    if (power >= 2) {
      emitters.push(
        [0.25, 0.0],
        [0.75, 0.0],
        [0.0, 0.5],
        [1.0, 0.5]
      );
    }

    const rayLen = 1.9 * Math.hypot(w, h);

    emitters.forEach(([ex, ey], ei) => {
      const ox = ex * w;
      const oy = ey * h;
      const baseAngle = Math.atan2(h * 0.5 - oy, w * 0.5 - ox);
      const raysPerEmitter = power >= 2 ? 4 : 3;

      for (let k = 0; k < raysPerEmitter; k++) {
        const color = colors[(ei * 2 + k) % colors.length];
        const osc = Math.sin(now * 3.1 + ei * 1.4 + k * 0.9);
        const angle = baseAngle + osc * 0.58 + (k - 1) * 0.08;

        const tx = ox + Math.cos(angle) * rayLen;
        const ty = oy + Math.sin(angle) * rayLen;

        l.save();
        l.globalCompositeOperation = "screen";

        l.beginPath();
        l.moveTo(ox, oy);
        l.lineTo(tx, ty);
        l.strokeStyle = color;
        l.globalAlpha = 0.55;
        l.lineWidth = (k === 0 ? 4.2 : 2.1) * scale;
        l.shadowBlur = 24 * scale;
        l.shadowColor = color;
        l.stroke();

        l.beginPath();
        l.moveTo(ox, oy);
        l.lineTo(tx, ty);
        l.strokeStyle = "#ffffff";
        l.globalAlpha = 0.88;
        l.lineWidth = Math.max(0.8, 1.1 * scale);
        l.shadowBlur = 8 * scale;
        l.stroke();

        const fx = w * 0.5 + Math.cos(angle + Math.PI) * (95 + 65 * Math.cos(now * 2 + k)) * scale;
        const fy = h * 0.5 + Math.sin(angle + Math.PI) * (75 + 55 * Math.sin(now * 2 + ei)) * scale;

        l.globalAlpha = 0.7 * beatPulse;
        l.fillStyle = color;
        l.beginPath();
        l.arc(fx, fy, (3.2 + 1.5 * Math.sin(now * 8 + k)) * scale, 0, Math.PI * 2);
        l.fill();

        l.restore();
      }
    });

    // 4. Laser scanning menyilang
    for (let i = 0; i < 3; i++) {
      const scanY = h * (0.2 + i * 0.3) + Math.sin(now * 3.6 + i * 2) * h * 0.12;
      const color = colors[(i + 1) % colors.length];

      l.save();
      l.globalCompositeOperation = "screen";
      l.globalAlpha = 0.45 * beatPulse;
      l.strokeStyle = color;
      l.lineWidth = 1.6 * scale;
      l.shadowBlur = 16 * scale;
      l.shadowColor = color;

      l.beginPath();
      l.moveTo(0, scanY);
      l.lineTo(w, h - scanY);
      l.stroke();
      l.restore();
    }

    // 5. Partikel percikan laser (discoSparks)
    for (let i = discoSparks.length - 1; i >= 0; i--) {
      const s = discoSparks[i];
      s.x += s.vx;
      s.y += s.vy;
      s.vx *= 0.965;
      s.vy = s.vy * 0.965 + 0.06 * scale;
      s.life--;

      if (s.life <= 0) {
        discoSparks.splice(i, 1);
        continue;
      }

      const alpha = Math.max(0, s.life / s.maxLife);

      l.save();
      l.globalCompositeOperation = "screen";
      l.globalAlpha = alpha;
      l.strokeStyle = s.color;
      l.fillStyle = s.color;
      l.shadowBlur = 12 * scale;
      l.shadowColor = s.color;

      if (s.streak) {
        l.lineWidth = Math.max(1.2, s.size * 0.65);
        l.beginPath();
        l.moveTo(s.x, s.y);
        l.lineTo(s.x - s.vx * 2.4, s.y - s.vy * 2.4);
        l.stroke();
      } else {
        l.beginPath();
        l.arc(s.x, s.y, s.size * alpha, 0, Math.PI * 2);
        l.fill();
      }
      l.restore();
    }

    // 6. Partikel cahaya melayang latar
    for (let i = 0; i < 42; i++) {
      const px = (
        (i * 79 + now * 55 * (i % 2 ? 1 : -1)) %
        (w + 30) + w + 30
      ) % (w + 30);

      const py = (
        (i * 53 + Math.sin(now * 2.5 + i) * 32) %
        (h + 20) + h + 20
      ) % (h + 20);

      const color = colors[i % colors.length];

      l.save();
      l.globalCompositeOperation = "screen";
      l.globalAlpha = 0.4 + 0.5 * (0.5 + 0.5 * Math.sin(now * 7 + i));
      l.fillStyle = color;
      l.shadowBlur = 12 * scale;
      l.shadowColor = color;

      l.beginPath();
      l.arc(px, py, (1.4 + (i % 3) * 0.8) * scale, 0, Math.PI * 2);
      l.fill();
      l.restore();
    }

    // Tampilkan subjek orang di depan sorotan latar, lalu beri rim-light sorot lembut di atasnya
    if (personCanvas) {
      l.drawImage(personCanvas, 0, 0, w, h);

      // Efek cahaya sorot lembut yang mengenai tubuh di panggung
      l.save();
      l.globalCompositeOperation = "screen";
      l.globalAlpha = 0.14 * beatPulse;
      const rimGrad = l.createRadialGradient(
        w * 0.5,
        h * 0.35,
        20 * scale,
        w * 0.5,
        h * 0.55,
        w * 0.55
      );
      rimGrad.addColorStop(0, colors[Math.floor(now * 2) % colors.length]);
      rimGrad.addColorStop(1, "rgba(0,0,0,0)");
      l.fillStyle = rimGrad;
      l.fillRect(0, 0, w, h);
      l.restore();
    }

    ctx.save();
    ctx.globalAlpha = I;
    ctx.drawImage(layer, 0, 0);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = I * (0.05 + 0.03 * Math.sin(now * 11));
    ctx.fillStyle = hsv(now * 120);
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // ==========================================
  // EFEK AURA METAL / ROCK (DI BELAKANG TANGAN)
  // ==========================================

  const AURA_HOLD = 0.15;
  const auraCanvas = document.createElement("canvas");
  const auraCtx = auraCanvas.getContext("2d");

  let auraHands = [];
  let auraSeen = 0;
  let auraIntensity = 0;

  function resetMetalAura() {
    auraHands = [];
    auraSeen = 0;
    auraIntensity = 0;
  }

  // metalHands: hanya tangan yang saat ini membentuk Metal Sign
  function updateMetalAura(metalHands, otherGesture, now) {
    if (metalHands.length) {
      auraHands = metalHands;
      auraSeen = now;
      auraIntensity += (1 - auraIntensity) * 0.3;
    } else if (otherGesture || now - auraSeen > AURA_HOLD) {
      resetMetalAura();
    }
  }

  function palmGeometry(lm, w, h) {
    const pts = lm.map(p => ({ x: p.x * w, y: p.y * h }));
    const ids = [0, 5, 9, 13, 17];

    return {
      pts,
      x: ids.reduce((sum, i) => sum + pts[i].x, 0) / ids.length,
      y: ids.reduce((sum, i) => sum + pts[i].y, 0) / ids.length,
      size: Math.max(dist(pts[0], pts[9]), dist(pts[5], pts[17]) * 1.3, 20)
    };
  }

  // Melubangi aura mengikuti bentuk tangan, sehingga aura tampak di belakangnya
  function cutOutHand(l, lm, w, h) {
    const { pts, size } = palmGeometry(lm, w, h);

    const trace = (ids, close = false) => {
      l.beginPath();
      ids.forEach((id, i) =>
        i ? l.lineTo(pts[id].x, pts[id].y) : l.moveTo(pts[id].x, pts[id].y)
      );
      if (close) l.closePath();
    };

    const fingers = [
      [1, 2, 3, 4],
      [5, 6, 7, 8],
      [9, 10, 11, 12],
      [13, 14, 15, 16],
      [17, 18, 19, 20]
    ];

    l.save();
    l.globalCompositeOperation = "destination-out";
    l.lineCap = "round";
    l.lineJoin = "round";
    l.fillStyle = "#000";
    l.strokeStyle = "#000";

    // Dua lapis: tepi luar lembut, lalu bagian dalam penuh
    [[0.14, 0.45], [0, 1]].forEach(([extra, alpha]) => {
      l.globalAlpha = alpha;

      trace([0, 1, 2, 5, 9, 13, 17], true);
      l.lineWidth = size * (0.34 + extra);
      l.stroke();
      l.fill();

      fingers.forEach((ids, i) => {
        trace(ids);
        l.lineWidth = size * ((i === 0 ? 0.34 : 0.26) + extra);
        l.stroke();
      });

      // Pergelangan tangan
      l.beginPath();
      l.moveTo(pts[0].x, pts[0].y);
      l.lineTo(
        pts[0].x + (pts[0].x - pts[9].x) * 0.7,
        pts[0].y + (pts[0].y - pts[9].y) * 0.7
      );
      l.lineWidth = size * (0.62 + extra);
      l.stroke();
    });

    l.restore();
  }

  function drawMetalAura(allHands, now, w, h, scale) {
    if (!auraHands.length || auraIntensity < 0.02) return;

    if (auraCanvas.width !== w || auraCanvas.height !== h) {
      auraCanvas.width = w;
      auraCanvas.height = h;
    }

    const l = auraCtx;
    l.clearRect(0, 0, w, h);

    const ringColors = ["#00f5ff", "#b537ff", "#ff2a85"];

    auraHands.forEach(lm => {
      const { x, y, size } = palmGeometry(lm, w, h);
      const pulse = 1 + 0.1 * Math.sin(now * 8);
      const radius = size * 2.1 * pulse;

      l.save();

      // 1. Cahaya radial di belakang telapak
      const glow = l.createRadialGradient(x, y, size * 0.2, x, y, radius);
      glow.addColorStop(0, "rgba(255, 255, 255, 0.95)");
      glow.addColorStop(0.22, "rgba(0, 245, 255, 0.88)");
      glow.addColorStop(0.5, "rgba(181, 55, 255, 0.68)");
      glow.addColorStop(0.75, "rgba(255, 42, 133, 0.42)");
      glow.addColorStop(1, "rgba(255, 42, 133, 0)");

      l.fillStyle = glow;
      l.beginPath();
      l.arc(x, y, radius, 0, Math.PI * 2);
      l.fill();

      // 2. Lingkaran energi yang berdenyut dan melebar
      for (let i = 0; i < 3; i++) {
        const wave = (now * 0.9 + i / 3) % 1;

        l.globalAlpha = 1 - wave;
        l.strokeStyle = ringColors[i];
        l.shadowColor = ringColors[i];
        l.shadowBlur = 20 * scale;
        l.lineWidth = Math.max(1.5, (7 - 5 * wave) * scale);
        l.beginPath();
        l.arc(x, y, size * (1 + 1.7 * wave), 0, Math.PI * 2);
        l.stroke();
      }

      l.restore();
    });

    // Semua tangan dikecualikan agar aura tidak menutupi tangan mana pun
    allHands.forEach(lm => cutOutHand(l, lm, w, h));

    ctx.save();
    ctx.globalAlpha = auraIntensity;
    ctx.drawImage(auraCanvas, 0, 0);
    ctx.restore();
  }

  // ==========================================
  // TAMPILAN LANDMARK TANGAN
  // ==========================================

  function drawSkeleton(landmarks) {
    if (!window.drawConnectors || !window.HAND_CONNECTIONS) return;

    window.drawConnectors(
      ctx,
      landmarks,
      window.HAND_CONNECTIONS,
      {
        color: "rgba(160,190,255,.75)",
        lineWidth: 2
      }
    );

    window.drawLandmarks(
      ctx,
      landmarks,
      {
        color: "#fff",
        lineWidth: 1,
        radius: 2
      }
    );
  }

  // ==========================================
  // HASIL DETEKSI MEDIAPIPE
  // ==========================================

  function processResults(results) {
    state.lastHands = results.multiHandLandmarks || [];
    state.lastHanded = results.multiHandedness || [];
  }

  function processSegmentation(results) {
    state.lastMask = results.segmentationMask || null;
  }

  // ==========================================
  // MEMUAT MODEL
  // ==========================================

  async function initModels() {
    if (!window.Hands) {
      throw new Error(
        "Library MediaPipe Hands gagal dimuat. Periksa koneksi internet."
      );
    }

    if (!handsDetector) {
      handsDetector = new Hands({
        locateFile: file =>
          `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
      });

      handsDetector.setOptions({
        maxNumHands: 2,
        modelComplexity: 1,
        minDetectionConfidence: 0.5,
        minTrackingConfidence: 0.5
      });

      handsDetector.onResults(processResults);
    }

    if (window.SelfieSegmentation && !segmenter) {
      try {
        segmenter = new SelfieSegmentation({
          locateFile: file =>
            `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/${file}`
        });

        segmenter.setOptions({
          modelSelection: 1
        });

        segmenter.onResults(processSegmentation);
      } catch (e) {
        console.warn("SelfieSegmentation tidak aktif:", e);
        segmenter = null;
      }
    }
  }

  // ==========================================
  // PROSES KAMERA DAN GESTURE
  // ==========================================

  async function tick(currentSession) {
    if (!state.running || currentSession !== state.sessionId) {
      state.processing = false;
      return;
    }

    if (state.processing) {
      raf = requestAnimationFrame(() => tick(currentSession));
      return;
    }

    state.processing = true;

    try {
      const vw = video.videoWidth;
      const vh = video.videoHeight;

      if (!vw || !vh) {
        state.processing = false;
        if (state.running && currentSession === state.sessionId) {
          raf = requestAnimationFrame(() => tick(currentSession));
        }
        return;
      }

      if (canvas.width !== vw || canvas.height !== vh) {
        canvas.width = vw;
        canvas.height = vh;
      }

      if (handsDetector) {
        try {
          await handsDetector.send({ image: video });
        } catch (e) {
          console.warn("handsDetector.send terlewat:", e);
        }
      }

      state.frame++;

      if (segmenter && state.frame % 4 === 0) {
        try {
          await segmenter.send({ image: video });
        } catch (e) {}
      }

      if (!state.running || currentSession !== state.sessionId) {
        state.processing = false;
        return;
      }

      const w = canvas.width;
      const h = canvas.height;
      const scale = w / 640;
      const now = performance.now() / 1000;
      const isFlipped = state.front;

      ctx.save();
      if (isFlipped) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, 0, 0, w, h);
      ctx.restore();

      const hands = state.lastHands || [];

      const counts = {
        rain: 0,
        heart: 0,
        disco: 0
      };

      const heartPts = [];
      const bigPts = [];

      const normalizedHands = hands.map(hand =>
        hand.map(p => ({
          x: isFlipped ? 1 - p.x : p.x,
          y: p.y,
          z: p.z
        }))
      );

      const center = twoHandHeart(normalizedHands);

      const metalHands = [];
      const handOverlays = [];

      normalizedHands.forEach((lm, i) => {
        const up = fingersUp(lm);
        let gesture = "";

        if (center) {
          counts.heart++;
          gesture = "Love 2 tangan";
        } else if (fingerHeart(lm, up)) {
          counts.heart++;

          const px = (lm[4].x + lm[8].x) / 2 * w;
          const py = (lm[4].y + lm[8].y) / 2 * h;

          heartPts.push({
            x: px,
            y: py,
            count: 3
          });

          bigPts.push({
            x: px,
            y: py
          });

          gesture = "Love";
        } else if (thumbDown(lm, up)) {
          counts.rain++;
          gesture = "Jempol bawah";
        } else if (rock(lm, up)) {
          counts.disco++;
          metalHands.push(lm);
          gesture = "Metal";
        }

        const x = lm[0].x * w;
        const y = lm[0].y * h;
        const rawLabel = state.lastHanded?.[i]?.label;
        const handLabel = isFlipped
          ? (rawLabel === "Left" ? "Kanan" : "Kiri")
          : (rawLabel === "Left" ? "Kiri" : "Kanan");

        // Teks dan landmark digambar nanti agar bisa berada di depan efek
        handOverlays.push(() => {
          ctx.save();
          ctx.fillStyle = "#75f0c4";
          ctx.font = `600 ${Math.max(12, 14 * scale)}px DM Sans`;
          ctx.fillText(
            `${handLabel}: ${up.filter(Boolean).length} jari${gesture ? " | " + gesture : ""}`,
            x - 60 * scale,
            y + 40 * scale
          );
          ctx.restore();

          drawSkeleton(lm);
        });
      });

      if (center) {
        const p = {
          x: center.x * w,
          y: center.y * h
        };

        heartPts.push({
          ...p,
          count: 9,
          celebration: true
        });

        bigPts.push({
          ...p,
          grand: true
        });
      }

      // ========================================
      // LATCH MODE METAL / ROCK
      // ========================================

      if (counts.disco > 0 && now >= state.discoLockCooldownUntil) {
        if (!state.discoLocked) {
          state.discoLocked = true;
          state.discoLockCooldownUntil = now + 1.0;
          state.power.disco = Math.max(state.power.disco, Math.min(2, counts.disco));
          spawnDiscoBurst(w, h, scale, 36);
        } else {
          state.discoLocked = false;
          state.discoLockCooldownUntil = now + 1.0;
        }
      }

      if (state.discoLocked) {
        state.power.disco = Math.max(state.power.disco, counts.disco || 1);
      }

      // ========================================
      // PEMUTARAN MUSIK OTOMATIS
      // ========================================

      const gestureActive =
        counts.rain > 0 ||
        counts.heart > 0 ||
        counts.disco > 0;

      if (gestureActive && !gestureWasActive) {
        playMusicOnGesture();
      }

      gestureWasActive = gestureActive;

      // ========================================
      // UPDATE STATUS GESTURE
      // ========================================

      Object.keys(counts).forEach(k => {
        if (counts[k] > 0) {
          state.lastSeen[k] = now;
          state.power[k] = Math.min(2, counts[k]);
        }
      });

      const rainActive = now - state.lastSeen.rain < HOLD_TIME;
      const discoActive =
        state.discoLocked || (now - state.lastSeen.disco < HOLD_TIME);

      updateMetalAura(
        metalHands,
        counts.rain > 0 || counts.heart > 0,
        now
      );

      // Saat disko/aura tampil, landmark digambar setelah efek tersebut.
      // Selain itu, urutan gambarnya sama seperti sebelumnya.
      const overlayOnTop =
        discoActive || discoIntensity > 0.02 || auraHands.length > 0;

      if (!overlayOnTop) handOverlays.forEach(draw => draw());

      drawRain(
        rainActive,
        state.power.rain,
        now,
        w,
        h,
        scale
      );

      // ========================================
      // SEGMENTASI ORANG
      // ========================================

      let personCanvas = null;

      if (state.lastMask) {
        const maskCanvas = document.createElement("canvas");
        maskCanvas.width = w;
        maskCanvas.height = h;
        const mctx = maskCanvas.getContext("2d");

        if (isFlipped) {
          mctx.translate(w, 0);
          mctx.scale(-1, 1);
        }
        mctx.drawImage(state.lastMask, 0, 0, w, h);

        personCanvas = document.createElement("canvas");
        personCanvas.width = w;
        personCanvas.height = h;
        const pctx = personCanvas.getContext("2d");

        pctx.save();
        if (isFlipped) {
          pctx.translate(w, 0);
          pctx.scale(-1, 1);
        }
        pctx.drawImage(video, 0, 0, w, h);
        pctx.restore();

        pctx.globalCompositeOperation = "destination-in";
        pctx.drawImage(maskCanvas, 0, 0, w, h);
        pctx.globalCompositeOperation = "source-over";
      }

      drawDisco(
        discoActive,
        state.power.disco,
        now,
        w,
        h,
        scale,
        personCanvas
      );

      // ========================================
      // AURA METAL, LALU LANDMARK DI DEPANNYA
      // ========================================

      drawMetalAura(normalizedHands, now, w, h, scale);

      if (overlayOnTop) handOverlays.forEach(draw => draw());

      // ========================================
      // PARTIKEL HATI
      // ========================================

      if (
        state.frame % HEART_SPAWN_EVERY === 0 &&
        hearts.length < HEART_MAX_PARTICLES
      ) {
        heartPts.forEach(p => {
          spawnHearts(
            p.x,
            p.y,
            p.count,
            scale,
            !!p.celebration
          );
        });
      }

      drawHearts(bigPts, scale, now);

      // ========================================
      // PETUNJUK GESTURE & STATUS METAL LOCK
      // ========================================

      ctx.save();
      ctx.fillStyle = "rgba(5,9,17,.55)";
      ctx.fillRect(
        8,
        h - 35,
        Math.min(w - 16, Math.max(280, w - 16)),
        27
      );

      ctx.fillStyle = "#fff";
      ctx.font = `${Math.max(10, 12 * scale)}px DM Sans`;
      ctx.fillText(
        "Jempol bawah = Hujan + Petir | Love = Partikel hati | Metal = Sorot & Laser",
        16,
        h - 17
      );

      if (state.discoLocked) {
        ctx.fillStyle = "#ff4db8";
        ctx.font = `700 ${Math.max(11, 13 * scale)}px DM Sans`;
        ctx.textAlign = "right";
        ctx.fillText(
          "METAL SOROT & LASER: AKTIF",
          w - 16,
          32 * scale
        );
      }
      ctx.restore();

      // ========================================
      // FPS
      // ========================================

      state.fpsCount++;
      const t = performance.now();

      if (t - state.lastFps >= 1000) {
        fpsLabel.textContent = `${state.fpsCount} FPS`;
        state.fpsCount = 0;
        state.lastFps = t;
      }
    } catch (err) {
      console.error(err);
      statusText.textContent = "Pemrosesan kamera mengalami kendala.";
    } finally {
      state.processing = false;
      if (state.running && currentSession === state.sessionId) {
        raf = requestAnimationFrame(() => tick(currentSession));
      }
    }
  }

  // ==========================================
  // MULAI KAMERA
  // ==========================================

  async function startCamera() {
    if (state.starting || state.running) return;
    state.starting = true;
    startBtn.disabled = true;

    const currentSession = ++state.sessionId;
    statusText.textContent = "Memuat model deteksi tangan…";

    try {
      await initModels();

      if (currentSession !== state.sessionId) return;

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error(
          "Kamera tidak didukung di konteks ini. Gunakan localhost atau HTTPS."
        );
      }

      state.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: state.front ? "user" : "environment",
          width: { ideal: 640 },
          height: { ideal: 480 }
        },
        audio: false
      });

      if (currentSession !== state.sessionId) {
        state.stream.getTracks().forEach(t => t.stop());
        state.stream = null;
        return;
      }

      video.srcObject = state.stream;
      await video.play();

      if (currentSession !== state.sessionId) return;

      state.running = true;
      state.processing = false;
      placeholder.hidden = true;
placeholder.style.display = "none";

      statusPill.classList.add("on");
      statusPill.querySelector("span").textContent = "LIVE";
      statusText.textContent = "Kamera aktif — tunjukkan gerakan tangan";

      stopBtn.disabled = false;
      flipBtn.disabled = false;

      raf = requestAnimationFrame(() => tick(currentSession));
    } catch (err) {
      console.error(err);

      if (currentSession === state.sessionId) {
        statusText.textContent =
          err.name === "NotAllowedError"
            ? "Izin kamera ditolak. Izinkan akses kamera di browser."
            : err.name === "NotFoundError"
              ? "Perangkat kamera tidak ditemukan."
              : (err.message || "Tidak dapat memulai kamera.");

        startBtn.disabled = false;
        stopBtn.disabled = true;
        flipBtn.disabled = true;
      }
    } finally {
      if (currentSession === state.sessionId) {
        state.starting = false;
      }
    }
  }

  // ==========================================
  // HENTIKAN KAMERA
  // ==========================================

  function stopCamera() {
    state.sessionId++;
    state.running = false;
    state.starting = false;
    state.processing = false;

    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }

    if (state.stream) {
      state.stream.getTracks().forEach(t => t.stop());
    }

    state.stream = null;
    video.srcObject = null;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    placeholder.hidden = false;
placeholder.style.display = "flex";
    statusPill.classList.remove("on");
    statusPill.querySelector("span").textContent = "OFFLINE";
    statusText.textContent = "Kamera dihentikan";

    startBtn.disabled = false;
    stopBtn.disabled = true;
    flipBtn.disabled = true;

    hearts.length = 0;
    drops.length = 0;
    discoSparks.length = 0;

    state.lastHands = [];
    state.lastMask = null;
    state.lastHanded = [];
    state.discoLocked = false;
    state.discoLockCooldownUntil = 0;

    state.lastSeen = {
      rain: 0,
      heart: 0,
      disco: 0
    };

    gestureWasActive = false;
    rainIntensity = 0;
    discoIntensity = 0;
    wasRain = false;
    resetMetalAura();
  }

  // ==========================================
  // GANTI KAMERA
  // ==========================================

  flipBtn.addEventListener("click", async () => {
    const wasRunning = state.running;

    stopCamera();
    state.front = !state.front;

    if (wasRunning) {
      await startCamera();
    }
  });

  // ==========================================
  // EVENT TOMBOL
  // ==========================================

  startBtn.addEventListener("click", startCamera);
  stopBtn.addEventListener("click", stopCamera);

  window.addEventListener("beforeunload", () => {
    stopCamera();
    backgroundMusic.pause();
  });
})();
