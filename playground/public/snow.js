(() => {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const canvas = document.getElementById("snow");
  const stage = document.getElementById("stage");
  const composer = document.getElementById("form");
  const toggle = document.getElementById("snowToggle");
  if (!canvas || !stage || !composer) return;

  const ctx = canvas.getContext("2d", { alpha: true });
  const COLS = 120;
  const MAX_H = 15;
  const heights = new Float32Array(COLS);
  const falling = [];
  const settled = [];
  const sprites = [];
  let on = localStorage.getItem("am-snow") !== "off";
  let dpr = 1;
  let w = 0;
  let h = 0;
  let frame = 0;
  let mouse = { x: -9999, y: -9999, vx: 0 };

  toggle.classList.toggle("on", on);

  function makeSprite(size) {
    const s = document.createElement("canvas");
    const pad = size * 3;
    s.width = pad * 2;
    s.height = pad * 2;
    const g = s.getContext("2d");
    const grd = g.createRadialGradient(pad, pad, 0, pad, pad, pad);
    grd.addColorStop(0, "rgba(255,255,255,0.9)");
    grd.addColorStop(0.35, "rgba(255,255,255,0.45)");
    grd.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grd;
    g.beginPath();
    g.arc(pad, pad, pad, 0, Math.PI * 2);
    g.fill();
    return { canvas: s, pad };
  }

  for (const size of [1.2, 1.8, 2.4, 3.2]) sprites.push(makeSprite(size));

  function drawFlake(x, y, r, a) {
    const sprite = sprites[Math.min(sprites.length - 1, Math.floor(r))];
    const scale = (r * 2.8) / sprite.pad;
    ctx.globalAlpha = a;
    ctx.drawImage(
      sprite.canvas,
      x - sprite.pad * scale,
      y - sprite.pad * scale,
      sprite.pad * 2 * scale,
      sprite.pad * 2 * scale,
    );
    ctx.globalAlpha = 1;
  }

  function resize() {
    const rect = stage.getBoundingClientRect();
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = rect.width;
    h = rect.height;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function ledge() {
    const s = stage.getBoundingClientRect();
    const c = composer.getBoundingClientRect();
    return {
      left: c.left - s.left,
      right: c.right - s.left,
      top: c.top - s.top,
      bottom: c.bottom - s.top,
      width: c.width,
    };
  }

  function colAt(x, L) {
    return Math.max(0, Math.min(COLS - 1, Math.floor(((x - L.left) / L.width) * COLS)));
  }

  function heightAt(x, L) {
    const t = (x - L.left) / L.width;
    const i = Math.max(0, Math.min(COLS - 1.001, t * (COLS - 1)));
    const a = Math.floor(i);
    const f = i - a;
    return heights[a] * (1 - f) + heights[Math.min(COLS - 1, a + 1)] * f;
  }

  function spawn(count = 1) {
    for (let i = 0; i < count; i += 1) {
      falling.push({
        x: Math.random() * w,
        y: -12 - Math.random() * 80,
        vx: (Math.random() - 0.5) * 0.12,
        vy: 0.14 + Math.random() * 0.16,
        r: 0.9 + Math.random() * 1.6,
        a: 0.28 + Math.random() * 0.42,
        phase: Math.random() * Math.PI * 2,
        spin: 0.008 + Math.random() * 0.012,
      });
    }
  }

  function relax() {
    const next = new Float32Array(COLS);
    for (let i = 0; i < COLS; i += 1) {
      const l = heights[Math.max(0, i - 1)];
      const r = heights[Math.min(COLS - 1, i + 1)];
      next[i] = heights[i] * 0.86 + l * 0.07 + r * 0.07;
    }
    heights.set(next);
    for (let i = 0; i < COLS; i += 1) {
      const edge = Math.min(i, COLS - 1 - i) / 10;
      const cap = MAX_H * Math.min(1, edge);
      if (heights[i] > cap) heights[i] += (cap - heights[i]) * 0.08;
    }
  }

  function settle(f, L) {
    const t = (f.x - L.left) / L.width;
    if (t < 0.02 || t > 0.98) return false;
    const col = colAt(f.x, L);
    if (heights[col] >= MAX_H) return false;
    heights[col] = Math.min(MAX_H, heights[col] + 0.09);
    settled.push({
      x: f.x + (Math.random() - 0.5) * 1.4,
      y: L.top - heightAt(f.x, L) - f.r * 0.3,
      r: f.r * 0.85,
      a: 0.35 + Math.random() * 0.25,
      col,
    });
    if (settled.length > 420) settled.splice(0, settled.length - 420);
    return true;
  }

  function brush() {
    const L = ledge();
    if (mouse.x < L.left || mouse.x > L.right) return;
    const surface = L.top - heightAt(mouse.x, L);
    if (mouse.y < surface - 18 || mouse.y > L.top + 5) return;

    const col = colAt(mouse.x, L);
    const reach = 7;
    for (let i = col - reach; i <= col + reach; i += 1) {
      if (i < 0 || i >= COLS) continue;
      const falloff = 1 - Math.abs(i - col) / reach;
      heights[i] = Math.max(0, heights[i] - 0.22 * falloff);
    }

    for (let i = settled.length - 1; i >= 0; i -= 1) {
      const p = settled[i];
      if (Math.abs(p.x - mouse.x) > 18) continue;
      falling.push({
        x: p.x,
        y: p.y,
        vx: mouse.vx * 0.04 + (Math.random() - 0.5) * 0.25,
        vy: 0.25 + Math.random() * 0.35,
        r: p.r,
        a: p.a,
        phase: Math.random() * 6,
        spin: 0.02,
        drop: true,
      });
      settled.splice(i, 1);
    }
  }

  function drawDrift(L) {
    let any = false;
    for (let i = 0; i < COLS; i += 1) {
      if (heights[i] > 0.15) any = true;
    }
    if (!any) return;

    ctx.save();
    ctx.beginPath();
    const startX = L.left + 18;
    const endX = L.right - 18;
    ctx.moveTo(startX, L.top + 1);
    for (let i = 0; i < COLS; i += 1) {
      const x = L.left + ((i + 0.5) / COLS) * L.width;
      const y = L.top - heights[i];
      if (i === 0) ctx.lineTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.lineTo(endX, L.top + 1);
    ctx.closePath();
    ctx.filter = "blur(3.5px)";
    ctx.fillStyle = "rgba(255,255,255,0.22)";
    ctx.fill();
    ctx.filter = "none";
    ctx.restore();
  }

  function tick() {
    frame += 1;
    if (!on) {
      ctx.clearRect(0, 0, w, h);
      requestAnimationFrame(tick);
      return;
    }

    const L = ledge();
    if (frame % 10 === 0 && falling.length < 70) spawn(1);
    if (frame % 3 === 0) relax();

    ctx.clearRect(0, 0, w, h);

    for (let i = falling.length - 1; i >= 0; i -= 1) {
      const f = falling[i];
      f.phase += f.spin;
      f.x += f.vx + Math.sin(f.phase) * 0.18;
      f.y += f.vy;
      const overBox = f.x > L.left + 8 && f.x < L.right - 8;
      const surface = L.top - heightAt(f.x, L);
      if (!f.drop && overBox && f.y >= surface - 1.2 && f.vy > 0 && f.y < L.top + 3) {
        if (settle(f, L)) {
          falling.splice(i, 1);
          continue;
        }
      }
      if (f.y > h + 16 || f.x < -24 || f.x > w + 24) {
        falling.splice(i, 1);
        continue;
      }
      const behind = overBox && f.y > L.top + 6 && f.y < L.bottom - 6;
      if (behind) continue;
      drawFlake(f.x, f.y, f.r, f.a);
    }

    drawDrift(L);

    for (const p of settled) {
      p.y += (L.top - heightAt(p.x, L) - p.r * 0.25 - p.y) * 0.12;
      drawFlake(p.x, p.y, p.r, p.a);
    }

    requestAnimationFrame(tick);
  }

  stage.addEventListener(
    "mousemove",
    (e) => {
      const s = stage.getBoundingClientRect();
      const x = e.clientX - s.left;
      const y = e.clientY - s.top;
      mouse.vx = x - mouse.x;
      mouse.x = x;
      mouse.y = y;
      if (on && frame % 2 === 0) brush();
    },
    { passive: true },
  );

  toggle.addEventListener("click", () => {
    on = !on;
    toggle.classList.toggle("on", on);
    localStorage.setItem("am-snow", on ? "on" : "off");
    if (!on) {
      falling.length = 0;
      settled.length = 0;
      heights.fill(0);
    }
  });

  window.addEventListener("resize", resize);
  resize();
  spawn(18);
  tick();
})();
