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

  let musicEndedAt = 0;

  backgroundMusic.addEventListener("ended", () => {
    musicEndedAt = performance.now() / 1000;
    musicIsPlaying = false;
  });

  // ==========================================
  // LIRIK (dibaca dari assets/lyrics.lrc)
  // ==========================================

  let lyrics = [];

  // Lama baris terakhir tampil (detik)
  const FINAL_LINE_HOLD = 7;

  // Tombol aktif / nonaktif lirik (pilihan disimpan di browser)
  const lyricsOnBtn = document.getElementById("lyricsOn");
  const lyricsOffBtn = document.getElementById("lyricsOff");
  let lyricsEnabled = true;

  try {
    lyricsEnabled = localStorage.getItem("lyricsEnabled") !== "off";
  } catch (e) {}

  function setLyricsEnabled(enabled) {
    lyricsEnabled = enabled;

    [[lyricsOnBtn, enabled], [lyricsOffBtn, !enabled]].forEach(([btn, on]) => {
      if (!btn) return;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-pressed", String(on));
    });

    try {
      localStorage.setItem("lyricsEnabled", enabled ? "on" : "off");
    } catch (e) {}
  }

  lyricsOnBtn?.addEventListener("click", () => setLyricsEnabled(true));
  lyricsOffBtn?.addEventListener("click", () => setLyricsEnabled(false));
  setLyricsEnabled(lyricsEnabled);

  // Format tiap baris: [menit:detik] teks
  function parseLrc(text) {
    const result = [];

    text.split(/\r?\n/).forEach(row => {
      const tags = [...row.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
      const words = row.replace(/\[[^\]]*\]/g, "").trim();

      tags.forEach(tag => {
        result.push({
          time: Number(tag[1]) * 60 + Number(tag[2]),
          text: words
        });
      });
    });

    return result.sort((a, b) => a.time - b.time);
  }

  fetch("./assets/lyrics.lrc", { cache: "no-cache" })
    .then(res => (res.ok ? res.text() : ""))
    .then(text => {
      lyrics = parseLrc(text);
    })
    .catch(error => console.warn("Lirik tidak dapat dimuat:", error));

  // ==========================================
  // PENGATURAN DETEKSI
  // ==========================================

  const TIPS = [4, 8, 12, 16, 20];
  const PIPS = [2, 6, 10, 14, 18];

  const HOLD_TIME = 0.10;
  const METAL_RELEASE_TIME = 0.35;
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
    metalHeld: false,
    metalLastSeen: 0,
    frame: 0,
    lastFps: performance.now(),
    fpsCount: 0,
    front: true
  };

  const hearts = [];
  const shards = [];

  // Urutan hati dua tangan (detik)
  const HEART_BREAK_AT = 1.8;   // lama hati tampil normal
  const HEART_CRACK_TIME = 0.6; // lama retakan menjalar
  const HEART_KEEP_TIME = 0.6;  // toleransi jika deteksi putus sesaat

  const twoHeart = { start: 0, lastSeen: 0, x: 0, y: 0, active: false, split: false };

  function resetTwoHeart() {
    twoHeart.active = false;
    twoHeart.split = false;
    shards.length = 0;
  }
  const drops = [];
  const splashes = [];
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
  // HATI RETAK DAN PATAH
  // ==========================================

  // Garis retakan dari lekukan atas ke ujung bawah (satuan: ukuran hati)
  const CRACK = [
    [0, -0.31], [-0.17, -0.02], [0.13, 0.22],
    [-0.14, 0.48], [0.1, 0.76], [0, 1.07]
  ];

  function traceCrack(size, progress) {
    const reach = progress * (CRACK.length - 1);

    ctx.beginPath();
    ctx.moveTo(CRACK[0][0] * size, CRACK[0][1] * size);

    for (let i = 1; i < CRACK.length; i++) {
      const part = Math.min(1, reach - (i - 1));
      if (part <= 0) break;

      const [ax, ay] = CRACK[i - 1];
      const [bx, by] = CRACK[i];
      ctx.lineTo((ax + (bx - ax) * part) * size, (ay + (by - ay) * part) * size);
    }
  }

  function strokeCrack(size, progress) {
    ctx.lineJoin = "miter";
    traceCrack(size, progress);
    ctx.strokeStyle = "#2b0007";
    ctx.lineWidth = size * 0.09;
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 220, 225, 0.9)";
    ctx.lineWidth = size * 0.022;
    ctx.stroke();
  }

  // side: -1 belahan kiri, 1 belahan kanan
  function drawHeartHalf(x, y, size, side, open) {
    const bottom = 1.07 * size;

    ctx.save();
    ctx.translate(x + side * open * size * 0.12, y + bottom + open * size * 0.12);
    ctx.rotate(side * open * 0.32);
    ctx.translate(0, -bottom);

    ctx.beginPath();
    ctx.moveTo(0, -2 * size);
    CRACK.forEach(([cx, cy]) => ctx.lineTo(cx * size, cy * size));
    ctx.lineTo(0, 2 * size);
    ctx.lineTo(side * 2 * size, 2 * size);
    ctx.lineTo(side * 2 * size, -2 * size);
    ctx.closePath();
    ctx.clip();

    drawHeart(0, 0, size, ["#ff3b4e", "#9c0014"], true);
    strokeCrack(size, 1);

    ctx.restore();
  }

  function spawnShards(x, y, scale) {
    for (let i = 0; i < 34; i++) {
      const angle = rand(0, Math.PI * 2);
      const speed = rand(2, 8) * scale;

      shards.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 2 * scale,
        size: rand(4, 11) * scale,
        rotation: rand(0, Math.PI * 2),
        spin: rand(-0.25, 0.25),
        life: 1
      });
    }
  }

  function drawBreakingHeart(p, cy, scale, now) {
    const size = 56 * scale;
    const crack = (p.age - HEART_BREAK_AT) / HEART_CRACK_TIME;

    if (crack < 1) {
      // Retakan menjalar, hati bergetar dan memerah
      const shake = 4 * scale * crack;
      const x = p.x + rand(-shake, shake);
      const y = cy + rand(-shake, shake);

      drawHeart(x, y, size, ["#ff85c0", "#ff1e7a"], true);
      ctx.save();
      ctx.globalAlpha = Math.min(1, crack * 1.6);
      drawHeart(x, y, size, ["#ff3b4e", "#9c0014"], true);
      ctx.globalAlpha = 1;
      ctx.translate(x, y);
      strokeCrack(size, crack);
      ctx.restore();
      return;
    }

    const since = p.age - HEART_BREAK_AT - HEART_CRACK_TIME;

    if (!twoHeart.split) {
      twoHeart.split = true;
      hearts.length = 0;
      spawnShards(p.x, cy + 10 * scale, scale);
    }

    // Terbelah cepat, lalu tetap patah
    const open = 1 - Math.pow(1 - Math.min(1, since / 0.45), 3);

    drawHeartHalf(p.x, cy, size, -1, open);
    drawHeartHalf(p.x, cy, size, 1, open);

    // Gelombang merah saat patah
    if (since < 0.6) {
      ctx.save();
      ctx.globalAlpha = 1 - since / 0.6;
      ctx.strokeStyle = "#ff2038";
      ctx.lineWidth = 4 * scale;
      ctx.beginPath();
      ctx.arc(p.x, cy + 10 * scale, (40 + since * 220) * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawShards(scale) {
    for (let i = shards.length - 1; i >= 0; i--) {
      const p = shards[i];

      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.3 * scale;
      p.rotation += p.spin;
      p.life -= 0.018;

      if (p.life <= 0) {
        shards.splice(i, 1);
        continue;
      }

      ctx.save();
      ctx.globalAlpha = p.life;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.fillStyle = i % 3 ? "#e0102a" : "#ff6675";
      ctx.beginPath();
      ctx.moveTo(0, -p.size);
      ctx.lineTo(p.size * 0.7, p.size * 0.5);
      ctx.lineTo(-p.size * 0.5, p.size * 0.35);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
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

      if (p.grand && p.age >= HEART_BREAK_AT) {
        drawBreakingHeart(p, cy, scale, now);
      } else if (p.grand) {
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

  // Tiga lapis hujan: jauh (tipis, lambat) sampai dekat (tebal, cepat)
  const RAIN_LAYERS = [
    { speed: 17, len: 18, width: 1, color: "rgba(130,170,220,.45)" },
    { speed: 26, len: 32, width: 1.7, color: "rgba(165,205,250,.7)" },
    { speed: 38, len: 55, width: 3, color: "rgba(220,240,255,.85)" }
  ];
  const MAX_DROPS = 480;
  const MAX_SPLASHES = 90;

  function drawStormSky(w, h, scale, now, I) {
    // Langit menggelap
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, `rgba(4,8,22,${0.82 * I})`);
    sky.addColorStop(0.45, `rgba(18,34,68,${0.48 * I})`);
    sky.addColorStop(1, `rgba(6,14,32,${0.62 * I})`);
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Awan badai yang bergerak di bagian atas
    for (let i = 0; i < 9; i++) {
      const r = (90 + (i % 3) * 35) * scale;
      const span = w + r * 2;
      const x = ((i * 137 * scale + now * (14 + (i % 3) * 9) * scale) % span) - r;
      const y = (12 + (i % 4) * 14) * scale;
      const cloud = ctx.createRadialGradient(x, y, 0, x, y, r);
      cloud.addColorStop(0, `rgba(28,36,58,${0.85 * I})`);
      cloud.addColorStop(0.6, `rgba(20,27,46,${0.5 * I})`);
      cloud.addColorStop(1, "rgba(20,27,46,0)");
      ctx.fillStyle = cloud;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
  }

  function drawBolt(paths, scale, alpha) {
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalCompositeOperation = "screen";
    ctx.shadowColor = "#7fb8ff";

    // Pendar luar, badan petir, lalu inti putih
    [
      [16, "rgba(90,140,255,.3)", 30],
      [6, "rgba(165,205,255,.85)", 16],
      [2.4, "#ffffff", 0]
    ].forEach(([width, color, blur]) => {
      ctx.strokeStyle = color;
      ctx.shadowBlur = blur * scale;

      paths.forEach((path, j) => {
        ctx.globalAlpha = alpha * (j ? 0.7 : 1);
        ctx.lineWidth = width * scale * (j ? 0.5 : 1);
        ctx.beginPath();
        path.forEach((p, i) =>
          i ? ctx.lineTo(...p) : ctx.moveTo(...p)
        );
        ctx.stroke();
      });
    });

    ctx.restore();
  }

  function drawRain(active, power, now, w, h, scale) {
    rainIntensity += ((active ? 1 : 0) - rainIntensity) * 0.12;

    const wind = (5 + 2 * Math.sin(now * 0.9)) * scale;

    if (active) {
      if (!wasRain) nextBolt = now + 0.25;

      for (let i = 0; i < 14 * power && drops.length < MAX_DROPS; i++) {
        const r = Math.random();

        drops.push({
          x: rand(0, w * 1.35),
          y: rand(-h * 0.25, 0),
          layer: r < 0.5 ? 0 : r < 0.85 ? 1 : 2,
          floor: rand(h * 0.82, h)
        });
      }

      if (now >= nextBolt) {
        bolt = makeBolt(w, h);
        boltTime = now;
        nextBolt = now + rand(0.9, 2.2) / power;
      }
    }

    wasRain = active;

    if (rainIntensity > 0.02) {
      drawStormSky(w, h, scale, now, rainIntensity);
    }

    const age = now - boltTime;
    const striking = bolt && age < 0.45;

    // Petir menyambar di belakang tirai hujan, berkedip dua kali
    if (striking && (age < 0.12 || (age > 0.17 && age < 0.3))) {
      drawBolt(bolt, scale, Math.max(0, 1 - age / 0.45));
    }

    // Tetesan digambar per lapisan agar tetap ringan
    ctx.save();
    ctx.lineCap = "round";

    RAIN_LAYERS.forEach((layer, index) => {
      ctx.strokeStyle = layer.color;
      ctx.lineWidth = Math.max(0.7, layer.width * scale);
      ctx.beginPath();

      for (const d of drops) {
        if (d.layer !== index) continue;

        const speed = layer.speed * scale;
        const slant = (wind / speed) * layer.len * scale;

        ctx.moveTo(d.x, d.y);
        ctx.lineTo(d.x - slant, d.y + layer.len * scale);
        d.x -= wind;
        d.y += speed;
      }

      ctx.stroke();
    });

    // Hapus tetesan yang jatuh dan buat cipratan di bagian bawah
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i];
      if (d.y < d.floor) continue;

      if (d.layer > 0 && splashes.length < MAX_SPLASHES) {
        splashes.push({ x: d.x, y: d.floor, age: 0, size: d.layer });
      }

      drops.splice(i, 1);
    }

    ctx.strokeStyle = "#cfe8ff";
    ctx.lineWidth = Math.max(0.8, 1.2 * scale);

    for (let i = splashes.length - 1; i >= 0; i--) {
      const p = splashes[i];
      const t = ++p.age / 12;

      if (t >= 1) {
        splashes.splice(i, 1);
        continue;
      }

      const r = (3 + 11 * t) * p.size * scale;

      ctx.globalAlpha = (1 - t) * 0.75;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, r, r * 0.28, 0, 0, Math.PI * 2);
      ctx.moveTo(p.x - r * 0.4, p.y);
      ctx.lineTo(p.x - r * 0.8, p.y - r * (1 - t));
      ctx.moveTo(p.x + r * 0.4, p.y);
      ctx.lineTo(p.x + r * 0.8, p.y - r * (1 - t));
      ctx.stroke();
    }

    ctx.restore();

    if (striking) {
      // Kilatan menerangi seluruh layar
      const flash =
        0.45 * Math.max(0, 1 - age / 0.14) +
        0.28 * Math.max(0, 1 - Math.abs(age - 0.21) / 0.08);

      if (flash > 0.01) {
        ctx.fillStyle = `rgba(215,232,255,${flash})`;
        ctx.fillRect(0, 0, w, h);
      }

      // Getaran singkat saat petir menyambar
      if (active && age < 0.2) {
        const shake = 9 * scale * (1 - age / 0.2);
        ctx.drawImage(canvas, rand(-shake, shake), rand(-shake, shake));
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

  // Gaya laser konser. Warna berganti mengikuti ketukan.
  const LASER_BPM = 128;
  const LASER_COLORS = ["#00f5ff", "#ff2a85", "#8dff3a", "#b537ff"];

  function laserBeat(now) {
    const t = now * LASER_BPM / 60;
    return { index: Math.floor(t), hit: Math.pow(1 - (t % 1), 2) };
  }

  function traceBeam(l, ox, oy, angle, length, color, width, alpha) {
    const tx = ox + Math.cos(angle) * length;
    const ty = oy + Math.sin(angle) * length;

    // Pendar lebar, sinar warna, lalu inti putih
    [
      [width * 5, 0.16, color],
      [width * 2, 0.7, color],
      [width * 0.6, 1, "#ffffff"]
    ].forEach(([lineWidth, a, tone]) => {
      l.globalAlpha = a * alpha;
      l.strokeStyle = tone;
      l.lineWidth = lineWidth;
      l.beginPath();
      l.moveTo(ox, oy);
      l.lineTo(tx, ty);
      l.stroke();
    });
  }

  function laserSource(l, x, y, radius, color) {
    const flare = l.createRadialGradient(x, y, 0, x, y, radius);
    flare.addColorStop(0, "#ffffff");
    flare.addColorStop(0.25, color);
    flare.addColorStop(1, "rgba(0, 0, 0, 0)");

    l.globalAlpha = 1;
    l.fillStyle = flare;
    l.beginPath();
    l.arc(x, y, radius, 0, Math.PI * 2);
    l.fill();
  }

  // Kipas laser dari tengah atas, di BELAKANG orang
  function drawLaserFan(l, w, h, scale, now, power) {
    const { index, hit } = laserBeat(now);
    const color = LASER_COLORS[index % LASER_COLORS.length];
    const count = power >= 2 ? 9 : 7;
    const length = Math.hypot(w, h);
    const ox = w / 2;
    const oy = 12 * scale;

    // Kipas membuka, menutup, dan berayun
    const spread = 0.7 + 1.3 * (0.5 + 0.5 * Math.sin(now * 1.7));
    const center = Math.PI / 2 + Math.sin(now * 0.9) * 0.3;
    const angles = Array.from(
      { length: count },
      (_, i) => center - spread / 2 + (spread * i) / (count - 1)
    );

    l.save();
    l.globalCompositeOperation = "screen";
    l.lineCap = "round";

    // Lembaran cahaya tipis di antara sinar
    const sheet = l.createRadialGradient(ox, oy, 0, ox, oy, length);
    sheet.addColorStop(0, color);
    sheet.addColorStop(1, "rgba(0, 0, 0, 0)");
    l.fillStyle = sheet;
    l.globalAlpha = 0.18 + 0.2 * hit;

    for (let i = 0; i < count - 1; i += 2) {
      l.beginPath();
      l.moveTo(ox, oy);
      for (const a of [angles[i], angles[i + 1]]) {
        l.lineTo(ox + Math.cos(a) * length, oy + Math.sin(a) * length);
      }
      l.closePath();
      l.fill();
    }

    angles.forEach(a =>
      traceBeam(l, ox, oy, a, length, color, 2.6 * scale, 0.75 + 0.25 * hit)
    );

    laserSource(l, ox, oy, (45 + 25 * hit) * scale, color);
    l.restore();
  }

  // Sinar tebal menyilang dari sudut bawah, di BELAKANG orang
  function drawLaserCross(l, w, h, scale, now, power) {
    const { index, hit } = laserBeat(now);
    const beams = power >= 2 ? 2 : 1;
    const length = Math.hypot(w, h) * 1.1;

    l.save();
    l.globalCompositeOperation = "screen";
    l.lineCap = "round";

    [1, -1].forEach((dir, side) => {
      const ox = dir === 1 ? 0 : w;
      const color = LASER_COLORS[(index + side + 1) % LASER_COLORS.length];

      for (let k = 0; k < beams; k++) {
        const lift = 0.75 + k * 0.32 + Math.sin(now * 2.3 + k * 1.7) * 0.28;
        const angle = dir === 1 ? -lift : -Math.PI + lift;

        traceBeam(
          l, ox, h, angle, length, color,
          (4 + 2.5 * hit) * scale, 0.8 + 0.2 * hit
        );
      }

      laserSource(l, ox, h, (55 + 35 * hit) * scale, color);
    });

    l.restore();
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
    bgGrad.addColorStop(0, "rgba(10, 4, 26, 0.45)");
    bgGrad.addColorStop(1, "rgba(2, 3, 12, 0.76)");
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

    // 3. Semua laser digambar sebelum orang, jadi berada di belakang
    drawLaserFan(l, w, h, scale, now, power);
    drawLaserCross(l, w, h, scale, now, power);

    // 4. Partikel percikan laser (discoSparks)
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

    // 5. Partikel cahaya melayang latar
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
  // LIRIK BERGAYA VIDEO EDIT (TYPING KIRI-KANAN)
  // ==========================================

  const fontLink = document.createElement("link");
  fontLink.rel = "stylesheet";
  fontLink.href =
    "https://fonts.googleapis.com/css2?family=Anton&family=Caveat:wght@700&display=swap";
  fontLink.onload = () => {
    document.fonts.load('40px "Anton"');
    document.fonts.load('700 40px "Caveat"');
  };
  document.head.appendChild(fontLink);

  const BIG_FONT = px => `${px}px "Anton", Impact, sans-serif`;
  const SCRIPT_FONT = px => `700 ${px}px "Caveat", cursive`;

  // Posisi bergantian: kiri atas, kanan bawah, kanan atas, kiri bawah
  const LYRIC_SPOTS = [
    { side: -1, y: 0.2, tilt: -0.07, color: "#00f5ff" },
    { side: 1, y: 0.62, tilt: 0.06, color: "#ff2a85" },
    { side: 1, y: 0.2, tilt: 0.07, color: "#ffe600" },
    { side: -1, y: 0.62, tilt: -0.06, color: "#8dff3a" }
  ];

  // Kecepatan mengetik paling lambat (detik per huruf)
  const TYPE_SPEED = 0.08;
  // Jeda antar kata, setara sekian huruf
  const WORD_PAUSE = 2;

  // Kata terpanjang jadi sorotan; kata lain disusun pendek per baris
  function layoutLyric(text) {
    const words = text.split(/\s+/);
    const star = words.reduce(
      (best, word, i) => (word.length > words[best].length ? i : best),
      0
    );
    const rows = [];

    words.forEach((word, i) => {
      const item = { word, order: i, star: i === star };
      const row = rows[rows.length - 1];
      const fits =
        row && !item.star && !row[0].star && row.length < 3 &&
        row.map(x => x.word).join(" ").length + word.length < 12;

      if (fits) row.push(item);
      else rows.push([item]);
    });

    return rows;
  }

  function drawLyrics(w, h, scale) {
    if (!lyricsEnabled || !lyrics.length) return;
    if (backgroundMusic.paused && !backgroundMusic.ended) return;

    // Setelah lagu habis, waktu tetap berjalan agar baris terakhir tidak terpotong
    const time = backgroundMusic.ended
      ? backgroundMusic.duration + (performance.now() / 1000 - musicEndedAt)
      : backgroundMusic.currentTime;

    let index = -1;

    while (index + 1 < lyrics.length && lyrics[index + 1].time <= time) index++;

    // Penanda kosong setelah baris terakhir tidak langsung menghapusnya
    let lastText = lyrics.length - 1;
    while (lastText >= 0 && !lyrics[lastText].text) lastText--;
    if (index > lastText) index = lastText;

    const line = lyrics[index];
    if (!line || !line.text) return;

    const isFinal = index === lastText;
    const next = lyrics[index + 1];
    const end = isFinal ? line.time + FINAL_LINE_HOLD : next.time;

    if (time >= end) return;

    // Baris terakhir diketik dengan kecepatan normal, bukan diulur
    const duration = isFinal ? 4 : Math.max(0.4, end - line.time);
    const age = time - line.time;

    // Teks membesar dan memudar sesaat sebelum berganti
    const exit = Math.max(0, 1 - (end - time) / (isFinal ? 0.8 : 0.18));

    const spot = LYRIC_SPOTS[index % LYRIC_SPOTS.length];
    const rows = layoutLyric(line.text.toUpperCase());

    // Jadwal ketik: kata muncul bergantian, huruf demi huruf
    const words = line.text.split(/\s+/);
    const starts = [];
    let units = 0;

    words.forEach(word => {
      starts.push(units);
      units += Array.from(word).length + WORD_PAUSE;
    });

    // Baris cepat diketik lebih cepat agar selesai sebelum berganti
    const charTime = Math.min(TYPE_SPEED, (duration * 0.7) / units);
    const typedUnits = age / charTime;
    const base = 38 * scale;
    const margin = 22 * scale;

    const fontFor = star => (star ? SCRIPT_FONT(base * 1.7) : BIG_FONT(base));
    const label = item => (item.star ? item.word.toLowerCase() : item.word);

    ctx.save();
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";

    // Ukur tiap baris agar blok teks muat di sisi layar
    const sizes = rows.map(row => {
      ctx.font = fontFor(row[0].star);
      const gap = base * 0.28;
      const widths = row.map(item => ctx.measureText(label(item)).width);

      return {
        gap,
        widths,
        width: widths.reduce((a, c) => a + c, 0) + gap * (row.length - 1),
        height: base * (row[0].star ? 1.4 : 1.15)
      };
    });

    const blockW = Math.max(...sizes.map(r => r.width));
    const blockH = sizes.reduce((sum, r) => sum + r.height, 0);
    const fit = Math.min(1, (w * 0.42) / blockW, (h * 0.5) / blockH);

    const x = spot.side < 0 ? margin : w - margin;
    const top = Math.max(
      50 * scale,
      Math.min(h * spot.y, h - 50 * scale - blockH * fit)
    );

    ctx.translate(x, top + (blockH * fit) / 2);
    ctx.rotate(spot.tilt);
    ctx.scale(fit * (1 + 0.25 * exit), fit * (1 + 0.25 * exit));
    ctx.globalAlpha = 1 - exit;

    let rowY = -blockH / 2;

    rows.forEach((row, r) => {
      const info = sizes[r];
      let wordX = spot.side < 0 ? 0 : -info.width;
      const centerY = rowY + info.height / 2;

      row.forEach((item, i) => {
        const width = info.widths[i];
        const letters = Array.from(label(item));
        const since = typedUnits - starts[item.order];

        if (since >= 0) {
          const shown = Math.min(letters.length, Math.floor(since) + 1);
          const typed = letters.slice(0, shown).join("");

          // Hentakan kecil saat kata mulai diketik
          const hit = Math.max(0, 1 - (since * charTime) / 0.16);
          const isLast = item.order === words.length - 1;
          const isTyping = isLast || typedUnits < starts[item.order + 1];

          ctx.save();
          ctx.translate(wordX + width / 2, centerY);
          ctx.scale(1 + 0.16 * hit, 1 + 0.16 * hit);
          ctx.font = fontFor(item.star);

          const left = -width / 2;

          // Bayangan tebal bergeser ala teks editan
          ctx.fillStyle = "rgba(0, 0, 0, 0.65)";
          ctx.fillText(typed, left + 4 * scale, 5 * scale);

          ctx.strokeStyle = "#0b0b14";
          ctx.lineWidth = 6 * scale;
          ctx.strokeText(typed, left, 0);

          if (item.star) {
            ctx.shadowColor = spot.color;
            ctx.shadowBlur = 22 * scale;
          }

          ctx.fillStyle = item.star ? spot.color : "#ffffff";
          ctx.fillText(typed, left, 0);

          // Kursor ketik, berkedip setelah kata terakhir selesai
          const done = isLast && shown === letters.length;

          if (isTyping && (!done || Math.floor(time * 3) % 2 === 0)) {
            ctx.shadowColor = spot.color;
            ctx.shadowBlur = 12 * scale;
            ctx.fillStyle = spot.color;
            ctx.fillRect(
              left + ctx.measureText(typed).width + 4 * scale,
              -base * 0.5,
              4 * scale,
              base
            );
          }

          ctx.restore();
        }

        wordX += width + info.gap;
      });

      rowY += info.height;
    });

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
        if (!twoHeart.active) {
          resetTwoHeart();
          twoHeart.active = true;
          twoHeart.start = now;
        }

        twoHeart.lastSeen = now;
        twoHeart.x = center.x * w;
        twoHeart.y = center.y * h;
      } else if (twoHeart.active && now - twoHeart.lastSeen > HEART_KEEP_TIME) {
        // Gesture dilepas: ulang dari hati utuh pada gesture berikutnya
        twoHeart.active = false;
        twoHeart.split = false;
      }

      if (twoHeart.active) {
        const p = { x: twoHeart.x, y: twoHeart.y };
        const age = now - twoHeart.start;

        // Partikel merah muda hanya selama hati masih utuh
        if (center && age < HEART_BREAK_AT) {
          heartPts.push({
            ...p,
            count: 9,
            celebration: true
          });
        }

        bigPts.push({
          ...p,
          grand: true,
          age
        });
      }

      // ========================================
      // LATCH MODE METAL / ROCK
      // ========================================

      const isOpenCVMode = document.body.classList.contains("opencv-theme");

      // Metal dianggap dilepas jika hilang lebih dari METAL_RELEASE_TIME,
      // sehingga deteksi yang putus sesaat tidak memicu saklar lagi.
      const newMetalGesture = counts.disco > 0 && !state.metalHeld;

      if (counts.disco > 0) {
        state.metalHeld = true;
        state.metalLastSeen = now;
      } else if (now - state.metalLastSeen > METAL_RELEASE_TIME) {
        state.metalHeld = false;
      }

      if (isOpenCVMode) {
        // Mode OpenCV: satu gesture menyalakan, gesture berikutnya mematikan.
        // Menahan tangan tidak mengubah apa pun.
        if (newMetalGesture) {
          state.discoLocked = !state.discoLocked;

          if (state.discoLocked) {
            state.power.disco = Math.min(2, counts.disco);
            spawnDiscoBurst(w, h, scale, 36);
          }
        }
      } else {
        // Mode Website Preview: perilaku lama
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
        state.discoLocked ||
        (!isOpenCVMode && now - state.lastSeen.disco < HOLD_TIME);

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
      // LANDMARK DI DEPAN EFEK
      // ========================================

      handOverlays.forEach(draw => draw());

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
      drawShards(scale);
      drawLyrics(w, h, scale);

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
    resetTwoHeart();
    drops.length = 0;
    splashes.length = 0;
    bolt = null;
    discoSparks.length = 0;

    state.lastHands = [];
    state.lastMask = null;
    state.lastHanded = [];
    state.discoLocked = false;
    state.discoLockCooldownUntil = 0;
    state.metalHeld = false;
    state.metalLastSeen = 0;

    state.lastSeen = {
      rain: 0,
      heart: 0,
      disco: 0
    };

    gestureWasActive = false;
    rainIntensity = 0;
    discoIntensity = 0;
    wasRain = false;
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
