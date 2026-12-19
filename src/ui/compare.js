/* The Compare tab. Everything it needs from the application arrives in `h`. */
function Compare(h) {
  'use strict';

  var $ = h.$, el = h.el, fmtN = h.fmtN, state = h.state;
  var LETTERS = 'ABCDEF';

  var sides = [];            // { file, cats: null | [uid], hand, alias }
  var mode = 'exact';
  var rows = null, shown = [], open = null, onlyDiff = true, nameQ = '', sortBy = 'name';
  var res = null, view = 'diff', need = [], q = '', vis = [], sel = new Set(), anchor = -1;
  var into = 0, from = 1;
  var stale = true, seq = 0, timer = null;
  var table, list;


  /* ---- sides ---- */

  function fileOf(s) { return h.fileById(sides[s].file); }
  function catsOf(s) {
    var f = fileOf(s), pick = sides[s].cats;
    return pick ? f.cats.filter(function (c) { return pick.indexOf(c.uid) >= 0; }) : f.cats;
  }
  function byName() { return sides.every(function (x) { return !x.cats; }); }
  function newSide(file) { return { file: file, cats: null, hand: false, alias: {} }; }
  function kind() { return sides.length ? fileOf(0).kind : null; }
  function coverage() { return mode === 'coverage' && kind() === 'geoip'; }

  /* A comparable file that no other side is using, else A's own file. */
  function pickFile(not) {
    var a = h.fileById(sides[0].file);
    var used = sides.filter(function (_, i) { return i !== not; }).map(function (x) { return x.file; });
    var free = state.files.filter(function (f) { return f.kind === a.kind && used.indexOf(f.id) < 0; })[0];
    return (free || a).id;
  }

  /* Repairs the sides after files or categories came and went. */
  function settle() {
    sides = sides.filter(function (x) { return h.fileById(x.file); });
    if (!state.files.length) { sides = []; return; }
    if (!sides.length) sides.push(newSide(state.files[0].id));
    while (sides.length < 2) sides.push(newSide(pickFile(-1)));
    sides.forEach(function (x, i) {
      var f = h.fileById(x.file);
      if (x.cats) {
        x.cats = x.cats.filter(function (u) { return f.cats.some(function (c) { return c.uid === u; }); });
        if (!x.cats.length) x.cats = null;
      }
      if (!i) return;
      var twin = !x.hand && !x.cats && sides.some(function (o, j) { return j < i && !o.cats && o.file === x.file; });
      if (twin || f.kind !== h.fileById(sides[0].file).kind) sides[i] = newSide(pickFile(i));
    });
    if (kind() !== 'geoip') mode = 'exact';
    if (into >= sides.length) into = 0;
    if (from >= sides.length || from === into) from = into ? 0 : 1;
    need = sides.map(function (_, i) { return need[i] || 0; });
  }

  function problem() {
    if (!sides.length) return 'Import a file to compare its categories, or two files to compare them with each other.';
    var dup = sides.some(function (x, i) { return sides.some(function (o, j) { return j < i && o.file === x.file; }); });
    return byName() && dup ? 'same file' : null;
  }

  /* Whole files on both sides only make sense when the files differ, so ask for
     categories right here instead. */
  function renderSetup() {
    var box = $('#cmp-setup'), cols = el('div', 'setup-cols'), go = el('button', 'btn primary', 'Compare');
    var chosen = sides.map(function () { return new Set(); });
    function ready() { go.disabled = chosen.some(function (c) { return !c.size; }); }
    box.innerHTML = '';
    box.appendChild(el('p', 'note', 'Pick what to compare on each side. Ticking several categories combines them. To compare whole files, load another one.'));
    sides.forEach(function (_, s) {
      var col = el('div'), head = el('div', 'setup-h');
      head.appendChild(badge(s));
      head.appendChild(el('span', 'dim', fileOf(s).name));
      col.appendChild(head);
      h.catPicker(col, fileOf(s).cats, chosen[s], ready);
      cols.appendChild(col);
    });
    go.onclick = function () {
      sides.forEach(function (x, s) { x.cats = Array.from(chosen[s]); x.hand = true; });
      refresh();
    };
    ready();
    box.appendChild(cols);
    box.appendChild(go);
  }

  /* One side per category of one file. Runs when the tab is next shown. */
  function categories(f, uids) {
    sides = uids.map(function (u) { var x = newSide(f.id); x.cats = [u]; x.hand = true; return x; });
    need = []; view = 'diff'; into = 0; from = 1;
    stale = true;
  }

  function sideLabel(s) {
    var x = sides[s];
    if (!x.cats) return byName() ? 'All categories' : 'All, combined';
    var c = catsOf(s);
    return c[0].name + (c.length > 1 ? ' + ' + (c.length - 1) : '');
  }

  function badge(s) { return el('span', 'side-l s' + s, LETTERS[s]); }

  function renderSides() {
    var box = $('#cmp-sides');
    box.innerHTML = '';
    sides.forEach(function (x, s) {
      var chip = el('div', 'side-chip');
      chip.appendChild(badge(s));
      var fs = el('select', 'inp sm');
      fs.title = 'File for side ' + LETTERS[s];
      state.files.forEach(function (f) {
        if (s && f.kind !== kind()) return;
        var o = el('option', null, f.name + (s ? '' : '  [' + f.kind + ']'));
        o.value = f.id;
        fs.appendChild(o);
      });
      fs.value = x.file;
      fs.onchange = function () {
        sides[s] = newSide(parseInt(fs.value, 10));
        sides[s].hand = true;
        if (!s) sides.forEach(function (o) { o.hand = false; o.alias = {}; });
        refresh();
      };
      chip.appendChild(fs);
      var cb = el('button', 'btn sm side-cats', sideLabel(s) + ' ▾');
      cb.title = x.cats ? catsOf(s).map(function (c) { return c.name; }).join(' + ') : 'Choose categories';
      cb.onclick = function () { pickCats(s); };
      chip.appendChild(cb);
      if (sides.length > 2) {
        var rm = el('button', 'ab', '×');
        rm.title = 'Remove side ' + LETTERS[s];
        rm.onclick = function () { sides.splice(s, 1); need = []; refresh(); };
        chip.appendChild(rm);
      }
      box.appendChild(chip);
      if (!s && sides.length === 2) {
        var sw = el('button', 'btn icon', '⇆');
        sw.title = 'Swap A and B';
        sw.onclick = function () { sides.reverse(); sides.forEach(function (o) { o.hand = true; }); refresh(); };
        box.appendChild(sw);
      }
    });
    if (sides.length) {
      var add = el('button', 'btn sm', '+ Side');
      add.title = 'Compare one more file or set of categories';
      add.disabled = sides.length >= Diff.MAX_SIDES;
      add.onclick = function () {
        var n = newSide(pickFile(-1));
        n.hand = true;
        sides.push(n);
        refresh();
        if (!byName()) pickCats(sides.length - 1);
      };
      box.appendChild(add);
    }
    $('#cmp-mode').hidden = kind() !== 'geoip';
    $('#cmp-mode').value = mode;
  }

  function pickCats(s) {
    var f = fileOf(s), chosen = new Set(sides[s].cats || []);
    function use(uids) { sides[s].cats = uids; sides[s].hand = true; refresh(); }
    h.modal({
      title: 'Side ' + LETTERS[s] + ': categories of ' + f.name,
      build: function (b) {
        b.appendChild(el('p', 'note', 'Pick one category, or several to compare them as one combined set.'));
        h.catPicker(b, f.cats, chosen);
      },
      actions: [
        { label: 'Cancel', run: function (c) { c(); } },
        { label: 'Use all', run: function (c) { c(); use(null); } },
        {
          label: 'Use selected', primary: true, run: function (c) {
            if (!chosen.size) { h.toast('Select at least one category, or use all', 'err'); return; }
            c();
            use(f.cats.filter(function (x) { return chosen.has(x.uid); }).map(function (x) { return x.uid; }));
          }
        }
      ]
    });
  }


  /* ---- running ---- */

  function job(name, payload, msg) {
    var bs = null, t = setTimeout(function () { bs = h.busy(msg); }, 150);
    function end() { clearTimeout(t); if (bs) bs.end(); }
    return h.runJob(name, payload).then(function (r) { end(); return r; }, function (e) { end(); throw e; });
  }

  function changed() {
    stale = true;
    if (state.tab !== 'compare') return;
    clearTimeout(timer);
    timer = setTimeout(refresh, 30);
  }

  function show() { if (stale) refresh(); else { table.draw(); list.draw(); } }

  /* A shown result must not be acted on once its sides have moved on. */
  function begin() { $('#cmp-detail').inert = true; return ++seq; }

  function refresh() {
    stale = false;
    var my = begin();
    settle();
    renderSides();
    sel.clear(); anchor = -1;
    var p = problem();
    if (p) {
      rows = null; res = null;
      render();
      if (sides.length) { $('#cmp-hint').hidden = true; $('#cmp-setup').hidden = false; renderSetup(); }
      else $('#cmp-hint').textContent = p;
      return;
    }
    if (!byName()) {
      rows = null;
      return load(my, sides.map(function (_, s) { return catsOf(s); }), true);
    }
    job('table', {
      files: sides.map(function (x, s) { return { cats: fileOf(s).cats.map(h.strip), alias: x.alias }; }), mode: mode
    }, 'Comparing files...').then(function (r) {
      if (my !== seq) return;
      rows = r.rows;
      var row = rowByKey(open);
      if (row) load(my, rowCats(row).map(function (c) { return c ? [c] : []; }), true);
      else { open = null; res = null; render(); }
    }).catch(function (e) { failed(my, e); });
  }

  function load(my, cats, keep) {
    return job('compare', { sides: cats.map(function (l) { return l.map(h.strip); }), mode: mode }, 'Comparing...').then(function (r) {
      if (my !== seq) return;
      res = r;
      render(keep);
    }).catch(function (e) { failed(my, e); });
  }

  function failed(my, e) {
    if (my !== seq) return;
    res = null;
    render();
    $('#cmp-hint').textContent = 'Could not compare: ' + e.message;
  }

  function rowByKey(k) { return k && rows ? rows.filter(function (r) { return r.key === k; })[0] || null : null; }
  function rowCats(row) {
    return sides.map(function (x, s) { return Diff.nameIndex(fileOf(s).cats, x.alias).map.get(row.key) || null; });
  }

  function openRow(row) {
    open = row.key;
    sel.clear(); anchor = -1;
    table.invalidate();
    load(begin(), rowCats(row).map(function (c) { return c ? [c] : []; }), false);
  }


  /* ---- rendering ---- */

  function render(keep) {
    $('#cmp-detail').inert = false;
    $('#cmp-setup').hidden = true;
    $('#cmp-cats').hidden = !rows;
    $('#cmp-hint').hidden = !!res;
    $('#cmp-detail').hidden = !res;
    if (!res) $('#cmp-hint').textContent = rows ? 'Select a category to see its entries.' : '';
    renderTable(keep);
    renderDetail(keep);
  }

  /* Number columns are as wide as their widest value; names get the rest. */
  var columns = '';
  function fitColumns() {
    var w = sides.map(function () { return 2; }), d = 4;
    shown.forEach(function (r) {
      r.size.forEach(function (n, s) { if (n >= 0) w[s] = Math.max(w[s], fmtN(n).length); });
      d = Math.max(d, diffText(r).reduce(function (a, p) { return a + p[1].length + 1; }, -1));
    });
    columns = 'minmax(0, 1fr) ' + w.concat(d).map(function (c) { return Math.ceil(c * 7.4) + 'px'; }).join(' ');
  }

  function diffText(r) {
    var out = [];
    if (r.same) return [['dim', 'same']];
    if (sides.length === 2) {
      if (r.only[0]) out.push(['del', '−' + fmtN(r.only[0])]);
      if (r.changed) out.push(['warn', '~' + fmtN(r.changed)]);
      if (r.only[1]) out.push(['add', '+' + fmtN(r.only[1])]);
      if (!r.differ && r.missing) out.push(['warn', 'empty']);
    } else out.push(['warn', r.differ ? fmtN(r.differ) : 'empty']);
    if (r.reverseDiffers) out.push(['warn', 'rev']);
    return out;
  }

  function renderTable(keep) {
    if (!rows) { $('#cmp-summary').textContent = ''; return; }
    var ql = nameQ.toLowerCase();
    shown = rows.filter(function (r) {
      return !(onlyDiff && r.same) && (!ql || r.names.some(function (n) { return n && n.toLowerCase().indexOf(ql) >= 0; }));
    });
    if (sortBy === 'diff') shown.sort(function (a, b) { return b.differ - a.differ || (a.key < b.key ? -1 : 1); });
    var head = $('#cmp-th');
    head.innerHTML = '';
    fitColumns();
    head.style.gridTemplateColumns = columns;
    function th(label, key, title) {
      var b = el(key ? 'button' : 'span', key ? 'th' + (sortBy === key ? ' on' : '') : null, label);
      if (title) b.title = title;
      if (key) b.onclick = function () { sortBy = key; renderTable(); };
      head.appendChild(b);
    }
    th('Category', 'name', 'Sort by name');
    sides.forEach(function (_, s) { var c = badge(s); c.title = fileOf(s).name; head.appendChild(c); });
    th('Diff', 'diff', 'Sort by size of the difference');
    table.setCount(shown.length, keep);
    var differ = rows.filter(function (r) { return !r.same; }).length;
    $('#cmp-summary').textContent = fmtN(rows.length) + ' categories · ' + fmtN(differ) + ' differ' +
      (shown.length !== (onlyDiff ? differ : rows.length) ? ' · ' + fmtN(shown.length) + ' listed' : '');
    $('#cmp-sync').disabled = !shown.some(function (r) { return !r.same; });
  }

  function createTableRow() { return el('div', 'row ctr'); }

  function renderTableRow(node, i) {
    var r = shown[i];
    node.className = 'row ctr' + (r.key === open ? ' on' : '');
    node.style.gridTemplateColumns = columns;
    node.innerHTML = '';
    var nm = el('span', 'ct-n', pairName(r) + (r.dup ? ' *' : ''));
    nm.title = pairName(r) + (r.dup ? '\nThis name is used more than once in a file; like xray, only the first copy is compared' : '');
    node.appendChild(nm);
    r.size.forEach(function (n) { node.appendChild(el('span', 'ct-c' + (n < 0 ? ' dim' : ''), n < 0 ? '—' : fmtN(n))); });
    var d = el('span', 'ct-c');
    diffText(r).forEach(function (p) { d.appendChild(el('span', p[0], p[1])); });
    d.title = r.reverseDiffers ? 'reverse_match differs: the category means the opposite on one side' : '';
    node.appendChild(d);
  }

  function pairName(r) {
    var names = r.names.filter(Boolean).filter(function (n, i, a) {
      return a.findIndex(function (m) { return m.toUpperCase() === n.toUpperCase(); }) === i;
    });
    return names.join(' ↔ ');
  }

  function isChanged(r) { return !!(res.variants && res.variants.has(r)); }

  function inView(r) {
    var m = res.mask[r], full = (1 << sides.length) - 1, ch = isChanged(r);
    for (var s = 0; s < sides.length; s++) {
      if (need[s] === 1 && !(m & (1 << s))) return false;
      if (need[s] === 2 && (m & (1 << s))) return false;
    }
    if (view === 'all') return true;
    if (view === 'a') return m === 1;
    if (view === 'b') return m === 2;
    if (view === 'changed') return ch;
    if (view === 'shared') return m === full && !ch;
    return m !== full || ch;
  }

  function rebuildVis() {
    var spec = h.filterSpec(res.cat.kind, q, -1, 0);
    var base = spec.active ? h.filterCat(res.cat, spec) : null, n = base ? base.length : res.cat.n;
    vis = [];
    for (var i = 0; i < n; i++) { var r = base ? base[i] : i; if (inView(r)) vis.push(r); }
  }

  function renderDetail(keep) {
    if (!res) { vis = []; list.setCount(0); return; }
    if (sides.length > 2 && (view === 'a' || view === 'b')) view = 'diff';
    if (sides.length === 2) need = [0, 0];
    if (view === 'changed' && !res.changed) view = 'diff';
    renderTitle();
    renderViews();
    rebuildVis();
    renderActions();
    list.setCount(vis.length, keep);
    renderEmpty();
  }

  function renderEmpty() {
    var e = $('#cmp-none');
    e.hidden = vis.length > 0;
    e.textContent = q ? 'No entries match the filter.'
      : view === 'diff' && !need.some(Boolean) ? 'No differences: every side holds the same ' + res.unit + '.' : 'Nothing here.';
  }

  function renderTitle() {
    var box = $('#cmp-title'), row = rowByKey(open);
    box.innerHTML = '';
    if (rows && row) box.appendChild(el('span', 'cmp-dt', pairName(row)));
    sides.forEach(function (_, s) {
      var w = el('span', 'side-n');
      w.appendChild(badge(s));
      w.appendChild(el('span', 'dim', (rows ? '' : sideLabel(s) + ' · ') + fmtN(res.n[s]) + ' ' + units(res.n[s])));
      box.appendChild(w);
    });
    if (res.reverseDiffers) box.appendChild(el('span', 'warn', 'reverse_match differs — use IP coverage to compare what each side matches'));
    if (res.skipped) box.appendChild(el('span', 'warn', fmtN(res.skipped) + ' unroutable entries left out'));
    if (!row) return;
    row.names.forEach(function (n, s) {
      if (n && n.toUpperCase() !== row.key) {
        var un = el('button', 'btn sm ghost', 'Unpair ' + LETTERS[s]);
        un.onclick = function () { delete sides[s].alias[n.toUpperCase()]; refresh(); };
        box.appendChild(un);
      }
      if (n) return;
      var opts = rows.filter(function (r) { return r.missing && r.names[s]; });
      if (!opts.length) return;
      var ps = el('select', 'inp sm');
      ps.title = row.key + ' is not in ' + fileOf(s).name + '. Compare it with a category of another name instead.';
      ps.appendChild(el('option', null, 'Pair with ' + LETTERS[s] + '...'));
      opts.forEach(function (r) { var o = el('option', null, r.names[s]); o.value = r.names[s].toUpperCase(); ps.appendChild(o); });
      ps.onchange = function () {
        if (!ps.selectedIndex) return;
        sides[s].alias[ps.value] = row.key;
        refresh();
      };
      box.appendChild(ps);
    });
  }

  function renderViews() {
    var box = $('#cmp-views');
    box.innerHTML = '';
    var tabs = sides.length === 2
      ? [['diff', 'Differences', res.differ], ['a', 'Only in A', res.only[0]], ['changed', 'Changed', res.changed], ['shared', 'Shared', res.shared], ['b', 'Only in B', res.only[1]]]
      : [['diff', 'Differences', res.differ], ['changed', 'Changed', res.changed], ['shared', 'In every side', res.shared], ['all', 'All', res.total]];
    tabs.forEach(function (t) {
      if (t[0] === 'changed' && !t[2]) return;
      var b = el('button', 'tab' + (view === t[0] ? ' is-on' : ''), t[1]);
      b.appendChild(el('span', 'tab-n', fmtN(t[2])));
      if (t[0] === 'changed') b.title = 'Same rule, different @attributes';
      b.onclick = function () { view = t[0]; reView(); };
      box.appendChild(b);
    });
    var nb = $('#cmp-need');
    nb.innerHTML = '';
    nb.hidden = sides.length === 2;
    if (sides.length > 2) {
      sides.forEach(function (_, s) {
        var b = el('button', 'btn sm need n' + need[s]);
        b.appendChild(badge(s));
        b.appendChild(el('span', null, ['any', 'in', 'not in'][need[s]]));
        b.title = 'Show entries that are in / not in ' + LETTERS[s];
        b.onclick = function () { need[s] = (need[s] + 1) % 3; if (need.some(Boolean) && view === 'diff') view = 'all'; reView(); };
        nb.appendChild(b);
      });
    }
  }

  function reView() { sel.clear(); anchor = -1; renderViews(); rebuildVis(); renderActions(); list.setCount(vis.length); renderEmpty(); }


  function createRow() {
    var d = el('div', 'row diff');
    d.innerHTML = '<span class="chk"></span><span class="marks"></span><span class="bdg"></span><span class="txt"></span><span class="sub"></span>';
    return d;
  }

  function attrText(at) {
    return at && at.length ? at.map(function (a) { return '@' + a.k + (a.v === true ? '' : '=' + a.v); }).join(' ') : 'no attributes';
  }

  function renderRow(node, i) {
    var r = vis[i], cat = res.cat, m = res.mask[r], ch = isChanged(r), on = sel.has(r);
    var chk = node.children[0], marks = node.children[1], bdg = node.children[2], sub = node.children[4];
    var tone = ch ? ' dc' : sides.length > 2 ? '' : m === 1 ? ' da' : m === 2 ? ' db' : '';
    node.className = 'row diff' + tone + (on ? ' sel' : '');
    chk.className = 'chk' + (on ? ' on' : '');
    marks.innerHTML = '';
    if (sides.length === 2) marks.appendChild(el('span', 'mark', ch ? '~' : m === 1 ? '−' : m === 2 ? '+' : '='));
    else sides.forEach(function (_, s) {
      var has = !!(m & (1 << s)), c = el('span', 'mark ' + (has ? 's' + s : 'off'), has ? (ch ? '~' : '✓') : '—');
      c.title = LETTERS[s] + (has ? ': has it' : ': does not have it');
      marks.appendChild(c);
    });
    if (cat.kind === 'geoip') {
      var good = Cidr.validAt(cat.pfx, cat.fam, r), p = cat.pfx[r], bits = cat.fam[r] === 4 ? 32 : 128;
      bdg.className = 'bdg ' + (!good ? 'tbad' : bits === 128 ? 'tv6' : 'tv4');
      bdg.textContent = !good ? 'bad' : bits === 128 ? 'v6' : 'v4';
      sub.textContent = !good ? '' : p === bits ? 'host' : bits === 32 ? fmtN(Math.pow(2, 32 - p)) + ' addrs' : '2^' + (128 - p) + ' addrs';
      node.children[3].textContent = Cidr.fmt(cat.ips, cat.pfx, cat.fam, r, cat.raw);
      return;
    }
    bdg.className = 'bdg ' + h.typeCls(cat.type[r]);
    bdg.textContent = h.typeShort(cat.type[r]);
    node.children[3].textContent = cat.val[r];
    if (ch) {
      sub.textContent = res.variants.get(r).map(function (v, s) { return v ? LETTERS[s] + ': ' + v.map(attrText).join(', ') : null; })
        .filter(Boolean).join('   ');
    } else sub.textContent = cat.attrs && cat.attrs[r] ? attrText(cat.attrs[r]) : '';
  }

  function onRowClick(e) {
    var i = list.rowOf(e.target);
    if (i < 0 || i >= vis.length) return;
    if (e.shiftKey) { var g = window.getSelection(); if (g) g.removeAllRanges(); }
    var r = vis[i];
    if (e.shiftKey && anchor >= 0) {
      for (var k = Math.min(anchor, i); k <= Math.max(anchor, i); k++) sel.add(vis[k]);
    } else if (e.metaKey || e.ctrlKey || e.target.classList.contains('chk')) {
      if (sel.has(r)) sel.delete(r); else sel.add(r);
      anchor = i;
    } else {
      var only = sel.size === 1 && sel.has(r);
      sel.clear();
      if (!only) sel.add(r);
      anchor = i;
    }
    renderActions();
    list.invalidate();
  }

  function clearSel() { if (!res || !sel.size) return; sel.clear(); anchor = -1; renderActions(); list.invalidate(); }


  /* ---- acting on the result ---- */

  /* The one category a side writes to. null cat: the file does not have it yet. */
  function target(s) {
    var f = fileOf(s);
    if (rows) return { f: f, cat: rowCats(rowByKey(open))[s] };
    var c = catsOf(s);
    return c.length === 1 ? { f: f, cat: c[0] } : null;
  }
  function sourceCats(s) {
    if (!rows) return catsOf(s);
    var c = rowCats(rowByKey(open))[s];
    return c ? [c] : [];
  }

  function scope() { return sel.size ? Array.from(sel).sort(function (a, b) { return a - b; }) : vis; }

  function spelled(r, s) {
    return res.variants.get(r)[s].map(function (at) {
      return at ? at.map(function (a) { return a.k + '=' + a.v; }).sort().join() : '';
    }).sort().join(';');
  }

  function copyRows() {
    return scope().filter(function (r) {
      var m = res.mask[r];
      if (!(m & (1 << from))) return false;
      return !(m & (1 << into)) || (isChanged(r) && spelled(r, from) !== spelled(r, into));
    });
  }
  function dropRows() {
    return scope().filter(function (r) {
      var m = res.mask[r];
      return (m & (1 << into)) && (sel.size || !(m & (1 << from)));
    });
  }

  function renderActions() {
    var box = $('#cmp-acts'), A = LETTERS[into], B = LETTERS[from], tgt = target(into);
    box.innerHTML = '';
    function button(label, title, off, run) {
      var b = el('button', 'btn sm', label);
      b.title = title; b.disabled = off; b.onclick = run;
      box.appendChild(b);
    }
    function pick(label, value, set) {
      box.appendChild(el('span', 'lbl inline', label));
      var s = el('select', 'inp sm');
      sides.forEach(function (_, i) { var o = el('option', null, LETTERS[i]); o.value = i; s.appendChild(o); });
      s.value = value;
      s.onchange = function () { set(parseInt(s.value, 10)); renderActions(); };
      box.appendChild(s);
    }
    pick('Edit', into, function (v) { if (v === from) from = into; into = v; });
    pick('using', from, function (v) { if (v === into) into = from; from = v; });

    var what = sel.size ? 'selected' : 'listed', many = 'Side ' + A + ' combines several categories, so there is no single one to write to';
    var cp = copyRows(), rm = dropRows();
    button('Copy ' + fmtN(cp.length) + ' to ' + A, tgt ? 'Add the ' + what + ' entries ' + B + ' has and ' + A + ' lacks' : many, !tgt || !cp.length, function () { copy(cp); });
    button('Remove ' + fmtN(rm.length) + ' from ' + A, sel.size ? 'Delete the selected entries from ' + A : 'Delete the listed entries ' + A + ' has and ' + B + ' lacks', !rm.length, function () { drop(rm); });
    var src = sourceCats(from), gone = tgt && !src.length;
    button(gone ? 'Delete from ' + A : 'Make ' + A + ' match ' + B,
      !tgt ? many : gone ? B + ' does not have this category' : 'Rewrite the whole category in ' + A + ', whatever is listed or selected',
      !tgt || (gone && !tgt.cat) || (!gone && !res.differ && !res.reverseDiffers && !!tgt.cat), function () { matchOne(tgt, src); });
    button('New category...', 'Store the ' + what + ' entries as a category', !scope().length, newCategory);
    button('Export .txt', 'Save the ' + what + ' entries with a mark for each side', !scope().length, exportText);
    box.appendChild(el('span', 'grow'));
    box.appendChild(el('span', 'dim', sel.size ? fmtN(sel.size) + ' selected' : fmtN(vis.length) + ' listed'));
    if (sel.size) button('Clear', 'Clear the selection', false, clearSel);
    else button('Select all', 'Select every listed entry', !vis.length, function () { vis.forEach(function (r) { sel.add(r); }); renderActions(); list.invalidate(); });
  }

  /* Puts edits into one file as a single undo step. `edits`: { cat, next } where
     no cat adds a category and no next deletes one. */
  function write(f, label, edits, msg) {
    if (edits.some(function (e) { return e.cat && f.cats.indexOf(e.cat) < 0; })) { h.toast('The category changed meanwhile — nothing written', 'err'); return; }
    h.pushUndo(f, label);
    edits.forEach(function (e) {
      if (!e.cat) { e.next.uid = h.nextUid(); f.cats.push(e.next); return; }
      var i = f.cats.indexOf(e.cat);
      if (!e.next) f.cats.splice(i, 1);
      else { e.next.uid = e.cat.uid; f.cats[i] = e.next; h.forget(e.cat); }
    });
    h.wrote(f, msg);
  }

  function units(n) { return n !== 1 ? res.unit : res.unit === 'blocks' ? 'block' : 'entry'; }

  function fail(e) { h.toast(e.message, 'err'); }

  function flipped(tgt, src) {
    return !coverage() && tgt && src.length && kind() === 'geoip' && !!tgt.reverse !== !!src[0].reverse;
  }

  function copy(r) {
    var t = target(into), src = sourceCats(from);
    if (flipped(t.cat, src)) { h.toast('One side is reverse-match, so its entries mean the opposite. Switch to IP coverage to copy addresses', 'err'); return; }
    var add = Diff.take(res, r, from), had = r.filter(isChanged), n = fmtN(r.length);
    var base = t.cat || Model.emptyCat(kind(), src[0].name);
    if (!t.cat && kind() === 'geoip' && !coverage()) base.reverse = !!src[0].reverse;
    job('patch', { cat: h.strip(base), del: had.length ? Diff.take(res, had, into) : null, add: add, mode: mode }, 'Copying...').then(function (o) {
      write(t.f, 'copy ' + n + ' to ' + base.name, [{ cat: t.cat, next: o.cat }], 'Copied ' + n + ' ' + units(r.length) + ' to ' + base.name + ' in ' + t.f.name);
    }).catch(fail);
  }

  function drop(r) {
    var f = fileOf(into), cats = sourceCats(into), del = Diff.take(res, r, into), n = fmtN(r.length), m = mode;
    Promise.all(cats.map(function (c) { return job('patch', { cat: h.strip(c), del: del, add: null, mode: m }, 'Removing...'); })).then(function (out) {
      var name = cats.length === 1 ? cats[0].name : cats.length + ' categories';
      write(f, 'remove ' + n + ' from ' + name, cats.map(function (c, i) { return { cat: c, next: out[i].cat }; }),
        'Removed ' + n + ' ' + units(r.length) + ' from ' + name + ' in ' + f.name);
    }).catch(fail);
  }

  function matchOne(t, src) {
    if (!src.length) { write(t.f, 'delete category ' + t.cat.name, [{ cat: t.cat, next: null }], 'Deleted ' + t.cat.name + ' from ' + t.f.name); return; }
    if (!t.cat) { write(t.f, 'copy category ' + src[0].name, [{ cat: null, next: Model.shallow(src[0]) }], 'Added ' + src[0].name + ' to ' + t.f.name); return; }
    job('match', { pairs: [{ target: h.strip(t.cat), source: src.map(h.strip) }], mode: mode }, 'Updating...').then(function (o) {
      if (!o.cats[0]) { h.toast(t.cat.name + ' already matches ' + LETTERS[from]); return; }
      write(t.f, 'sync ' + t.cat.name, [{ cat: t.cat, next: o.cats[0] }], t.cat.name + ' in ' + t.f.name + ' now matches side ' + LETTERS[from]);
    }).catch(fail);
  }

  function newCategory() {
    var r = scope(), f = fileOf(into), parts = sides.map(function () { return []; });
    r.forEach(function (x) {
      var s = from;
      if (!(res.mask[x] & (1 << s))) for (s = 0; !(res.mask[x] & (1 << s)); s++);
      parts[s].push(x);
    });
    var used = parts.map(function (p, s) { return p.length ? s : -1; }).filter(function (s) { return s >= 0; });
    var rev = used.map(function (s) { var c = sourceCats(s)[0]; return !coverage() && !!(c && c.reverse); });
    if (rev.some(function (x) { return x !== rev[0]; })) { h.toast('These entries mix reverse-match and normal categories. Switch to IP coverage first', 'err'); return; }
    h.modal({
      title: 'New category with ' + fmtN(r.length) + ' ' + units(r.length),
      build: function (b) {
        b.appendChild(el('label', 'lbl', 'Name'));
        var i = el('input', 'inp');
        i.value = Model.uniqueName(f.cats, (rows ? open : sourceCats(0)[0].name) + '-DIFF');
        b.appendChild(i);
        b.appendChild(el('label', 'lbl', 'File'));
        var s = el('select', 'inp');
        state.files.forEach(function (x) { if (x.kind !== f.kind) return; var o = el('option', null, x.name); o.value = x.id; s.appendChild(o); });
        s.value = f.id;
        b.appendChild(s);
        b._i = i; b._s = s;
      },
      actions: [
        { label: 'Cancel', run: function (c) { c(); } },
        {
          label: 'Create', primary: true, run: function (close, b) {
            var to = h.fileById(parseInt(b._s.value, 10)), name = Model.uniqueName(to.cats, b._i.value.trim() || 'DIFF');
            var cat = Model.concat(used.map(function (s) { return Diff.take(res, parts[s], s); }), name, f.kind);
            if (cat.kind === 'geoip') cat.reverse = rev[0];
            close();
            write(to, 'new category ' + name, [{ cat: null, next: cat }], 'Created ' + name + ' in ' + to.name);
          }
        }
      ]
    });
  }

  function exportText() {
    var out = ['# ' + sides.map(function (_, s) { return LETTERS[s] + ' = ' + fileOf(s).name + ' ' + (rows ? open : sideLabel(s)); }).join(', ')];
    function lines(r, s, mark) { var c = Diff.take(res, [r], s); for (var i = 0; i < c.n; i++) out.push(mark + TextFmt.line(c, i)); }
    scope().forEach(function (r) {
      var m = res.mask[r], s;
      if (sides.length === 2) {
        if (isChanged(r)) { lines(r, 0, '-'); lines(r, 1, '+'); } else lines(r, m === 2 ? 1 : 0, m === 1 ? '-' : m === 2 ? '+' : '=');
        return;
      }
      if (isChanged(r)) { for (s = 0; s < sides.length; s++) if (m & (1 << s)) lines(r, s, '[' + LETTERS[s] + '] '); return; }
      lines(r, 0, '[' + sides.map(function (_, k) { return m & (1 << k) ? LETTERS[k] : '-'; }).join('') + '] ');
    });
    h.download((rows ? open : 'compare').toLowerCase().replace(/[^a-z0-9._-]+/g, '-') + '-diff.txt', new Blob([out.join('\n')], { type: 'text/plain' }));
  }

  function syncAll() {
    var list2 = shown.filter(function (r) { return !r.same; }), a = into, b = from;
    h.modal({
      title: 'Sync ' + fmtN(list2.length) + ' listed categor' + (list2.length === 1 ? 'y' : 'ies'),
      build: function (body) {
        var line = el('div', 'sync-line');
        function pick(v, set) {
          var s = el('select', 'inp');
          sides.forEach(function (_, i) { var o = el('option', null, LETTERS[i] + ': ' + fileOf(i).name); o.value = i; s.appendChild(o); });
          s.value = v;
          s.onchange = function () { set(parseInt(s.value, 10)); sa.value = a; sb.value = b; count(); };
          return s;
        }
        var sa = pick(a, function (v) { if (v === b) b = a; a = v; }), sb = pick(b, function (v) { if (v === a) a = b; b = v; });
        line.appendChild(el('span', null, 'Make')); line.appendChild(sa);
        line.appendChild(el('span', null, 'match')); line.appendChild(sb);
        body.appendChild(line);
        var boxes = ['upd', 'add', 'del'].map(function (k) { var c = h.check('sy-' + k, '', k !== 'del'); body.appendChild(c); return c; });
        function count() {
          function n(f) { return fmtN(list2.filter(f).length); }
          boxes[0].lastChild.textContent = 'Update categories both have (' + n(function (r) { return r.names[a] && r.names[b]; }) + ')';
          boxes[1].lastChild.textContent = 'Add categories ' + LETTERS[a] + ' is missing (' + n(function (r) { return !r.names[a] && r.names[b]; }) + ')';
          boxes[2].lastChild.textContent = 'Delete categories ' + LETTERS[b] + ' does not have (' + n(function (r) { return r.names[a] && !r.names[b]; }) + ')';
        }
        count();
        body.appendChild(el('p', 'note', 'Applies to the categories listed now, as one undo step.'));
      },
      actions: [
        { label: 'Cancel', run: function (c) { c(); } },
        {
          label: 'Sync', primary: true, run: function (close, body) {
            var on = function (k) { return $('#sy-' + k, body).checked; }, f = fileOf(a), pairs = [], edits = [], added = 0, deleted = 0;
            list2.forEach(function (r) {
              var c = rowCats(r);
              if (c[a] && c[b]) { if (on('upd')) pairs.push({ cat: c[a], src: c[b] }); }
              else if (c[b]) { if (on('add')) { edits.push({ cat: null, next: Model.shallow(c[b]) }); added++; } }
              else if (c[a] && on('del')) { edits.push({ cat: c[a], next: null }); deleted++; }
            });
            close();
            into = a; from = b;
            job('match', { pairs: pairs.map(function (p) { return { target: h.strip(p.cat), source: [h.strip(p.src)] }; }), mode: mode }, 'Syncing...').then(function (o) {
              var updated = 0;
              pairs.forEach(function (p, i) { if (o.cats[i]) { edits.push({ cat: p.cat, next: o.cats[i] }); updated++; } });
              if (!edits.length) { h.toast('Nothing to change'); return; }
              write(f, 'sync ' + edits.length + ' categories', edits, f.name + ': ' + updated + ' updated, ' + added + ' added, ' + deleted + ' deleted');
            }).catch(fail);
          }
        }
      ]
    });
  }


  /* ---- wiring ---- */

  table = new VList($('#cmp-table'), { rowHeight: 26, createRow: createTableRow, renderRow: renderTableRow });
  list = new VList($('#cmp-list'), { rowHeight: 24, createRow: createRow, renderRow: renderRow });
  $('#cmp-table').addEventListener('click', function (e) { var i = table.rowOf(e.target); if (i >= 0 && shown[i]) openRow(shown[i]); });
  $('#cmp-list').addEventListener('click', onRowClick);
  $('#cmp-mode').onchange = function () { mode = this.value; refresh(); };
  $('#cmp-only-diff').onchange = function () { onlyDiff = this.checked; renderTable(); };
  $('#cmp-nameq').oninput = function () { nameQ = this.value.trim(); renderTable(); };
  $('#cmp-sync').onclick = syncAll;
  var qt = null;
  $('#cmp-q').oninput = function () {
    var v = this.value;
    clearTimeout(qt);
    qt = setTimeout(function () { q = v; if (res) reView(); }, 120);
  };

  return { changed: changed, show: show, categories: categories, clearSel: clearSel };
}
