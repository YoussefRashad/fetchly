// Plan 2026-12-30, phase 1: what the text of the one Downloads field means.
import { describe, expect, it } from 'vitest';
import { readOmnibox } from '../../src/renderer/src/model/omnibox';
import { parsePaste } from '../../src/renderer/src/model/smartPaste';

const read = (text: string, names: string[] = []) => readOmnibox(text, value => names.includes(value));
const link = (url: string, host: string | null) => ({ kind: 'link', url, host });

describe('readOmnibox', () => {
  it.each(['', '   ', '\u200f \u200e', '\ufeff'])('reads %j as empty', text => {
    expect(read(text)).toEqual({ kind: 'empty' });
  });

  it.each([
    ['https://example.org/watch?v=1&list=2#t', 'https://example.org/watch?v=1&list=2#t', 'example.org'],
    ['  HTTP://Example.org/A  ', 'HTTP://Example.org/A', 'example.org'],
    ['https://example.org/a.\n', 'https://example.org/a.', 'example.org'],
    ['\u200fhttps://example.org/a\u200f', 'https://example.org/a', 'example.org'],
    ['https://web.example.org/save/https://example.net/a', 'https://web.example.org/save/https://example.net/a', 'web.example.org'],
    ['https:example.org/a', 'https:example.org/a', null],
  ])('uses one whole link as typed: %j', (text, url, host) => {
    expect(read(text)).toEqual(link(url, host));
  });

  it.each<[string, string]>([
    ['Watch this https://example.org/a, it is good', 'https://example.org/a'],
    ['(https://example.org/a)', 'https://example.org/a'],
    ['see https://example.org/Foo_(bar)).', 'https://example.org/Foo_(bar)'],
    ['"https://example.org/a"', 'https://example.org/a'],
    ['شاهد https://example.org/a؟', 'https://example.org/a'],
    ['شاهد https://example.org/a\u200f.', 'https://example.org/a'],
    ['Link:https://example.org/a', 'https://example.org/a'],
    ['[https://example.org/a](https://example.org/a)', 'https://example.org/a'],
    ['see `https://example.org/a` or *https://example.org/a*', 'https://example.org/a'],
    ['«https://example.org/a»', 'https://example.org/a'],
    ['x<https://example.org/a>y', 'https://example.org/a'],
    ['see HTTPS://example.org/a', 'HTTPS://example.org/a'],
    ['see [https://example.org/a]', 'https://example.org/a'],
    ['see {https://example.org/a}', 'https://example.org/a'],
    ['see https://example.org/a[1]{2}', 'https://example.org/a[1]{2}'],
    ['[a/b](https://example.org/a)', 'https://example.org/a'],
    ['[Video](https://example.org/a) and notes.pdf', 'https://example.org/a'],
    ['[a](https://example.org/a)b.zip', 'https://example.org/a'],
    ['_https://example.org/a_', 'https://example.org/a'],
    ['see ~~https://example.org/a~~ or ||https://example.org/a||.', 'https://example.org/a'],
    ['see https://example.org/a_', 'https://example.org/a_'],
    ['https://example.org. What?', 'https://example.org'],
    ['https://example.org. note: hi', 'https://example.org'],
    ['what?https://example.org/a', 'https://example.org/a'],
    ['24/7:https://example.org/a', 'https://example.org/a'],
    ['Source/mirror:https://example.org/a', 'https://example.org/a'],
    ['https://example.org. next', 'https://example.org'],
    ...[...'.,;:!?…’،؛؟'].map(end => [`see https://example.org/a${end} ok`, 'https://example.org/a'] satisfies [string, string]),
    ['https://example.org/a or https://example.org/a.', 'https://example.org/a'],
    // Inside brackets or quotes the end is certain, so nothing is taken off.
    ['[Download](https://example.org/file?value=ok!)', 'https://example.org/file?value=ok!'],
    ['[Download](https://example.org/file?value=ok! "title")', 'https://example.org/file?value=ok!'],
    ['see <https://example.org/file?value=ok!>', 'https://example.org/file?value=ok!'],
    ['شاهد (https://example.org/a) ثم notes.pdf', 'https://example.org/a'],
    ['See (https://example.org/a) and notes.pdf', 'https://example.org/a'],
    ['(see https://example.org/a) and notes.pdf', 'https://example.org/a'],
    ['[example.org/a](https://example.org/a)', 'https://example.org/a'],
    ['[example.org/F_(x)](https://example.org/F_(x))', 'https://example.org/F_(x)'],
    ["[Download](https://example.org/file?value=ok! 'title')", 'https://example.org/file?value=ok!'],
    ['[Download](https://example.org/file?value=ok! (title))', 'https://example.org/file?value=ok!'],
    ['شاهد ‘https://example.org/a’ ثم notes.pdf', 'https://example.org/a'],
    ['شاهد ‘https://example.org/a’، ثم notes.pdf', 'https://example.org/a'],
    ['see ‹https://example.org/a› and notes.pdf', 'https://example.org/a'],
    ['see „https://example.org/a“ and notes.pdf', 'https://example.org/a'],
    ['<a href=https://example.org/a.zip>Download</a>', 'https://example.org/a.zip'],
    ['<a href=https://example.org/a download=b.zip>Download</a>', 'https://example.org/a'],
    ['<img src=https://example.org/a.jpg>', 'https://example.org/a.jpg'],
    ['<img src=https://example.org/a alt=b.jpg>', 'https://example.org/a'],
    ['See "https://example.org" or email team@example.net', 'https://example.org'],
    ['See <https://example.org> or email team@example.net', 'https://example.org'],
    ['شاهد ‘https://example.org/file?value=ok!’ الآن', 'https://example.org/file?value=ok!'],
    ['‘https://example.org/it’s’', 'https://example.org/it’s'],
    ['<a href= https://example.org/a download=b.zip>Download</a>', 'https://example.org/a'],
    ['<a href = "https://example.org/a">Download</a>', 'https://example.org/a'],
    ["<a href='https://example.org/a!' download='b.zip'>Download</a>", 'https://example.org/a!'],
    ['<a href="https://example.org/a?id=42&amp;sig=abc">Download</a>', 'https://example.org/a?id=42&sig=abc'],
    ['<a href=https://example.org/a?id=42&amp;sig=abc>https://example.org/a?id=42&amp;sig=abc</a>', 'https://example.org/a?id=42&sig=abc'],
    ['<a href="https://example.org/a.', 'https://example.org/a'],
    ['see https://example.org/a?id=42&amp;sig=abc', 'https://example.org/a?id=42&amp;sig=abc'],
    ['See (https://example.org), or email team@example.net', 'https://example.org'],
  ])('finds the link inside %j', (text, url) => {
    expect(read(text)).toEqual(link(url, 'example.org'));
  });

  it.each([
    ['https://example.org/My File.zip', 'https://example.org/My File.zip', null],
    ['https://example.org/My File.zip?a=1, take a look', 'https://example.org/My File.zip?a=1', null],
    ['https://example.org/ملف الدرس.mp4 شوف ده', 'https://example.org/ملف الدرس.mp4', null],
    ['https://example.org/a.mp4 شوف ده', 'https://example.org/a.mp4', 'example.org'],
    ['https://example.org/a شوف ده', 'https://example.org/a', 'example.org'],
    ['https://example.org/a, watch this', 'https://example.org/a', 'example.org'],
    ['https://example.org great video', 'https://example.org', 'example.org'],
    ['https://example.org great video #music', 'https://example.org', 'example.org'],
    ['https://example.org #music', 'https://example.org', 'example.org'],
    ['https://example.org/My File.zip?sig=ab/cd+ef', 'https://example.org/My File.zip?sig=ab/cd+ef', null],
    // Known limit: a file name after a link reads as the rest of it. The label then shows no host.
    ['https://example.org/a notes.pdf', 'https://example.org/a notes.pdf', null],
    ['https://example.org/a b.zip and c d.pdf', 'https://example.org/a b.zip', null],
    ['https://example.org/a.zip then b.zip', 'https://example.org/a.zip', 'example.org'],
    ['https://example.org/watch?v=1 and read notes.pdf', 'https://example.org/watch?v=1', 'example.org'],
    ['see https://example.org/My File.zip', 'https://example.org/My File.zip', null],
    ['https://example.org/Movie [1080p](1).mp4', 'https://example.org/Movie [1080p](1).mp4', null],
    ['https://example.org/get?file=My File.zip', 'https://example.org/get?file=My', 'example.org'],
    ['شاهد (https://example.org/My File.zip)', 'https://example.org/My File.zip', null],
    ['(https://example.org/My File.zip?sig=abc!)', 'https://example.org/My File.zip?sig=abc!', null],
    ['[Download](https://example.org/My File.zip?sig=abc! "title")', 'https://example.org/My File.zip?sig=abc!', null],
    ['<a href="https://example.org/My File.zip?a=1&amp;b=2!">Download</a>', 'https://example.org/My File.zip?a=1&b=2!', null],
    ['(https://example.org/My File.zip and more)', 'https://example.org/My File.zip', null],
  ])('keeps a file name with spaces and drops the words after a link: %j', (text, url, host) => {
    expect(read(text)).toEqual(link(url, host));
  });

  it('never returns another address, whatever stands around the link', () => {
    const urls = ['https://example.org/a', 'https://example.org/a_b-c~', 'https://example.org/w?v=A1_&l=2#t', 'https://example.org/F_(x)',
      'https://example.org/My File.zip', 'https://example.org/ملف الدرس.mp4', 'http://example.org:8080/a/'];
    const wraps = [['', ''], ['(', ')'], ['[', ']'], ['"', '"'], ['«', '»'], ['‘', '’'], ['‹', '›'], ['<', '>'], ['`', '`'], ['*', '*'], ['**', '**'], ['_', '_'],
      ['||', '||'], ['_(', ')_'], ['_*', '*_'], ['[text](', ')'], ['_[text](', ')_'], ['~~[a [b]](', ')~~'], ['[text](', ')more'], ['[text](', ' "title")'], ['Link:', '']] as const;
    const before = ['', 'see ', 'شاهد ', 'note: ', 'a/b '];
    const after = ['', '.', ', ok', '؟ شكرا', ' now', '!'];
    for (const url of urls) for (const [open, close] of wraps) for (const front of before) for (const end of after) {
      const text = front + open + url + close + end;
      // Punctuation straight after a link that is typed alone stays, because it may be part of the link.
      const typed = !front && !open && !/\s/u.test(text) ? text : url;
      expect(read(text), text).toMatchObject({ kind: 'link', url: typed });
    }
  });

  it('gives both of two addresses or refuses the text, however they are joined', () => {
    const first = ['https://example.org/a', 'https://example.org/a.zip', 'https://example.org/v?x=1', 'https://example.org/F_(x)', 'https://example.org'];
    const second = ['https://example.net/b', 'https://example.net/b.zip', 'https://example.net/w?u[]=1', 'example.net/b.zip', 'www.example.net'];
    const wraps = [['', ''], ['(', ')'], ['[', ']'], ['{', '}'], ['"', '"'], ['<', '>'], ['`', '`'], ['*', '*'], ['_', '_'], ['[text](', ')'], ['[1.pdf](', ')'], ['Mirror:', '']] as const;
    const joins = [' ', ', ', ' or ', ' ثم ', ' (', ') ', ' - ', '. ', ' notes.pdf ', ''];
    for (const a of first) for (const b of second) for (const [open, close] of wraps) for (const [open2, close2] of wraps) for (const join of joins) {
      // With nothing between them, two bare addresses are one word.
      if (!join && !(close && open2)) continue;
      for (const text of [open + a + close + join + open2 + b + close2, open2 + b + close2 + join + open + a + close]) {
        const intent = read(text);
        // Two whole links with a space between them are never a reason to refuse.
        if (intent.kind === 'badLink' && !(b.startsWith('https:') && /\s/u.test(join))) continue;
        expect(intent.kind, text).toBe('links');
        const urls = intent.kind === 'links' ? intent.text.split('\n') : [];
        expect(urls.map(url => url.replace(/ .*/u, '')).sort(), text).toEqual([a, b].sort());
      }
    }
  });

  it('shows only the host in a label, and none when the link holds a login', () => {
    expect(read('https://www.youtube.com/watch?v=A1234567890')).toMatchObject({ host: 'www.youtube.com' });
    for (const url of ['https://name:pass@example.org/a', 'https://name@example.org/a', 'https://example.org\\@example.net/a']) {
      expect(read(url)).toEqual(link(url, null));
      expect(read('get ' + url)).toEqual(link(url, null));
    }
    // A look-alike name must not pass for the real one.
    expect(read('https://ex\u0430mple.org/a')).toMatchObject({ host: expect.stringMatching(/^xn--/u) });
  });

  it('joins several links on one line for Smart Paste, each link once', () => {
    const intent = read('https://example.org/a, https://example.net/b and https://example.org/a.');
    expect(intent).toEqual({ kind: 'links', text: 'https://example.org/a\nhttps://example.net/b' });
    const pasted = parsePaste(intent.kind === 'links' ? intent.text : '', { jobs: [], groups: [] });
    expect(pasted.ok && pasted.rows.map(row => row.status)).toEqual(['ready', 'ready']);
  });

  it.each([
    ['https://example.org/a.zip https://example.net/b.zip', ['https://example.org/a.zip', 'https://example.net/b.zip']],
    ['https://example.org/a.zip Mirror:https://example.net/b.zip', ['https://example.org/a.zip', 'https://example.net/b.zip']],
    ['https://example.org/a.zip «https://example.net/b.zip»', ['https://example.org/a.zip', 'https://example.net/b.zip']],
    ['«https://example.org/a»«https://example.net/b»', ['https://example.org/a', 'https://example.net/b']],
    ['https://example.org/My File.zip, https://example.net/b', ['https://example.org/My File.zip', 'https://example.net/b']],
    ['[a](https://example.org/a)[b](https://example.net/b)', ['https://example.org/a', 'https://example.net/b']],
    ['[a](https://example.org/a),[b c](https://example.net/b)', ['https://example.org/a', 'https://example.net/b']],
    ['|[a [x]](https://example.org/a)|[b [y]](https://example.net/F_(x))|', ['https://example.org/a', 'https://example.net/F_(x)']],
    ['[![Video](https://example.org/a.jpg)](https://example.net/b)', ['https://example.org/a.jpg', 'https://example.net/b']],
    ['[Lecture 1.pdf](https://example.org/1/view) [Lecture 2.pdf](https://example.org/2/view)', ['https://example.org/1/view', 'https://example.org/2/view']],
    ['[1.pdf](https://example.org/1/view), [2.pdf](https://example.org/2/view)', ['https://example.org/1/view', 'https://example.org/2/view']],
    ['[1.pdf](https://example.org/1/view)[2.pdf](https://example.org/2/view)', ['https://example.org/1/view', 'https://example.org/2/view']],
    ['https://example.org/view and [Lecture 2.pdf](https://example.net/b)', ['https://example.org/view', 'https://example.net/b']],
    ['[https://example.org/a](https://example.net/b)', ['https://example.org/a', 'https://example.net/b']],
    ['(https://example.org/a)(https://example.net/b)', ['https://example.org/a', 'https://example.net/b']],
    ['[https://example.org/a][https://example.net/b]', ['https://example.org/a', 'https://example.net/b']],
    ['(https://example.org/a and https://example.net/b)', ['https://example.org/a', 'https://example.net/b']],
  ])('never merges or cuts one of several links: %j', (text, urls) => {
    expect(read(text)).toEqual({ kind: 'links', text: urls.join('\n') });
  });

  it.each([
    'https://alice:12 34@example.org/a', 'https://alice 34@example.org/a', 'get https://alice:12"34@example.org/a',
    'https://u:p b.zip c@example.org/x', 'https://www. example.org/a', 'https:/example.org/a b',
    'https:/example.org/a see https://example.net/c', 'https://example.org/a https:/example.net/b',
    'https://example.org/a (https:/example.net/b)', 'https://example.org/a "https:/example.net/b"',
    'https://example.org/a Mirror:https:/example.net/b',
    'https://example.org/a Source/mirror:https:/example.net/b', 'https://example.org/a [b](https:/example.net/b)',
    'https://www.example. org', 'https://www.exam ple.org/a', 'https://www.example .org/a', 'https://www.example. org/a',
    'web.example.org/save/https://example.net/a ok', '(web.example.org/save/https://example.net/a)',
    '192.168.1.1:8080/p/https://example.net/a', 'https://example.org/a or https://alice:1 2@example.net/b',
    // A space cut the host, so the rest of it is another site.
    'https://files.example.co m/video', 'https://files.example.co m/video.zip', 'https://files.example.co m:80 x', 'https://files.example.co m?v=1',
    'https://files.example.co m /video', 'https://example.org. 5/10', 'https://files.example.co m/', 'https://files.example.co m/ ok',
    'https://files.example.co m#top', 'https://www.example \u200f.org/a',
    // Brackets that belong to a login do not end the link.
    '(https://alice:1) 2@example.org/a)', '<https://alice> 2@example.org', '(https://alice.b:1)2@example.org/a)',
    // An address that carries another link, with words around it.
    'see example.org/open?url[]=https://example.net/a', 'see example.org/open?u(x)=https://example.net/a', 'see server/save/https://example.net/a',
    'see https://example.org/open?u=https://example.net/a', 'see example.org/save/(https://example.net/a)',
    'see https://example.org/save/(https://example.net/a)', 'see https://example.org/a)(https://example.net/b)',
    // A second address that has no web scheme.
    'https://example.org/a.zip example.net/b.zip', 'example.net/b.zip https://example.org/a.zip', 'https://example.org/a or www.example.net',
    'https://example.org/a Mirror:example.net/b', 'https://example.org/a (example.net/b)', 'https://example.org/a ftp://example.net/b',
    'https://example.org/a.zip بديل:\u200fexample.net/b.zip', 'https://example.org/a.zip بديل\u200f:example.net/b.zip',
    'https://example.org/a.zip exam\u200eple.net/b.zip', '‘https://example.org/a’example.net/b',
    'https://example.org/a.zip \u200fexample.net/b.zip', '\u2067example.net/b.zip\u2069 https://example.org/a.zip',
    'see href=https://example.org/a)', '[example.net/F_(x)](https://example.org/F_(x))', '<a href=https://example.org/a>example.net/b</a>',
    'https://example.org/a magnet:?xt=urn:btih:1', '[example.net/b](https://example.org/a)',
  ])('refuses %j, which it cannot cut safely', text => {
    expect(read(text)).toEqual({ kind: 'badLink' });
  });

  it.each([
    'https://example.org/a\nnot a link\nhttps://example.org/b',
    'first note\r\nsecond note',
    '\n\n',
    'https://example.org/' + 'a'.repeat(65536) + '\n',
    'https://example.org/' + 'ي'.repeat(40000) + '\n',
  ])('gives a paste with line breaks to Smart Paste unchanged', text => {
    expect(read(text)).toEqual({ kind: 'links', text });
  });

  it.each([
    ['example.org', 'example.org'],
    ['www.example.org/watch?v=1', 'www.example.org'],
    ['Example.org:8080/a', 'example.org'],
    ['example.org/report.pdf', 'example.org'],
    ['web.example.org/save/https://example.net/a', 'web.example.org'],
    ['example.org/open?u=https://example.net/a&l=en', 'example.org'],
  ])('opens the bare address %s over https', (text, host) => {
    expect(read(text)).toEqual(link('https://' + text, host));
  });

  it('searches a bare address when a download has that name', () => {
    expect(read('example.org', ['example.org'])).toEqual({ kind: 'search', query: 'example.org' });
    expect(read('https://example.org', ['https://example.org'])).toMatchObject({ kind: 'link' });
  });

  it.each(['report.pdf', 'design-assets.ZIP', 'lecture.mp4', 'clip.ts', 'photo.heic', 'movie.torrent', 'name@example.org', 'example.org/a b', 'v1.2', 'a..org',
    'localhost', '192.168.1.1', 'example.org:999999', 'الدرس.الأول', 'note: one', 'data: a story', 'schedule', 'http'])(
    'keeps %j as a search, so nothing is sent', text => {
      expect(read(` ${text} `)).toEqual({ kind: 'search', query: text });
    });

  it.each(['ftp://example.org/a', 'magnet:?xt=urn:btih:1', 'file:///C:/a.mp4', 'javascript:alert(1)',
    'data:text/plain,hi', 'file:notes', 'mailto:name@example.org',
    'blob:https://example.org/1', 'https://', 'https://[invalid', 'http://%'])('refuses %s', text => {
    expect(read(text)).toEqual({ kind: 'badLink' });
  });

  // One slow input must fail by itself, so each has its own limit. A quadratic scan of these takes many seconds.
  it.each([
    ['https://example.org/' + ')'.repeat(200000) + ' https://example.net/'],
    ['x' + ' '.repeat(200000) + 'x'],
    ['a.'.repeat(100000)],
    ['https://example.org/' + ' a'.repeat(100000)],
    [' https://e.org/a'.repeat(20000)],
    ['https://' + 'a '.repeat(100000)],
    ['a.b/'.repeat(50000) + '(https://example.org/'],
    ['('.repeat(200000) + 'https://example.org/'],
    [')[a'.repeat(60000) + ' https://example.org/a'],
    ['](https://a.b/('.repeat(20000)],
    ['https://a.b' + ' c.zip'.repeat(33333)],
    ['https://a.%/x' + ' .7z'.repeat(50000)],
    ['_'.repeat(100000) + 'https://a.b/' + '_'.repeat(100000)],
    ['https://a' + '. '.repeat(100000)],
    ['(https://a.b/ '.repeat(15000)],
    ['‘https://a.b/ '.repeat(15000)],
    ['‘https://a.b/’'.repeat(15000)],
    ['<a href="https://a.b/'.repeat(15000)],
    ['(https://a.b/)'.repeat(15000)],
    ['a(https://a.b/'.repeat(15000)],
    ['https://a.b ' + 'c '.repeat(100000)],
    ['https://a.b/ ' + 'c.'.repeat(100000)],
    ['https://a.b/' + 'c'.repeat(100000) + ' d'.repeat(50000)],
    ['[a](https://a.b/ ' + "'".repeat(100000) + ')'],
    ['[a](https://a.b/' + ' ('.repeat(50000) + ')'.repeat(50000) + ')'],
    [' href=https://a.b/'.repeat(15000)],
    ['<a' + ' href=https://a.b/'.repeat(15000)],
    ['(https://' + 'a.'.repeat(100000) + ' @ )'],
    ['https://a.b' + '\ufeff'.repeat(100000) + 'x y'],
    ['https://a.b/ ' + '('.repeat(100000) + ')'.repeat(100000)],
  ])('reads long text in linear time: %#', text => {
    const start = performance.now();
    read(text);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
