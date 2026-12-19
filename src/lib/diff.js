var Diff = (function () {
  'use strict';

  function keySet(cat) {
    var s = new Set();
    for (var i = 0; i < cat.n; i++) s.add(Model.key(cat, i));
    return s;
  }

  function countCommon(a, b) {
    var c = 0;
    var small = a.size <= b.size ? a : b, big = small === a ? b : a;
    small.forEach(function (k) { if (big.has(k)) c++; });
    return c;
  }


  function indexCats(cats) {
    var map = new Map(), dups = new Map();
    for (var i = 0; i < cats.length; i++) {
      var k = cats[i].name.toUpperCase();
      if (map.has(k)) dups.set(k, (dups.get(k) || 1) + 1);
      else map.set(k, cats[i]);
    }
    return { map: map, dups: dups };
  }

  function fileDiff(A, B, mode) {
    var names = [], seen = new Set(), i;
    var ia = indexCats(A.cats), ib = indexCats(B.cats);
    for (i = 0; i < A.cats.length; i++) { var ka = A.cats[i].name.toUpperCase(); if (!seen.has(ka)) { seen.add(ka); names.push(ka); } }
    for (i = 0; i < B.cats.length; i++) { var kb = B.cats[i].name.toUpperCase(); if (!seen.has(kb)) { seen.add(kb); names.push(kb); } }
    names.sort();

    var rows = [];
    for (i = 0; i < names.length; i++) {
      var ca = ia.map.get(names[i]) || null, cb = ib.map.get(names[i]) || null;
      var row = {
        name: (ca || cb).name,
        a: ca, b: cb,
        na: ca ? ca.n : -1,
        nb: cb ? cb.n : -1,
        onlyA: 0, onlyB: 0, common: 0,
        dupA: ia.dups.get(names[i]) || 0,
        dupB: ib.dups.get(names[i]) || 0,
        reverseChanged: false,
        status: !ca ? 'added' : !cb ? 'removed' : 'same'
      };
      if (ca && cb) {
        var d = summarize(ca, cb, mode);
        row.onlyA = d.onlyA; row.onlyB = d.onlyB; row.common = d.common;
        row.reverseChanged = ca.kind === 'geoip' && !!ca.reverse !== !!cb.reverse;
        row.status = (d.onlyA || d.onlyB || row.reverseChanged) ? 'changed' : 'same';
        row.unit = d.unit;
      } else if (ca) row.onlyA = ca.n;
      else row.onlyB = cb.n;
      rows.push(row);
    }
    return rows;
  }

  function summarize(ca, cb, mode) {
    if (mode === 'coverage' && ca.kind === 'geoip') {
      var ra = Cidr.toRanges(ca.ips, ca.pfx, ca.fam, ca.n);
      var rb = Cidr.toRanges(cb.ips, cb.pfx, cb.fam, cb.n);
      var a4 = Cidr.subtract(ra.v4, rb.v4, 1), b4 = Cidr.subtract(rb.v4, ra.v4, 1);
      var a6 = Cidr.subtract(ra.v6, rb.v6, 1n), b6 = Cidr.subtract(rb.v6, ra.v6, 1n);
      var c4 = Cidr.intersect(ra.v4, rb.v4), c6 = Cidr.intersect(ra.v6, rb.v6);
      return {
        onlyA: Cidr.countCidrs(a4, 1) + Cidr.countCidrs(a6, 1n),
        onlyB: Cidr.countCidrs(b4, 1) + Cidr.countCidrs(b6, 1n),
        common: Cidr.countCidrs(c4, 1) + Cidr.countCidrs(c6, 1n),
        unit: 'blocks'
      };
    }
    var sa = keySet(ca), sb = keySet(cb), common = countCommon(sa, sb);
    return { onlyA: sa.size - common, onlyB: sb.size - common, common: common, unit: 'entries' };
  }


  function catDiff(ca, cb, mode) {
    var kind = (ca || cb).kind;
    var nameA = (ca || cb).name;
    if (!ca) return { onlyA: Model.emptyCat(kind, nameA), onlyB: Model.shallow(cb), common: 0, unit: 'entries', reverseChanged: false };
    if (!cb) return { onlyA: Model.shallow(ca), onlyB: Model.emptyCat(kind, nameA), common: 0, unit: 'entries', reverseChanged: false };
    var revChanged = kind === 'geoip' && !!ca.reverse !== !!cb.reverse;

    if (mode === 'coverage' && kind === 'geoip') {
      var ra = Cidr.toRanges(ca.ips, ca.pfx, ca.fam, ca.n);
      var rb = Cidr.toRanges(cb.ips, cb.pfx, cb.fam, cb.n);
      var A = Cidr.fromRanges(Cidr.subtract(ra.v4, rb.v4, 1), Cidr.subtract(ra.v6, rb.v6, 1n));
      var B = Cidr.fromRanges(Cidr.subtract(rb.v4, ra.v4, 1), Cidr.subtract(rb.v6, ra.v6, 1n));
      var C = Cidr.fromRanges(Cidr.intersect(ra.v4, rb.v4), Cidr.intersect(ra.v6, rb.v6));
      return {
        onlyA: packed(A, nameA), onlyB: packed(B, nameA), commonCat: packed(C, nameA),
        common: C.n, unit: 'blocks', reverseChanged: revChanged
      };
    }

    var sa = keySet(ca), sb = keySet(cb);
    var ia = [], ib = [], seenA = new Set(), seenB = new Set(), i, k, common = 0;
    for (i = 0; i < ca.n; i++) {
      k = Model.key(ca, i);
      if (seenA.has(k)) continue;
      seenA.add(k);
      if (sb.has(k)) common++; else ia.push(i);
    }
    for (i = 0; i < cb.n; i++) {
      k = Model.key(cb, i);
      if (seenB.has(k)) continue;
      seenB.add(k);
      if (!sa.has(k)) ib.push(i);
    }
    return { onlyA: Model.pick(ca, ia), onlyB: Model.pick(cb, ib), common: common, unit: 'entries', reverseChanged: revChanged };
  }

  function packed(p, name) {
    return { kind: 'geoip', name: name, n: p.n, ips: p.ips, pfx: p.pfx, fam: p.fam, reverse: false, raw: null, bad: 0 };
  }


  /* ---- N-way comparison ----
     A side is a list of categories read as one set. Every row carries a bitmask
     of the sides that hold it: bit s is set when side s has the entry. */

  var MAX_SIDES = 6;

  function complement(r) {
    return {
      v4: Cidr.subtract([0, Cidr.V4MAX], r.v4, 1),
      v6: Cidr.subtract([0n, Cidr.V6MAX], r.v6, 1n)
    };
  }

  /* The addresses a side matches. xray inverts each family on its own, so a
     reverse_match category is all of v4 and all of v6 minus its ranges. */
  function effective(cats) {
    var v4 = [], v6 = [], skipped = 0;
    function add(into, from) { for (var k = 0; k < from.length; k++) into.push(from[k]); }
    for (var i = 0; i < cats.length; i++) {
      var c = cats[i], r = Cidr.toRanges(c.ips, c.pfx, c.fam, c.n);
      skipped += r.invalid.length;
      if (c.reverse) r = complement(r);
      if (cats.length === 1) return { v4: r.v4, v6: r.v6, skipped: skipped };
      add(v4, r.v4); add(v6, r.v6);
    }
    return { v4: Cidr.sortMerge(v4, 1), v6: Cidr.sortMerge(v6, 1n), skipped: skipped };
  }

  /* Cuts the sides' ranges into segments over which the set of sides holding
     the address does not change. Each input must be sorted and merged. */
  function sweep(lists, one, emit) {
    var n = lists.length, at = new Array(n).fill(0), pos = null, s;
    for (;;) {
      var mask = 0, end = null, next = null;
      for (s = 0; s < n; s++) {
        var r = lists[s], k = at[s];
        if (pos !== null) while (k < r.length && r[k + 1] < pos) k += 2;
        at[s] = k;
        if (k >= r.length) continue;
        if (pos !== null && r[k] <= pos) {
          mask |= 1 << s;
          if (end === null || r[k + 1] < end) end = r[k + 1];
        } else if (next === null || r[k] < next) next = r[k];
      }
      if (!mask) {
        if (next === null) return;
        pos = next;
        continue;
      }
      if (next !== null && next <= end) end = next - one;
      emit(pos, end, mask);
      pos = end + one;
    }
  }

  function segments(sides) {
    var eff = sides.map(effective);
    var out = { v4: [], m4: [], v6: [], m6: [], skipped: 0 };
    eff.forEach(function (e) { out.skipped += e.skipped; });
    sweep(eff.map(function (e) { return e.v4; }), 1, function (s, e, m) { out.v4.push(s, e); out.m4.push(m); });
    sweep(eff.map(function (e) { return e.v6; }), 1n, function (s, e, m) { out.v6.push(s, e); out.m6.push(m); });
    return out;
  }

  function reverseOfSide(cats) {
    var seen = null;
    for (var i = 0; i < cats.length; i++) {
      if (cats[i].kind !== 'geoip') return false;
      var r = !!cats[i].reverse;
      if (seen !== null && seen !== r) throw new Error('a side mixes reverse-match and normal categories — compare it as IP coverage');
      seen = r;
    }
    return !!seen;
  }

  /* Entry-level partition: one row per distinct entry, except that a rule whose
     @attributes differ between sides is one "changed" row, not several. */
  function entries(sides) {
    var byKey = new Map(), cats = [], src = [], mask = [], hasAttr = false, s, c, i, r;
    for (s = 0; s < sides.length; s++) {
      for (c = 0; c < sides[s].length; c++) {
        var cat = sides[s][c];
        if (cat.attrs) hasAttr = true;
        for (i = 0; i < cat.n; i++) {
          var k = Model.key(cat, i), at = byKey.get(k);
          if (at === undefined) { byKey.set(k, mask.length); cats.push(cat); src.push(i); mask.push(1 << s); }
          else mask[at] |= 1 << s;
        }
      }
    }
    var variants = null;
    if (hasAttr) {
      var byRule = new Map();
      for (r = 0; r < mask.length; r++) {
        var rule = cats[r].type[src[r]] + '\u0000' + cats[r].val[src[r]], g = byRule.get(rule);
        if (g === undefined) byRule.set(rule, r);
        else if (typeof g === 'number') byRule.set(rule, [g, r]);
        else g.push(r);
      }
      byRule.forEach(function (g) {
        if (typeof g === 'number') return;
        var all = 0, same = true, j;
        for (j = 0; j < g.length; j++) all |= mask[g[j]];
        for (j = 0; j < g.length; j++) if (mask[g[j]] !== all) same = false;
        if (same) return;
        var per = sides.map(function (_, sd) {
          if (!(all & (1 << sd))) return null;
          return g.filter(function (x) { return mask[x] & (1 << sd); })
            .map(function (x) { return (cats[x].attrs && cats[x].attrs[src[x]]) || null; });
        });
        (variants || (variants = new Map())).set(g[0], per);
        mask[g[0]] = all;
        for (j = 1; j < g.length; j++) mask[g[j]] = 0;
      });
    }
    return { cats: cats, src: src, mask: mask, variants: variants };
  }

  function tally(count) {
    var t = { n: new Array(count).fill(0), only: new Array(count).fill(0), shared: 0, changed: 0, total: 0 };
    t.full = (1 << count) - 1;
    t.add = function (m, changed, by) {
      t.total += by;
      for (var s = 0; s < count; s++) {
        if (m & (1 << s)) t.n[s] += by;
        if (m === (1 << s)) t.only[s] += by;
      }
      if (changed) t.changed += by;
      else if (m === t.full) t.shared += by;
    };
    return t;
  }

  function counts(t) {
    return { n: t.n, only: t.only, shared: t.shared, changed: t.changed, total: t.total, differ: t.total - t.shared };
  }

  function checkSides(sides) {
    if (sides.length < 2 || sides.length > MAX_SIDES) throw new Error('compare takes 2 to ' + MAX_SIDES + ' sides');
    var kind = null;
    sides.forEach(function (cats) {
      cats.forEach(function (c) {
        if (kind && c.kind !== kind) throw new Error('cannot compare geoip with geosite');
        kind = c.kind;
      });
    });
    return kind;
  }

  function coverageMode(kind, mode) { return kind === 'geoip' && mode === 'coverage'; }

  function reverseDiffers(sides) {
    var seen = null, differ = false;
    sides.forEach(function (cats) {
      if (!cats.length) return;
      var r = reverseOfSide(cats);
      if (seen !== null && seen !== r) differ = true;
      seen = r;
    });
    return differ;
  }

  /* Counts only - what the per-category table needs, without building rows. */
  function summary(sides, mode) {
    var kind = checkSides(sides), t = tally(sides.length), i, out;
    if (coverageMode(kind, mode)) {
      var seg = segments(sides);
      for (i = 0; i < seg.m4.length; i++) t.add(seg.m4[i], false, Cidr.countCidrs([seg.v4[i * 2], seg.v4[i * 2 + 1]], 1));
      for (i = 0; i < seg.m6.length; i++) t.add(seg.m6[i], false, Cidr.countCidrs([seg.v6[i * 2], seg.v6[i * 2 + 1]], 1n));
      out = counts(t);
      out.reverseDiffers = false;
      return out;
    }
    var rev = reverseDiffers(sides), e = entries(sides);
    for (i = 0; i < e.mask.length; i++) if (e.mask[i]) t.add(e.mask[i], !!(e.variants && e.variants.has(i)), 1);
    out = counts(t);
    out.reverseDiffers = rev;
    return out;
  }

  function compare(sides, mode) {
    var kind = checkSides(sides), t = tally(sides.length), i, k, out;
    if (!kind) throw new Error('nothing to compare');
    if (coverageMode(kind, mode)) {
      var seg = segments(sides), p = Cidr.fromRanges(seg.v4, seg.v6), m = new Uint8Array(p.n), o = 0;
      for (i = 0; i < seg.m4.length; i++) {
        k = Cidr.countCidrs([seg.v4[i * 2], seg.v4[i * 2 + 1]], 1);
        m.fill(seg.m4[i], o, o + k); o += k; t.add(seg.m4[i], false, k);
      }
      for (i = 0; i < seg.m6.length; i++) {
        k = Cidr.countCidrs([seg.v6[i * 2], seg.v6[i * 2 + 1]], 1n);
        m.fill(seg.m6[i], o, o + k); o += k; t.add(seg.m6[i], false, k);
      }
      out = counts(t);
      out.cat = packed(p, 'ROWS'); out.mask = m; out.variants = null;
      out.skipped = seg.skipped; out.reverseDiffers = false; out.unit = 'blocks';
      return out;
    }
    var rev = reverseDiffers(sides), e = entries(sides), variants = null, keep = [];
    for (i = 0; i < e.mask.length; i++) {
      if (!e.mask[i]) continue;
      var v = e.variants && e.variants.get(i);
      if (v) (variants || (variants = new Map())).set(keep.length, v);
      keep.push(i);
      t.add(e.mask[i], !!v, 1);
    }
    out = counts(t);
    out.cat = gather(kind, e, keep);
    out.mask = Uint8Array.from(keep, function (r) { return e.mask[r]; });
    out.variants = variants;
    out.skipped = 0; out.reverseDiffers = rev; out.unit = 'entries';
    return out;
  }

  function gather(kind, e, keep) {
    var n = keep.length, i, r, c, s;
    if (kind === 'geoip') {
      var out = { kind: kind, name: 'ROWS', n: n, ips: new Uint8Array(n * 16), pfx: new Uint8Array(n), fam: new Uint8Array(n), reverse: false, raw: null, bad: 0 };
      for (i = 0; i < n; i++) {
        r = keep[i]; c = e.cats[r]; s = e.src[r];
        out.ips.set(c.ips.subarray(s * 16, s * 16 + 16), i * 16);
        out.pfx[i] = c.pfx[s]; out.fam[i] = c.fam[s];
        if (c.raw && c.raw.has(s)) (out.raw || (out.raw = new Map())).set(i, c.raw.get(s));
        if (!Cidr.validAt(out.pfx, out.fam, i)) out.bad++;
      }
      return out;
    }
    var type = new Uint8Array(n), val = new Array(n), attrs = null;
    for (i = 0; i < n; i++) {
      r = keep[i]; c = e.cats[r]; s = e.src[r];
      type[i] = c.type[s]; val[i] = c.val[s];
      if (c.attrs && c.attrs[s]) (attrs || (attrs = new Array(n).fill(null)))[i] = c.attrs[s];
    }
    return { kind: kind, name: 'ROWS', n: n, type: type, val: val, attrs: attrs };
  }

  /* The entries behind `rows` of a compare() result, as side `s` spells them:
     a changed row expands to that side's own @attribute variants. */
  function take(res, rows, s) {
    if (!res.variants) return Model.pick(res.cat, rows);
    var idx = [], at = [];
    rows.forEach(function (r) {
      var v = res.variants.get(r);
      if (!v) { idx.push(r); at.push(res.cat.attrs ? res.cat.attrs[r] : null); return; }
      (v[s] || []).forEach(function (a) { idx.push(r); at.push(a); });
    });
    var out = Model.pick(res.cat, idx);
    out.attrs = at.some(Boolean) ? at : null;
    return out;
  }

  function fromEffective(target, v4, v6) {
    var r = { v4: v4, v6: v6 };
    if (target.reverse) r = complement(r);
    var out = packed(Cidr.fromRanges(r.v4, r.v6), target.name);
    out.reverse = !!target.reverse;
    var bad = Cidr.toRanges(target.ips, target.pfx, target.fam, target.n).invalid;
    if (bad.length) {
      out = Model.concat([out, Model.pick(target, bad)], target.name, 'geoip');
      out.reverse = !!target.reverse;
      delete out.reverseClash;
    }
    return out;
  }

  /* Takes `del` out of a category, then puts `add` in. In coverage mode both are
     addresses the category should stop / start matching, whatever its reverse flag. */
  function patch(target, del, add, mode) {
    if (coverageMode(target.kind, mode)) {
      var e = effective([target]), v4 = e.v4, v6 = e.v6;
      if (del && del.n) {
        var d = effective([del]);
        v4 = Cidr.subtract(v4, d.v4, 1); v6 = Cidr.subtract(v6, d.v6, 1n);
      }
      if (add && add.n) {
        var a = effective([add]);
        v4 = Cidr.sortMerge(v4.concat(a.v4), 1); v6 = Cidr.sortMerge(v6.concat(a.v6), 1n);
      }
      return fromEffective(target, v4, v6);
    }
    var out = target;
    if (del && del.n) {
      var kill = keySet(del), keep = [];
      for (var i = 0; i < out.n; i++) if (!kill.has(Model.key(out, i))) keep.push(i);
      out = Model.pick(out, keep);
    }
    return add && add.n ? Model.dedupe(Model.append(out, add)) : out;
  }

  function sameList(a, b) {
    if (a.length !== b.length) return false;
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
    return true;
  }

  /* `target` rewritten to hold what `source` (a side) holds. */
  function match(target, source, mode) {
    if (coverageMode(target.kind, mode)) {
      var e = effective(source), own = effective([target]);
      if (sameList(e.v4, own.v4) && sameList(e.v6, own.v6)) return target;
      return fromEffective(target, e.v4, e.v6);
    }
    var rev = reverseOfSide(source), res = compare([[target], source], mode), del = [], add = [];
    for (var r = 0; r < res.mask.length; r++) {
      var ch = !!(res.variants && res.variants.has(r));
      if (ch || res.mask[r] === 1) del.push(r);
      if (ch || res.mask[r] === 2) add.push(r);
    }
    if (!del.length && !add.length && (target.kind !== 'geoip' || !!target.reverse === rev)) return target;
    var out = Model.shallow(patch(target, take(res, del, 0), take(res, add, 1), mode));
    if (out.kind === 'geoip') out.reverse = rev;
    return out;
  }

  /* Categories of a file by the name they are compared under. `alias` maps an
     upper-case category name to the name it should pair with instead. */
  function nameIndex(cats, alias) {
    var map = new Map(), dups = new Map(), i, k;
    if (alias) {
      for (i = 0; i < cats.length; i++) {
        k = alias[cats[i].name.toUpperCase()];
        if (k && !map.has(k)) map.set(k, cats[i]);
      }
    }
    for (i = 0; i < cats.length; i++) {
      k = cats[i].name.toUpperCase();
      if (alias && alias[k]) continue;
      if (map.has(k)) dups.set(k, (dups.get(k) || 1) + 1);
      else map.set(k, cats[i]);
    }
    return { map: map, dups: dups };
  }

  /* One row per category name across whole files. */
  function table(files, mode) {
    var ix = files.map(function (f) { return nameIndex(f.cats, f.alias); });
    var names = new Set();
    ix.forEach(function (x) { x.map.forEach(function (_, k) { names.add(k); }); });
    return Array.from(names).sort().map(function (key) {
      var found = ix.map(function (x) { return x.map.get(key) || null; });
      var row = summary(found.map(function (c) { return c ? [c] : []; }), mode);
      row.key = key;
      row.names = found.map(function (c) { return c ? c.name : null; });
      row.size = found.map(function (c) { return c ? c.n : -1; });
      row.dup = ix.some(function (x) { return x.dups.has(key); });
      row.missing = found.some(function (c) { return !c; });
      row.same = !row.missing && !row.differ && !row.reverseDiffers;
      return row;
    });
  }

  return {
    fileDiff: fileDiff, catDiff: catDiff, summarize: summarize, keySet: keySet,
    MAX_SIDES: MAX_SIDES, compare: compare, summary: summary, table: table, nameIndex: nameIndex,
    take: take, patch: patch, match: match, effective: effective
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = Diff;
