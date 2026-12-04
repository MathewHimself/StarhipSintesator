/* Созвездия — звёздный синтезатор на Tone.js.
   Каждая звезда — слой мелодии со своим звуком, роль видна по форме (стиль E «Форма = роль»). Соедини звёзды линиями —
   созвездие начнёт играть, обходя звёзды по линиям. Высота звезды на небе = высота ноты.
   На небе одно созвездие; кнопка слева добавляет в него случайную звезду. */
(() => {
  'use strict';

  /* ---------- Данные ---------- */
  // Бас и хор держат гармонию, остальные звёзды — арпеджио с разными узорами и тембрами
  const VOICES = {
    bass:    { name: 'Бас',      k: 1.2,  fx: 1500 },
    choir:   { name: 'Хор',      k: 1.05, fx: 1600 },
    arp:     { name: 'Арпеджио', k: 0.9,  fx: 1500 },
    crystal: { name: 'Кристалл', k: 0.9,  fx: 1000 },
    wave:    { name: 'Волна',    k: 1.0,  fx: 2400 },
    drop:    { name: 'Капля',    k: 0.95, fx: 2600 },
    spark:   { name: 'Искра',    k: 0.9,  fx: 400 },
    shimmer: { name: 'Мерцание', k: 0.92, fx: 350 }
  };
  /* Узор арпеджио: ступени по звукам текущего аккорда (0 — основной тон, 3 — октава выше),
     oct — сдвиг в октавах, step — длительность шага */
  const ARPS = {
    arp:     { pat: [0, 1, 2, 3], oct: 1, step: '16n' },   // вверх
    crystal: { pat: [3, 2, 1, 0], oct: 1, step: '16n' },   // вниз
    wave:    { pat: [0, 2, 3, 2], oct: 0, step: '16n' },   // волна
    drop:    { pat: [0, 3, 1, 3], oct: 1, step: '16n' },   // прыжки, как маримба
    spark:   { pat: [2, 1, 0, 1], oct: 0, step: '16n' },   // струнный щипок
    shimmer: { pat: [3, 2],       oct: 1, step: '8n' }     // редкие ноты с эхом
  };
  // Последовательность аккордов ля минор — фа — до — соль, по такту на аккорд (MIDI-ноты)
  const PROGRESSION = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]];
  const VOICE_KEYS = Object.keys(VOICES);
  const SIZES = {
    small:  { n: 3, name: 'малое',   spread: 2.1 },
    medium: { n: 5, name: 'среднее', spread: 3.0 },
    large:  { n: 7, name: 'большое', spread: 3.6 }
  };
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
  const MAX_STARS = 12;
  const TEMPO_MIN = 56, TEMPO_MAX = 168, TEMPO_STEP = 4;

  /* ---------- Элементы ---------- */
  const $ = (id) => document.getElementById(id);
  const sky = $('sky');
  const starsEl = $('stars');
  const edgesEl = $('edges');
  const defsEl = $('line-defs');
  const labelsEl = $('labels');
  const dragLine = $('drag-line');
  const hintEl = $('hint');
  const toastEl = $('toast');
  const addBtn = $('add-star');
  const countEl = $('star-count');
  const playBtn = $('play');
  const tempoEl = $('tempo');
  const sizesEl = document.querySelector('.side');
  const barEl = document.querySelector('.bar');
  const legendEl = document.querySelector('.legend');
  const worldEl = $('world');
  const zoomEl = $('zoom-reset');

  /* ---------- Состояние ---------- */
  const stars = new Map();   // id → { id, group, voice, nx, ny, k, el, x, y, d }
  let groups = [];           // { id, name, size, starIds, edges: [[a,b]], muted, step, walk, prev }
  let starSeq = 0, groupSeq = 0, nameSeq = 0;
  let playing = false;
  let tempo = 92;
  let drag = null;
  let audio = null;
  const view = { k: 1, x: 0, y: 0 };   // масштаб и сдвиг неба

  /* ---------- Утилиты ---------- */
  const rand = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const edgeKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const hasEdge = (g, a, b) => g.edges.some(([x, y]) => edgeKey(x, y) === edgeKey(a, b));

  /* ---------- Масштаб и панорама ---------- */
  const ZOOM_MIN = 0.4, ZOOM_MAX = 2.5;
  const toWorld = (cx, cy) => ({ x: (cx - view.x) / view.k, y: (cy - view.y) / view.k });
  function applyView() {
    worldEl.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
    zoomEl.textContent = `${Math.round(view.k * 100)}%`;
  }
  function zoomAt(cx, cy, factor) {
    const k = clamp(view.k * factor, ZOOM_MIN, ZOOM_MAX);
    const f = k / view.k;
    view.x = cx - (cx - view.x) * f;
    view.y = cy - (cy - view.y) * f;
    view.k = k;
    applyView();
  }
  function resetView() { view.k = 1; view.x = 0; view.y = 0; applyView(); }
  /* Видимая сейчас часть неба в координатах мира — чтобы новая звезда появилась на экране */
  function visibleArea() {
    const a = safeArea();
    const tl = toWorld(a.left, a.top), br = toWorld(a.right, a.bottom);
    return { ...a, left: tl.x, top: tl.y, right: br.x, bottom: br.y };
  }

  let toastTimer = 0;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('is-on'), 2400);
  }

  /* Свободная область неба: без левой плашки, легенды и нижней панели */
  function safeArea() {
    const W = window.innerWidth, H = window.innerHeight;
    const s = sizesEl.getBoundingClientRect();
    const b = barEl.getBoundingClientRect();
    const l = legendEl.getBoundingClientRect();
    const mobile = W <= 760;
    let left = 40, top = 70, right = W - 40, bottom = b.top - 56;
    if (mobile) { left = 50; right = W - 50; top = s.bottom + 74; }
    else left = s.right + 110;
    if (l.height > 0) top = Math.max(top, l.bottom + 64);
    return { left, top, right, bottom, W, H };
  }

  function starBase() {
    const a = safeArea();
    return clamp(Math.min(a.right - a.left, a.bottom - a.top) * 0.11, 38, 80);
  }

  /* ---------- Звук ---------- */
  let beat = 0;   // счётчик долей: по нему меняется аккорд

  function buildAudio() {
    const limiter = new Tone.Limiter(-1).toDestination();
    const comp = new Tone.Compressor({ threshold: -20, ratio: 3, attack: 0.02, release: 0.25 }).connect(limiter);
    const master = new Tone.Gain(1.4).connect(comp);
    const reverb = new Tone.Reverb({ decay: 4, wet: 0.3 }).connect(master);
    const echo = new Tone.PingPongDelay({ delayTime: '8n', feedback: 0.3, wet: 0.35 }).connect(reverb);
    const soft = new Tone.Filter(3200, 'lowpass').connect(reverb);   // общий мягкий фильтр для арпеджио

    const bass = new Tone.MonoSynth({
      oscillator: { type: 'fatsawtooth', count: 2, spread: 10 },
      filter: { type: 'lowpass', Q: 1.5 },
      filterEnvelope: { attack: 0.01, decay: 0.3, sustain: 0.3, release: 0.6, baseFrequency: 70, octaves: 2.4 },
      envelope: { attack: 0.01, decay: 0.3, sustain: 0.6, release: 0.8 },
      volume: -10
    }).connect(master);

    // Хор — живые голоса (сэмплы «Choir Aahs» из FluidR3 GM, CC BY 3.0)
    const choir = new Tone.Sampler({
      urls: { C3: 'C3.mp3', 'F#3': 'Gb3.mp3', C4: 'C4.mp3', 'F#4': 'Gb4.mp3', C5: 'C5.mp3' },
      baseUrl: 'audio/choir/',
      attack: 0.12,
      release: 1.6,
      volume: 0
    }).connect(reverb);

    const arp = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'square' },
      envelope: { attack: 0.003, decay: 0.14, sustain: 0, release: 0.15 },
      volume: -20
    }).connect(soft);

    const crystal = new Tone.PolySynth(Tone.FMSynth, {
      harmonicity: 2, modulationIndex: 3,
      envelope: { attack: 0.002, decay: 0.7, sustain: 0, release: 0.8 },
      modulationEnvelope: { attack: 0.002, decay: 0.3, sustain: 0, release: 0.3 },
      volume: -11
    }).connect(reverb);

    const wave = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'triangle' },
      envelope: { attack: 0.02, decay: 0.4, sustain: 0.15, release: 0.9 },
      volume: -18
    }).connect(soft);

    const drop = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'sine' },
      envelope: { attack: 0.001, decay: 0.28, sustain: 0, release: 0.2 },
      volume: -17
    }).connect(reverb);

    const spark = new Tone.PluckSynth({ attackNoise: 0.8, dampening: 4200, resonance: 0.9, volume: -8 }).connect(soft);

    const shimmer = new Tone.PolySynth(Tone.Synth, {
      oscillator: { type: 'sine' },
      envelope: { attack: 0.005, decay: 0.35, sustain: 0, release: 0.4 },
      volume: -17
    }).connect(echo);

    Tone.Transport.bpm.value = tempo;
    Tone.Transport.scheduleRepeat(onBeat, '4n');
    return { bass, choir, arp, crystal, wave, drop, spark, shimmer };
  }

  async function unlockAudio() {
    try { await Tone.start(); } catch (e) { /* браузер разрешит со следующего касания */ }
    if (!audio) audio = buildAudio();
  }

  /* Высота звезды на небе (0 — низ, 6 — верх) поднимает её партию по звукам аккорда */
  function degreeOf(star) {
    const a = safeArea();
    const t = 1 - (star.y - a.top) / Math.max(1, a.bottom - a.top);
    return clamp(Math.round(t * 6), 0, 6);
  }
  const chordNow = () => PROGRESSION[Math.floor(beat / 4) % PROGRESSION.length];
  // i-я ступень аккорда: 0,1,2 — звуки аккорда, 3 — основной тон октавой выше и т. д.
  const chordTone = (chord, i, oct) =>
    Tone.Frequency(chord[((i % 3) + 3) % 3] + 12 * (Math.floor(i / 3) + oct), 'midi').toNote();

  function playStar(star, time, chord = chordNow()) {
    if (!audio) return;
    const d = degreeOf(star);
    const v = audio;
    const lift = Math.floor(d / 3);   // выше на небе — выше партия
    if (star.voice === 'bass') {
      let root = chord[0];
      while (root >= 52) root -= 12;
      while (root < 40) root += 12;
      v.bass.triggerAttackRelease(Tone.Frequency(root, 'midi').toNote(), '4n', time, 0.85);
      return;
    }
    if (star.voice === 'choir') {
      if (!v.choir.loaded) return;
      const up = d >= 4 ? 12 : 0;
      v.choir.triggerAttackRelease(chord.map((n) => Tone.Frequency(n + up, 'midi').toNote()), '2n', time, 0.6);
      return;
    }
    const arp = ARPS[star.voice];
    const len = Tone.Time(arp.step).toSeconds();
    arp.pat.forEach((step, i) => {
      const n = chordTone(chord, step + lift, arp.oct);
      const vel = i === 0 ? 0.85 : 0.6;
      v[star.voice].triggerAttackRelease(n, star.voice === 'shimmer' ? '16n' : '32n', time + i * len, vel);
    });
  }

  /* Каждая доля: созвездие делает шаг по своим звёздам */
  function onBeat(time) {
    const chord = chordNow();
    beat++;
    groups.forEach((g) => {
      if (g.muted || g.walk.length < 2) return;
      const id = g.walk[g.step % g.walk.length];
      const prev = g.prev;
      g.prev = id;
      g.step++;
      const star = stars.get(id);
      if (!star) return;
      playStar(star, time, chord);
      Tone.Draw.schedule(() => flash(star, prev), time);
    });
  }

  const fxTimers = new Map();
  function flash(star, prevId) {
    const el = star.el;
    el.classList.remove('is-hit');
    void el.offsetWidth;
    el.classList.add('is-hit');
    clearTimeout(fxTimers.get(star.id));
    fxTimers.set(star.id, setTimeout(() => el.classList.remove('is-hit'), VOICES[star.voice].fx));
    if (prevId != null) {
      const line = edgesEl.querySelector(`.edge[data-key="${edgeKey(prevId, star.id)}"]`);
      if (line) { line.classList.remove('is-lit'); void line.getBBox(); line.classList.add('is-lit'); }
    }
  }

  /* ---------- Созвездия ---------- */
  function spawnGroup(sizeKey) {
    const size = SIZES[sizeKey];
    const a = safeArea();
    const base = starBase();
    const R = base * size.spread;
    // Растягиваем созвездие по форме свободной области (на телефоне — вертикально)
    const portrait = (a.bottom - a.top) > (a.right - a.left);
    const sx = Math.min(portrait ? 0.85 : 1.15, (a.right - a.left) / 2.15 / R);
    const sy = Math.min(portrait ? 1.35 : 0.85, (a.bottom - a.top) / 2.15 / R);
    const existing = [...stars.values()];

    // Центр — самое свободное место
    let best = null, bestScore = -Infinity;
    for (let i = 0; i < 60; i++) {
      const cx = rand(a.left + R * sx, Math.max(a.left + R * sx, a.right - R * sx));
      const cy = rand(a.top + R * sy, Math.max(a.top + R * sy, a.bottom - R * sy));
      const score = existing.length
        ? Math.min(...existing.map((s) => Math.hypot(s.x - cx, s.y - cy) - R * 0.2))
        : -Math.hypot(cx - (a.left + a.right) / 2, cy - (a.top + a.bottom) / 2);
      if (score > bestScore) { bestScore = score; best = { cx, cy }; }
    }

    const g = { id: ++groupSeq, name: `Созвездие ${ROMAN[nameSeq++ % ROMAN.length]}`, size: sizeKey, starIds: [], edges: [], muted: false, step: 0, walk: [], prev: null };
    const voices = shuffle(VOICE_KEYS).slice(0, size.n);
    const placed = [];
    const off = rand(0, Math.PI * 2);
    voices.forEach((voice, i) => {
      // Из нескольких попыток берём точку, где до соседей дальше всего
      let x = best.cx, y = best.cy, room = -1;
      const others = placed.concat(existing);
      for (let tries = 0; tries < 60; tries++) {
        const ang = off + (i / size.n) * Math.PI * 2 + rand(-0.35, 0.35);
        const r = size.n === 7 && i === 0 ? rand(0, R * 0.2) : R * rand(0.75, 1.05);
        const tx = clamp(best.cx + Math.cos(ang) * r * sx, a.left, a.right);
        const ty = clamp(best.cy + Math.sin(ang) * r * sy, a.top, a.bottom);
        const gap = others.length ? Math.min(...others.map((p) => Math.hypot(p.x - tx, p.y - ty))) : Infinity;
        if (gap > room) { room = gap; x = tx; y = ty; }
        if (gap > base * 2.6) break;
      }
      const star = makeStar(g, voice, x, y, a);
      placed.push(star);
      g.starIds.push(star.id);
    });
    groups.push(g);
    render();
    return g;
  }

  function makeStar(g, voice, x, y, a) {
    const id = ++starSeq;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = `star star--${voice} is-new`;
    el.dataset.id = id;
    el.setAttribute('aria-label', `${VOICES[voice].name}, ${g.name}`);
    el.innerHTML = `<span class="star__fx"></span><svg class="star__shape" aria-hidden="true"><use href="#shape-${voice}"/></svg>` +
      `<span class="star__name">${VOICES[voice].name}</span>`;
    el.addEventListener('animationend', (e) => { if (e.animationName === 'star-in') el.classList.remove('is-new'); });
    starsEl.appendChild(el);
    const star = { id, group: g.id, voice, nx: x / a.W, ny: y / a.H, k: VOICES[voice].k * rand(0.92, 1.08), el, x, y, d: 0 };
    stars.set(id, star);
    return star;
  }

  /* Кнопка слева: одна случайная звезда в свободном месте рядом с созвездием */
  function addStar() {
    const g = groups[0];
    if (!g) return;
    if (g.starIds.length >= MAX_STARS) { toast(`В созвездии уже ${MAX_STARS} звёзд — это максимум`); return; }
    const a = visibleArea();
    const base = starBase();
    const list = g.starIds.map((id) => stars.get(id));
    const cx = list.reduce((s, x) => s + x.x, 0) / list.length;
    const cy = list.reduce((s, x) => s + x.y, 0) / list.length;
    const reach = base * (3.4 + list.length * 0.25);
    let best = null, room = -1;
    for (let i = 0; i < 80; i++) {
      const ang = rand(0, Math.PI * 2), r = rand(0.4, 1) * reach;
      const x = clamp(cx + Math.cos(ang) * r * 1.2, a.left, a.right);
      const y = clamp(cy + Math.sin(ang) * r * 0.85, a.top, a.bottom);
      const gap = Math.min(...list.map((p) => Math.hypot(p.x - x, p.y - y)));
      const score = Math.min(gap, base * 3) - Math.hypot(x - cx, y - cy) * 0.04;
      if (score > room) { room = score; best = { x, y }; }
    }
    const voice = VOICE_KEYS[Math.floor(Math.random() * VOICE_KEYS.length)];
    const star = makeStar(g, voice, best.x, best.y, a);
    g.starIds.push(star.id);
    g.announced = false;
    render();
    toast(`Новая звезда: ${VOICES[voice].name}. Соедини её с созвездием`);
  }

  /* Порядок обхода: по линиям от первой соединённой звезды */
  function rebuildWalk(g) {
    const adj = new Map();
    g.edges.forEach(([a, b]) => {
      if (!adj.has(a)) adj.set(a, []);
      if (!adj.has(b)) adj.set(b, []);
      adj.get(a).push(b);
      adj.get(b).push(a);
    });
    const walk = [], seen = new Set();
    const visit = (id) => {
      if (seen.has(id)) return;
      seen.add(id); walk.push(id);
      (adj.get(id) || []).forEach(visit);
    };
    g.edges.forEach(([a]) => visit(a));
    const changed = walk.join() !== g.walk.join();
    g.walk = walk;
    if (changed && g.step >= walk.length) g.step = 0;
  }

  function connect(aId, bId) {
    const a = stars.get(aId), b = stars.get(bId);
    if (!a || !b || aId === bId) return;
    const g = groups.find((x) => x.id === a.group);
    if (hasEdge(g, aId, bId)) return;
    const wasSilent = g.walk.length < 2;
    g.edges.push([aId, bId]);
    rebuildWalk(g);
    if (wasSilent && g.walk.length >= 2) { g.step = 0; g.prev = null; }
    if (g.walk.length === g.starIds.length && !g.announced) {
      g.announced = true;
      toast(`Созвездие собрано — все звёзды звучат (${g.starIds.length})`);
    }
    if (!playing && audio) setPlaying(true);
    render();
  }

  function disconnect(gId, key) {
    const g = groups.find((x) => x.id === gId);
    if (!g) return;
    g.edges = g.edges.filter(([a, b]) => edgeKey(a, b) !== key);
    g.announced = false;
    rebuildWalk(g);
    render();
  }

  function clearSky() {
    groups = [];
    stars.forEach((s) => s.el.remove());
    stars.clear();
    nameSeq = 0;
    resetView();
    spawnGroup('medium');
  }

  /* ---------- Отрисовка ---------- */
  function render() {
    const W = window.innerWidth, H = window.innerHeight;
    const base = starBase();
    stars.forEach((s) => {
      s.x = s.nx * W; s.y = s.ny * H; s.d = Math.round(base * s.k);
      s.el.style.left = `${s.x}px`;
      s.el.style.top = `${s.y}px`;
      s.el.style.setProperty('--d', `${s.d}px`);
      s.el.classList.toggle('is-linked', groups.some((g) => g.id === s.group && g.walk.includes(s.id)));
    });

    // Линии с градиентом от цвета к цвету
    const css = getComputedStyle(document.documentElement);
    const color = (v) => css.getPropertyValue(`--${v}`).trim();
    let defs = '', lines = '';
    groups.forEach((g) => g.edges.forEach(([aId, bId]) => {
      const a = stars.get(aId), b = stars.get(bId);
      const key = edgeKey(aId, bId);
      defs += `<linearGradient id="grad-${key}" gradientUnits="userSpaceOnUse" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}">` +
        `<stop offset="0" stop-color="${color(a.voice)}"/><stop offset="1" stop-color="${color(b.voice)}"/></linearGradient>`;
      lines += `<line class="edge-hit" data-key="${key}" data-group="${g.id}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}"><title>Нажми, чтобы разорвать связь</title></line>` +
        `<line class="edge" data-key="${key}" x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="url(#grad-${key})"/>`;
    }));
    defsEl.innerHTML = defs;
    edgesEl.innerHTML = lines;

    renderLabels(W);
    const n = groups[0] ? groups[0].starIds.length : 0;
    countEl.textContent = `${n} из ${MAX_STARS}`;
    addBtn.disabled = n >= MAX_STARS;
    hintEl.classList.toggle('is-hidden', groups.some((g) => g.edges.length));
  }

  function renderLabels(W) {
    labelsEl.innerHTML = '';
    groups.forEach((g) => {
      const list = g.starIds.map((id) => stars.get(id));
      const cx = list.reduce((s, x) => s + x.x, 0) / list.length;
      const top = Math.min(...list.map((s) => s.y - s.d * 0.7)) - 56;   // заметный отступ над верхней звездой
      const el = document.createElement('div');
      el.className = 'label' + (playing && !g.muted && g.walk.length >= 2 ? ' is-playing' : '');
      el.innerHTML = `<span class="label__name">Созвездие</span>` +
        '<span class="label__eq" aria-hidden="true"><i></i><i></i><i></i></span>';
      el.style.left = `${clamp(cx, 130, W - 130)}px`;
      el.style.top = `${Math.max(top, 40)}px`;
      labelsEl.appendChild(el);
    });
  }

  /* ---------- Управление ---------- */
  function setPlaying(on) {
    playing = on;
    playBtn.setAttribute('aria-pressed', String(on));
    playBtn.setAttribute('aria-label', on ? 'Пауза' : 'Играть');
    if (audio) {
      if (on) Tone.Transport.start('+0.05');
      else Tone.Transport.pause();
    }
    renderLabels(window.innerWidth);
  }

  function setTempo(v) {
    tempo = clamp(v, TEMPO_MIN, TEMPO_MAX);
    tempoEl.textContent = tempo;
    if (audio) Tone.Transport.bpm.rampTo(tempo, 0.2);
  }

  // Звук включается с первого касания (так требуют браузеры)
  let firstGesture = true;
  const gesture = (e) => {
    unlockAudio().then(() => {
      if (firstGesture && !e.target.closest('#play')) setPlaying(true);
      firstGesture = false;
    });
  };
  document.addEventListener('pointerdown', gesture, true);
  document.addEventListener('keydown', gesture, true);
  document.addEventListener('pointerup', () => { if (Tone.context.state !== 'running') Tone.start(); }, true);

  playBtn.addEventListener('click', async () => {
    await unlockAudio();
    setPlaying(!playing);
  });
  $('tempo-down').addEventListener('click', () => setTempo(tempo - TEMPO_STEP));
  $('tempo-up').addEventListener('click', () => setTempo(tempo + TEMPO_STEP));
  addBtn.addEventListener('click', addStar);
  $('clear').addEventListener('click', clearSky);

  edgesEl.addEventListener('click', (e) => {
    const hit = e.target.closest('.edge-hit');
    if (hit) disconnect(Number(hit.dataset.group), hit.dataset.key);
  });

  /* Протяжка линии от звезды к звезде */
  const starAt = (x, y) => {
    const el = document.elementFromPoint(x, y);
    const s = el && el.closest('.star');
    return s ? Number(s.dataset.id) : null;
  };

  starsEl.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.star');
    if (!el) return;
    e.preventDefault();
    const id = Number(el.dataset.id);
    drag = { from: id, x0: e.clientX, y0: e.clientY, moved: false, target: null };
    el.classList.add('is-source');
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* не критично */ }
  });

  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const s = stars.get(drag.from);
    if (!s) return;
    if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 6) drag.moved = true;
    if (!drag.moved) return;
    dragLine.setAttribute('x1', s.x); dragLine.setAttribute('y1', s.y);
    const w = toWorld(e.clientX, e.clientY);
    dragLine.setAttribute('x2', w.x); dragLine.setAttribute('y2', w.y);
    dragLine.classList.add('is-on');
    const t = starAt(e.clientX, e.clientY);
    const target = t && t !== drag.from ? t : null;
    if (target !== drag.target) {
      if (drag.target && stars.get(drag.target)) stars.get(drag.target).el.classList.remove('is-target');
      if (target) stars.get(target).el.classList.add('is-target');
      drag.target = target;
    }
  });

  function endDrag(e, cancelled) {
    if (!drag) return;
    const d = drag;
    drag = null;
    dragLine.classList.remove('is-on');
    const s = stars.get(d.from);
    if (s) s.el.classList.remove('is-source');
    if (d.target && stars.get(d.target)) stars.get(d.target).el.classList.remove('is-target');
    if (cancelled || !s) return;
    if (!d.moved) {
      // Касание — послушать звезду
      unlockAudio().then(() => { playStar(s, Tone.now() + 0.02); flash(s, null); });
      return;
    }
    const t = starAt(e.clientX, e.clientY);
    if (t && t !== d.from) connect(d.from, t);
  }
  window.addEventListener('pointerup', (e) => endDrag(e, false));
  window.addEventListener('pointercancel', (e) => endDrag(e, true));

  // Колёсико / щипок трекпада — масштаб вокруг курсора
  sky.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
  }, { passive: false });

  // Перетаскивание пустого неба — панорама, два пальца — масштаб
  const pans = new Map();
  sky.addEventListener('pointerdown', (e) => {
    if (e.target.closest('.star, .edge-hit')) return;
    pans.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { sky.setPointerCapture(e.pointerId); } catch (err) { /* не критично */ }
    sky.classList.add('is-panning');
  });
  sky.addEventListener('pointermove', (e) => {
    const p = pans.get(e.pointerId);
    if (!p) return;
    if (pans.size === 1) {
      view.x += e.clientX - p.x;
      view.y += e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      applyView();
      return;
    }
    const [a, b] = [...pans.values()];
    const d0 = Math.hypot(a.x - b.x, a.y - b.y), m0 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    p.x = e.clientX; p.y = e.clientY;
    const d1 = Math.hypot(a.x - b.x, a.y - b.y), m1 = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    view.x += m1.x - m0.x; view.y += m1.y - m0.y;
    if (d0 > 0) zoomAt(m1.x, m1.y, d1 / d0); else applyView();
  });
  const endPan = (e) => {
    pans.delete(e.pointerId);
    if (!pans.size) sky.classList.remove('is-panning');
  };
  sky.addEventListener('pointerup', endPan);
  sky.addEventListener('pointercancel', endPan);

  const zoomCenter = (f) => zoomAt(window.innerWidth / 2, window.innerHeight / 2, f);
  $('zoom-in').addEventListener('click', () => zoomCenter(1.25));
  $('zoom-out').addEventListener('click', () => zoomCenter(0.8));
  zoomEl.addEventListener('click', resetView);

  /* Курсор-точка (только мышь): сама плавно догоняет указатель,
     а над звездой перетекает в её центр, вырастает и окрашивается в её цвет — сливается с ней */
  const cursorEl = $('cursor');
  const cur = { x: -100, y: -100, s: 1, px: -100, py: -100, over: null, merged: null };
  document.addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse') { document.body.classList.remove('has-cursor'); return; }
    cur.px = e.clientX; cur.py = e.clientY;
    cur.over = document.elementFromPoint(e.clientX, e.clientY);
    if (!document.body.classList.contains('has-cursor')) {
      cur.x = cur.px; cur.y = cur.py;
      document.body.classList.add('has-cursor');
    }
  }, true);
  document.documentElement.addEventListener('mouseleave', () => document.body.classList.remove('has-cursor'));

  function cursorLoop() {
    let tx = cur.px, ty = cur.py, ts = 1, color = '', op = 1;
    const over = cur.over && cur.over.closest ? cur.over : null;
    let starEl = null;
    if (drag && drag.moved) starEl = drag.target && stars.get(drag.target) ? stars.get(drag.target).el : null;
    else if (over) starEl = over.closest('.star');
    if (starEl) {
      const r = starEl.getBoundingClientRect();
      tx = r.left + r.width / 2; ty = r.top + r.height / 2;
      // точка втягивается в центр звезды, окрашивается в её цвет и растворяется в ней
      const dist = Math.hypot(cur.x - tx, cur.y - ty);
      ts = 0.6;
      op = clamp(dist / 40, 0, 1);
      color = getComputedStyle(starEl).getPropertyValue('--c').trim();
    } else if (over && over.closest('button, .edge-hit')) {
      ts = 2.6; op = 0.3;
    } else if (pans.size) {
      ts = 1.5;
    }
    const k = starEl ? 0.22 : 0.45;
    cur.x += (tx - cur.x) * k;
    cur.y += (ty - cur.y) * k;
    cur.s += (ts - cur.s) * 0.2;
    if (starEl !== cur.merged) {
      if (cur.merged) cur.merged.classList.remove('is-merged');
      if (starEl) starEl.classList.add('is-merged');
      cur.merged = starEl;
    }
    cursorEl.style.transform = `translate(${cur.x}px, ${cur.y}px) scale(${cur.s})`;
    cursorEl.style.backgroundColor = color;
    cursorEl.style.opacity = document.body.classList.contains('has-cursor') ? op : 0;
    requestAnimationFrame(cursorLoop);
  }
  requestAnimationFrame(cursorLoop);

  let resizeRaf = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(render);
  });

  /* ---------- Старт: несоединённое созвездие среднего размера ---------- */
  setTempo(tempo);
  applyView();
  spawnGroup('medium');
})();
