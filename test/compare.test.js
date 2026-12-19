require('./_load.js');
let fails = 0, checks = 0;
const ok = (c, m) => { checks++; if (!c) { console.log('FAIL: ' + m); fails++; } };
const sec = (s) => console.log('== ' + s);

const mk = (kind, name, list, extra) => Object.assign(Model.withName(
  Object.assign(TextFmt.parse(kind, list.join('\n')), { reverse: false }), name), extra || {});
const site = (name, ...l) => mk('geosite', name, l);
const ip = (name, ...l) => mk('geoip', name, l);
const rev = (name, ...l) => mk('geoip', name, l, { reverse: true });
const lines = (c) => Array.from({ length: c.n }, (_, i) => TextFmt.line(c, i));
const rows = (r) => lines(r.cat).map((l, i) => l + '#' + r.mask[i]);
const throws = (fn, re, m) => { let e = null; try { fn(); } catch (x) { e = x; } ok(e && re.test(e.message), m + (e ? ' (' + e.message + ')' : ' (did not throw)')); };


sec('entry comparison');
const G = site('GOOGLE', 'domain:google.com', 'full:a.com @ads', 'domain:x.com @cn');
const Y = site('YOUTUBE', 'domain:google.com', 'domain:x.com', 'keyword:tube');
let r = Diff.compare([[G], [Y]], 'exact');
ok(r.shared === 1 && r.changed === 1 && r.only.join() === '1,1', 'two differently named categories: shared, changed and one-sided rows');
ok(r.cat.n === 4 && r.differ === 3, 'a rule whose attributes differ is one row');
const ch = rows(r).findIndex((x) => x.startsWith('domain:x.com'));
ok(r.mask[ch] === 3 && r.variants.get(ch)[0][0][0].k === 'cn' && r.variants.get(ch)[1][0] === null, 'and it knows how each side spells it');

r = Diff.compare([[G, Y], [site('Z', 'keyword:tube', 'domain:new.org')]], 'exact');
ok(r.n.join() === '5,2' && r.shared === 1, 'a side of several categories is their union');

r = Diff.compare([[ip('A', '1.0.0.0/24', '2.0.0.0/24')], [ip('B', '1.0.0.7/24')], [ip('C', '2.0.0.0/24', '3.0.0.0/24')]], 'exact');
ok(rows(r).join() === '1.0.0.0/24#3,2.0.0.0/24#5,3.0.0.0/24#4', 'three sides: each row says which hold it');
ok(Diff.compare([[], [Y]], 'exact').only[1] === 3, 'a missing side is an empty one');
const both = site('S', 'domain:x.com', 'domain:x.com @cn');
ok(Diff.compare([[both], [both]], 'exact').changed === 0, 'the same rule with and without attributes on both sides is not a change');
r = Diff.compare([[G], [Y], [site('T', 'full:a.com @ads')]], 'exact');
ok(r.changed === 1 && r.mask[rows(r).findIndex((x) => x.startsWith('full:a.com'))] === 5, 'a rule absent from one side is missing there, not changed');
throws(() => Diff.compare([[G], [ip('A', '1.1.1.1')]], 'exact'), /geoip with geosite/, 'mixed kinds are refused');
throws(() => Diff.compare([[ip('A', '1.1.1.1'), rev('R', '1.1.1.1')], [ip('B', '1.1.1.1')]], 'exact'), /coverage/, 'a reverse/normal union has no entry form');


sec('coverage comparison');
r = Diff.compare([[ip('A', '10.0.0.0/8')], [ip('B', '10.0.0.0/9', '10.128.0.0/9')]], 'coverage');
ok(r.differ === 0 && r.cat.n === 1, 'the same space written differently is equal');
r = Diff.compare([[ip('A', '10.0.0.0/23', '2001:db8::/32')], [ip('B', '10.0.1.0/24', '10.0.2.0/24')]], 'coverage');
ok(rows(r).join() === '10.0.0.0/24#1,10.0.1.0/24#3,10.0.2.0/24#2,2001:db8::/32#1', 'segments are split where the sides differ');
r = Diff.compare([[rev('R', '10.0.0.0/8')], [ip('B', '0.0.0.0/0', '::/0')]], 'coverage');
ok(r.only[0] === 0 && r.only[1] === 1 && lines(r.cat)[Array.from(r.mask).indexOf(2)] === '10.0.0.0/8',
  'reverse_match counts as everything but its ranges');
ok(Diff.compare([[rev('R', '10.0.0.0/8')], [ip('B', '10.0.0.0/8')]], 'exact').reverseDiffers, 'entry mode flags it instead');

/* every partition against a bitmap of 10.0.0.0/22, v4 and v6 alike */
let seed = 7;
const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
for (let round = 0; round < 60; round++) {
  const v6 = round % 2 === 1, count = 2 + rnd(4);
  const sides = Array.from({ length: count }, (_, s) => Array.from({ length: 1 + rnd(2) }, () => {
    const l = Array.from({ length: rnd(9) }, () => {
      const p = 22 + rnd(11), a = rnd(1024);
      return v6 ? '2001:db8::' + a.toString(16) + '/' + (p + 96) : '10.0.' + (a >> 8) + '.' + (a & 255) + '/' + p;
    });
    return mk('geoip', 'S' + s, l, { reverse: rnd(4) === 0 });
  }));
  const bits = (cats) => {
    const out = new Uint8Array(1024);
    for (const c of cats) {
      const hit = new Uint8Array(1024);
      for (let i = 0; i < c.n; i++) {
        const e = Cidr.entryRange(c.ips, c.pfx, c.fam, i), base = v6 ? (0x20010db8n << 96n) : 167772160;
        for (let k = Number(e.s - base); k <= Number(e.e - base); k++) if (k >= 0 && k < 1024) hit[k] = 1;
      }
      for (let k = 0; k < 1024; k++) if (!!hit[k] !== !!c.reverse) out[k] = 1;
    }
    return out;
  };
  const want = sides.map(bits), res = Diff.compare(sides, 'coverage');
  let good = true;
  const got = new Uint8Array(1024);
  for (let i = 0; i < res.cat.n; i++) {
    const e = Cidr.entryRange(res.cat.ips, res.cat.pfx, res.cat.fam, i);
    if (e.fam !== (v6 ? 6 : 4)) continue;
    const base = v6 ? (0x20010db8n << 96n) : 167772160;
    for (let k = 0; k < 1024; k++) { const a = v6 ? base + BigInt(k) : base + k; if (a >= e.s && a <= e.e) { if (got[k]) good = false; got[k] = res.mask[i]; } }
  }
  for (let k = 0; k < 1024; k++) { let m = 0; want.forEach((w, s) => { if (w[k]) m |= 1 << s; }); if (m !== got[k]) good = false; }
  ok(good, 'coverage partition matches the bitmap, round ' + round);
  const sum = Diff.summary(sides, 'coverage');
  ok(sum.total === res.total && sum.only.join() === res.only.join() && sum.shared === res.shared, 'summary agrees with compare, round ' + round);
  const t = sides[0][0], m = Diff.match(t, sides[1], 'coverage');
  ok(Diff.compare([[m], sides[1]], 'coverage').differ === 0 && !!m.reverse === !!t.reverse, 'match leaves nothing different, round ' + round);
}


sec('writing rows back');
r = Diff.compare([[G], [Y]], 'exact');
let m = Diff.match(G, [Y], 'exact');
ok(m.name === 'GOOGLE' && Diff.compare([[m], [Y]], 'exact').differ === 0, 'match takes over additions, removals and attributes');
ok(lines(Diff.patch(G, Diff.take(r, [ch], 0), Diff.take(r, [ch], 1), 'exact')).join() === 'domain:google.com,full:a.com @ads,domain:x.com',
  'copying one changed row replaces just that rule');
m = Diff.match(Model.emptyCat('geoip', 'N'), [rev('R', '1.0.0.0/8')], 'exact');
ok(m.reverse === true && m.n === 1, 'entry-mode match copies the reverse flag');
m = Diff.patch(rev('R', '10.0.0.0/8'), null, ip('X', '10.1.0.0/16'), 'coverage');
ok(m.reverse && !Diff.compare([[m], [ip('X', '10.1.0.0/16')]], 'coverage').only[1], 'adding addresses to a reversed category removes them from its exclusions');


ok(Diff.match(G, [site('H', ...lines(G).reverse())], 'exact') === G && (() => { const a = ip('A', '1.0.0.0/25', '1.0.0.128/25'); return Diff.match(a, [ip('B', '1.0.0.0/24')], 'coverage') === a; })(),
  'a category that already matches is returned untouched');


sec('category table');
let t = Diff.table([{ cats: [site('CN', 'a.cn'), site('GOOGLE', 'g.com')] }, { cats: [site('GEO-CN', 'a.cn'), site('google', 'g.com')], alias: null }], 'exact');
ok(t.map((x) => x.key + ':' + (x.missing ? 'missing' : x.same ? 'same' : 'diff')).join() === 'CN:missing,GEO-CN:missing,GOOGLE:same', 'names pair case-insensitively');
t = Diff.table([{ cats: [site('CN', 'a.cn')] }, { cats: [site('GEO-CN', 'a.cn')], alias: { 'GEO-CN': 'CN' } }], 'exact');
ok(t.length === 1 && t[0].same && t[0].names.join() === 'CN,GEO-CN', 'an alias pairs two names');


sec('subtract: geosite');
const big = site('BIG', 'domain:google.com', 'domain:youtube.com', 'full:www.youtube.com', 'keyword:goog', 'regexp:^mail\\.', 'full:z.com @ads', 'domain:EXAMPLE.com');
let s = Model.subtract(big, site('B', 'full:mail.google.com', 'domain:youtube.com', 'full:z.com', 'domain:example.com'), {});
ok(lines(s.cat).join() === 'domain:google.com,full:www.youtube.com,keyword:goog,regexp:^mail\\.,domain:EXAMPLE.com', 'only the same type and value goes; attributes do not matter, case does');
ok(s.removed === 2 && s.covered === 1, 'a narrower rule left behind is counted');
ok(s.partial === 3 && s.samples[0].rule === 'domain:google.com' && s.samples[0].hit === 'full:mail.google.com', 'kept rules that still match an excluded host are reported');
s = Model.subtract(big, site('B', 'domain:youtube.com'), { covered: true });
ok(s.removed === 2 && s.covered === 0 && s.partial === 0, 'covered: also drops rules under an excluded domain:');
s = Model.subtract(site('A', 'domain:ads.x.com', 'keyword:loads', 'keyword:ad', 'regexp:ads'), site('B', 'keyword:ads'), { covered: true });
ok(lines(s.cat).join() === 'keyword:ad,regexp:ads', 'a keyword covers rules containing it, never a regexp or a broader keyword');
ok(Model.subtract(site('A', 'domain:notgoogle.com'), site('B', 'domain:google.com'), { covered: true }).removed === 0, 'a suffix must end at a label');

sec('subtract: geoip');
s = Model.subtract(ip('A', '1.0.0.0/24', '1.0.1.0/24', '10.0.0.0/8', '2001:db8::/32'), ip('B', '10.0.0.0/9', '2001:db8::/33'), {});
ok(lines(s.cat).join() === '1.0.0.0/24,1.0.1.0/24,10.128.0.0/9,2001:db8:8000::/33' && s.removed === 2, 'blocks are split in place and untouched ones keep their form');
throws(() => Model.subtract(ip('A', '1.1.1.1'), rev('R', '1.0.0.0/8')), /reverse-match/, 'reverse-match is refused');
for (let k = 0; k < 40; k++) {
  const gen = () => ip('A', ...Array.from({ length: 1 + rnd(12) }, () => '10.0.' + rnd(4) + '.' + rnd(256) + '/' + (22 + rnd(11))));
  const a = gen(), b = gen(), d = Model.subtract(a, b).cat, e = Diff.effective([d]).v4;
  const w = Cidr.subtract(Diff.effective([a]).v4, Diff.effective([b]).v4, 1);
  ok(JSON.stringify(e) === JSON.stringify(w), 'subtraction is exact, round ' + k);
}


sec('exclude: in text');
const ADS = site('ADS', 'domain:a.com @cn', 'domain:b.com', 'domain:c.com @cn @x');
const by = (name, verb) => ({ ADS, GOOGLE: G }[name.toUpperCase()] || (name === 'why' ? verb + ' refused' : null));
let p = TextFmt.parse('geosite', 'exclude:ads\na.com\nb.com\nkeep.com', by);
ok(lines(p).join() === 'domain:keep.com' && p.excluded[0].n === 2 && p.excluded[0].line === 1, 'removes from the whole text, wherever the line stands');
p = TextFmt.parse('geosite', 'a.com\nb.com\nc.com\nexclude:ads @cn @-x', by);
ok(lines(p).join() === 'domain:b.com,domain:c.com', 'takes the same @attribute filters as include:');
p = TextFmt.parse('geosite', 'include:ads\nfull:q.b.com\nexclude:ads', by);
ok(lines(p).join() === 'full:q.b.com' && p.excluded[0].covered === 1, 'reports rules the excluded category covers');
ok(TextFmt.parse('geosite', 'include:ads\nfull:q.b.com\nexclude:ads', by, { covered: true }).n === 0, 'and drops them when asked to');
p = TextFmt.parse('geosite', 'a.com\nexclude:nope\nexclude:why\nexclude:', by);
ok(p.n === 1 && p.errors.map((x) => x.msg).join('|') === 'no category "nope" to exclude|exclude refused|exclude: names no category', 'bad references are line errors');
p = TextFmt.parse('geoip', '10.0.0.0/8\nexclude:lan', (n) => ip('LAN', '10.0.0.0/9'));
ok(lines(p).join() === '10.128.0.0/9' && p.excluded[0].n === 1, 'geoip splits blocks');
p = TextFmt.parse('geoip', '10.0.0.0/8\nexclude:r', () => rev('R', '10.0.0.0/9'));
ok(p.n === 1 && /excluding them would invert/.test(p.errors[0].msg), 'a reverse-match category cannot be excluded');
ok(TextFmt.sniffText('exclude:a\n1.0.0.0/24') === 'geoip', 'exclude: lines say nothing about the kind');


sec('worker round trip');
for (const [job, payload] of [
  ['table', { files: [{ cats: [G] }, { cats: [Y], alias: { YOUTUBE: 'GOOGLE' } }], mode: 'exact' }],
  ['compare', { sides: [[G], [Y]], mode: 'exact' }],
  ['patch', { cat: G, del: null, add: Y, mode: 'exact' }],
  ['match', { pairs: [{ target: G, source: [Y] }], mode: 'exact' }],
  ['subtract', { cat: G, rem: [Y], opts: {} }]
]) {
  try { structuredClone(Jobs.run(job, structuredClone(payload))); } catch (e) { ok(false, job + ': ' + e.message); }
}

console.log(fails ? 'compare: ' + fails + ' of ' + checks + ' FAILED' : 'compare: all ' + checks + ' checks passed');
process.exit(fails ? 1 : 0);
