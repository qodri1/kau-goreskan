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
  const HEART_SPAWN_EVERY = 2;
  const HEART_MAX_PARTICLES = 100;

  const palette = [
    ["#ffb6cb", "#e664a0"],
    ["#ff8fc0", "#dc4c99"],
    ["#ffd0e8", "#e88bbd"],
    ["#c9c7ff", "#8983df"],
    ["#f4b7ff", "#bd78dc"]
  ];

  const state = {
    stream: null,
    running: false,
    processing: false,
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
    frame: 0,
    lastFps: performance.now(),
    fpsCount: 0,
    front: true
  };

  const hearts = [];
  const drops = [];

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

  const dist = (a, b) =>
    Math.hypot(a.x - b.x, a.y - b.y);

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

  function drawHeart(x, y, size, colors, face = true) {
    if (size < 2) return;

    const [fill, outline] = colors;

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size / 16, size / 16);

    ctx.beginPath();

    for (let i = 0; i <= 48; i++) {
      const t = i / 48 * Math.PI * 2;

      const px = 16 * Math.sin(t) ** 3;
      const py = -(
        13 * Math.cos(t) -
        5 * Math.cos(2 * t) -
        2 * Math.cos(3 * t) -
        Math.cos(4 * t)
      );

      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }

    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();

    ctx.lineWidth = Math.max(0.8, size / 9);
    ctx.strokeStyle = outline;
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(-8, -5, 3.2, 1.8, -0.6, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();

    if (face && size >= 15) {
      ctx.fillStyle = "#ef91b7";

      ctx.beginPath();
      ctx.arc(-8, 5, 1.8, 0, 7);
      ctx.arc(8, 5, 1.8, 0, 7);
      ctx.fill();

      ctx.fillStyle = "#3c1e32";

      ctx.beginPath();
      ctx.arc(-5, 1.5, 1.1, 0, 7);
      ctx.arc(5, 1.5, 1.1, 0, 7);
      ctx.fill();

      ctx.beginPath();
      ctx.arc(0, 5, 2, 0, Math.PI);
      ctx.strokeStyle = "#3c1e32";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    ctx.restore();
  }

  function sparkle(x, y, s, color = "#fff") {
    ctx.save();
    ctx.translate(x, y);

    ctx.beginPath();

    const k = 0.28;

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
    ctx.fillStyle = color;
    ctx.fill();

    ctx.restore();
  }

  // ==========================================
  // PARTIKEL HATI
  // ==========================================

  function spawnHearts(x, y, count, scale, celebration = false) {
    const amount = celebration ? Math.max(count, 7) : count;

    for (
      let i = 0;
      i < amount && hearts.length < HEART_MAX_PARTICLES;
      i++
    ) {
      const colors = palette[
        Math.floor(Math.random() * palette.length)
      ];

      const angle = rand(0, Math.PI * 2);
      const speed = celebration ? rand(1.2, 4.2) : rand(0.7, 2.5);

      hearts.push({
        kind: Math.random() < 0.78 ? "heart" : "spark",
        x: x + rand(-38, 38) * scale,
        y: y + rand(-30, 30) * scale,
        vx: Math.cos(angle) * speed * scale,
        vy: celebration
          ? rand(-4.8, -1.2) * scale
          : rand(-3.5, -1.4) * scale,
        size: rand(
          celebration ? 9 : 8,
          celebration ? 25 : 20
        ) * scale,
        life: Math.floor(
          rand(celebration ? 42 : 30, celebration ? 88 : 61)
        ),
        phase: rand(0, 6.28),
        colors,
        rotation: rand(-0.35, 0.35)
      });
    }
  }

  function drawHearts(bigPoints, scale, now) {
    for (let i = hearts.length - 1; i >= 0; i--) {
      const p = hearts[i];

      p.x += p.vx + Math.sin(p.phase) * 1.5 * scale;
      p.y += p.vy;

      p.vx *= 0.992;
      p.phase += 0.13;
      p.life--;

      if (p.life <= 0) {
        hearts.splice(i, 1);
        continue;
      }

      const fade = Math.min(1, p.life / 22);
      const size = p.size * fade;

      if (p.kind === "heart") {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation + Math.sin(p.phase) * 0.12);
        drawHeart(0, 0, size, p.colors, false);
        ctx.restore();
      } else {
        sparkle(
          p.x,
          p.y,
          size * 0.9 * (0.45 + 0.55 * Math.sin(p.phase * 2)),
          "#fff4fc"
        );
      }
    }

    for (const p of bigPoints) {
      const cy = p.y - (p.grand ? 78 : 65) * scale;

      if (p.grand) {
        const pulse =
          1 +
          0.16 * Math.sin(now * 5.5) +
          0.035 * Math.sin(now * 12);

        const size = 43 * scale * pulse;

        ctx.save();
        ctx.globalAlpha = 0.2 + 0.12 * Math.sin(now * 4);
        ctx.shadowBlur = 38 * scale;
        ctx.shadowColor = "#ff4fa3";

        drawHeart(
          p.x,
          cy,
          size * 1.55,
          ["#ff83c5", "#ff3d91"],
          false
        );

        ctx.restore();

        drawHeart(
          p.x,
          cy,
          size,
          ["#ffb2dc", "#ff4b9b"],
          false
        );

        drawHeart(
          p.x,
          cy,
          size * 0.66,
          ["#ffe0f0", "#f36bb0"],
          false
        );

        for (let k = 0; k < 8; k++) {
          const a = now * 1.25 + k * Math.PI / 4;
          const r = 65 * scale + Math.sin(now * 3 + k) * 7 * scale;

          drawHeart(
            p.x + Math.cos(a) * r,
            cy + Math.sin(a) * r * 0.72,
            (10 + 3 * Math.sin(now * 4 + k)) * scale,
            palette[k % palette.length],
            false
          );
        }

        for (let k = 0; k < 14; k++) {
          const a = now * 1.8 + k * Math.PI / 7;
          const r = 88 * scale;

          sparkle(
            p.x + Math.cos(a) * r,
            cy + Math.sin(a) * r * 0.62,
            (3 + 2 * Math.sin(now * 6 + k)) * scale,
            k % 2 ? "#fff4a8" : "#ffffff"
          );
        }
      } else {
        const pulse = 1 + 0.14 * Math.sin(now * 8);
        const size = 30 * scale * pulse;

        drawHeart(
          p.x,
          cy,
          size,
          ["#ffc2e0", "#ed78b5"]
        );

        for (let k = 0; k < 3; k++) {
          const a = now * 2.5 + k * 2.094;

          sparkle(
            p.x + Math.cos(a) * 42 * scale,
            cy + Math.sin(a) * 34 * scale,
            6 * scale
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
  // EFEK LASER METAL / ROCK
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

  function drawDisco(active, power, now, w, h, scale, personCanvas) {
    discoIntensity += ((active ? 1 : 0) - discoIntensity) * 0.15;

    const I = discoIntensity;
    if (I < 0.02) return;

    const layer = document.createElement("canvas");
    layer.width = w;
    layer.height = h;

    const l = layer.getContext("2d");

    l.fillStyle = "rgba(4,7,18,.24)";
    l.fillRect(0, 0, w, h);

    const colors = [
      "#22f7ff",
      "#b34dff",
      "#ff3da8",
      "#4d7cff",
      "#ffe45c",
      "#5dffb5"
    ];

    // Cahaya panggung
    for (let i = 0; i < 8; i++) {
      const color = colors[i % colors.length];
      const x0 = (i + 0.5) * w / 8;
      const angle = Math.sin(now * 2.1 + i * 1.17) * 0.85;
      const x1 = x0 + Math.tan(angle) * h * 0.72;

      l.save();
      l.globalAlpha = 0.12 + 0.07 * Math.sin(now * 3 + i);
      l.fillStyle = color;
      l.shadowBlur = 30 * scale;
      l.shadowColor = color;

      l.beginPath();
      l.moveTo(x0 - 5 * scale, 0);
      l.lineTo(x0 + 5 * scale, 0);
      l.lineTo(x1 + 65 * scale, h);
      l.lineTo(x1 - 65 * scale, h);
      l.closePath();
      l.fill();

      l.restore();
    }

    const emitters = [
      [0, 0],
      [0.5, 0],
      [1, 0],
      [0, 1],
      [1, 1]
    ];

    if (power >= 2) {
      emitters.push(
        [0.25, 0],
        [0.75, 0],
        [0, 0.5],
        [1, 0.5]
      );
    }

    const length = 1.8 * Math.hypot(w, h);

    emitters.forEach(([ex, ey], ei) => {
      const ox = ex * w;
      const oy = ey * h;
      const base = Math.atan2(h * 0.52 - oy, w * 0.5 - ox);

      for (let k = 0; k < 4; k++) {
        const color = colors[(ei + k) % colors.length];
        const sweep = Math.sin(now * 2.4 + k * 0.83 + ei * 1.21);
        const a = base + sweep * (0.45 + k * 0.13) + (k - 1.5) * 0.055;

        l.save();
        l.beginPath();
        l.moveTo(ox, oy);

        l.lineTo(
          ox + Math.cos(a) * length,
          oy + Math.sin(a) * length
        );

        l.strokeStyle = color;
        l.globalAlpha = 0.48;
        l.lineWidth = (k === 0 ? 3.2 : 1.35) * scale;
        l.shadowBlur = (k === 0 ? 24 : 12) * scale;
        l.shadowColor = color;
        l.stroke();

        l.globalAlpha = 0.9;
        l.lineWidth = 0.65 * scale;
        l.shadowBlur = 7 * scale;
        l.stroke();

        l.restore();
      }
    });

    // Laser silang
    for (let i = 0; i < 4; i++) {
      const y = (0.18 + i * 0.2) * h + Math.sin(now * 2 + i) * h * 0.09;
      const x = (0.5 + Math.sin(now * 1.5 + i * 1.7) * 0.42) * w;
      const color = colors[(i + 2) % colors.length];

      l.save();
      l.globalAlpha = 0.55;
      l.strokeStyle = color;
      l.lineWidth = 1.4 * scale;
      l.shadowBlur = 18 * scale;
      l.shadowColor = color;

      l.beginPath();
      l.moveTo(x, y);
      l.lineTo(w - x, h - y);
      l.stroke();

      l.restore();
    }

    // Partikel cahaya
    for (let i = 0; i < 34; i++) {
      const x = (
        (i * 83 + now * 38 * (i % 2 ? 1 : -1)) %
        (w + 20) + w + 20
      ) % (w + 20);

      const y = (i * 47 + Math.sin(now * 2 + i) * 24) % (h + 1);
      const color = colors[i % colors.length];

      l.save();
      l.globalAlpha = 0.35 + 0.45 * (0.5 + 0.5 * Math.sin(now * 5 + i));
      l.fillStyle = color;
      l.shadowBlur = 10 * scale;
      l.shadowColor = color;

      l.beginPath();
      l.arc(x, y, (1 + (i % 3) * 0.55) * scale, 0, Math.PI * 2);
      l.fill();

      l.restore();
    }

    if (personCanvas) {
      l.drawImage(personCanvas, 0, 0, w, h);
    }

    ctx.save();
    ctx.globalAlpha = I;
    ctx.drawImage(layer, 0, 0);
    ctx.restore();

    ctx.save();
    ctx.globalAlpha = I * (0.045 + 0.025 * Math.sin(now * 8));
    ctx.fillStyle = hsv(now * 95);
    ctx.fillRect(0, 0, w, h);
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
    if (!window.Hands || !window.SelfieSegmentation) {
      throw new Error(
        "Library MediaPipe gagal dimuat. Periksa koneksi internet."
      );
    }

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

    segmenter = new SelfieSegmentation({
      locateFile: file =>
        `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/${file}`
    });

    segmenter.setOptions({
      modelSelection: 1
    });

    segmenter.onResults(processSegmentation);
  }

  // ==========================================
  // PROSES KAMERA DAN GESTURE
  // ==========================================

  async function tick() {
    if (!state.running || state.processing) return;

    state.processing = true;

    try {
      const vw = video.videoWidth;
      const vh = video.videoHeight;

      if (!vw || !vh) {
        state.processing = false;
        raf = requestAnimationFrame(tick);
        return;
      }

      if (canvas.width !== vw || canvas.height !== vh) {
        canvas.width = vw;
        canvas.height = vh;
      }

      await handsDetector.send({
        image: video
      });

      state.frame++;

      if (state.frame % 4 === 0) {
        try {
          await segmenter.send({
            image: video
          });
        } catch (e) {}
      }

      const w = canvas.width;
      const h = canvas.height;
      const scale = w / 640;
      const now = performance.now() / 1000;
      const isFlipped = state.front;

      // Kamera depan dibalik horizontal agar tidak mirror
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

      // Sinkronkan koordinat X tangan dengan arah flip
      const normalizedHands = hands.map(hand =>
        hand.map(p => ({
          x: isFlipped ? 1 - p.x : p.x,
          y: p.y,
          z: p.z
        }))
      );

      const center = twoHandHeart(normalizedHands);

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
            count: 2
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

      // Gesture hati dua tangan
      if (center) {
        const p = {
          x: center.x * w,
          y: center.y * h
        };

        heartPts.push({
          ...p,
          count: 7,
          celebration: true
        });

        bigPts.push({
          ...p,
          grand: true
        });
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
      const discoActive = now - state.lastSeen.disco < HOLD_TIME;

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
        mctx.drawImage(
          state.lastMask,
          0,
          0,
          w,
          h
        );

        personCanvas = document.createElement("canvas");
        personCanvas.width = w;
        personCanvas.height = h;

        const pctx = personCanvas.getContext("2d");

        pctx.save();
        if (isFlipped) {
          pctx.translate(w, 0);
          pctx.scale(-1, 1);
        }
        pctx.drawImage(
          video,
          0,
          0,
          w,
          h
        );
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
      // PETUNJUK GESTURE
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
        "Jempol bawah = Hujan + Petir | Love = Partikel hati | Metal = Laser",
        16,
        h - 17
      );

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
      statusText.textContent =
        "Pemrosesan kamera mengalami kendala.";
    }

    state.processing = false;

    if (state.running) {
      raf = requestAnimationFrame(tick);
    }
  }

  // ==========================================
  // MULAI KAMERA
  // ==========================================

  async function startCamera() {
    startBtn.disabled = true;

    statusText.textContent = "Memuat model deteksi tangan…";

    try {
      await initModels();

      state.stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: state.front ? "user" : "environment",
          width: { ideal: 640 },
          height: { ideal: 480 }
        },
        audio: false
      });

      video.srcObject = state.stream;

      await video.play();

      state.running = true;

      placeholder.hidden = true;

      statusPill.classList.add("on");
      statusPill.querySelector("span").textContent = "LIVE";

      statusText.textContent =
        "Kamera aktif — tunjukkan gerakan tangan";

      stopBtn.disabled = false;
      flipBtn.disabled = false;

      raf = requestAnimationFrame(tick);

    } catch (err) {
      console.error(err);

      statusText.textContent =
        err.name === "NotAllowedError"
          ? "Izin kamera ditolak. Izinkan akses kamera di browser."
          : (err.message || "Tidak dapat memulai kamera.");

      startBtn.disabled = false;
    }
  }

  // ==========================================
  // HENTIKAN KAMERA
  // ==========================================

  function stopCamera() {
    state.running = false;

    cancelAnimationFrame(raf);

    if (state.stream) {
      state.stream.getTracks().forEach(t => t.stop());
    }

    state.stream = null;
    video.srcObject = null;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    placeholder.hidden = false;

    statusPill.classList.remove("on");
    statusPill.querySelector("span").textContent = "OFFLINE";

    statusText.textContent = "Kamera dihentikan";

    startBtn.disabled = false;
    stopBtn.disabled = true;
    flipBtn.disabled = true;

    if (handsDetector) {
      handsDetector.close();
      handsDetector = null;
    }

    if (segmenter) {
      segmenter.close();
      segmenter = null;
    }

    hearts.length = 0;
    drops.length = 0;

    state.lastHands = [];
    state.lastMask = null;
    state.lastHanded = [];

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
    if (state.stream) {
      state.stream.getTracks().forEach(t => t.stop());
    }

    backgroundMusic.pause();
  });

})();
