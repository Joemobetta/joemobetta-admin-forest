/* Forest scene motion: gentle parallax, drifting leaves on a canvas. */
(function () {
  'use strict';

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var sceneBg = document.getElementById('sceneBg');
  var canvas = document.getElementById('leaves');
  var landing = document.getElementById('landing');

  var CHAT_BG = 'linear-gradient(180deg, rgba(5, 18, 12, 0.86), rgba(4, 15, 10, 0.94)), url("__URL__") center 38% / cover no-repeat';

  // ---------- Forest backdrop ----------
  // The photo is a compact WebP image, stored in the repo as nine base64 text
  // parts (so it can be shipped with plain static files). The parts are joined
  // and decoded here, then used as the backdrop for landing and chat views.
  var FOREST_PARTS = [
    'assets/forest.webp.part00', 'assets/forest.webp.part01', 'assets/forest.webp.part02',
    'assets/forest.webp.part03', 'assets/forest.webp.part04', 'assets/forest.webp.part05',
    'assets/forest.webp.part06', 'assets/forest.webp.part07', 'assets/forest.webp.part08'
  ];

  (function loadForest() {
    if (!window.fetch || !window.atob || !window.Blob || !window.URL) return;
    Promise.all(FOREST_PARTS.map(function (p) {
      return fetch(p).then(function (r) { if (!r.ok) throw new Error('forest'); return r.text(); });
    }))
      .then(function (texts) {
        var bin = atob(texts.join('').replace(/\s+/g, ''));
        var bytes = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        var url = URL.createObjectURL(new Blob([bytes], { type: 'image/webp' }));
        var bg = document.getElementById('sceneBg');
        if (bg) bg.style.backgroundImage = 'url("' + url + '")';
        var chatView = document.getElementById('chatView');
        if (chatView) chatView.style.background = CHAT_BG.replace('__URL__', url);
      })
      .catch(function () {});
  })();

  // ---------- Parallax (pointer + tilt) ----------
  if (sceneBg && !reduceMotion) {
    var targetX = 0, targetY = 0, curX = 0, curY = 0, rafId = null;

    function apply() {
      curX += (targetX - curX) * 0.06;
      curY += (targetY - curY) * 0.06;
      sceneBg.style.transform = 'translate3d(' + curX.toFixed(2) + 'px,' + curY.toFixed(2) + 'px,0) scale(1.07)';
      if (Math.abs(targetX - curX) > 0.05 || Math.abs(targetY - curY) > 0.05) {
        rafId = requestAnimationFrame(apply);
      } else {
        rafId = null;
      }
    }
    function kick() { if (!rafId) rafId = requestAnimationFrame(apply); }

    window.addEventListener('pointermove', function (e) {
      if (landing && landing.hidden) return;
      var nx = (e.clientX / window.innerWidth) * 2 - 1;
      var ny = (e.clientY / window.innerHeight) * 2 - 1;
      targetX = -nx * 12;
      targetY = -ny * 8;
      kick();
    }, { passive: true });

    window.addEventListener('pointerleave', function () {
      targetX = 0; targetY = 0; kick();
    }, { passive: true });
  }

  // ---------- Drifting leaves ----------
  if (!canvas || !canvas.getContext || reduceMotion) return;
  var ctx = canvas.getContext('2d');
  var W = 0, H = 0, dpr = 1;
  var leaves = [];
  var running = true;
  var lastTime = 0;

  var COLORS = [
    [122, 190, 130], [86, 158, 104], [168, 196, 112],
    [214, 186, 104], [64, 128, 92], [150, 208, 138]
  ];

  function makeLeaf(initial) {
    var depth = Math.random(); // 0 far .. 1 near
    return {
      x: Math.random() * W,
      y: initial ? Math.random() * H : -30 - Math.random() * 80,
      size: 7 + depth * 13,
      speedY: 14 + depth * 34,
      speedX: -8 + Math.random() * 26,
      swayAmp: 14 + Math.random() * 30,
      swayFreq: 0.4 + Math.random() * 0.9,
      phase: Math.random() * Math.PI * 2,
      rot: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 1.4,
      alpha: 0.28 + depth * 0.5,
      color: COLORS[Math.floor(Math.random() * COLORS.length)]
    };
  }

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.floor(W * dpr);
    canvas.height = Math.floor(H * dpr);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var count = Math.max(10, Math.min(26, Math.round((W * H) / 62000)));
    leaves = [];
    for (var i = 0; i < count; i++) leaves.push(makeLeaf(true));
  }

  function drawLeaf(l, t) {
    var r = l.size;
    ctx.save();
    ctx.translate(l.x, l.y);
    ctx.rotate(l.rot);
    ctx.globalAlpha = l.alpha;
    ctx.fillStyle = 'rgb(' + l.color[0] + ',' + l.color[1] + ',' + l.color[2] + ')';
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.bezierCurveTo(r * 0.85, -r * 0.5, r * 0.7, r * 0.55, 0, r);
    ctx.bezierCurveTo(-r * 0.7, r * 0.55, -r * 0.85, -r * 0.5, 0, -r);
    ctx.fill();
    ctx.globalAlpha = l.alpha * 0.55;
    ctx.strokeStyle = 'rgba(20,50,30,0.9)';
    ctx.lineWidth = Math.max(0.6, r * 0.07);
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.85);
    ctx.lineTo(0, r * 0.9);
    ctx.stroke();
    ctx.restore();
  }

  function frame(now) {
    if (!running) return;
    var dt = lastTime ? Math.min((now - lastTime) / 1000, 0.05) : 0.016;
    lastTime = now;
    var t = now / 1000;
    ctx.clearRect(0, 0, W, H);
    for (var i = 0; i < leaves.length; i++) {
      var l = leaves[i];
      l.y += l.speedY * dt;
      l.x += (l.speedX + Math.sin(t * l.swayFreq + l.phase) * l.swayAmp) * dt;
      l.rot += l.rotSpeed * dt;
      if (l.y > H + 40 || l.x < -60 || l.x > W + 60) {
        var fresh = makeLeaf(false);
        if (l.x < -60 || l.x > W + 60) fresh.x = Math.random() * W;
        leaves[i] = fresh;
        l = fresh;
      }
      drawLeaf(l, t);
    }
    requestAnimationFrame(frame);
  }

  function start() {
    if (running) return;
    running = true;
    lastTime = 0;
    requestAnimationFrame(frame);
  }
  function stop() { running = false; }

  window.addEventListener('resize', resize, { passive: true });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stop(); else if (!landing || !landing.hidden) start();
  });

  resize();
  start();

  window.ForestScene = {
    setActive: function (active) {
      if (document.hidden) return;
      if (active) start(); else stop();
    }
  };
})();
