/* global document, TextEncoder, URL, window */
// Offline interaction study. All queue activity and media choices are simulated.
(() => {
  const queued = 'https://archive.org/details/field-notes';
  const playlist = 'https://www.youtube.com/playlist?list=field-series';
  const demo = [playlist, 'https://vimeo.com/87432014', 'https://soundcloud.com/example/wind',
    playlist, queued, 'Remember to bring a tripod', 'https://files.example.org/expedition.zip'].join('\n');

  const paths = {
    ready: 'M5 12l4 4L19 6',
    duplicate: 'M8 8h12v12H8zM4 16V4h12',
    listed: 'M3 5h18M3 12h9M3 19h6m6-2 2 2 5-6',
    bad: 'M12 3 2 20h20ZM12 9v4m0 3v.2',
    edit: 'M16 4l4 4M4 20l5-1L21 7l-4-4L5 15ZM13 20h8',
    arrow: 'M4 12h16m-6-6 6 6-6 6',
    link: 'M10 8l2-2a5 5 0 1 1 7 7l-2 2M14 16l-2 2a5 5 0 1 1-7-7l2-2M9 15l6-6',
    added: 'M5 12l4 4L19 6',
    skipped: 'M4 12h16',
    file: 'M6 2h8l5 5v15H6ZM14 2v6h5M9 13h7m-7 4h5'
  };
  const icon = key => '<svg class="sp-' + key + '" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + paths[key] + '"/></svg>';
  const marks = {
    'www.youtube.com': '<rect x="1" y="5" width="22" height="15" rx="4" fill="#ff4852"/><path fill="white" d="M10 9v7l6-3.5Z"/>',
    'vimeo.com': '<path fill="#49c6f6" d="M1 8Q8 0 10 5C11 7 11 14 13 15Q14 16 17 10Q18 7 14 8C16 1 24 1 23 7C22 12 14 21 11 21C7 21 6 9 5 8Q4 7 2 9Z"/>',
    'soundcloud.com': '<path fill="#ff884d" d="M11 18V6a6 6 0 0 1 9 5a3.5 3.5 0 0 1 0 7Z"/><path stroke="#ff884d" stroke-width="1.6" stroke-linecap="round" d="M8.6 8v9M6 9v8M3.5 11v6M1 13v2"/>',
    'archive.org': '<path fill="#dbe0eb" d="M1 7l11-5 11 5ZM3 8h3v10H3zm5 0h3v10H8zm5 0h3v10h-3zm5 0h3v10h-3zM1 19h22v2H1z"/>'
  };
  function mark(host) {
    if (Object.hasOwn(marks, host)) return '<svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">' + marks[host] + '</svg>';
    return icon(!host ? 'bad' : host === 'files.example.org' ? 'file' : 'link');
  }
  function parse(input) {
    if (new TextEncoder().encode(input).length > 65536) return 'bytes';
    const rows = [];
    const seen = new Map();
    for (const [index, line] of input.split(/\r\n?|\n/).entries()) {
      const url = line.trim();
      if (!url) continue;
      if (rows.length === 50) return 'lines';
      let host = '';
      if (/^https?:\/\/[^/?#\\]/i.test(url) && !/[\s\\\p{Cc}\p{Cf}]/u.test(url) && !/^https?:\/\/[^/?#]*@/i.test(url)) {
        try { host = new URL(url).hostname; } catch { /* Invalid input stays hidden. */ }
      }
      const other = seen.get(url);
      const state = !host ? 'bad' : other ? 'duplicate' : url === queued ? 'listed' : 'ready';
      if (state !== 'duplicate') seen.set(url, index + 1);
      rows.push({ url, host, line: index + 1, other, state, selected: state === 'ready' });
    }
    return rows.length ? rows : 'empty';
  }

  window.dropIssue = value => {
    const result = parse(value);
    return typeof result === 'string' ? result : null;
  };
  window.mountPaste = function mountPaste(host, { ar, text, onDock, added = new Set() }) {
    const t = (en, arabic) => ar ? arabic : en;
    const box = document.createElement('section');
    box.className = 'sp';
    box.setAttribute('aria-labelledby', 'sp-title');
    host.replaceChildren(box);
    const find = selector => box.querySelector(selector);
    const btn = (id, label, kind = '') => '<button type="button" class="' + kind + '" data-sp="' + id + '">' + label + '</button>';
    let source = text ?? demo;
    let hasDraft = text != null;
    let drafting = source;
    let rows = [];
    let mode, error, batch, index;

    function review(value) {
      const result = parse(value);
      error = typeof result === 'string' ? result : null;
      if (error) { mode = 'edit'; return; }
      // Carry the first occurrence across edits, including its playlist and outcome.
      const previous = new Map(rows.filter(row => row.state !== 'duplicate').map(row => [row.url, row]));
      rows = result;
      for (const row of rows) {
        const old = previous.get(row.url);
        if (row.state === 'duplicate') continue;
        if (old) {
          Object.assign(row, { state: old.state, selected: old.selected, items: old.items, considered: old.considered });
        } else if (added.has(row.url)) {
          row.state = 'listed';
          row.selected = false;
        }
      }
      batch = [];
      source = drafting = value;
      mode = 'review';
    }
    review(source);
    const states = r => ({
      ready: t('Ready', 'جاهز'),
      duplicate: t('Repeat of ' + r.other, 'مكرر من ' + r.other),
      listed: t('In queue', 'في القائمة'),
      bad: t('Invalid', 'غير صالح'),
      added: t('Added', 'تمت الإضافة'),
      skipped: t('Skipped', 'تم التخطي')
    })[r.state];
    const selected = () => rows.filter(r => r.selected);
    function sync() {
      const count = selected().length;
      const countOf = state => rows.filter(row => row.state === state).length;
      const repeated = countOf('duplicate'), listed = countOf('listed'), bad = countOf('bad');
      const reasons = [
        repeated && t(repeated + ' repeated', repeated + ' مكرر'),
        listed && t(listed + ' in queue', listed + ' في القائمة'),
        bad && t(bad + ' invalid', bad + ' غير صالح')
      ].filter(Boolean);
      if (reasons.length) find('header p').textContent = reasons.join(' · ');
      find('.sp-count').textContent = t(count + ' of ' + rows.length + ' selected', 'تم تحديد ' + count + ' من ' + rows.length);
      find('[data-sp=prepare]').disabled = !count;
      find('[data-sp=clear]').disabled = !count;
      find('[data-sp=select]').disabled = !rows.some(r => r.state === 'ready' && !r.selected);
    }
    function makeRow(r, i) {
      const label = document.createElement('label');
      label.className = 'sp-row';
      label.dataset.status = r.state;
      label.innerHTML = '<input type="checkbox"><span class="sp-mark">' + mark(r.host) +
        '</span><bdi dir="ltr"></bdi><span class="sp-line"></span><span class="sp-state">' + icon(r.state) + states(r) + '</span>';
      label.querySelector('bdi').textContent = r.host || t('Unrecognized text', 'نص غير معروف');
      label.querySelector('.sp-line').textContent = t('Line ', 'سطر ') + r.line;
      const control = label.querySelector('input');
      control.dataset.index = i;
      control.checked = r.selected;
      control.disabled = !['ready', 'listed'].includes(r.state);
      return label;
    }
    function render(focus = true) {
      box.dir = ar ? 'rtl' : 'ltr';
      const title = mode === 'add' ? t('Add to queue', 'إضافة إلى القائمة') :
        mode === 'done' ? t('Review complete', 'اكتملت المراجعة') : t('Smart Paste', 'اللصق الذكي');
      const note = mode === 'edit' ? t('One link per line. Up to 50 links.', 'رابط في كل سطر. الحد الأقصى 50 رابطًا.') :
        mode === 'review' ? t('Choose links to prepare one at a time.', 'اختر الروابط لتجهيزها واحدًا تلو الآخر.') :
        t('Simulation only. No downloads will start.', 'محاكاة فقط. لن يبدأ أي تنزيل.');
      box.innerHTML = '<header><span class="sp-art" aria-hidden="true"><i></i><i></i><i>' +
        icon(mode === 'done' ? 'ready' : 'link') + '</i></span><div><h2 id="sp-title" tabindex="-1">' + title + '</h2><p>' + note + '</p></div>' +
        (mode === 'review' ? btn('edit', icon('edit') + t('Edit links', 'تعديل الروابط'), 'sp-outline') : '') + '</header>';
      let body, footer;
      if (mode === 'review') {
        body = '<div class="sp-tools"><span class="sp-count" role="status"></span>' +
          btn('select', t('Select ready', 'تحديد الجاهز')) + btn('clear', t('Clear', 'إلغاء التحديد')) +
          '</div><div class="sp-list" tabindex="0" role="group" aria-labelledby="sp-title"></div>';
        footer = btn('discard', t('Discard', 'تجاهل')) +
          btn('prepare', t('Prepare selected', 'تجهيز المحدد') + icon('arrow'), 'sp-primary');
      } else if (mode === 'edit') {
        const message = {
          empty: t('Paste at least one link.', 'ألصق رابطًا واحدًا على الأقل.'),
          bytes: t('Reduce the text to 64 KiB or less.', 'قلّل حجم النص إلى 64 KiB أو أقل.'),
          lines: t('Keep the first 50 lines or fewer.', 'قلّل عدد الأسطر إلى 50 أو أقل.')
        }[error];
        body = '<div class="sp-form"><textarea dir="ltr" spellcheck="false" autocomplete="off" aria-label="' +
          t('Links', 'الروابط') + '" placeholder="https://…"></textarea><p role="alert">' + (message || '') + '</p></div>';
        footer = btn('reset', t('Reset demo', 'إعادة التجربة')) +
          (rows.length ? btn('back', t('Cancel', 'إلغاء')) : '') + btn('review', t('Review links', 'مراجعة الروابط'), 'sp-primary');
      } else if (mode === 'add') {
        const row = batch[index];
        body = '<div class="sp-form"><p>' + t('Link ', 'رابط ') + (index + 1) + t(' of ', ' من ') + batch.length +
          '</p><div class="sp-current">' + mark(row.host) + '<bdi dir="ltr"></bdi> <small>' + t('Line ', 'سطر ') + row.line + '</small></div>';
        if (row.url === playlist) {
          body += '<fieldset><legend>' + t('Playlist items', 'عناصر قائمة التشغيل') + '</legend>' +
            [t('Morning light', 'ضوء الصباح'), t('Above the trees', 'فوق الأشجار'), t('Nightfall', 'حلول الليل')].map((title, n) =>
              '<label><input type="checkbox" data-item="' + n + '"' + (row.items?.[n] === false ? '' : ' checked') + '>' + title + '</label>').join('') + '</fieldset>';
        }
        body += '</div>';
        footer = btn('stop', t('Stop review', 'إيقاف المراجعة')) + btn('skip', t('Skip', 'تخطٍ')) + btn('add', t('Add to queue', 'إضافة إلى القائمة'), 'sp-primary');
      } else {
        const considered = rows.filter(r => r.considered);
        const count = state => considered.filter(r => r.state === state).length;
        body = '<div class="sp-result">' + [
          [count('added'), t('Added', 'تمت الإضافة')], [count('skipped'), t('Skipped', 'تم التخطي')],
          [considered.length - count('added') - count('skipped'), t('Unresolved', 'معلّق')]
        ].map(([n, label]) => '<div><strong>' + n + '</strong>' + label + '</div>').join('') + '</div>';
        footer = btn('reset', t('Restart demo', 'إعادة التجربة')) + btn('dock', t('Open Dock', 'فتح Dock'), 'sp-primary');
      }
      box.insertAdjacentHTML('beforeend', body + '<footer>' + footer + '</footer>');
      if (mode === 'review') {
        find('.sp-list').append(...rows.map(makeRow));
        sync();
      }
      if (mode === 'edit') find('textarea').value = drafting;
      if (mode === 'add') {
        find('bdi').textContent = batch[index].host;
        find('[data-sp=add]').disabled = !!find('fieldset') && !find('fieldset input:checked');
      }
      if (focus) (find('textarea') || find('h2')).focus({ preventScroll: true });
    }
    box.oninput = e => {
      hasDraft = true;
      if (e.target.matches('textarea')) drafting = e.target.value;
      if (e.target.matches('[data-index]')) {
        rows[Number(e.target.dataset.index)].selected = e.target.checked;
        sync();
      }
      if (e.target.matches('[data-item]')) {
        batch[index].items = Array.from(box.querySelectorAll('fieldset input'), item => item.checked);
        find('[data-sp=add]').disabled = !find('fieldset input:checked');
      }
    };
    function action(key) {
      if (['clear', 'select', 'prepare', 'review'].includes(key)) hasDraft = true;
      if (key === 'reset' || key === 'discard') hasDraft = false;
      switch (key) {
        case 'reset': rows = []; added.clear(); review(demo); break;
        case 'discard': source = drafting = ''; rows = []; batch = []; mode = 'edit'; error = null; break;
        case 'edit': drafting = source; error = null; mode = 'edit'; break;
        case 'review': review(drafting); break;
        case 'stop':
        case 'back': drafting = source; mode = 'review'; break;
        case 'clear':
        case 'select':
          box.querySelectorAll('[data-index]').forEach((item, i) => {
            if (key === 'clear' || rows[i].state === 'ready') rows[i].selected = item.checked = key === 'select';
          });
          sync();
          return;
        case 'prepare':
          batch = selected();
          for (const row of batch) row.considered = true;
          index = 0;
          mode = 'add';
          break;
        case 'skip':
        case 'add':
          batch[index].state = key === 'skip' ? 'skipped' : 'added';
          if (key === 'add') added.add(batch[index].url);
          batch[index].selected = false;
          if (++index === batch.length) {
            mode = 'done';
            hasDraft = false;
          }
          break;
        case 'dock': onDock(); return;
        default: return;
      }
      render();
    }
    box.onclick = e => {
      const button = e.target.closest('[data-sp]');
      if (button && !button.disabled && e.detail < 2) action(button.dataset.sp);
    };
    box.onkeydown = e => {
      if (e.key === 'Escape' && !e.repeat) {
        if (mode === 'edit' && rows.length) action('back');
        else if (mode === 'add') action('stop');
        else onDock();
      }
    };
    render(false);
    const cleanup = () => box.remove();
    cleanup.hasDraft = () => hasDraft;
    cleanup.setLanguage = language => { ar = language; render(false); };
    return cleanup;
  };
})();
