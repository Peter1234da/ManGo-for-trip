/* @ds-bundle: {"format":4,"namespace":"ManGo","components":[{"name":"MangoBot"},{"name":"BotAvatar"},{"name":"HomeHero"},{"name":"TripCard"},{"name":"TripStack"},{"name":"Button"},{"name":"IconButton"},{"name":"TopBar"},{"name":"Chips"},{"name":"MessageBubble"},{"name":"Composer"},{"name":"SearchBar"},{"name":"PopoverMenu"},{"name":"Sheet"},{"name":"ListGroup"},{"name":"Toggle"}]} */
/*!
 * <mango-bot> — the ManGo! 走你！ mascot.
 * One file, no dependencies. Works in any page or framework that renders HTML.
 *
 * ── Usage ─────────────────────────────────────────────────────────────
 *   <script src="mango-bot.js"><\/script>
 *   <mango-bot state="idle" palette="mango"></mango-bot>
 *
 *   const bot = document.querySelector('mango-bot');
 *   bot.set('thinking');        // idle | thinking | happy | surprised | arrived
 *   bot.setPalette('green');    // mango | green | red | sky | violet, or { base, shade, top }
 *   bot.addEventListener('mango-state', e => console.log(e.detail.state));
 *
 * ── Attributes ────────────────────────────────────────────────────────
 *   state     current state (kept in sync when the state changes by itself)
 *   palette   palette name
 *   ground    draw the ground strip under the mango
 *   static    no pointer tracking and no idle hops (for avatars and lists)
 *
 * ── CSS custom properties (set on the element or any ancestor) ─────────
 *   --mango-ground   ground strip colour     default #E6EAF2
 *   --mango-shadow   contact shadow colour   default rgba(21, 26, 38, .18)
 *   --mango-pupil    pupil colour            default #121829
 *
 * The element is 400 × 480 SVG units and keeps that ratio; size it with CSS width.
 */
(() => {
  'use strict';
  if (typeof window === 'undefined' || !window.customElements || customElements.get('mango-bot')) return;

  /* ═══ 1. Palettes ═════════════════════════════════════════════════════
     base  = main skin colour, shade = lower blush / accents, top = shoulder tint */
  const PALETTES = Object.freeze({
    mango:  { label: '芒果黄', base: '#FFB21F', shade: '#FF7A2B', top: '#C8DA48' },
    green:  { label: '青芒',   base: '#8FD14F', shade: '#4FB02F', top: '#BBDD5C' },
    red:    { label: '红芒',   base: '#FF6A4D', shade: '#E5304A', top: '#F7C04A' },
    sky:    { label: '天空蓝', base: '#2F7BFF', shade: '#1B55D9', top: '#62C8FF' },
    violet: { label: '紫罗兰', base: '#7A5CFF', shade: '#5B3BE0', top: '#B49CFF' },
  });

  /* ═══ 2. States ═══════════════════════════════════════════════════════
     look:     face blend targets (0–1): happy = ^^ eyes, think = dots + orbiting gaze, wide = surprised eyes
     script:   [seconds after entering, action, power]
     duration: seconds before returning to `then` (looping states have none) */
  const STATES = Object.freeze({
    idle:      { label: '待命',   look: {} },
    thinking:  { label: '思考中', look: { think: 1 } },
    happy:     { label: '开心',   look: { happy: 1 }, script: [[0, 'hop', 640]], duration: 1.8, then: 'idle' },
    surprised: { label: '惊讶',   look: { wide: 1 },  script: [[0, 'hop', 380]], duration: 1.4, then: 'idle' },
    arrived:   { label: '到达',   look: { happy: 1 }, script: [[0, 'hop', 700], [0.82, 'bigHop', 560]], duration: 2.6, then: 'idle' },
  });

  /* ═══ 3. Geometry (SVG units) ═════════════════════════════════════════
     Inside the character group the origin is the mango's tip; negative y is up. */
  const VIEW = { w: 400, h: 480, cx: 200, ground: 420 };
  const BODY = 'M0 -250 C56 -250 100 -206 100 -150 C100 -94 60 -58.4 10 -8 C1.7 0.6 -1.7 0.6 -10 -8 ' +
               'C-60 -58.4 -100 -94 -100 -150 C-100 -206 -56 -250 0 -250 Z';
  const SPECULAR = 'M-75.2 -177.4 Q-69.1 -212.2 -35.1 -221.9 Q-49.8 -194.8 -75.2 -177.4 Z'; // upper-left gloss
  const RIM = 'M101 -134 C98 -104 72 -72 46 -48 C62 -72 84 -106 101 -134 Z';               // lower-right bounce light
  const FACE = { y: -160, eyeX: 35, eyeR: 25, pupilR: 13, travel: 10, cheekX: 62, cheekY: -124 };
  const STEM = 'M0 -244 Q-3 -262 6 -273';
  const LEAF = {
    pivot: [6, -272],
    blade: 'M6 -272 C22 -302 60 -304 82 -286 C62 -264 28 -262 6 -272 Z',
    under: 'M6 -272 C36 -282 56 -286 82 -286 C62 -270 34 -266 6 -272 Z',
    rib: 'M11 -274 C32 -284 50 -288 72 -286',
    veins: 'M30 -281 q5 -9 11 -13 M46 -285 q4 -7 10 -10 M32 -279 q5 7 11 9 M48 -283 q5 6 12 7',
  };
  const DOTS = { xs: [-92, -68, -44], y: -284, r: 5.5 };

  /* ═══ 4. Motion tuning ════════════════════════════════════════════════
     Springs are [stiffness, damping]. Times are seconds, distances SVG units. */
  const MOTION = {
    gravity: 2600,
    springs: { squash: [300, 15], pupil: [220, 18], lean: [120, 11], leaf: [90, 7] },
    crouch: { scale: 0.8, time: 0.11 },
    land: { maxSquash: 0.28, squashPer: 1 / 2600, leafKickPer: 1 / 6, leafKickMax: 140 },
    stretch: { per: 1 / 2200, min: -0.08, max: 0.16 },
    breath: { amp: 0.012, rate: 2.2, thinkRate: 3.4 },
    widen: { stand: 0.09, eye: 0.2, pupil: 0.3 },
    blend: { face: 14, think: 8 },
    blink: { time: 0.15, depth: 0.92, gap: [2.2, 5], doubleChance: 0.2, doubleGap: 0.12, first: 2.5 },
    glance: { gap: [1.4, 3.4], centerChance: 0.3, r: [4, 10], first: 1.5 },
    lean: { pointer: 7, pointerReduced: 2, think: 5 },
    leafSway: { amp: 5, ampReduced: 1.5, rate: 2.1, fromFall: 0.014, fallMax: 16, fromLean: 0.4 },
    idleHop: { gap: [8, 14], first: [7, 12], power: 300 },
    hello: { at: 0.7, power: 360 },
    reducedPower: 0.5,
    pointerMemory: 6,
    ripple: { minImpact: 180, life: 0.95, base: 24, per: 1 / 8, small: [36, 100], big: 150, keep: 6 },
    shadow: { rx: 48, shrinkBy: 400, fadeBy: 190, maxH: 160 },
  };

  /* ═══ 5. Helpers ══════════════════════════════════════════════════════ */
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const rand = (a, b) => a + Math.random() * (b - a);
  const randIn = ([a, b]) => rand(a, b);
  const fx = (v, n = 2) => v.toFixed(n);
  const motionQuery = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  class Spring {
    constructor(x = 0) { this.x = x; this.v = 0; }
    step(target, [k, d], dt) { this.v += (k * (target - this.x) - d * this.v) * dt; this.x += this.v * dt; return this.x; }
  }

  // One pointer listener shared by every <mango-bot> on the page.
  const pointer = { x: 0, y: 0, t: -Infinity };
  let pointerBound = false;
  const bindPointer = () => {
    if (pointerBound) return;
    pointerBound = true;
    window.addEventListener('pointermove', e => {
      pointer.x = e.clientX; pointer.y = e.clientY; pointer.t = performance.now() / 1000;
    }, { passive: true });
  };

  // Pause animation for bots that are scrolled out of view.
  const viewport = 'IntersectionObserver' in window
    ? new IntersectionObserver(entries => entries.forEach(e => e.target._setVisible(e.isIntersecting)))
    : null;

  // Animate palette changes (ignored where @property is unsupported).
  if (window.CSS && CSS.registerProperty) {
    [['--mb-base', '#FFB21F'], ['--mb-shade', '#FF7A2B'], ['--mb-top', '#C8DA48']].forEach(([name, initialValue]) => {
      try { CSS.registerProperty({ name, syntax: '<color>', inherits: true, initialValue }); } catch (_) { /* already registered */ }
    });
  }

  /* ═══ 6. Markup ═══════════════════════════════════════════════════════ */
  const STYLE = `
    :host {
      display: inline-block; width: 240px; aspect-ratio: ${VIEW.w} / ${VIEW.h};
      --mb-base: #FFB21F; --mb-shade: #FF7A2B; --mb-top: #C8DA48;
      transition: --mb-base .35s ease, --mb-shade .35s ease, --mb-top .35s ease;
      -webkit-tap-highlight-color: transparent;
    }
    :host([hidden]) { display: none; }
    svg { display: block; width: 100%; height: 100%; outline: none; touch-action: manipulation; }
    svg:focus-visible { outline: 2px solid var(--mb-shade); outline-offset: -4px; border-radius: 16px; }
    .bot { cursor: pointer; }
    .ground { fill: var(--mango-ground, #E6EAF2); }
    :host(:not([ground])) .ground { display: none; }
    .shadow { fill: var(--mango-shadow, rgba(21, 26, 38, .18)); }
    .ripple { fill: none; stroke: var(--mb-shade); }
    .dimple, .dot { fill: var(--mb-shade); }
    .iris { fill: var(--mango-pupil, #121829); }
  `;

  const eye = side => `
        <g class="eye" transform="translate(${side * FACE.eyeX} ${FACE.y})">
          <circle r="${FACE.eyeR}" fill="#fff"/>
          <g class="pupil"><circle class="iris" r="${FACE.pupilR}"/><circle cx="-4" cy="-5" r="4.2" fill="#fff"/></g>
        </g>`;
  const smile = side => `
      <path class="smile" d="M-21 7 Q0 -19 21 7" transform="translate(${side * FACE.eyeX} ${FACE.y})"
            fill="none" stroke="#fff" stroke-width="10" stroke-linecap="round" opacity="0"/>`;
  const cheek = side => `
      <ellipse class="cheek" cx="${side * FACE.cheekX}" cy="${FACE.cheekY}" rx="13" ry="7.5" fill="#fff" opacity="0"/>`;

  // Layer order, bottom to top: ground, ripples, shadow, then the character —
  // skin (gradient, lower blush, sheen, stem dimple, bounce light), gloss, cheeks, eyes, smiles, stem, leaf, thinking dots.
  const template = id => `
<svg viewBox="0 0 ${VIEW.w} ${VIEW.h}" role="button" tabindex="0" aria-label="ManGo 芒果，点一下它会开心">
  <defs>
    <linearGradient id="${id}-skin" gradientUnits="userSpaceOnUse" x1="0" y1="-252" x2="0" y2="-172">
      <stop offset="0" style="stop-color: var(--mb-top)"/>
      <stop offset="1" style="stop-color: var(--mb-base)"/>
    </linearGradient>
    <radialGradient id="${id}-blush" gradientUnits="userSpaceOnUse" cx="0" cy="-26" r="178">
      <stop offset="0" style="stop-color: var(--mb-shade)" stop-opacity="0.9"/>
      <stop offset="1" style="stop-color: var(--mb-shade)" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="${id}-sheen" gradientUnits="userSpaceOnUse" cx="-42" cy="-196" r="96">
      <stop offset="0" stop-color="#fff" stop-opacity="0.34"/>
      <stop offset="1" stop-color="#fff" stop-opacity="0"/>
    </radialGradient>
    <clipPath id="${id}-clip"><path d="${BODY}"/></clipPath>
  </defs>

  <rect class="ground" x="0" y="${VIEW.ground + 2}" width="${VIEW.w}" height="${VIEW.h - VIEW.ground - 2}"/>
  <g class="ripples"></g>
  <ellipse class="shadow" cx="${VIEW.cx}" cy="${VIEW.ground + 4}" rx="${MOTION.shadow.rx}" ry="8"/>

  <g class="bot" transform="translate(${VIEW.cx} ${VIEW.ground})">
    <path d="${BODY}" fill="url(#${id}-skin)"/>
    <rect x="-120" y="-260" width="240" height="270" fill="url(#${id}-blush)" clip-path="url(#${id}-clip)"/>
    <g clip-path="url(#${id}-clip)">
      <rect x="-120" y="-262" width="240" height="220" fill="url(#${id}-sheen)"/>
      <ellipse class="dimple" cx="0" cy="-249" rx="22" ry="6.5" opacity="0.38"/>
      <path d="${RIM}" fill="#fff" opacity="0.22"/>
    </g>
    <path d="${SPECULAR}" fill="#fff" opacity="0.6"/>
    ${cheek(-1)}${cheek(1)}
    <g class="eyes">${eye(-1)}${eye(1)}
    </g>
    ${smile(-1)}${smile(1)}
    <path d="${STEM}" fill="none" stroke="#7A4B25" stroke-width="9" stroke-linecap="round"/>
    <ellipse cx="0" cy="-246" rx="7" ry="3.2" fill="#5E3719"/>
    <g class="leaf">
      <path d="${LEAF.blade}" fill="#22B573"/>
      <path d="${LEAF.under}" fill="#14935A" opacity="0.28"/>
      <path d="${LEAF.rib}" fill="none" stroke="#fff" stroke-opacity="0.42" stroke-width="3" stroke-linecap="round"/>
      <path d="${LEAF.veins}" fill="none" stroke="#fff" stroke-opacity="0.3" stroke-width="2" stroke-linecap="round"/>
    </g>
    <g class="dots" opacity="0">${DOTS.xs.map(x => `<circle class="dot" cx="${x}" cy="${DOTS.y}" r="${DOTS.r}"/>`).join('')}</g>
  </g>
</svg>`;

  /* ═══ 7. The element ══════════════════════════════════════════════════ */
  let uid = 0;

  class MangoBot extends HTMLElement {
    static get observedAttributes() { return ['state', 'palette']; }
    static get states() { return Object.keys(STATES).map(id => ({ id, label: STATES[id].label })); }
    static get palettes() { return PALETTES; }

    constructor() {
      super();
      const root = this.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>${STYLE}</style>${template('mb' + (++uid))}`;
      const one = s => root.querySelector(s), all = s => Array.from(root.querySelectorAll(s));
      this._el = {
        svg: one('svg'), bot: one('.bot'), shadow: one('.shadow'), ripples: one('.ripples'),
        eyes: one('.eyes'), eye: all('.eye'), pupil: all('.pupil'), smile: all('.smile'), cheek: all('.cheek'),
        leaf: one('.leaf'), dots: one('.dots'), dot: all('.dot'),
      };

      this._t = 0;                 // simulation clock in seconds; it stops while the bot is paused
      this._queue = [];            // timed actions: { at, fn }
      this._state = 'idle';
      this._stateEnds = Infinity;
      this._palette = null;
      this._look = { happy: 0, think: 0, wide: 0 };

      this._y = 0; this._vy = 0;   // hop height and vertical speed
      this._crouch = null;         // squash target while winding up a hop
      this._bigLanding = false;
      this._squash = new Spring(1);
      this._lean = new Spring();
      this._leaf = new Spring();
      this._px = new Spring();
      this._py = new Spring();
      this._eyeOpen = 1;

      this._glance = { x: 0, y: 0 };
      this._nextGlance = MOTION.glance.first;
      this._nextBlink = MOTION.blink.first;
      this._blinkAt = -1;
      this._doubleBlink = false;
      this._nextIdleHop = randIn(MOTION.idleHop.first);
      this._ripples = [];

      this._visible = true;
      this._raf = 0;
      this._last = 0;
      this._frame = this._frame.bind(this);

      this._el.bot.addEventListener('click', () => this.set('happy'));
      this._el.svg.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); this.set('happy'); }
      });
    }

    connectedCallback() {
      if (!this._palette) this.setPalette(this.getAttribute('palette') || 'mango');
      if (!this.hasAttribute('state')) this.set('idle');
      if (!this.hasAttribute('static')) {
        this._at(MOTION.hello.at, () => { if (this._state === 'idle') this._hop(MOTION.hello.power); });
      }
      bindPointer();
      if (viewport) viewport.observe(this);
      this._start();
    }

    disconnectedCallback() {
      if (viewport) viewport.unobserve(this);
      this._stop();
    }

    attributeChangedCallback(name, _old, value) {
      if (name === 'state' && value && value !== this._state) this.set(value);
      if (name === 'palette' && value && value !== this._palette) this.setPalette(value);
    }

    /* ─── public API ─── */
    get state() { return this._state; }
    set state(name) { this.set(name); }
    get palette() { return this._palette; }

    set(name) {
      const def = STATES[name];
      if (!def) {
        console.warn(`[mango-bot] Unknown state "${name}". Use one of: ${Object.keys(STATES).join(', ')}.`);
        return this;
      }
      this._queue = [];
      this._crouch = null;
      this._bigLanding = false;
      this._state = name;
      this._stateEnds = def.duration ? this._t + def.duration : Infinity;
      (def.script || []).forEach(([at, action, power]) => this._at(at, () => this._hop(power, action === 'bigHop')));
      if (this.getAttribute('state') !== name) this.setAttribute('state', name);
      this._el.svg.setAttribute('aria-label', `ManGo 芒果（${def.label}），点一下它会开心`);
      this.dispatchEvent(new CustomEvent('mango-state', { detail: { state: name }, bubbles: true, composed: true }));
      return this;
    }

    setPalette(p) {
      const pal = typeof p === 'string' ? PALETTES[p] : p;
      if (!pal || !pal.base) {
        console.warn(`[mango-bot] Unknown palette "${p}". Use one of: ${Object.keys(PALETTES).join(', ')}, or { base, shade, top }.`);
        return this;
      }
      this.style.setProperty('--mb-base', pal.base);
      this.style.setProperty('--mb-shade', pal.shade || pal.base);
      this.style.setProperty('--mb-top', pal.top || pal.base);
      this._palette = typeof p === 'string' ? p : 'custom';
      if (typeof p === 'string' && this.getAttribute('palette') !== p) this.setAttribute('palette', p);
      return this;
    }

    /* ─── loop control ─── */
    _setVisible(v) { this._visible = v; v ? this._start() : this._stop(); }
    _start() {
      if (this._raf || !this._visible || !this.isConnected) return;
      this._last = performance.now();
      this._raf = requestAnimationFrame(this._frame);
    }
    _stop() { cancelAnimationFrame(this._raf); this._raf = 0; }

    _frame(ms) {
      this._raf = requestAnimationFrame(this._frame);
      const dt = clamp((ms - this._last) / 1000, 0, 0.033);
      this._last = ms;
      this._step(dt, ms / 1000);
      this._render();
    }

    /* ─── actions ─── */
    _at(delay, fn) { this._queue.push({ at: this._t + delay, fn }); }

    _hop(power, big = false) {
      if (this._y > 1 || this._vy > 0 || this._crouch !== null) return;
      this._crouch = MOTION.crouch.scale;
      this._at(MOTION.crouch.time, () => {
        this._crouch = null;
        this._vy = power * (motionQuery.matches ? MOTION.reducedPower : 1);
        this._bigLanding = big;
      });
    }

    _land(impact) {
      const L = MOTION.land;
      this._y = 0; this._vy = 0;
      this._squash.x = 1 - Math.min(L.maxSquash, impact * L.squashPer);
      this._squash.v = 0;
      this._leaf.v += clamp(impact * L.leafKickPer, 0, L.leafKickMax) * (Math.random() < 0.5 ? -1 : 1);
      if (impact > MOTION.ripple.minImpact) this._ripple(impact, this._bigLanding);
      this._bigLanding = false;
    }

    _ripple(impact, big) {
      const R = MOTION.ripple, el = document.createElementNS(SVG_NS, 'ellipse');
      el.setAttribute('class', 'ripple');
      el.setAttribute('cx', VIEW.cx);
      el.setAttribute('cy', VIEW.ground + 4);
      this._el.ripples.appendChild(el);
      this._ripples.push({ el, t0: this._t, max: big ? R.big : clamp(impact * R.per, R.small[0], R.small[1]) });
      if (this._ripples.length > R.keep) this._ripples.shift().el.remove();
    }

    /* ─── simulation ─── */
    _step(dt, realNow) {
      const M = MOTION, t = (this._t += dt), reduce = motionQuery.matches, still = this.hasAttribute('static');
      const def = STATES[this._state], thinking = this._state === 'thinking';

      // due actions, then automatic return from one-shot states
      if (this._queue.length) {
        const due = this._queue.filter(a => a.at <= t);
        this._queue = this._queue.filter(a => a.at > t);
        due.forEach(a => a.fn());
      }
      if (t >= this._stateEnds) this.set(def.then || 'idle');

      // face blend
      const look = STATES[this._state].look, L = this._look;
      const kFace = Math.min(1, dt * M.blend.face), kThink = Math.min(1, dt * M.blend.think);
      L.happy += ((look.happy || 0) - L.happy) * kFace;
      L.wide += ((look.wide || 0) - L.wide) * kFace;
      L.think += ((look.think || 0) - L.think) * kThink;

      // hop physics
      if (this._y > 0 || this._vy > 0) {
        this._vy -= M.gravity * dt;
        this._y += this._vy * dt;
        if (this._y <= 0) this._land(-this._vy);
      }

      // squash and stretch
      const breath = 1 + M.breath.amp * Math.sin(t * (thinking ? M.breath.thinkRate : M.breath.rate)) + M.widen.stand * L.wide;
      const squashTarget = this._crouch !== null ? this._crouch
        : this._y > 0 ? 1 + clamp(this._vy * M.stretch.per, M.stretch.min, M.stretch.max)
        : breath;
      this._squash.step(squashTarget, M.springs.squash, dt);

      // gaze and lean
      let gx = 0, gy = 0, lean = 0;
      if (thinking) {
        gx = Math.cos(t * 1.5) * 9;
        gy = -5 + Math.sin(t * 1.5) * 5;
        lean = reduce ? 0 : Math.sin(t * 1.7) * M.lean.think;
      } else if (!still && realNow - pointer.t < M.pointerMemory) {
        const r = this._el.svg.getBoundingClientRect(), sc = r.width / VIEW.w;
        const dx = pointer.x - (r.left + VIEW.cx * sc);
        const dy = pointer.y - (r.top + (VIEW.ground + FACE.y - this._y) * sc);
        const dist = Math.hypot(dx, dy) || 1, mag = Math.min(1, dist / (r.width * 0.45));
        gx = dx / dist * mag * FACE.travel;
        gy = dy / dist * mag * FACE.travel;
        lean = clamp(dx / (r.width * 0.5), -1, 1) * (reduce ? M.lean.pointerReduced : M.lean.pointer);
      } else {
        if (t > this._nextGlance) {
          this._nextGlance = t + randIn(M.glance.gap);
          if (reduce || still || Math.random() < M.glance.centerChance) this._glance = { x: 0, y: 0 };
          else { const a = rand(0, Math.PI * 2), r = randIn(M.glance.r); this._glance = { x: Math.cos(a) * r, y: Math.sin(a) * r * 0.7 }; }
        }
        gx = this._glance.x; gy = this._glance.y;
      }
      this._px.step(gx, M.springs.pupil, dt);
      this._py.step(gy, M.springs.pupil, dt);
      this._lean.step(lean, M.springs.lean, dt);

      // leaf sway: breeze + reaction to falling + counter-lean
      const S = M.leafSway;
      const leafTarget = (reduce ? S.ampReduced : S.amp) * Math.sin(t * S.rate)
        + clamp(-this._vy * S.fromFall, -S.fallMax, S.fallMax) - this._lean.x * S.fromLean;
      this._leaf.step(leafTarget, M.springs.leaf, dt);

      // blinking
      const B = M.blink;
      let open = 1 - 0.12 * L.think;
      if (t > this._nextBlink && this._blinkAt < 0) this._blinkAt = t;
      if (this._blinkAt >= 0) {
        const p = (t - this._blinkAt) / B.time;
        if (p >= 1) {
          this._blinkAt = -1;
          if (this._doubleBlink) { this._doubleBlink = false; this._nextBlink = t + B.doubleGap; }
          else { this._nextBlink = t + randIn(B.gap); this._doubleBlink = Math.random() < B.doubleChance; }
        } else open *= 1 - B.depth * Math.sin(Math.PI * p);
      }
      this._eyeOpen = open;

      // the occasional hop while idle
      if (this._state === 'idle' && !reduce && !still && t > this._nextIdleHop) {
        this._nextIdleHop = t + randIn(M.idleHop.gap);
        this._hop(M.idleHop.power);
      }
    }

    /* ─── drawing ─── */
    _render() {
      const E = this._el, L = this._look, W = MOTION.widen, SH = MOTION.shadow;
      const sy = this._squash.x, sx = Math.pow(sy, -0.55);

      E.bot.setAttribute('transform',
        `translate(${VIEW.cx} ${fx(VIEW.ground - this._y)}) rotate(${fx(this._lean.x)}) scale(${fx(sx, 4)} ${fx(sy, 4)})`);

      const h = Math.min(this._y, SH.maxH);
      E.shadow.setAttribute('rx', fx(SH.rx * (1 - h / SH.shrinkBy) * sx));
      E.shadow.setAttribute('opacity', fx(1 - h / SH.fadeBy, 3));

      const ek = 1 + W.eye * L.wide, pk = 1 - W.pupil * L.wide;
      E.eye.forEach((el, i) => el.setAttribute('transform',
        `translate(${(i ? 1 : -1) * FACE.eyeX} ${FACE.y}) scale(${fx(ek, 3)} ${fx(ek * this._eyeOpen, 3)})`));
      const pupil = `translate(${fx(this._px.x)} ${fx(this._py.x)}) scale(${fx(pk, 3)})`;
      E.pupil.forEach(el => el.setAttribute('transform', pupil));
      E.eyes.setAttribute('opacity', fx(1 - L.happy, 3));
      E.smile.forEach(el => el.setAttribute('opacity', fx(L.happy, 3)));
      E.cheek.forEach(el => el.setAttribute('opacity', fx(0.26 * L.happy, 3)));

      E.leaf.setAttribute('transform', `rotate(${fx(this._leaf.x)} ${LEAF.pivot[0]} ${LEAF.pivot[1]})`);

      E.dots.setAttribute('opacity', fx(L.think, 3));
      E.dot.forEach((el, i) => {
        const w = Math.max(0, Math.sin(this._t * 5 - i * 0.9));
        el.setAttribute('cy', fx(DOTS.y - 6 * w));
        el.setAttribute('opacity', fx(0.25 + 0.75 * w));
      });

      const R = MOTION.ripple;
      for (let i = this._ripples.length - 1; i >= 0; i--) {
        const rp = this._ripples[i], q = (this._t - rp.t0) / R.life;
        if (q >= 1) { rp.el.remove(); this._ripples.splice(i, 1); continue; }
        const rx = R.base + q * rp.max;
        rp.el.setAttribute('rx', fx(rx, 1));
        rp.el.setAttribute('ry', fx(rx * 0.16, 1));
        rp.el.setAttribute('opacity', fx(0.6 * (1 - q), 3));
        rp.el.setAttribute('stroke-width', fx(1 + 3 * (1 - q)));
      }
    }
  }

  window.MangoBot = MangoBot;
  customElements.define('mango-bot', MangoBot);
})();

/* ═══ ManGo! UI runtime ════════════════════════════════════════════════
   Plain DOM, no dependencies. Styles live in bundle.css; every duration and
   curve is read from the tokens (--dur-*, --ease-*), so a token edit retunes
   the motion everywhere. */
(() => {
  'use strict';
  if (typeof window === 'undefined' || window.ManGo) return;

  const reduceQ = window.matchMedia ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tok = (name, fallback) => {
    const v = getComputedStyle(document.documentElement).getPropertyValue('--mg-' + name).trim();
    return v || fallback;
  };
  const ms = (name, fallback) => {
    const v = tok(name, '');
    const n = parseFloat(v);
    return isNaN(n) ? fallback : (/ms$/.test(v) ? n : n * 1000);
  };
  const travel = d => (reduceQ.matches ? 1 : d); // reduced motion: no travel, fades stay

  /* ── Icons: 24-unit grid, 1.8 stroke, round caps, currentColor ── */
  const PATHS = {
    back: '<path d="M15 5l-7 7 7 7"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
    more: '<circle cx="6" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="18" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4 4"/>',
    grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><path d="M16.75 13.5v6.5M13.5 16.75H20"/>',
    mic: '<rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/>',
    voice: '<path d="M4.5 10.5v3M8.25 7.5v9M12 4.5v15M15.75 7.5v9M19.5 10.5v3"/>',
    up: '<path d="M12 19V5.5M6 11l6-6 6 6"/>',
    clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    chevron: '<path d="M9.5 5.5l6.5 6.5-6.5 6.5"/>',
    external: '<path d="M8 16L16 8M9.5 8H16v6.5"/>',
    profile: '<circle cx="12" cy="12" r="8.75"/><circle cx="12" cy="10" r="3"/><path d="M6.6 18.1c1.3-1.9 3.1-2.9 5.4-2.9s4.1 1 5.4 2.9"/>',
    share: '<path d="M12 14.5V4M8 8l4-4 4 4"/><path d="M5 11.5v7A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5v-7"/>',
    photo: '<rect x="3.5" y="5" width="17" height="14" rx="3"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 3.5 3 3-2.5 4.5 4"/>',
    camera: '<path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.2l1.5-2h5.6l1.5 2h2.2A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z"/><circle cx="12" cy="12.5" r="3.5"/>',
    folder: '<path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4.5l2 2H19A1.5 1.5 0 0 1 20.5 9v8.5A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z"/>',
    spark: '<path d="M12 3.5l2.1 6.4 6.4 2.1-6.4 2.1L12 20.5l-2.1-6.4L3.5 12l6.4-2.1z" fill="currentColor" stroke="none"/>',
    map: '<path d="M9 4.5L3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5 9 4.5zM9 4.5v13M15 6.5v13"/>',
    pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
    trash: '<path d="M4.5 7h15M9.5 7V5h5v2M6.5 7l1 12.5h9l1-12.5"/>'
  };
  const icon = (name, cls) => `<svg class="mg-icon${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name] || ''}</svg>`;

  /* ── Popover: grows out of its trigger, shrinks back into it ── */
  let openPop = null;
  function popover(trigger, items, opts = {}) {
    if (openPop) {
      const same = openPop.trigger === trigger;
      openPop.close();
      if (same) return null;
    }
    const host = opts.container || null;
    const el = document.createElement('div');
    el.className = 'mg-popover';
    el.setAttribute('role', 'menu');
    if (host) el.setAttribute('data-in', '');
    items.forEach(it => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mg-menu-item' + (it.danger ? ' mg-menu-item--danger' : '');
      b.setAttribute('role', 'menuitem');
      b.innerHTML = (it.icon ? icon(it.icon) : '') + '<span>' + esc(it.label) + '</span>';
      b.addEventListener('click', () => { api.close(); if (it.onSelect) it.onSelect(it); });
      el.appendChild(b);
    });
    (host || document.body).appendChild(el);

    const tr = trigger.getBoundingClientRect();
    const hr = host ? host.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight };
    const w = el.offsetWidth, h = el.offsetHeight;
    const below = opts.placement ? opts.placement === 'bottom' : (tr.top - hr.top) < hr.height / 2;
    const right = (tr.left + tr.width / 2 - hr.left) > hr.width / 2;
    const left = clamp(right ? tr.right - hr.left - w : tr.left - hr.left, 8, hr.width - w - 8);
    const top = clamp(below ? tr.top - hr.top : tr.bottom - hr.top - h, 8, hr.height - h - 8);
    el.style.left = left + 'px';
    el.style.top = top + 'px';
    const ox = tr.left + tr.width / 2 - hr.left - left, oy = tr.top + tr.height / 2 - hr.top - top;
    el.style.transformOrigin = `${ox}px ${oy}px`;
    const seed = { transform: `scale(${(tr.width / w).toFixed(3)}, ${(tr.height / h).toFixed(3)})`, borderRadius: `${w / 2}px / ${h / 2}px`, opacity: 0, filter: 'blur(6px)' };
    const full = { transform: 'none', borderRadius: tok('radius-popover', '24px'), opacity: 1, filter: 'blur(0px)' };
    const kids = Array.from(el.children);

    trigger.style.transition = `opacity ${ms('dur-fast', 180)}ms`;
    trigger.style.opacity = '0';
    trigger.setAttribute('aria-expanded', 'true');
    el.animate(reduceQ.matches ? [{ opacity: 0 }, { opacity: 1 }] : [seed, full],
      { duration: ms('dur-morph', 380), easing: tok('ease-spring', 'ease-out'), fill: 'both' });
    kids.forEach((k, i) => k.animate([{ opacity: 0, transform: `translateY(${travel(below ? -6 : 6)}px)` }, { opacity: 1, transform: 'none' }],
      { duration: ms('dur-base', 300), delay: 70 + i * 28, easing: tok('ease-out', 'ease-out'), fill: 'both' }));
    requestAnimationFrame(() => kids[0] && kids[0].focus({ preventScroll: true }));

    let closed = false;
    const onDown = e => { if (!el.contains(e.target) && !trigger.contains(e.target)) api.close(); };
    const onKey = e => { if (e.key === 'Escape') { api.close(); trigger.focus(); } };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey);

    const api = {
      el, trigger,
      close() {
        if (closed) return;
        closed = true;
        if (openPop === api) openPop = null;
        document.removeEventListener('pointerdown', onDown, true);
        document.removeEventListener('keydown', onKey);
        kids.forEach(k => k.animate([{ opacity: 1 }, { opacity: 0 }], { duration: ms('dur-fast', 180) * 0.6, fill: 'both' }));
        const a = el.animate(reduceQ.matches ? [{ opacity: 1 }, { opacity: 0 }] : [full, seed],
          { duration: ms('dur-morph-out', 240), easing: tok('ease-in', 'ease-in'), fill: 'both' });
        setTimeout(() => { trigger.style.opacity = ''; }, ms('dur-morph-out', 240) * 0.55);
        trigger.setAttribute('aria-expanded', 'false');
        a.finished.then(() => el.remove(), () => el.remove());
        if (opts.onClose) opts.onClose();
      }
    };
    openPop = api;
    return api;
  }

  /* ── Sheet: rises on the sheet curve, follows the finger, flicks closed ── */
  function sheet(content, opts = {}) {
    const host = opts.container || null;
    const scrim = document.createElement('div');
    scrim.className = 'mg-scrim';
    const el = document.createElement('div');
    el.className = 'mg-sheet';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    if (opts.label) el.setAttribute('aria-label', opts.label);
    if (host) { scrim.setAttribute('data-in', ''); el.setAttribute('data-in', ''); }
    if (opts.top != null) el.style.setProperty('--mg-sheet-top', typeof opts.top === 'number' ? opts.top + 'px' : opts.top);
    el.innerHTML = '<div class="mg-sheet__grabber"></div><div class="mg-sheet__head"><button type="button" class="mg-icon-btn mg-press" aria-label="关闭">' + icon('close') + '</button></div><div class="mg-sheet__body"></div>';
    const body = el.querySelector('.mg-sheet__body');
    if (typeof content === 'string') body.innerHTML = content; else if (content) body.appendChild(content);
    (host || document.body).append(scrim, el);
    enhance(body);

    const dSheet = ms('dur-sheet', 480);
    scrim.animate([{ opacity: 0 }, { opacity: 1 }], { duration: dSheet, easing: tok('ease-out', 'ease-out'), fill: 'both' });
    el.animate([{ transform: reduceQ.matches ? 'none' : 'translateY(100%)', opacity: reduceQ.matches ? 0 : 1 }, { transform: 'translateY(0)', opacity: 1 }],
      { duration: dSheet, easing: tok('ease-sheet', 'ease-out') });
    el.querySelector('.mg-sheet__head button').addEventListener('click', () => api.close());
    const onKey = e => { if (e.key === 'Escape') api.close(); };
    document.addEventListener('keydown', onKey);
    scrim.addEventListener('click', () => api.close());

    // drag to dismiss
    let y0 = null, dy = 0, t0 = 0, last = [];
    el.addEventListener('pointerdown', e => {
      if (e.target.closest('button, input, a, .mg-toggle') || body.scrollTop > 0 && body.contains(e.target)) return;
      y0 = e.clientY; dy = 0; t0 = performance.now(); last = [[t0, y0]];
      el.setPointerCapture(e.pointerId);
    });
    el.addEventListener('pointermove', e => {
      if (y0 === null) return;
      const raw = e.clientY - y0;
      dy = raw > 0 ? raw : raw * 0.18; // rubber band upward
      el.style.transform = `translateY(${dy}px)`;
      scrim.style.opacity = String(clamp(1 - dy / el.offsetHeight, 0, 1));
      last.push([performance.now(), e.clientY]); if (last.length > 5) last.shift();
    });
    const release = () => {
      if (y0 === null) return;
      y0 = null;
      const [ta, ya] = last[0], [tb, yb] = last[last.length - 1];
      const v = (yb - ya) / Math.max(1, tb - ta); // px per ms
      if (dy > el.offsetHeight * 0.25 || v > 0.6) api.close(v);
      else {
        el.animate([{ transform: `translateY(${dy}px)` }, { transform: 'translateY(0)' }], { duration: ms('dur-release', 420), easing: tok('ease-spring', 'ease-out') });
        el.style.transform = '';
        scrim.style.opacity = '';
      }
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);

    let closed = false;
    const api = {
      el, body,
      close(velocity) {
        if (closed) return;
        closed = true;
        document.removeEventListener('keydown', onKey);
        const from = el.style.transform || 'translateY(0)';
        const d = velocity ? clamp(ms('dur-base', 300) / Math.max(1, velocity), 140, ms('dur-base', 300)) : ms('dur-base', 300);
        const a = el.animate([{ transform: from, opacity: 1 }, { transform: reduceQ.matches ? from : 'translateY(100%)', opacity: reduceQ.matches ? 0 : 1 }],
          { duration: d, easing: tok('ease-in', 'ease-in'), fill: 'both' });
        scrim.animate([{ opacity: getComputedStyle(scrim).opacity }, { opacity: 0 }], { duration: d, fill: 'both' });
        a.finished.then(() => { el.remove(); scrim.remove(); }, () => { el.remove(); scrim.remove(); });
        if (opts.onClose) opts.onClose();
      }
    };
    return api;
  }

  /* ── Chips: one ink pill slides to the selected chip ── */
  function chips(root) {
    if (root.__mg) return root.__mg;
    const ink = document.createElement('span');
    ink.className = 'mg-chips__ink';
    root.prepend(ink);
    const all = () => Array.from(root.querySelectorAll('.mg-chip'));
    all().forEach(c => { if (!c.querySelector('span')) c.innerHTML = '<span>' + c.innerHTML + '</span>'; c.setAttribute('role', 'tab'); });
    root.setAttribute('role', 'tablist');
    const place = (chip, instant) => {
      if (instant) ink.style.transition = 'none';
      ink.style.width = chip.offsetWidth + 'px';
      ink.style.transform = `translateX(${chip.offsetLeft}px)`;
      if (instant) { ink.offsetWidth; ink.style.transition = ''; }
    };
    const select = (chip, instant) => {
      all().forEach(c => c.setAttribute('aria-selected', String(c === chip)));
      place(chip, instant);
      if (!instant) {
        chip.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduceQ.matches ? 'auto' : 'smooth' });
        root.dispatchEvent(new CustomEvent('mg-change', { detail: { value: chip.dataset.value || chip.textContent.trim() }, bubbles: true }));
      }
    };
    root.addEventListener('click', e => { const c = e.target.closest('.mg-chip'); if (c && root.contains(c)) select(c); });
    const start = all().find(c => c.getAttribute('aria-selected') === 'true') || all()[0];
    if (start) requestAnimationFrame(() => select(start, true));
    if (window.ResizeObserver) new ResizeObserver(() => { const s = all().find(c => c.getAttribute('aria-selected') === 'true'); if (s) place(s, true); }).observe(root);
    return (root.__mg = { select: v => { const c = all().find(x => (x.dataset.value || x.textContent.trim()) === v); if (c) select(c); } });
  }

  /* ── Toggle ── */
  function toggle(btn) {
    if (btn.__mg) return;
    btn.__mg = true;
    btn.setAttribute('role', 'switch');
    if (!btn.hasAttribute('aria-checked')) btn.setAttribute('aria-checked', 'false');
    btn.addEventListener('click', () => {
      const on = btn.getAttribute('aria-checked') !== 'true';
      btn.setAttribute('aria-checked', String(on));
      btn.dispatchEvent(new CustomEvent('mg-change', { detail: { checked: on }, bubbles: true }));
    });
  }

  /* ── Composer: voice button turns into send as soon as there is text ── */
  function composer(root, onSend) {
    if (root.__mg) { if (onSend) root.__mg.onSend = onSend; return root.__mg; }
    const input = root.querySelector('.mg-composer__input');
    const send = root.querySelector('.mg-send');
    const state = { onSend: onSend || null };
    const sync = () => root.classList.toggle('is-ready', !!input.value.trim());
    const fire = () => {
      const text = input.value.trim();
      if (!text) return;
      input.value = ''; sync();
      if (state.onSend) state.onSend(text);
      root.dispatchEvent(new CustomEvent('mg-send', { detail: { text }, bubbles: true }));
    };
    input.addEventListener('input', sync);
    input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); fire(); } });
    if (send) send.addEventListener('click', () => { if (root.classList.contains('is-ready')) fire(); });
    sync();
    return (root.__mg = state);
  }

  /* ── SearchBar: focusing the field folds the lead button away and brings a close button ── */
  function searchbar(root) {
    if (root.__mg) return;
    root.__mg = true;
    const input = root.querySelector('input');
    const close = root.querySelector('.mg-searchbar__close');
    input.addEventListener('focus', () => root.classList.add('is-active'));
    if (close) close.addEventListener('click', () => { input.value = ''; input.blur(); root.classList.remove('is-active'); });
  }

  /* ── Thread helpers ── */
  function say(thread, role, text, opts = {}) {
    const n = document.createElement('div');
    if (role === 'notice') { n.className = 'mg-notice mg-enter-fade'; n.innerHTML = icon('clock') + '<span>' + esc(text) + '</span>'; }
    else if (role === 'time') { n.className = 'mg-timestamp mg-enter-fade'; n.textContent = text; }
    else { n.className = 'mg-bubble mg-bubble--' + (role === 'user' ? 'user' : 'bot') + ' mg-enter'; n.textContent = text; }
    thread.appendChild(n);
    if (opts.scroll !== false) n.scrollIntoView({ block: 'end', behavior: reduceQ.matches ? 'auto' : 'smooth' });
    return n;
  }
  function typing(thread) {
    const n = document.createElement('div');
    n.className = 'mg-bubble mg-bubble--bot mg-enter';
    n.setAttribute('aria-label', 'ManGo 正在思考');
    n.innerHTML = '<span class="mg-typing"><i></i><i></i><i></i></span>';
    thread.appendChild(n);
    n.scrollIntoView({ block: 'end', behavior: reduceQ.matches ? 'auto' : 'smooth' });
    return {
      el: n,
      resolve(text) { // the dots bubble becomes the reply in place
        const h0 = n.offsetHeight, w0 = n.offsetWidth;
        n.removeAttribute('aria-label');
        n.textContent = text;
        const h1 = n.offsetHeight, w1 = n.offsetWidth;
        n.animate([{ width: w0 + 'px', height: h0 + 'px' }, { width: w1 + 'px', height: h1 + 'px' }], { duration: travel(ms('dur-base', 300)), easing: tok('ease-sheet', 'ease-out') });
        n.firstChild && n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms('dur-base', 300), easing: tok('ease-out', 'ease-out') });
        return n;
      },
      remove() { n.remove(); }
    };
  }

  /* The recommended turn: surprised on send → thinking while waiting → happy (or arrived) on reply. */
  function converse({ thread, bot, text, reply, arrived = false, wait = 1400 }) {
    say(thread, 'user', text);
    if (bot) bot.set('surprised');
    return new Promise(done => {
      setTimeout(() => {
        if (bot) bot.set('thinking');
        const t = typing(thread);
        Promise.resolve(typeof reply === 'function' ? reply(text) : reply).then(r => {
          setTimeout(() => {
            t.resolve(r);
            if (bot) bot.set(arrived ? 'arrived' : 'happy');
            done(r);
          }, wait);
        }, () => { t.remove(); if (bot) bot.set('idle'); done(null); });
      }, 480);
    });
  }

  /* ── TripStack: square cards in a deck; swipe the front one away and it slides to the back ── */
  function stack(root) {
    if (root.__mg) return root.__mg;
    const cards = Array.from(root.querySelectorAll(':scope > .mg-trip'));
    if (!cards.length) return null;
    let order = cards.slice();
    const count = root.parentElement && root.parentElement.querySelector('.mg-stack__count');
    if (count && !count.children.length) count.innerHTML = cards.map(() => '<i></i>').join('');
    const pos = d => d === 0 ? 'none' : `translateY(${-[0, 16, 30, 40][Math.min(d, 3)]}px) scale(${[1, 0.95, 0.9, 0.85][Math.min(d, 3)]})`;
    const layout = () => {
      order.forEach((c, d) => {
        c.style.zIndex = String(cards.length - d);
        c.style.transform = pos(d);
        c.style.opacity = d > 2 ? '0' : '1';
        c.classList.toggle('is-front', d === 0);
        c.setAttribute('aria-hidden', d === 0 ? 'false' : 'true');
        c.tabIndex = d === 0 ? 0 : -1;
      });
      if (count) Array.from(count.children).forEach((dot, i) => dot.classList.toggle('on', cards[i] === order[0]));
    };
    root.classList.add('is-js');
    layout();

    const send = (dir, fromX) => { // fly the front card off, then tuck it behind the deck
      const c = order[0], w = root.offsetWidth;
      root.classList.remove('is-dragging');
      const out = `translateX(${dir * w * 1.15}px) rotate(${dir * 14}deg)`;
      c.animate([{ transform: `translateX(${fromX || 0}px) rotate(${(fromX || 0) * 0.04}deg)` }, { transform: out }],
        { duration: travel(ms('dur-base', 300)), easing: tok('ease-in', 'ease-in'), fill: 'forwards' })
        .finished.then(() => {
          order = order.slice(1).concat(c); // whichever way it flew, it goes to the back
          c.getAnimations().forEach(a => a.cancel());
          layout();
          root.dispatchEvent(new CustomEvent('mg-change', { detail: { index: cards.indexOf(order[0]) }, bubbles: true }));
        });
    };
    const next = () => send(1, 0);

    let x0 = null, y0 = 0, dx = 0, t0 = 0, moved = false;
    root.addEventListener('pointerdown', e => {
      if (!e.target.closest('.mg-trip.is-front')) return;
      x0 = e.clientX; y0 = e.clientY; dx = 0; t0 = performance.now(); moved = false;
    });
    root.addEventListener('pointermove', e => {
      if (x0 === null) return;
      dx = e.clientX - x0;
      if (!moved && Math.abs(dx) > 6 && Math.abs(dx) > Math.abs(e.clientY - y0)) { moved = true; root.classList.add('is-dragging'); root.setPointerCapture(e.pointerId); }
      if (moved) order[0].style.transform = `translateX(${dx}px) rotate(${dx * 0.04}deg)`;
    });
    const up = () => {
      if (x0 === null) return;
      x0 = null;
      if (!moved) return;
      const v = Math.abs(dx) / Math.max(1, performance.now() - t0);
      if (Math.abs(dx) > root.offsetWidth * 0.28 || v > 0.6) send(dx > 0 ? 1 : -1, dx);
      else { root.classList.remove('is-dragging'); layout(); }
    };
    root.addEventListener('pointerup', up);
    root.addEventListener('pointercancel', up);
    root.addEventListener('click', e => { if (moved) { e.preventDefault(); e.stopPropagation(); moved = false; } }, true);
    root.addEventListener('keydown', e => { if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); next(); requestAnimationFrame(() => order[0].focus()); } });
    return (root.__mg = { next, get index() { return cards.indexOf(order[0]); } });
  }

  /* ── enhance(): wire everything declared in markup ── */
  function enhance(root = document) {
    root.querySelectorAll('[data-mg-icon]').forEach(n => { if (!n.querySelector('.mg-icon')) n.insertAdjacentHTML('afterbegin', icon(n.dataset.mgIcon)); });
    root.querySelectorAll('.mg-chips').forEach(chips);
    root.querySelectorAll('.mg-toggle').forEach(toggle);
    root.querySelectorAll('.mg-composer').forEach(c => composer(c));
    root.querySelectorAll('.mg-searchbar').forEach(searchbar);
    root.querySelectorAll('.mg-stack').forEach(stack);
    root.querySelectorAll('[data-mg-menu]').forEach(t => {
      if (t.__mgMenu) return;
      t.__mgMenu = true;
      t.setAttribute('aria-haspopup', 'menu');
      t.setAttribute('aria-expanded', 'false');
      t.addEventListener('click', () => {
        let items = [];
        try { items = JSON.parse(t.dataset.mgMenu); } catch (_) { /* leave empty */ }
        popover(t, items, { container: t.closest('[data-mg-stage]') });
      });
    });
    root.querySelectorAll('[data-mg-sheet]').forEach(t => {
      if (t.__mgSheet) return;
      t.__mgSheet = true;
      t.addEventListener('click', () => {
        const tpl = document.getElementById(t.dataset.mgSheet);
        sheet(tpl ? tpl.content.cloneNode(true) : '', { container: t.closest('[data-mg-stage]') });
      });
    });
    return root;
  }

  const api = { icon, icons: Object.keys(PATHS), popover, sheet, chips, stack, toggle, composer, searchbar, say, typing, converse, enhance, MangoBot: window.MangoBot };
  window.ManGo = api;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => enhance()); else enhance();
})();
