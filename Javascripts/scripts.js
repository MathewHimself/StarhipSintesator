(function () {
  "use strict";

  /* ================= Данные ================= */
  // Аккорды: MIDI-ноты по струнам от 6-й (E2) к 1-й (E4), -1 = струна не звучит
  var CHORDS = [
    { name: "Am", notes: [-1, 45, 52, 57, 60, 64] },
    { name: "F",  notes: [41, 48, 53, 57, 60, 65] },
    { name: "C",  notes: [-1, 48, 52, 55, 60, 64] },
    { name: "G",  notes: [43, 47, 50, 55, 59, 67] },
    { name: "E",  notes: [40, 47, 52, 56, 59, 64] },
    { name: "Dm", notes: [-1, -1, 50, 57, 62, 65] },
    { name: "Em", notes: [40, 47, 52, 55, 59, 64] },
    { name: "D",  notes: [-1, -1, 50, 57, 62, 66] }
  ];

  var state = { chord: 0, plugged: false, fx: { drive: false, chorus: false, delay: false } };

  var stageEl = document.querySelector(".stage");
  var canvas = document.getElementById("scene");
  var plugBtn = document.getElementById("plug");
  var plugState = document.getElementById("plug-state");
  var plugHint = plugBtn.querySelector(".plug__hint");
  var hint = document.getElementById("hint");
  var chordsEl = document.getElementById("chords");
  var pedals = Array.prototype.slice.call(document.querySelectorAll(".pedal"));

  stageEl.classList.add("is-unplugged");

  /* ================= Звук (Tone.js) ================= */
  var audio = null;

  function buildAudio() {
    var master = new Tone.Limiter(-1).toDestination();
    var reverb = new Tone.Reverb({ decay: 2.4, wet: 0.2 }).connect(master);
    var delay = new Tone.FeedbackDelay({ delayTime: "8n.", feedback: 0.38, wet: 0 }).connect(reverb);
    var chorus = new Tone.Chorus({ frequency: 1.4, delayTime: 3.5, depth: 0.7, wet: 0 }).connect(delay).start();
    var driveTrim = new Tone.Gain(1).connect(chorus);
    var drive = new Tone.Distortion({ distortion: 0.9, wet: 0 }).connect(driveTrim);

    // «Комбик»: лёгкий перегруз, эквалайзер, фильтр кабинета
    var cab = new Tone.Filter({ type: "lowpass", frequency: 4800, Q: 0.9, rolloff: -24 }).connect(drive);
    var eq = new Tone.EQ3({ low: 1.5, mid: 2.5, high: -1, lowFrequency: 180, highFrequency: 3200 }).connect(cab);
    var ampDrive = new Tone.Distortion({ distortion: 0.12, wet: 0.7 }).connect(eq);
    var preHp = new Tone.Filter({ type: "highpass", frequency: 90 }).connect(ampDrive);
    var plugGain = new Tone.Gain(0).connect(preHp);

    // Без подключения: тонкий сухой звук корпуса
    var dryOut = new Tone.Gain(0.35).connect(master);
    var lp = new Tone.Filter({ type: "lowpass", frequency: 5000 }).connect(dryOut);
    var hp = new Tone.Filter({ type: "highpass", frequency: 420, rolloff: -24 }).connect(lp);
    var unplugGain = new Tone.Gain(1).connect(hp);

    var bus = new Tone.Gain(0.9);
    bus.connect(plugGain);
    bus.connect(unplugGain);

    // Настоящие сэмплы электрогитары (tonejs-instruments, MIT), Tone.js подстраивает высоту между ними
    var files = ["A2", "A3", "A4", "A5", "C3", "C4", "C5", "C6", "Cs2", "Ds3", "Ds4", "Ds5", "E2", "Fs2", "Fs3", "Fs4", "Fs5"];
    var urls = {};
    files.forEach(function (f) { urls[f.replace("s", "#")] = f + ".mp3"; });
    var guitar = new Tone.Sampler({ urls: urls, baseUrl: "audio/guitar/", release: 0.4 }).connect(bus);
    var strings = guitar;

    // Щелчок и гул при подключении штекера
    var click = new Tone.NoiseSynth({ noise: { type: "white" }, envelope: { attack: 0.001, decay: 0.04, sustain: 0 }, volume: -14 }).connect(master);
    var humGain = new Tone.Gain(0).connect(master);
    var hum1 = new Tone.Oscillator(50, "sine").connect(humGain).start();
    var hum2 = new Tone.Oscillator(100, "triangle");
    hum2.volume.value = -10;
    hum2.connect(humGain).start();

    return {
      strings: strings, plugGain: plugGain, unplugGain: unplugGain,
      drive: drive, driveTrim: driveTrim, chorus: chorus, delay: delay,
      click: click, humGain: humGain, hum: [hum1, hum2]
    };
  }

  // Сэмплы начинают грузиться сразу, а звук включается с первого клика
  var loaded = Promise.resolve(false);
  if (typeof Tone !== "undefined") {
    try {
      audio = buildAudio();
      loaded = Tone.loaded().then(function () { return true; }).catch(function () { return false; });
    } catch (e) { audio = null; }
  }

  function ensureAudio() {
    if (!audio) return Promise.resolve(false);
    return Tone.start().then(function () { return loaded; }).catch(function () { return false; });
  }

  function setParam(p, v) { try { if (p && "value" in p) p.value = v; } catch (e) { /* параметр недоступен */ } }

  function applyPlug(withSound) {
    if (!audio) return;
    var on = state.plugged;
    audio.plugGain.gain.rampTo(on ? 1.1 : 0, 0.06);
    audio.unplugGain.gain.rampTo(on ? 0 : 1, 0.06);
    if (withSound) {
      var t = Tone.now();
      audio.click.triggerAttackRelease(0.03, t);
      if (on) {
        audio.humGain.gain.cancelScheduledValues(t);
        audio.humGain.gain.setValueAtTime(0, t);
        audio.humGain.gain.linearRampToValueAtTime(0.22, t + 0.04);
        audio.humGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      }
    }
  }

  function applyFx(name, withPreview) {
    if (!audio) return;
    var on = state.fx[name];
    if (name === "drive") {
      audio.drive.wet.rampTo(on ? 1 : 0, 0.05);
      audio.driveTrim.gain.rampTo(on ? 0.55 : 1, 0.05);
    }
    if (name === "chorus") audio.chorus.wet.rampTo(on ? 0.65 : 0, 0.05);
    if (name === "delay") audio.delay.wet.rampTo(on ? 0.35 : 0, 0.05);
  }

  var STRUM_GAP = 0.016;
  var lastNotes = [null, null, null, null, null, null];

  function strum(dir) {
    ensureAudio().then(function (ok) {
      var notes = CHORDS[state.chord].notes;
      var order = [0, 1, 2, 3, 4, 5];
      if (dir === "up") order.reverse();
      var gap = dir === "up" ? 0.012 : STRUM_GAP;
      var now = ok ? Tone.now() + 0.01 : 0;
      var k = 0;
      // приглушаем струны, которые в новом аккорде не звучат
      if (ok) notes.forEach(function (n, i) { if (n < 0 && lastNotes[i]) { audio.strings.triggerRelease(lastNotes[i], now); lastNotes[i] = null; } });
      order.forEach(function (i) {
        if (notes[i] < 0) return;
        var delayS = k * gap;
        if (ok) {
          var at = now + delayS + Math.random() * 0.004;
          var prev = lastNotes[i];
          if (prev) audio.strings.triggerRelease(prev, at);   // струна глушится новым ударом
          var note = Tone.Frequency(notes[i], "midi").toNote();
          var vel = (dir === "up" ? 0.6 : 0.85) - k * 0.03 + Math.random() * 0.1;
          audio.strings.triggerAttack(note, at, vel);
          lastNotes[i] = note;
        }
        scene3d && scene3d.pluck(i, delayS);
        k++;
      });
      scene3d && scene3d.kick();
      hint.classList.add("is-hidden");
      var btn = chordsEl.children[state.chord];
      if (btn) { btn.classList.remove("is-hit"); void btn.offsetWidth; btn.classList.add("is-hit"); }
    });
  }

  /* ================= Интерфейс ================= */
  chordsEl.innerHTML = CHORDS.map(function (c, i) {
    return '<button class="chord" type="button" data-i="' + i + '" aria-pressed="' + (i === 0) + '">' +
      '<span class="chord__name">' + c.name + '</span><span class="chord__key">' + (i + 1) + '</span></button>';
  }).join("");

  function selectChord(i) {
    state.chord = i;
    Array.prototype.forEach.call(chordsEl.children, function (b, j) { b.setAttribute("aria-pressed", String(j === i)); });
  }

  chordsEl.addEventListener("click", function (e) {
    var b = e.target.closest(".chord");
    if (!b) return;
    selectChord(Number(b.dataset.i));
    ensureAudio();
  });

  plugBtn.addEventListener("click", function () {
    state.plugged = !state.plugged;
    plugBtn.setAttribute("aria-pressed", String(state.plugged));
    plugState.textContent = state.plugged ? "Через усилитель" : "Без усилителя";
    plugHint.textContent = state.plugged ? "Отключить" : "Подключить";
    stageEl.classList.toggle("is-unplugged", !state.plugged);
    scene3d && scene3d.setPlugged(state.plugged);
    ensureAudio().then(function () { applyPlug(true); });
  });

  pedals.forEach(function (p) {
    p.addEventListener("click", function () {
      var name = p.dataset.fx;
      state.fx[name] = !state.fx[name];
      p.setAttribute("aria-pressed", String(state.fx[name]));
      ensureAudio().then(function () { applyFx(name); });
    });
  });

  document.addEventListener("keydown", function (e) {
    if (e.repeat) return;
    var n = parseInt(e.key, 10);
    if (n >= 1 && n <= CHORDS.length) { selectChord(n - 1); strum("down"); return; }
    if (e.code === "Space" || e.key === "ArrowDown") { e.preventDefault(); strum("down"); }
    if (e.key === "ArrowUp") { e.preventDefault(); strum("up"); }
  });

  /* ================= 3D-гитара (Three.js) ================= */
  var scene3d = null;
  try { scene3d = buildScene(); } catch (err) {
    hint.textContent = "3D не запустилось, но аккорды играют с клавиш 1–8";
  }

  function starShape(R, r, rot) {
    var s = new THREE.Shape();
    for (var i = 0; i < 10; i++) {
      var a = rot + i * Math.PI / 5;
      var rad = i % 2 ? r : R;
      var x = Math.cos(a) * rad, y = Math.sin(a) * rad;
      if (i === 0) s.moveTo(x, y); else s.lineTo(x, y);
    }
    s.closePath();
    return s;
  }

  function extrudeStar(R, r, rot, depth, bevel) {
    var g = new THREE.ExtrudeGeometry(starShape(R, r, rot), {
      depth: depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 1
    });
    g.translate(0, 0, -depth / 2);
    return g;
  }

  function buildEnv(renderer) {
    var env = new THREE.Scene();
    var room = new THREE.Mesh(new THREE.BoxGeometry(20, 20, 20), new THREE.MeshBasicMaterial({ color: 0x6b5560, side: THREE.BackSide }));
    env.add(room);
    var panels = [
      [0xffffff, 6, 8, [0, 9, 0], [Math.PI / 2, 0, 0]],
      [0xff6fb5, 4, 10, [-9, 2, 2], [0, Math.PI / 2, 0]],
      [0xffffff, 3, 10, [9, 1, -2], [0, -Math.PI / 2, 0]],
      [0xff8cc4, 10, 3, [0, -4, 9], [0, Math.PI, 0]]
    ];
    panels.forEach(function (p) {
      var m = new THREE.Mesh(new THREE.PlaneGeometry(p[1], p[2]), new THREE.MeshBasicMaterial({ color: p[0], side: THREE.DoubleSide }));
      m.position.set(p[3][0], p[3][1], p[3][2]);
      m.rotation.set(p[4][0], p[4][1], p[4][2]);
      env.add(m);
    });
    var pmrem = new THREE.PMREMGenerator(renderer);
    var tex = pmrem.fromScene(env, 0.04).texture;
    pmrem.dispose();
    return tex;
  }

  function buildScene() {
    if (typeof THREE === "undefined") throw new Error("no three");
    var renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.95;

    var scene = new THREE.Scene();
    scene.environment = buildEnv(renderer);
    var camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);

    scene.add(new THREE.HemisphereLight(0xffffff, 0xff9cc9, 0.35));
    var key = new THREE.DirectionalLight(0xffffff, 1.3);
    key.position.set(-3, 5, 6);
    scene.add(key);
    var glow = new THREE.PointLight(0xff3d9a, 0, 12);
    glow.position.set(0, 0, 3);
    scene.add(glow);

    // Материалы
    var pink = new THREE.MeshPhysicalMaterial({ color: 0xff3d9a, metalness: 0.25, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08, emissive: 0xff2d8e, emissiveIntensity: 0 });
    var pinkLight = new THREE.MeshPhysicalMaterial({ color: 0xff86c0, metalness: 0.35, roughness: 0.3, clearcoat: 1 });
    var chrome = new THREE.MeshStandardMaterial({ color: 0xd9ccd3, metalness: 1, roughness: 0.2 });
    var glitter = new THREE.MeshStandardMaterial({ color: 0xd89ab9, metalness: 0.9, roughness: 0.45 });
    var dark = new THREE.MeshStandardMaterial({ color: 0x2a1a24, metalness: 0.6, roughness: 0.4 });
    var inlay = new THREE.MeshStandardMaterial({ color: 0xff2d8e, emissive: 0xff2d8e, emissiveIntensity: 0.25, metalness: 0.3, roughness: 0.3 });

    var guitar = new THREE.Group();
    var pivot = new THREE.Group();
    pivot.add(guitar);
    scene.add(pivot);

    // Корпус-звезда в три слоя, как на референсе
    var body = new THREE.Mesh(extrudeStar(2.1, 0.95, Math.PI / 2 + 0.25, 0.32, 0.08), pink);
    guitar.add(body);
    var layer = new THREE.Mesh(extrudeStar(1.6, 0.72, Math.PI / 2 + 0.25, 0.08, 0.04), pinkLight);
    layer.position.z = 0.22;
    guitar.add(layer);
    var plate = new THREE.Mesh(extrudeStar(0.95, 0.43, Math.PI / 2 + 0.25, 0.05, 0.02), glitter);
    plate.position.z = 0.3;
    guitar.add(plate);

    // Гриф и накладка
    var neckLen = 4.6, neckX = 0.2 + neckLen / 2;
    var neck = new THREE.Mesh(new THREE.BoxGeometry(neckLen, 0.46, 0.16), pink);
    neck.position.set(neckX, 0, 0.22);
    guitar.add(neck);
    var board = new THREE.Mesh(new THREE.BoxGeometry(neckLen - 0.1, 0.42, 0.04), pinkLight);
    board.position.set(neckX, 0, 0.32);
    guitar.add(board);

    var fretGeo = new THREE.BoxGeometry(0.025, 0.42, 0.03);
    var nutX = 0.2 + neckLen - 0.08;
    var scale = 6.2;
    var inlayFrets = { 3: 1, 5: 1, 7: 1, 9: 1, 12: 1, 15: 1 };
    var starGeo = extrudeStar(0.09, 0.04, Math.PI / 2, 0.01, 0.005);
    var prevX = nutX;
    for (var f = 1; f <= 18; f++) {
      var fx = nutX - scale * (1 - Math.pow(2, -f / 12));
      if (fx < 0.4) break;
      var fret = new THREE.Mesh(fretGeo, chrome);
      fret.position.set(fx, 0, 0.35);
      guitar.add(fret);
      if (inlayFrets[f]) {
        var st = new THREE.Mesh(starGeo, inlay);
        st.position.set((fx + prevX) / 2, 0, 0.345);
        st.rotation.z = 0.3;
        guitar.add(st);
      }
      prevX = fx;
    }
    var nut = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.44, 0.06), chrome);
    nut.position.set(nutX, 0, 0.36);
    guitar.add(nut);

    // Голова-звезда с колками
    var headX = 0.2 + neckLen + 0.45;
    var head = new THREE.Mesh(extrudeStar(0.72, 0.32, Math.PI / 2 - 0.2, 0.14, 0.04), glitter);
    head.position.set(headX, 0, 0.22);
    guitar.add(head);
    var tunerGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.12, 12);
    for (var t = 0; t < 6; t++) {
      var tu = new THREE.Mesh(tunerGeo, inlay);
      tu.rotation.x = Math.PI / 2;
      tu.position.set(headX - 0.25 + t * 0.1, -0.12 + (t % 2) * 0.24, 0.34);
      guitar.add(tu);
    }

    // Бридж, звукосниматель, ручки
    var bridgeX = -0.55;
    var bridge = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.5, 0.1), chrome);
    bridge.position.set(bridgeX, 0, 0.36);
    guitar.add(bridge);
    var pickup = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.48, 0.06), dark);
    pickup.position.set(-0.1, 0, 0.35);
    guitar.add(pickup);
    var knobGeo = new THREE.CylinderGeometry(0.08, 0.09, 0.08, 20);
    [[-0.5, -0.75], [-0.22, -0.95], [0.06, -1.15]].forEach(function (p) {
      var k = new THREE.Mesh(knobGeo, chrome);
      k.rotation.x = Math.PI / 2;
      k.position.set(p[0], p[1], 0.36);
      guitar.add(k);
    });

    // Струны
    var strings = [];
    var stringMats = [];
    var span = nutX + 0.35 - bridgeX;
    for (var s = 0; s < 6; s++) {
      var mat = new THREE.MeshStandardMaterial({ color: 0xf3eef1, metalness: 1, roughness: 0.25, emissive: 0xff2d8e, emissiveIntensity: 0 });
      var radius = 0.011 - s * 0.0012;
      var str = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, span, 6), mat);
      str.rotation.z = Math.PI / 2;
      var y = -0.16 + s * 0.064;
      str.position.set(bridgeX + span / 2, y, 0.39);
      str.userData = { baseY: y, amp: 0, start: 0, phase: s * 1.7 };
      guitar.add(str);
      strings.push(str);
      stringMats.push(mat);
    }

    // Центрирование по габаритам
    var box = new THREE.Box3().setFromObject(guitar);
    var c = box.getCenter(new THREE.Vector3());
    guitar.position.sub(c);

    // Поза как в макете: гриф уходит вправо-вверх
    var base = { x: -0.28, y: 0.32, z: 0.33 };
    var user = { x: 0, y: 0 }, target = { x: 0, y: 0 };
    var kickT = -10;
    var plugged = false;
    var glowLevel = 0;

    function resize() {
      var w = canvas.clientWidth, h = canvas.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      var portrait = w < h;
      base.z = portrait ? 1.15 : 0.33;
      var fitW = portrait ? 6.2 : 10.5;           // какую ширину сцены показать
      var dist = fitW / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / camera.aspect;
      dist = Math.max(dist, portrait ? 13 : 12);
      camera.position.set(0, portrait ? -1.3 : 0.15, dist);
      camera.lookAt(0, portrait ? -1.3 : 0.15, 0);
      camera.updateProjectionMatrix();
    }
    var ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    // Указатель: тянуть = вращать, клик по гитаре = аккорд
    var ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
    var down = null;
    function hit(ev) {
      var r = canvas.getBoundingClientRect();
      ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      return ray.intersectObject(guitar, true).length > 0;
    }
    canvas.addEventListener("pointerdown", function (ev) {
      down = { x: ev.clientX, y: ev.clientY, tx: target.x, ty: target.y, moved: false, onGuitar: hit(ev) };
      if (canvas.setPointerCapture) canvas.setPointerCapture(ev.pointerId);
    });
    canvas.addEventListener("pointermove", function (ev) {
      if (!down) { canvas.classList.toggle("is-over", hit(ev)); return; }
      var dx = ev.clientX - down.x, dy = ev.clientY - down.y;
      if (Math.abs(dx) + Math.abs(dy) > 8) down.moved = true;
      if (down.moved) {
        target.y = Math.max(-1.2, Math.min(1.2, down.ty + dx * 0.006));
        target.x = Math.max(-0.7, Math.min(0.7, down.tx + dy * 0.006));
      }
    });
    function up() {
      if (down && !down.moved && down.onGuitar) strum("down");
      down = null;
    }
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", function () { down = null; });

    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var clock = new THREE.Clock();

    function frame() {
      var t = clock.getElapsedTime();
      user.x += (target.x - user.x) * 0.08;
      user.y += (target.y - user.y) * 0.08;
      var idle = reduce ? 0 : Math.sin(t * 0.6) * 0.12;
      var k = Math.max(0, 1 - (t - kickT) * 4);
      pivot.rotation.set(base.x + user.x + k * 0.03, base.y + user.y + idle, base.z);
      pivot.position.y = reduce ? 0 : Math.sin(t * 0.9) * 0.06;
      var sc = 1 + k * 0.025;
      pivot.scale.set(sc, sc, sc);

      var energy = 0;
      strings.forEach(function (str, i) {
        var d = str.userData;
        var age = t - d.start;
        var amp = age < 0 ? 0 : d.amp * Math.exp(-age * (plugged ? 1.6 : 3.2));
        str.position.y = d.baseY + (reduce ? 0 : Math.sin(t * 85 + d.phase) * amp * 0.018);
        stringMats[i].emissiveIntensity = amp * (plugged ? 2.2 : 1);
        energy += amp;
      });
      glowLevel += ((plugged ? 0.6 : 0) - glowLevel) * 0.05;
      pink.emissiveIntensity = glowLevel * 0.12 + energy * 0.03;
      inlay.emissiveIntensity = 0.25 + glowLevel + energy * 0.25;
      glow.intensity = glowLevel * 2 + energy * 0.6;

      renderer.render(scene, camera);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    return {
      pluck: function (i, delayS) {
        var d = strings[i].userData;
        d.start = clock.getElapsedTime() + delayS;
        d.amp = 1;
      },
      kick: function () { kickT = clock.getElapsedTime(); },
      setPlugged: function (on) { plugged = on; }
    };
  }
})();
