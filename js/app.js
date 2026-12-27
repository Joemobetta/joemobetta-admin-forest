/* Joegetta MoBetta — team chat client (Supabase Auth + RLS + Storage) */
(function () {
  'use strict';

  var CFG = window.TEAM_CONFIG;
  if (!CFG || !window.supabase) {
    document.body.textContent = 'Configuration error: the Supabase client did not load.';
    return;
  }

  var sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  });

  var MAX_BYTES = CFG.MAX_FILE_BYTES;
  var CHUNK_BYTES = CFG.CHUNK_BYTES || 40 * 1024 * 1024;
  var MAX_UPLOAD_BYTES = CFG.MAX_UPLOAD_BYTES || 4 * 1024 * 1024 * 1024;
  var GUEST_EMAIL = String(CFG.GUEST_EMAIL || 'guest@guest.com').toLowerCase();

  // ------------------------------------------------------------------ helpers
  function $(id) { return document.getElementById(id); }

  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v; // only for trusted inline SVG constants
        else if (k.indexOf('on') === 0 && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'dataset') Object.keys(v).forEach(function (d) { el.dataset[d] = v[d]; });
        else el.setAttribute(k, v === true ? '' : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var kid = arguments[i];
      if (kid == null || kid === false) continue;
      if (Array.isArray(kid)) {
        kid.forEach(function (k2) { if (k2 != null) el.append(k2.nodeType ? k2 : document.createTextNode(String(k2))); });
      } else {
        el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
      }
    }
    return el;
  }

  function formatBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(n < 10240 ? 1 : 0) + ' KB';
    if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(n < 10485760 ? 2 : 1) + ' MB';
    return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  }

  function formatWhen(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var now = new Date();
    var time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    var sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) return time;
    var opts = { month: 'short', day: 'numeric' };
    if (d.getFullYear() !== now.getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString([], opts) + ', ' + time;
  }

  function fullWhen(iso) {
    var d = new Date(iso);
    return isNaN(d.getTime()) ? '' : d.toLocaleString();
  }

  function initials(name) {
    var parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return '?';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function roleLabel(role) {
    if (role === 'guest') return 'Guest';
    if (role === 'owner') return 'Owner';
    if (role === 'admin') return 'Admin';
    if (role === 'team_leader') return 'Team Leader';
    return 'Agent';
  }

  function roleHue(role) {
    if (role === 'guest') return 24;
    if (role === 'owner') return 42;
    if (role === 'admin') return 148;
    if (role === 'team_leader') return 268;
    return 202;
  }

  function isPrivileged(role) {
    return role === 'owner' || role === 'admin' || role === 'team_leader';
  }

  function isTeamRole(role) {
    return role === 'owner' || role === 'admin' || role === 'team_leader' || role === 'agent';
  }

  function extOf(name) {
    var m = String(name || '').match(/\.([A-Za-z0-9]{1,10})$/);
    return m ? m[1].toLowerCase() : '';
  }

  function prettyMime(mime, name) {
    mime = String(mime || '').toLowerCase();
    if (mime && mime !== 'application/octet-stream') {
      var sub = mime.split('/')[1] || mime;
      sub = sub.replace(/^x-/, '').replace(/[.+-].*$/, '');
      var map = { javascript: 'JS', 'ecmascript': 'JS', plain: 'TEXT', markdown: 'MD', 'ms-excel': 'XLS', 'spreadsheetml.sheet': 'XLSX', 'msword': 'DOC', 'wordprocessingml.document': 'DOCX', 'pdf': 'PDF', zip: 'ZIP', gzip: 'GZ', 'mp4': 'MP4', 'mpeg': 'MP3', 'octet-stream': 'FILE' };
      return (map[sub] || sub || 'FILE').toUpperCase().slice(0, 6);
    }
    var ext = extOf(name);
    return (ext || 'FILE').toUpperCase().slice(0, 6);
  }

  function isImage(att) {
    if (Number(att.chunk_count) > 1) return false;
    return /^image\//i.test(att.mime_type || '') && !/svg/i.test(att.mime_type || '');
  }

  function pad6(n) {
    var s = String(n);
    while (s.length < 6) s = '0' + s;
    return s;
  }

  // Storage paths for an attachment. A chunked attachment keeps its parts as
  // 000001.part, 000002.part, ... in one folder and the browser joins them on download.
  function chunkPaths(att) {
    var n = Number(att && att.chunk_count) || 1;
    if (n <= 1) return [att.storage_path];
    var m = /^(.*)(\d{6})\.part$/.exec(att.storage_path || '');
    if (!m) return [att.storage_path];
    var out = [];
    for (var i = 1; i <= n; i++) out.push(m[1] + pad6(i) + '.part');
    return out;
  }

  function errText(err) {
    if (!err) return 'Something went wrong. Try again.';
    var m = err.message || err.error_description || err.msg || String(err);
    if (m === 'Failed to fetch' || m === 'Load failed' || m === 'NetworkError when attempting to fetch resource.') {
      return 'Network problem. Check your connection and try again.';
    }
    return m;
  }

  function isAccessError(err) {
    var m = (err && (err.message || err.error_description || err.msg)) || '';
    return /Only active team members|Only admins|Only Team Leaders|Only active member|Guests can only post/i.test(m) || (err && err.code === '42501');
  }

  function toast(msg, type, ms) {
    var box = $('toasts');
    var t = h('div', { class: 'toast' + (type === 'error' ? ' toast-error' : type === 'ok' ? ' toast-ok' : ''), text: msg });
    box.appendChild(t);
    setTimeout(function () {
      t.style.transition = 'opacity .25s ease';
      t.style.opacity = '0';
      setTimeout(function () { t.remove(); }, 260);
    }, ms || (type === 'error' ? 6000 : 3800));
  }

  // ------------------------------------------------------------------ state
  var state = {
    view: 'landing',
    me: null,
    messages: [],
    rendered: {},
    attsByMsg: {},
    signed: {},
    profiles: {},
    profileSig: '',
    avatarSigned: {},
    profileBusy: false,
    threads: [],
    threadId: null,
    treeOpen: false,
    pendingFiles: [],
    pendingSelected: [],
    pendingThumbs: [],
    blockFiles: [],
    sending: false,
    syncing: false,
    pollTimer: null,
    pollTick: 0,
    loadingOlder: false,
    hasMoreOlder: false,
    feedStarted: false
  };

  // ------------------------------------------------------------------ views
  function showView(name) {
    state.view = name;
    $('landing').hidden = name === 'chat';
    $('loginView').hidden = name !== 'login';
    $('chatView').hidden = name !== 'chat';
    if (window.ForestScene) window.ForestScene.setActive(name !== 'chat');
    if (name === 'login') {
      setTimeout(function () { $('loginEmail').focus(); }, 60);
    }
  }

  function showLoginError(msg) {
    var box = $('loginError');
    if (!msg) { box.hidden = true; box.textContent = ''; return; }
    box.textContent = msg;
    box.hidden = false;
  }

  // ------------------------------------------------------------------ auth
  function checkMember() {
    return sb.rpc('team_me').then(function (res) {
      if (res.error) return { ok: false, message: errText(res.error) };
      var row = Array.isArray(res.data) ? res.data[0] : res.data;
      if (!row) return { ok: false, message: 'This account is not allowed in the team chat. Ask an admin to add you.' };
      if (!row.is_active) return { ok: false, message: 'This account has been turned off. Ask an admin to turn it back on.' };
      return { ok: true, me: row };
    }, function (e) {
      return { ok: false, message: errText(e) };
    });
  }

  function handleLoginSubmit(ev) {
    ev.preventDefault();
    var email = $('loginEmail').value.trim().toLowerCase();
    var password = $('loginPassword').value;
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showLoginError('Enter a valid email address.');
    if (!password) return showLoginError('Enter your password.');
    showLoginError('');
    var btn = $('loginSubmit');
    btn.disabled = true;
    btn.textContent = 'Signing in…';
    sb.auth.signInWithPassword({ email: email, password: password }).then(function (res) {
      if (res.error) {
        var m = res.error.message || 'Sign in failed.';
        if (/Invalid login credentials/i.test(m)) m = 'Wrong email or password. Check both and try again.';
        else if (/Email not confirmed/i.test(m)) m = 'This login is not confirmed yet. Ask an admin.';
        throw new Error(m);
      }
      return checkMember().then(function (chk) {
        if (!chk.ok) {
          return sb.auth.signOut().then(function () { throw new Error(chk.message); });
        }
        $('loginPassword').value = '';
        return enterChat(chk.me);
      });
    }).catch(function (e) {
      showView('login');
      showLoginError(errText(e));
    }).then(function () {
      btn.disabled = false;
      btn.textContent = 'Sign in';
    });
  }

  function handleGuestSignIn() {
    showLoginError('');
    var btn = $('guestBtn');
    if (!btn || btn.disabled) return;
    var oldText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Opening the Guest Feed…';
    sb.auth.signInWithPassword({ email: CFG.GUEST_EMAIL, password: CFG.GUEST_PASSWORD }).then(function (res) {
      if (res.error) {
        var m = res.error.message || 'Guest sign in failed.';
        if (/Invalid login credentials/i.test(m)) m = 'The guest login is not ready yet. Ask the team admin to check it.';
        throw new Error(m);
      }
      return checkMember().then(function (chk) {
        if (!chk.ok) {
          return sb.auth.signOut().then(function () { throw new Error(chk.message); });
        }
        return enterChat(chk.me);
      });
    }).catch(function (e) {
      showView('login');
      showLoginError(errText(e));
    }).then(function () {
      btn.disabled = false;
      btn.textContent = oldText;
    });
  }

  function signOut(notice) {
    stopPolling();
    state.me = null;
    state.pollTimer = null;
    document.body.classList.remove('guest-mode');
    $('menuBtn').hidden = false;
    $('treeBtn').hidden = false;
    sb.auth.signOut().catch(function () {});
    showLoginError('');
    showView('login');
    if (notice) showLoginError(notice);
    else { $('loginEmail').value = ''; $('loginPassword').value = ''; }
    closeAllModals();
  }

  function forceOut(message) {
    if (state.view !== 'chat') return;
    toast(message, 'error', 7000);
    signOut(message);
  }

  // ------------------------------------------------------------------ chat entry / polling
  function enterChat(me) {
    state.me = me;
    state.messages = [];
    state.rendered = {};
    state.attsByMsg = {};
    state.signed = {};
    state.profiles = {};
    state.profileSig = '';
    state.avatarSigned = {};
    state.profileBusy = false;
    clearPending();
    $('queueModal').hidden = true;
    state.threads = [];
    state.threadId = null;
    state.treeOpen = false;
    state.hasMoreOlder = false;
    state.feedStarted = false;
    state.pollTick = 0;
    $('feed').textContent = '';
    $('olderBtn').hidden = true;
    $('jumpBtn').hidden = true;
    $('threadBar').hidden = true;
    $('treePanel').hidden = true;
    $('msgInput').value = '';
    $('uploadStatus').hidden = true;
    autoGrow();
    renderPending();
    renderMe();
    showView('chat');
    closeMainMenu();
    loadProfiles().then(function () { return loadThreads(true); }).then(function () { return refreshFeed({ initial: true }); });
    startPolling();
  }

  function renderMe() {
    var me = state.me;
    if (!me) return;
    paintAvatar($('meAvatar'), me.display_name, me.role, me.avatar_path);
    $('meName').textContent = me.display_name;
    var rb = $('meRole');
    rb.textContent = roleLabel(me.role);
    rb.className = 'role-badge role-' + me.role;
    $('meChip').title = me.email + ' · ' + roleLabel(me.role);
    $('adminConsoleBtn').hidden = !(me.role === 'owner' || me.role === 'admin');
    syncRoleUi();
  }

  // Guests get one clean feed: no menu, no workspace, no chat tree.
  function syncRoleUi() {
    var me = state.me;
    var guest = !!(me && me.role === 'guest');
    document.body.classList.toggle('guest-mode', guest);
    $('menuBtn').hidden = guest;
    $('treeBtn').hidden = guest;
    if (guest) {
      closeMainMenu();
      if (state.treeOpen) closeTree();
    }
  }

  function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(function () {
      if (document.hidden || state.view !== 'chat') return;
      state.pollTick++;
      if (state.pollTick % 3 === 0) {
        // Make sure access was not removed while the chat is open.
        checkMember().then(function (chk) {
          if (!chk.ok) {
            forceOut(chk.ok === false && chk.message ? chk.message : 'Your access was removed.');
            return;
          }
          state.me = chk.me;
          renderMe();
          loadProfiles();
          refreshThreads().then(function () { refreshFeed({}); });
        });
      } else {
        refreshThreads().then(function () { refreshFeed({}); });
      }
    }, CFG.POLL_MS);
  }

  function stopPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = null;
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && state.view === 'chat') refreshThreads().then(function () { refreshFeed({}); });
  });
  window.addEventListener('online', function () {
    if (state.view === 'chat') refreshThreads().then(function () { refreshFeed({}); });
  });

  // ------------------------------------------------------------------ feed
  var MSG_COLS = 'id,author_id,author_name,author_role,body,created_at';
  var ATT_COLS = 'id,message_id,file_name,mime_type,size_bytes,storage_path,chunk_count,created_at';

  function feedIsNearBottom() {
    var wrap = $('feedWrap');
    return wrap.scrollHeight - wrap.scrollTop - wrap.clientHeight < 120;
  }

  function scrollToBottom(smooth) {
    var wrap = $('feedWrap');
    wrap.scrollTo({ top: wrap.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  }

  function ensureSigned(paths) {
    var now = Math.floor(Date.now() / 1000);
    var seen = {};
    var need = [];
    paths.forEach(function (p) {
      if (!p || seen[p]) return;
      seen[p] = true;
      var s = state.signed[p];
      if (!s || s.exp - 300 < now) need.push(p);
    });
    if (!need.length) return Promise.resolve();
    return sb.storage.from(CFG.BUCKET).createSignedUrls(need, CFG.SIGNED_URL_TTL).then(function (res) {
      if (res.error || !res.data) return;
      res.data.forEach(function (d) {
        if (d && d.path && d.signedUrl) state.signed[d.path] = { url: d.signedUrl, exp: now + CFG.SIGNED_URL_TTL };
      });
    }, function () {});
  }

  // ------------------------------------------------------------------ profiles / avatars
  function avatarUrlFor(path) {
    if (!path) return '';
    var s = state.avatarSigned[path];
    return s && s.exp - 60 > Math.floor(Date.now() / 1000) ? s.url : '';
  }

  function ensureAvatarSigned(paths) {
    var now = Math.floor(Date.now() / 1000);
    var seen = {};
    var need = [];
    paths.forEach(function (p) {
      if (!p || seen[p]) return;
      seen[p] = true;
      var s = state.avatarSigned[p];
      if (!s || s.exp - 300 < now) need.push(p);
    });
    if (!need.length) return Promise.resolve();
    return sb.storage.from(CFG.BUCKET).createSignedUrls(need, CFG.SIGNED_URL_TTL).then(function (res) {
      if (res.error || !res.data) return;
      res.data.forEach(function (d) {
        if (d && d.path && d.signedUrl) state.avatarSigned[d.path] = { url: d.signedUrl, exp: now + CFG.SIGNED_URL_TTL };
      });
    }, function () {});
  }

  function paintAvatar(el, name, role, path) {
    if (!el) return;
    el.style.setProperty('--h', roleHue(role));
    el.textContent = '';
    var url = avatarUrlFor(path);
    if (url) {
      el.appendChild(h('img', { class: 'avatar-img', src: url, alt: '', decoding: 'async' }));
    } else {
      el.textContent = initials(name);
    }
  }

  function avatarNode(name, role, path) {
    var av = h('span', { class: 'avatar', 'aria-hidden': 'true' });
    paintAvatar(av, name, role, path);
    return av;
  }

  function rebuildFeed() {
    var feed = $('feed');
    if (!feed) return;
    var wrap = $('feedWrap');
    var near = feedIsNearBottom();
    var prevH = wrap.scrollHeight;
    var prevTop = wrap.scrollTop;
    feed.textContent = '';
    state.messages.forEach(function (m) { feed.appendChild(buildMessageNode(m)); });
    ensureEmptyState();
    if (near) scrollToBottom(false);
    else wrap.scrollTop = prevTop + (wrap.scrollHeight - prevH);
  }

  function loadProfiles(force) {
    return sb.rpc('team_profiles').then(function (res) {
      if (res.error || !res.data) return;
      var map = {};
      res.data.forEach(function (p) { map[p.id] = p; });
      var sig = JSON.stringify(res.data.map(function (p) {
        return [p.id, p.display_name || '', p.role || '', p.avatar_path || ''];
      }).sort());
      var changed = sig !== state.profileSig;
      state.profiles = map;
      state.profileSig = sig;
      return ensureAvatarSigned(res.data.map(function (p) { return p.avatar_path; })).then(function () {
        if (!changed && !force) return;
        if (state.me && map[state.me.id]) {
          state.me.display_name = map[state.me.id].display_name;
          state.me.role = map[state.me.id].role;
          state.me.avatar_path = map[state.me.id].avatar_path;
          renderMe();
          if (!$('profileModal').hidden) renderProfile();
        }
        if (state.messages.length) rebuildFeed();
        if (!$('adminModal').hidden) loadMembers();
      });
    }, function () {});
  }

  function groupAttachments(rows) {
    (rows || []).forEach(function (a) {
      if (!state.attsByMsg[a.message_id]) state.attsByMsg[a.message_id] = [];
      state.attsByMsg[a.message_id].push(a);
    });
  }

  function fetchAttachments(messageIds) {
    if (!messageIds.length) return Promise.resolve();
    return sb.from('team_attachments').select(ATT_COLS).in('message_id', messageIds).order('created_at', { ascending: true }).then(function (res) {
      if (res.error) return;
      groupAttachments(res.data);
      var paths = [];
      (res.data || []).forEach(function (a) { paths = paths.concat(chunkPaths(a)); });
      return ensureSigned(paths);
    });
  }

  function ensureEmptyState() {
    var feed = $('feed');
    if (!state.messages.length) {
      if (!feed.querySelector('.feed-empty')) {
        feed.appendChild(h('div', { class: 'feed-empty' },
          h('strong', { text: 'No messages in this feed yet' }),
          h('span', { text: 'Say hello, paste a block of text, or share a file. Everything here is private to the team.' })
        ));
      }
    } else {
      var es = feed.querySelector('.feed-empty');
      if (es) es.remove();
    }
  }

  function refreshFeed(opts) {
    opts = opts || {};
    if (state.syncing || !state.me) return Promise.resolve();
    var threadId = state.threadId;
    if (!threadId) {
      ensureEmptyState();
      return Promise.resolve();
    }
    state.syncing = true;

    var limit = CFG.FEED_PAGE_SIZE;
    var wasNearBottom = feedIsNearBottom();
    return sb.from('team_messages').select(MSG_COLS)
      .eq('thread_id', threadId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(limit)
      .then(function (res) {
        if (state.threadId !== threadId) return;
        if (res.error) {
          if (isAccessError(res.error)) { forceOut('Your access was turned off. Ask an admin.'); return; }
          if (opts.initial) toast('Could not load messages: ' + errText(res.error), 'error');
          return;
        }
        var rows = (res.data || []).slice().reverse();
        var fresh = rows.filter(function (m) { return !state.rendered[m.id]; });
        if (opts.initial) state.hasMoreOlder = (res.data || []).length >= limit;
        var chain = Promise.resolve();
        if (fresh.length) {
          chain = fetchAttachments(fresh.map(function (m) { return m.id; })).then(function () {
            var feed = $('feed');
            fresh.forEach(function (m) {
              state.messages.push(m);
              state.rendered[m.id] = true;
              feed.appendChild(buildMessageNode(m));
            });
          });
        }
        return chain.then(function () {
          ensureEmptyState();
          $('olderBtn').hidden = !(state.hasMoreOlder && state.messages.length);
          if (opts.initial) {
            state.feedStarted = true;
            scrollToBottom(false);
            $('jumpBtn').hidden = true;
          } else if (fresh.length) {
            var fromMe = fresh.every(function (m) { return m.author_id === state.me.id; });
            if (opts.forceScroll || wasNearBottom || fromMe) {
              scrollToBottom(true);
              $('jumpBtn').hidden = true;
            } else {
              $('jumpBtn').hidden = false;
              $('jumpBtn').textContent = '↓ ' + fresh.length + ' new message' + (fresh.length > 1 ? 's' : '');
            }
          }
        });
      }, function (e) {
        if (opts.initial) toast('Could not load messages: ' + errText(e), 'error');
      }).then(function () {
        state.syncing = false;
      });
  }

  function loadOlder() {
    if (state.loadingOlder || !state.messages.length) return;
    state.loadingOlder = true;
    $('olderBtn').textContent = 'Loading…';
    var oldest = state.messages[0];
    var threadId = state.threadId;
    sb.from('team_messages').select(MSG_COLS)
      .eq('thread_id', threadId)
      .lt('created_at', oldest.created_at)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(CFG.FEED_PAGE_SIZE)
      .then(function (res) {
        if (res.error) { toast('Could not load earlier messages: ' + errText(res.error), 'error'); return; }
        var rows = (res.data || []).slice().reverse().filter(function (m) { return !state.rendered[m.id]; });
        state.hasMoreOlder = (res.data || []).length >= CFG.FEED_PAGE_SIZE;
        if (!rows.length) return;
        return fetchAttachments(rows.map(function (m) { return m.id; })).then(function () {
          var wrap = $('feedWrap');
          var feed = $('feed');
          var prevH = wrap.scrollHeight;
          var prevTop = wrap.scrollTop;
          rows.forEach(function (m) {
            state.messages.unshift(m);
            state.rendered[m.id] = true;
            feed.insertBefore(buildMessageNode(m), feed.firstChild);
          });
          wrap.scrollTop = prevTop + (wrap.scrollHeight - prevH);
        });
      }, function (e) {
        toast('Could not load earlier messages: ' + errText(e), 'error');
      }).then(function () {
        state.loadingOlder = false;
        $('olderBtn').textContent = 'Load earlier messages';
        $('olderBtn').hidden = !state.hasMoreOlder;
      });
  }

  // ------------------------------------------------------------------ message rendering
  function buildMessageNode(m) {
    var mine = state.me && m.author_id === state.me.id;
    var prof = m.author_id && state.profiles[m.author_id];
    var av = avatarNode(m.author_name, m.author_role, prof && prof.avatar_path);
    var role = m.author_role === 'guest' ? 'guest' : (isTeamRole(m.author_role) ? m.author_role : 'agent');

    var meta = h('div', { class: 'msg-meta' },
      h('span', { class: 'msg-name', text: m.author_name || 'Former member' }),
      h('span', { class: 'role-badge role-' + role, text: roleLabel(role) }),
      h('time', { datetime: m.created_at, title: fullWhen(m.created_at), text: formatWhen(m.created_at) })
    );

    var body = h('div', { class: 'msg-body' });
    var atts = state.attsByMsg[m.id] || [];
    if (m.body && m.body.length) appendBody(body, m.body);
    if (atts.length) body.appendChild(buildAttachments(atts));

    return h('article', { class: 'msg' + (mine ? ' mine' : ''), dataset: { id: m.id } },
      av,
      h('div', { class: 'msg-main' }, meta, body)
    );
  }

  function appendBody(container, body) {
    var lines = String(body).replace(/\r\n/g, '\n').split('\n');
    var textLines = [];
    var codeLines = [];
    var inCode = false;
    var fence = '';
    var lang = '';

    function flushText() {
      if (!textLines.length) return;
      var t = textLines.join('\n');
      if (t.trim().length) container.appendChild(h('div', { class: 'msg-text', text: t }));
      textLines = [];
    }
    function flushCode() {
      var code = codeLines.join('\n');
      codeLines = [];
      container.appendChild(buildCodeBlock(lang, code));
    }

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!inCode) {
        var open = line.match(/^\s*(`{3,})\s*([A-Za-z0-9_+#.-]*)\s*$/);
        if (open) {
          flushText();
          inCode = true;
          fence = open[1];
          lang = open[2] || '';
          codeLines = [];
          continue;
        }
        textLines.push(line);
      } else {
        var trimmed = line.trim();
        if (trimmed.length >= fence.length && /^`+$/.test(trimmed) && trimmed.length === fence.length) {
          flushCode();
          inCode = false;
          fence = '';
          lang = '';
          continue;
        }
        codeLines.push(line);
      }
    }
    if (inCode) flushCode();
    flushText();
  }

  function buildCodeBlock(lang, code) {
    var copyBtn = h('button', { class: 'copy-btn', type: 'button', text: 'Copy' });
    copyBtn.addEventListener('click', function () {
      copyText(code).then(function (ok) {
        if (!ok) { toast('Could not copy. Select the text and copy it manually.', 'error'); return; }
        copyBtn.textContent = 'Copied!';
        copyBtn.classList.add('copied');
        setTimeout(function () { copyBtn.textContent = 'Copy'; copyBtn.classList.remove('copied'); }, 1600);
      });
    });
    return h('div', { class: 'code-block' },
      h('div', { class: 'code-head' },
        h('span', { class: 'code-lang', text: lang || 'code' }),
        copyBtn
      ),
      h('pre', null, h('code', { text: code }))
    );
  }

  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }

  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      var ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  }

  function buildAttachments(atts) {
    var wrap = h('div', { class: 'attachments' });
    var images = atts.filter(isImage);
    var files = atts.filter(function (a) { return !isImage(a); });

    if (images.length) {
      var grid = h('div', { class: 'att-images' });
      images.forEach(function (a) {
        var s = state.signed[a.storage_path];
        var url = s ? s.url : '';
        var img = url ? h('img', { src: url, alt: a.file_name, loading: 'lazy' }) : h('div', { class: 'att-meta', text: 'Preview unavailable' });
        var cap = h('span', { class: 'att-caption' }, h('span', { text: a.file_name }), h('small', { text: formatBytes(a.size_bytes) + ' · ' + prettyMime(a.mime_type, a.file_name) }));
        if (url) {
          grid.appendChild(h('a', { class: 'att-image', href: url, target: '_blank', rel: 'noopener', title: 'Open ' + a.file_name + ' (download)' }, img, cap));
        } else {
          grid.appendChild(h('div', { class: 'att-image' }, img, cap));
        }
      });
      wrap.appendChild(grid);
    }

    files.forEach(function (a) {
      var s = state.signed[a.storage_path];
      var url = s ? s.url : '';
      var extLabel = prettyMime(a.mime_type, a.file_name);
      var partCount = Number(a.chunk_count) || 1;
      var info = h('span', { class: 'att-info' },
        h('span', { class: 'att-name', text: a.file_name, title: a.file_name }),
        h('span', { class: 'att-meta', text: extLabel + ' · ' + formatBytes(a.size_bytes) + ' · ' + (a.mime_type || 'unknown type') + (partCount > 1 ? ' · ' + partCount + ' parts, joined on download' : '') })
      );
      var link = h('a', {
        class: 'att-file',
        href: url || '#',
        target: '_blank',
        rel: 'noopener',
        download: a.file_name,
        title: 'Download ' + a.file_name
      },
        h('span', { class: 'att-icon', text: extLabel }),
        info,
        h('span', { class: 'att-dl', text: url ? 'Download' : 'Unavailable' })
      );
      if (url) {
        link.addEventListener('click', function (ev) {
          // Force a real download with the original file name when possible.
          if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.button !== 0) return;
          ev.preventDefault();
          downloadBlob(url, a.file_name, link, a);
        });
      } else {
        link.addEventListener('click', function (ev) { ev.preventDefault(); });
      }
      wrap.appendChild(link);
    });

    return wrap;
  }

  function saveBlob(blob, name) {
    var obj = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = obj;
    a.download = name || 'download';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(obj); }, 60000);
  }

  function downloadBlob(url, name, link, att) {
    var label = link.querySelector('.att-dl');
    var parts = att && Number(att.chunk_count) > 1 ? chunkPaths(att) : null;
    if (label) label.textContent = parts ? '0%' : '…';
    if (parts) {
      // Join the parts in order, then save one file with the original name.
      var hasAll = parts.every(function (p) { return state.signed[p] && state.signed[p].url; });
      var prep = hasAll ? Promise.resolve() : ensureSigned(parts);
      prep.then(function () {
        var buffers = [];
        var chain = Promise.resolve();
        parts.forEach(function (p, idx) {
          chain = chain.then(function () {
            var s = state.signed[p];
            if (!s || !s.url) throw new Error('Missing part ' + (idx + 1));
            return fetch(s.url).then(function (r) {
              if (!r.ok) throw new Error('HTTP ' + r.status);
              return r.arrayBuffer();
            }).then(function (buf) {
              buffers.push(buf);
              if (label) label.textContent = Math.round((buffers.length / parts.length) * 100) + '%';
            });
          });
        });
        return chain.then(function () {
          saveBlob(new Blob(buffers, { type: (att && att.mime_type) || 'application/octet-stream' }), name);
        });
      }).catch(function (err) {
        toast('Could not join the file parts. ' + errText(err), 'error', 8000);
      }).then(function () {
        if (label) label.textContent = 'Download';
      });
      return;
    }
    fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.arrayBuffer();
    }).then(function (buf) {
      saveBlob(new Blob([buf], { type: (att && att.mime_type) || 'application/octet-stream' }), name);
    }).catch(function () {
      window.open(url, '_blank', 'noopener');
    }).then(function () {
      if (label) label.textContent = 'Download';
    });
  }

  // ------------------------------------------------------------------ composer
  function autoGrow() {
    var ta = $('msgInput');
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 220) + 'px';
  }

  function setComposerBusy(busy) {
    $('sendBtn').disabled = busy;
    $('attachBtn').disabled = busy;
    $('blockBtn').disabled = busy;
    var fb = $('folderBtn');
    if (fb) fb.disabled = busy;
    renderQueue();
  }

  function setUploadStatus(text) {
    var els = [$('uploadStatus'), $('queueStatus')];
    els.forEach(function (el) {
      if (!el) return;
      if (!text) { el.hidden = true; el.textContent = ''; return; }
      el.hidden = false;
      el.textContent = text;
    });
  }

  function validateFile(file) {
    if (file.size > MAX_UPLOAD_BYTES) {
      toast('"' + file.name + '" is ' + formatBytes(file.size) + '. The biggest file you can send is ' + formatBytes(MAX_UPLOAD_BYTES) + '.', 'error', 8000);
      return false;
    }
    return true;
  }

  var IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'gif', 'webp', 'avif', 'bmp', 'heic', 'heif', 'jfif'];

  function isImageFile(f) {
    var type = String(f.type || '').toLowerCase();
    if (type.indexOf('image/') === 0) return type.indexOf('svg') === -1;
    if (type) return false;
    return IMAGE_EXTS.indexOf(extOf(f.name)) !== -1;
  }

  function thumbFor(f) {
    if (!isImageFile(f)) return null;
    try { return window.URL.createObjectURL(f); } catch (e) { return null; }
  }

  function clearPending() {
    state.pendingThumbs.forEach(function (u) {
      if (u) { try { window.URL.revokeObjectURL(u); } catch (e) {} }
    });
    state.pendingFiles = [];
    state.pendingSelected = [];
    state.pendingThumbs = [];
  }

  function queueSummaryText(files) {
    var photos = 0, others = 0, total = 0;
    files.forEach(function (f) {
      total += f.size || 0;
      if (isImageFile(f)) photos++; else others++;
    });
    var parts = [];
    if (photos) parts.push(photos + (photos === 1 ? ' photo' : ' photos'));
    if (others) parts.push(others + (others === 1 ? ' file' : ' files'));
    if (!parts.length) parts.push('0 photos');
    return parts.join(', ') + ', ' + formatBytes(total);
  }

  function pendingSelectionCount() {
    var n = 0;
    state.pendingSelected.forEach(function (s) { if (s) n++; });
    return n;
  }

  // Adds files to the upload list. opts.imagesOnly keeps only pictures
  // (used for folder uploads, where a folder may hold other files too).
  function addPendingFiles(fileList, opts) {
    opts = opts || {};
    var incoming = Array.prototype.slice.call(fileList || []);
    if (!incoming.length) return;
    var files = incoming;
    var skipped = 0;
    if (opts.imagesOnly) {
      files = incoming.filter(function (f) { if (isImageFile(f)) return true; skipped++; return false; });
    }
    var added = 0;
    var capped = false;
    files.forEach(function (f) {
      if (capped) return;
      if (!validateFile(f)) return;
      if (state.pendingFiles.length >= CFG.MAX_ATTACHMENTS_PER_MESSAGE) {
        capped = true;
        return;
      }
      var dup = state.pendingFiles.some(function (p) { return p.name === f.name && p.size === f.size && p.lastModified === f.lastModified; });
      if (dup) return;
      state.pendingFiles.push(f);
      state.pendingSelected.push(true);
      state.pendingThumbs.push(thumbFor(f));
      added++;
    });
    renderPending();
    renderQueue();
    if (!added) {
      if (capped) toast('You can attach up to ' + CFG.MAX_ATTACHMENTS_PER_MESSAGE + ' files to one message.', 'error', 6000);
      else if (opts.imagesOnly && skipped) toast('No pictures found in that folder.', 'error');
      return;
    }
    if (capped) {
      toast('Only the first ' + CFG.MAX_ATTACHMENTS_PER_MESSAGE + ' files were added. Send them, then add the rest.', 'error', 7000);
    } else if (opts.imagesOnly && skipped) {
      toast('Skipped ' + skipped + ' file' + (skipped === 1 ? '' : 's') + ' that ' + (skipped === 1 ? 'is' : 'are') + ' not a picture.');
    }
    openQueue();
  }

  function renderPending() {
    var box = $('pendingFiles');
    box.textContent = '';
    if (!state.pendingFiles.length) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    var total = state.pendingFiles.length;
    box.appendChild(h('span', { class: 'pending-summary', text: queueSummaryText(state.pendingFiles) }));
    box.appendChild(h('span', { class: 'pending-picked', text: pendingSelectionCount() + ' of ' + total + ' selected' }));
    box.appendChild(h('button', { class: 'btn btn-soft btn-sm', type: 'button', text: 'Review', onclick: openQueue }));
    box.appendChild(h('button', {
      class: 'btn btn-ghost btn-sm', type: 'button', text: 'Clear',
      onclick: function () {
        if (state.sending) return;
        clearPending();
        renderPending();
        renderQueue();
      }
    }));
  }

  function openQueue() {
    if (!state.pendingFiles.length) return;
    renderQueue();
    $('queueModal').hidden = false;
  }

  function renderQueue() {
    var modal = $('queueModal');
    var list = $('queueList');
    if (!modal || !list) return;
    if (!state.pendingFiles.length) {
      list.textContent = '';
      modal.hidden = true;
      return;
    }
    var total = state.pendingFiles.length;
    var sel = pendingSelectionCount();
    $('queueSummary').textContent = queueSummaryText(state.pendingFiles);
    $('queueSelectAll').textContent = sel === total ? 'Select none' : 'Select all';
    $('queueSelectAll').disabled = state.sending;
    $('queueRemoveSel').disabled = state.sending || sel === 0;
    $('queueAddPhotos').disabled = state.sending;
    var addFolder = $('queueAddFolder');
    if (addFolder) addFolder.disabled = state.sending;
    var upBtn = $('queueUploadBtn');
    upBtn.disabled = state.sending || sel === 0;
    upBtn.textContent = sel ? ('Upload ' + sel + (sel === 1 ? ' file' : ' files')) : 'Upload';
    list.textContent = '';
    state.pendingFiles.forEach(function (f, idx) {
      var selected = !!state.pendingSelected[idx];
      var url = state.pendingThumbs[idx];
      var thumb = h('span', { class: 'queue-thumb' },
        h('span', { class: 'queue-ext', text: prettyMime(f.type, f.name) }),
        url ? h('img', { src: url, alt: '', loading: 'lazy', onerror: function () { this.style.display = 'none'; } }) : null
      );
      var row = h('div', { class: 'queue-row' + (selected ? ' is-selected' : ''), role: 'listitem' },
        h('button', {
          class: 'queue-check', type: 'button', role: 'checkbox', 'aria-checked': selected ? 'true' : 'false',
          'aria-label': 'Select ' + f.name, text: selected ? '✓' : ''
        }),
        thumb,
        h('span', { class: 'queue-meta' },
          h('span', { class: 'queue-name', text: f.name, title: f.name }),
          h('span', { class: 'queue-size', text: formatBytes(f.size) + (isImageFile(f) ? '' : ' · not a photo') })
        ),
        h('button', {
          class: 'queue-remove', type: 'button', 'aria-label': 'Remove ' + f.name, title: 'Remove ' + f.name, text: '✕',
          onclick: function (ev) { ev.stopPropagation(); removePendingIndexes([idx]); }
        })
      );
      row.addEventListener('click', function (ev) {
        if (ev.target.closest && ev.target.closest('.queue-remove')) return;
        togglePending(idx);
      });
      list.appendChild(row);
    });
  }

  function togglePending(idx) {
    if (state.sending) return;
    if (idx < 0 || idx >= state.pendingFiles.length) return;
    state.pendingSelected[idx] = !state.pendingSelected[idx];
    renderPending();
    renderQueue();
  }

  function toggleSelectAll() {
    if (state.sending || !state.pendingFiles.length) return;
    var allSel = pendingSelectionCount() === state.pendingFiles.length;
    state.pendingSelected = state.pendingFiles.map(function () { return !allSel; });
    renderPending();
    renderQueue();
  }

  function removePendingIndexes(indexes, force) {
    if (state.sending && !force) return;
    var drop = {};
    indexes.forEach(function (i) { drop[i] = true; });
    var files = [], sel = [], thumbs = [];
    state.pendingFiles.forEach(function (f, i) {
      if (drop[i]) {
        var u = state.pendingThumbs[i];
        if (u) { try { window.URL.revokeObjectURL(u); } catch (e) {} }
        return;
      }
      files.push(f);
      sel.push(state.pendingSelected[i]);
      thumbs.push(state.pendingThumbs[i]);
    });
    state.pendingFiles = files;
    state.pendingSelected = sel;
    state.pendingThumbs = thumbs;
    renderPending();
    renderQueue();
  }

  function removeSelectedPending() {
    var idxs = [];
    state.pendingSelected.forEach(function (s, i) { if (s) idxs.push(i); });
    removePendingIndexes(idxs);
  }

  function uploadOne(file, onProgress) {
    var ext = extOf(file.name).replace(/[^a-z0-9]/g, '').slice(0, 10);
    var rand = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now() + '-' + Math.random().toString(36).slice(2));
    var mime = file.type || 'application/octet-stream';
    if (file.size <= MAX_BYTES) {
      var path = state.me.id + '/' + rand + (ext ? '.' + ext : '');
      return sb.storage.from(CFG.BUCKET).upload(path, file, {
        contentType: mime,
        cacheControl: '3600',
        upsert: false
      }).then(function (res) {
        if (res.error) throw new Error('Upload failed for "' + file.name + '": ' + errText(res.error));
        return { path: path, name: file.name, mime: mime, size: file.size, parts: 1 };
      });
    }
    // Bigger than one storage upload: send it in parts under <uid>/chunks/<id>/.
    var totalParts = Math.ceil(file.size / CHUNK_BYTES);
    var base = state.me.id + '/chunks/' + rand + '/';
    var chain = Promise.resolve();
    for (var p = 1; p <= totalParts; p++) {
      (function (partNo) {
        chain = chain.then(function () {
          if (onProgress) onProgress(partNo, totalParts);
          var blob = file.slice((partNo - 1) * CHUNK_BYTES, Math.min(partNo * CHUNK_BYTES, file.size));
          var partPath = base + pad6(partNo) + '.part';
          return sb.storage.from(CFG.BUCKET).upload(partPath, blob, {
            contentType: 'application/octet-stream',
            cacheControl: '3600',
            upsert: false
          }).then(function (res) {
            if (res.error) throw new Error('Upload failed for "' + file.name + '" (part ' + partNo + ' of ' + totalParts + '): ' + errText(res.error));
          });
        });
      })(p);
    }
    return chain.then(function () {
      return { path: base + pad6(1) + '.part', name: file.name, mime: mime, size: file.size, parts: totalParts };
    });
  }

  function sendMessage() {
    if (state.sending || !state.me) return;
    if (!state.threadId) { toast('Open a chat feed from the tree first.', 'error'); return; }
    var text = $('msgInput').value;
    var picked = [];
    state.pendingFiles.forEach(function (f, i) { if (state.pendingSelected[i]) picked.push(i); });
    var files = picked.map(function (i) { return state.pendingFiles[i]; });
    if (!text.trim() && !files.length) {
      if (state.pendingFiles.length) toast('Select at least one file to upload, or close the list.', 'error');
      else $('msgInput').focus();
      return;
    }
    if (text.length > 200000) {
      toast('That message is too long (over 200,000 characters). Send it in parts.', 'error');
      return;
    }
    state.sending = true;
    setComposerBusy(true);
    var descriptors = [];

    var chain = Promise.resolve();
    files.forEach(function (f, i) {
      chain = chain.then(function () {
        setUploadStatus('Uploading ' + (i + 1) + ' of ' + files.length + ': ' + f.name);
        return uploadOne(f, function (part, total) {
          setUploadStatus('Uploading ' + (i + 1) + ' of ' + files.length + ': ' + f.name + ' (part ' + part + ' of ' + total + ')');
        }).then(function (d) { descriptors.push(d); });
      });
    });

    chain.then(function () {
      setUploadStatus(files.length ? 'Posting message…' : 'Sending…');
      return sb.rpc('team_post_message', { p_thread_id: state.threadId, p_body: text, p_attachments: descriptors });
    }).then(function (res) {
      if (res.error) throw res.error;
      $('msgInput').value = '';
      autoGrow();
      removePendingIndexes(picked, true);
      return refreshFeed({ forceScroll: true });
    }).catch(function (e) {
      if (isAccessError(e)) { forceOut('Your access was turned off. Ask an admin.'); return; }
      toast('Message not sent. ' + errText(e), 'error', 8000);
    }).then(function () {
      state.sending = false;
      renderPending();
      setComposerBusy(false);
      setUploadStatus('');
    });
  }

  // ------------------------------------------------------------------ paste block modal
  var TEXT_EXTS = ['txt', 'md', 'markdown', 'json', 'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'css', 'html', 'htm', 'xml', 'svg', 'csv', 'log', 'yml', 'yaml', 'sql', 'py', 'sh', 'bash', 'env', 'ini', 'toml', 'java', 'c', 'h', 'cpp', 'cs', 'go', 'rs', 'rb', 'php', 'bat', 'ps1', 'tsv'];
  var LANG_MAP = { js: 'js', mjs: 'js', cjs: 'js', jsx: 'jsx', ts: 'ts', tsx: 'tsx', json: 'json', md: 'md', markdown: 'md', txt: 'text', text: 'text', html: 'html', htm: 'html', css: 'css', csv: 'csv', tsv: 'tsv', log: 'log', sql: 'sql', py: 'python', sh: 'bash', bash: 'bash', yml: 'yaml', yaml: 'yaml', xml: 'xml', svg: 'xml', java: 'java', c: 'c', h: 'c', cpp: 'cpp', cs: 'csharp', go: 'go', rs: 'rust', rb: 'ruby', php: 'php', bat: 'bat', ps1: 'powershell', ini: 'ini', toml: 'toml', env: 'bash' };

  function isTextFile(f) {
    var ext = extOf(f.name);
    if (TEXT_EXTS.indexOf(ext) !== -1) return true;
    return /^text\//i.test(f.type || '') || /json|javascript|xml/i.test(f.type || '');
  }

  function openBlockModal() {
    state.blockFiles = [];
    $('blockText').value = '';
    $('blockAsCode').checked = true;
    $('blockSplit').checked = false;
    $('blockLang').value = '';
    $('blockFileInput').value = '';
    setBlockError('');
    renderBlockFiles();
    $('blockModal').hidden = false;
    setTimeout(function () { $('blockText').focus(); }, 60);
  }

  function setBlockError(msg) {
    var el = $('blockError');
    if (!msg) { el.hidden = true; el.textContent = ''; return; }
    el.textContent = msg;
    el.hidden = false;
  }

  function renderBlockFiles() {
    var box = $('blockFiles');
    box.textContent = '';
    var info = $('blockFileInfo');
    if (!state.blockFiles.length) {
      box.hidden = true;
      info.textContent = 'No files chosen';
      return;
    }
    box.hidden = false;
    info.textContent = state.blockFiles.length + ' file' + (state.blockFiles.length > 1 ? 's' : '') + ' ready';
    state.blockFiles.forEach(function (f, idx) {
      box.appendChild(h('div', { class: 'block-file' },
        h('span', { text: f.name + ' · ' + formatBytes(f.size) }),
        h('button', {
          class: 'btn btn-ghost btn-sm', type: 'button', text: 'Remove',
          onclick: function () { state.blockFiles.splice(idx, 1); $('blockFileInput').value = ''; renderBlockFiles(); }
        })
      ));
    });
  }

  function addBlockFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    var rejected = [];
    files.forEach(function (f) {
      if (f.size > 5 * 1024 * 1024) { rejected.push(f.name + ' (over 5 MB — attach it as a file instead)'); return; }
      if (!isTextFile(f)) { rejected.push(f.name + ' (not a text or code file)'); return; }
      state.blockFiles.push(f);
    });
    if (rejected.length) setBlockError('Skipped: ' + rejected.join('; '));
    else setBlockError('');
    renderBlockFiles();
  }

  function fenceWrap(lang, code) {
    var runs = code.match(/`+/g) || [];
    var maxRun = 0;
    runs.forEach(function (r) { if (r.length > maxRun) maxRun = r.length; });
    var fence = new Array(Math.max(3, maxRun + 1) + 1).join('`');
    return fence + (lang || '') + '\n' + code.replace(/\n+$/, '') + '\n' + fence;
  }

  function chunkText(text, limit) {
    limit = limit || 12000;
    if (text.length <= limit) return [text];
    var out = [];
    var lines = text.split('\n');
    var buf = '';
    lines.forEach(function (line) {
      while (line.length > limit) {
        if (buf) { out.push(buf); buf = ''; }
        out.push(line.slice(0, limit));
        line = line.slice(limit);
      }
      if (buf && buf.length + 1 + line.length > limit) { out.push(buf); buf = ''; }
      buf = buf ? buf + '\n' + line : line;
    });
    if (buf) out.push(buf);
    return out;
  }

  function sendBlock() {
    setBlockError('');
    var asCode = $('blockAsCode').checked;
    var langSel = $('blockLang').value;
    var split = $('blockSplit').checked;
    var jobs = [];

    // Files first (each file = one block).
    var readChain = Promise.resolve();
    state.blockFiles.forEach(function (f) {
      readChain = readChain.then(function () {
        return f.text().then(function (content) {
          var ext = extOf(f.name);
          jobs.push({ content: content.replace(/\r\n/g, '\n').replace(/\n+$/, ''), lang: asCode ? (LANG_MAP[ext] || '') : '', asCode: asCode });
        }, function () {
          setBlockError('Could not read "' + f.name + '".');
        });
      });
    });

    readChain.then(function () {
      var pasted = $('blockText').value.replace(/\r\n/g, '\n');
      if (pasted.trim()) {
        var parts = split ? pasted.split(/^[ \t]*---[ \t]*$/m).map(function (s) { return s.replace(/^\n+|\n+$/g, ''); }).filter(function (s) { return s.trim(); }) : [pasted.replace(/\n+$/, '')];
        parts.forEach(function (p) {
          jobs.push({ content: p, lang: asCode ? langSel : '', asCode: asCode });
        });
      }
      if (!jobs.length) {
        setBlockError('Paste some text or choose at least one text or code file.');
        throw new Error('__stop__');
      }
      // Turn each job into one or more message bodies.
      var bodies = [];
      jobs.forEach(function (job) {
        chunkText(job.content, 12000).forEach(function (part) {
          bodies.push(job.asCode ? fenceWrap(job.lang, part) : part);
        });
      });
      if (bodies.length > 60) {
        setBlockError('That would send ' + bodies.length + ' messages (max 60 at once). Send it in smaller parts.');
        throw new Error('__stop__');
      }
      var btn = $('blockSend');
      btn.disabled = true;
      var i = 0;
      function next() {
        if (i >= bodies.length) return Promise.resolve();
        btn.textContent = 'Sending ' + (i + 1) + ' of ' + bodies.length + '…';
        if (!state.threadId) throw new Error('Open a chat feed from the tree first.');
        return sb.rpc('team_post_message', { p_thread_id: state.threadId, p_body: bodies[i], p_attachments: [] }).then(function (r) {
          if (r.error) throw r.error;
          i++;
          return next();
        });
      }
      return next().then(function () {
        btn.disabled = false;
        btn.textContent = 'Send to chat';
        $('blockModal').hidden = true;
        toast('Sent ' + bodies.length + ' message' + (bodies.length > 1 ? 's' : '') + ' to the chat.', 'ok');
        return refreshFeed({ forceScroll: true });
      }, function (e) {
        btn.disabled = false;
        btn.textContent = 'Send to chat';
        if (e && e.message === '__stop__') return;
        if (isAccessError(e)) { $('blockModal').hidden = true; forceOut('Your access was turned off. Ask an admin.'); return; }
        setBlockError('Sent ' + i + ' of ' + bodies.length + '. ' + errText(e));
        refreshFeed({ forceScroll: true });
      });
    }).catch(function (e) {
      if (e && e.message === '__stop__') return;
      setBlockError(errText(e));
    });
  }

  // ------------------------------------------------------------------ admin console
  function setAdminMsg(elId, msg) {
    var el = $(elId);
    if (!msg) { el.hidden = true; el.textContent = ''; return; }
    el.textContent = msg;
    el.hidden = false;
  }

  function openAdmin() {
    setAdminMsg('adminError', '');
    setAdminMsg('adminNotice', '');
    $('addMemberForm').reset();
    $('adminModal').hidden = false;
    loadMembers();
  }

  function loadMembers() {
    var list = $('membersList');
    list.textContent = '';
    list.appendChild(h('p', { class: 'modal-help', text: 'Loading members…' }));
    return sb.rpc('team_list_members').then(function (res) {
      if (res.error) {
        list.textContent = '';
        list.appendChild(h('p', { class: 'modal-help', text: 'Could not load members.' }));
        setAdminMsg('adminError', errText(res.error));
        return;
      }
      var rows = res.data || [];
      return ensureAvatarSigned(rows.map(function (m) { return m.avatar_path; })).then(function () {
        renderMembers(rows);
      });
    }, function (e) {
      list.textContent = '';
      list.appendChild(h('p', { class: 'modal-help', text: 'Could not load members.' }));
      setAdminMsg('adminError', errText(e));
    });
  }

  function renderMembers(members) {
    var list = $('membersList');
    list.textContent = '';
    if (!members.length) {
      list.appendChild(h('p', { class: 'modal-help', text: 'No members yet.' }));
      return;
    }
    members.forEach(function (m) {
      var isOwner = m.role === 'owner' || String(m.email).toLowerCase() === CFG.OWNER_EMAIL;
      var isGuest = m.role === 'guest' || String(m.email).toLowerCase() === GUEST_EMAIL;
      var isSelf = state.me && m.id === state.me.id;
      var av = h('span', { class: 'avatar avatar-sm', 'aria-hidden': 'true' });
      paintAvatar(av, m.display_name, m.role, m.avatar_path);
      var roleKey = m.role === 'guest' ? 'guest' : (isTeamRole(m.role) ? m.role : 'agent');

      var nameRow = h('span', { class: 'member-name' },
        h('span', { text: m.display_name }),
        h('span', { class: 'role-badge role-' + roleKey, text: roleLabel(roleKey) }),
        isSelf ? h('span', { class: 'tag tag-you', text: 'You' }) : null,
        !m.is_active ? h('span', { class: 'tag tag-off', text: 'Disabled' }) : null
      );

      var controls = h('div', { class: 'member-controls' });
      if (isOwner || isSelf || isGuest) {
        controls.appendChild(h('span', {
          class: 'member-protected',
          text: isOwner ? 'Owner account — protected from changes and removal'
            : isGuest ? 'Guest account — protected from changes and removal'
            : 'This is your own account — manage it from another admin login'
        }));
      } else {
        var sel = h('select', { class: 'select', 'aria-label': 'Role for ' + m.display_name });
        ['admin', 'team_leader', 'agent'].forEach(function (r) {
          sel.appendChild(h('option', { value: r, text: roleLabel(r), selected: r === m.role }));
        });
        var roleBtn = h('button', { class: 'btn btn-soft btn-sm', type: 'button', text: 'Save role' });
        roleBtn.addEventListener('click', function () {
          if (sel.value === m.role) { setAdminMsg('adminNotice', 'Role for ' + m.display_name + ' is already ' + roleLabel(sel.value) + '.'); return; }
          setAdminMsg('adminError', ''); setAdminMsg('adminNotice', '');
          roleBtn.disabled = true;
          sb.rpc('team_set_member_role', { p_member_id: m.id, p_role: sel.value }).then(function (res) {
            roleBtn.disabled = false;
            if (res.error) { setAdminMsg('adminError', errText(res.error)); return; }
            setAdminMsg('adminNotice', m.display_name + ' is now ' + roleLabel(sel.value) + '.');
            loadMembers();
          }, function (e) { roleBtn.disabled = false; setAdminMsg('adminError', errText(e)); });
        });

        var activeBtn = h('button', { class: 'btn btn-soft btn-sm', type: 'button', text: m.is_active ? 'Disable' : 'Enable' });
        activeBtn.addEventListener('click', function () {
          setAdminMsg('adminError', ''); setAdminMsg('adminNotice', '');
          activeBtn.disabled = true;
          sb.rpc('team_set_member_active', { p_member_id: m.id, p_is_active: !m.is_active }).then(function (res) {
            activeBtn.disabled = false;
            if (res.error) { setAdminMsg('adminError', errText(res.error)); return; }
            setAdminMsg('adminNotice', m.display_name + (m.is_active ? ' is disabled and can no longer enter the chat.' : ' is enabled and can enter the chat again.'));
            loadMembers();
          }, function (e) { activeBtn.disabled = false; setAdminMsg('adminError', errText(e)); });
        });

        var removeBtn = h('button', { class: 'btn btn-danger btn-sm', type: 'button', text: 'Remove' });
        removeBtn.addEventListener('click', function () {
          var ok = window.confirm('Remove ' + m.display_name + ' (' + m.email + ') from the team chat?\n\nThey will lose access at once. Their old messages stay in the chat.');
          if (!ok) return;
          setAdminMsg('adminError', ''); setAdminMsg('adminNotice', '');
          removeBtn.disabled = true;
          sb.rpc('team_remove_member', { p_member_id: m.id }).then(function (res) {
            removeBtn.disabled = false;
            if (res.error) { setAdminMsg('adminError', errText(res.error)); return; }
            setAdminMsg('adminNotice', m.display_name + ' was removed from the team chat.');
            loadMembers();
          }, function (e) { removeBtn.disabled = false; setAdminMsg('adminError', errText(e)); });
        });

        controls.appendChild(sel);
        controls.appendChild(roleBtn);
        controls.appendChild(activeBtn);
        controls.appendChild(removeBtn);
      }

      list.appendChild(h('div', { class: 'member-row' + (isOwner ? ' owner-row' : '') + (!m.is_active ? ' inactive-row' : '') },
        h('div', { class: 'member-main' },
          av,
          h('div', { class: 'member-info' },
            nameRow,
            h('span', { class: 'member-email', text: m.email }),
            h('span', { class: 'member-meta', text: 'Added ' + (m.created_at ? new Date(m.created_at).toLocaleDateString() : '—') })
          )
        ),
        controls
      ));
    });
  }

  function generatePassword() {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%*-_';
    var out = '';
    var arr = new Uint32Array(14);
    (window.crypto || window.msCrypto).getRandomValues(arr);
    for (var i = 0; i < arr.length; i++) out += chars[arr[i] % chars.length];
    return out;
  }

  function handleAddMember(ev) {
    ev.preventDefault();
    setAdminMsg('adminError', '');
    setAdminMsg('adminNotice', '');
    var name = $('newName').value.trim();
    var email = $('newEmail').value.trim().toLowerCase();
    var password = $('newPassword').value;
    var role = $('newRole').value;
    if (name.length < 1) return setAdminMsg('adminError', 'Enter the member\'s full name.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return setAdminMsg('adminError', 'Enter a valid email address.');
    if (password.length < 8) return setAdminMsg('adminError', 'Password must be at least 8 characters.');
    if (password.length > 72) return setAdminMsg('adminError', 'Password must be 72 characters or less.');
    if (role !== 'agent' && role !== 'team_leader' && role !== 'admin') return setAdminMsg('adminError', 'Choose agent, team leader or admin.');

    var btn = $('addMemberBtn');
    btn.disabled = true;
    btn.textContent = 'Creating…';
    sb.rpc('team_create_member', { p_email: email, p_password: password, p_display_name: name, p_role: role }).then(function (res) {
      if (res.error) {
        setAdminMsg('adminError', errText(res.error));
        return;
      }
      $('newName').value = '';
      $('newEmail').value = '';
      $('newPassword').value = '';
      $('newRole').value = 'agent';
      setAdminMsg('adminNotice', 'Account created for ' + name + ' (' + email + ') as ' + roleLabel(role) + '. Share the password you set with them now — it is not shown again.');
      loadMembers();
    }, function (e) {
      setAdminMsg('adminError', errText(e));
    }).then(function () {
      btn.disabled = false;
      btn.textContent = 'Create account';
    });
  }

  // ------------------------------------------------------------------ profile modal
  var AVATAR_MAX = 8 * 1024 * 1024;
  var AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif'];
  var AVATAR_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif'];

  function setProfileMsg(elId, msg) {
    var el = $(elId);
    if (!msg) { el.hidden = true; el.textContent = ''; return; }
    el.textContent = msg;
    el.hidden = false;
  }

  function renderProfile() {
    var me = state.me;
    if (!me) return;
    paintAvatar($('profileAvatar'), me.display_name, me.role, me.avatar_path);
    $('profileName').textContent = me.display_name;
    var rb = $('profileRole');
    rb.textContent = roleLabel(me.role);
    rb.className = 'role-badge role-' + me.role;
    $('profileEmail').textContent = me.email;
    $('profilePickBtn').disabled = state.profileBusy;
    $('profileRemoveBtn').disabled = state.profileBusy || !me.avatar_path;
  }

  function openProfile() {
    closeMainMenu();
    if (!state.me || state.me.role === 'guest') return;
    setProfileMsg('profileError', '');
    setProfileMsg('profileNotice', '');
    $('profileFileInput').value = '';
    $('profileFileName').textContent = 'No file chosen';
    renderProfile();
    $('profileModal').hidden = false;
  }

  function handleProfileFile(file) {
    if (!file || !state.me || state.profileBusy) return;
    setProfileMsg('profileError', '');
    setProfileMsg('profileNotice', '');
    var type = String(file.type || '').toLowerCase();
    var ext = extOf(file.name);
    var okType = AVATAR_TYPES.indexOf(type) !== -1 || (!type && AVATAR_EXTS.indexOf(ext) !== -1);
    if (!okType) {
      setProfileMsg('profileError', 'Choose a PNG, JPG, WebP, AVIF or GIF image.');
      return;
    }
    if (file.size > AVATAR_MAX) {
      setProfileMsg('profileError', 'That image is ' + formatBytes(file.size) + '. The limit is 8 MB.');
      return;
    }
    var safeExt = (ext || (type.split('/')[1] || 'png')).replace(/[^a-z0-9]/g, '').slice(0, 5) || 'png';
    if (safeExt === 'jpeg') safeExt = 'jpg';
    var rand = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now() + '-' + Math.random().toString(36).slice(2));
    var path = state.me.id + '/avatar/' + rand + '.' + safeExt;
    var oldPath = state.me.avatar_path || null;
    var mime = type || ('image/' + (safeExt === 'jpg' ? 'jpeg' : safeExt));
    state.profileBusy = true;
    renderProfile();
    $('profileFileName').textContent = 'Uploading ' + file.name + '…';
    sb.storage.from(CFG.BUCKET).upload(path, file, {
      contentType: mime,
      cacheControl: '3600',
      upsert: false
    }).then(function (res) {
      if (res.error) throw res.error;
      return sb.rpc('team_set_avatar', { p_path: path });
    }).then(function (res) {
      if (res.error) throw res.error;
      return sb.rpc('team_me');
    }).then(function (res) {
      if (res.error) throw res.error;
      var row = Array.isArray(res.data) ? res.data[0] : res.data;
      if (row) state.me = row;
      if (oldPath && oldPath !== path) {
        sb.storage.from(CFG.BUCKET).remove([oldPath]).then(function () {}, function () {});
      }
      return loadProfiles(true);
    }).then(function () {
      state.profileBusy = false;
      renderMe();
      renderProfile();
      $('profileFileName').textContent = 'Photo updated.';
      setProfileMsg('profileNotice', 'Your profile photo is saved.');
    }).catch(function (e) {
      state.profileBusy = false;
      renderProfile();
      $('profileFileName').textContent = 'No file chosen';
      if (isAccessError(e)) { $('profileModal').hidden = true; forceOut('Your access was turned off. Ask an admin.'); return; }
      setProfileMsg('profileError', 'Could not save the photo. ' + errText(e));
    });
  }

  function removeProfilePhoto() {
    if (!state.me || !state.me.avatar_path || state.profileBusy) return;
    var oldPath = state.me.avatar_path;
    state.profileBusy = true;
    renderProfile();
    setProfileMsg('profileError', '');
    setProfileMsg('profileNotice', '');
    sb.rpc('team_set_avatar', { p_path: null }).then(function (res) {
      if (res.error) throw res.error;
      return sb.rpc('team_me');
    }).then(function (res) {
      if (res.error) throw res.error;
      var row = Array.isArray(res.data) ? res.data[0] : res.data;
      if (row) state.me = row;
      sb.storage.from(CFG.BUCKET).remove([oldPath]).then(function () {}, function () {});
      return loadProfiles(true);
    }).then(function () {
      state.profileBusy = false;
      renderMe();
      renderProfile();
      $('profileFileName').textContent = 'No file chosen';
      setProfileMsg('profileNotice', 'Your profile photo was removed.');
    }).catch(function (e) {
      state.profileBusy = false;
      renderProfile();
      if (isAccessError(e)) { $('profileModal').hidden = true; forceOut('Your access was turned off. Ask an admin.'); return; }
      setProfileMsg('profileError', 'Could not remove the photo. ' + errText(e));
    });
  }

  // ------------------------------------------------------------------ menu + workspace hook
  function closeMainMenu() {
    var m = $('mainMenu');
    if (m) m.hidden = true;
    var b = $('menuBtn');
    if (b) b.setAttribute('aria-expanded', 'false');
  }

  function toggleMainMenu() {
    var m = $('mainMenu');
    if (!m) return;
    var open = m.hidden;
    m.hidden = !open;
    $('menuBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function openWorkspace() {
    closeMainMenu();
    $('workspaceModal').hidden = false;
    if (window.Workspace) window.Workspace.open();
  }

  // ------------------------------------------------------------------ chat tree (roots and subroots)
  function currentThread() {
    return state.threads.filter(function (t) { return t.id === state.threadId; })[0] || null;
  }

  function resetFeedForThread() {
    state.messages = [];
    state.rendered = {};
    state.attsByMsg = {};
    state.signed = {};
    state.loadingOlder = false;
    state.hasMoreOlder = false;
    state.feedStarted = false;
    $('feed').textContent = '';
    $('olderBtn').hidden = true;
    $('jumpBtn').hidden = true;
  }

  function renderThreadBar() {
    var bar = $('threadBar');
    if (!bar) return;
    var t = currentThread();
    bar.textContent = '';
    if (!t) { bar.hidden = true; return; }
    bar.hidden = false;
    bar.appendChild(h('span', { class: 'thread-bar-title' }, h('span', { class: 'thread-dot' + (t.is_guest ? ' guest' : '') }), t.title));
    if (t.is_guest) {
      bar.appendChild(h('span', { class: 'thread-bar-parent thread-bar-guest', text: state.me && state.me.role === 'guest' ? 'Guest feed' : 'Guest feed · guests and admins' }));
    } else if (t.parent_id) {
      var parent = state.threads.filter(function (x) { return x.id === t.parent_id; })[0];
      bar.appendChild(h('span', { class: 'thread-bar-parent', text: 'Subroot of ' + (parent ? parent.title : 'root feed') }));
    } else {
      bar.appendChild(h('span', { class: 'thread-bar-parent', text: 'Root chat feed' }));
    }
  }

  function loadThreads(initial) {
    return sb.from('team_threads').select('id,title,parent_id,created_at,is_guest').order('created_at', { ascending: true }).then(function (res) {
      if (res.error) {
        if (initial) toast('Could not load chat feeds: ' + errText(res.error), 'error');
        return;
      }
      state.threads = res.data || [];
      var exists = state.threadId && state.threads.some(function (t) { return t.id === state.threadId; });
      if (!exists) {
        var next = state.threads.filter(function (t) { return !t.parent_id; })[0] || state.threads[0] || null;
        var changed = (next ? next.id : null) !== state.threadId;
        state.threadId = next ? next.id : null;
        if (changed) resetFeedForThread();
      }
      renderThreadBar();
      if (state.treeOpen) renderTree();
    }, function (e) {
      if (initial) toast('Could not load chat feeds: ' + errText(e), 'error');
    });
  }

  function refreshThreads() {
    return sb.from('team_threads').select('id,title,parent_id,created_at,is_guest').order('created_at', { ascending: true }).then(function (res) {
      if (res.error || !res.data) return;
      var same = res.data.length === state.threads.length && res.data.every(function (t, i) { return state.threads[i] && state.threads[i].id === t.id && state.threads[i].title === t.title && state.threads[i].parent_id === t.parent_id && state.threads[i].is_guest === t.is_guest; });
      if (same) return;
      state.threads = res.data;
      renderThreadBar();
      if (state.treeOpen) renderTree();
    }, function () {});
  }

  function selectThread(id) {
    state.treeOpen = false;
    $('treePanel').hidden = true;
    if (!id) return;
    if (id === state.threadId) return;
    state.threadId = id;
    resetFeedForThread();
    renderThreadBar();
    refreshFeed({ initial: true });
    if (state.view === 'chat' && $('msgInput')) $('msgInput').focus();
  }

  function closeTree() {
    state.treeOpen = false;
    $('treePanel').hidden = true;
  }

  function openTree() {
    closeMainMenu();
    state.treeOpen = true;
    $('treePanel').hidden = false;
    if (!state.threads.length) loadThreads(false).then(function () { if (state.treeOpen) renderTree(); });
    else renderTree();
  }

  function renderTree() {
    var panel = $('treePanel');
    if (!panel || panel.hidden) return;
    panel.textContent = '';
    var privileged = isPrivileged(state.me && state.me.role);
    var roots = state.threads.filter(function (t) { return !t.parent_id; });
    roots.forEach(function (r) {
      r._subs = state.threads.filter(function (t) { return t.parent_id === r.id; });
    });
    var W = 132, H = 56, gap = 12, colW = W + gap, padX = 34;
    var totalCols = 0;
    roots.forEach(function (r) { r._cols = Math.max(1, r._subs.length); totalCols += r._cols; });
    var anySubs = roots.some(function (r) { return r._subs.length > 0; });
    var canvasW = Math.max(640, totalCols * colW + padX * 2);
    var row1Y = 170, row2Y = 306, treeBaseY = 140;
    var canvasH = (anySubs ? row2Y : row1Y) + H + 48;
    var cx = canvasW / 2;

    var focusBuilder = null;
    var builderEl = null;
    if (privileged) {
      var titleIn = h('input', { type: 'text', class: 'ws-input', placeholder: 'Name of the new chat feed', maxlength: '80', 'aria-label': 'New chat feed name' });
      var parentSel = h('select', { class: 'ws-input', 'aria-label': 'New feed type' });
      parentSel.appendChild(h('option', { value: '', text: 'New root chat feed' }));
      roots.forEach(function (r) { if (!r.is_guest) parentSel.appendChild(h('option', { value: r.id, text: 'Subroot of: ' + r.title })); });
      var addBtn = h('button', { class: 'btn btn-primary btn-sm', type: 'button', text: 'Add to tree' });
      function submitThread() {
        var title = titleIn.value.trim();
        if (!title) { toast('Enter a name for the new chat feed.', 'error'); titleIn.focus(); return; }
        if (title.length > 80) { toast('Keep the name at 80 characters or less.', 'error'); return; }
        addBtn.disabled = true;
        addBtn.textContent = 'Adding…';
        var parentId = parentSel.value || null;
        sb.rpc('team_create_thread', { p_title: title, p_parent_id: parentId }).then(function (res) {
          addBtn.disabled = false;
          addBtn.textContent = 'Add to tree';
          if (res.error) {
            if (isAccessError(res.error)) { toast('Only Team Leaders and Admins can change the chat tree.', 'error'); return; }
            toast('Could not add the chat feed: ' + errText(res.error), 'error');
            return;
          }
          var newId = res.data;
          toast((parentId ? 'Subroot' : 'Root chat feed') + ' "' + title + '" added.', 'ok');
          return loadThreads(false).then(function () {
            if (newId) selectThread(newId);
            else renderTree();
          });
        }, function (e) {
          addBtn.disabled = false;
          addBtn.textContent = 'Add to tree';
          toast('Could not add the chat feed: ' + errText(e), 'error');
        });
      }
      addBtn.addEventListener('click', submitThread);
      titleIn.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter') { ev.preventDefault(); submitThread(); }
      });
      builderEl = h('div', { class: 'tree-builder' }, titleIn, parentSel, addBtn);
      focusBuilder = function (parentId) {
        if (parentId) parentSel.value = parentId;
        titleIn.focus();
      };
    }

    var body;
    if (!roots.length) {
      body = h('div', { class: 'tree-empty', text: privileged ? 'No chat feeds yet. Use the bar above to add the first root chat feed.' : 'No chat feeds yet.' });
    } else {
      var svgNS = 'http://www.w3.org/2000/svg';
      var svg = document.createElementNS(svgNS, 'svg');
      svg.setAttribute('class', 'tree-lines');
      svg.setAttribute('width', canvasW);
      svg.setAttribute('height', canvasH);
      svg.setAttribute('viewBox', '0 0 ' + canvasW + ' ' + canvasH);
      function addPath(d, major) {
        var p = document.createElementNS(svgNS, 'path');
        p.setAttribute('d', d);
        if (major) p.setAttribute('class', 'major');
        svg.appendChild(p);
      }
      var bubbles = [];
      var col = 0;
      roots.forEach(function (r) {
        var k = r._cols;
        var start = col;
        col += k;
        var rc = padX + (start + k / 2) * colW;
        r._cx = rc;
        r._sx = [];
        r._subs.forEach(function (s, j) {
          var sc = padX + (start + j + 0.5) * colW;
          r._sx.push(sc);
          addPath('M ' + rc.toFixed(1) + ' ' + (row1Y + H) + ' C ' + rc.toFixed(1) + ' ' + (row1Y + H + 30) + ', ' + sc.toFixed(1) + ' ' + (row2Y - 36) + ', ' + sc.toFixed(1) + ' ' + (row2Y - 3), false);
          bubbles.push({ t: s, x: sc - W / 2, y: row2Y, sub: true });
        });
        addPath('M ' + cx.toFixed(1) + ' ' + treeBaseY + ' C ' + cx.toFixed(1) + ' ' + (treeBaseY + 30) + ', ' + rc.toFixed(1) + ' ' + (row1Y - 42) + ', ' + rc.toFixed(1) + ' ' + (row1Y - 3), true);
        bubbles.push({ t: r, x: rc - W / 2, y: row1Y, sub: false });
      });
      var canvas = h('div', { class: 'tree-canvas' });
      canvas.style.width = canvasW + 'px';
      canvas.style.height = canvasH + 'px';
      canvas.appendChild(svg);

      var emblem = h('div', { class: 'tree-emblem' + (privileged ? ' clickable' : ''), title: privileged ? 'Click to name a new chat feed' : '' });
      emblem.innerHTML = '<svg viewBox="0 0 64 64" width="56" height="56" aria-hidden="true"><path d="M32 4 18 22h7L14 38h12v10h-6v5h24v-5h-6V38h12l-11-16h7z" fill="currentColor"/></svg><span>Chat roots</span>';
      if (privileged && focusBuilder) emblem.addEventListener('click', function () { focusBuilder(null); });
      canvas.appendChild(emblem);

      bubbles.forEach(function (b) {
        var t = b.t;
        var btn = h('button', {
          class: 'tree-bubble ' + (b.sub ? 'subroot' : 'root') + (t.is_guest ? ' guest' : '') + (t.id === state.threadId ? ' active' : ''),
          type: 'button',
          title: (b.sub ? 'Subroot: ' : (t.is_guest ? 'Guest feed: ' : 'Chat feed: ')) + t.title,
          onclick: function () { selectThread(t.id); }
        },
          h('span', { class: 'bubble-kind', text: b.sub ? 'Subroot' : (t.is_guest ? 'Guest feed' : 'Chat feed') }),
          h('span', { class: 'bubble-title', text: t.title })
        );
        btn.style.left = b.x + 'px';
        btn.style.top = b.y + 'px';
        btn.style.width = W + 'px';
        btn.style.height = H + 'px';
        if (privileged && !b.sub && !t.is_guest && focusBuilder) {
          var addSub = h('button', { class: 'bubble-subadd', type: 'button', title: 'Add a subroot under ' + t.title, text: '＋ subroot' });
          addSub.addEventListener('click', function (ev) {
            ev.stopPropagation();
            focusBuilder(t.id);
          });
          btn.appendChild(addSub);
        }
        canvas.appendChild(btn);
      });

      body = h('div', { class: 'tree-scroll' }, canvas);
    }

    var note = roots.length
      ? h('p', { class: 'tree-priv-note', text: privileged ? 'Click the tree or a root bubble to add a new root feed or subroot. Click any bubble to open that chat feed.' : 'Click a bubble to open that chat feed. Only Team Leaders and Admins can add roots or subroots.' })
      : null;

    var win = h('div', { class: 'tree-window', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'treeTitle' },
      h('div', { class: 'tree-head' },
        h('div', null,
          h('h2', { id: 'treeTitle', text: 'Chat roots' }),
          h('p', { text: 'Each bubble is a chat feed. Roots hang from the tree; subroots branch off from a root feed.' })
        ),
        h('button', { class: 'icon-btn modal-close', type: 'button', 'aria-label': 'Close chat roots', text: '✕', onclick: closeTree })
      ),
      builderEl,
      note,
      body
    );
    panel.appendChild(win);
    panel.onmousedown = function (ev) { if (ev.target === panel) closeTree(); };
  }

  // ------------------------------------------------------------------ modals
  function closeAllModals() {
    $('blockModal').hidden = true;
    $('adminModal').hidden = true;
    $('profileModal').hidden = true;
    $('queueModal').hidden = true;
    $('treePanel').hidden = true;
    state.treeOpen = false;
    closeMainMenu();
    if (window.Workspace && window.Workspace.isOpen()) window.Workspace.close();
    else if ($('workspaceModal')) $('workspaceModal').hidden = true;
  }

  // ------------------------------------------------------------------ wiring
  function wire() {
    var hint = $('composerHint');
    if (hint) {
      hint.textContent = 'Enter sends · Shift+Enter new line · Paste or drop files here · Max ' + formatBytes(MAX_BYTES) + ' per file · Bigger files are split into parts · Up to ' + CFG.MAX_ATTACHMENTS_PER_MESSAGE + ' files per message';
    }
    if ($('attachBtn')) $('attachBtn').title = 'Attach files (up to ' + formatBytes(MAX_BYTES) + ' each; bigger files are split into parts)';
    $('adminBtn').addEventListener('click', function () {
      showLoginError('');
      showView('login');
    });
    $('loginBack').addEventListener('click', function () {
      showLoginError('');
      showView('landing');
    });
    $('loginForm').addEventListener('submit', handleLoginSubmit);
    $('guestBtn').addEventListener('click', handleGuestSignIn);
    $('signOutBtn').addEventListener('click', function () { signOut(''); showView('landing'); $('loginEmail').value = ''; $('loginPassword').value = ''; });
    $('adminConsoleBtn').addEventListener('click', openAdmin);
    $('menuBtn').addEventListener('click', function (ev) { ev.stopPropagation(); toggleMainMenu(); });
    $('menuProfile').addEventListener('click', openProfile);
    $('menuWorkspace').addEventListener('click', openWorkspace);
    $('menuTree').addEventListener('click', openTree);
    $('meChip').addEventListener('click', openProfile);
    $('profilePickBtn').addEventListener('click', function () { $('profileFileInput').click(); });
    $('profileFileInput').addEventListener('change', function () {
      var f = this.files && this.files[0];
      this.value = '';
      if (f) handleProfileFile(f);
    });
    $('profileRemoveBtn').addEventListener('click', removeProfilePhoto);
    $('treeBtn').addEventListener('click', openTree);
    document.addEventListener('click', function (ev) {
      var menu = $('mainMenu');
      if (!menu || menu.hidden) return;
      if (ev.target.closest && ev.target.closest('.menu-wrap')) return;
      closeMainMenu();
    });
    $('olderBtn').addEventListener('click', loadOlder);
    $('jumpBtn').addEventListener('click', function () {
      scrollToBottom(true);
      $('jumpBtn').hidden = true;
    });

    // Composer
    var input = $('msgInput');
    input.addEventListener('input', autoGrow);
    input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        sendMessage();
      }
    });
    input.addEventListener('paste', function (ev) {
      var cd = ev.clipboardData;
      if (cd && cd.files && cd.files.length) {
        ev.preventDefault();
        addPendingFiles(cd.files);
      }
    });
    $('sendBtn').addEventListener('click', sendMessage);
    $('attachBtn').addEventListener('click', function () { $('fileInput').click(); });
    $('fileInput').addEventListener('change', function () {
      addPendingFiles(this.files);
      this.value = '';
    });
    $('folderBtn').addEventListener('click', function () { $('folderInput').click(); });
    $('folderInput').addEventListener('change', function () {
      addPendingFiles(this.files, { imagesOnly: true });
      this.value = '';
    });
    // Folder upload needs the browser to support directory picking.
    // Chrome, Edge and Samsung Internet on Android do. Hide the buttons if not.
    var supportsFolder = 'webkitdirectory' in $('folderInput');
    if (!supportsFolder) {
      $('folderBtn').hidden = true;
      $('queueAddFolder').hidden = true;
    }
    $('queueAddPhotos').addEventListener('click', function () { $('fileInput').click(); });
    $('queueAddFolder').addEventListener('click', function () { $('folderInput').click(); });
    $('queueSelectAll').addEventListener('click', toggleSelectAll);
    $('queueRemoveSel').addEventListener('click', removeSelectedPending);
    $('queueUploadBtn').addEventListener('click', sendMessage);
    $('blockBtn').addEventListener('click', openBlockModal);

    // Drag and drop files over the chat
    var dragDepth = 0;
    var chat = $('chatView');
    function hasFiles(ev) {
      var dt = ev.dataTransfer;
      if (!dt) return false;
      if (dt.types) {
        for (var i = 0; i < dt.types.length; i++) if (dt.types[i] === 'Files') return true;
      }
      return false;
    }
    chat.addEventListener('dragenter', function (ev) {
      if (!hasFiles(ev) || state.view !== 'chat' || state.sending) return;
      ev.preventDefault();
      dragDepth++;
      $('dropOverlay').hidden = false;
    });
    chat.addEventListener('dragover', function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'copy';
    });
    chat.addEventListener('dragleave', function (ev) {
      if (!hasFiles(ev)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) $('dropOverlay').hidden = true;
    });
    chat.addEventListener('drop', function (ev) {
      if (!hasFiles(ev)) return;
      ev.preventDefault();
      dragDepth = 0;
      $('dropOverlay').hidden = true;
      if (state.view !== 'chat' || state.sending) return;
      addPendingFiles(ev.dataTransfer.files);
    });
    // Stop the browser from opening a dropped file outside the composer
    window.addEventListener('dragover', function (ev) { if (hasFiles(ev)) ev.preventDefault(); });
    window.addEventListener('drop', function (ev) { if (hasFiles(ev)) ev.preventDefault(); });

    // Paste block modal
    $('blockPickFiles').addEventListener('click', function () { $('blockFileInput').click(); });
    $('blockFileInput').addEventListener('change', function () {
      addBlockFiles(this.files);
      this.value = '';
    });
    $('blockSend').addEventListener('click', sendBlock);
    $('blockAsCode').addEventListener('change', function () {
      $('blockLangWrap').style.opacity = this.checked ? '1' : '.45';
    });

    // Admin
    $('addMemberForm').addEventListener('submit', handleAddMember);
    $('genPassword').addEventListener('click', function () {
      $('newPassword').value = generatePassword();
      $('newPassword').focus();
    });
    $('reloadMembersBtn').addEventListener('click', function () {
      setAdminMsg('adminError', ''); setAdminMsg('adminNotice', '');
      loadMembers();
    });

    // Modal close buttons and click-outside
    document.querySelectorAll('[data-close]').forEach(function (btn) {
      btn.addEventListener('click', function () { $(btn.getAttribute('data-close')).hidden = true; });
    });
    ['blockModal', 'adminModal', 'profileModal', 'queueModal'].forEach(function (id) {
      $(id).addEventListener('mousedown', function (ev) {
        if (ev.target === this) this.hidden = true;
      });
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') {
        if (window.Workspace && window.Workspace.isOpen()) window.Workspace.close();
        else if (!$('treePanel').hidden) closeTree();
        else if (!$('mainMenu').hidden) closeMainMenu();
        else if (!$('blockModal').hidden) $('blockModal').hidden = true;
        else if (!$('profileModal').hidden) $('profileModal').hidden = true;
        else if (!$('queueModal').hidden) $('queueModal').hidden = true;
        else if (!$('adminModal').hidden) $('adminModal').hidden = true;
        else if (state.view === 'login') { showLoginError(''); showView('landing'); }
      }
    });
  }

  window.TeamApp = {
    sb: sb,
    getMe: function () { return state.me; },
    toast: toast,
    openWorkspace: openWorkspace
  };

  // ------------------------------------------------------------------ boot
  function boot() {
    wire();
    autoGrow();
    showView('landing');
    sb.auth.getSession().then(function (res) {
      var session = res && res.data && res.data.session;
      if (!session) return;
      return checkMember().then(function (chk) {
        if (chk.ok) return enterChat(chk.me);
        return sb.auth.signOut().then(function () {
          showView('login');
          showLoginError(chk.message);
        });
      });
    }).catch(function () {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
