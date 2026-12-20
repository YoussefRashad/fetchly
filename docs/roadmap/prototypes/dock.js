/* global AbortController, clearTimeout, document, queueMicrotask, ResizeObserver, setTimeout, window */
(() => {
  const paths = {
    pin: '<path d="m14 3 7 7-3 1-4 5v4L4 10h4l5-4zM9 15l-6 6"/>',
    fold: '<path d="m5 15 7-7 7 7"/>',
    open: '<path d="M14 4h6v6M20 4 9 15M10 5H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5"/>',
    check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
    pause: '<rect x="6" y="5" width="4" height="14" rx="1.4" fill="currentColor" stroke="none"/><rect x="14" y="5" width="4" height="14" rx="1.4" fill="currentColor" stroke="none"/>',
    play: '<path fill="currentColor" stroke="none" d="M7 5.8q0-2.3 2-1L19 11q1.6 1 0 2L9 19.2q-2 1.3-2-1z"/>',
    video: '<rect x="2.5" y="4.5" width="19" height="15" rx="3"/><path d="m10 9 5 3-5 3z" fill="currentColor"/>',
    song: '<path d="M9 16V6l11-3v11M9 10l11-3"/><ellipse cx="6" cy="17.5" rx="3" ry="2.5"/><ellipse cx="17" cy="15.5" rx="3" ry="2.5"/>',
    pack: '<path d="m3 7 9-5 9 5v10l-9 5-9-5zm0 0 9 5 9-5m-9 5v10M8 4.5l9 5v4"/>',
    gauge: '<path d="M4 18a9.5 9.5 0 1 1 16 0M12 14l5-5M3 13h2m14 0h2M7 8 6 7m6-2v2"/><circle cx="12" cy="14" r="1.2"/>',
    undo: '<path d="M4 10a8 8 0 1 1 1 7M4 4v6h6"/>',
    drop: '<path d="M12 3v13m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  };
  const svg = key => '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + paths[key] + '</svg>';
  const initialJobs = [
    {name:'Iceland in 4K.mp4',speed:8.4,progress:72,paused:false},
    {name:'Night Drive.flac',speed:4,progress:38,paused:false},
    {name:'Studio Assets.zip',speed:2.8,progress:54,paused:true},
  ];
  window.dockState = {jobs:initialJobs.map(job => ({...job})),cap:0};
  window.mountDock = (host, {ar, onPaste, onOpen, wave, expanded = true}) => {
    const state = window.dockState;
    const {jobs} = state;
    const tr = (en, arabic) => ar ? arabic : en;
    const shell = document.createElement('section');
    shell.className = 'fd-shell';
    shell.innerHTML = `
      <div class="fd-handle" aria-hidden="true"></div>
      <header class="fd-head">
        <div class="fd-meter">
          <span class="fd-rate" dir="ltr"><b></b> <small>MB/s</small></span>
          <span class="fd-count"></span>
        </div>
        <button class="fd-pin">${svg('pin')}</button>
        <button class="fd-toggle">${svg('fold')}</button>
      </header>
      <canvas class="fd-wave" aria-hidden="true"></canvas>
      <div class="fd-panel" id="fd-controls">
        <div class="fd-jobs">
          ${jobs.map((job,i) => `<div class="fd-job">
            <span class="fd-type">${svg(['video','song','pack'][i])}</span>
            <div class="fd-info">
              <div class="fd-meta"><bdi dir="ltr"></bdi><span></span></div>
              <div class="fd-track"><div></div></div>
            </div>
            <button class="fd-action"></button>
          </div>`).join('')}
        </div>
        <footer class="fd-footer">
          <label class="fd-limit">${svg('gauge')}
            <select class="fd-cap"></select>
          </label>
          <button class="fd-complete"></button>
          <button class="fd-open"></button>
        </footer>
      </div>
      <span id="fd-hint" class="fd-hint"></span>
      <div class="fd-drop">${svg('drop')}<span></span></div>
      <div class="fd-status" role="status"></div>`;
    host.append(shell);
    const find = sel => shell.querySelector(sel);
    const pin = find('.fd-pin'), toggle = find('.fd-toggle'), cap = find('.fd-cap');
    const panel = find('.fd-panel'), complete = find('.fd-complete');
    const rows = Array.from(shell.querySelectorAll('.fd-job'));
    const scene = wave(find('canvas'));
    const signal = new AbortController();
    const listen = (element,event,run) => element.addEventListener(event,run,{signal:signal.signal});
    let hoverTimer, closeTimer, flashTimer, errorTimer, drag, pinned = false, x = 0, y = 0;
    const title = (element,text) => {
      element.title = text;
      element.setAttribute('aria-label',text);
    };
    const active = job => !job.paused && !job.done;
    const activeJobs = () => jobs.filter(active);
    const label = () => {
      shell.dataset.expanded = expanded;
      panel.inert = !expanded;
      pin.hidden = !expanded;
      pin.setAttribute('aria-pressed',String(pinned));
      toggle.setAttribute('aria-expanded',String(expanded));
      toggle.setAttribute('aria-controls','fd-controls');
      title(pin, tr('Keep expanded','تثبيت العرض الموسّع'));
      title(toggle, expanded ? tr('Collapse Dock','تصغير Dock') : tr('Expand Dock','توسيع Dock'));
    };
    function paint(){
      shell.dir = ar ? 'rtl' : 'ltr';
      shell.setAttribute('aria-label','Fetchly Dock');
      label();
      find('.fd-hint').textContent=tr('Drop links here to review','أفلت الروابط هنا للمراجعة');
      toggle.setAttribute('aria-describedby','fd-hint');
      const live = activeJobs();
      const total = live.reduce((sum,job) => sum + job.speed,0);
      const rate = state.cap ? Math.min(total,state.cap) : total;
      scene.set(rate);
      find('.fd-rate b').textContent = rate.toFixed(1);
      find('.fd-count').textContent = live.length ? tr(live.length+' active',live.length+' قيد التنزيل') : tr('Paused','متوقف مؤقتًا');
      shell.classList.toggle('fd-idle',!live.length);
      rows.forEach((row,i) => {
        const job = jobs[i];
        row.classList.toggle('fd-paused',job.paused);
        row.classList.toggle('fd-done',!!job.done);
        row.querySelector('bdi').textContent = job.name;
        const done = tr('Complete','اكتمل');
        const paused = tr('Paused','متوقف');
        row.querySelector('.fd-meta span').textContent = job.done ? done : (job.paused ? paused+' · ' : '')+'\u2066'+job.progress+'%\u2069';
        row.querySelector('.fd-track div').style.width = job.progress+'%';
        const action = row.querySelector('button');
        action.innerHTML = svg(job.done ? 'check' : job.paused ? 'play' : 'pause');
        action.disabled = !!job.done;
        title(action,(job.done ? done : job.paused ? tr('Resume','استئناف') : tr('Pause','إيقاف مؤقت'))+' '+job.name);
      });
      const replay = jobs.some(job => job.done);
      complete.innerHTML = svg(replay ? 'undo' : 'check') + '<span>' + (replay ? tr('Replay','إعادة') : tr('Finish one','إنهاء واحد')) + '</span>';
      complete.disabled = !replay && !live.length;
      title(complete,replay ? tr('Reset the completed demo transfer','إعادة التنزيل التجريبي المكتمل') :
        tr('Simulate completion of the first active download','محاكاة اكتمال أول تنزيل نشط'));
      find('.fd-open').innerHTML = '<span>'+tr('Open Fetchly','فتح Fetchly')+'</span>'+svg('open');
      cap.innerHTML = [0,2,5,10].map(n=>'<option value="'+n+'">'+(n?n+' MB/s':tr('Unlimited','بلا حد'))+'</option>').join('');
      cap.value = String(state.cap);
      title(cap,tr('Global speed limit','حد سرعة التنزيل الكلي'));
    }
    function schedule(){
      clearTimeout(closeTimer);
      if(!expanded || pinned || drag || shell.matches(':focus-within,:hover,.fd-dropping')) return;
      closeTimer = setTimeout(() => {
        if(!pinned && !drag && !shell.matches(':focus-within,:hover,.fd-dropping')) resize(false);
      },1500);
    }
    function place(){
      if(host.hidden) return;
      const area = host.getBoundingClientRect();
      const maxX = Math.max(0,(area.width-(expanded?424:320))/2);
      const maxY = Math.max(0,(area.height-(expanded?416:94))/2);
      x = Math.max(-maxX,Math.min(maxX,x));
      y = Math.max(-maxY,Math.min(maxY,y));
      shell.style.translate = x+'px '+y+'px';
    }
    function resize(next){
      clearTimeout(hoverTimer);
      clearTimeout(closeTimer);
      if(!next){
        pinned = false;
        if(shell.matches(':focus-within')) toggle.focus({preventScroll:true});
      }
      expanded = next;
      label();
      place();
    }
    listen(toggle,'click',event => {
      resize(!expanded);
      // Pointer activation must allow a later hover preview to dismiss on leave.
      if(event.detail > 0) toggle.blur();
    });
    listen(shell,'click',event => {
      if(!expanded && !event.target.closest('button,.fd-handle')) resize(true);
    });
    listen(pin,'click',() => {pinned = !pinned; label(); schedule()});
    listen(shell,'keydown',e => {
      if(e.key==='Escape' && expanded){e.preventDefault();resize(false)}
    });
    listen(shell,'pointerenter',e => {
      clearTimeout(closeTimer);
      if(!expanded && e.pointerType==='mouse' && !drag) hoverTimer = setTimeout(() => resize(true),250);
    });
    listen(shell,'pointerleave',() => {clearTimeout(hoverTimer); schedule()});
    listen(shell,'focusin',() => clearTimeout(closeTimer));
    listen(shell,'focusout',() => queueMicrotask(schedule));
    listen(find('.fd-open'),'click',() => onOpen());
    listen(cap,'change',() => {state.cap = Number(cap.value); paint()});
    rows.forEach((row,i) => listen(row.querySelector('button'),'click',() => {
      const job = jobs[i];
      if(!job.done) {job.paused = !job.paused; paint()}
    }));
    listen(complete,'click',() => {
      const index = jobs.findIndex(job => job.done);
      clearTimeout(flashTimer);
      shell.classList.remove('fd-flash');
      if(index>=0) {
        const job = jobs[index];
        job.progress = initialJobs[index].progress;
        job.done = false;
        find('.fd-status').textContent = tr('Transfer reset','تمت إعادة التنزيل');
      } else {
        const job = activeJobs()[0];
        if(!job) return;
        job.progress = 100;
        job.done = true;
        shell.classList.add('fd-flash');
        flashTimer = setTimeout(() => shell.classList.remove('fd-flash'),1200);
        find('.fd-status').textContent = tr('Download complete','اكتمل التنزيل')+' '+job.name;
      }
      paint();
    });
    const handle = find('.fd-handle');
    listen(handle,'pointerdown',e=>{
      if(e.button!==0 || drag) return;
      clearTimeout(hoverTimer);
      clearTimeout(closeTimer);
      drag = {x:e.clientX-x,y:e.clientY-y,id:e.pointerId};
      handle.setPointerCapture(e.pointerId);
    });
    listen(handle,'pointermove',e=>{
      if(!drag || drag.id!==e.pointerId) return;
      x = e.clientX-drag.x;
      y = e.clientY-drag.y;
      place();
    });
    listen(handle,'lostpointercapture',()=>{drag = null; schedule()});
    const stopDrop = () => {
      shell.classList.remove('fd-dropping');
      schedule();
    };
    listen(shell,'dragover',e=>{
      e.preventDefault();
      clearTimeout(errorTimer);
      clearTimeout(closeTimer);
      if(!expanded) resize(true);
      find('.fd-drop span').textContent = tr('Drop links to review','أفلت الروابط للمراجعة');
      shell.classList.add('fd-dropping');
    });
    listen(shell,'dragleave',e=>{if(!shell.contains(e.relatedTarget)) stopDrop()});
    listen(shell,'drop',e=>{
      e.preventDefault();
      e.stopPropagation();
      const dt = e.dataTransfer;
      const uris = dt.getData('text/uri-list').split(/\r\n?|\n/).filter(line=>!line.startsWith('#')).join('\n');
      const text = uris.trim() || dt.getData('text/plain');
      if(!dt.files.length && text.trim()){stopDrop(); onPaste(text); return}
      const message = tr('Drop text links only','أفلت روابط نصية فقط');
      find('.fd-status').textContent = find('.fd-drop span').textContent = message;
      shell.classList.add('fd-dropping');
      clearTimeout(errorTimer);
      errorTimer = setTimeout(stopDrop,1700);
    });
    const observer = new ResizeObserver(place);
    observer.observe(host);
    paint();
    place();
    const cleanup = ()=>{
      signal.abort();
      observer.disconnect();
      [hoverTimer,closeTimer,flashTimer,errorTimer].forEach(clearTimeout);
      scene.destroy();
      shell.remove();
    };
    cleanup.setLanguage = value => {ar = value; paint()};
    return cleanup;
  };
})();
