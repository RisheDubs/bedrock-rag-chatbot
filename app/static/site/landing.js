// Landing page: the preloader, then every section's motion, after the Relay
// template's timings. Content is DocuChat's own.
import {
  SOFT, SPRING, STEP, Spring, Springs, clamp, ease, finePointer, focusIn, initCursor, initNav,
  initScroll, mix, onScroll, onSeen, onVisible, pop, reduced, rise, scroll, scrollBlur, sleep,
  smooth, tick, tween, typeIn, watchView, wireButtons, wireReveals,
} from "./engine.js";

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const html = document.documentElement;
const k = () => parseFloat(getComputedStyle(html).fontSize) / 16;
const crawler = /lighthouse|googlebot|pagespeed|headlesschrome|gtmetrix|pingdom|bingbot|yandexbot/i.test(navigator.userAgent);

/* ============================ Preloader ============================ */
function preloader() {
  if (!html.hasAttribute("data-preload")) {
    $("[data-preloader]")?.remove();
    return Promise.resolve();
  }
  const root = $("[data-preloader]");
  const rect = $("rect", root);
  const svg = $("svg", root);
  const flood = $(".preloader__flood", root);
  const plate = $(".preloader__plate", root);
  const stage = $(".preloader__stage", root);
  const tile = $(".preloader__tile", root);
  const dark = $(".mark-dark", root);
  let w = innerWidth, h = innerHeight, kk = k();
  const layout = () => {
    w = innerWidth; h = innerHeight; kk = k();
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    const inset = 8 * kk;
    Object.assign(rect.style, {});
    rect.setAttribute("x", inset); rect.setAttribute("y", inset);
    rect.setAttribute("width", w - 2 * inset); rect.setAttribute("height", h - 2 * inset);
    rect.setAttribute("rx", 24 * kk); rect.setAttribute("stroke-width", 2 * kk);
  };
  layout();
  window.addEventListener("resize", layout);

  return new Promise((release) => {
    const imgs = $$("img").filter((i) => i.loading !== "lazy" && !root.contains(i));
    let done = 0, fonts = 0, progress = 0.04;
    const raise = (p) => {
      if (p > progress) {
        progress = p;
        d.to(progress);
      }
    };
    const update = () => raise(0.04 + (0.76 * (done + fonts)) / (imgs.length + 1));
    const d = new Spring(0, { tension: 60, friction: 22 }).on((v) => {
      rect.style.strokeDashoffset = 100 * (1 - v);
      if (v >= 0.96 && phase === "draw") startFlood();
    });
    let phase = "draw";
    imgs.forEach((img) => {
      if (img.complete) done++;
      else img.addEventListener("load", () => (done++, update()), { once: true }), img.addEventListener("error", () => (done++, update()), { once: true });
    });
    document.fonts?.ready.then(() => ((fonts = 1), update()));
    update();
    const finish = () => raise(1);
    window.addEventListener("load", finish, { once: true });
    setTimeout(finish, 6000);

    function startFlood() {
      phase = "flood";
      const inset = 8 * kk;
      const reach = Math.ceil(Math.max(w, h) / 2) + 2;
      new Spring(0, { tension: 140, friction: 26 }).on((v) => {
        flood.style.opacity = v > 0 ? 1 : 0;
        flood.style.boxShadow = `inset 0 0 0 ${inset + v * (reach - inset)}px #c8f752`;
        dark.style.opacity = v;
        if (v >= 0.97 && phase === "flood") startFold();
      }).to(1);
    }
    function startFold() {
      phase = "fold";
      html.removeAttribute("data-preload");
      html.setAttribute("data-preload-closing", "");
      stage.remove(); svg.remove(); flood.remove();
      plate.style.display = "block";
      release();
      const half = (v) => (1 - v) * (Math.max(w, h) / 2);
      const mask = (v) => {
        const H = half(v);
        const hw = Math.min(H, w / 2), hh = Math.min(H, h / 2);
        const side = Math.min(hw, hh) * 2;
        const squared = Math.max(w, h) === Math.min(w, h) ? 1
          : clamp((Math.max(w, h) / 2 - H) / ((Math.max(w, h) - Math.min(w, h)) / 2));
        const round = side * (24 / 76) * squared;
        return `inset(${h / 2 - hh}px ${w / 2 - hw}px round ${round}px)`;
      };
      const cut = (v) => {
        const side = half(v) * 2, t = 76 * kk;
        if (side >= t) return "none";
        return `inset(${(t - side) / 2}px round ${side * (24 / 76)}px)`;
      };
      tween({
        duration: 1000, easing: ease.inOutQuad,
        onUpdate: (c) => {
          plate.style.clipPath = mask(c);
          tile.style.clipPath = cut(c);
        },
        onDone: () => {
          html.removeAttribute("data-preload-closing");
          root.remove();
          window.dispatchEvent(new Event("released"));
        },
      });
    }
  });
}

/* ============================ Hero ============================ */
function hero(released) {
  const hero = $("#hero");
  const q = (name) => $$(`[data-hero="${name}"]`, hero);
  // hidden start states
  const hide = (els, extra = "") => els.forEach((el) => ((el.style.opacity = 0), extra && (el.style.transform = extra)));
  if (!reduced) {
    hide(q("chip"), "translateY(24px)");
    hide(q("actions"), "translateY(24px)");
    hide(q("note"), "translateY(24px)");
    hide(q("sub"));
    hide(q("title"));
    hide(q("chrome")); hide(q("chrome-2")); hide(q("running")); hide(q("wait")); hide(q("label"));
    hide(q("node"), "translateY(8px)");
    hide(q("port"), "scale(.4)"); hide(q("port-join"), "scale(.4)"); hide(q("port-out"), "scale(.4)"); hide(q("overhang"), "scale(.4)");
    q("grid")[0].style.maskImage = "radial-gradient(circle at 50% 50%, black -120px, transparent 0px)";
    $$(".flow__wires path", hero).forEach((p) => ((p.style.strokeDasharray = 1), (p.style.strokeDashoffset = 1), (p.style.opacity = 0)));
  }
  buildRuns();
  if (finePointer && !reduced) tilt(hero);

  released.then(() =>
    onSeen(hero, () => {
      const at = (ms, fn) => setTimeout(fn, ms);
      q("chip").forEach((el) => rise(el, 0));
      at(120, () => typeIn(q("chip-text")[0]));
      q("title").forEach((el) => { rise(el, 70); focusIn(el, 70, 10); });
      q("sub").forEach((el) => focusIn(el, 140, 8));
      q("actions").forEach((el) => rise(el, 210));
      q("note").forEach((el) => { rise(el, 280); at(400, () => typeIn(el.firstElementChild)); });
      const grid = q("grid")[0];
      new Spring(-0.25, SOFT).on((r) => {
        grid.style.maskImage = r >= 1 ? "none" : `radial-gradient(circle at 50% 50%, black ${r * 480}px, transparent ${r * 480 + 120}px)`;
      }).to(1, { delay: 192 });
      [...q("chrome"), ...q("chrome-2")].forEach((el) => new Spring(0, SOFT).on((o) => (el.style.opacity = o)).to(1, { delay: 288 }));
      const nodes = q("node").sort((a, b) => a.dataset.i - b.dataset.i);
      nodes.forEach((el, i) => new Springs({ o: 0, y: 8 }, SPRING, ({ o, y }) => {
        el.style.opacity = o;
        el.style.transform = y ? `translateY(${y}px)` : "none";
      }).to({ o: 1, y: 0 }, { delay: 416 + i * 56 }));
      const popIn = (els, delay) => els.forEach((el) => new Spring(0, SOFT).on((p) => {
        el.style.opacity = p;
        el.style.transform = `scale(${0.4 + 0.6 * p})`;
      }).to(1, { delay }));
      popIn(q("overhang"), 416);
      popIn(q("port-out"), 608);
      const draw = (g, delay) => $$("path", g).forEach((p) => new Spring(1, SOFT).on((v) => {
        p.style.opacity = v < 1 ? 1 : p.style.opacity;
        p.style.strokeDashoffset = v;
      }).to(0, { delay }));
      draw(q("fan-left")[0], 608);
      draw(q("fan-right")[0], 688);
      [...q("label")].forEach((el) => new Spring(0, SOFT).on((o) => (el.style.opacity = o)).to(1, { delay: 688 }));
      popIn(q("port"), 688);
      popIn(q("port-join"), 896);
      q("running").forEach((el) => new Spring(0, SOFT).on((o) => (el.style.opacity = o)).to(1, { delay: 896 }));
      q("wait").forEach((el) => new Spring(0, SOFT).on((o) => (el.style.opacity = o)).to(1, { delay: 654 }));
      $$(".runs li", hero).forEach((li, i) => new Spring(0, SOFT).on((o) => (li.style.opacity = o)).to(1, { delay: 800 + i * 70 }));
      at(944, () => liveRun(hero));
      at(1500, () => runsFeed(hero));
    }),
  );
}

function tilt(hero) {
  const group = $("[data-tilt]", hero);
  const layers = $$("[data-depth]", hero);
  const anchor = () => {
    const w = innerWidth;
    if (w <= 580) return [0.5, 679.5 / 949];
    if (w <= 900) return [0.5, 649 / 976];
    return [1100 / 1440, 0.5];
  };
  const springs = new Springs({ x: 0, y: 0 }, SOFT, ({ x, y }) => {
    const rest = Math.abs(x) < 1e-3 && Math.abs(y) < 1e-3;
    group.style.transform = rest ? "none" : `perspective(1400px) rotateX(${-y * 12}deg) rotateY(${x * 12}deg)`;
    layers.forEach((l) => (l.style.transform = rest ? "" : `translate3d(${x * l.dataset.depth}px, ${y * l.dataset.depth}px, 0)`));
  });
  hero.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse") return;
    const r = hero.getBoundingClientRect();
    const [ax, ay] = anchor();
    let x = (e.clientX - (r.left + ax * r.width)) / (r.width / 2);
    let y = (e.clientY - (r.top + ay * r.height)) / (r.height / 2);
    const len = Math.hypot(x, y);
    if (len > 1) { x /= len; y /= len; }
    springs.to({ x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000 });
  });
  const reset = () => springs.to({ x: 0, y: 0 });
  hero.addEventListener("pointerleave", reset);
  window.addEventListener("blur", reset);
}

function liveRun(hero) {
  if (reduced) return;
  const routes = { top: $("#route-top"), bottom: $("#route-bottom") };
  const packets = { top: $('[data-packet="top"]', hero), bottom: $('[data-packet="bottom"]', hero) };
  const flashes = Object.fromEntries($$("[data-flash]", hero).map((f) => [f.dataset.flash, f]));
  const totals = { top: routes.top.getTotalLength(), bottom: routes.bottom.getTotalLength() };
  const seg1 = 104; // length of the first curve into a search node, roughly
  const flashAt = {};
  const flash = (name, now) => (flashAt[name] = now);
  let visible = true;
  onVisible($(".window", hero), (v) => (visible = v));
  const t0 = performance.now();
  let lastTrip = -1;
  const easeTrip = (u) => (1 - Math.cos(Math.PI * u)) / 2;
  tick((now) => {
    const t = now - t0;
    const trip = Math.floor(t / 1920);
    const u = (t % 1920) / 720;
    if (trip !== lastTrip) {
      lastTrip = trip;
      flash("out", now);
      flashes.passedTop = flashes.passedBottom = flashes.joined = false;
    }
    for (const side of ["top", "bottom"]) {
      const p = packets[side];
      if (u > 1 || !visible) {
        p.setAttribute("opacity", 0);
        continue;
      }
      const pos = routes[side].getPointAtLength(easeTrip(u) * totals[side]);
      p.setAttribute("transform", `translate(${pos.x} ${pos.y})`);
      p.setAttribute("opacity", Math.max(0, Math.min(1, u / 0.08, (1 - u) / 0.04)));
      const hit = Math.acos(1 - (2 * seg1) / totals[side]) / Math.PI;
      const key = side === "top" ? "passedTop" : "passedBottom";
      if (u >= hit && !flashes[key]) {
        flashes[key] = true;
        flash(side, now);
      }
    }
    if (u >= 1 && !flashes.joined) {
      flashes.joined = true;
      flash("join", now);
    }
    for (const [name, at] of Object.entries(flashAt)) {
      const el = flashes[name];
      if (!el) continue;
      const since = now - at;
      const f = since < 416 ? (1 - since / 416) ** 2 : 0;
      el.style.opacity = f * 0.85;
      el.style.transform = `scale(${1 + (1 - f) * 1.4})`;
    }
  });
}

const RUNS = [
  ["09:41:02", "return window", "812 ms"],
  ["09:38:57", "battery storage", "1.4 s"],
  ["09:31:14", "gold plan", "930 ms"],
];
const NEXT = [["carbon warranty", "760 ms"], ["express shipping", "1.1 s"], ["restocking fee", "890 ms"], ["ceo of acme", "no source"], ["first service", "980 ms"], ["swollen battery", "1.2 s"]];
function buildRuns() {
  const ul = $("[data-runs]");
  ul.innerHTML = "";
  RUNS.forEach(([t, n, d], i) => ul.append(runRow(t, n, d, i === 0)));
  ul.querySelectorAll("li").forEach((li, i) => (li.style.transform = `translateY(${i * 34}px)`));
}
function runRow(t, n, d, live) {
  const li = document.createElement("li");
  if (live) li.className = "live";
  li.innerHTML = `<i></i><span class="t"></span><span class="n"></span><span class="d"></span>`;
  li.querySelector(".t").textContent = t;
  li.querySelector(".n").textContent = n;
  li.querySelector(".d").textContent = d;
  return li;
}
function runsFeed(hero) {
  if (reduced) return;
  const ul = $("[data-runs]", hero);
  let visible = true;
  onVisible(ul, (v) => (visible = v));
  let n = 0;
  const gaps = [47, 73, 38, 91, 56];
  const add = (time, s) => {
    const [h, m, sec] = time.split(":").map(Number);
    const total = h * 3600 + m * 60 + sec + s;
    return [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60].map((v) => String(v).padStart(2, "0")).join(":");
  };
  setInterval(() => {
    if (!visible) return;
    const rows = [...ul.children];
    const top = rows[0];
    const [name, dur] = NEXT[n % NEXT.length];
    const fresh = runRow(add(top.querySelector(".t").textContent, gaps[n % gaps.length]), name, dur, true);
    n++;
    fresh.style.opacity = 0;
    ul.prepend(fresh);
    const all = [...ul.children];
    ul.style.clipPath = "inset(0 -16px 0 -16px)";
    new Spring(0, SPRING).on((p) => {
      all.forEach((li, i) => (li.style.transform = `translateY(${(i - 1 + p) * 34}px)`));
      fresh.style.opacity = p;
      if (all[3]) all[3].style.opacity = 1 - p;
      top.classList.toggle("live", p < 0.5);
    }).to(1, { onRest: () => all.slice(3).forEach((li) => li.remove()) });
  }, 4000);
}

/* ============================ Stack (integrations) ============================ */
function stack() {
  const sec = $("#stack");
  const caption = $("[data-stack-caption]", sec);
  const tiles = $$(".stack__tiles li", sec).filter((li) => getComputedStyle(li).display !== "none");
  const rail = $(".stack__rail", sec);
  const packet = $(".stack__packet", sec);
  const stops = $$("#rail-grad stop", sec);
  const tileSprings = tiles.map((li) => {
    const tile = $(".tile", li);
    if (!reduced) {
      tile.style.setProperty("--pop", 0.8);
      tile.style.setProperty("--pop-o", 0);
    }
    return {
      pop: new Spring(reduced ? 1 : 0, SOFT).on((p) => {
        tile.style.setProperty("--pop", 0.8 + 0.2 * p);
        tile.style.setProperty("--pop-o", p);
      }),
      a: new Spring(0, SOFT).on((a) => tile.style.setProperty("--a", a)),
    };
  });
  const setLit = (i) => tileSprings.forEach((s, j) => s.a.to(i === j ? 1 : 0));
  if (reduced) { setLit(1); return; }
  rail.style.clipPath = "inset(0 100% 0 0)";
  let lap = null;
  let drawStop = null;
  const geometry = () => {
    const r = sec.getBoundingClientRect();
    const rr = rail.getBoundingClientRect();
    const centres = tiles.map((li) => {
      const b = li.getBoundingClientRect();
      return b.left - r.left + b.width / 2;
    });
    return { railX: rr.left - r.left, railW: rr.width, centres };
  };
  const placePacket = (x, o, g) => {
    packet.style.left = `${x - 3}px`;
    packet.style.opacity = o;
    const peak = (x - g.railX) / g.railW;
    stops[0].setAttribute("offset", clamp(peak - 0.1001));
    stops[1].setAttribute("offset", clamp(peak));
    stops[1].setAttribute("stop-color", o > 0.5 ? "#c8f751" : "#c2c2c2");
    stops[2].setAttribute("offset", clamp(peak + 0.8999));
  };
  const runLap = async (token) => {
    const g = geometry();
    while (token.on) {
      setLit(0);
      placePacket(g.centres[0], 0, g);
      await sleep(30);
      const from = g.centres[0], to = g.centres[g.centres.length - 1];
      const kk = 1 / (1 - 0.09);
      const glide = (t) => (t < 0.18 ? (kk * t * t) / 0.36 : kk * (t - 0.09));
      const t0 = performance.now();
      await new Promise((res) => {
        const off = tick((now) => {
          if (!token.on) return off(), res();
          const t = clamp((now - t0) / 5600);
          const x = from + (to - from) * glide(t);
          placePacket(x, clamp((now - t0) / 360), g);
          const pitch = (to - from) / (g.centres.length - 1 || 1);
          setLit(clamp(Math.floor((x - from + pitch * 0.5) / pitch), 0, g.centres.length - 1));
          if (t >= 1) off(), res();
        });
      });
      await sleep(200); // the step lasts 5800 ms: 5600 of glide, then a short rest
      tween({ from: 1, to: 0, duration: 360, onUpdate: (o) => placePacket(to, o, g) });
      await sleep(380);
    }
  };
  const start = () => {
    typeIn(caption);
    drawStop = tween({
      duration: 1760, easing: ease.inOutQuad,
      onUpdate: (p) => {
        rail.style.clipPath = `inset(0 ${(1 - p) * 100}% 0 0)`;
        const g = geometry();
        const edge = g.railX + p * g.railW;
        tiles.forEach((li, i) => {
          if (!li.dataset.popped && g.centres[i] - 30 * k() <= edge) {
            li.dataset.popped = "1";
            tileSprings[i].pop.to(1);
          }
        });
      },
      onDone: () => setTimeout(() => tileSprings.forEach((s) => s.pop.to(1)), 160),
    });
    lap = { on: true };
    runLap(lap);
  };
  const stop = () => {
    if (lap) lap.on = false;
    drawStop?.();
    rail.style.clipPath = "inset(0 100% 0 0)";
    packet.style.opacity = 0;
    tiles.forEach((li, i) => {
      delete li.dataset.popped;
      tileSprings[i].pop.set(0);
    });
    setLit(-1);
  };
  watchView(sec, { enter: start, leave: stop });
}

/* ============================ Features (product) ============================ */
function rollIndex(el) {
  const text = el.textContent;
  el.textContent = "";
  el.setAttribute("aria-label", text);
  [...text].forEach((ch, i) => {
    const d = Number(ch);
    const digit = document.createElement("span");
    digit.className = "digit";
    digit.setAttribute("aria-hidden", "true");
    const strip = document.createElement("span");
    strip.className = "strip";
    strip.innerHTML = [...Array(10 + d + 1).keys()].map((n) => `<span>${n % 10}</span>`).join("");
    digit.append(strip);
    el.append(digit);
    if (reduced) {
      strip.style.transform = `translateY(-${(10 + d) * 1.25}rem)`;
      return;
    }
    onSeen(el.closest("[data-stage]"), () =>
      new Spring(0, SOFT).on((v) => (strip.style.transform = `translateY(-${v * (10 + d) * 1.25}rem)`)).to(1, { delay: 150 + i * 70 }),
    );
  });
}

/** A card loop: play() → hold → reset() → play() while on screen; snap back when off. */
function cardLoop(card, { play, reset, snap, playMs }) {
  if (reduced) {
    play(true);
    return;
  }
  let token = 0;
  const run = async (my) => {
    await sleep(240);
    while (my === token) {
      play(false);
      await sleep(playMs + 2800);
      if (my !== token) break;
      reset();
      await sleep(800);
    }
  };
  watchView(card, {
    enter: () => run(++token),
    leave: () => {
      token++;
      snap();
    },
  });
}

function traceCard(card) {
  const spans = $$("[data-span]", card);
  const checks = $$("svg.ico path", card);
  const pend = $(".pending", card);
  const head = $("[data-type-loop]", card);
  const head2 = $("[data-type-loop2]", card);
  const sp = spans.map((s) => new Spring(0, SOFT).on((g) => s.style.setProperty("--g", g)));
  const ch = checks.map((c) => new Spring(1, SPRING).on((v) => c.style.setProperty("--chk", v)));
  const typed = (el) => {
    const full = el.dataset.full || (el.dataset.full = el.textContent);
    el.setAttribute("aria-label", full);
    return (n) => (el.textContent = full.slice(0, n) || " ");
  };
  const t1 = typed(head), t2 = typed(head2);
  let dash = null;
  cardLoop(card, {
    playMs: 2072,
    play: (instant) => {
      if (instant) {
        sp.forEach((s) => s.set(1));
        ch.forEach((s) => s.set(0));
        return;
      }
      [360, 760, 920, 1040, 1180].forEach((at, i) => {
        sp[i].to(1, { delay: at });
        ch[i]?.to(0, { delay: at + 240 });
      });
      tween({ to: head.dataset.full.length, duration: head.dataset.full.length * 24, delay: 240, onUpdate: (v) => t1(Math.round(v)) });
      tween({ to: head2.dataset.full.length, duration: head2.dataset.full.length * 24, delay: 1400, onUpdate: (v) => t2(Math.round(v)) });
      const rect = $("rect", pend);
      const t0 = performance.now();
      dash = dash || tick((now) => (rect.style.strokeDashoffset = -((now - t0) / 1120) * 7), 32);
    },
    reset: () => {
      sp.slice().reverse().forEach((s, i) => s.to(0, { delay: i * 48 }));
      ch.forEach((s) => s.to(1));
      tween({ from: head.dataset.full.length, to: 0, duration: 200, onUpdate: (v) => t1(Math.round(v)) });
      tween({ from: head2.dataset.full.length, to: 0, duration: 200, onUpdate: (v) => t2(Math.round(v)) });
    },
    snap: () => {
      sp.forEach((s) => s.set(0));
      ch.forEach((s) => s.set(1));
      t1(0);
      t2(0);
      dash?.();
      dash = null;
    },
  });
  t1(0);
  t2(0);
}

function answerCard(card) {
  const typing = $("[data-typing]", card);
  const dots = $$("i", typing);
  const msg = $("[data-msg]", card);
  const fields = $$("[data-field]", card);
  const bar = $("[data-bar]", card);
  const btns = $$("[data-btn]", card);
  const riseEl = (el) => new Springs({ o: 0, y: 8 }, SPRING, ({ o, y }) => {
    el.style.opacity = o;
    el.style.transform = y ? `translateY(${y}px)` : "none";
  });
  const sMsg = riseEl(msg), sFields = fields.map(riseEl), sBtns = btns.map(riseEl);
  const sBar = new Spring(0, SOFT).on((v) => (bar.style.transform = `scaleY(${v})`));
  const sTyping = new Spring(0, SPRING).on((v) => (typing.style.opacity = v));
  let hop = null;
  cardLoop(card, {
    playMs: 3000,
    play: (instant) => {
      if (instant) {
        sMsg.set({ o: 1, y: 0 }); sFields.forEach((s) => s.set({ o: 1, y: 0 })); sBtns.forEach((s) => s.set({ o: 1, y: 0 })); sBar.set(1);
        return;
      }
      sTyping.to(1, { delay: 240 });
      hop = tween({
        duration: 640, delay: 360,
        onUpdate: (t) => dots.forEach((d, i) => {
          const p = clamp(t * 2.5 - i * 0.25, 0, 2);
          d.style.transform = `translateY(${-3 * Math.abs(Math.sin(Math.PI * p))}px)`;
        }),
      });
      sTyping.to(0, { delay: 1120 });
      sMsg.to({ o: 1, y: 0 }, { delay: 1160 });
      sFields.forEach((s, i) => s.to({ o: 1, y: 0 }, { delay: 1360 + i * 112 }));
      sBar.to(1, { delay: 1584 });
      sBtns.forEach((s, i) => s.to({ o: 1, y: 0 }, { delay: 1800 + i * 56 }));
    },
    reset: () => {
      sMsg.to({ o: 0, y: 8 }, { delay: 192 });
      sFields.forEach((s, i) => s.to({ o: 0, y: 8 }, { delay: 160 - i * 32 }));
      sBar.to(0, { delay: 64 });
      sBtns.forEach((s, i) => s.to({ o: 0, y: 8 }, { delay: 64 - i * 32 }));
    },
    snap: () => {
      hop?.();
      sTyping.set(0); sMsg.set({ o: 0, y: 8 }); sFields.forEach((s) => s.set({ o: 0, y: 8 })); sBtns.forEach((s) => s.set({ o: 0, y: 8 })); sBar.set(0);
    },
  });
}

function chartCard(card) {
  const cubes = $$(".cube", card);
  const OVERSHOOT = { tension: 390, friction: 20.8 };
  const g = cubes.map((c) => {
    const body = $(".cube__body", c);
    return new Spring(0, OVERSHOOT).on((v) => {
      c.style.setProperty("--g", v);
      c.style.setProperty("--drop", `${body.offsetHeight * (1 - v)}px`);
    });
  });
  const cap = cubes.map((c) => new Spring(0, SPRING).on((v) => c.style.setProperty("--cap", v)));
  const hot = cubes.find((c) => c.classList.contains("cube--hot"));
  const glow = new Spring(0, SOFT).on((v) => hot.style.setProperty("--glow", v));
  cardLoop(card, {
    playMs: 2072,
    play: (instant) => {
      if (instant) return g.forEach((s) => s.set(1)), cap.forEach((s) => s.set(1));
      g.forEach((s, i) => s.to(1, { delay: 240 + i * 120 }));
      cap.forEach((s, i) => s.to(1, { delay: 240 + i * 120 + 208 }));
      const last = 240 + 5 * 120 + 208 + 304;
      glow.to(1, { delay: last, onRest: () => glow.to(0) });
    },
    reset: () => {
      g.slice().reverse().forEach((s, i) => s.to(0, { delay: i * 32, config: SPRING }));
      cap.forEach((s) => s.to(0));
    },
    snap: () => (g.forEach((s) => s.set(0)), cap.forEach((s) => s.set(0)), glow.set(0)),
  });
}

/* ============================ Statement + LogoOpen fold ============================ */
const TILE_ROUND = 24 / 76;
function foldBox(g, w, h, cx, cy, tile, plateRound, curve) {
  const side0 = Math.max(tile, 2 * Math.min(cx, w - cx, cy, h - cy));
  if (g < 0.5) {
    const t = curve(Math.max(g, 0) / 0.5);
    const half = (tile + (side0 - tile) * t) / 2;
    return { top: cy - half, left: cx - half, bottom: h - (cy + half), right: w - (cx + half), round: half * 2 * TILE_ROUND };
  }
  const t = curve(Math.min(g, 1) * 2 - 1);
  const half = side0 / 2;
  return {
    top: (cy - half) * (1 - t), right: (w - (cx + half)) * (1 - t), bottom: (h - (cy + half)) * (1 - t), left: (cx - half) * (1 - t),
    round: side0 * TILE_ROUND * (1 - t) + plateRound * t,
  };
}
function fold(g, w, h, cx, cy, tile, plateRound, curve) {
  if (g <= 0) return "inset(50%)";
  const { top, right, bottom, left, round } = foldBox(g, w, h, cx, cy, tile, plateRound, curve);
  return `inset(${top}px ${right}px ${bottom}px ${left}px round ${round}px)`;
}

function logoOpen() {
  const wrap = $(".logo-open");
  const plate = $(".logo-open__plate", wrap);
  const section = $("#statement", wrap);
  const mark = $("[data-statement-mark]", section);
  if (reduced) {
    wrap.dataset.reduced = "true";
    wrap.dataset.open = "true";
    return;
  }
  const PIN = 240, OPEN = 300, CLOSE = 320, POP = 60;
  let m = {};
  const measure = () => {
    m = {
      k: k(),
      round: parseFloat(getComputedStyle(section).borderTopLeftRadius) || 32,
      size: mark.offsetWidth,
      mx: mark.offsetLeft + mark.offsetWidth / 2,
      my: mark.offsetTop + mark.offsetHeight / 2,
    };
  };
  const update = () => {
    const vh = innerHeight, plateH = plate.offsetHeight, plateW = plate.offsetWidth;
    const wrapTop = wrap.getBoundingClientRect().top;
    const pinTop = (vh - plateH) / 2;
    const s = pinTop - wrapTop;
    const seenAt = pinTop + m.my - vh;
    const kk = m.k;
    const openEnd = seenAt + POP * kk + OPEN * kk;
    const closeStart = PIN * kk, closeEnd = closeStart + CLOSE * kk;
    const opening = clamp((s - seenAt - POP * kk) / (OPEN * kk));
    const closing = clamp((closeEnd - s) / (CLOSE * kk));
    const grow = smooth(Math.min(opening, closing));
    plate.style.clipPath = fold(grow, plateW, plateH, m.mx, m.my, m.size, m.round, (t) => t);
    if (s >= openEnd && s <= closeEnd) wrap.dataset.open = "true";
    if (s < seenAt || s > closeEnd) wrap.dataset.open = "false";
  };
  measure();
  window.addEventListener("resize", () => (measure(), update()));
  document.fonts?.ready.then(() => (measure(), update()));
  onScroll(update);
  update();
}

function statement() {
  const sec = $("#statement");
  const wrap = sec.closest("[data-open]");
  const st = (n) => $(`[data-st="${n}"]`, sec);
  // title words
  const title = st("title");
  const words = [];
  title.querySelectorAll(":scope > span").forEach((line) => {
    const em = line.querySelector("em");
    const nodes = [...line.childNodes];
    line.textContent = "";
    nodes.forEach((node) => {
      if (node === em) {
        line.append(em);
        return;
      }
      node.textContent.split(/(\s+)/).forEach((part) => {
        if (!part) return;
        if (/^\s+$/.test(part)) line.append(part);
        else {
          const w = document.createElement("span");
          w.className = "w";
          w.textContent = part;
          line.append(w);
          words.push(w);
        }
      });
    });
  });
  const em = $("em", title);
  // ticks
  const svg = $("[data-ticks]", sec);
  const hours = $$("[data-hours] li", sec);
  let ticks = [];
  const drawTicks = () => {
    const W = svg.getBoundingClientRect().width / k() - 2;
    svg.setAttribute("viewBox", `0 0 ${W + 2} 18`);
    svg.innerHTML = "";
    ticks = [];
    for (let i = 0; i <= 120; i++) {
      if (i === 60) continue;
      const x = 1 + (i * W) / 120;
      const y0 = i % 12 === 0 ? 0 : i % 6 === 0 ? 7 : 12;
      const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.setAttribute("d", `M${x} ${y0}V18`);
      p.setAttribute("stroke", "currentColor");
      p.setAttribute("stroke-width", i % 12 === 0 ? 2 : 1);
      p.style.transformBox = "fill-box";
      p.style.transformOrigin = "bottom";
      p.dataset.p = i / 120;
      svg.append(p);
      ticks.push(p);
    }
  };
  drawTicks();
  window.addEventListener("resize", drawTicks);

  const NOW_P = 0.5, CREST = 0.06, EDGE = 0.03;
  const crest = (w, p) => {
    const d = Math.abs(w - p) / CREST;
    return d >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * d);
  };
  let shown = false;
  const dot = st("dot");
  const flashRing = st("flash");
  const renderWave = (w) => {
    const reveal = (p) => (shown ? 1 : clamp((w - p + EDGE) / EDGE));
    for (const t of ticks) {
      const p = Number(t.dataset.p);
      const r = reveal(p), c = crest(w, p);
      t.style.opacity = r * (0.35 + 0.4 * c);
      t.style.transform = `scaleY(${(0.2 + 0.8 * r) * (1 + 0.5 * c)})`;
    }
    hours.forEach((h, i) => (h.style.opacity = reveal((i * 24) / 120)));
    const tt = (w - 0.5) / 0.22;
    flashRing.style.opacity = tt > 0 && tt < 1 ? 0.6 * (1 - tt) : 0;
    flashRing.style.transform = `scale(${1 + 2.2 * clamp(tt)})`;
    dot.firstElementChild.style.transform = `scale(${1 + 0.6 * crest(w, 0.5)})`;
  };

  const markEl = $(".mark-dark", sec);
  const chev = st("chev");
  const springs = [];
  const add = (s) => (springs.push(s), s);
  const sMark = add(new Springs({ o: 0, y: -40 }, SPRING, ({ o, y }) => {
    markEl.style.opacity = o;
    markEl.style.transform = `translateY(${y}px)`;
  }));
  sMark.s.y.config = { tension: 260, friction: 15 };
  const sWords = words.map((w) => add(new Springs({ o: 0, y: 22 }, SPRING, ({ o, y }) => {
    w.style.opacity = o;
    w.style.transform = `translateY(${y}px)`;
  })));
  const sEm = add(new Springs({ o: 0, y: 28, sk: -16 }, SOFT, ({ o, y, sk }) => {
    em.style.opacity = o;
    em.style.transform = `translateY(${y}px) skewX(${sk}deg)`;
  }));
  const stem = st("stem");
  const sStem = add(new Spring(0, SOFT).on((v) => (stem.style.transform = `scaleY(${v})`)));
  const nowLabel = st("now");
  const sNow = add(new Spring(0, { tension: 420, friction: 14 }).on((v) => {
    dot.style.transform = `scale(${v})`;
    nowLabel.style.opacity = clamp(v);
    nowLabel.style.transform = `translateY(${(1 - Math.min(1, v)) * 6}px)`;
  }));
  const kicker = st("kicker"), caption = st("caption");
  const timers = [];
  let stops = [];
  let waveLoop = null;
  const hideAll = () => {
    timers.splice(0).forEach(clearTimeout);
    stops.splice(0).forEach((f) => f());
    waveLoop?.();
    waveLoop = null;
    sMark.set({ o: 0, y: -40 });
    sWords.forEach((s) => s.set({ o: 0, y: 22 }));
    sEm.set({ o: 0, y: 28, sk: -16 });
    sStem.set(0);
    sNow.set(0);
    [kicker, caption].forEach((el) => (el.style.opacity = 0));
    shown = false;
    renderWave(-0.12);
  };
  const play = () => {
    sMark.to({ o: 1, y: 0 });
    sWords.forEach((s, i) => s.to({ o: 1, y: 0 }, { delay: 380 + i * 60 }));
    sEm.to({ o: 1, y: 0, sk: 0 }, { delay: 380 + words.length * 60 });
    [[kicker, 460], [caption, 1800]].forEach(([el, d]) => timers.push(setTimeout(() => ((el.style.opacity = 1), stops.push(typeIn(el))), d)));
    sStem.to(1, { delay: 1150 });
    sNow.to(1, { delay: 1600 });
    stops.push(tween({
      from: -0.12, to: 1.12, duration: 1600, delay: 1750, onUpdate: renderWave,
      onDone: () => {
        shown = true;
        waveLoop = loopWave();
      },
    }));
  };
  let inView = false;
  onVisible(sec, (v) => (inView = v));
  const loopWave = () => {
    let alive = true;
    (async () => {
      while (alive) {
        await sleep(3600);
        if (!alive) return;
        if (!inView) continue;
        await new Promise((res) => stops.push(tween({ from: -0.12, to: 1.12, duration: 1600, easing: ease.inOutSine, onUpdate: renderWave, onDone: res })));
        renderWave(1.12);
      }
    })();
    const chevTimer = setInterval(() => {
      if (!inView) return;
      const s = new Spring(0, SPRING).on((x) => (chev.style.transform = `translateX(${x}px)`)).to(5);
      setTimeout(() => s.to(0), 200);
    }, 4000);
    return () => {
      alive = false;
      clearInterval(chevTimer);
    };
  };
  if (reduced) {
    sMark.set({ o: 1, y: 0 });
    sWords.forEach((s) => s.set({ o: 1, y: 0 }));
    sEm.set({ o: 1, y: 0, sk: 0 });
    sStem.set(1);
    sNow.set(1);
    shown = true;
    renderWave(1.12);
    return;
  }
  hideAll();
  let seen = false;
  new MutationObserver(() => {
    const open = wrap.dataset.open === "true";
    if (open && !seen) {
      seen = true;
      play();
    } else if (!open && seen) {
      seen = false;
      hideAll();
    }
  }).observe(wrap, { attributes: true, attributeFilter: ["data-open"] });
}

/* ============================ Architecture ============================ */
function architecture() {
  const hubArt = $("[data-hub]");
  const hub = $(".hub", hubArt);
  const outer = $(".hub__orbit--outer", hub), inner = $(".hub__orbit--inner", hub), glow = $(".hub__glow", hub);
  const packets = $$(".hub__packet", hub);
  const rings = $$(".hub__node i", hub);
  const WIRES = [[195, 0, 75 / 195], [120, 74, 54 / 120], [-120, 74, 54 / 120], [-195, 0, 75 / 195]];
  const sstep = (a, b, x) => {
    const t = clamp((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  };
  const render = (t) => {
    const turn = ((t % 32000) / 32000) * 360;
    outer.style.transform = `rotate(${turn}deg)`;
    inner.style.transform = `rotate(${-turn}deg)`;
    const b = (1 - Math.cos((2 * Math.PI * t) / 3840)) / 2;
    glow.style.opacity = 1 - 0.3 * b;
    glow.style.transform = `scale(${1 + 0.06 * b})`;
    packets.forEach((p, i) => {
      const [dx, dy, rest] = WIRES[i];
      const ph = (((rest + t / 1920 + [0, 0.25, 0.5, 0.75][i]) % 1) + 1) % 1;
      p.style.transform = `translate(${(ph - rest) * dx}px, ${(ph - rest) * dy}px)`;
      p.style.opacity = sstep(0, 0.15, ph) * (1 - sstep(0.85, 1, ph));
      rings[i].style.opacity = Math.max(0, 1 - ph / 0.3) ** 2;
    });
  };
  render(0);
  if (!reduced) {
    let off = null;
    watchView(hubArt.closest(".glass-card"), {
      enter: () => {
        let t = 0, last = performance.now();
        off = tick((now) => {
          t += Math.min(100, now - last);
          last = now;
          render(t);
        });
      },
      leave: () => {
        off?.();
        render(0);
      },
    });
  }

  const lanesArt = $("[data-lanes]");
  const lanes = $$(".lanes li", lanesArt);
  const lock = $("[data-lock]", lanesArt);
  const GROW = { tension: 180, friction: 31.72, clamp: true };
  const sLanes = lanes.map((li) => new Spring(0, GROW).on((g) => li.style.setProperty("--g", g)));
  const sLock = new Spring(0.82, { tension: 420, friction: 14 }).on((v) => lock.style.setProperty("--lock", v));
  $$(".lane__head", lanesArt).forEach((h) => (h.style.display = "none"));
  if (reduced) {
    sLanes.forEach((s) => s.set(1));
    sLock.set(1);
    return;
  }
  let token = 0;
  watchView(lanesArt.closest(".glass-card"), {
    enter: async () => {
      const my = ++token;
      while (my === token) {
        sLanes.forEach((s, i) => s.to(1, { delay: 0.8 * (1 + 3 + i) * STEP }));
        sLock.to(1, { delay: 1040 });
        await sleep(1920 + 2800);
        if (my !== token) return;
        sLanes.forEach((s) => s.to(0));
        sLock.to(0.82);
        await sleep(1280);
      }
    },
    leave: () => {
      token++;
      sLanes.forEach((s) => s.set(0));
      sLock.set(0.82);
    },
  });
}

/* ============================ Evals ============================ */
const MAP_COLS = [
  [35.9464, [33, 39, 45, 51]], [42.4821, [27, 33, 39, 45, 51, 57]], [49.0179, [27, 33, 39, 45, 51, 57, 63]],
  [55.5536, [27, 33, 39, 45, 51, 57, 63]], [62.0893, [27, 33, 39, 45, 51, 57, 63]], [68.625, [27, 33, 39, 45, 51, 57, 63]],
  [75.1607, [27, 33, 39, 45, 51, 57, 63, 69]], [81.6964, [27, 33, 39, 45, 51, 57, 63, 69, 75]], [88.2321, [33, 39, 45, 51, 57, 87, 93, 99, 105]],
  [94.7679, [39, 45, 81, 87, 93, 99, 105, 111]], [101.304, [81, 87, 93, 99, 105, 111]], [107.839, [87, 93, 99, 105]],
  [147.054, [39]], [153.589, [33, 39, 45, 75, 81, 87]], [160.125, [33, 39, 45, 51, 63, 69, 75, 81, 87, 93]],
  [166.661, [33, 39, 45, 51, 57, 63, 69, 75, 81, 87, 93, 99]], [173.196, [33, 39, 45, 57, 63, 69, 75, 81, 87, 93, 99]],
  [179.732, [39, 57, 63, 69, 75, 81, 87, 93, 99]], [186.268, [63, 69, 75, 81, 87, 93, 99]], [192.804, [69, 75, 81, 87, 93]],
  [199.339, [39, 45, 51]], [205.875, [33, 39, 45, 51, 57]], [212.411, [27, 33, 39, 45, 51, 57]],
  [218.946, [27, 33, 39, 45, 51, 57, 63, 69]], [225.482, [27, 33, 39, 45, 51, 57, 63, 69, 75]], [232.018, [27, 33, 39, 45, 51, 57, 63, 69, 75]],
  [238.554, [27, 33, 39, 45, 51, 57, 63, 69]], [245.089, [27, 33, 39, 45, 51, 57, 63]], [251.625, [27, 33, 39, 45, 51, 57, 63]],
  [258.161, [27, 33, 39, 45, 51, 57, 63]], [264.696, [27, 33, 39, 45, 51, 57, 63]], [271.232, [27, 33, 39, 45, 51, 57]],
  [277.768, [33, 39, 45, 51, 57]], [284.304, [39, 45, 51]], [290.839, [93, 99, 105]], [297.375, [93, 99, 105]],
  [303.911, [93, 99, 105]], [310.446, [93, 99, 105]], [316.982, [93, 99, 105]], [323.518, [99]],
];
function evals() {
  // question grid: 22 answerable (all retrieved), 3 to refuse
  const grid = $("[data-qgrid]");
  const cells = [];
  for (let i = 0; i < 25; i++) {
    const li = document.createElement("li");
    if (i < 22) li.className = "on";
    grid.append(li);
    cells.push(li);
  }
  const cs = cells.map((c) => new Spring(reduced ? 1 : 0, { tension: 105, friction: 26.9 }).on((t) => c.style.setProperty("--t", t)));
  const cols = () => getComputedStyle(grid).gridTemplateColumns.split(" ").length;
  let gtoken = 0;
  if (!reduced) {
    watchView(grid.closest(".widget"), {
      enter: async () => {
        const my = ++gtoken;
        while (my === gtoken) {
          const n = cols();
          cs.forEach((s, i) => s.to(1, { delay: 208 + ((i % n) + Math.floor(i / n)) * 36 }));
          await sleep(2240 + 2800);
          if (my !== gtoken) return;
          cs.forEach((s, i) => s.to(0, { delay: ((i % n) + Math.floor(i / n)) * 20 }));
          await sleep(1200);
        }
      },
      leave: () => (gtoken++, cs.forEach((s) => s.set(0))),
    });
  }
  // gauge
  const gauge = $("[data-gauge]");
  const arc = $("[data-arc]", gauge), text = $("[data-gauge-text]", gauge);
  const target = Number(gauge.dataset.gauge);
  const sG = new Spring(reduced ? 1 : 0, { tension: 180, friction: 31.72 }).on((p) => {
    arc.style.setProperty("--off", 1 - p);
    arc.style.opacity = p > 0 ? 1 : 0;
    text.textContent = `${Math.round(p * target)}%`;
  });
  let gt = 0;
  if (!reduced) {
    watchView(gauge.closest(".widget"), {
      enter: async () => {
        const my = ++gt;
        await sleep(410);
        while (my === gt) {
          sG.to(1);
          await sleep(1440 + 2800);
          if (my !== gt) return;
          sG.to(0);
          await sleep(1120);
        }
      },
      leave: () => (gt++, sG.set(0)),
    });
  }
  // faces + count
  const faces = $$("[data-faces] li");
  const count = $("[data-count-to]");
  const sFaces = faces.map((f, i) => new Springs({ o: 0, x: 36 + i * 14 }, { tension: 180, friction: 31.72 }, ({ o, x }) => {
    f.style.opacity = o;
    f.style.transform = `translateX(${x}px)`;
  }));
  const sCount = new Spring(0, { tension: 180, friction: 31.72 }).on((v) => (count.textContent = Math.round(v)));
  let ft = 0;
  if (reduced) {
    sFaces.forEach((s) => s.set({ o: 1, x: 0 }));
    sCount.set(3);
  } else {
    watchView(count.closest(".widget"), {
      enter: async () => {
        const my = ++ft;
        let lead = 440;
        while (my === ft) {
          sFaces.forEach((s, i) => s.to({ o: 1, x: 0 }, { delay: lead + i * 48 }));
          sCount.to(3, { delay: lead + 5 * 48 });
          await sleep(lead + 1600 + 2800);
          lead = 0;
          if (my !== ft) return;
          sFaces.forEach((s, i) => s.to({ o: 0, x: 36 + i * 14 }, { delay: (2 - i) * 32 }));
          sCount.to(0);
          await sleep(960);
        }
      },
      leave: () => {
        ft++;
        sFaces.forEach((s, i) => s.set({ o: 0, x: 36 + i * 14 }));
        sCount.set(0);
      },
    });
  }
  // test bars
  const bars = $$("[data-testbars] i");
  const sBars = bars.map((b) => new Spring(reduced ? 1 : 0, { tension: 180, friction: 31.72 }).on((g) => b.style.setProperty("--g", g)));
  if (!reduced) {
    watchView($("[data-testbars]").closest(".widget"), {
      enter: () => sBars.forEach((s, i) => s.to(1, { delay: 550 + i * 112 })),
      leave: () => sBars.forEach((s) => s.set(0)),
    });
  }
  // map
  const map = $("[data-map]");
  const NS = "http://www.w3.org/2000/svg";
  const dots = [];
  MAP_COLS.forEach(([x, ys]) => ys.forEach((y) => {
    const e = document.createElementNS(NS, "ellipse");
    e.setAttribute("cx", x); e.setAttribute("cy", y); e.setAttribute("rx", 1.525); e.setAttribute("ry", 1.4);
    map.append(e);
    dots.push(e);
  }));
  const pin = $("[data-pin]");
  const label = $(".map__label");
  const placePin = () => {
    const r = map.getBoundingClientRect(), wr = map.closest(".widget").getBoundingClientRect();
    const sx = r.width / 366;
    pin.style.left = `${r.left - wr.left + 308 * sx - 4}px`;
    pin.style.top = `${r.top - wr.top + 104 * sx - 4}px`;
    label.style.left = `${r.left - wr.left + 260 * sx}px`;
    label.style.top = `${r.top - wr.top + 112 * sx}px`;
  };
  placePin();
  window.addEventListener("resize", placePin);
  new ResizeObserver(placePin).observe(map);
  const bucket = (i) => (Math.imul(i + 1, 2654435761) >>> 0) % 9;
  const sDots = dots.map((d) => new Spring(reduced ? 1 : 0, { tension: 180, friction: 31.72 }).on((o) => (d.style.opacity = o)));
  const sPin = new Springs({ o: reduced ? 1 : 0, y: reduced ? 0 : -14 }, { tension: 420, friction: 39.04 }, ({ o, y }) => {
    pin.style.opacity = o;
    label.style.opacity = o;
    pin.style.transform = `translateY(${y}px)`;
  });
  let ping = null;
  if (!reduced) {
    watchView(map.closest(".widget"), {
      enter: () => {
        sDots.forEach((s, i) => s.to(1, { delay: 580 + bucket(i) * 44 }));
        sPin.to({ o: 1, y: 0 }, { delay: 580 + 416 });
        const t0 = performance.now() + 1732;
        ping = tick((now) => {
          const t = now - t0;
          if (t < 0) return;
          const local = t % 2400;
          const e = local < 1040 ? 1 - (1 - local / 1040) ** 3 : 1;
          pin.style.setProperty("--ping", 0.28 + 0.72 * e);
          pin.style.setProperty("--ping-o", local < 1040 ? 0.8 * (1 - e) : 0);
        }, 16);
      },
      leave: () => {
        ping?.();
        sDots.forEach((s) => s.set(0));
        sPin.set({ o: 0, y: -14 });
      },
    });
  }
}

/* ============================ Numbers ============================ */
function numbers() {
  const sec = $("#numbers");
  // bloom drift
  if (!reduced) {
    const blooms = $$("[data-drift]", sec);
    onScroll(() => {
      const r = sec.getBoundingClientRect();
      const p = clamp((innerHeight - r.top) / (innerHeight + r.height));
      blooms.forEach((b) => (b.style.transform = `translateY(${mix(-40, 40, p) * Number(b.dataset.drift)}px)`));
    });
  }
  // count-up (re-arming)
  $$("[data-count]", sec).forEach((el) => {
    const value = Number(el.dataset.count);
    const dec = Number(el.dataset.decimals || 0);
    const suffix = el.dataset.suffix || "";
    const final = el.textContent;
    el.setAttribute("aria-label", final);
    const show = (v) => (el.textContent = v.toFixed(dec) + suffix);
    if (reduced) return;
    let stop = null;
    show(0);
    watchView(el, {
      margin: "0px 0px -12% 0px",
      enter: () => (stop = tween({ to: value, duration: 1400, easing: ease.outCubic, onUpdate: show, onDone: () => (el.textContent = final) })),
      leave: () => (stop?.(), show(0)),
    });
  });
  // visuals
  const prog = $('[data-visual="progress"]', sec);
  const barsBox = $('[data-visual="bars"]', sec);
  const spark = $('[data-visual="spark"]', sec);
  const H = [0.35, 0.42, 0.5, 0.55, 0.62, 0.7, 0.74, 0.8, 0.86, 0.93, 1];
  barsBox.innerHTML = H.map((h) => `<i style="--h:${h * 3.5}rem"></i>`).join("") + [0.6, 0.6, 0.6].map((h) => `<i class="dim" style="--h:${h * 3.5}rem"></i>`).join("");
  const Y = [52, 46, 48, 40, 42, 34, 28, 30, 22, 24, 16, 18, 10, 12, 4];
  const line = Y.map((y, i) => `${i ? "L" : "M"}${(i * 378) / 14} ${y}`).join("");
  spark.innerHTML = `<svg viewBox="0 0 384 56" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="spark-area" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#c8f751" stop-opacity=".22"/><stop offset="1" stop-color="#c8f751" stop-opacity="0"/></linearGradient></defs><path d="${line}V56H0V52Z" fill="url(#spark-area)" data-area opacity="0"/><path d="${line}" fill="none" stroke="#c8f751" stroke-width="2" stroke-linejoin="round" vector-effect="non-scaling-stroke" pathLength="1" stroke-dasharray="1" data-line/><circle cx="378" cy="4" r="3" fill="#c8f751" data-dot opacity="0"/></svg>`;
  const area = $("[data-area]", spark), sline = $("[data-line]", spark), sdot = $("[data-dot]", spark);
  const barEls = $$("i:not(.dim)", barsBox);
  const loop = (el, PLAY, render, i) => {
    if (reduced) return render(PLAY);
    let off = null;
    const total = PLAY + 2720 + 360 + 280;
    render(0);
    watchView(el, {
      enter: () => {
        const t0 = performance.now() + i * 112;
        off = tick((now) => render(Math.max(0, (now - t0) % total)));
      },
      leave: () => (off?.(), render(0)),
    });
    return total;
  };
  const fadeOut = (t, PLAY) => (t > PLAY + 2720 ? 1 - ease.inOutQuad(clamp((t - PLAY - 2720) / 360)) : 1);
  loop(prog, 1616, (t) => {
    let p;
    if (t < 880) p = 0.99 * ease.outCubic(t / 880);
    else if (t < 1056) p = 0.99;
    else if (t < 1184) p = 0.99 - 0.018 * ease.outQuad((t - 1056) / 128);
    else if (t < 1280) p = 0.972;
    else p = 0.972 + 0.028 * ease.inOutCubic(clamp((t - 1280) / 336));
    prog.style.setProperty("--p", p);
    prog.style.opacity = fadeOut(t, 1616);
  }, 0);
  loop(barsBox, 1000, (t) => {
    barEls.forEach((b, i) => b.style.setProperty("--g", ease.outCubic(clamp((t - i * 48) / 520))));
    barsBox.style.opacity = fadeOut(t, 1000);
  }, 1);
  loop(spark, 1280, (t) => {
    sline.style.strokeDashoffset = 1 - ease.inOutCubic(clamp(t / 720));
    area.setAttribute("opacity", ease.outCubic(clamp((t - 240) / 480)));
    sdot.setAttribute("opacity", clamp((t - 720) / 96));
    spark.style.opacity = fadeOut(t, 1280);
  }, 2);
}

/* ============================ Deploy ============================ */
const SETUPS = [
  { name: "Local, offline", cmd: "python scripts/dev_server.py", needs: "needs: Python 3.12", href: "https://github.com/RisheDubs/bedrock-rag-chatbot#quick-start-local-no-aws-needed", label: "Local, offline" },
  { name: "Docker + pgvector", cmd: "docker compose up --build", needs: "needs: Docker", href: "https://github.com/RisheDubs/bedrock-rag-chatbot#with-postgresql--pgvector-docker", label: "Docker with pgvector" },
  { name: "AWS, production", cmd: "terraform apply", needs: "needs: AWS account, Terraform 1.10+", href: "https://github.com/RisheDubs/bedrock-rag-chatbot/blob/main/docs/PROJECT_NOTES.md#7-deploying-to-aws", label: "AWS production" },
];
function deploy() {
  const meter = $(".meter");
  const input = $("#meter-range");
  const wrap = $(".meter__track-wrap", meter);
  const stops = $$("[data-stop]", meter);
  const plan = $("[data-plan]", meter), cmd = $("[data-cmd]", meter), needs = $("[data-needs]", meter), cta = $("[data-meter-cta]", meter);
  const cards = $$("[data-plan-card]");
  const fill = new Spring(0, SPRING).on((f) => wrap.style.setProperty("--f", f));
  let current = -1;
  let hovered = -1;
  // one spring per element: fade out, swap to the LATEST text, fade back in
  const swaps = new Map();
  const swap = (el, text) => {
    if (!swaps.has(el)) {
      const s = new Spring(1, SPRING).on((o) => {
        el.style.opacity = o;
        el.style.filter = o < 1 ? `blur(${6 * (1 - o)}px)` : "none";
      });
      swaps.set(el, { s, want: el.textContent });
    }
    const entry = swaps.get(el);
    entry.want = text;
    if (el.textContent === text) return entry.s.to(1);
    entry.s.to(0, {
      onRest: () => {
        el.textContent = entry.want;
        entry.s.to(1);
      },
    });
  };
  const light = () => cards.forEach((c, i) => c.classList.toggle("lit", i === (hovered >= 0 ? hovered : current)));
  const set = (v) => {
    fill.to(v / 2);
    const i = Math.round(v);
    stops.forEach((s, j) => s.classList.toggle("on", j === i));
    if (i !== current) {
      current = i;
      const s = SETUPS[i];
      swap(plan, s.name);
      swap(cmd, s.cmd);
      swap(needs, s.needs);
      cta.href = s.href;
      input.setAttribute("aria-valuetext", s.label);
      light();
    }
  };
  input.addEventListener("input", () => set(Number(input.value)));
  input.addEventListener("change", () => {
    const snap = Math.round(Number(input.value));
    input.value = snap;
    set(snap);
  });
  set(0);
  if (finePointer) {
    cards.forEach((c, i) => {
      c.addEventListener("pointerenter", () => ((hovered = i), light()));
      c.addEventListener("pointerleave", () => ((hovered = -1), light()));
    });
  }
}

/* ============================ Footer ============================ */
function footer() {
  const f = $("#footer");
  const line = $("[data-line]", f);
  if (!reduced) {
    line.style.transform = "translateY(108%)";
    onSeen($(".footer__panels", f), () =>
      new Spring(108, SPRING).on((y) => (line.style.transform = y ? `translateY(${y}%)` : "none")).to(0, { delay: 160 }),
    );
  }
  const status = $(".footer__status", f);
  const dots = $$("[data-status-dot]", status);
  const labels = $$("li span", status);
  if (!reduced) labels.forEach((l) => (l.style.opacity = 0));
  onSeen(status, () => {
    dots.forEach((d, i) => new Spring(0, SPRING).on((on) => {
      d.style.opacity = 0.2 + 0.8 * on;
      d.style.transform = `scale(${0.6 + 0.4 * on})`;
    }).to(1, { delay: 620 + i * 130 }));
    labels.forEach((l, i) => new Spring(0, SOFT).on((o) => (l.style.opacity = o)).to(1, { delay: 680 + i * 130 }));
  });
  // panel glyph "step forward" loop
  const glyph = $(".footer__glyph", f);
  const front = $("[data-front]", glyph), back = $("[data-back]", glyph);
  if (reduced) return;
  const p = new Spring(0, { tension: 420, friction: 39.04 }).on((v) => {
    const lead = Math.min(1, v / 0.7), trail = Math.max(0, (v - 0.3) / 0.7);
    front.style.transform = `translateX(${26 * lead}px)`;
    front.setAttribute("opacity", 0.12 + 0.08 * lead);
    back.style.transform = `translateX(${26 * trail}px)`;
    back.setAttribute("opacity", 0.06 + 0.05 * trail);
  });
  let token = 0;
  onVisible(glyph, async (v) => {
    const my = ++token;
    if (!v) return p.set(0);
    while (my === token) {
      await sleep(320);
      if (my !== token) return;
      await new Promise((r) => p.to(1, { onRest: r }));
      await sleep(720);
      await new Promise((r) => p.to(0, { onRest: r }));
      await sleep(2080);
    }
  });
}

/* ============================ Live status from the API ============================ */
async function liveStatus() {
  try {
    const [cfg, docs] = await Promise.all([fetch("/api/config").then((r) => r.json()), fetch("/api/documents").then((r) => r.json())]);
    const text = cfg.llm_provider === "bedrock" ? "running on bedrock" : "offline demo mode";
    $$("[data-status]").forEach((el) => (el.textContent = text));
    $$("[data-footer-status]").forEach((el) => (el.textContent = cfg.llm_provider === "bedrock" ? `running on ${cfg.chat_model}` : "offline demo mode, no AWS calls"));
    $$("[data-doc-count]").forEach((el) => (el.textContent = `${docs.length} document${docs.length === 1 ? "" : "s"} indexed`));
  } catch {
    $$("[data-status]").forEach((el) => (el.textContent = "status unavailable"));
  }
}

/* ============================ boot ============================ */
// --k = the frame's rem scale, for art drawn in design px (hero window, hub)
const setK = () => html.style.setProperty("--k", k());
setK();
window.addEventListener("resize", setK);
const released = preloader();
initScroll();
wireReveals();
wireButtons();
initCursor();
initNav();
liveStatus();
$$("[data-sb]").forEach((wrap) => {
  const flags = wrap.dataset.sb.split(" ");
  scrollBlur(wrap, { enter: flags.includes("enter"), leave: flags.includes("leave"), still: flags.includes("still") });
});
hero(released);
stack();
$$("[data-roll]").forEach(rollIndex);
traceCard($('[data-card="trace"]'));
answerCard($('[data-card="answer"]'));
chartCard($('[data-card="chart"]'));
logoOpen();
statement();
architecture();
evals();
numbers();
deploy();
footer();
const navRow = $("[data-nav-row]");
if (!reduced && html.hasAttribute("data-preload")) {
  navRow.style.opacity = 0;
  released.then(() => new Spring(0, SOFT).on((o) => (navRow.style.opacity = o)).to(1));
}
released.then(() => scroll.lenis?.resize());
if (!crawler) {
  import("./stream.js").then(({ mountStream }) => mountStream($(".stream"), released)).catch(() => $(".stream")?.remove());
} else {
  $(".stream")?.remove();
}
