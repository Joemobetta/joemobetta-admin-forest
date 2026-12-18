/* Tiny PDF writer for the workspace: text, lines and filled bars. No library. */
(function () {
  'use strict';
  var W_REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
  var W_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];
  var MAP = { '\u00a3': 0xA3, '\u20ac': 0x80, '\u2013': 0x96, '\u2014': 0x97, '\u2018': 0x91, '\u2019': 0x92, '\u201c': 0x93, '\u201d': 0x94, '\u2022': 0x95, '\u2026': 0x85, '\u00a9': 0xA9, '\u00b0': 0xB0, '\u2122': 0x99 };

  function esc(s) {
    s = String(s == null ? '' : s);
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i), code = s.charCodeAt(i);
      if (ch === '\\' || ch === '(' || ch === ')') out += '\\' + ch;
      else if (ch === '\u2192') out += '->';
      else if (code < 32) out += ' ';
      else if (code < 127) out += ch;
      else if (MAP[ch] != null) out += '\\' + ('00' + MAP[ch].toString(8)).slice(-3);
      else if (code <= 255) out += '\\' + ('00' + code.toString(8)).slice(-3);
      else out += '?';
    }
    return out;
  }

  function PDF() {
    this.pw = 612;
    this.ph = 792;
    this.pages = [];
    this.page = null;
    this.newPage();
  }

  PDF.prototype.newPage = function () { this.page = { ops: [] }; this.pages.push(this.page); return this; };

  PDF.prototype.width = function (str, size, bold) {
    var tbl = bold ? W_BOLD : W_REG, total = 0;
    str = String(str == null ? '' : str);
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      total += (c >= 32 && c <= 126) ? tbl[c - 32] : 556;
    }
    return total * size / 1000;
  };

  // y is measured from the top of the page.
  PDF.prototype.text = function (str, x, y, opts) {
    opts = opts || {};
    var size = opts.size || 10, bold = !!opts.bold, col = opts.color || [0.1, 0.14, 0.12];
    var s = String(str == null ? '' : str);
    if (opts.align === 'right') x -= this.width(s, size, bold);
    else if (opts.align === 'center') x -= this.width(s, size, bold) / 2;
    if (opts.maxWidth && this.width(s, size, bold) > opts.maxWidth) {
      while (s.length > 1 && this.width(s + '...', size, bold) > opts.maxWidth) s = s.slice(0, -1);
      s += '...';
    }
    this.page.ops.push('BT /' + (bold ? 'F2' : 'F1') + ' ' + size + ' Tf ' + col[0] + ' ' + col[1] + ' ' + col[2] + ' rg ' +
      x.toFixed(2) + ' ' + (this.ph - y - size * 0.8).toFixed(2) + ' Td (' + esc(s) + ') Tj ET');
    return this;
  };

  PDF.prototype.rect = function (x, y, w, h, col) {
    this.page.ops.push(col[0] + ' ' + col[1] + ' ' + col[2] + ' rg ' +
      x.toFixed(2) + ' ' + (this.ph - y - h).toFixed(2) + ' ' + w.toFixed(2) + ' ' + h.toFixed(2) + ' re f');
    return this;
  };

  PDF.prototype.line = function (x1, y1, x2, y2, opts) {
    opts = opts || {};
    var col = opts.color || [0.8, 0.84, 0.82], w = opts.width || 0.7;
    this.page.ops.push(w + ' w ' + col[0] + ' ' + col[1] + ' ' + col[2] + ' RG ' +
      x1.toFixed(2) + ' ' + (this.ph - y1).toFixed(2) + ' m ' +
      x2.toFixed(2) + ' ' + (this.ph - y2).toFixed(2) + ' l S');
    return this;
  };

  PDF.prototype.wrap = function (str, maxW, size, bold) {
    var out = [];
    String(str == null ? '' : str).replace(/\r\n/g, '\n').split('\n').forEach(function (para) {
      var words = para.split(/\s+/).filter(Boolean);
      if (!words.length) { out.push(''); return; }
      var line = '';
      words.forEach(function (w) {
        var test = line ? line + ' ' + w : w;
        if (line && this.width(test, size, bold) > maxW) {
          out.push(line);
          line = w;
        } else {
          line = test;
        }
        while (this.width(line, size, bold) > maxW && line.length > 1) {
          var cut = line.length - 1;
          while (cut > 1 && this.width(line.slice(0, cut), size, bold) > maxW) cut--;
          out.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      }, this);
      if (line) out.push(line);
    }, this);
    return out;
  };

  PDF.prototype.build = function () {
    var objs = [];
    function add(s) { objs.push(s); return objs.length; }
    add(''); // 1 catalog
    add(''); // 2 pages
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'); // 3
    add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'); // 4
    var pw = this.pw, ph = this.ph, pageIds = [];
    this.pages.forEach(function (p) {
      var content = p.ops.join('\n');
      var cid = add('<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream');
      var pid = add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + pw + ' ' + ph + '] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + cid + ' 0 R >>');
      pageIds.push(pid);
    });
    objs[0] = '<< /Type /Catalog /Pages 2 0 R >>';
    objs[1] = '<< /Type /Pages /Kids [' + pageIds.map(function (id) { return id + ' 0 R'; }).join(' ') + '] /Count ' + pageIds.length + ' >>';
    var out = '%PDF-1.4\n', offsets = [];
    objs.forEach(function (o, i) {
      offsets.push(out.length);
      out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n';
    });
    var xref = out.length;
    out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n';
    offsets.forEach(function (off) { out += ('0000000000' + off).slice(-10) + ' 00000 n \n'; });
    out += 'trailer\n<< /Size ' + (objs.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
    return new Blob([out], { type: 'application/pdf' });
  };

  PDF.prototype.save = function (filename) {
    var blob = this.build();
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename || 'document.pdf';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 15000);
    return this;
  };

  window.PDFGen = PDF;
})();
