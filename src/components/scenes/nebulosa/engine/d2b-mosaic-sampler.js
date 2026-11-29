// Offscreen full-color compositor and stratified importance sampler for the SETUP D2b screen.
// Zero external dependencies: builds the target image directly from DOM geometry, computed styles,
// CSS fade masks, and loaded <img> elements so particle targets match the real D2b at any viewport.

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

const ACCENT_HEX = {
  cyan: '#22d3ee',
  violet: '#c084fc',
  magenta: '#f472b6',
  green: '#2ee6a8',
};

const ACCENT_BORDER = {
  cyan: 'rgba(34, 211, 238, 0.24)',
  violet: 'rgba(192, 132, 252, 0.24)',
  magenta: 'rgba(244, 114, 182, 0.24)',
  green: 'rgba(46, 230, 168, 0.24)',
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function parseObjectPos(posStr) {
  const parts = (posStr || '50% 50%').trim().split(/\s+/);
  const parseAxis = (token, def) => {
    if (!token) return def;
    if (token === 'left' || token === 'top') return 0;
    if (token === 'center') return 0.5;
    if (token === 'right' || token === 'bottom') return 1;
    if (token.endsWith('%')) return clamp(parseFloat(token) / 100, 0, 1);
    return def;
  };
  return [parseAxis(parts[0], 0.5), parseAxis(parts[1] ?? parts[0], 0.5)];
}

function roundedRectPath(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, w * 0.5, h * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function fillEllipticalRadial(ctx, cx, cy, rx, ry, stops) {
  if (rx <= 0.5 || ry <= 0.5) return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  for (const [offset, color] of stops) g.addColorStop(offset, color);
  ctx.fillStyle = g;
  ctx.fillRect(-1.05, -1.05, 2.1, 2.1);
  ctx.restore();
}

function applyLinearMask(ctx, w, h, horizontal, stops) {
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  const g = horizontal ? ctx.createLinearGradient(0, 0, w, 0) : ctx.createLinearGradient(0, 0, 0, h);
  for (const [offset, alpha] of stops) {
    g.addColorStop(offset, `rgba(0,0,0,${alpha})`);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

function getCardAccent(el) {
  if (el.classList.contains('hw-card--violet')) return 'violet';
  if (el.classList.contains('hw-card--magenta')) return 'magenta';
  if (el.classList.contains('hw-card--green')) return 'green';
  return 'cyan';
}

function drawMaskedImage(c, m, img, rect, host, scale, opts, counters, scratch) {
  const metaR = opts.metaR ?? 85;
  const metaG = opts.metaG ?? 205;
  const notDecoded = !img || !img.complete || !img.naturalWidth || !img.naturalHeight;
  const effRect = (rect && rect.width >= 2 && rect.height >= 2) ? rect : opts.fallbackRect;
  if (!effRect || effRect.width < 2 || effRect.height < 2) return;

  const rx = (effRect.left - host.left) * scale;
  const ry = (effRect.top - host.top) * scale;
  const rw = effRect.width * scale;
  const rh = effRect.height * scale;
  if (rw < 2 || rh < 2) return;
  if (rx + rw < 0 || rx > c.canvas.width || ry + rh < 0 || ry > c.canvas.height) return;

  if (notDecoded) {
    counters.fallbackImages++;
    const col = opts.fallbackColor || '#22d3ee';
    c.save();
    fillEllipticalRadial(c, rx + rw * 0.5, ry + rh * 0.5, rw * 0.44, rh * 0.44, [
      [0, col + '55'],
      [0.55, col + '22'],
      [1, 'rgba(0,0,0,0)'],
    ]);
    c.restore();
    m.save();
    m.fillStyle = `rgb(${metaR}, ${Math.round(metaG * 0.7)}, 0)`;
    m.fillRect(rx + rw * 0.15, ry + rh * 0.15, rw * 0.7, rh * 0.7);
    m.restore();
    return;
  }

  counters.decodedImages++;
  const sw = Math.max(2, Math.ceil(rw));
  const sh = Math.max(2, Math.ceil(rh));
  if (scratch.width !== sw || scratch.height !== sh) {
    scratch.width = sw;
    scratch.height = sh;
  }
  const sg = scratch.getContext('2d');
  if (!sg) return;
  sg.clearRect(0, 0, sw, sh);

  const cs = getComputedStyle(img);
  const fit = cs.objectFit || 'fill';
  const [posX, posY] = parseObjectPos(cs.objectPosition);
  const natRatio = img.naturalWidth / img.naturalHeight;
  const boxRatio = rw / rh;

  let drawW = rw;
  let drawH = rh;
  let offX = 0;
  let offY = 0;
  if (fit === 'contain' || fit === 'scale-down') {
    if (natRatio > boxRatio) {
      drawW = rw;
      drawH = rw / natRatio;
    } else {
      drawH = rh;
      drawW = rh * natRatio;
    }
    offX = (rw - drawW) * posX;
    offY = (rh - drawH) * posY;
  } else if (fit === 'cover') {
    if (natRatio > boxRatio) {
      drawH = rh;
      drawW = rh * natRatio;
    } else {
      drawW = rw;
      drawH = rw / natRatio;
    }
    offX = (rw - drawW) * posX;
    offY = (rh - drawH) * posY;
  }

  sg.save();
  try {
    sg.drawImage(img, offX, offY, drawW, drawH);
  } catch {
    counters.decodedImages--;
    counters.fallbackImages++;
    sg.restore();
    return;
  }
  sg.restore();

  if (opts.hMask) applyLinearMask(sg, sw, sh, true, opts.hMask);
  if (opts.vMask) applyLinearMask(sg, sw, sh, false, opts.vMask);

  c.drawImage(scratch, rx, ry, sw, sh);

  // Stamp exact masked alpha footprint into metaCv as artwork bucket (bucket 1).
  sg.save();
  sg.globalCompositeOperation = 'source-in';
  sg.fillStyle = `rgb(${metaR}, ${metaG}, 0)`;
  sg.fillRect(0, 0, sw, sh);
  sg.restore();
  m.drawImage(scratch, rx, ry, sw, sh);
}

function drawDomText(c, m, rootEl, host, scale, opts = {}) {
  if (!rootEl) return;
  const rootCs = getComputedStyle(rootEl);
  if (rootCs.display === 'none' || rootCs.visibility === 'hidden' || parseFloat(rootCs.opacity) <= 0.01) return;

  const walker = document.createTreeWalker(rootEl, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let node;
  while ((node = walker.nextNode())) {
    const raw = node.textContent;
    if (!raw || !raw.trim()) continue;
    const parent = node.parentElement;
    if (!parent) continue;
    const pcs = getComputedStyle(parent);
    if (pcs.display === 'none' || pcs.visibility === 'hidden') continue;
    const alpha = parseFloat(pcs.opacity);
    if (!Number.isFinite(alpha) || alpha <= 0.01) continue;

    range.selectNodeContents(node);
    const rects = range.getClientRects();
    if (!rects.length) continue;

    const fontSize = parseFloat(pcs.fontSize) || 14;
    const scaledSize = fontSize * scale;
    const fontStr = `${pcs.fontStyle} ${pcs.fontWeight} ${scaledSize.toFixed(2)}px ${pcs.fontFamily}`;
    const lsRaw = pcs.letterSpacing;
    const lsPx = lsRaw && lsRaw !== 'normal' ? parseFloat(lsRaw) * scale : 0;
    const transformText = s => {
      if (pcs.textTransform === 'uppercase') return s.toUpperCase();
      if (pcs.textTransform === 'lowercase') return s.toLowerCase();
      return s;
    };

    const drawLine = (text, left, top, height) => {
      const lx = (left - host.left) * scale;
      const ly = (top - host.top) * scale;
      const lh = height * scale;
      if (lx > c.canvas.width || ly > c.canvas.height || ly + lh < 0) return;

      c.save();
      c.font = fontStr;
      if ('letterSpacing' in c) c.letterSpacing = lsPx ? `${lsPx.toFixed(2)}px` : '0px';
      c.textAlign = 'left';
      c.textBaseline = 'alphabetic';
      c.fillStyle = pcs.color;
      c.globalAlpha = clamp(alpha, 0, 1);
      if (opts.shadowColor && opts.shadowBlur) {
        c.shadowColor = opts.shadowColor;
        c.shadowBlur = opts.shadowBlur * scale;
      }
      const metrics = c.measureText(text);
      const asc = metrics.fontBoundingBoxAscent || scaledSize * 0.8;
      const desc = metrics.fontBoundingBoxDescent || scaledSize * 0.2;
      const baseline = ly + lh * (asc / Math.max(1, asc + desc));
      c.fillText(text, lx, baseline);
      c.restore();

      m.save();
      m.font = fontStr;
      if ('letterSpacing' in m) m.letterSpacing = lsPx ? `${lsPx.toFixed(2)}px` : '0px';
      m.textAlign = 'left';
      m.textBaseline = 'alphabetic';
      m.fillStyle = 'rgb(255, 255, 0)';
      m.fillText(text, lx, baseline);
      m.restore();
    };

    if (rects.length === 1) {
      const r = rects[0];
      const text = transformText(raw.trim());
      if (text) drawLine(text, r.left, r.top, r.height);
    } else {
      // Multi-line wrapped text: group individual word bounding rects onto their exact visual lines.
      const lines = [];
      const tol = Math.max(3, fontSize * 0.45);
      for (const match of raw.matchAll(/\S+/g)) {
        const start = match.index;
        const end = start + match[0].length;
        range.setStart(node, start);
        range.setEnd(node, end);
        const wr = range.getBoundingClientRect();
        if (wr.width < 0.5 || wr.height < 0.5) continue;
        const last = lines[lines.length - 1];
        if (last && Math.abs(wr.top - last.top) < tol) {
          last.words.push(match[0]);
          last.left = Math.min(last.left, wr.left);
          last.height = Math.max(last.height, wr.height);
        } else {
          lines.push({ left: wr.left, top: wr.top, height: wr.height, words: [match[0]] });
        }
      }
      for (const line of lines) {
        drawLine(transformText(line.words.join(' ')), line.left, line.top, line.height);
      }
    }
  }
}

export function predecodeD2bImages(container, onAnyLoad) {
  if (!container) return () => {};
  const imgs = [...container.querySelectorAll('.setup-hero__amy-img, .setup-stage__img--default, .hw-card__img')];
  const listeners = [];
  let timer = 0;
  let disposed = false;

  const scheduleLoad = () => {
    if (disposed || !onAnyLoad) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = 0;
      if (!disposed) onAnyLoad();
    }, 100);
  };

  for (const img of imgs) {
    if (img.complete && img.naturalWidth > 0) {
      img.decode?.().catch(() => {});
    } else {
      const fn = () => {
        img.decode?.().catch(() => {});
        scheduleLoad();
      };
      img.addEventListener('load', fn, { once: true });
      listeners.push([img, fn]);
    }
  }

  return () => {
    disposed = true;
    if (timer) clearTimeout(timer);
    timer = 0;
    for (const [img, fn] of listeners) img.removeEventListener('load', fn);
    listeners.length = 0;
  };
}

export function buildD2bMosaicTargets(container, canvasEl, count, { seed = 44211, mobile = false } = {}) {
  const t0 = performance.now();
  const hostEl = canvasEl && canvasEl.getBoundingClientRect().width > 1 ? canvasEl : container;
  const host = hostEl.getBoundingClientRect();
  const W = Math.max(1, host.width);
  const H = Math.max(1, host.height);
  const scale = Math.min(1, 1024 / W);
  const cw = Math.max(64, Math.round(W * scale));
  const ch = Math.max(64, Math.round(H * scale));
  const isCompactMobile = W <= 760 || mobile;

  const colorCv = document.createElement('canvas');
  colorCv.width = cw;
  colorCv.height = ch;
  const c = colorCv.getContext('2d', { willReadFrequently: true });

  const metaCv = document.createElement('canvas');
  metaCv.width = cw;
  metaCv.height = ch;
  const m = metaCv.getContext('2d', { willReadFrequently: true });
  const scratch = document.createElement('canvas');

  const counters = { decodedImages: 0, fallbackImages: 0 };

  if (!c || !m) {
    return null;
  }

  // 1. Page background (.amy-about.setup-construction)
  const bgGrad = c.createLinearGradient(0, 0, 0, ch);
  bgGrad.addColorStop(0, '#060d24');
  bgGrad.addColorStop(1, '#030714');
  c.fillStyle = bgGrad;
  c.fillRect(0, 0, cw, ch);

  fillEllipticalRadial(c, cw * 0.14, ch * 0.16, cw * 0.48, ch * 0.42, [
    [0, 'rgba(168, 85, 247, 0.20)'],
    [0.68, 'rgba(168, 85, 247, 0)'],
  ]);
  fillEllipticalRadial(c, cw * 0.86, ch * 0.18, cw * 0.46, ch * 0.42, [
    [0, 'rgba(34, 211, 238, 0.17)'],
    [0.68, 'rgba(34, 211, 238, 0)'],
  ]);
  fillEllipticalRadial(c, cw * 0.54, ch * 0.92, cw * 0.38, ch * 0.36, [
    [0, 'rgba(236, 72, 153, 0.11)'],
    [0.70, 'rgba(236, 72, 153, 0)'],
  ]);
  fillEllipticalRadial(c, cw * 0.88, ch * 0.82, cw * 0.30, ch * 0.26, [
    [0, 'rgba(46, 230, 168, 0.08)'],
    [0.68, 'rgba(46, 230, 168, 0)'],
  ]);

  m.fillStyle = 'rgb(0, 35, 0)';
  m.fillRect(0, 0, cw, ch);

  // 2. Hero container (.setup-hero)
  const heroEl = container.querySelector('.setup-hero');
  if (heroEl) {
    const hr = heroEl.getBoundingClientRect();
    if (hr.width > 4 && hr.height > 4) {
      const hx = (hr.left - host.left) * scale;
      const hy = (hr.top - host.top) * scale;
      const hw = hr.width * scale;
      const hh = hr.height * scale;
      const hRad = (parseFloat(getComputedStyle(heroEl).borderTopLeftRadius) || 18) * scale;

      c.save();
      roundedRectPath(c, hx, hy, hw, hh, hRad);
      c.clip();

      // 165deg linear gradient inside hero
      const hGrad = c.createLinearGradient(hx, hy, hx + hw * 0.26, hy + hh);
      hGrad.addColorStop(0, '#03091a');
      hGrad.addColorStop(0.56, '#020611');
      hGrad.addColorStop(1, '#030816');
      c.fillStyle = hGrad;
      c.fillRect(hx, hy, hw, hh);

      fillEllipticalRadial(c, hx + hw * 0.18, hy + hh * 0.50, hw * 0.38, hh * 0.76, [
        [0, 'rgba(34, 211, 238, 0.10)'],
        [0.70, 'rgba(34, 211, 238, 0)'],
      ]);
      fillEllipticalRadial(c, hx + hw * 0.82, hy + hh * 0.50, hw * 0.38, hh * 0.76, [
        [0, 'rgba(168, 85, 247, 0.11)'],
        [0.70, 'rgba(168, 85, 247, 0)'],
      ]);
      fillEllipticalRadial(c, hx + hw * 0.50, hy + hh * 0.44, hw * 0.34, hh * 0.62, [
        [0, 'rgba(56, 189, 248, 0.05)'],
        [0.72, 'rgba(56, 189, 248, 0)'],
      ]);

      m.save();
      roundedRectPath(m, hx, hy, hw, hh, hRad);
      m.clip();
      m.fillStyle = 'rgb(0, 65, 0)';
      m.fillRect(hx, hy, hw, hh);

      // Hero AMY soft glow behind cutout (hidden on mobile <= 760px)
      const glowEl = heroEl.querySelector('.setup-hero__glow');
      if (glowEl && getComputedStyle(glowEl).display !== 'none') {
        const gr = glowEl.getBoundingClientRect();
        const gx = (gr.left - host.left) * scale;
        const gy = (gr.top - host.top) * scale;
        const gw = gr.width * scale;
        const gh = gr.height * scale;
        fillEllipticalRadial(c, gx + gw * 0.46, gy + gh * 0.42, gw * 0.54, gh * 0.58, [
          [0, 'rgba(34, 211, 238, 0.22)'],
          [0.68, 'rgba(34, 211, 238, 0)'],
        ]);
        fillEllipticalRadial(c, gx + gw * 0.60, gy + gh * 0.54, gw * 0.50, gh * 0.52, [
          [0, 'rgba(192, 132, 252, 0.18)'],
          [0.72, 'rgba(192, 132, 252, 0)'],
        ]);
      }

      // AMY cutout image with exact CSS fade masks
      const amyImg = heroEl.querySelector('.setup-hero__amy-img');
      if (amyImg) {
        drawMaskedImage(c, m, amyImg, amyImg.getBoundingClientRect(), host, scale, {
          fallbackRect: heroEl.querySelector('.setup-hero__amy')?.getBoundingClientRect(),
          vMask: isCompactMobile
            ? [[0, 1], [0.60, 1], [0.80, 0.5], [0.99, 0], [1, 0]]
            : [[0, 1], [0.62, 1], [0.80, 0.56], [0.99, 0], [1, 0]],
          hMask: isCompactMobile
            ? [[0, 0], [0.22, 0], [0.32, 1], [0.68, 1], [0.78, 0], [1, 0]]
            : [[0, 0], [0.23, 0], [0.32, 1], [0.68, 1], [0.77, 0], [1, 0]],
          fallbackColor: '#c084fc',
          metaR: 85,
          metaG: 210,
        }, counters, scratch);
      }

      // PC render (or active item stage render if hovered/focused)
      const stageEl = heroEl.querySelector('.setup-stage');
      const itemActive = stageEl?.classList.contains('is-item-active');
      const stageImg = itemActive
        ? heroEl.querySelector('.setup-stage__img--item')
        : heroEl.querySelector('.setup-stage__img--default');
      if (stageImg) {
        drawMaskedImage(c, m, stageImg, stageImg.getBoundingClientRect(), host, scale, itemActive
          ? {
              fallbackRect: stageEl?.getBoundingClientRect(),
              hMask: [[0, 0], [0.18, 1], [0.82, 1], [1, 0]],
              vMask: [[0, 0], [0.16, 1], [0.78, 1], [1, 0]],
              fallbackColor: '#22d3ee',
              metaR: 85,
              metaG: 205,
            }
          : {
              fallbackRect: stageEl?.getBoundingClientRect(),
              hMask: isCompactMobile
                ? [[0, 0], [0.33, 0], [0.41, 0.6], [0.48, 1], [0.94, 1], [1, 0]]
                : [[0, 0], [0.30, 0], [0.39, 0.58], [0.47, 1], [0.94, 1], [1, 0]],
              vMask: isCompactMobile
                ? [[0, 0], [0.16, 1], [0.80, 1], [1, 0]]
                : [[0, 0], [0.18, 1], [0.78, 1], [1, 0]],
              fallbackColor: '#22d3ee',
              metaR: 85,
              metaG: 205,
            }, counters, scratch);
      }

      // Hero top neon bar (::before)
      const barX0 = hx + hw * 0.16;
      const barX1 = hx + hw * 0.84;
      const barH = Math.max(1.5 * scale, 1.2);
      const topBarGrad = c.createLinearGradient(barX0, hy, barX1, hy);
      topBarGrad.addColorStop(0, 'rgba(192,132,252,0)');
      topBarGrad.addColorStop(0.25, '#c084fc');
      topBarGrad.addColorStop(0.50, '#22d3ee');
      topBarGrad.addColorStop(0.75, '#2ee6a8');
      topBarGrad.addColorStop(1, 'rgba(46,230,168,0)');
      c.fillStyle = topBarGrad;
      c.fillRect(barX0, hy, barX1 - barX0, barH);
      m.fillStyle = 'rgb(170, 235, 0)';
      m.fillRect(barX0, hy, barX1 - barX0, Math.max(2, barH * 1.4));

      // Hero copy texts
      drawDomText(c, m, heroEl.querySelector('.setup-hero__overline'), host, scale);
      drawDomText(c, m, heroEl.querySelector('.setup-hero__display'), host, scale, {
        shadowColor: 'rgba(34, 211, 238, 0.22)',
        shadowBlur: 24,
      });
      drawDomText(c, m, heroEl.querySelector('.setup-hero__sub'), host, scale);
      drawDomText(c, m, heroEl.querySelector('.setup-hero__lead'), host, scale);

      m.restore();
      c.restore();

      // Hero rounded border
      c.save();
      roundedRectPath(c, hx + 0.5, hy + 0.5, hw - 1, hh - 1, hRad);
      c.strokeStyle = 'rgba(125, 211, 252, 0.24)';
      c.lineWidth = Math.max(1, scale);
      c.stroke();
      c.restore();

      m.save();
      roundedRectPath(m, hx + 0.5, hy + 0.5, hw - 1, hh - 1, hRad);
      m.strokeStyle = 'rgb(170, 235, 0)';
      m.lineWidth = Math.max(1.5, 1.5 * scale);
      m.stroke();
      m.restore();
    }
  }

  // 3. Desktop row headers (.setup-row__head)
  for (const head of container.querySelectorAll('.setup-row__head')) {
    if (getComputedStyle(head).display === 'none') continue;
    const r = head.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    if (r.bottom < host.top || r.top > host.bottom) continue;

    drawDomText(c, m, head.querySelector('.setup-row__label'), host, scale);
    drawDomText(c, m, head.querySelector('.setup-row__count'), host, scale);

    const rule = head.querySelector('.setup-row__rule');
    if (rule) {
      const rr = rule.getBoundingClientRect();
      if (rr.width > 2) {
        const rx = (rr.left - host.left) * scale;
        const ry = (rr.top - host.top) * scale;
        const rw = rr.width * scale;
        const ruleGrad = c.createLinearGradient(rx, ry, rx + rw, ry);
        ruleGrad.addColorStop(0, 'rgba(192, 132, 252, 0.34)');
        ruleGrad.addColorStop(0.5, 'rgba(34, 211, 238, 0.22)');
        ruleGrad.addColorStop(1, 'rgba(34, 211, 238, 0)');
        c.fillStyle = ruleGrad;
        c.fillRect(rx, ry, rw, Math.max(1, scale));
        m.fillStyle = 'rgb(170, 190, 0)';
        m.fillRect(rx, ry, rw, Math.max(1.5, scale));
      }
    }
  }

  // 4. Hardware cards (.hw-card) — only cards visible inside viewport & .setup-lower
  const lowerEl = container.querySelector('.setup-lower');
  const lowerRect = lowerEl ? lowerEl.getBoundingClientRect() : host;
  const visLeft = Math.max(host.left, lowerRect.left);
  const visRight = Math.min(host.right, lowerRect.right);
  const visTop = Math.max(host.top, lowerRect.top);
  const visBottom = Math.min(host.bottom, lowerRect.bottom);

  for (const card of container.querySelectorAll('.hw-card')) {
    const cr = card.getBoundingClientRect();
    if (cr.width < 4 || cr.height < 4) continue;
    if (cr.right <= visLeft + 1 || cr.left >= visRight - 1 || cr.bottom <= visTop + 1 || cr.top >= visBottom - 1) continue;

    const accentKey = getCardAccent(card);
    const accentHex = ACCENT_HEX[accentKey];
    const borderCol = ACCENT_BORDER[accentKey];

    const cx = (cr.left - host.left) * scale;
    const cy = (cr.top - host.top) * scale;
    const cwCard = cr.width * scale;
    const chCard = cr.height * scale;
    const cRad = (parseFloat(getComputedStyle(card).borderTopLeftRadius) || 14) * scale;

    c.save();
    roundedRectPath(c, cx, cy, cwCard, chCard, cRad);
    c.clip();

    const cardBg = c.createLinearGradient(cx, cy, cx, cy + chCard);
    cardBg.addColorStop(0, '#030816');
    cardBg.addColorStop(0.66, '#040b1e');
    cardBg.addColorStop(1, '#07112b');
    c.fillStyle = cardBg;
    c.fillRect(cx, cy, cwCard, chCard);

    m.save();
    roundedRectPath(m, cx, cy, cwCard, chCard, cRad);
    m.clip();
    m.fillStyle = 'rgb(0, 75, 0)';
    m.fillRect(cx, cy, cwCard, chCard);

    // Card render image
    const cardImg = card.querySelector('.hw-card__img');
    if (cardImg) {
      drawMaskedImage(c, m, cardImg, cardImg.getBoundingClientRect(), host, scale, {
        fallbackRect: card.querySelector('.hw-card__media')?.getBoundingClientRect(),
        hMask: [[0, 0], [0.15, 1], [0.85, 1], [1, 0]],
        vMask: [[0, 0], [0.14, 1], [0.80, 1], [1, 0]],
        fallbackColor: accentHex,
        metaR: 85,
        metaG: 205,
      }, counters, scratch);
    }

    // Status pin (.hw-card__status-pin)
    const pin = card.querySelector('.hw-card__status-pin');
    if (pin) {
      const dot = pin.querySelector('.hw-status__dot');
      if (dot) {
        const dr = dot.getBoundingClientRect();
        if (dr.width > 0.5) {
          const isMain = Boolean(pin.querySelector('.hw-status--main'));
          const dotColor = isMain ? '#2ee6a8' : '#c084fc';
          const dx = (dr.left + dr.width * 0.5 - host.left) * scale;
          const dy = (dr.top + dr.height * 0.5 - host.top) * scale;
          const drad = Math.max(1.8, dr.width * 0.5 * scale);
          c.save();
          c.shadowColor = dotColor;
          c.shadowBlur = 7 * scale;
          c.fillStyle = dotColor;
          c.beginPath();
          c.arc(dx, dy, drad, 0, Math.PI * 2);
          c.fill();
          c.restore();

          m.fillStyle = 'rgb(255, 255, 0)';
          m.beginPath();
          m.arc(dx, dy, drad + 1, 0, Math.PI * 2);
          m.fill();
        }
      }
      drawDomText(c, m, pin, host, scale);
    }

    // Card bottom info bar (.hw-card__info)
    const infoEl = card.querySelector('.hw-card__info');
    if (infoEl) {
      const ir = infoEl.getBoundingClientRect();
      const ix = (ir.left - host.left) * scale;
      const iy = (ir.top - host.top) * scale;
      const iw = ir.width * scale;
      const ih = ir.height * scale;
      const infoGrad = c.createLinearGradient(ix, iy, ix, iy + ih);
      infoGrad.addColorStop(0, 'rgba(4, 11, 30, 0)');
      infoGrad.addColorStop(0.26, 'rgba(7, 15, 38, 0.86)');
      infoGrad.addColorStop(1, 'rgba(8, 16, 40, 0.96)');
      c.fillStyle = infoGrad;
      c.fillRect(ix, iy, iw, ih);

      c.fillStyle = 'rgba(148, 197, 255, 0.06)';
      c.fillRect(ix, iy, iw, Math.max(1, scale));

      drawDomText(c, m, infoEl.querySelector('.hw-card__part'), host, scale);
      drawDomText(c, m, infoEl.querySelector('.hw-card__val'), host, scale);
      drawDomText(c, m, infoEl.querySelector('.hw-card__spec'), host, scale);
    }

    // Card top neon accent bar (::before)
    const cBarX0 = cx + cwCard * 0.14;
    const cBarX1 = cx + cwCard * 0.86;
    const cBarH = Math.max(1.5 * scale, 1.2);
    const cBarGrad = c.createLinearGradient(cBarX0, cy, cBarX1, cy);
    cBarGrad.addColorStop(0, 'rgba(0,0,0,0)');
    cBarGrad.addColorStop(0.5, accentHex);
    cBarGrad.addColorStop(1, 'rgba(0,0,0,0)');
    c.save();
    c.globalAlpha = 0.65;
    c.fillStyle = cBarGrad;
    c.fillRect(cBarX0, cy, cBarX1 - cBarX0, cBarH);
    c.restore();

    m.fillStyle = 'rgb(170, 235, 0)';
    m.fillRect(cBarX0, cy, cBarX1 - cBarX0, Math.max(2, cBarH * 1.4));

    m.restore();
    c.restore();

    // Card border
    c.save();
    roundedRectPath(c, cx + 0.5, cy + 0.5, cwCard - 1, chCard - 1, cRad);
    c.strokeStyle = borderCol;
    c.lineWidth = Math.max(1, scale);
    c.stroke();
    c.restore();

    m.save();
    roundedRectPath(m, cx + 0.5, cy + 0.5, cwCard - 1, chCard - 1, cRad);
    m.strokeStyle = 'rgb(170, 235, 0)';
    m.lineWidth = Math.max(1.5, 1.5 * scale);
    m.stroke();
    m.restore();
  }

  // 5. Mobile navigation bar (.setup-mobile-nav)
  const mobNav = container.querySelector('.setup-mobile-nav');
  if (mobNav && getComputedStyle(mobNav).display !== 'none') {
    for (const btn of mobNav.querySelectorAll('.setup-mobile-nav__btn')) {
      const br = btn.getBoundingClientRect();
      if (br.width < 2 || br.height < 2) continue;
      const bx = (br.left - host.left) * scale;
      const by = (br.top - host.top) * scale;
      const bw = br.width * scale;
      const bh = br.height * scale;
      const bRad = 12 * scale;
      c.save();
      roundedRectPath(c, bx, by, bw, bh, bRad);
      c.fillStyle = 'rgba(9, 18, 44, 0.84)';
      c.fill();
      c.strokeStyle = 'rgba(125, 211, 252, 0.30)';
      c.lineWidth = Math.max(1, scale);
      c.stroke();
      c.restore();

      m.save();
      roundedRectPath(m, bx, by, bw, bh, bRad);
      m.fillStyle = 'rgb(0, 90, 0)';
      m.fill();
      m.strokeStyle = 'rgb(170, 220, 0)';
      m.lineWidth = Math.max(1.5, scale);
      m.stroke();
      m.restore();
      drawDomText(c, m, btn, host, scale);
    }
    drawDomText(c, m, mobNav.querySelector('.setup-mobile-nav__status'), host, scale);
  }

  // 6. Compute importance weights from color + semantic metadata
  const colorData = c.getImageData(0, 0, cw, ch).data;
  const metaData = m.getImageData(0, 0, cw, ch).data;
  const pixelCount = cw * ch;
  const lumas = new Float32Array(pixelCount);
  const weights = new Float32Array(pixelCount);
  const buckets = new Uint8Array(pixelCount);

  for (let p = 0; p < pixelCount; p++) {
    const o = p * 4;
    lumas[p] = (0.2126 * colorData[o] + 0.7152 * colorData[o + 1] + 0.0722 * colorData[o + 2]) / 255;
  }

  let totalWeight = 0;
  for (let y = 0; y < ch; y++) {
    const rowOff = y * cw;
    const nextRowOff = Math.min(ch - 1, y + 1) * cw;
    for (let x = 0; x < cw; x++) {
      const p = rowOff + x;
      const o = p * 4;
      const r = colorData[o];
      const g = colorData[o + 1];
      const b = colorData[o + 2];
      const luma = lumas[p];
      const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
      const lRight = lumas[rowOff + Math.min(cw - 1, x + 1)];
      const lDown = lumas[nextRowOff + x];
      const grad = Math.abs(luma - lRight) + Math.abs(luma - lDown);

      const metaR = metaData[o];
      const sem = metaData[o + 1] / 255;
      const bucket = metaR > 212 ? 3 : metaR > 127 ? 2 : metaR > 42 ? 1 : 0;
      buckets[p] = bucket;

      let w;
      if (bucket === 3) {
        w = 2.6 + 2.4 * luma + 1.8 * grad;
      } else if (bucket === 2) {
        w = 1.6 + 2.0 * (luma + chroma) + 1.4 * grad;
      } else if (bucket === 1) {
        w = 0.55 + 2.1 * Math.pow(luma, 0.7) + 1.7 * chroma + 2.5 * grad;
      } else {
        w = 0.16 + 0.35 * sem + 0.9 * (luma + chroma) + 1.2 * grad;
      }
      weights[p] = w;
      totalWeight += w;
    }
  }

  // 7. Serpentine stratified error-diffusion sampling (zero Monte-Carlo clumping)
  const rand = mulberry32(seed);
  const K = totalWeight > 0 ? count / totalWeight : 0;
  const cssPerPx = 1 / scale;

  const tmpTx = new Float32Array(count);
  const tmpTy = new Float32Array(count);
  const tmpSize = new Float32Array(count);
  const tmpBucket = new Uint8Array(count);
  const tmpR = new Float32Array(count);
  const tmpG = new Float32Array(count);
  const tmpB = new Float32Array(count);
  const bucketCounts = [0, 0, 0, 0];

  let emitted = 0;
  let acc = rand() * 0.5;
  for (let y = 0; y < ch && emitted < count; y++) {
    const rev = (y & 1) === 1;
    for (let xi = 0; xi < cw && emitted < count; xi++) {
      const x = rev ? cw - 1 - xi : xi;
      const p = y * cw + x;
      const expected = weights[p] * K;
      acc += expected;
      // Stochastic dithered threshold breaks scanline moire on smooth surfaces while conserving local density.
      const thresh = 0.52 + (rand() - 0.5) * 0.92;
      if (acc >= thresh) {
        const n = Math.min(2, Math.max(1, Math.floor(acc + 0.5)), count - emitted);
        acc -= n;
        const o = p * 4;
        const cr = colorData[o] / 255;
        const cg = colorData[o + 1] / 255;
        const cb = colorData[o + 2] / 255;
        const bucket = buckets[p];
        const rho = Math.max(0.01, expected);
        const spacing = cssPerPx / Math.sqrt(rho);
        let sizePx;
        if (bucket === 3) sizePx = clamp(spacing * 1.32, 1.35, 2.35);
        else if (bucket === 2) sizePx = clamp(spacing * 1.40, 1.45, 2.55);
        else if (bucket === 1) sizePx = clamp(spacing * 1.46, 1.55, 2.85);
        else sizePx = clamp(spacing * 1.65, 2.65, 4.55);

        const jitter = bucket === 0 ? 1.25 : 1.05;
        for (let k = 0; k < n; k++) {
          tmpTx[emitted] = clamp((x + 0.5 + (rand() - 0.5) * jitter) / cw, 0, 1);
          tmpTy[emitted] = clamp((y + 0.5 + (rand() - 0.5) * jitter) / ch, 0, 1);
          tmpSize[emitted] = sizePx;
          tmpBucket[emitted] = bucket;
          tmpR[emitted] = cr;
          tmpG[emitted] = cg;
          tmpB[emitted] = cb;
          bucketCounts[bucket]++;
          emitted++;
        }
      }
    }
  }

  // Fill any residual slots deterministically across high-priority pixels
  if (emitted < count) {
    const stride = Math.max(1, Math.floor(pixelCount / Math.max(1, count - emitted)));
    let p = Math.floor(rand() * stride);
    while (emitted < count) {
      const idx = p % pixelCount;
      const x = idx % cw;
      const y = (idx / cw) | 0;
      const o = idx * 4;
      const bucket = buckets[idx];
      tmpTx[emitted] = clamp((x + 0.5 + (rand() - 0.5) * 0.8) / cw, 0, 1);
      tmpTy[emitted] = clamp((y + 0.5 + (rand() - 0.5) * 0.8) / ch, 0, 1);
      tmpSize[emitted] = bucket === 0 ? 3.0 : 1.75;
      tmpBucket[emitted] = bucket;
      tmpR[emitted] = colorData[o] / 255;
      tmpG[emitted] = colorData[o + 1] / 255;
      tmpB[emitted] = colorData[o + 2] / 255;
      bucketCounts[bucket]++;
      emitted++;
      p += stride;
    }
  }

  // 8. 4-bucket O(N) draw-order sort (backdrop -> artwork -> borders -> crisp text on top)
  const offsets = [
    0,
    bucketCounts[0],
    bucketCounts[0] + bucketCounts[1],
    bucketCounts[0] + bucketCounts[1] + bucketCounts[2],
  ];
  const targets = new Float32Array(count * 4);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const b = tmpBucket[i];
    const dst = offsets[b]++;
    targets[dst * 4] = tmpTx[i];
    targets[dst * 4 + 1] = tmpTy[i];
    targets[dst * 4 + 2] = tmpSize[i];
    targets[dst * 4 + 3] = b / 3;
    colors[dst * 3] = tmpR[i];
    colors[dst * 3 + 1] = tmpG[i];
    colors[dst * 3 + 2] = tmpB[i];
  }

  // 9. Downscaled D2b texture canvas for TUNNEL_VERT color convergence (uD2bTex)
  const tw = isCompactMobile ? 256 : 512;
  const th = isCompactMobile ? 512 : 320;
  const texCanvas = document.createElement('canvas');
  texCanvas.width = tw;
  texCanvas.height = th;
  const tg = texCanvas.getContext('2d');
  if (tg) {
    tg.drawImage(colorCv, 0, 0, tw, th);
  }

  return {
    targets,
    colors,
    texCanvas,
    stats: {
      sampledCount: count,
      cw,
      ch,
      decodedImages: counters.decodedImages,
      fallbackImages: counters.fallbackImages,
      buildMs: Number((performance.now() - t0).toFixed(2)),
      bucketCounts,
    },
  };
}
