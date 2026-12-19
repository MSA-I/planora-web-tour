'use strict';
// Inspect a still in place. Larger files are fetched only for high-DPI screens and close inspection.
function photoDetails(frame,control,step){
  const touch=new Map(),clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
  let scale=1,dx=0,dy=0,start=null,tap=null,requested=null,stamp=0;
  const image=()=>frame.hasAttribute('aria-busy')?null:frame.querySelector('img');
  function update(animate=false){
    const im=image(),zoomed=scale>1.001;
    frame.classList.toggle('zoomed',zoomed);
    frame.classList.toggle('ease',!!animate);
    frame.dataset.zoom=scale.toFixed(2);
    control.setAttribute('aria-pressed',String(zoomed));
    control.setAttribute('aria-label',zoomed?'חזרה לתמונה מלאה':'הגדלת התמונה');
    control.title=control.getAttribute('aria-label');
    control.querySelector('use').setAttribute('href',zoomed?'#minus':'#plus');
    if(!im||!im.naturalWidth)return;
    const w=frame.clientWidth,h=frame.clientHeight;
    const k=Math.min(w/im.naturalWidth,h/im.naturalHeight)*scale;
    const mx=Math.max(0,(k*im.naturalWidth-w)/2),my=Math.max(0,(k*im.naturalHeight-h)/2);
    dx=clamp(dx,-mx,mx);dy=clamp(dy,-my,my);
    im.style.transform='translate3d('+dx+'px,'+dy+'px,0) scale('+scale+')';
    if(zoomed&&im.dataset.original&&!requested&&im.getAttribute('src')!==im.dataset.original){
       const seq=stamp,full=new Image();requested=full;
       full.onload=async()=>{
          try{await full.decode()}catch{}
          if(seq!==stamp||im!==image())return;
          full.draggable=false;full.alt=im.alt;full.dataset.original=im.dataset.original;
          full.style.transform=im.style.transform;frame.replaceChildren(full);update();
       };
       full.onerror=()=>{if(seq===stamp)requested=null};
       full.src=im.dataset.original;
    }
  }
  function reset(animate=false){
    stamp++;scale=1;dx=dy=0;start=tap=requested=null;touch.clear();update(animate);
  }
  function zoom(n,x=0,y=0,animate=false){
    if(!image())return;
    n=clamp(n,1,5);
    const f=n/scale;
    dx=x-(x-dx)*f;dy=y-(y-dy)*f;scale=n;
    if(scale<1.008)scale=1;
    update(animate);
  }
  function toggle(x=0,y=0){
    if(scale>1.001)reset(true);
    else zoom(2.35,x,y,true);
  }
  function position(e){
    const r=frame.getBoundingClientRect();
    return [e.clientX-r.x-r.width/2,e.clientY-r.y-r.height/2];
  }
  function pair(){
    const [a,b]=touch.values();
    return b?[(a[0]+b[0])/2,(a[1]+b[1])/2,Math.max(4,Math.hypot(a[0]-b[0],a[1]-b[1]))]:null;
  }
  frame.onpointerdown=e=>{
    if(e.button!==0||!image())return;
    const pos=position(e);
    touch.set(e.pointerId,pos);
    frame.setPointerCapture(e.pointerId);
    start=touch.size===1?[...pos,performance.now()]:null;
    if(touch.size>1)tap=null;
    frame.classList.remove('ease');
  };
  frame.onpointermove=e=>{
    const prev=touch.get(e.pointerId);if(!prev)return;
    const before=pair(),p=position(e);
    touch.set(e.pointerId,p);
    const after=pair();
    if(before&&after){
      dx+=after[0]-before[0];dy+=after[1]-before[1];
      zoom(scale*after[2]/before[2],after[0],after[1]);
    }else if(scale>1.001){
      dx+=p[0]-prev[0];dy+=p[1]-prev[1];update();
    }
  };
  frame.onpointerup=e=>{
    if(!touch.delete(e.pointerId)||touch.size||!start)return;
    const [x,y]=position(e),[sx,sy,t]=start;start=null;
    const now=performance.now(),dist=Math.hypot(x-sx,y-sy);
    if(dist<=8&&now-t<420){
       if(tap&&now-tap[2]<325&&Math.hypot(x-tap[0],y-tap[1])<36){tap=null;toggle(x,y)}
       else tap=[x,y,now];
       return;
    }
    tap=null;
    if(scale<=1.001&&Math.abs(x-sx)>Math.max(42,Math.abs(y-sy)*1.7))step(x>sx?1:-1);
  };
  frame.onpointercancel=frame.onlostpointercapture=e=>{
    if(touch.delete(e.pointerId))start=tap=null;
  };
  frame.addEventListener('wheel',e=>{
    e.preventDefault();const [x,y]=position(e);
    zoom(scale*Math.exp(-clamp(e.deltaY,-180,180)*.0026),x,y);
  },{passive:false});
  window.addEventListener('resize',()=>update());
  // Chromium can withhold the synthetic click immediately following a pinch.
  let pressed=null,viaPointer=-1000;
  control.onpointerdown=e=>{
    pressed=e.pointerType==='touch'&&e.isPrimary?[e.pointerId,e.clientX,e.clientY]:null;
  };
  control.onpointercancel=()=>{pressed=null};
  control.onpointerup=e=>{
    const p=pressed;pressed=null;
    if(!p||p[0]!==e.pointerId||Math.hypot(e.clientX-p[1],e.clientY-p[2])>12)return;
    viaPointer=performance.now();toggle();
  };
  control.onclick=e=>{
    if(e.detail===0||performance.now()-viaPointer>590)toggle();
  };
  return {reset,active:()=>scale>1.001,key:k=>{
    if(k==='+'||k==='=')zoom(scale*1.45,0,0,true);
    else if(k==='-')zoom(scale/1.45,0,0,true);
    else if(k==='0')reset(true);
    else if(scale>1.001&&k.startsWith('Arrow')&&image()){
      const w=frame.clientWidth*.12,h=frame.clientHeight*.12;
      const im=image(),{naturalWidth:a,naturalHeight:b}=im;
      const f=Math.min(frame.clientWidth/a,frame.clientHeight/b)*scale;
      if(k==='ArrowLeft'&&a*f>frame.clientWidth+1)dx+=w;
      else if(k==='ArrowRight'&&a*f>frame.clientWidth+1)dx-=w;
      else if(k==='ArrowUp'&&b*f>frame.clientHeight+1)dy+=h;
      else if(k==='ArrowDown'&&b*f>frame.clientHeight+1)dy-=h;
      else return false;
      update(true);
    }
    else return false;
    return true;
  }};
}

