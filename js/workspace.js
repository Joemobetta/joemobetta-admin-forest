/* Joegetta MoBetta — Workspace: customers, estimates & invoices, expenses, mileage. */
(function () {
  'use strict';

  function app() { return window.TeamApp || {}; }
  function sb() { return app().sb; }
  function me() { return app().getMe ? app().getMe() : null; }
  function toast(msg, type, ms) { if (app().toast) app().toast(msg, type, ms); }
  function $(id) { return document.getElementById(id); }

  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        var v = attrs[k];
        if (v == null || v === false) return;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'html') el.innerHTML = v;
        else if (k === 'dataset') Object.keys(v).forEach(function (d) { el.dataset[d] = v[d]; });
        else if (k.indexOf('on') === 0 && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
        else el.setAttribute(k, v === true ? '' : v);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var kid = arguments[i];
      if (kid == null || kid === false) continue;
      if (Array.isArray(kid)) {
        kid.forEach(function (k2) { if (k2 != null && k2 !== false) el.append(k2.nodeType ? k2 : document.createTextNode(String(k2))); });
      } else if (kid.nodeType) el.append(kid);
      else el.append(document.createTextNode(String(kid)));
    }
    return el;
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function todayISO() { var d = new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function addDays(iso, days) {
    var d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
    if (isNaN(d)) d = new Date();
    d.setDate(d.getDate() + days);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtDate(iso) {
    if (!iso) return '—';
    var d = new Date(String(iso).slice(0, 10) + 'T00:00:00');
    return isNaN(d) ? String(iso) : d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function num(v) { var n = parseFloat(String(v == null ? '' : v).replace(/[$,\s]/g, '')); return isFinite(n) ? n : 0; }
  function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
  var CUR = { USD: '$', CAD: 'CA$', EUR: '€', GBP: '£', AUD: 'A$' };
  function curSym(c) { return CUR[c] || '$'; }
  function money(v, code) {
    var n = Number(v) || 0;
    return (n < 0 ? '-' : '') + curSym(code) + Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function errText(err) {
    if (!err) return 'Something went wrong. Try again.';
    var m = err.message || err.error_description || err.msg || String(err);
    if (m === 'Failed to fetch' || m === 'Load failed') return 'Network problem. Check your connection and try again.';
    return m;
  }
  function bucket() { return (window.TEAM_CONFIG && window.TEAM_CONFIG.BUCKET) || 'team-chat'; }
  function field(labelText, input, cls) { return h('label', { class: 'field' + (cls ? ' ' + cls : '') }, h('span', { class: 'field-label', text: labelText }), input); }
  function inp(attrs) { return h('input', Object.assign({ type: 'text', class: 'ws-input' }, attrs || {})); }
  function area(attrs) { return h('textarea', Object.assign({ class: 'ws-input ws-textarea', rows: '2' }, attrs || {})); }
  function sel(options, value, attrs) {
    var s = h('select', Object.assign({ class: 'ws-input' }, attrs || {}));
    options.forEach(function (o) { s.appendChild(h('option', { value: o[0], text: o[1], selected: String(o[0]) === String(value) })); });
    return s;
  }
  function card(title, body, actions) {
    return h('div', { class: 'ws-card' },
      h('div', { class: 'ws-card-head' }, h('h3', { text: title }), actions ? h('div', { class: 'ws-card-actions' }, actions) : null),
      body
    );
  }
  function empty(text) { return h('p', { class: 'ws-empty', text: text }); }

  // ------------------------------------------------------------------ state
  var state = {
    tab: 'customers', loaded: false,
    customers: [], docs: [], expenses: [], mileage: [], signed: {},
    custEdit: null,
    docEdit: null, docItems: [],
    expEdit: null, expFile: null, expScan: null, expNotice: '',
    milEdit: null,
    busy: {}
  };
  var ui = { panes: {}, tabs: {}, built: false };
  var expFields = null;
  var milFields = null;

  // ------------------------------------------------------------------ open / close / tabs
  function buildShell() {
    if (ui.built) return;
    ui.built = true;
    var modal = $('workspaceModal');
    modal.textContent = '';
    var tabs = [
      ['customers', 'Customers'],
      ['docs', 'Estimates & Invoices'],
      ['expenses', 'Expenses'],
      ['mileage', 'Mileage']
    ];
    var tabBar = h('div', { class: 'ws-tabs', role: 'tablist' });
    tabs.forEach(function (t) {
      var b = h('button', { class: 'ws-tab', type: 'button', role: 'tab', text: t[1], onclick: function () { switchTab(t[0]); } });
      ui.tabs[t[0]] = b;
      tabBar.appendChild(b);
      var p = h('section', { class: 'ws-pane', id: 'wsPane-' + t[0], hidden: true });
      ui.panes[t[0]] = p;
      p.hidden = true;
    });
    var panes = h('div', { class: 'ws-panes' });
    tabs.forEach(function (t) { panes.appendChild(ui.panes[t[0]]); });

    modal.appendChild(h('div', { class: 'ws-window', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'wsTitle' },
      h('div', { class: 'ws-head' },
        h('div', { class: 'ws-title-wrap' },
          h('h2', { id: 'wsTitle', text: 'Workspace' }),
          h('p', { class: 'ws-sub', text: 'Customers, estimates and invoices, expenses, and mileage for the team.' })
        ),
        tabBar,
        h('button', { class: 'icon-btn modal-close', type: 'button', 'aria-label': 'Close workspace', text: '✕', onclick: close })
      ),
      panes
    ));
    modal.addEventListener('mousedown', function (ev) { if (ev.target === modal) close(); });
  }

  function open() {
    buildShell();
    $('workspaceModal').hidden = false;
    if (!state.loaded) {
      Object.keys(ui.panes).forEach(function (k) { ui.panes[k].textContent = ''; ui.panes[k].appendChild(h('p', { class: 'ws-loading', text: 'Loading workspace…' })); });
      state.tab = state.tab || 'customers';
      showPane();
    }
    loadAll();
  }

  function close() {
    var modal = $('workspaceModal');
    if (modal) modal.hidden = true;
  }

  function isOpen() { var m = $('workspaceModal'); return !!m && !m.hidden; }

  function switchTab(tab) {
    state.tab = tab;
    showPane();
    renderActive();
  }

  function showPane() {
    Object.keys(ui.panes).forEach(function (k) {
      ui.panes[k].hidden = k !== state.tab;
      if (ui.tabs[k]) {
        ui.tabs[k].classList.toggle('active', k === state.tab);
        ui.tabs[k].setAttribute('aria-selected', k === state.tab ? 'true' : 'false');
      }
    });
  }

  function loadAll() {
    return Promise.all([fetchCustomers(), fetchDocs(), fetchExpenses(), fetchMileage()]).then(function () {
      state.loaded = true;
      renderActive();
    });
  }

  function renderActive() {
    if ($('workspaceModal') && $('workspaceModal').hidden) return;
    showPane();
    if (state.tab === 'customers') renderCustomers();
    else if (state.tab === 'docs') renderDocs();
    else if (state.tab === 'expenses') renderExpenses();
    else if (state.tab === 'mileage') renderMileage();
  }

  function signPaths(paths) {
    var need = [];
    paths.forEach(function (p) { if (p && !state.signed[p] && need.indexOf(p) === -1) need.push(p); });
    if (!need.length) return Promise.resolve();
    return sb().storage.from(bucket()).createSignedUrls(need, 43200).then(function (res) {
      (res.data || []).forEach(function (d) { if (d && d.path && d.signedUrl) state.signed[d.path] = d.signedUrl; });
    }, function () {});
  }

  // ================================================================== CUSTOMERS
  function fetchCustomers() {
    return sb().from('team_customers').select('*').order('name', { ascending: true }).then(function (res) {
      if (res.error) { toast('Could not load customers: ' + errText(res.error), 'error'); return; }
      state.customers = res.data || [];
    }, function (e) { toast('Could not load customers: ' + errText(e), 'error'); });
  }

  function renderCustomers() {
    var pane = ui.panes.customers;
    pane.textContent = '';
    var editing = state.custEdit ? state.customers.filter(function (c) { return c.id === state.custEdit; })[0] : null;
    var f = {};
    function fld(label, key, opts) {
      opts = opts || {};
      var el = opts.area ? area({ placeholder: opts.ph || '', rows: opts.rows || 2 }) : inp({ type: opts.type || 'text', placeholder: opts.ph || '', autocomplete: 'off' });
      if (editing && editing[key] != null) el.value = editing[key];
      f[key] = el;
      return field(label, el, opts.cls);
    }
    var form = h('form', { class: 'ws-form', novalidate: true },
      fld('Name *', 'name', { ph: 'Contact name' }),
      fld('Company', 'company', { ph: 'Company name' }),
      h('div', { class: 'ws-row2' }, fld('Email', 'email', { type: 'email', ph: 'name@example.com' }), fld('Phone', 'phone', { type: 'tel', ph: '(555) 123-4567' })),
      fld('Address', 'address', { ph: 'Street address' }),
      h('div', { class: 'ws-row3' }, fld('City', 'city'), fld('State', 'state'), fld('ZIP', 'zip', { cls: 'ws-narrow' })),
      fld('Notes', 'notes', { area: true, ph: 'Gate code, best time to call, job site notes…' }),
      h('div', { class: 'ws-form-actions' },
        h('button', { class: 'btn btn-primary', type: 'submit', text: editing ? 'Save changes' : 'Add customer' }),
        editing ? h('button', { class: 'btn btn-ghost', type: 'button', text: 'Cancel', onclick: function () { state.custEdit = null; renderCustomers(); } }) : null
      )
    );
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var row = {};
      Object.keys(f).forEach(function (k) { row[k] = f[k].value.trim(); });
      if (!row.name) { toast('Enter the customer name.', 'error'); return; }
      if (row.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(row.email)) { toast('Enter a valid email address, or leave it empty.', 'error'); return; }
      row.updated_at = new Date().toISOString();
      if (!editing) row.created_by = me() ? me().id : null;
      var req = editing
        ? sb().from('team_customers').update(row).eq('id', editing.id)
        : sb().from('team_customers').insert(row);
      req.then(function (res) {
        if (res.error) { toast('Could not save the customer: ' + errText(res.error), 'error'); return; }
        toast(editing ? 'Customer updated.' : 'Customer added.', 'ok');
        state.custEdit = null;
        return fetchCustomers().then(renderCustomers);
      }, function (e) { toast('Could not save the customer: ' + errText(e), 'error'); });
    });

    var list = h('div', { class: 'ws-list' });
    if (!state.customers.length) list.appendChild(empty('No customers yet. Add the first customer with the form.'));
    state.customers.forEach(function (c) {
      var addr = [c.address, [c.city, c.state, c.zip].filter(Boolean).join(', ')].filter(Boolean).join(' · ');
      list.appendChild(h('div', { class: 'ws-item' },
        h('div', { class: 'ws-item-main' },
          h('div', { class: 'ws-item-title' }, h('strong', { text: c.name }), c.company ? h('span', { class: 'ws-tag', text: c.company }) : null),
          c.email ? h('div', { class: 'ws-item-line', text: '✉ ' + c.email }) : null,
          c.phone ? h('div', { class: 'ws-item-line', text: '☎ ' + c.phone }) : null,
          addr ? h('div', { class: 'ws-item-line', text: addr }) : null,
          c.notes ? h('div', { class: 'ws-item-note', text: c.notes }) : null
        ),
        h('div', { class: 'ws-item-actions' },
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', text: 'Edit', onclick: function () { state.custEdit = c.id; renderCustomers(); } }),
          h('button', { class: 'btn btn-danger btn-sm', type: 'button', text: 'Delete', onclick: function () { deleteCustomer(c); } })
        )
      ));
    });

    pane.appendChild(h('div', { class: 'ws-cols' },
      card(editing ? 'Edit customer' : 'Add customer', form),
      card('Customer database (' + state.customers.length + ')', list)
    ));
  }

  function deleteCustomer(c) {
    if (!window.confirm('Delete customer "' + c.name + '"? Saved estimates and invoices keep their copy of the customer details.')) return;
    sb().from('team_customers').delete().eq('id', c.id).then(function (res) {
      if (res.error) { toast('Could not delete: ' + errText(res.error), 'error'); return; }
      toast('Customer deleted.', 'ok');
      if (state.custEdit === c.id) state.custEdit = null;
      return fetchCustomers().then(renderCustomers);
    }, function (e) { toast('Could not delete: ' + errText(e), 'error'); });
  }

  // ================================================================== DOCUMENTS (estimates & invoices)
  function fetchDocs() {
    return sb().from('team_documents').select('*').order('created_at', { ascending: false }).then(function (res) {
      if (res.error) { toast('Could not load estimates and invoices: ' + errText(res.error), 'error'); return; }
      state.docs = res.data || [];
    }, function (e) { toast('Could not load estimates and invoices: ' + errText(e), 'error'); });
  }

  function docTotals(d) {
    var items = d.items || [];
    var subtotal = 0;
    items.forEach(function (it) { subtotal += num(it.qty) * num(it.rate); });
    subtotal = round2(subtotal);
    var discount = round2(subtotal * num(d.discount) / 100);
    var shipping = round2(num(d.shipping));
    var taxable = round2(subtotal - discount + shipping);
    var tax = round2(taxable * num(d.tax_rate) / 100);
    var total = round2(taxable + tax);
    var paid = round2(num(d.amount_paid));
    return { subtotal: subtotal, discount: discount, shipping: shipping, tax: tax, total: total, paid: paid, balance: round2(total - paid) };
  }

  function nextNumber(kind) {
    var prefix = kind === 'invoice' ? 'INV-' : 'EST-';
    var max = 1000;
    state.docs.forEach(function (d) {
      if (d.kind !== kind) return;
      var m = String(d.number || '').match(/(\d+)\s*$/);
      if (m) max = Math.max(max, parseInt(m[1], 10));
    });
    return prefix + (max + 1);
  }

  function defaultBusiness() {
    return { name: 'Joegetta MoBetta LLC', address: 'Gladstone, MO', phone: '', email: '', logo: '' };
  }

  function blankDoc(kind) {
    var today = todayISO();
    return {
      kind: kind, number: nextNumber(kind), status: 'draft',
      customer_id: '', customer_name: '', customer_company: '', customer_email: '', customer_phone: '', customer_address: '',
      issue_date: today, due_date: addDays(today, 14), currency: 'USD',
      discount: 0, tax_label: 'Tax', tax_rate: 0, shipping: 0, amount_paid: 0,
      notes: '', terms: kind === 'invoice' ? 'Payment is due within 14 days of the invoice date.' : 'This estimate is valid for 30 days.',
      payment_info: '',
      business: state.lastBusiness ? JSON.parse(JSON.stringify(state.lastBusiness)) : defaultBusiness()
    };
  }

  function openDocEditor(doc) {
    if (doc && doc.id) {
      state.docEdit = JSON.parse(JSON.stringify(doc));
      state.docEdit.business = Object.assign(defaultBusiness(), doc.business || {});
      state.docItems = (doc.items || []).map(function (it) { return { description: it.description || '', qty: num(it.qty), rate: num(it.rate) }; });
      if (!state.docItems.length) state.docItems = [{ description: '', qty: 1, rate: 0 }];
    } else {
      state.docEdit = blankDoc(doc && doc.kind === 'invoice' ? 'invoice' : 'estimate');
      state.docItems = [{ description: '', qty: 1, rate: 0 }];
    }
    renderDocs();
  }

  function renderDocs() { if (state.docEdit) renderDocEditor(); else renderDocList(); }

  function renderDocList() {
    var pane = ui.panes.docs;
    pane.textContent = '';
    var head = h('div', { class: 'ws-pane-head' },
      h('div', null, h('h3', { text: 'Estimates & Invoices' }), h('p', { class: 'ws-hint', text: 'Create an estimate or invoice, watch the live preview, then save it and download a PDF.' })),
      h('div', { class: 'ws-head-actions' },
        h('button', { class: 'btn btn-primary', type: 'button', text: '＋ New invoice', onclick: function () { openDocEditor(blankDoc('invoice')); } }),
        h('button', { class: 'btn btn-soft', type: 'button', text: '＋ New estimate', onclick: function () { openDocEditor(blankDoc('estimate')); } })
      )
    );
    var list = h('div', { class: 'ws-list' });
    if (!state.docs.length) list.appendChild(empty('No estimates or invoices yet. Use the buttons above to create one.'));
    state.docs.forEach(function (d) {
      var t = docTotals(d);
      var actions = h('div', { class: 'ws-item-actions' },
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', text: 'Edit', onclick: function () { openDocEditor(d); } }),
        h('button', { class: 'btn btn-soft btn-sm', type: 'button', text: 'PDF', onclick: function () { downloadDocPdf(d); } })
      );
      if (d.kind === 'estimate') actions.appendChild(h('button', { class: 'btn btn-soft btn-sm', type: 'button', text: 'Convert to invoice', onclick: function () { convertEstimate(d); } }));
      actions.appendChild(h('button', { class: 'btn btn-danger btn-sm', type: 'button', text: 'Delete', onclick: function () { deleteDoc(d); } }));
      list.appendChild(h('div', { class: 'ws-item' },
        h('div', { class: 'ws-item-main' },
          h('div', { class: 'ws-item-title' },
            h('span', { class: 'ws-tag ws-tag-' + d.kind, text: d.kind === 'invoice' ? 'Invoice' : 'Estimate' }),
            h('strong', { text: d.number || '(no number)' }),
            h('span', { class: 'ws-status ws-status-' + (d.status || 'draft'), text: d.status || 'draft' })
          ),
          h('div', { class: 'ws-item-line', text: (d.customer_name || 'No customer') + (d.issue_date ? ' · ' + fmtDate(d.issue_date) : '') + (d.due_date ? ' · due ' + fmtDate(d.due_date) : '') }),
          h('div', { class: 'ws-item-line', text: 'Total ' + money(t.total, d.currency) + (d.kind === 'invoice' && t.paid ? ' · balance ' + money(t.balance, d.currency) : '') })
        ),
        actions
      ));
    });
    pane.appendChild(head);
    pane.appendChild(card('Saved documents (' + state.docs.length + ')', list));
  }

  function deleteDoc(d) {
    if (!window.confirm('Delete ' + (d.kind === 'invoice' ? 'invoice ' : 'estimate ') + (d.number || '') + '? This cannot be undone.')) return;
    sb().from('team_documents').delete().eq('id', d.id).then(function (res) {
      if (res.error) { toast('Could not delete: ' + errText(res.error), 'error'); return; }
      toast('Deleted.', 'ok');
      return fetchDocs().then(renderActive);
    }, function (e) { toast('Could not delete: ' + errText(e), 'error'); });
  }

  function convertEstimate(src) {
    var today = todayISO();
    var row = {
      kind: 'invoice', number: nextNumber('invoice'), status: 'draft',
      customer_id: src.customer_id || null,
      customer_name: src.customer_name || '', customer_company: src.customer_company || '',
      customer_email: src.customer_email || '', customer_phone: src.customer_phone || '', customer_address: src.customer_address || '',
      issue_date: today, due_date: addDays(today, 14), currency: src.currency || 'USD',
      items: src.items || [], discount: num(src.discount), tax_label: src.tax_label || 'Tax', tax_rate: num(src.tax_rate),
      shipping: num(src.shipping), amount_paid: 0,
      notes: src.notes || '', terms: 'Payment is due within 14 days of the invoice date.', payment_info: src.payment_info || '',
      business: src.business || {}, created_by: me() ? me().id : null
    };
    sb().from('team_documents').insert(row).select().then(function (res) {
      if (res.error) { toast('Could not convert: ' + errText(res.error), 'error'); return; }
      toast('Estimate ' + (src.number || '') + ' copied to invoice ' + row.number + '.', 'ok');
      return fetchDocs().then(function () {
        var made = (res.data && res.data[0]) || null;
        if (made) openDocEditor(made); else renderActive();
      });
    }, function (e) { toast('Could not convert: ' + errText(e), 'error'); });
  }

  function renderDocEditor() {
    var pane = ui.panes.docs;
    pane.textContent = '';
    var d = state.docEdit;
    if (!d.business) d.business = defaultBusiness();
    var paper = h('div', { class: 'doc-paper' });
    var itemBox = h('div', { class: 'doc-items' });

    function bind(el, key, evName) {
      el.addEventListener(evName || 'input', function () {
        d[key] = el.type === 'number' ? num(el.value) : el.value;
        if (key === 'kind') {
          var st = document.getElementById('docStatus');
          if (st) fillStatusOptions(st, d.kind, d.status);
        }
        updatePreview();
      });
      return el;
    }
    function bindBiz(el, key) {
      el.addEventListener('input', function () { d.business[key] = el.value; updatePreview(); });
      return el;
    }

    var kindSel = sel([['estimate', 'Estimate'], ['invoice', 'Invoice']], d.kind, { id: 'docKind' });
    bind(kindSel, 'kind', 'change');
    var statusSel = h('select', { class: 'ws-input', id: 'docStatus' });
    fillStatusOptions(statusSel, d.kind, d.status);
    bind(statusSel, 'status', 'change');
    var curSel = sel([['USD', 'USD — US Dollar'], ['CAD', 'CAD — Canadian Dollar'], ['EUR', 'EUR — Euro'], ['GBP', 'GBP — British Pound'], ['AUD', 'AUD — Australian Dollar']], d.currency);
    bind(curSel, 'currency', 'change');

    var custSel = sel([['', 'Choose a customer…']].concat(state.customers.map(function (c) { return [c.id, c.name + (c.company ? ' — ' + c.company : '')]; })), d.customer_id || '');
    custSel.addEventListener('change', function () {
      d.customer_id = custSel.value;
      var c = state.customers.filter(function (x) { return x.id === custSel.value; })[0];
      if (c) {
        d.customer_name = c.name || '';
        d.customer_company = c.company || '';
        d.customer_email = c.email || '';
        d.customer_phone = c.phone || '';
        d.customer_address = [c.address, [c.city, c.state, c.zip].filter(Boolean).join(', ')].filter(Boolean).join('\n');
        ['customer_name', 'customer_company', 'customer_email', 'customer_phone', 'customer_address'].forEach(function (k) {
          var el = pane.querySelector('[data-doc-field="' + k + '"]');
          if (el) el.value = d[k];
        });
      }
      updatePreview();
    });

    function tField(label, key, type, ph) {
      var el = inp({ type: type || 'text', placeholder: ph || '', dataset: { docField: key } });
      if (d[key] != null) el.value = d[key];
      bind(el, key);
      return field(label, el);
    }
    function tArea(label, key, rows) {
      var el = area({ rows: rows || 2, dataset: { docField: key } });
      el.value = d[key] || '';
      bind(el, key);
      return field(label, el);
    }
    function bizField(label, key, ph) {
      var el = inp({ placeholder: ph || '' });
      el.value = d.business[key] || '';
      bindBiz(el, key);
      return field(label, el);
    }

    var logoImg = h('img', { class: 'doc-logo-thumb', alt: 'Business logo' });
    logoImg.hidden = !d.business.logo;
    if (d.business.logo) logoImg.src = d.business.logo;
    var logoInput = h('input', { type: 'file', accept: 'image/*', class: 'ws-file' });
    logoInput.addEventListener('change', function () {
      var file = logoInput.files && logoInput.files[0];
      if (!file) return;
      if (!/^image\//i.test(file.type)) { toast('Choose an image file for the logo.', 'error'); return; }
      resizeImage(file, 360).then(function (dataUrl) {
        d.business.logo = dataUrl;
        logoImg.src = dataUrl;
        logoImg.hidden = false;
        updatePreview();
      }, function () { toast('Could not read that image.', 'error'); });
    });
    var logoClear = h('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: 'Remove logo', onclick: function () { d.business.logo = ''; logoImg.hidden = true; updatePreview(); } });

    function renderItems() {
      itemBox.textContent = '';
      state.docItems.forEach(function (it, idx) {
        var desc = inp({ type: 'text', placeholder: 'Item or service description', class: 'ws-input item-desc' });
        desc.value = it.description || '';
        desc.addEventListener('input', function () { state.docItems[idx].description = desc.value; updatePreview(); });
        var qty = inp({ type: 'number', min: '0', step: 'any', class: 'ws-input item-num' });
        qty.value = it.qty != null ? it.qty : 1;
        qty.addEventListener('input', function () { state.docItems[idx].qty = num(qty.value); updatePreview(); });
        var rate = inp({ type: 'number', min: '0', step: 'any', class: 'ws-input item-num' });
        rate.value = it.rate != null ? it.rate : 0;
        rate.addEventListener('input', function () { state.docItems[idx].rate = num(rate.value); updatePreview(); });
        var amt = h('span', { class: 'item-amt', text: money(num(it.qty) * num(it.rate), d.currency) });
        desc.addEventListener('input', function () { amt.textContent = money(num(qty.value) * num(rate.value), d.currency); });
        qty.addEventListener('input', function () { amt.textContent = money(num(qty.value) * num(rate.value), d.currency); });
        rate.addEventListener('input', function () { amt.textContent = money(num(qty.value) * num(rate.value), d.currency); });
        itemBox.appendChild(h('div', { class: 'doc-item-row' },
          desc, qty, rate, amt,
          h('button', { class: 'icon-btn item-remove', type: 'button', title: 'Remove item', 'aria-label': 'Remove item', text: '✕', onclick: function () { state.docItems.splice(idx, 1); if (!state.docItems.length) state.docItems.push({ description: '', qty: 1, rate: 0 }); renderItems(); updatePreview(); } })
        ));
      });
    }

    function collectItems() {
      return state.docItems.map(function (it) { return { description: String(it.description || ''), qty: num(it.qty), rate: round2(num(it.rate)) }; })
        .filter(function (it) { return it.description.trim() || it.qty || it.rate; });
    }

    function save() {
      if (state.busy.doc) return;
      var row = {
        kind: d.kind, number: String(d.number || '').trim(), status: d.status || 'draft',
        customer_id: d.customer_id || null,
        customer_name: String(d.customer_name || '').trim(), customer_company: String(d.customer_company || '').trim(),
        customer_email: String(d.customer_email || '').trim(), customer_phone: String(d.customer_phone || '').trim(),
        customer_address: String(d.customer_address || '').trim(),
        issue_date: d.issue_date || null, due_date: d.due_date || null, currency: d.currency || 'USD',
        items: collectItems(), discount: round2(num(d.discount)), tax_label: d.tax_label || 'Tax', tax_rate: num(d.tax_rate),
        shipping: round2(num(d.shipping)), amount_paid: round2(num(d.amount_paid)),
        notes: d.notes || '', terms: d.terms || '', payment_info: d.payment_info || '',
        business: { name: d.business.name || '', address: d.business.address || '', phone: d.business.phone || '', email: d.business.email || '', logo: d.business.logo || '' },
        updated_at: new Date().toISOString()
      };
      if (!row.number) { toast('Enter a document number.', 'error'); return; }
      if (!row.customer_name && !row.customer_company) { toast('Add the customer name (Bill To section).', 'error'); return; }
      if (!row.items.length) { toast('Add at least one line item.', 'error'); return; }
      if (!d.id) row.created_by = me() ? me().id : null;
      state.busy.doc = true;
      var req = d.id
        ? sb().from('team_documents').update(row).eq('id', d.id)
        : sb().from('team_documents').insert(row);
      req.then(function (res) {
        state.busy.doc = false;
        if (res.error) { toast('Could not save: ' + errText(res.error), 'error'); return; }
        state.lastBusiness = row.business;
        state.docEdit = null;
        state.docItems = [];
        toast((row.kind === 'invoice' ? 'Invoice ' : 'Estimate ') + row.number + ' saved.', 'ok');
        return fetchDocs().then(renderActive);
      }, function (e) { state.busy.doc = false; toast('Could not save: ' + errText(e), 'error'); });
    }

    function currentDraft() {
      var draft = Object.assign({}, d);
      draft.business = { name: d.business.name || '', address: d.business.address || '', phone: d.business.phone || '', email: d.business.email || '', logo: d.business.logo || '' };
      draft.items = collectItems();
      return draft;
    }

    function downloadPdf() {
      var draft = currentDraft();
      if (!draft.items.length) { toast('Add at least one line item before the PDF.', 'error'); return; }
      downloadDocPdf(draft);
    }

    var formCol = h('div', { class: 'doc-form ws-card' },
      h('div', { class: 'doc-form-head' },
        h('h3', { text: d.id ? (d.kind === 'invoice' ? 'Edit invoice' : 'Edit estimate') : (d.kind === 'invoice' ? 'New invoice' : 'New estimate') }),
        h('div', { class: 'doc-form-actions' },
          h('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: 'Cancel', onclick: function () { state.docEdit = null; state.docItems = []; renderDocs(); } }),
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', text: 'Download PDF', onclick: downloadPdf }),
          h('button', { class: 'btn btn-primary btn-sm', type: 'button', text: 'Save', onclick: save })
        )
      ),
      h('div', { class: 'doc-group' },
        h('h4', { text: 'Document' }),
        h('div', { class: 'ws-row3' }, field('Type', kindSel), field('Status', statusSel), field('Number', (function () { var el = inp({ placeholder: 'INV-1001', dataset: { docField: 'number' } }); el.value = d.number || ''; bind(el, 'number'); return el; })())),
        h('div', { class: 'ws-row3' }, field('Currency', curSel), tField('Issue date', 'issue_date', 'date'), tField('Due date', 'due_date', 'date'))
      ),
      h('div', { class: 'doc-group' },
        h('h4', { text: 'Your business' }),
        bizField('Business name', 'name'),
        bizField('Address', 'address', 'Street, City, State ZIP'),
        h('div', { class: 'ws-row2' }, bizField('Phone', 'phone'), bizField('Email', 'email')),
        h('div', { class: 'doc-logo-row' }, logoImg, h('label', { class: 'btn btn-soft btn-sm ws-file-btn', text: 'Upload logo', onclick: function () { logoInput.click(); } }), logoInput, d.business.logo ? logoClear : null)
      ),
      h('div', { class: 'doc-group' },
        h('h4', { text: 'Bill to' }),
        field('Customer from database', custSel),
        h('div', { class: 'ws-row2' }, tField('Customer name', 'customer_name'), tField('Company', 'customer_company')),
        h('div', { class: 'ws-row2' }, tField('Email', 'customer_email', 'email'), tField('Phone', 'customer_phone', 'tel')),
        tArea('Address', 'customer_address', 2)
      ),
      h('div', { class: 'doc-group' },
        h('div', { class: 'doc-items-head' }, h('h4', { text: 'Line items' }), h('button', { class: 'btn btn-soft btn-sm', type: 'button', text: '＋ Add item', onclick: function () { state.docItems.push({ description: '', qty: 1, rate: 0 }); renderItems(); updatePreview(); } })),
        h('div', { class: 'doc-item-cols' }, h('span', { text: 'Description' }), h('span', { text: 'Qty' }), h('span', { text: 'Rate' }), h('span', { text: 'Amount' }), h('span')),
        itemBox
      ),
      h('div', { class: 'doc-group' },
        h('h4', { text: 'Discount, tax & payments' }),
        h('div', { class: 'ws-row3' }, tField('Discount %', 'discount', 'number'), tField('Tax label', 'tax_label'), tField('Tax rate %', 'tax_rate', 'number')),
        h('div', { class: 'ws-row3' }, tField('Shipping', 'shipping', 'number'), tField('Amount paid', 'amount_paid', 'number'))
      ),
      h('div', { class: 'doc-group' },
        h('h4', { text: 'Notes, terms & payment details' }),
        tArea('Notes', 'notes', 3),
        tArea('Terms', 'terms', 2),
        tArea('Payment details (how to pay)', 'payment_info', 2)
      )
    );

    function updatePreview() {
      paper.textContent = '';
      buildPreview(paper, currentDraft(), collectItems());
    }

    renderItems();
    updatePreview();

    pane.appendChild(h('div', { class: 'doc-editor' },
      formCol,
      h('div', { class: 'doc-preview-wrap' },
        h('div', { class: 'doc-preview-label', text: 'Live preview' }),
        paper
      )
    ));
  }

  function fillStatusOptions(selEl, kind, value) {
    var opts = kind === 'invoice'
      ? [['draft', 'Draft'], ['sent', 'Sent'], ['paid', 'Paid'], ['overdue', 'Overdue']]
      : [['draft', 'Draft'], ['sent', 'Sent'], ['accepted', 'Accepted'], ['declined', 'Declined'], ['expired', 'Expired']];
    selEl.textContent = '';
    opts.forEach(function (o) { selEl.appendChild(h('option', { value: o[0], text: o[1], selected: o[0] === value })); });
    if (!opts.some(function (o) { return o[0] === value; })) selEl.value = 'draft';
  }

  function resizeImage(file, maxW) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('read')); };
      reader.onload = function () {
        var img = new Image();
        img.onerror = function () { reject(new Error('image')); };
        img.onload = function () {
          var scale = Math.min(1, maxW / (img.width || maxW));
          var c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(img.width * scale));
          c.height = Math.max(1, Math.round(img.height * scale));
          c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
          resolve(c.toDataURL('image/png'));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function buildPreview(paper, d, items) {
    var t = docTotals(d);
    var cur = d.currency || 'USD';
    var biz = d.business || {};
    if (biz.logo) paper.appendChild(h('img', { class: 'pv-logo', src: biz.logo, alt: 'Business logo' }));
    paper.appendChild(h('div', { class: 'pv-top' },
      h('div', { class: 'pv-biz' },
        h('strong', { text: biz.name || 'Your business name' }),
        biz.address ? h('span', { text: biz.address }) : null,
        [biz.phone, biz.email].filter(Boolean).length ? h('span', { text: [biz.phone, biz.email].filter(Boolean).join(' · ') }) : null
      ),
      h('div', { class: 'pv-title' },
        h('div', { class: 'pv-kind', text: d.kind === 'invoice' ? 'INVOICE' : 'ESTIMATE' }),
        h('div', { class: 'pv-num', text: '#' + (d.number || '') })
      )
    ));
    var toLines = [d.customer_name, d.customer_company].filter(Boolean);
    var addrLines = String(d.customer_address || '').split('\n').filter(Boolean);
    var contact = [d.customer_email, d.customer_phone].filter(Boolean);
    paper.appendChild(h('div', { class: 'pv-meta' },
      h('div', { class: 'pv-billto' },
        h('span', { class: 'pv-label', text: 'BILL TO' }),
        toLines.length ? h('strong', { text: toLines.join(' · ') }) : h('span', { class: 'pv-muted', text: 'Customer name' }),
        addrLines.map(function (l) { return h('span', { text: l }); }),
        contact.length ? h('span', { text: contact.join(' · ') }) : null
      ),
      h('div', { class: 'pv-dates' },
        h('div', null, h('span', { class: 'pv-label', text: 'ISSUE DATE' }), h('span', { text: fmtDate(d.issue_date) })),
        h('div', null, h('span', { class: 'pv-label', text: d.kind === 'invoice' ? 'DUE DATE' : 'VALID UNTIL' }), h('span', { text: fmtDate(d.due_date) }))
      )
    ));
    var table = h('table', { class: 'pv-table' },
      h('thead', null, h('tr', null, h('th', { text: 'Description' }), h('th', { class: 'num', text: 'Qty' }), h('th', { class: 'num', text: 'Rate' }), h('th', { class: 'num', text: 'Amount' })))
    );
    var tbody = h('tbody');
    var visible = items.filter(function (it) { return it.description || it.qty || it.rate; });
    if (!visible.length) visible = [{ description: 'Line item description', qty: 0, rate: 0 }];
    visible.forEach(function (it) {
      tbody.appendChild(h('tr', null,
        h('td', { text: it.description || '—' }),
        h('td', { class: 'num', text: String(num(it.qty)) }),
        h('td', { class: 'num', text: money(it.rate, cur) }),
        h('td', { class: 'num', text: money(num(it.qty) * num(it.rate), cur) })
      ));
    });
    table.appendChild(tbody);
    paper.appendChild(table);
    var totals = h('div', { class: 'pv-totals' });
    function tline(label, val, bold) {
      totals.appendChild(h('div', { class: 'pv-tline' + (bold ? ' pv-total' : '') }, h('span', { text: label }), h('span', { text: money(val, cur) })));
    }
    tline('Subtotal', t.subtotal);
    if (t.discount) tline('Discount (' + num(d.discount) + '%)', -t.discount);
    if (t.shipping) tline('Shipping', t.shipping);
    if (num(d.tax_rate)) tline((d.tax_label || 'Tax') + ' (' + num(d.tax_rate) + '%)', t.tax);
    tline('Total', t.total, true);
    if (t.paid) { tline('Amount paid', -t.paid); tline('Balance due', t.balance, true); }
    paper.appendChild(totals);
    var notes = h('div', { class: 'pv-notes' });
    if (d.notes) notes.appendChild(h('div', null, h('span', { class: 'pv-label', text: 'NOTES' }), h('p', { text: d.notes })));
    if (d.terms) notes.appendChild(h('div', null, h('span', { class: 'pv-label', text: 'TERMS' }), h('p', { text: d.terms })));
    if (d.payment_info) notes.appendChild(h('div', null, h('span', { class: 'pv-label', text: 'PAYMENT DETAILS' }), h('p', { text: d.payment_info })));
    if (notes.childNodes.length) paper.appendChild(notes);
    paper.appendChild(h('div', { class: 'pv-foot', text: 'Thank you for your business.' }));
  }

  // ------------------------------------------------------------------ document PDF
  function downloadDocPdf(d) {
    var items = (d.items || []).map(function (it) { return { description: it.description || '', qty: num(it.qty), rate: num(it.rate) }; });
    if (!items.length) { toast('Add at least one line item before the PDF.', 'error'); return; }
    var p = new window.PDFGen();
    var m = 48, right = p.pw - m;
    var dark = [0.1, 0.16, 0.13], muted = [0.42, 0.47, 0.45], accent = [0.18, 0.46, 0.33], light = [0.9, 0.95, 0.92], white = [1, 1, 1];
    var t = docTotals(d);
    var cur = d.currency || 'USD';
    function footer(pg) {
      pg.line(m, pg.ph - 44, right, pg.ph - 44, { color: [0.86, 0.89, 0.87] });
      pg.text('Generated by Joegetta MoBetta Workspace', m, pg.ph - 34, { size: 8, color: muted });
      pg.text('Page ' + pg.pages.length, right, pg.ph - 34, { size: 8, color: muted, align: 'right' });
    }
    var biz = d.business || {};
    p.text(biz.name || 'Joegetta MoBetta LLC', m, 56, { size: 17, bold: true, color: dark });
    var by = 76;
    p.wrap(biz.address || '', 260, 9, false).slice(0, 3).forEach(function (l) { p.text(l, m, by, { size: 9, color: muted }); by += 12; });
    var contact = [biz.phone, biz.email].filter(Boolean).join('  ·  ');
    if (contact) { p.text(contact, m, by, { size: 9, color: muted }); by += 12; }
    p.text(d.kind === 'invoice' ? 'INVOICE' : 'ESTIMATE', right, 56, { size: 22, bold: true, color: accent, align: 'right' });
    p.text('#' + (d.number || ''), right, 84, { size: 11, bold: true, color: dark, align: 'right' });
    p.text('Issue date: ' + fmtDate(d.issue_date), right, 100, { size: 9, color: muted, align: 'right' });
    p.text((d.kind === 'invoice' ? 'Due date: ' : 'Valid until: ') + fmtDate(d.due_date), right, 113, { size: 9, color: muted, align: 'right' });
    p.text('Status: ' + (d.status || 'draft'), right, 126, { size: 9, color: muted, align: 'right' });
    var y = Math.max(by + 18, 156);
    p.text('BILL TO', m, y, { size: 8, bold: true, color: muted });
    var yy = y + 14;
    if (d.customer_name) { p.text(d.customer_name, m, yy, { size: 11, bold: true, color: dark, maxWidth: 280 }); yy += 15; }
    if (d.customer_company) { p.text(d.customer_company, m, yy, { size: 10, color: dark, maxWidth: 280 }); yy += 13; }
    String(d.customer_address || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean).forEach(function (l) {
      p.wrap(l, 280, 9, false).forEach(function (w) { p.text(w, m, yy, { size: 9, color: muted }); yy += 12; });
    });
    var cc = [d.customer_email, d.customer_phone].filter(Boolean).join('  ·  ');
    if (cc) { p.text(cc, m, yy, { size: 9, color: muted, maxWidth: 280 }); yy += 12; }
    y = Math.max(yy + 18, 236);

    var cols = { desc: m + 6, qty: 360, rate: 456, amt: right - 6 };
    function tableHead() {
      p.rect(m, y, right - m, 22, accent);
      p.text('Description', cols.desc, y + 6, { size: 9, bold: true, color: white });
      p.text('Qty', cols.qty, y + 6, { size: 9, bold: true, color: white, align: 'right' });
      p.text('Rate', cols.rate, y + 6, { size: 9, bold: true, color: white, align: 'right' });
      p.text('Amount', cols.amt, y + 6, { size: 9, bold: true, color: white, align: 'right' });
      y += 22;
    }
    tableHead();
    items.forEach(function (it, i) {
      var lines = p.wrap(it.description || '(item)', 285, 9.5, false);
      if (!lines.length) lines = ['(item)'];
      var rowH = Math.max(20, lines.length * 12 + 8);
      if (y + rowH > 660) { footer(p); p.newPage(); y = 56; tableHead(); }
      if (i % 2 === 0) p.rect(m, y, right - m, rowH, [0.97, 0.98, 0.97]);
      lines.forEach(function (l, li) { p.text(l, cols.desc, y + 6 + li * 12, { size: 9.5, color: dark }); });
      p.text(String(num(it.qty)), cols.qty, y + 6, { size: 9.5, color: dark, align: 'right' });
      p.text(money(it.rate, cur), cols.rate, y + 6, { size: 9.5, color: dark, align: 'right' });
      p.text(money(num(it.qty) * num(it.rate), cur), cols.amt, y + 6, { size: 9.5, color: dark, align: 'right' });
      y += rowH;
    });
    p.line(m, y, right, y, { color: [0.82, 0.86, 0.84] });
    y += 14;

    var totalRows = [];
    totalRows.push(['Subtotal', money(t.subtotal, cur), false]);
    if (t.discount) totalRows.push(['Discount (' + num(d.discount) + '%)', '-' + money(t.discount, cur), false]);
    if (t.shipping) totalRows.push(['Shipping', money(t.shipping, cur), false]);
    if (num(d.tax_rate)) totalRows.push([(d.tax_label || 'Tax') + ' (' + num(d.tax_rate) + '%)', money(t.tax, cur), false]);
    totalRows.push(['Total', money(t.total, cur), true]);
    if (t.paid) { totalRows.push(['Amount paid', '-' + money(t.paid, cur), false]); totalRows.push(['Balance due', money(t.balance, cur), true]); }
    var tx = 380, tw = right - tx;
    var ty = y;
    totalRows.forEach(function (r) {
      if (r[2]) {
        p.rect(tx, ty - 2, tw, 20, light);
        p.text(r[0], tx + 8, ty + 4, { size: 10, bold: true, color: dark });
        p.text(r[1], right - 6, ty + 4, { size: 10, bold: true, color: dark, align: 'right' });
        ty += 24;
      } else {
        p.text(r[0], tx + 8, ty + 3, { size: 9.5, color: muted });
        p.text(r[1], right - 6, ty + 3, { size: 9.5, color: dark, align: 'right' });
        ty += 16;
      }
    });
    var leftBottom = y;
    var noteBlocks = [['NOTES', d.notes], ['TERMS', d.terms], ['PAYMENT DETAILS', d.payment_info]];
    noteBlocks.forEach(function (nb) {
      if (!nb[1]) return;
      if (leftBottom > 690) { footer(p); p.newPage(); leftBottom = 60; }
      p.text(nb[0], m, leftBottom, { size: 8, bold: true, color: muted });
      leftBottom += 13;
      p.wrap(String(nb[1]), 300, 9, false).forEach(function (l) {
        if (leftBottom > 720) { footer(p); p.newPage(); leftBottom = 56; }
        p.text(l, m, leftBottom, { size: 9, color: dark });
        leftBottom += 12;
      });
      leftBottom += 10;
    });
    p.text('Thank you for your business.', right, Math.max(ty + 22, 690), { size: 9, color: muted, align: 'right' });
    footer(p);
    var fname = (d.kind === 'invoice' ? 'invoice-' : 'estimate-') + String(d.number || 'draft').replace(/[^\w.-]+/g, '-') + '.pdf';
    p.save(fname);
  }

  // ================================================================== EXPENSES
  function fetchExpenses() {
    return sb().from('team_expenses').select('*').order('expense_date', { ascending: false }).order('created_at', { ascending: false }).then(function (res) {
      if (res.error) { toast('Could not load expenses: ' + errText(res.error), 'error'); return; }
      state.expenses = res.data || [];
      return signPaths(state.expenses.map(function (e) { return e.receipt_path; }));
    }, function (e) { toast('Could not load expenses: ' + errText(e), 'error'); });
  }

  var EXP_CATS = ['', 'Materials', 'Fuel', 'Tools & Equipment', 'Office Supplies', 'Travel', 'Meals', 'Software', 'Subcontractor', 'Insurance', 'Utilities', 'Other'];
  var PAY_METHODS = ['', 'Card', 'Cash', 'Check', 'Bank Transfer', 'Other'];

  function resetExpForm(keepNotice) {
    state.expEdit = null;
    state.expFile = null;
    state.expScan = null;
    if (!keepNotice) state.expNotice = '';
  }

  function renderExpenses() {
    var pane = ui.panes.expenses;
    pane.textContent = '';
    var editing = state.expEdit;
    expFields = {};

    var dateEl = inp({ type: 'date' }); dateEl.value = (editing && editing.expense_date) || todayISO();
    var vendorEl = inp({ type: 'text', placeholder: 'Store or supplier' }); if (editing) vendorEl.value = editing.vendor || '';
    var catEl = sel(EXP_CATS.map(function (c) { return [c, c || 'Choose category…']; }), editing ? editing.category : '');
    var amountEl = inp({ type: 'number', min: '0', step: '0.01', placeholder: '0.00' }); if (editing) amountEl.value = editing.amount != null ? editing.amount : '';
    var taxEl = inp({ type: 'number', min: '0', step: '0.01', placeholder: '0.00' }); if (editing) taxEl.value = editing.tax != null ? editing.tax : '';
    var payEl = sel(PAY_METHODS.map(function (p) { return [p, p || 'Choose payment method…']; }), editing ? editing.payment_method : '');
    var descEl = area({ rows: 2, placeholder: 'What was bought and why' }); if (editing) descEl.value = editing.description || '';
    expFields = { date: dateEl, vendor: vendorEl, category: catEl, amount: amountEl, tax: taxEl, payment: payEl, description: descEl };

    var receiptInput = h('input', { type: 'file', accept: 'image/*,application/pdf', class: 'ws-file' });
    receiptInput.addEventListener('change', function () {
      var file = receiptInput.files && receiptInput.files[0];
      receiptInput.value = '';
      if (file) handleReceiptFile(file);
    });
    var scanBox = h('div', { class: 'scan-box', hidden: true });
    if (state.expScan) fillScanBox(scanBox);
    var pendingInfo = h('div', { class: 'ws-hint' });
    function showPending() {
      pendingInfo.textContent = '';
      if (state.expFile) {
        pendingInfo.appendChild(document.createTextNode('Receipt ready: ' + state.expFile.name + ' (' + Math.round(state.expFile.size / 1024) + ' KB). Press Save expense to post it.'));
      } else if (editing && editing.receipt_path) {
        var url = state.signed[editing.receipt_path];
        pendingInfo.appendChild(document.createTextNode('Current receipt: ' + (editing.receipt_name || 'receipt') + ' '));
        if (url) pendingInfo.appendChild(h('a', { href: url, target: '_blank', rel: 'noopener', text: 'Open receipt' }));
      } else {
        pendingInfo.textContent = 'Upload a photo or PDF of a receipt. Images are scanned automatically and posted to the list.';
      }
    }
    showPending();

    var form = h('form', { class: 'ws-form', novalidate: true },
      h('div', { class: 'ws-row2' }, field('Date', dateEl), field('Vendor', vendorEl)),
      h('div', { class: 'ws-row2' }, field('Category', catEl), field('Payment method', payEl)),
      h('div', { class: 'ws-row2' }, field('Amount *', amountEl), field('Tax included', taxEl)),
      field('Description', descEl),
      h('div', { class: 'field' },
        h('span', { class: 'field-label', text: 'Receipt (image or PDF, up to 20 MB)' }),
        h('div', { class: 'ws-receipt-row' },
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', text: 'Upload receipt…', onclick: function () { receiptInput.click(); } }),
          receiptInput
        ),
        pendingInfo,
        scanBox
      ),
      h('div', { class: 'ws-form-actions' },
        h('button', { class: 'btn btn-primary', type: 'submit', text: editing ? 'Update expense' : 'Save expense' }),
        editing ? h('button', { class: 'btn btn-ghost', type: 'button', text: 'Cancel', onclick: function () { resetExpForm(); renderExpenses(); } }) : (state.expFile ? h('button', { class: 'btn btn-ghost', type: 'button', text: 'Clear receipt', onclick: function () { state.expFile = null; state.expScan = null; renderExpenses(); } }) : null)
      )
    );
    form.addEventListener('submit', function (ev) { ev.preventDefault(); saveExpense(); });

    var list = h('div', { class: 'ws-list' });
    if (state.expNotice) {
      list.appendChild(h('div', { class: 'scan-posted' }, h('strong', { text: 'Receipt scanned and posted' }), h('span', { text: state.expNotice })));
    }
    if (!state.expenses.length) list.appendChild(empty('No expenses yet. Upload a receipt to scan it, or add an expense by hand.'));
    state.expenses.forEach(function (e) {
      var url = state.signed[e.receipt_path];
      var actions = h('div', { class: 'ws-item-actions' });
      if (url) actions.appendChild(h('a', { class: 'btn btn-soft btn-sm', href: url, target: '_blank', rel: 'noopener', text: 'View receipt' }));
      actions.appendChild(h('button', { class: 'btn btn-soft btn-sm', type: 'button', text: 'Edit', onclick: function () { state.expEdit = e; state.expFile = null; state.expScan = null; state.expNotice = ''; renderExpenses(); } }));
      actions.appendChild(h('button', { class: 'btn btn-danger btn-sm', type: 'button', text: 'Delete', onclick: function () { deleteExpense(e); } }));
      list.appendChild(h('div', { class: 'ws-item' },
        h('div', { class: 'ws-item-main' },
          h('div', { class: 'ws-item-title' },
            h('strong', { text: money(e.amount, 'USD') }),
            h('span', { text: e.vendor || '(no vendor)' }),
            e.category ? h('span', { class: 'ws-tag', text: e.category }) : null,
            e.scan_status === 'scanned' ? h('span', { class: 'ws-tag ws-tag-scan', text: 'Scanned' }) : null
          ),
          h('div', { class: 'ws-item-line', text: fmtDate(e.expense_date) + (num(e.tax) ? ' · tax ' + money(e.tax, 'USD') : '') + (e.payment_method ? ' · ' + e.payment_method : '') }),
          e.description ? h('div', { class: 'ws-item-line', text: e.description }) : null,
          e.raw_text ? h('details', { class: 'ws-raw' }, h('summary', { text: 'Receipt scan text' }), h('pre', { text: e.raw_text.slice(0, 2000) })) : null
        ),
        actions
      ));
    });

    var total = 0, taxTotal = 0;
    state.expenses.forEach(function (e) { total += num(e.amount); taxTotal += num(e.tax); });
    var summary = h('div', { class: 'ws-stats' },
      h('div', { class: 'ws-stat' }, h('span', { text: 'Total expenses' }), h('strong', { text: money(total, 'USD') })),
      h('div', { class: 'ws-stat' }, h('span', { text: 'Tax recorded' }), h('strong', { text: money(taxTotal, 'USD') })),
      h('div', { class: 'ws-stat' }, h('span', { text: 'Receipts' }), h('strong', { text: String(state.expenses.length) }))
    );
    var head = h('div', { class: 'ws-pane-head' },
      h('div', null, h('h3', { text: 'Expense tracker' }), h('p', { class: 'ws-hint', text: 'Upload a receipt image. The scanner reads the vendor, date, total and tax, fills the form and posts the expense here.' })),
      h('div', { class: 'ws-head-actions' }, h('button', { class: 'btn btn-soft', type: 'button', text: 'Download expense log (PDF)', onclick: downloadExpensePdf }))
    );

    pane.appendChild(head);
    pane.appendChild(summary);
    pane.appendChild(h('div', { class: 'ws-cols' },
      card(editing ? 'Edit expense' : 'Add expense', form),
      card('Expense log (' + state.expenses.length + ')', list)
    ));
  }

  function fillScanBox(box) {
    var s = state.expScan;
    if (!s) { box.hidden = true; return; }
    box.hidden = false;
    box.className = 'scan-box scan-' + s.status;
    box.textContent = '';
    box.appendChild(h('strong', { text: s.status === 'scanning' ? 'Scanning receipt…' : s.status === 'done' ? 'Receipt scanned' : s.status === 'error' ? 'Scan problem' : 'Receipt note' }));
    if (s.text) box.appendChild(h('span', { text: s.text }));
    if (s.fields) {
      var f = s.fields;
      box.appendChild(h('div', { class: 'scan-fields' },
        h('span', { text: 'Vendor: ' + (f.vendor || 'not found') }),
        h('span', { text: 'Date: ' + (f.date || 'not found') }),
        h('span', { text: 'Total: ' + (f.amount ? money(f.amount, 'USD') : 'not found') }),
        h('span', { text: 'Tax: ' + (f.tax ? money(f.tax, 'USD') : 'not found') })
      ));
    }
  }

  function fillExpenseFields(f) {
    if (!expFields) return;
    if (f.vendor) expFields.vendor.value = f.vendor;
    if (f.date) expFields.date.value = f.date;
    if (f.amount) expFields.amount.value = f.amount.toFixed(2);
    if (f.tax) expFields.tax.value = f.tax.toFixed(2);
  }

  function handleReceiptFile(file) {
    if (file.size > 20 * 1024 * 1024) { toast('That receipt is too large. The limit is 20 MB.', 'error'); return; }
    state.expFile = file;
    var isImg = /^image\//i.test(file.type) && !/svg/i.test(file.type);
    if (!isImg) {
      state.expScan = { status: 'info', text: 'PDF receipt attached. Enter the details and press Save expense.' };
      renderExpenses();
      return;
    }
    state.expScan = { status: 'scanning', text: 'Reading the receipt image. This can take 5 to 20 seconds.' };
    renderExpenses();
    scanReceiptText(file).then(function (text) {
      var f = parseReceipt(text);
      state.expScan = { status: 'done', text: 'Details found on the receipt.', fields: f };
      fillExpenseFields(f);
      var box = document.querySelector('#wsPane-expenses .scan-box');
      if (box) fillScanBox(box);
      if (!f.amount) {
        state.expScan = { status: 'error', text: 'The total was not found on the receipt. Check the fields, then press Save expense.', fields: f };
        if (box) fillScanBox(box);
        return;
      }
      return postScannedExpense(f, text);
    }).catch(function (err) {
      state.expScan = { status: 'error', text: 'Could not read the receipt automatically (' + (err && err.message ? err.message : 'scan failed') + '). Check the fields and press Save expense.' };
      var box2 = document.querySelector('#wsPane-expenses .scan-box');
      if (box2) fillScanBox(box2);
    });
  }

  function postScannedExpense(f, text) {
    var file = state.expFile;
    if (!file) return Promise.resolve();
    return uploadReceipt(file).then(function (up) {
      var row = {
        expense_date: f.date || todayISO(),
        vendor: f.vendor || file.name.replace(/\.[A-Za-z0-9]+$/, ''),
        category: '',
        amount: round2(f.amount),
        tax: round2(f.tax || 0),
        payment_method: '',
        description: 'Scanned from receipt ' + file.name,
        receipt_path: up.path, receipt_name: file.name, receipt_mime: up.mime,
        raw_text: String(text || '').slice(0, 20000),
        scan_status: 'scanned',
        created_by: me() ? me().id : null
      };
      return sb().from('team_expenses').insert(row).select().then(function (res) {
        if (res.error) throw new Error(errText(res.error));
        state.expNotice = row.vendor + ' · ' + money(row.amount, 'USD') + ' · ' + fmtDate(row.expense_date) + (row.tax ? ' · tax ' + money(row.tax, 'USD') : '');
        resetExpForm(true);
        toast('Receipt scanned and expense posted: ' + row.vendor + ' ' + money(row.amount, 'USD'), 'ok');
        return fetchExpenses().then(renderExpenses);
      });
    }).catch(function (e) {
      state.expScan = { status: 'error', text: 'Could not post the scanned receipt: ' + errText(e) + '. Press Save expense to try again.' };
      var box = document.querySelector('#wsPane-expenses .scan-box');
      if (box) fillScanBox(box);
    });
  }

  function uploadReceipt(file) {
    var m = String(file.name || '').match(/\.([A-Za-z0-9]{1,10})$/);
    var ext = m ? m[1].toLowerCase() : '';
    var rand = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now() + '-' + Math.random().toString(36).slice(2));
    var path = me().id + '/receipt-' + rand + (ext ? '.' + ext : '');
    return sb().storage.from(bucket()).upload(path, file, { contentType: file.type || 'application/octet-stream', cacheControl: '3600', upsert: false }).then(function (res) {
      if (res.error) throw new Error(errText(res.error));
      return { path: path, mime: file.type || 'application/octet-stream' };
    });
  }

  function saveExpense() {
    if (!expFields || state.busy.exp) return;
    var vendor = expFields.vendor.value.trim();
    var amount = round2(num(expFields.amount.value));
    if (!vendor && !amount) { toast('Enter a vendor or an amount.', 'error'); return; }
    if (amount < 0) { toast('Amount cannot be negative.', 'error'); return; }
    var editing = state.expEdit;
    state.busy.exp = true;
    var chain = state.expFile ? uploadReceipt(state.expFile) : Promise.resolve(null);
    chain.then(function (up) {
      var row = {
        expense_date: expFields.date.value || todayISO(),
        vendor: vendor,
        category: expFields.category.value,
        amount: amount,
        tax: round2(num(expFields.tax.value)),
        payment_method: expFields.payment.value,
        description: expFields.description.value.trim(),
        scan_status: editing ? (editing.scan_status || 'manual') : (state.expScan && state.expScan.status === 'done' ? 'scanned' : 'manual'),
        updated_at: new Date().toISOString()
      };
      if (up) { row.receipt_path = up.path; row.receipt_name = state.expFile.name; row.receipt_mime = up.mime; }
      var notice = '';
      if (state.expScan && state.expScan.fields && state.expScan.status !== 'scanning') {
        var rawBox = document.querySelector('#wsPane-expenses .scan-box');
        notice = '';
      }
      var req;
      if (editing) {
        req = sb().from('team_expenses').update(row).eq('id', editing.id);
      } else {
        row.created_by = me() ? me().id : null;
        if (state.expScan && state.expScan.status === 'done') row.raw_text = (state.expRaw || '');
        req = sb().from('team_expenses').insert(row);
      }
      return req.then(function (res) {
        if (res.error) throw new Error(errText(res.error));
        toast(editing ? 'Expense updated.' : 'Expense saved.', 'ok');
        resetExpForm();
        return fetchExpenses().then(renderExpenses);
      });
    }).catch(function (e) {
      toast('Could not save the expense: ' + errText(e), 'error');
    }).then(function () { state.busy.exp = false; });
  }

  function deleteExpense(e) {
    if (!window.confirm('Delete this expense' + (e.vendor ? ' from ' + e.vendor : '') + '?')) return;
    sb().from('team_expenses').delete().eq('id', e.id).then(function (res) {
      if (res.error) { toast('Could not delete: ' + errText(res.error), 'error'); return; }
      if (state.expEdit && state.expEdit.id === e.id) resetExpForm();
      toast('Expense deleted.', 'ok');
      return fetchExpenses().then(renderExpenses);
    }, function (er) { toast('Could not delete: ' + errText(er), 'error'); });
  }

  // ------------------------------------------------------------------ receipt OCR
  var ocrLoading = null;
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (ocrLoading) return ocrLoading;
    ocrLoading = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
      s.onload = function () { window.Tesseract ? resolve(window.Tesseract) : reject(new Error('OCR library not ready')); };
      s.onerror = function () { ocrLoading = null; reject(new Error('OCR library could not load')); };
      document.head.appendChild(s);
      setTimeout(function () { if (!window.Tesseract) { ocrLoading = null; reject(new Error('OCR library timed out')); } }, 20000);
    });
    return ocrLoading;
  }

  function scanReceiptText(file) {
    return loadTesseract().then(function (T) {
      return T.recognize(file, 'eng', {
        workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js',
        corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1',
        langPath: 'https://tessdata.projectnaptha.com/4.0.0',
        logger: function () {}
      });
    }).then(function (res) {
      var text = (res && res.data && res.data.text) || '';
      state.expRaw = text;
      if (!text.replace(/\s/g, '')) throw new Error('no text found on the image');
      return text;
    });
  }

  function parseReceipt(text) {
    var out = { vendor: '', date: '', amount: 0, tax: 0 };
    var lines = String(text || '').replace(/\r/g, '').split('\n').map(function (l) { return l.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
    var bad = /receipt|invoice|thank|welcome|customer copy|order|phone|tel\b|www\.|http|store\s*#|cashier|register|terminal|date|time|change|card|visa|master/i;
    for (var i = 0; i < Math.min(lines.length, 9); i++) {
      var l = lines[i];
      if (l.length >= 2 && l.length <= 42 && /[A-Za-z]{3,}/.test(l) && !bad.test(l) && !/^[\d\s.,:/\-]+$/.test(l)) {
        var cand = l.replace(/[^\w\s&'.,\-]/g, '').trim();
        if (cand.length >= 2) { out.vendor = cand; break; }
      }
    }
    if (!out.vendor) {
      for (var v = 0; v < Math.min(lines.length, 4); v++) {
        if (/[A-Za-z]{3,}/.test(lines[v]) && !bad.test(lines[v])) { out.vendor = lines[v].slice(0, 42); break; }
      }
    }
    var months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    for (var j = 0; j < lines.length && !out.date; j++) {
      var dm = lines[j].match(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/);
      if (dm) {
        var mo = +dm[1], da = +dm[2], yr = +dm[3];
        if (yr < 100) yr += 2000;
        if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) { out.date = yr + '-' + pad2(mo) + '-' + pad2(da); break; }
      }
      var nm = lines[j].match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/i);
      if (nm) {
        var mi = months.indexOf(nm[1].toLowerCase().slice(0, 3));
        if (mi >= 0) { out.date = nm[3] + '-' + pad2(mi + 1) + '-' + pad2(+nm[2]); break; }
      }
    }
    function lastMoney(line) {
      var re = /(\d{1,3}(?:,\d{3})*|\d+)\.(\d{2})\b/g, m, last = 0;
      while ((m = re.exec(line))) last = parseFloat(m[1].replace(/,/g, '') + '.' + m[2]);
      return last;
    }
    var bestTotal = 0, bestTax = 0, anyMax = 0;
    lines.forEach(function (line) {
      var low = line.toLowerCase();
      var isSub = /sub\s*-?\s*total|subtotal/.test(low);
      var isTotal = /\btotal\b|amount due|balance due/.test(low) && !isSub && !/tax\s+total/.test(low);
      var amt = lastMoney(line);
      if (amt > 0) {
        if (isTotal) bestTotal = Math.max(bestTotal, amt);
        if (!/\btax\b/.test(low) && !/discount|change|cash|tender|tip/.test(low) && !isTotal && amt > anyMax) anyMax = amt;
      }
      if (/\btax\b/.test(low) && !/tax id|taxable|tax exempt|tax no|tax #/.test(low)) {
        var tv = lastMoney(line);
        if (tv > 0 && tv < 10000) bestTax = Math.max(bestTax, tv);
      }
    });
    out.amount = round2(bestTotal || anyMax);
    out.tax = round2(bestTax);
    if (out.tax >= out.amount) out.tax = 0;
    return out;
  }

  // ------------------------------------------------------------------ expense PDF log
  function downloadExpensePdf() {
    if (!state.expenses.length) { toast('There are no expenses to put in the PDF yet.', 'error'); return; }
    var p = new window.PDFGen();
    var m = 36, right = p.pw - m;
    var dark = [0.1, 0.16, 0.13], muted = [0.42, 0.47, 0.45], accent = [0.18, 0.46, 0.33], white = [1, 1, 1], light = [0.94, 0.96, 0.95];
    var total = 0, taxTotal = 0;
    state.expenses.forEach(function (e) { total += num(e.amount); taxTotal += num(e.tax); });
    function footer(pg) {
      pg.line(m, pg.ph - 38, right, pg.ph - 38, { color: [0.86, 0.89, 0.87] });
      pg.text('Joegetta MoBetta Workspace · Expense Log', m, pg.ph - 28, { size: 8, color: muted });
      pg.text('Page ' + pg.pages.length, right, pg.ph - 28, { size: 8, color: muted, align: 'right' });
    }
    p.text('Expense Log', m, 48, { size: 20, bold: true, color: dark });
    p.text('Joegetta MoBetta LLC · Generated ' + fmtDate(todayISO()), m, 72, { size: 9, color: muted });
    p.text('Expenses: ' + state.expenses.length + '   ·   Total: ' + money(total, 'USD') + '   ·   Tax: ' + money(taxTotal, 'USD'), right, 72, { size: 9, color: muted, align: 'right' });
    var y = 96;
    var cols = { date: m + 5, vendor: 96, cat: 210, desc: 290, pay: 412, tax: 488, amt: right - 5 };
    function head() {
      p.rect(m, y, right - m, 22, accent);
      p.text('Date', cols.date, y + 6, { size: 8.5, bold: true, color: white });
      p.text('Vendor', cols.vendor, y + 6, { size: 8.5, bold: true, color: white });
      p.text('Category', cols.cat, y + 6, { size: 8.5, bold: true, color: white });
      p.text('Description', cols.desc, y + 6, { size: 8.5, bold: true, color: white });
      p.text('Payment', cols.pay, y + 6, { size: 8.5, bold: true, color: white });
      p.text('Tax', cols.tax, y + 6, { size: 8.5, bold: true, color: white, align: 'right' });
      p.text('Amount', cols.amt, y + 6, { size: 8.5, bold: true, color: white, align: 'right' });
      y += 22;
    }
    head();
    state.expenses.forEach(function (e, i) {
      var descLines = p.wrap(e.description || (e.receipt_name ? 'Receipt: ' + e.receipt_name : ''), 112, 8, false).slice(0, 4);
      var rowH = Math.max(19, descLines.length * 10 + 8);
      if (y + rowH > 730) { footer(p); p.newPage(); y = 48; head(); }
      if (i % 2 === 0) p.rect(m, y, right - m, rowH, light);
      p.text(fmtDate(e.expense_date), cols.date, y + 5, { size: 8.5, color: dark });
      p.text(e.vendor || '—', cols.vendor, y + 5, { size: 8.5, color: dark, maxWidth: 108 });
      p.text(e.category || '—', cols.cat, y + 5, { size: 8.5, color: dark, maxWidth: 74 });
      descLines.forEach(function (l, li) { p.text(l, cols.desc, y + 5 + li * 10, { size: 8, color: muted }); });
      p.text(e.payment_method || '—', cols.pay, y + 5, { size: 8, color: dark, maxWidth: 68 });
      p.text(num(e.tax) ? money(e.tax, 'USD') : '—', cols.tax, y + 5, { size: 8.5, color: dark, align: 'right' });
      p.text(money(e.amount, 'USD'), cols.amt, y + 5, { size: 8.5, bold: true, color: dark, align: 'right' });
      y += rowH;
    });
    p.line(m, y, right, y, { color: [0.82, 0.86, 0.84] });
    y += 8;
    p.text('Total', cols.pay, y, { size: 10, bold: true, color: dark });
    p.text(money(total, 'USD'), cols.amt, y, { size: 10, bold: true, color: dark, align: 'right' });
    footer(p);
    p.save('expense-log-' + todayISO() + '.pdf');
  }

  // ================================================================== MILEAGE
  var DEFAULT_RATE = 0.67;

  function fetchMileage() {
    return sb().from('team_mileage').select('*').order('trip_date', { ascending: false }).order('created_at', { ascending: false }).then(function (res) {
      if (res.error) { toast('Could not load mileage: ' + errText(res.error), 'error'); return; }
      state.mileage = res.data || [];
    }, function (e) { toast('Could not load mileage: ' + errText(e), 'error'); });
  }

  function renderMileage() {
    var pane = ui.panes.mileage;
    pane.textContent = '';
    var editing = state.milEdit;
    milFields = {};

    var dateEl = inp({ type: 'date' }); dateEl.value = (editing && editing.trip_date) || todayISO();
    var vehEl = inp({ type: 'text', placeholder: 'Vehicle and plate' }); if (editing) vehEl.value = editing.vehicle || '';
    var fromEl = inp({ type: 'text', placeholder: 'Start location' }); if (editing) fromEl.value = editing.start_location || '';
    var toEl = inp({ type: 'text', placeholder: 'End location' }); if (editing) toEl.value = editing.end_location || '';
    var purpEl = inp({ type: 'text', placeholder: 'Business purpose of the trip' }); if (editing) purpEl.value = editing.purpose || '';
    var odoS = inp({ type: 'number', step: '0.1', min: '0', placeholder: 'Start odometer' }); if (editing && editing.odometer_start != null) odoS.value = editing.odometer_start;
    var odoE = inp({ type: 'number', step: '0.1', min: '0', placeholder: 'End odometer' }); if (editing && editing.odometer_end != null) odoE.value = editing.odometer_end;
    var milesEl = inp({ type: 'number', step: '0.1', min: '0', placeholder: '0.0' }); milesEl.value = editing ? (editing.miles != null ? editing.miles : '') : '';
    var rateEl = inp({ type: 'number', step: '0.001', min: '0' }); rateEl.value = editing ? (editing.rate != null ? editing.rate : DEFAULT_RATE) : DEFAULT_RATE;
    var notesEl = area({ rows: 2, placeholder: 'Parking, tolls, client name, notes…' }); if (editing) notesEl.value = editing.notes || '';
    var dedEl = h('strong', { class: 'ws-deduct', text: money(num(milesEl.value) * num(rateEl.value), 'USD') });
    milFields = { date: dateEl, vehicle: vehEl, from: fromEl, to: toEl, purpose: purpEl, odoStart: odoS, odoEnd: odoE, miles: milesEl, rate: rateEl, notes: notesEl };

    function updateDeduct() { dedEl.textContent = money(num(milesEl.value) * num(rateEl.value), 'USD'); }
    [milesEl, rateEl].forEach(function (el) { el.addEventListener('input', updateDeduct); });
    function fromOdo() {
      var a = odoS.value === '' ? null : num(odoS.value), b = odoE.value === '' ? null : num(odoE.value);
      if (a != null && b != null && b >= a) { milesEl.value = round2(b - a); updateDeduct(); }
    }
    odoS.addEventListener('input', fromOdo);
    odoE.addEventListener('input', fromOdo);

    var form = h('form', { class: 'ws-form', novalidate: true },
      h('div', { class: 'ws-row2' }, field('Date', dateEl), field('Vehicle', vehEl)),
      h('div', { class: 'ws-row2' }, field('From (start location)', fromEl), field('To (end location)', toEl)),
      field('Business purpose', purpEl),
      h('div', { class: 'ws-row3' }, field('Odometer start', odoS), field('Odometer end', odoE), field('Total miles', milesEl)),
      h('div', { class: 'ws-row3' }, field('Rate per mile ($)', rateEl), field('Deduction', h('div', { class: 'ws-deduct-wrap' }, dedEl, h('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: 'Use 2025 IRS rate', title: 'Set rate to $0.67 per mile', onclick: function () { rateEl.value = DEFAULT_RATE; updateDeduct(); } })))),
      field('Notes', notesEl),
      h('div', { class: 'ws-form-actions' },
        h('button', { class: 'btn btn-primary', type: 'submit', text: editing ? 'Update trip' : 'Add trip' }),
        editing ? h('button', { class: 'btn btn-ghost', type: 'button', text: 'Cancel', onclick: function () { state.milEdit = null; renderMileage(); } }) : null
      )
    );
    form.addEventListener('submit', function (ev) { ev.preventDefault(); saveMileage(); });

    var list = h('div', { class: 'ws-list' });
    if (!state.mileage.length) list.appendChild(empty('No trips logged yet. Add the first business trip with the form.'));
    state.mileage.forEach(function (t) {
      list.appendChild(h('div', { class: 'ws-item' },
        h('div', { class: 'ws-item-main' },
          h('div', { class: 'ws-item-title' },
            h('strong', { text: num(t.miles) + ' mi' }),
            h('span', { text: money(num(t.miles) * num(t.rate), 'USD') }),
            t.vehicle ? h('span', { class: 'ws-tag', text: t.vehicle }) : null
          ),
          h('div', { class: 'ws-item-line', text: fmtDate(t.trip_date) + ' · ' + (t.start_location || '—') + ' → ' + (t.end_location || '—') }),
          t.purpose ? h('div', { class: 'ws-item-line', text: t.purpose }) : null,
          (t.odometer_start != null || t.odometer_end != null) ? h('div', { class: 'ws-item-line', text: 'Odometer ' + (t.odometer_start != null ? t.odometer_start : '—') + ' → ' + (t.odometer_end != null ? t.odometer_end : '—') + ' · rate ' + money(t.rate, 'USD') + '/mi' }) : h('div', { class: 'ws-item-line', text: 'Rate ' + money(t.rate, 'USD') + '/mi' }),
          t.notes ? h('div', { class: 'ws-item-note', text: t.notes }) : null
        ),
        h('div', { class: 'ws-item-actions' },
          h('button', { class: 'btn btn-soft btn-sm', type: 'button', text: 'Edit', onclick: function () { state.milEdit = t; renderMileage(); } }),
          h('button', { class: 'btn btn-danger btn-sm', type: 'button', text: 'Delete', onclick: function () { deleteMileage(t); } })
        )
      ));
    });

    var totalMiles = 0, totalDed = 0;
    state.mileage.forEach(function (t) { totalMiles += num(t.miles); totalDed += num(t.miles) * num(t.rate); });
    var summary = h('div', { class: 'ws-stats' },
      h('div', { class: 'ws-stat' }, h('span', { text: 'Total miles' }), h('strong', { text: totalMiles.toFixed(1) })),
      h('div', { class: 'ws-stat' }, h('span', { text: 'Total deduction' }), h('strong', { text: money(totalDed, 'USD') })),
      h('div', { class: 'ws-stat' }, h('span', { text: 'Trips' }), h('strong', { text: String(state.mileage.length) }))
    );
    var head = h('div', { class: 'ws-pane-head' },
      h('div', null, h('h3', { text: 'Mileage tracker' }), h('p', { class: 'ws-hint', text: 'Log business trips with date, vehicle, route, odometer readings, miles, rate and purpose. The deduction is calculated for you.' })),
      h('div', { class: 'ws-head-actions' }, h('button', { class: 'btn btn-soft', type: 'button', text: 'Download mileage log (PDF)', onclick: downloadMileagePdf }))
    );

    pane.appendChild(head);
    pane.appendChild(summary);
    pane.appendChild(h('div', { class: 'ws-cols' },
      card(editing ? 'Edit trip' : 'Add trip', form),
      card('Mileage log (' + state.mileage.length + ')', list)
    ));
  }

  function saveMileage() {
    if (!milFields || state.busy.mil) return;
    var miles = round2(num(milFields.miles.value));
    if (!milFields.from.value.trim() && !milFields.to.value.trim() && !miles) { toast('Enter a route or the miles driven.', 'error'); return; }
    if (miles < 0) { toast('Miles cannot be negative.', 'error'); return; }
    var odoStart = milFields.odoStart.value === '' ? null : num(milFields.odoStart.value);
    var odoEnd = milFields.odoEnd.value === '' ? null : num(milFields.odoEnd.value);
    if (miles === 0 && odoStart != null && odoEnd != null && odoEnd >= odoStart) miles = round2(odoEnd - odoStart);
    if (!miles) { toast('Enter the miles driven (or both odometer readings).', 'error'); return; }
    var editing = state.milEdit;
    var row = {
      trip_date: milFields.date.value || todayISO(),
      vehicle: milFields.vehicle.value.trim(),
      start_location: milFields.from.value.trim(),
      end_location: milFields.to.value.trim(),
      purpose: milFields.purpose.value.trim(),
      odometer_start: odoStart,
      odometer_end: odoEnd,
      miles: miles,
      rate: num(milFields.rate.value),
      notes: milFields.notes.value.trim(),
      updated_at: new Date().toISOString()
    };
    if (!editing) row.created_by = me() ? me().id : null;
    state.busy.mil = true;
    var req = editing ? sb().from('team_mileage').update(row).eq('id', editing.id) : sb().from('team_mileage').insert(row);
    req.then(function (res) {
      state.busy.mil = false;
      if (res.error) { toast('Could not save the trip: ' + errText(res.error), 'error'); return; }
      toast(editing ? 'Trip updated.' : 'Trip added.', 'ok');
      state.milEdit = null;
      return fetchMileage().then(renderMileage);
    }, function (e) { state.busy.mil = false; toast('Could not save the trip: ' + errText(e), 'error'); });
  }

  function deleteMileage(t) {
    if (!window.confirm('Delete this trip (' + num(t.miles) + ' miles on ' + fmtDate(t.trip_date) + ')?')) return;
    sb().from('team_mileage').delete().eq('id', t.id).then(function (res) {
      if (res.error) { toast('Could not delete: ' + errText(res.error), 'error'); return; }
      if (state.milEdit && state.milEdit.id === t.id) state.milEdit = null;
      toast('Trip deleted.', 'ok');
      return fetchMileage().then(renderMileage);
    }, function (e) { toast('Could not delete: ' + errText(e), 'error'); });
  }

  function downloadMileagePdf() {
    if (!state.mileage.length) { toast('There are no trips to put in the PDF yet.', 'error'); return; }
    var p = new window.PDFGen();
    var m = 36, right = p.pw - m;
    var dark = [0.1, 0.16, 0.13], muted = [0.42, 0.47, 0.45], accent = [0.18, 0.46, 0.33], white = [1, 1, 1], light = [0.94, 0.96, 0.95];
    var totalMiles = 0, totalDed = 0;
    state.mileage.forEach(function (t) { totalMiles += num(t.miles); totalDed += num(t.miles) * num(t.rate); });
    function footer(pg) {
      pg.line(m, pg.ph - 38, right, pg.ph - 38, { color: [0.86, 0.89, 0.87] });
      pg.text('Joegetta MoBetta Workspace · Mileage Log', m, pg.ph - 28, { size: 8, color: muted });
      pg.text('Page ' + pg.pages.length, right, pg.ph - 28, { size: 8, color: muted, align: 'right' });
    }
    p.text('Mileage Log', m, 48, { size: 20, bold: true, color: dark });
    p.text('Joegetta MoBetta LLC · Generated ' + fmtDate(todayISO()), m, 72, { size: 9, color: muted });
    p.text('Trips: ' + state.mileage.length + '   ·   Miles: ' + totalMiles.toFixed(1) + '   ·   Deduction: ' + money(totalDed, 'USD'), right, 72, { size: 9, color: muted, align: 'right' });
    var y = 96;
    var cols = { date: m + 5, veh: 94, route: 166, purp: 272, odo: 366, miles: 452, rate: 504, amt: right - 5 };
    function head() {
      p.rect(m, y, right - m, 22, accent);
      p.text('Date', cols.date, y + 6, { size: 8.5, bold: true, color: white });
      p.text('Vehicle', cols.veh, y + 6, { size: 8.5, bold: true, color: white });
      p.text('From → To', cols.route, y + 6, { size: 8.5, bold: true, color: white });
      p.text('Business purpose', cols.purp, y + 6, { size: 8.5, bold: true, color: white });
      p.text('Odometer', cols.odo, y + 6, { size: 8.5, bold: true, color: white });
      p.text('Miles', cols.miles, y + 6, { size: 8.5, bold: true, color: white, align: 'right' });
      p.text('Rate', cols.rate, y + 6, { size: 8.5, bold: true, color: white, align: 'right' });
      p.text('Amount', cols.amt, y + 6, { size: 8.5, bold: true, color: white, align: 'right' });
      y += 22;
    }
    head();
    state.mileage.forEach(function (t, i) {
      var routeLines = p.wrap((t.start_location || '—') + ' → ' + (t.end_location || '—'), 98, 8, false);
      var purpLines = p.wrap(t.purpose || '—', 86, 8, false);
      var lines = Math.max(routeLines.length, purpLines.length);
      var rowH = Math.max(19, lines * 10 + 8);
      if (y + rowH > 730) { footer(p); p.newPage(); y = 48; head(); }
      if (i % 2 === 0) p.rect(m, y, right - m, rowH, light);
      p.text(fmtDate(t.trip_date), cols.date, y + 5, { size: 8.5, color: dark });
      p.text(t.vehicle || '—', cols.veh, y + 5, { size: 8.5, color: dark, maxWidth: 66 });
      routeLines.forEach(function (l, li) { p.text(l, cols.route, y + 5 + li * 10, { size: 8, color: dark }); });
      purpLines.forEach(function (l, li) { p.text(l, cols.purp, y + 5 + li * 10, { size: 8, color: muted }); });
      var odo = (t.odometer_start != null ? Number(t.odometer_start).toFixed(1) : '—') + '–' + (t.odometer_end != null ? Number(t.odometer_end).toFixed(1) : '—');
      p.text(odo, cols.odo, y + 5, { size: 7.5, color: dark, maxWidth: 78 });
      p.text(Number(t.miles).toFixed(1), cols.miles, y + 5, { size: 8.5, color: dark, align: 'right' });
      p.text(Number(t.rate).toFixed(3), cols.rate, y + 5, { size: 8.5, color: dark, align: 'right' });
      p.text(money(num(t.miles) * num(t.rate), 'USD'), cols.amt, y + 5, { size: 8.5, bold: true, color: dark, align: 'right' });
      y += rowH;
    });
    p.line(m, y, right, y, { color: [0.82, 0.86, 0.84] });
    y += 8;
    p.text('Total miles ' + totalMiles.toFixed(1), cols.purp, y, { size: 10, bold: true, color: dark });
    p.text(money(totalDed, 'USD'), cols.amt, y, { size: 10, bold: true, color: dark, align: 'right' });
    footer(p);
    p.save('mileage-log-' + todayISO() + '.pdf');
  }

  window.Workspace = { open: open, close: close, isOpen: isOpen, reload: function () { state.loaded = false; return loadAll(); } };
})();
