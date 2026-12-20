/* global alert, confirm, document, matchMedia, URL, window */
(() => {
  const $ = s => document.querySelector(s);
  const root=document.documentElement;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  const added = new Set();
  let ar=false, current='dock', paste, queueWave, userMotion=true;
  const t=(en,arabic)=>ar?arabic:en;
  const wave=window.transferWave;
  function labels(){
    root.dir=ar?'rtl':'ltr';
    root.lang=ar?'ar':'en';
    $('#preview').textContent=t('Interactive preview','معاينة تفاعلية');
    $('#lang').textContent=t('العربية','English');
    $('#lang').lang=t('ar','en');
    $('[data-view=paste]').lastChild.textContent=t('Smart Paste','اللصق الذكي');
    $('nav').setAttribute('aria-label',t('Preview','المعاينة'));
    const active=userMotion && !reduce.matches;
    root.dataset.motion=active?'on':'off';
    $('#motion span').textContent=t('Motion','الحركة');
    $('#motion').setAttribute('aria-label',t('Motion','الحركة'));
    $('#motion').setAttribute('aria-pressed',String(active));
    $('#motion').disabled=reduce.matches;
    $('#motion').title=reduce.matches?t('Reduced by system settings','الحركة محدودة من إعدادات النظام'):t('Toggle motion','تبديل الحركة');
  }
  labels();
  function full(){
    queueWave?.destroy();
    const {jobs,cap}=window.dockState;
    const speed=jobs.reduce((s,j)=>s+(j.done||j.paused?0:j.speed),0);
    const rate=Math.min(cap||Infinity,speed);
    $('#queue').innerHTML=`<section class="fq">
      <h1>Fetchly <button>Fetchly Dock</button></h1>
      <div class="fq-head"><div>${t('Total speed','السرعة الإجمالية')}<br><strong dir="ltr">${rate.toFixed(1)} MB/s</strong></div><canvas aria-hidden="true"></canvas></div>
      ${jobs.map(job=>`<div class="fq-row"><div><bdi dir="ltr">${job.name}</bdi>
        <progress aria-label="${job.name}" value="${job.done?100:job.progress}" max="100"></progress></div>
        <span>${job.done?t('Complete','اكتمل'):job.paused?t('Paused','متوقف مؤقتًا'):job.progress+'%'}</span></div>`).join('')}
      <p>${t('Sample queue. No files are downloaded.','قائمة تجريبية. لن يتم تنزيل أي ملفات.')}</p></section>`;
    const summary=$('.fq p');
    for(const url of added){
      const item=document.createElement('div');
      item.className='fq-row';
      const name=document.createElement('bdi');
      name.textContent=new URL(url).hostname;
      item.append(name,t('Queued','في الانتظار'));
      summary.before(item);
    }
    $('.fq button').onclick=()=>show('dock');
    queueWave=wave($('.fq canvas'));
    queueWave.set(rate);
  }
  function show(view,text=null){
    const changed=current!==view;
    current=view;
    queueWave?.destroy();queueWave=null;
    for(const key of ['dock','paste','queue']) $('#'+key).hidden=view!==key;
    document.querySelectorAll('[data-view]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.view===current)));
    if(view==='paste' && (!paste || text!==null)){
      paste?.();
      paste=window.mountPaste($('#paste'),{ar,text,added,onDock:()=>show('dock')});
    }
    if(view==='queue')full();
    const host=$('#'+view);
    if(changed && root.dataset.motion==='on')host.animate([{opacity:.55,transform:'translateY(6px) scale(.99)'},{opacity:1,transform:'none'}],{duration:210,easing:'ease-out'});
    if(changed){
      const target = host.querySelector('h2, .fd-toggle, .fq button');
      target?.focus({preventScroll:true});
    }
  }
  function drop(text){
    const issue=window.dropIssue(text);
    if(issue){
      alert(issue==='bytes'?t('Keep the text under 64 KiB.','قلّل حجم النص إلى 64 KiB أو أقل.'):
        t('Drop between 1 and 50 lines.','أفلت من 1 إلى 50 سطرًا.'));
      return;
    }
    if(paste?.hasDraft?.() && !confirm(t('Replace your current Smart Paste review with these links?','هل تريد استبدال مراجعة اللصق الذكي الحالية بهذه الروابط؟'))){
      show('paste');return;
    }
    show('paste',text);
  }
  const dock=window.mountDock($('#dock'),{ar,wave,onPaste:drop,onOpen:()=>show('queue'),expanded:true});
  show('dock');
  document.querySelectorAll('[data-view]').forEach(b=>b.onclick=()=>show(b.dataset.view));
  $('#lang').onclick=()=>{
    ar=!ar;
    labels();
    dock.setLanguage(ar);
    paste?.setLanguage(ar);
    if(current==='queue')full();
  };
  $('#motion').onclick=()=>{userMotion=!userMotion;labels()};
  reduce.addEventListener('change',labels);
  for(const ev of ['dragover','drop'])document.addEventListener(ev,e=>e.preventDefault());
})();
