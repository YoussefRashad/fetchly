/* global addEventListener, cancelAnimationFrame, devicePixelRatio, document, innerHeight, innerWidth, IntersectionObserver, MutationObserver, Path2D, requestAnimationFrame, ResizeObserver, window */
// Local desktop artwork. Each contour is a cross section of a folded sheet.
(() => {
  const bg = document.getElementById('desktop');
  const paint = () => {
    const ratio = Math.min(2, devicePixelRatio);
    const w = bg.width = Math.round(innerWidth * ratio);
    const h = bg.height = Math.round(innerHeight * ratio);
    const ctx = bg.getContext('2d');
    ctx.scale(w,h);
    const sky = ctx.createLinearGradient(0,0,.22,.95);
    sky.addColorStop(0,'#dae7fa');
    sky.addColorStop(.47,'#f1f6ff');
    sky.addColorStop(1,'#bcd9ff');
    ctx.fillStyle=sky; ctx.fillRect(0,0,1,1);
    function fold(a,b,c,d,e,f,g,k,colors){
      const shade = ctx.createLinearGradient(0,0,1,.32);
      colors.forEach((color,i) => shade.addColorStop(i/(colors.length-1),color));
      const path = new Path2D();
      path.moveTo(-.05,a); path.bezierCurveTo(b,c,d,e,f,g);
      path.lineTo(1.1,k);path.lineTo(-.05,k);path.closePath();
      ctx.fillStyle=shade;ctx.fill(path);
      ctx.save();ctx.clip(path);
      const depth=ctx.createLinearGradient(0,a,0,k);
      depth.addColorStop(0,'#ffffff00');depth.addColorStop(1,'#143aab59');
      ctx.fillStyle=depth;ctx.fillRect(0,0,1,1);
      for(let i=0;i<95;i++){
        const t = i/94;
        ctx.beginPath();ctx.moveTo(-.05,a+t*.66);
        ctx.bezierCurveTo(b+.22*t,c+t*.45,d-.09*t,e+t*.74,f,g+.42*t);
        ctx.lineWidth=(i===0?3:1)/w;
        ctx.strokeStyle='rgba(255,255,255,'+(.32*(1-t)**1.6)+')';
        ctx.stroke();
      }
      ctx.restore();
    }
    fold(.21,.26,.18,.42,1.18,1.07,.53,1.2,['#b4cbff','#dee9ff','#a7d2ff','#abc7fb']);
    fold(.46,.39,1.14,.76,.02,1.06,.26,1.2,['#a8bbfa','#728eff','#a5d4ff','#d4fbff']);
    fold(.61,.31,1.11,.61,.22,1.06,.42,1.2,['#809af6','#556ee7','#89b8ff','#71d9ee']);
    fold(.74,.28,1.14,.78,.44,1.06,.73,1.2,['#bccaff','#95b0ff','#5988f5','#3782d4']);
  };
  let resize;
  addEventListener('resize',()=>{cancelAnimationFrame(resize);resize=requestAnimationFrame(paint)});
  paint();
})();

// Perspective projection of a traveling height field. Draw back to front.
window.transferWave = canvas => {
  const ctx = canvas.getContext('2d');
  if (!ctx) return {set(){},destroy(){}};
  let phase=1, frame=0, last=0, goal=0, gain=0, yaw=0, tilt=0, inside=true;
  const root=document.documentElement;
  const pointer = e => {
    const box=canvas.getBoundingClientRect();
    tilt=e.type==='pointerleave'?0:(e.clientX-box.left)/box.width-.5;
  };
  function render(now){
    frame=0;
    if(!inside || document.hidden || !canvas.clientWidth || !canvas.clientHeight) return;
    const dt=Math.min(.05,(now-last)/1000);last=now;
    const live=root.dataset.motion==='on' && goal>0;
    gain=live?gain+(goal-gain)*(1-Math.exp(-dt*7)):goal;
    yaw=live?yaw+(tilt-yaw)*(1-Math.exp(-dt*6)):0;
    if(live)phase+=dt*(.65+1.78*gain);
    const ratio=Math.min(2,devicePixelRatio*1.3);
    const w=Math.round(canvas.clientWidth*ratio),h=Math.round(canvas.clientHeight*ratio);
    if(canvas.width!==w || canvas.height!==h){canvas.width=w;canvas.height=h}
    ctx.clearRect(0,0,w,h);
    const colors=ctx.createLinearGradient(0,0,w,0);
    ['#728cff00','#8b84ff','#7da6ff','#6ddfff','#4df8da','#48f7cf00'].forEach((s,i)=>colors.addColorStop(i/5,s));
    ctx.strokeStyle=colors;
    const steps=140, rows=42;
    for(let j=0;j<=rows;j++){
      const z=j/rows-.5;
      const p=1/(1-z*.34);
      const rot=yaw*.54+.09*Math.sin(phase*.43);
      const shift=z*rot;
      ctx.beginPath();
      for(let i=0;i<=steps;i++){
        const x=i/steps*1.42-.71;
        const y=(.62*Math.sin(11*x-1.25*phase+5*z)+.32*Math.cos(17*x+.8*phase-3*z)+.17*Math.sin(24*x-.3*phase+5*z));
        const u=.5+(x+shift)*p;
        const v=.5+((.097+.235*gain)*y+z*(.17+.07*gain)+.18*yaw*x)*p;
        ctx.lineTo(w*u,h*v);
      }
      ctx.globalAlpha=(.34+.42*Math.cos(z*Math.PI))*(.66+.34*gain);
      ctx.lineWidth=ratio*(j%7===0?1.15:.72)*p;
      ctx.stroke();
    }
    if(live)frame=requestAnimationFrame(render);
  }
  const wake=()=>{if(!frame)frame=requestAnimationFrame(render)};
  const size=new ResizeObserver(wake);size.observe(canvas);
  const visible=new IntersectionObserver(([e])=>{inside=e.isIntersecting;wake()});visible.observe(canvas);
  const motion=new MutationObserver(wake);motion.observe(root,{attributes:true,attributeFilter:['data-motion']});
  document.addEventListener('visibilitychange',wake);
  canvas.addEventListener('pointermove',pointer);
  canvas.addEventListener('pointerleave',pointer);
  return {
    set(speed){goal=Math.min(1,Math.sqrt(speed/15));if(!last)gain=goal;wake()},
    destroy(){
      size.disconnect();visible.disconnect();motion.disconnect();
      document.removeEventListener('visibilitychange',wake);
      canvas.removeEventListener('pointermove',pointer);canvas.removeEventListener('pointerleave',pointer);
      cancelAnimationFrame(frame);
    }
  };
};
