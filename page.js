// The page works without this file. It adds the moving light, the route that follows a question, and the tabs.
(() => {
  document.documentElement.classList.add('js');
  const $ = (selector, within = document) => within.querySelector(selector);
  const $$ = (selector, within = document) => [...within.querySelectorAll(selector)];
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));

  /** The colors of the five ways, from light to deep. */
  const COLORS = {
    p1: ['#38b6ff', '#1f7fe8'],
    p2: ['#a78bfa', '#7a5cf0'],
    p3: ['#ec86cf', '#d04bb4'],
    p4: ['#ffa45c', '#f2683a'],
    p5: ['#3cc9c4', '#17a3a6'],
  };

  // Motion: off for people who asked their system for less of it, and with the button at the end of the page.
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let moving = !still.matches;
  const onMotion = new Set();
  const setMoving = (on) => {
    moving = on;
    for (const tell of onMotion) tell();
  };
  still.addEventListener('change', () => setMoving(!still.matches));

  // ---- Strands of light -------------------------------------------------------------------------------------------

  const mix = (a, b, u) => a + (b - a) * u;
  const alpha = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgb(${n >> 16} ${(n >> 8) & 255} ${n & 255} / ${a})`;
  };

  /** A soft round light, drawn once for each color. */
  const glows = new Map();
  const glowOf = (color) => {
    if (glows.has(color)) return glows.get(color);
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const x = c.getContext('2d');
    const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgb(255 255 255 / 1)');
    g.addColorStop(0.16, alpha(color, 0.95));
    g.addColorStop(0.45, alpha(color, 0.28));
    g.addColorStop(1, alpha(color, 0));
    x.fillStyle = g;
    x.fillRect(0, 0, 64, 64);
    glows.set(color, c);
    return c;
  };

  /**
   * Bundles of fine lines from one place to another, with lights that travel along them.
   * `curvesOf` says where they run, and is asked again whenever the page changes its size.
   */
  class Strands {
    constructor(canvas, curvesOf, { comets, lines = 13, near = [] } = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.curvesOf = curvesOf;
      this.comets = comets ?? ((now) => this.stream(now));
      this.lines = lines;
      this.seen = false;
      this.frame = this.frame.bind(this);
      // What stands `near` can push the ends of the strands away without a change of the canvas.
      const sizes = new ResizeObserver(() => this.measure());
      for (const el of [canvas, ...near]) sizes.observe(el);
      new IntersectionObserver(([entry]) => {
        this.seen = entry.isIntersecting;
        this.wake();
      }).observe(canvas);
      onMotion.add(() => this.wake());
      document.fonts?.ready.then(() => this.measure());
    }

    measure() {
      const box = this.canvas.getBoundingClientRect();
      if (!box.width) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      this.width = box.width;
      this.height = box.height;
      this.canvas.width = Math.round(box.width * scale);
      this.canvas.height = Math.round(box.height * scale);
      this.ctx.setTransform(scale, 0, 0, scale, 0, 0);
      this.curves = this.curvesOf(box).map((curve, i) => this.prepare(curve, i));
      this.draw(performance.now());
    }

    /** Points along the curve and the direction across it, so a frame only has to move the lines. */
    prepare(curve, index) {
      const { from, to, bend = 0.5, across = 'x', colors, spread = 24, open = false } = curve;
      const [leave, arrive] = [bend, curve.arrive ?? bend];
      const steps = 48;
      const [x0, y0] = from;
      const [x1, y1] = to;
      const c1 = across === 'x' ? [mix(x0, x1, leave), y0] : [x0, mix(y0, y1, leave)];
      const c2 = across === 'x' ? [mix(x1, x0, arrive), y1] : [x1, mix(y1, y0, arrive)];
      const points = [];
      for (let s = 0; s <= steps; s++) {
        const u = s / steps;
        const v = 1 - u;
        const at = (k) => v * v * v * from[k] + 3 * v * v * u * c1[k] + 3 * v * u * u * c2[k] + u * u * u * to[k];
        const turn = (k) => 3 * v * v * (c1[k] - from[k]) + 6 * v * u * (c2[k] - c1[k]) + 3 * u * u * (to[k] - c2[k]);
        const [dx, dy] = [turn(0), turn(1)];
        const length = Math.hypot(dx, dy) || 1;
        points.push([at(0), at(1), -dy / length, dx / length]);
      }
      const paint = this.ctx.createLinearGradient(x0, y0, x1, y1);
      paint.addColorStop(0, curve.start ?? '#cfe6ff');
      paint.addColorStop(0.42, colors[0]);
      paint.addColorStop(1, colors[1]);
      const lines = Array.from({ length: curve.lines ?? this.lines }, (_, i, all = curve.lines ?? this.lines) => ({
        side: all > 1 ? (i / (all - 1)) * 2 - 1 : 0,
        phase: (i * 2.399 + index * 1.7) % 6.283,
        light: 0.13 + 0.4 * Math.abs(Math.sin(i * 4.7 + index)),
      }));
      return { ...curve, points, paint, lines, spread, open };
    }

    /** A place on the curve, for a light on its way. */
    place(curve, u) {
      const at = Math.max(0, Math.min(1, u)) * (curve.points.length - 1);
      const i = Math.min(Math.floor(at), curve.points.length - 2);
      const [a, b] = [curve.points[i], curve.points[i + 1]];
      return [mix(a[0], b[0], at - i), mix(a[1], b[1], at - i)];
    }

    /** Lights that keep coming, each strand at its own pace. */
    stream(now) {
      const list = [];
      this.curves.forEach((curve, i) => {
        const pace = curve.pace ?? 3600 + i * 420;
        for (let k = 0; k < 2; k++) {
          const turn = now / pace + k * 0.5 + i * 0.37;
          const u = (turn % 1) * 1.35;
          if (u <= 1) list.push({ curve: i, u, back: false });
          else if (curve.hit && this.last?.[`${i}/${k}`] !== Math.floor(turn)) {
            this.last = { ...this.last, [`${i}/${k}`]: Math.floor(turn) };
            curve.hit();
          }
        }
      });
      return list;
    }

    draw(now) {
      const { ctx } = this;
      if (!this.curves) return;
      ctx.clearRect(0, 0, this.width, this.height);
      ctx.globalCompositeOperation = 'lighter';
      const t = now / 1000;
      for (const curve of this.curves) {
        const strength = curve.strength ?? 1;
        ctx.strokeStyle = curve.paint;
        ctx.lineCap = 'round';
        for (const [width, light] of [
          [22, 0.012],
          [17, 0.014],
          [12, 0.018],
          [8, 0.026],
          [4, 0.045],
        ]) {
          ctx.globalAlpha = light * strength;
          ctx.lineWidth = width;
          ctx.beginPath();
          curve.points.forEach(([x, y], s) => (s ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
          ctx.stroke();
        }
        ctx.lineWidth = 1.1;
        for (const line of curve.lines) {
          ctx.globalAlpha = line.light * strength;
          ctx.beginPath();
          const last = curve.points.length - 1;
          curve.points.forEach(([x, y, nx, ny], s) => {
            const u = s / last;
            const belly = curve.open ? Math.pow(1 - u, 0.8) : Math.sin(Math.PI * u);
            const sway = 0.72 + 0.28 * Math.sin(t * 0.55 + line.phase + u * 3.4);
            const off =
              line.side * curve.spread * belly * sway + Math.sin(t * 0.8 + line.phase * 2 + u * 7) * 2.2 * belly;
            const px = x + nx * off;
            const py = y + ny * off;
            if (s) ctx.lineTo(px, py);
            else ctx.moveTo(px, py);
          });
          ctx.stroke();
        }
      }
      for (const { curve: i, u, back, size = 1 } of this.comets(now)) {
        const curve = this.curves[i];
        if (!curve) continue;
        const glow = glowOf(back ? '#9fb6ff' : curve.colors[0]);
        for (let k = 11; k >= 0; k--) {
          const [x, y] = this.place(curve, u + (back ? 1 : -1) * k * 0.013);
          const r = (k ? 9 - k * 0.55 : 19) * size;
          ctx.globalAlpha = k ? 0.42 * (1 - k / 12) : 1;
          ctx.drawImage(glow, x - r, y - r, r * 2, r * 2);
        }
      }
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
    }

    frame(now) {
      this.running = false;
      if (!this.seen || !moving) return;
      this.draw(now);
      this.wake();
    }

    wake() {
      if (this.running || !this.seen || !moving) return;
      this.running = true;
      requestAnimationFrame(this.frame);
    }
  }

  /** The middle of one side of an element, inside a canvas. */
  const sideOf = (el, box, side) => {
    const r = el.getBoundingClientRect();
    const x = side === 'left' ? r.left : side === 'right' ? r.right : (r.left + r.right) / 2;
    const y = side === 'top' ? r.top : side === 'bottom' ? r.bottom : (r.top + r.bottom) / 2;
    return [x - box.left, y - box.top];
  };

  const hit = (el) => {
    if (!moving) return;
    el.classList.remove('hit');
    void el.offsetWidth;
    el.classList.add('hit');
    clearTimeout(el.hitUntil);
    el.hitUntil = setTimeout(() => el.classList.remove('hit'), 900);
  };

  const hero = $('.hero');
  new Strands(
    $('.strands', hero),
    (box) => {
      const from = $('.fan-from .tile', hero);
      const down = matchMedia('(max-width: 700px)').matches;
      const start = sideOf(from, box, down ? 'bottom' : 'right');
      const fan = $$('.fan-to', hero).map((to, i) => ({
        from: start,
        to: sideOf(to, box, down ? 'top' : 'left'),
        across: down ? 'y' : 'x',
        bend: down ? 0.6 : 0.56,
        spread: down ? 12 : 26,
        lines: down ? 9 : 15,
        colors: COLORS[`p${i + 1}`],
        hit: () => hit(to),
      }));
      // The question comes from below. It stays under the words, and faint.
      const come = down
        ? []
        : [
            {
              from: [-0.06 * box.width, box.height * 1.02],
              to: sideOf(from, box, 'left'),
              bend: 0.94,
              arrive: 0.24,
              spread: 120,
              open: true,
              lines: 22,
              strength: 0.56,
              pace: 5200,
              start: '#0b6bd3',
              colors: ['#4b7dff', '#cfe6ff'],
            },
          ];
      return [...fan, ...come];
    },
    { near: [$('.hero-copy', hero), ...$$('.fan-to', hero)] },
  );

  const last = $('.last');
  new Strands($('.strands', last), (box) => {
    const small = box.width < 700;
    const { width: w } = box;
    const h = Math.min(box.height * 0.66, 640);
    return Object.values(COLORS).map((colors, i) => ({
      from: [-40, h * (0.1 + i * 0.2)],
      to: [w + 40, h * (0.92 - i * 0.19)],
      bend: 0.5,
      spread: small ? 26 : 60,
      lines: small ? 9 : 14,
      strength: 0.42,
      pace: 6400 + i * 700,
      start: colors[1],
      colors,
    }));
  });

  // ---- Tabs ---------------------------------------------------------------------------------------------------------

  /** Shows one panel at a time. Without this, all of them are there, one below the other. */
  const tabs = (list, onChoose = () => undefined) => {
    const all = $$('[role="tab"]', list);
    const choose = (tab, byHand = false) => {
      for (const t of all) {
        const on = t === tab;
        t.setAttribute('aria-selected', String(on));
        t.tabIndex = on ? 0 : -1;
        document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
      }
      onChoose(all.indexOf(tab), byHand);
    };
    list.addEventListener('click', (e) => {
      const tab = e.target.closest('[role="tab"]');
      if (tab) choose(tab, true);
    });
    list.addEventListener('keydown', (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      const to = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : null;
      if (!step && to === null) return;
      e.preventDefault();
      const next = all[to ?? (all.indexOf(document.activeElement) + step + all.length) % all.length];
      next.focus();
      choose(next, true);
    });
    choose(all[0]);
    return (i, byHand) => choose(all[i], byHand);
  };

  tabs($('.roles'));
  tabs($('.os'));

  // ---- The route that a question takes ------------------------------------------------------------------------------

  const show = $('.show');
  const stage = $('.stage', show);
  const shown = (el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed';
  const stops = () => $$('.stop', stage).filter(shown);
  let comet = null;
  const wires = new Strands(
    $('canvas', stage),
    (box) => {
      const down = getComputedStyle(stage).flexDirection === 'column';
      const colors = COLORS[`p${show.dataset.path}`];
      const tiles = stops().map((stop) => $('.tile', stop));
      return tiles.slice(1).map((tile, i) => {
        const [x0, y0] = sideOf(tiles[i], box, down ? 'bottom' : 'right');
        const [x1, y1] = sideOf(tile, box, down ? 'top' : 'left');
        return {
          from: down ? [x0, y0 + 7] : [x0 + 12, y0],
          to: down ? [x1, y1 - 7] : [x1 - 12, y1],
          across: down ? 'y' : 'x',
          colors,
          spread: down ? 7 : Math.min(15, (x1 - x0) / 9),
          lines: 9,
          start: '#cfe6ff',
        };
      });
    },
    { comets: () => (comet ? [comet] : []), near: $$('.stop', stage) },
  );

  let run = 0;
  let inView = false;
  let byHand = false;
  let round = 0;
  const asks = $('.question', stage);
  const answer = $('.reply', stage);
  const eyes = () => $$('.eye', stage).filter(shown);

  /** Moves a light along one wire. Ends early when another path was chosen. */
  const travel = (mine, wire, back) =>
    new Promise((done) => {
      const curve = wires.curves?.[wire];
      const length = curve ? Math.hypot(curve.to[0] - curve.from[0], curve.to[1] - curve.from[1]) : 0;
      const ms = Math.max(420, Math.min(1300, length * 2.6));
      let passed = 0;
      let before = null;
      const step = (now) => {
        if (mine !== run) return done(false);
        // Nobody looks, so it waits.
        if (inView && moving) passed += before ? Math.min(now - before, 60) : 0;
        before = now;
        const u = Math.min(1, passed / ms);
        const eased = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
        comet = { curve: wire, u: back ? 1 - eased : eased, back, size: 1.15 };
        if (u < 1) return requestAnimationFrame(step);
        comet = null;
        return done(true);
      };
      requestAnimationFrame(step);
    });

  const follow = async () => {
    const mine = ++run;
    const now = () => mine === run;
    comet = null;
    for (const eye of eyes()) eye.classList.toggle('lit', !moving);
    asks.classList.add('on');
    answer.classList.remove('on');
    if (!moving) return;
    const list = stops();
    const arrive = async (i, pause = 240) => {
      hit(list[i]);
      for (const eye of $$('.eye', list[i]).filter(shown)) eye.classList.add('lit');
      await wait(pause);
      return now();
    };
    await wait(900);
    if (!now()) return;
    if (!(await arrive(0, 120))) return;
    for (let i = 0; i < list.length - 1; i++) {
      if (!(await travel(mine, i, false)) || !(await arrive(i + 1, i === list.length - 2 ? 520 : 300))) return;
    }
    for (let i = list.length - 2; i >= 0; i--) {
      if (!(await travel(mine, i, true)) || !(await arrive(i, 160))) return;
    }
    asks.classList.remove('on');
    answer.classList.add('on');
    // Goes through all five once, but never away from somebody who chose one or reads one.
    do await wait(3600);
    while (now() && !byHand && round < 5 && show.matches(':hover, :focus-within'));
    if (!now()) return;
    if (!byHand && round < 5) choosePath(++round % 5);
    else follow();
  };

  const choosePath = tabs($('.picker'), (i, hand) => {
    byHand ||= Boolean(hand);
    show.dataset.path = String(i + 1);
    show.className = `show p${i + 1}`;
    wires.measure();
    follow();
  });
  onMotion.add(follow);
  new IntersectionObserver(([entry]) => (inView = entry.isIntersecting), { threshold: 0.25 }).observe(stage);

  /** From the opening, or from a link that somebody shared. */
  const fromAddress = () => {
    const n = /^#path-([1-5])$/.exec(location.hash)?.[1];
    if (!n) return;
    choosePath(Number(n) - 1, true);
    $('#paths').scrollIntoView();
  };
  addEventListener('hashchange', fromAddress);
  for (const link of $$('.fan-to')) {
    link.addEventListener('click', () => {
      if (link.hash === location.hash) fromAddress();
    });
  }
  fromAddress();

  // ---- One dot for each connector -------------------------------------------------------------------------------------

  const field = $('.field');
  const GROUPS = [
    [174, '#3cc9c4'],
    [49, '#38b6ff'],
    [1105, '#9d83ff'],
    [319, '#39435c'],
  ];
  const total = GROUPS.reduce((sum, [n]) => sum + n, 0);
  let grown = 0;
  const paintField = () => {
    const box = field.getBoundingClientRect();
    if (!box.width) return;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    field.width = Math.round(box.width * scale);
    field.height = Math.round(box.height * scale);
    const x = field.getContext('2d');
    x.scale(scale, scale);
    // The largest grid cell with which all of them fit
    let cell = Math.sqrt((box.width * box.height) / total);
    while (Math.floor(box.width / cell) * Math.floor(box.height / cell) < total) cell -= 0.02;
    const rows = Math.floor(box.height / cell);
    const columns = Math.ceil(total / rows);
    const wide = box.width / columns;
    let i = 0;
    for (const [n, color] of GROUPS) {
      x.fillStyle = color;
      for (let k = 0; k < n; k++, i++) {
        const u = Math.max(0, Math.min(1, grown * 1.5 - (i / total) * 0.5));
        if (!u) continue;
        const size = 1 - Math.pow(1 - u, 3);
        x.beginPath();
        x.arc((Math.floor(i / rows) + 0.5) * wide, ((i % rows) + 0.5) * cell, cell * 0.33 * size, 0, 7);
        x.fill();
      }
    }
  };
  const grow = () => {
    if (!moving) {
      grown = 1;
      return paintField();
    }
    const start = performance.now();
    const step = (now) => {
      grown = Math.min(1, (now - start) / 1700);
      paintField();
      if (grown < 1) requestAnimationFrame(step);
    };
    return requestAnimationFrame(step);
  };
  new ResizeObserver(paintField).observe(field);
  const watch = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return;
      watch.disconnect();
      grow();
    },
    { threshold: 0.3 },
  );
  watch.observe(field);

  // ---- Small things ---------------------------------------------------------------------------------------------------

  const bar = $('.bar');
  const parts = $$('main > section, .foot');
  const onScroll = () => {
    bar.classList.toggle('down', scrollY > 24);
    const below = parts.find((part) => part.getBoundingClientRect().bottom > 34);
    bar.classList.toggle('day', !below.classList.contains('night'));
  };
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll);
  onScroll();

  if (moving) {
    const rising = new IntersectionObserver(
      (entries) => {
        for (const { isIntersecting, target } of entries) {
          if (!isIntersecting) continue;
          target.classList.add('in');
          rising.unobserve(target);
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    );
    for (const el of $$(
      '.section-head, .picker, .show, .matrix, .see h2, .dots-head, .legend, .room-grid > *, .story, .set-up-grid > *',
    )) {
      el.classList.add('rise');
      rising.observe(el);
    }
  }

  const copy = $('.copy');
  copy.addEventListener('click', async () => {
    const code = $$('.term pre').find((pre) => !pre.hidden).textContent;
    const done = await navigator.clipboard?.writeText(code).then(
      () => true,
      () => false,
    );
    copy.textContent = done ? 'Copied' : 'Select it and copy';
    setTimeout(() => (copy.textContent = 'Copy'), 2000);
  });

  const switches = $$('.motion');
  const sayMotion = () => {
    const text = moving ? 'Pause the motion' : 'Start the motion';
    for (const button of switches) {
      button.classList.toggle('off', !moving);
      if (button.matches('.plain')) button.textContent = text;
      else button.setAttribute('aria-label', text);
    }
  };
  for (const button of switches) button.addEventListener('click', () => setMoving(!moving));
  onMotion.add(sayMotion);
  sayMotion();
})();
