import { safeHost } from './smartPaste';

/** What the text of the one field asks for. */
export type Intent =
  | { kind: 'empty' }
  /** `url` is the one value to label, block, check and add. `host` is all a label may show, null for none. */
  | { kind: 'link'; url: string; host: string | null }
  /** Text for Smart Paste, one link on each line. */
  | { kind: 'links'; text: string }
  /** A link that Fetchly cannot open: another scheme, or a web link with no usable address. */
  | { kind: 'badLink' }
  | { kind: 'search'; query: string };

const pasteLimit = 65536;
const invisible = /[\s\p{Cf}]/u;
const webScheme = /^https?:/iu;
const otherScheme = /^(?:[a-z][a-z\d+.-]*:\/\/|(?:blob|data|file|javascript|magnet|mailto):)/iu;
const siteAddress = /^(?:[a-z\d-]+\.)+[a-z]{2,}(?::\d{1,5})?([/?#].*)?$/iu;
const fileEndings = new Set(['3gp', '7z', 'aac', 'aiff', 'apk', 'ass', 'avi', 'bin', 'bmp', 'csv', 'deb',
  'dmg', 'doc', 'docx', 'epub', 'exe', 'flac', 'flv', 'gif', 'gz', 'heic', 'iso', 'jar', 'jpeg', 'jpg', 'json',
  'm2ts', 'm4a', 'm4b', 'm4v', 'mkv', 'mov', 'mp3', 'mp4', 'mpeg', 'mpg', 'msi', 'mts', 'odt', 'oga', 'ogg',
  'ogv', 'opus', 'pdf', 'png', 'ppt', 'pptx', 'psd', 'rar', 'rpm', 'rtf', 'srt', 'svg', 'tar', 'tgz',
  'torrent', 'ts', 'txt', 'txz', 'vtt', 'wav', 'weba', 'webm', 'webp', 'wma', 'wmv', 'xls', 'xlsx', 'xz',
  'zip', 'zst']);
const isFileName = (text: string) => fileEndings.has(/\.([a-z\d]+)$/iu.exec(text)?.[1]?.toLowerCase() ?? '');

/** Drop spaces and direction marks from both ends. Messaging apps add the marks around links in Arabic text. */
function trimEdges(text: string): string {
  let start = 0;
  let end = text.length;
  while (start < end && invisible.test(text.charAt(start))) start++;
  while (end > start && invisible.test(text.charAt(end - 1))) end--;
  return text.slice(start, end);
}

const openers = new Map([[')', '('], [']', '['], ['}', '{']]);

/**
 * Drop the punctuation that closes a sentence, but keep a bracket that the link itself opened. A link may really end in
 * one of `_~|`, so these go only when they are among the marks that stood before it, as in _https://…_
 */
function withoutClosing(link: string, marks = ''): string {
  const counts = new Map<string, number>();
  for (const char of link) counts.set(char, (counts.get(char) ?? 0) + 1);
  let end = link.length;
  for (; end > 0; end--) {
    const last = link.charAt(end - 1);
    const opener = openers.get(last);
    const closers = counts.get(last) ?? 0;
    if (opener ? closers <= (counts.get(opener) ?? 0) : !marks.includes(last) && !/[.,;:!?'’…،؛؟`*\p{Cf}]/u.test(last)) break;
    counts.set(last, closers - 1);
  }
  return link.slice(0, end);
}

// These end a link wherever they stand.
const breaks = /[\s<>"“”„«»‹›`]/u;
const carriesAddress = /[.:][^.:/?#]+[/?#]|[/=&]$/u;

/** The position of the closing mark for each opening bracket and each ‘ that has one. The ’ of "it’s" closes nothing. */
function bracketPairs(text: string): Map<number, number> {
  const open = new Map<string, number[]>([['(', []], ['[', []], ['{', []]]);
  const pairs = new Map<number, number>();
  let quote = -1;
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (char === '‘') quote = i;
    else if (char === '’' && quote >= 0 && !/[\p{L}\p{N}]/u.test(text.charAt(i + 1))) {
      pairs.set(quote, i);
      quote = -1;
    }
    open.get(char)?.push(i);
    const start = open.get(openers.get(char) ?? '')?.pop();
    if (start !== undefined) pairs.set(start, i);
  }
  return pairs;
}

/**
 * Turn the brackets right around a link, as in (https://…) and [text](https://…), into < and >, which always end a link.
 * Brackets inside an address stay, so an address that carries a link is not split in two. Every position stays the same.
 */
function fenceLinks(text: string): string {
  const pairs = bracketPairs(text);
  const chars = text.split('');
  const web = /https?:\/\//iuy;
  const startsLink = (at: number) => { web.lastIndex = at; return web.test(text); };
  let wordStart = 0;
  let hasLink = false;
  for (let i = 0; i < chars.length; i++) {
    const close = pairs.get(i);
    if (close !== undefined && !hasLink && startsLink(i + 1)
      && (text[i - 1] === ']' || !carriesAddress.test(text.slice(wordStart, i)))) {
      chars[i] = '<';
      chars[close] = '>';
    }
    if (breaks.test(chars[i] ?? '')) {
      wordStart = i + 1;
      hasLink = false;
    } else if (startsLink(i)) hasLink = true;
  }
  return chars.join('');
}

// A word can glue something to the front of its link, as in "Mirror:https://". A second link in the same word is part
// of the first one, as in an archive address.
const linkStart = /(?:^|[\s<>"“”„«»‹›`])[^\s<>"“”„«»‹›`]*?(https?:\/\/)/giu;

/** Where the value of an HTML attribute with no quotes ends. */
const bare = /[\s>]/u;

/** Where the value of an HTML attribute ends, when the link at `at` is that value inside its tag. */
function attributeEnd(text: string, at: number): RegExp | null {
  const quote = /\s(?:href|src)\s*=\s*(["']?)$/iu.exec(text.slice(Math.max(0, at - 20), at))?.[1];
  if (quote === undefined) return null;
  const before = text.slice(Math.max(0, at - 1000), at);
  const tag = before.lastIndexOf('<');
  if (tag <= before.lastIndexOf('>') || !/^<[a-z]/iu.test(before.slice(tag))) return null;
  return quote === '"' ? /"/u : quote ? /'/u : bare;
}

// Each mark that can open right before a link, with the marks that close it.
const closing = new Map([['<', '>'], ['"', '"'], ['“', '”"'], ['„', '“”"'], ['«', '»'], ['‹', '›'], ['`', '`']]);

/** What stands right before a link and so tells where it ends. */
type Fence = 'none' | 'closed' | 'markdown' | RegExp;

function fenceBefore(text: string, fenced: string, at: number): Fence {
  const attribute = attributeEnd(text, at);
  if (attribute) return attribute;
  const close = closing.get(fenced.charAt(at - 1));
  const end = close && /[<>"“”„«»‹›`]/u.exec(fenced.slice(at))?.[0];
  // A Markdown title can stand in double quotes.
  if (end && text.slice(at - 2, at) === '](' && '>"'.includes(end)) return 'markdown';
  return end && close.includes(end) ? 'closed' : 'none';
}

/**
 * The link at the start of a text, or null when it is not safe to cut. A file name with spaces runs to its first word
 * with a file ending. Any other link ends at the first space.
 */
function firstLink(text: string, marks: string, fence: Fence): string | null {
  // The value of an HTML attribute ends at its quote. With no quotes it ends at a space or at the end of its tag.
  if (fence instanceof RegExp) {
    if (fence.source !== bare.source && !fence.test(text)) return firstLink(text, marks, 'none');
    const value = (text.split(fence, 1)[0] ?? '').trimEnd();
    return URL.canParse(value) ? value : null;
  }

  // A space in a login would leave its user name as the host. "<https://example.org> or name@example.org" has no login.
  const authority = text.slice(text.indexOf('//') + 2).split(/[/?#\\]/u, 1)[0] ?? '';
  const closedHost = fence === 'none' ? undefined : /^([^\s:@<>"“”„«»‹›`]+)[>"“”»›`](?:[.,;:!?…،؛؟]|\s)/u.exec(authority)?.[1];
  if (!closedHost?.includes('.') && breaks.test(authority.slice(0, Math.max(0, authority.lastIndexOf('@'))))) return null;

  const [body = ''] = text.split(/[<>"“”„«»‹›`]/u, 1);
  // Between two fences the end is certain, so punctuation there belongs to the link.
  // A Markdown address may have a title after it, as in [text](https://… 'title').
  const whole = (fence === 'markdown' ? body.trimEnd().replace(/\s(?:'[^']*'|\([^()]*\))$/u, '') : body).trimEnd();
  if (fence !== 'none' && !/\s/u.test(whole)) return URL.canParse(whole) ? whole : null;

  // Part of a host cut off by a space can be another site: "https://www.youtube .com", "https://example.co m/video".
  // A "#" after a space is a tag and not the rest of a host.
  if (/^https?:\/\/[^\s/?#]*(?:\s[\s\p{Cf}]*\.[a-z\d]|\s+[^\s/?#]*(?:[/?]\S|:\d)|\s+[^\s/?#]+(?:\/|#\S)|\s[^/?#]*\s[/?]\S)/iu.test(body)) return null;
  const words = (fence === 'none' ? body : whole).split(/(\s+)/u);
  const plain = withoutClosing(words[0] ?? '', marks);
  if (words.length > 1) {
    // "https://www. example.org" is a broken link, not a site named www.
    if (/^https?:\/\/(?:www\.)?[^./?#]*$/iu.test(plain)) return null;
    const depth = new Map<string, number>();
    const namesFile = !/[?#]/u.test(plain);
    for (let i = 0; namesFile && i < words.length; i += 2) {
      const word = withoutClosing(words[i] ?? '', marks);
      if (isFileName(word.split(/[?#]/u, 1)[0] ?? '')) {
        const certain = fence !== 'none' && i === words.length - 1;
        const named = certain ? whole : words.slice(0, i).join('') + word;
        // "https://example.org/a example.net/b.zip" is two addresses and not one file name.
        if (holdsAddress(words.slice(1, i + 1).join(''))) return null;
        // Only the host can make it invalid, so a longer cut would fail too.
        // An open bracket starts the label of the next Markdown link.
        if (named.split('[').length <= named.split(']').length && URL.canParse(named)) return named;
        break;
      }
      // A bracket that the link did not open, or a mark that stood before it, closes the text around the link. The words
      // after it are not part of a file name.
      const last = /([*'’_~|])[.,;:!?…،؛؟)\]}]*$/u.exec((words[i] ?? '').slice(-8))?.[1];
      if (last && marks.includes(last) || closesMore(words[i] ?? '', depth)) break;
    }
  }
  // "https://example.org/a(example.net/b)" and "*https://example.org/a**example.net/b*" are two addresses.
  const glued = [...plain].findIndex(char => '()[]{}'.includes(char) || marks.includes(char));
  if (glued >= 0 && holdsAddress([...plain].slice(glued).join(''))) return null;
  return URL.canParse(plain) ? plain : null;
}

/** Add the brackets of a word to `depth`, and tell whether one closes that was never opened. */
function closesMore(word: string, depth: Map<string, number>): boolean {
  for (const char of word) {
    const opener = openers.get(char);
    const count = (depth.get(opener ?? char) ?? 0) + (opener ? -1 : 1);
    if (count < 0) return true;
    depth.set(opener ?? char, count);
  }
  return false;
}

/** Whether the words around the links hold another address, which must not be dropped in silence. */
function holdsAddress(rest: string, links: ReadonlySet<string> = new Set()): boolean {
  // A direction mark can stand between two words or inside an address.
  return [rest, rest.replace(/\p{Cf}+/gu, ' '), rest.replace(/\p{Cf}+/gu, '')].some(text => text.split(/[\s<>"“”„«»‹›`()[\]{}]+/u).some(part => {
    const word = withoutClosing(part.replace(/^[*_~|'‘’,;]+/u, ''), '_~|').replace(/^\p{L}+:(?!\d|\/\/|\?)/u, '');
    if (/^(?:[a-z][a-z\d+.-]*:\/\/|magnet:\?)\S/iu.test(word)) return true;
    const site = siteAddress.exec(word);
    const [path = ''] = word.split(/[?#]/u, 1);
    if (isFileName(path) && !path.includes('/')) return false;
    // The same address again, without its scheme, is no second one.
    return !!site && (!!site[1] || /^www\./iu.test(word)) && !links.has('https://' + word) && !links.has('http://' + word);
  }));
}

const link = (url: string): Intent => ({ kind: 'link', url, host: safeHost(url) });

/**
 * `isDownload` tells whether a text already finds a download by name, so that name is searched and not opened as a site.
 */
export function readOmnibox(raw: string, isDownload: (text: string) => boolean): Intent {
  // Smart Paste reports invalid lines, line numbers and its own limits, so it needs the text as it was pasted.
  // A trailing line break on one copied link still belongs here.
  if (/[\r\n]/u.test(raw)) {
    const lines = raw.length <= pasteLimit ? raw.split(/\r\n?|\n/u).filter(line => line.trim()).length : 0;
    if (lines !== 1 || new TextEncoder().encode(raw).length > pasteLimit) return { kind: 'links', text: raw };
  }

  const text = trimEdges(raw);
  if (!text) return { kind: 'empty' };

  if (!/\s/u.test(text)) {
    if (webScheme.test(text) && URL.canParse(text)) return link(text);
    if (!webScheme.test(text) && otherScheme.test(text)) return { kind: 'badLink' };
    // A bare name such as report.pdf is a search. Checking it as a site would send a file name to the network.
    const site = siteAddress.exec(text);
    if (site && (site[1] || !isFileName(text)) && URL.canParse('https://' + text) && !isDownload(text)) return link('https://' + text);
  } else if (/^https?:(?!\/\/)/iu.test(text) && URL.canParse(text)) {
    return { kind: 'badLink' }; // The app would have to repair this link, so it cannot tell where it ends.
  }

  const fenced = fenceLinks(text);
  const starts: { at: number; marks: string }[] = [];
  for (const match of fenced.matchAll(linkStart)) {
    const front = match[0].slice(0, -(match[1] ?? '').length);
    // An address that carries a link, such as an archive page, is not the link it carries.
    if (carriesAddress.test(front) && !attributeEnd(text, match.index + front.length)) return { kind: 'badLink' };
    starts.push({ at: match.index + front.length, marks: /[([{*'‘_~|]*$/u.exec(front.slice(-8))?.[0].replace(/[([{]/gu, '').replace(/‘/gu, '’') ?? '' });
  }
  // In HTML an "&" is written as "&amp;".
  const html = starts.some(({ at }) => attributeEnd(text, at));
  const links = new Set<string>();
  const rest: string[] = [];
  let end = 0;
  for (const [i, { at, marks }] of starts.entries()) {
    const found = firstLink(fenced.slice(at, starts[i + 1]?.at), marks, fenceBefore(text, fenced, at));
    // With words around it, a link that holds another link could be two links.
    if (!found || /https?:/iu.test(found.slice(1))) return { kind: 'badLink' };
    links.add(html ? found.replace(/&(?:amp|#38|#x26);/giu, '&') : found);
    // The label of a Markdown link often repeats its address without the scheme.
    const before = fenced.slice(end, at);
    const label = `[${found.replace(/^https?:\/\//iu, '')}]<`;
    rest.push(before.endsWith(label) ? before.slice(0, -label.length) : before);
    end = at + found.length;
  }
  rest.push(fenced.slice(end));
  const [first] = links;
  // Another link that the app would have to repair must not be dropped in silence.
  if (first && /(?:^|[\s<>"“”„«»‹›`])(?:(?!:\/\/)[^\s<>"“”„«»‹›`])*?https?:(?!\/\/)\S/iu.test(fenced)) return { kind: 'badLink' };
  if (first && holdsAddress(rest.join(' '), links)) return { kind: 'badLink' };
  if (first) return links.size > 1 ? { kind: 'links', text: [...links].join('\n') } : link(first);
  return { kind: 'search', query: text };
}
