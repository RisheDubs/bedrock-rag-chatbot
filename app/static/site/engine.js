// Motion engine after the Relay template: react-spring physics on one shared
// requestAnimationFrame ticker, the "seen" rules, reveal primitives, Lenis
// scroll, buttons, cursor ring and nav. Plain ES module, no build step.

export const SPRING = { tension: 280, friction: 32 };
export const SOFT = { tension: 120, friction: 26 };
export const STEP = 70;
// `?motion` in the URL plays the full motion even with reduced motion set (for testing).
export const reduced =
  matchMedia("(prefers-reduced-motion: reduce)").matches && !new URLSearchParams(location.search).has("motion");
export const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;

export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const mix = (a, b, t) => a + (b - a) * t;
export const ease = {
  linear: (t) => t,
  outCubic: (t) => 1 - (1 - t) ** 3,
  inOutCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
  inOutQuad: (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2),
  outQuad: (t) => 1 - (1 - t) * (1 - t),
  inOutSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
};
export const smooth = (t) => t * t * (3 - 2 * t);
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- ticker ---------------- */
const subs = new Set();
let raf = 0;
function frame(now) {
  for (const s of subs) {
    if (now - s.last >= s.gap) {
      s.last = now;
      s.fn(now);
    }
  }
  raf = subs.size ? requestAnimationFrame(frame) : 0;
}
/** Run fn(now) every frame (at least `gap` ms apart). Returns an unsubscribe. */
export function tick(fn, gap = 0) {
  const s = { fn, gap, last: -1e9 };
  subs.add(s);
  if (!raf) raf = requestAnimationFrame(frame);
  return () => subs.delete(s);
}

/* ---------------- springs ---------------- */
export class Spring {
  constructor(value = 0, config = SPRING) {
    this.v = value;
    this.target = value;
    this.from = value;
    this.vel = 0;
    this.config = config;
    this.listeners = [];
    this.timer = 0;
    this.off = null;
  }
  on(fn) {
    this.listeners.push(fn);
    fn(this.v);
    return this;
  }
  emit() {
    for (const fn of this.listeners) fn(this.v);
  }
  stop() {
    clearTimeout(this.timer);
    if (this.off) this.off();
    this.off = null;
  }
  set(value) {
    this.stop();
    this.v = this.target = this.from = value;
    this.vel = 0;
    this.emit();
    return this;
  }
  to(target, { delay = 0, config, onRest } = {}) {
    clearTimeout(this.timer);
    const go = () => {
      if (config) this.config = config;
      if (reduced) {
        this.set(target);
        onRest?.();
        return;
      }
      this.from = this.v;
      this.target = target;
      this.onRest = onRest;
      if (!this.off) {
        this.last = performance.now();
        this.off = tick((now) => this.step(now));
      }
    };
    if (delay > 0) this.timer = setTimeout(go, delay);
    else go();
    return this;
  }
  step(now) {
    const dt = Math.min(64, Math.max(0, now - this.last));
    this.last = now;
    const { tension, friction, mass = 1, clamp: clampIt } = this.config;
    const precision = Math.max(1e-5, Math.min(1, Math.abs(this.target - this.from) * 0.001));
    const restVel = precision / 10;
    for (let i = 0; i < dt; i++) {
      const spring = -tension * 0.000001 * (this.v - this.target);
      const damping = -friction * 0.001 * this.vel;
      this.vel += (spring + damping) / mass;
      this.v += this.vel;
      if (clampIt && (this.target - this.from) * (this.v - this.target) > 0) {
        this.v = this.target;
        this.vel = 0;
      }
    }
    let done = Math.abs(this.vel) <= restVel && Math.abs(this.target - this.v) <= precision;
    if (done) {
      this.v = this.target;
      this.vel = 0;
    }
    this.emit();
    if (done) {
      this.off?.();
      this.off = null;
      const cb = this.onRest;
      this.onRest = null;
      cb?.();
    }
  }
}

/** A group of named springs sharing one apply(values) callback. */
export class Springs {
  constructor(init, config, apply) {
    this.values = { ...init };
    this.s = {};
    for (const k of Object.keys(init)) {
      this.s[k] = new Spring(init[k], config).on((v) => {
        this.values[k] = v;
        apply(this.values);
      });
    }
  }
  to(values, opts) {
    for (const [k, v] of Object.entries(values)) this.s[k].to(v, opts);
    return this;
  }
  set(values) {
    for (const [k, v] of Object.entries(values)) this.s[k].set(v);
    return this;
  }
}

/** A timed tween: fn(value) from `from` to `to` over `duration` ms. */
export function tween({ from = 0, to = 1, duration, easing = ease.linear, delay = 0, onUpdate, onDone }) {
  let off = null;
  let timer = 0;
  const start = () => {
    if (reduced || duration <= 0) {
      onUpdate(to);
      onDone?.();
      return;
    }
    const t0 = performance.now();
    off = tick((now) => {
      const t = clamp((now - t0) / duration);
      onUpdate(from + (to - from) * easing(t));
      if (t >= 1) {
        off();
        off = null;
        onDone?.();
      }
    });
  };
  if (delay > 0) timer = setTimeout(start, delay);
  else start();
  return () => {
    clearTimeout(timer);
    off?.();
  };
}

/* ---------------- scroll (Lenis) ---------------- */
export const scroll = { y: window.scrollY, lenis: null, listeners: new Set() };
export function onScroll(fn) {
  scroll.listeners.add(fn);
  return () => scroll.listeners.delete(fn);
}
function emitScroll(y) {
  scroll.y = y;
  for (const fn of scroll.listeners) fn(y);
}
export async function initScroll() {
  window.addEventListener("scroll", () => {
    if (!scroll.lenis) emitScroll(window.scrollY);
    checkBottom();
  }, { passive: true });
  if (reduced) return;
  try {
    const { default: Lenis } = await import("lenis");
    const lenis = new Lenis({ smoothWheel: true });
    scroll.lenis = lenis;
    lenis.on("scroll", (l) => emitScroll(l.scroll));
    const loop = (t) => {
      lenis.raf(t);
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    document.fonts?.ready.then(() => lenis.resize());
    document.querySelectorAll('a[href^="#"]').forEach((a) =>
      a.addEventListener("click", (e) => {
        const id = a.getAttribute("href");
        if (id.length < 2) return;
        const el = document.querySelector(id);
        if (!el) return;
        e.preventDefault();
        lenis.scrollTo(el, { offset: -parseFloat(getComputedStyle(document.documentElement).fontSize) * 5 });
      }),
    );
  } catch {
    /* no smooth scroll: native scrolling still works */
  }
}

/* ---------------- seen ---------------- */
const pending = new Map(); // el -> callbacks
let atBottom = false;
const seenIO = new IntersectionObserver(
  (entries) => {
    for (const e of entries) if (e.isIntersecting) fireSeen(e.target);
  },
  { rootMargin: "0px 0px 5% 0px" },
);
function fireSeen(el) {
  const cbs = pending.get(el);
  if (!cbs) return;
  pending.delete(el);
  seenIO.unobserve(el);
  cbs.forEach((cb) => cb());
}
function checkBottom() {
  const bottom = window.scrollY + innerHeight >= document.documentElement.scrollHeight - 4;
  if (!bottom || atBottom) {
    atBottom = bottom;
    return;
  }
  atBottom = true;
  for (const el of [...pending.keys()]) {
    if (el.getBoundingClientRect().top < innerHeight) fireSeen(el);
  }
}
/** cb() once, the first time `el` is clearly on screen. */
export function onSeen(el, cb) {
  if (!el) return;
  if (!pending.has(el)) {
    pending.set(el, []);
    seenIO.observe(el);
  }
  pending.get(el).push(cb);
}

/** Re-arming visibility: enter() when it crosses the -12% line, leave() when fully off screen. */
export function watchView(el, { enter, leave, margin = "0px 0px -12% 0px" }) {
  let armed = false;
  const inIO = new IntersectionObserver(
    ([e]) => {
      if (e.isIntersecting && !armed) {
        armed = true;
        enter();
      }
    },
    { rootMargin: margin },
  );
  const outIO = new IntersectionObserver(([e]) => {
    if (!e.isIntersecting && armed) {
      armed = false;
      leave?.();
    }
  });
  inIO.observe(el);
  outIO.observe(el);
}

/** Plain visibility (any pixel on screen). */
export function onVisible(el, fn) {
  const io = new IntersectionObserver(([e]) => fn(e.isIntersecting));
  io.observe(el);
  return () => io.disconnect();
}

/* ---------------- reveal primitives ---------------- */
export function rise(el, delay = 0, { y = 24, config = SPRING } = {}) {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;
  return new Springs({ o: 0, y: y * rem }, config, ({ o, y: ty }) => {
    el.style.opacity = o;
    el.style.transform = ty ? `translateY(${ty}px)` : "none";
  }).to({ o: 1, y: 0 }, { delay });
}
export function fade(el, delay = 0, config = SOFT) {
  return new Spring(0, config).on((o) => (el.style.opacity = o)).to(1, { delay });
}
export function focusIn(el, delay = 0, blur = 8, config = SOFT) {
  el.classList.add("masking");
  return new Spring(0, config)
    .on((p) => {
      el.style.opacity = p;
      el.style.filter = p >= 1 ? "none" : `blur(${blur * (1 - p)}px)`;
      el.style.setProperty("--reveal", `${p * 140}%`);
    })
    .to(1, { delay, onRest: () => el.classList.remove("masking") });
}
export function typeIn(el, delay = 0, perChar = 30) {
  const len = el.textContent.length;
  el.classList.add("typing");
  el.style.setProperty("--typed", 0);
  return tween({
    to: len + 0.5,
    duration: len * perChar,
    delay,
    onUpdate: (v) => el.style.setProperty("--typed", v),
    onDone: () => el.classList.remove("typing"),
  });
}
export function drawLine(el, delay = 0) {
  return new Spring(0, SOFT).on((s) => (el.style.transform = s >= 1 ? "none" : `scaleX(${s})`)).to(1, { delay });
}
export function pop(el, delay = 0, config = SOFT) {
  return new Spring(0, config)
    .on((p) => {
      el.style.opacity = p;
      el.style.transform = p >= 1 ? "none" : `scale(${0.8 + 0.2 * p})`;
    })
    .to(1, { delay });
}
export function pulseHalo(dot, delay = 250) {
  new Spring(0, SOFT)
    .on((p) => {
      dot.style.setProperty("--halo", 1 + 1.6 * p);
      dot.style.setProperty("--halo-o", p > 0 && p < 1 ? 0.8 * (1 - p) : 0);
    })
    .to(1, { delay });
}

/** Wire every [data-m] element: it plays when its nearest [data-stage] (or itself) is seen. */
export function wireReveals(root = document) {
  const handlers = {
    rise: (el, d) => rise(el, d),
    fade: (el, d) => fade(el, d),
    focus: (el, d) => focusIn(el, d, 8),
    title: (el, d) => focusIn(el, d, 10),
    type: (el, d) => typeIn(el, d),
    draw: (el, d) => drawLine(el, d),
    pop: (el, d) => pop(el, d),
  };
  root.querySelectorAll("[data-m]").forEach((el) => {
    const kind = el.dataset.m;
    if (!handlers[kind]) return;
    const stage = el.closest("[data-stage]") || el;
    const delay = Number(el.dataset.d || 0);
    onSeen(stage, () => handlers[kind](el, delay));
  });
  root.querySelectorAll(".badge .pulse-dot").forEach((dot) => {
    const stage = dot.closest("[data-stage]") || dot;
    onSeen(stage, () => pulseHalo(dot));
  });
}

/* ---------------- buttons ---------------- */
const CHEVRONS =
  '<svg class="cta__chev" viewBox="0 0 28 28" fill="none" aria-hidden="true"><path d="M8 8l6 6-6 6" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" opacity=".5"/><path d="M14 8l6 6-6 6" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function ringSweep(el) {
  let stop = null;
  return (on) => {
    stop?.();
    const from = parseFloat(el.style.getPropertyValue("--fill")) || 0;
    stop = tween({
      from,
      to: on ? 100 : 0,
      duration: on ? 1100 : 450,
      easing: ease.inOutCubic,
      onUpdate: (v) => el.style.setProperty("--fill", `${v}%`),
    });
  };
}

/** Lime CTA "handoff" hover and glass-button stroke run. */
export function wireButtons(root = document) {
  root.querySelectorAll(".cta:not([data-wired])").forEach((btn) => {
    btn.dataset.wired = "";
    const label = btn.innerHTML;
    btn.innerHTML = `<span class="cta__fill"></span><span class="cta__label">${label}</span><span class="cta__ink" aria-hidden="true"><span>${label}${CHEVRONS}</span></span><span class="ring"></span>`;
    btn.dataset.cursor = "none";
    if (!finePointer || reduced) return;
    const p = new Spring(0, SPRING).on((v) => btn.style.setProperty("--p", v));
    const sweep = ringSweep(btn.querySelector(".ring"));
    btn.addEventListener("pointerenter", () => {
      p.to(1);
      sweep(true);
      btn.style.setProperty("--s", 1.02);
    });
    btn.addEventListener("pointerleave", () => {
      p.to(0);
      sweep(false);
      btn.style.setProperty("--s", 1);
    });
  });
  root.querySelectorAll(".glass-btn:not([data-wired])").forEach((btn) => {
    btn.dataset.wired = "";
    btn.insertAdjacentHTML("beforeend", '<span class="ring"></span>');
    if (!finePointer || reduced) return;
    const sweep = ringSweep(btn.querySelector(".ring"));
    btn.addEventListener("pointerenter", () => sweep(true));
    btn.addEventListener("pointerleave", () => sweep(false));
  });
}

/* ---------------- cursor ring ---------------- */
export function initCursor() {
  if (!finePointer || reduced) return;
  const ring = document.createElement("div");
  ring.className = "cursor";
  ring.setAttribute("aria-hidden", "true");
  document.body.append(ring);
  const FOLLOW = { tension: 210, friction: 24 };
  const SHAPE = { tension: 400, friction: 30 };
  const pos = { x: -200, y: -200, size: 28, fill: 0, press: 1 };
  const render = () => {
    ring.style.width = ring.style.height = `${pos.size}px`;
    ring.style.setProperty("--cursor-fill", pos.fill);
    ring.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0) translate(-50%, -50%) scale(${pos.press})`;
  };
  const sx = new Spring(-200, FOLLOW).on((v) => ((pos.x = v), render()));
  const sy = new Spring(-200, FOLLOW).on((v) => ((pos.y = v), render()));
  const size = new Spring(28, SHAPE).on((v) => ((pos.size = v), render()));
  const fill = new Spring(0, SHAPE).on((v) => ((pos.fill = v), render()));
  const press = new Spring(1, SHAPE).on((v) => ((pos.press = v), render()));
  let first = true;
  const INTERACTIVE = "a, button, input, textarea, select, label, [role='button'], [role='radio'], [role='slider']";
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    if (first) {
      sx.set(e.clientX);
      sy.set(e.clientY);
      first = false;
    } else {
      sx.to(e.clientX);
      sy.to(e.clientY);
    }
    const t = e.target instanceof Element ? e.target : null;
    const hidden = t?.closest('[data-cursor="none"]');
    const hot = t?.closest(INTERACTIVE);
    size.to(hidden ? 0 : hot ? 44 : 28);
    fill.to(hot && !hidden ? 0.12 : 0);
  });
  document.addEventListener("pointerdown", () => press.to(0.82));
  document.addEventListener("pointerup", () => press.to(1));
  document.documentElement.addEventListener("pointerleave", () => {
    sx.set(-200);
    sy.set(-200);
    first = true;
  });
}

/* ---------------- nav ---------------- */
export function initNav() {
  const nav = document.querySelector(".nav");
  if (!nav) return;
  const plate = nav.querySelector(".nav__plate");
  const plateSpring = new Spring(0, SPRING).on((v) => (plate.style.opacity = v));
  const navH = () => nav.querySelector(".nav__row").offsetHeight;
  let shown = false;
  const check = (y) => {
    const want = y > navH();
    if (want !== shown) {
      shown = want;
      plateSpring.to(want ? 1 : 0);
    }
  };
  onScroll(check);
  check(window.scrollY);

  // breathing status dot: dot 1 → 1.35 → 1, halo 1 → 3 fading, every 1.8 s
  const dot = nav.querySelector(".breathing");
  if (dot && !reduced) {
    const [d, halo] = dot.querySelectorAll("i");
    const t0 = performance.now();
    tick((now) => {
      const t = (now - t0) % 1800;
      const s = t < 600 ? 1 + 0.35 * (t / 600) : t < 1200 ? 1.35 - 0.35 * ((t - 600) / 600) : 1;
      d.style.transform = `scale(${s})`;
      halo.style.transform = `scale(${1 + 2 * (t / 1800)})`;
      halo.style.opacity = 0.8 * (1 - t / 1800);
    }, 16);
  }

  // 390 menu
  const btn = nav.querySelector(".menu-btn");
  const menu = nav.querySelector(".nav-menu");
  if (!btn || !menu) return;
  const bars = btn.querySelectorAll("i");
  const rows = [...menu.querySelectorAll("li")];
  let open = false;
  const rowSprings = rows.map((row) =>
    new Spring(0, SPRING).on((t) => {
      row.style.opacity = t;
      row.style.transform = `translateY(${(1 - t) * 8}px)`;
    }),
  );
  rowSprings.forEach((s, i) => {
    if (i > 0) rowSprings[i - 1].on((v) => open && s.to(v));
  });
  const t = new Spring(0, SPRING).on((v) => {
    bars[0].style.transform = `translateY(${v * 6}px) rotate(${v * 45}deg)`;
    bars[1].style.opacity = 1 - v;
    bars[2].style.transform = `translateY(${-v * 5}px) rotate(${-v * 45}deg) scaleX(${1 + 0.6 * v})`;
    menu.style.opacity = v;
    menu.style.transform = `scale(${0.94 + 0.06 * v})`;
    menu.style.visibility = v < 0.01 ? "hidden" : "visible";
  });
  const setOpen = (v) => {
    open = v;
    btn.setAttribute("aria-expanded", v);
    btn.setAttribute("aria-label", v ? "Close menu" : "Open menu");
    t.to(v ? 1 : 0);
    if (v) rowSprings[0].to(1, { delay: 60 });
    else rowSprings.forEach((s) => s.to(0));
  };
  btn.addEventListener("click", () => setOpen(!open));
  document.addEventListener("keydown", (e) => e.key === "Escape" && open && setOpen(false));
  document.addEventListener("pointerdown", (e) => {
    if (open && !menu.contains(e.target) && !btn.contains(e.target)) setOpen(false);
  });
  menu.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => setOpen(false)));
  matchMedia("(width > 580px)").addEventListener("change", (e) => e.matches && open && setOpen(false));
}

/* ---------------- ScrollBlur hand-off ---------------- */
export function scrollBlur(wrap, { enter = false, leave = false, still = false } = {}) {
  if (reduced) return;
  const inner = wrap.firstElementChild;
  const DRIFT = still ? 0 : 48;
  let docTop = 0;
  let height = 0;
  let vh = innerHeight;
  const measure = () => {
    docTop = wrap.getBoundingClientRect().top + scroll.y;
    height = wrap.offsetHeight;
    vh = innerHeight;
  };
  const springs = new Springs({ o: 1, y: 0 }, SPRING, ({ o, y }) => {
    inner.style.opacity = o;
    inner.style.transform = Math.abs(y) < 0.01 ? "none" : `translate3d(0, ${y}px, 0)`;
  });
  let key = "";
  const update = () => {
    const top = docTop - scroll.y;
    const bottom = top + height;
    let o = 1;
    let y = 0;
    if (enter) {
      const p = clamp((vh - top) / (vh / 2));
      o *= mix(0.6, 1, p);
      y += mix(DRIFT, 0, p);
    }
    if (leave) {
      const p = clamp((vh / 2 - bottom) / (vh / 2));
      o *= mix(1, 0.25, p);
      y += mix(0, -DRIFT, p);
    }
    const k = `${Math.round(o * 1e4)}|${Math.round(y)}`;
    if (k !== key) {
      key = k;
      springs.to({ o, y });
    }
  };
  measure();
  new ResizeObserver(measure).observe(wrap);
  window.addEventListener("resize", measure);
  let off = null;
  onVisible(wrap, (visible) => {
    if (visible && !off) {
      measure();
      off = tick(update);
    } else if (!visible && off) {
      update();
      off();
      off = null;
    }
  });
}
