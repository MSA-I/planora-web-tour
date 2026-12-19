'use strict';
(() => {
const $=id=>document.getElementById(id);
const scenes=HOUSE.scenes, codes=Object.keys(scenes), floors=HOUSE.floors;
const rad=Math.PI/180, clamp=(x,a,b)=>Math.min(Math.max(x,a),b);
const screen=$('stage');let canvas=$('panorama');
let yaw=0,pitch=0,fov=79,zoom=1,scene,mode='',floor,generation=0,queued=false,ready=false;
let steps=[],tipsShown=false,imageRef,crossFadeAlpha=1,crossFadePrevTex=null,crossFadeStart=0,crossFadeDuration=300;
const fast = !matchMedia('(prefers-reduced-motion: reduce)').matches;
const pointers=new Map(), dataCache=new Map(), waiting=new Map();
function direct(){
 const [id,...values]=location.hash.substring(1).split('/');
 if($('linkBox').open)$('linkBox').close();
 if($('photoPanel').open)$('photoClose').click();
 const photo=id==='photo'&&values.length===1&&HOUSE.album?.find(item=>item.id===values[0]);
 if(photo)return go(photo.scene,false,photo.target||null,false,photo.id);
 if(!Object.hasOwn(scenes,id))return go(codes[0]);
 const requested=values.map(Number);
 const valid=values.length===3&&values.every(x=>/^-?\d{1,3}(?:\.\d{1,2})?$/.test(x))&&
    requested[0]>=0&&requested[0]<=360&&Math.abs(requested[1])<=88&&requested[2]>=32&&requested[2]<=97;
 return go(id,false,valid?requested:null,valid);
}
function opening(s){
  return innerWidth<innerHeight&&s.portrait?s.portrait:[s.yaw,s.pitch,s.fov||79];
}
function viewport(){
  const aspect=innerWidth/innerHeight;
  const h=Math.tan(rad*fov*.5);
  // Cap the vertical view on portrait displays and the horizontal field on ultrawides.
  zoom=h*Math.min(1,aspect*1.38);
  return [zoom,zoom/aspect];
}
// Shift the sensor for architectural views. Blend into free tilt at the poles.
function rotation(b){
 const t=clamp((Math.abs(b)-28)/54,0,1);
 return b*rad*t*t*(3-2*t);
}
function projector(){
  // Left edge of the stored sphere faces -Y, the centre +Y. Yaw increases to the right.
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,preserveDrawingBuffer:true});
  if(!gl)return cpu();
  const program=gl.createProgram();
  function shader(kind,code){
     const sh=gl.createShader(kind); gl.shaderSource(sh,code);gl.compileShader(sh);
     if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(sh));
     gl.attachShader(program,sh);
  }
  shader(gl.VERTEX_SHADER,'#version 300 es\nout vec2 pos;void main(){vec2 v=vec2((gl_VertexID<<1)&2,gl_VertexID&2);pos=v*2.-1.;gl_Position=vec4(pos,0.,1.);}');
  shader(gl.FRAGMENT_SHADER,DetailGPU.fragment);
  gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  const lens=gl.getUniformLocation(program,'lens'), rolloff=gl.getUniformLocation(program,'rotation'), tex=gl.createTexture(), texPrev=gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D,tex);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  gl.bindTexture(gl.TEXTURE_2D,texPrev);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.REPEAT);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
  const aniso=gl.getExtension('EXT_texture_filter_anisotropic');
  if(aniso){gl.texParameterf(gl.TEXTURE_2D,aniso.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(4,gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));gl.bindTexture(gl.TEXTURE_2D,texPrev);gl.texParameterf(gl.TEXTURE_2D,aniso.TEXTURE_MAX_ANISOTROPY_EXT,Math.min(4,gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));}
  gl.bindTexture(gl.TEXTURE_2D,tex);
  const locPanoPrev=gl.getUniformLocation(program,'panoPrev'), locCrossFade=gl.getUniformLocation(program,'crossFadeAlpha');
  const tiles=DetailGPU.create(gl,program,load,draw);
  return {
   set(image,id){
     if(id&&imageRef&&imageRef!==image){crossFadePrevTex=texPrev;crossFadeAlpha=1;crossFadeStart=performance.now();gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,texPrev);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,imageRef);gl.generateMipmap(gl.TEXTURE_2D);}
     tiles.select(id);gl.activeTexture(gl.TEXTURE0);
     const constrain=matchMedia('(pointer:coarse)').matches||navigator.deviceMemory<=4;
     const max=Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE),constrain?4096:8192);
     if(image.width>max)image=scale(image,max);
     gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
     gl.generateMipmap(gl.TEXTURE_2D);
   },
   paint(sx,sy,r){
     resize(Math.min(devicePixelRatio||1,2,4096/Math.max(innerWidth,innerHeight)));
     gl.viewport(0,0,canvas.width,canvas.height);
     if(crossFadePrevTex){const t=performance.now()-crossFadeStart;crossFadeAlpha=Math.max(0,1-t/crossFadeDuration);gl.activeTexture(gl.TEXTURE3);gl.bindTexture(gl.TEXTURE_2D,texPrev);gl.uniform1i(locPanoPrev,3);gl.uniform1f(locCrossFade,crossFadeAlpha);if(crossFadeAlpha<=0)crossFadePrevTex=null;}else gl.uniform1f(locCrossFade,1.0);
     gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);
     gl.uniform1f(rolloff,r);gl.uniform4f(lens,sx,sy,yaw*rad,pitch*rad);gl.drawArrays(gl.TRIANGLES,0,3);
     tiles.request(sx,sy,yaw*rad,pitch*rad,r);
   }
  };
}
function scale(img,w){
 const t=document.createElement('canvas');t.width=w;t.height=w/2;
 const ctx=t.getContext('2d');ctx.imageSmoothingQuality='high';ctx.drawImage(img,0,0,w,w/2);return t;
}
function resize(d){
 const w=Math.round(innerWidth*d),h=Math.round(innerHeight*d);
 if(canvas.width!==w || canvas.height!==h){canvas.width=w;canvas.height=h;}
}
// Raster path for browsers without WebGL 2. Keep movement responsive, then
// refine just the cells visible in the new view. No 16K canvas is allocated.
function cpu(){
 const ctx=canvas.getContext('2d',{alpha:false});
 const compact=matchMedia('(pointer:coarse)').matches||navigator.deviceMemory<=4;
 const capacity=compact?16:26;
 let base,cw,ch,id,cols=0,revision=0,previous='',timer,last=0,out,level=0;
 const cache=new Map();
 function pixels(image,w,h){
   const buf=document.createElement('canvas');buf.width=w;buf.height=h;
   const c=buf.getContext('2d',{alpha:false,willReadFrequently:true});
   c.imageSmoothingQuality='high';c.drawImage(image,0,0,w,h);
   const texels=c.getImageData(0,0,w,h).data;
   buf.width=buf.height=1;
   return texels;
 }
 function raster(view,limit,quick,detail){
   const [sx,sy,az,b,r]=view;
   resize(Math.min(devicePixelRatio||1,2,Math.sqrt(limit/(innerWidth*innerHeight))));
   const w=canvas.width,h=canvas.height;
   if(!out||out.width!==w||out.height!==h)out=ctx.createImageData(w,h);
   const dst=out.data,pack=new Uint32Array(dst.buffer),flat=new Uint32Array(base.buffer);
   const c=Math.cos(b),s=Math.sin(b),cr=Math.cos(r),sr=Math.sin(r);
   const a=1/(Math.PI*2),y0=1.5+az*a,rows=cols/2;
   const tile=level?1024/level:0,pad=level?8/level:0,side=tile+pad*2;
   for(let j=0,n=0;j<h;j++){
     const y=(1-(j+.5)*2/h)*sy,f=c-sr*y,up=s+cr*y;
     for(let k=0;k<w;k++,n++){
       const x=((k+.5)*2/w-1)*sx;
       const u=(y0+Math.atan2(x,f)*a)%1;
       const v=clamp(.5-Math.atan2(up,Math.sqrt(x*x+f*f))/Math.PI,0,.999999999);
       if(quick){pack[n]=flat[(v*ch|0)*cw+(u*cw|0)];continue}
       const tx=u*cols|0,ty=v*rows|0,hit=detail&&cache.get(ty*cols+tx);
       const src=hit||base,stride=hit?side:cw;
       const px=hit?(u*cols-tx)*tile+pad-.5:u*cw-.5;
       const py=hit?(v*rows-ty)*tile+pad-.5:clamp(v*ch-.5,0,ch-1.00001);
       const ix=Math.floor(px),iy=Math.floor(py),fx=px-ix,fy=py-iy;
       const l=4*(iy*stride+(ix<0?stride-1:ix)),m=4*(iy*stride+(ix+1===stride?0:ix+1));
       const bl=l+4*stride,bm=m+4*stride;
       const z=n*4;
       for(let q=0;q<3;q++){
         const top=src[l+q]+fx*(src[m+q]-src[l+q]);
         const bottom=src[bl+q]+fx*(src[bm+q]-src[bl+q]);
         dst[z+q]=top+fy*(bottom-top);
       }
       dst[z+3]=255;
     }
   }
   ctx.putImageData(out,0,0);
 }
 async function refine(view,serial){
   if(serial!==revision)return;
   const [sx,sy,az,b,r]=view;
   const limit=2200000;
   const width=innerWidth*Math.min(devicePixelRatio||1,2,Math.sqrt(limit/(innerWidth*innerHeight)));
   const ratio=1024*cols*sx/(Math.PI*width);
   const mip=ratio>5.7?4:ratio>2.8?2:1;
   if(mip!==level){cache.clear();level=mip}
   const chosen=cols?DetailGPU.cells(sx,sy,az,b,r,cols,cols/2,capacity):[];
   for(const key of cache.keys())if(!chosen.includes(key))cache.delete(key);
   const queue=chosen.filter(t=>!cache.has(t));
   if(queue.length&&out.width<width*.68)raster(view,900000,false,false);
   const key=id;
   async function take(){
      while(serial===revision&&queue.length){
        const cell=queue.shift(),path='tiles/'+key+'/'+cell;
        for(let attempt=0;attempt<(HOUSE.web?2:1);attempt++){
          try{
            const uri=await load(path,false);
            if(serial!==revision)return;
            const im=new Image();im.src=uri;await im.decode();
            if(serial!==revision)return;
            if(im.naturalWidth!==1040||im.naturalHeight!==1040)throw new Error('Invalid cell');
            cache.set(cell,pixels(im,1040/mip,1040/mip));break;
          }catch(e){if(serial!==revision)return}
        }
      }
   }
   await Promise.all([take(),take()]);
   if(serial!==revision)return;
   raster(view,limit,false,cache.size>0);
   document.body.dataset.tiles=String(cache.size);
   document.body.dataset.cpu=cache.size===chosen.length?(cols?'ready':'base'):'partial';
 }
 return {
   set(image,name){
     ++revision;clearTimeout(timer);cache.clear();previous='';id=name;
     document.body.dataset.detail='fallback';document.body.dataset.tiles='0';
     cw=Math.min(4096,image.width);ch=cw/2;
     cols=(HOUSE.detail?.[name]||0)/1024;
     base=pixels(image,cw,ch);
   },
   paint(sx,sy,r){
     const view=[sx,sy,yaw*rad,pitch*rad,r],held=pointers.size>0;
     const key=[...view,innerWidth,innerHeight,devicePixelRatio,held].join('/');
     if(previous===key)return;
     const now=performance.now(),quick=held||!!previous&&now-last<105;
     last=now;previous=key;
     const serial=++revision;
     clearTimeout(timer);
     document.body.dataset.cpu='loading';
     raster(view,quick?160000:1050000,quick,false);
     if(!held&&id)timer=setTimeout(()=>refine(view,serial),125);
   }
 };
}
function rendererForBrowser(){
 try{return projector()}
 catch(e){
   // Some drivers expose WebGL but decline the shader or an allocation.
   const clean=canvas.cloneNode();canvas.replaceWith(clean);canvas=clean;
   return cpu();
 }
}
let renderer=rendererForBrowser();
function paint(){
 queued=false;
 if(!ready)return;
 const [sx,sy]=viewport();
 const r=rotation(pitch),s=Math.sin(r),c=Math.cos(r);
 const scale=Math.cos(pitch*rad-r), offset=Math.sin(pitch*rad-r);
 renderer.paint(sx,sy,r);
 const occupied=[];
 for(const [el,d,b,p] of steps){
   const a=(b-yaw)*rad,z=p*rad;
   const lat=Math.cos(z),f=lat*Math.cos(a),y=Math.sin(z),denom=f*c+y*s;
   const px=innerWidth*.5*(1+lat*Math.sin(a)*scale/(denom*sx));
   const py=innerHeight*.5*(1-((y*c-f*s)*scale/denom-offset)/sy);
   el.hidden=!!mode||denom<.01||px<36||py<66||px>innerWidth-36||py>innerHeight-55||
     (py>innerHeight-100 && Math.abs(px-innerWidth*.5)<185)||
     (px<80 && Math.abs(py-innerHeight/2)<105)||occupied.some(([u,v])=>Math.hypot(u-px,v-py)<48);
   if(!el.hidden){
      el.style.left=px+'px';el.style.top=py+'px';
      const inset=innerWidth<645?65:86;
      el.lastElementChild.style.setProperty('--shift',(clamp(px,inset,innerWidth-inset)-px)+'px');occupied.push([px,py]);
      if(d)el.firstElementChild.style.transform='rotate('+clamp((px/innerWidth-.5)*100,-50,50)+'deg)';
   }
 }
 const cone=$('cone');if(cone)cone.setAttribute('transform','rotate('+yaw+')');
}
function draw(){
 pitch=clamp(pitch,-88,88);fov=clamp(fov,32,innerWidth<innerHeight?81:97);
 yaw=((yaw%360)+360)%360;
 if(!queued){queued=true;requestAnimationFrame(paint);}
}
function load(asset,cache=true){
 if(HOUSE.web)return Promise.resolve((cache?'spheres/':'')+asset+'.jpg');
 if(dataCache.has(asset))return Promise.resolve(dataCache.get(asset));
 // Script tags keep the viewer usable when opened from disk with file://.
 if(waiting.has(asset))return waiting.get(asset);
 const work=new Promise((resolve,reject)=>{
    const el=document.createElement('script');
    el.src=(cache?'spheres/':'')+asset+'.js';el.async=true;
    el.onerror=()=>{el.remove();reject(new Error(asset))};
    el.onload=()=>{
      el.remove();const data=window.sphereData[asset];delete window.sphereData[asset];
      if(!data){reject(new Error(asset));return;}
      if(cache)dataCache.set(asset,data);
      while(dataCache.size>3)dataCache.delete(dataCache.keys().next().value);
      resolve(data);
    };
    document.head.append(el);
 }).finally(()=>waiting.delete(asset));
 waiting.set(asset,work);return work;
}
window.sphereData=Object.create(null);
// On a hosted tour, allow rotation while the full field downloads. The WebGL
// atlas starts only after the second step, so high detail never starves the base.
const downloaded=new Set();
async function decodeImage(url,priority='auto'){
 const img=new Image();img.fetchPriority=priority;
 img.src=url;await img.decode();
 if(img.width!==2*img.height||!img.naturalWidth)throw new Error('Incomplete spherical image');
 return img;
}
async function fullSphere(id,token,priority='high'){
 const path=await load(id);
 try{return await decodeImage(path,priority)}
 catch(e){
   if(!HOUSE.web||token!==generation)throw e;
   await new Promise(done=>setTimeout(done,380));
   if(token!==generation)throw e;
   return decodeImage(path,'high');
 }
}
async function sphere(id,token){
 const small=HOUSE.web&&HOUSE.preview?.[id];
 if(!small)return {img:await fullSphere(id,token)};
 if(downloaded.has(id)){
   try{return {img:await fullSphere(id,token)}}
   catch(e){if(token!==generation)throw e;return {img:await decodeImage(small,'high')}}
 }
 const first=decodeImage(small,'high'),base=fullSphere(id,token,'auto');
 return Promise.any([first.then(img=>({img,base})),base.then(img=>({img}))]);
}
function sharpen(img,id,token){
 if(token!==generation||!ready||scene.id!==id)return;
 imageRef=img;renderer.set(img,id);draw();
}

function label(s){return floors[s.floor].name+' · '+s.name}
async function go(id,travel=false,requested=null,directView=false,photo=null){
 if(!Object.hasOwn(scenes,id))return;
 hideTip();
 const token=++generation;
 closePanel();
 $('progress').textContent='טוען…';
 const timer=setTimeout(()=>{if(token===generation)$('progress').hidden=false},200);
 const s=scenes[id];
 if(!ready){
    $('fade').style.setProperty('--first-photo','url("thumbs/'+id+'.jpg")');
    $('fade').classList.add('poster');
 }
 try{
   const {img,base}=await sphere(id,token);
   if(token!==generation)return;
   if(fast && ready){$('fade').style.opacity='.7';await new Promise(done=>setTimeout(done,140));}
   if(token!==generation)return;
   renderer.set(img,base?'':id);imageRef=img;
   if(base){
     document.body.dataset.detail='preview';
     base.then(next=>{downloaded.add(id);sharpen(next,id,token)},
       ()=>sharpen(img,id,token));
   }else if(HOUSE.web)downloaded.add(id);
   const old=scene;scene=s;
   // The direction of a threshold is often a blank wall on the other side.
   // Use a selected arrival view for the route, except on explicit deep links.
   const pose=travel&&old&&HOUSE.arrivals?.[old.id+'-'+id];
   const [az,el,lens]=requested||(pose&&pose.slice(innerWidth<innerHeight?3:0))||opening(s);
   yaw=az;pitch=el;
   fov=Math.min(lens,innerWidth<innerHeight?81:97);
   floor=s.floor;
   $('title').textContent=s.name;
   $('position').textContent=floors[floor].name+'  ·  \u2066'+String(codes.indexOf(id)+1).padStart(2,'0')+' / '+codes.length+'\u2069';
   document.title=s.name+' · הדמיה אדריכלית · Planora';
   $('sight').replaceChildren();
   steps=s.links.map(([dest,b,p])=>{
     const el=document.createElement('button');el.className='step';el.dataset.to=dest;
     el.setAttribute('aria-label','מעבר אל '+label(scenes[dest]));
     el.innerHTML='<svg><use href="#direction"/></svg><span></span>';
     el.lastChild.textContent=scenes[dest].name;
     el.onclick=()=>go(dest,true);el.onpointerenter=()=>{if(dest&&!dataCache.has(dest))load(dest);};$('sight').append(el);return [el,dest,b,p];
   });
   // The terrace is a dedicated photograph. A camera icon makes the distinction clear.
   if(id==='window'&&HOUSE.album?.some(p=>p.id==='lemon')){
     const button=document.createElement('button');
     button.className='gardenPhoto';button.setAttribute('aria-haspopup','dialog');
     button.setAttribute('aria-label','פתיחת תמונה של פינת הישיבה בגינה');
     button.innerHTML='<svg><use href="#camera"/></svg><span>פינת הישיבה בגינה</span>';
     button.onclick=()=>openAlbum('lemon',button);
     $('sight').append(button);steps.push([button,null,233,-17]);
   }
   try{history.replaceState(null,'','#'+id+(directView?'/'+requested.join('/') : ''))}catch(e){}
   ready=true;paint();
   $('progress').hidden=true;
   requestAnimationFrame(()=>{$('fade').style.opacity=0});
   if($('fade').classList.contains('poster')){
     setTimeout(()=>$('fade').classList.remove('poster'),fast?300:0);
   }
   if(!tipsShown){
     tipsShown=true;
     if(innerWidth<=370)
       $('tip').textContent='גררו כדי להביט סביבכם · עברו בין החדרים בחצים';
     else if(matchMedia('(pointer:coarse)').matches||innerWidth<640)
       $('tip').textContent='גררו כדי להביט סביבכם · געו ב״חדרים״ למעבר';
     $('tip').style.opacity=1;setTimeout(hideTip,5500);
   }
   screen.focus({preventScroll:true});
   if(photo){hideTip();openAlbum(photo)}
 }catch(e){
   if(token===generation){
     $('fade').style.opacity=0;$('progress').hidden=false;
     $('progress').textContent=HOUSE.web?'טעינת המבט נכשלה. אפשר לנסות שוב.':'לא ניתן לטעון את '+s.name+'. יש לפתוח את כל תיקיית הסיור יחד.';
     if(HOUSE.web){
       const retry=document.createElement('button');
       retry.innerText='ניסיון נוסף';retry.className='glass';
       retry.onclick=()=>go(id,travel,requested,directView,photo);$('progress').append(retry);
     }
     console.error(e);
   }
 }finally{clearTimeout(timer)}
}
function hideTip(){$('tip').style.opacity=0;}
const hosted=HOUSE.web&&/^https?:$/.test(location.protocol);
let confirmation;
async function shareLink(path,caption,photo=false){
 const url=location.origin+location.pathname+'#'+path;
 const title=caption+' · בית בשתי קומות · Planora';
 if(navigator.share&&matchMedia('(pointer:coarse)').matches){
   try{await navigator.share({title,url});return}catch(e){if(e.name==='AbortError')return}
 }
 const stillHere=()=>photo?location.hash==='#'+path&&$('photoPanel').open:!$('photoPanel').open;
 try{
   await navigator.clipboard.writeText(url);
   if(!stillHere())return;
   clearTimeout(confirmation);
   $('shared').hidden=$('photoShared').hidden=true;
   const status=$(photo?'photoShared':'shared');
   status.hidden=false;
   confirmation=setTimeout(()=>{status.hidden=true},2300);
 }catch(e){
   if(!stillHere()||$('linkBox').open)return;
   $('linkTitle').textContent=photo?'קישור לתמונה בסיור':'קישור למבט הנוכחי';
   $('viewLink').value=url;$('linkBox').showModal();
   $('viewLink').focus();$('viewLink').select();
 }
}
if(hosted){
  document.body.classList.add('hosted');
  $('share').hidden=false;
  $('share').onclick=()=>{
    if(!ready)return;
    hideTip();closePanel();
    return shareLink(scene.id+'/'+[yaw,pitch,fov].map(n=>Number(n.toFixed(2))).join('/'),scene.name);
  };
  $('viewLink').onclick=()=>$('viewLink').select();
}
function walk(dir){
 if(!ready)return;go(codes[(codes.indexOf(scene.id)+dir+codes.length)%codes.length]);
}
function home(){if(!scene)return;[yaw,pitch,fov]=opening(scene);draw()}
function clean(){
 closePanel();hideTip();
 $('clean').setAttribute('aria-pressed',String(document.body.classList.toggle('clean')));
}
function closePanel(){
 const origin=mode,restore=origin&&$('tray').contains(document.activeElement);
 mode='';$('tray').hidden=true;
 for(const a of ['rooms','plan'])$(a).setAttribute('aria-expanded','false');
 if(restore)$(origin).focus({preventScroll:true});
 draw();
}
function panel(type,f=scene?.floor||'F0',fromKeys=false){
 if(!ready)return;
 hideTip();mode=type;floor=f;
 $('tray').hidden=false;$('cards').scrollTop=0;$('map').scrollTop=0;$('cards').hidden=type!=='rooms';$('map').hidden=type!=='plan';
 for(const a of ['rooms','plan'])$(a).setAttribute('aria-expanded',String(a===type));
 $('floorTabs').replaceChildren();$('cards').replaceChildren();$('map').replaceChildren();
 for(const [k,info] of Object.entries(floors)){
    const tab=document.createElement('button');tab.textContent=info.name;
    tab.setAttribute('aria-pressed',String(k===floor));
    tab.onclick=e=>panel(type,k,e.detail===0);$('floorTabs').append(tab);
 }
 const list=Object.values(scenes).filter(v=>v.floor===floor);
 if(type==='rooms'){
    for(const v of list){
      const el=document.createElement('button');el.className='card';
      const photo=document.createElement('img');
      photo.src='thumbs/'+v.id+'.jpg';photo.alt='';photo.decoding='async';
      const title=document.createElement('span');title.textContent=v.name;
      el.append(photo,title);
      el.setAttribute('aria-current',String(v.id===scene.id));el.onclick=()=>go(v.id);
      $('cards').append(el);
    }
 }else map(list);
 if(fromKeys)$('floorTabs').querySelector('[aria-pressed=true]').focus({preventScroll:true});
 draw();
}
function map(list){
 const info=floors[floor],X=x=>(x-6.38)*50,Y=y=>(8.24-y)*50;
 const xy=([x,y])=>X(x)+','+Y(y);
 const shape=rings=>rings.map(loop=>'M'+loop.map(xy).join(' ')+'Z').join(' ');
 let body='<rect width="720" height="372" rx="12" fill="#342e28"/>';
 for(const poly of info.rooms)body+='<path fill="#625848" stroke="none" fill-rule="evenodd" d="'+shape(poly)+'"/>';
 for(const poly of info.walls)body+='<path fill="#dfd5c5" stroke="none" fill-rule="evenodd" d="'+shape(poly)+'"/>';
 for(const [kind,a,b,w] of info.openings){
    const dx=b[0]-a[0],dy=b[1]-a[1];
    const horiz=Math.abs(dx)>Math.abs(dy);
    const centre=kind==='door'?0:((horiz?a[1]>4.5:a[0]>13)?-1:1)*w/2;
    const offset=v=>[v[0]+(horiz?0:centre),v[1]+(horiz?centre:0)];
    body+='<path stroke="'+(kind==='door'?'#625848':'#b2c7c2')+'" stroke-width="'+(w*50+1)+'" stroke-linecap="butt" d="M'+xy(offset(a))+'L'+xy(offset(b))+'"/>';
 }
 body+=info.interior||'';
 for(const s of list){
   const active=s.id===scene.id;
   body+='<g class="pin" data-place="'+s.id+'" tabindex="0" role="button" aria-label="'+s.name+'" data-id="'+s.id+'" transform="translate('+xy([s.x,s.y])+')"><title>'+s.name+'</title>';
   if(active)body+='<path id="cone" stroke="none" fill="#ffdf99" fill-opacity=".55" d="M0 0L-27 -38Q0 -54 27 -38Z"/>';
    body+='<circle r="24" fill="transparent" stroke="none"/><circle class="dot" r="15.4" fill="'+(active?'#ffd795':'#f3ede2')+'" stroke="#3d332a" stroke-width="1.5"/><text font-family="Arial" font-weight="600" font-size="15.5" y="5.6" fill="#2c231c" text-anchor="middle" stroke="none">'+(codes.indexOf(s.id)+1)+'</text></g>';
 }
 $('map').innerHTML='<svg viewBox="0 0 720 372" aria-label="תכנית הקומה עם נקודות צפייה">'+body+'</svg>';
 for(const a of $('map').querySelectorAll('.pin')){
   a.onclick=()=>go(a.dataset.id);a.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();a.onclick()}};
 }
 const legend=document.createElement('div');legend.className='legend';legend.dir='rtl';
 for(const s of list){
   const option=document.createElement('button');
   option.dataset.place=s.id;
   option.textContent=(codes.indexOf(s.id)+1)+' · '+s.name;
   option.setAttribute('aria-current',String(s.id===scene.id));
   option.onclick=()=>go(s.id);
   legend.append(option);
 }
 $('map').append(legend);
 const highlight=id=>{
    for(const el of $('map').querySelectorAll('[data-place]'))el.classList.toggle('linked',el.dataset.place===id);
 };
 for(const el of $('map').querySelectorAll('[data-place]')){
    el.onmouseenter=el.onfocus=()=>highlight(el.dataset.place);
    el.onmouseleave=el.onblur=()=>highlight('');
 }
}
for(const key of ['rooms','plan'])$(key).onclick=e=>mode===key?closePanel():panel(key,scene?.floor,e.detail===0);
$('dismiss').onclick=closePanel;$('clean').onclick=clean;
$('prev').onclick=()=>walk(-1);$('next').onclick=()=>walk(1);
$('in').onclick=()=>{fov-=7;draw()};$('out').onclick=()=>{fov+=7;draw()};
$('resetView').onclick=home;
if(!document.fullscreenEnabled)$('full').hidden=true;
$('full').onclick=async()=>{
 try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen()}
 catch(e){$('full').hidden=true}
};
document.addEventListener('fullscreenchange',()=>{
 const msg=document.fullscreenElement?'יציאה ממסך מלא':'מסך מלא';
 $('full').title=msg;$('full').setAttribute('aria-label',msg);draw();
});
function span(){
 const [a,b]=pointers.values();return b?Math.max(1,Math.hypot(a.x-b.x,a.y-b.y)):0;
}
canvas.onpointerdown=e=>{
 if(e.button!==0)return;
 hideTip();if(mode){closePanel();return}
 canvas.setPointerCapture(e.pointerId);pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
};
canvas.onpointermove=e=>{
 const prev=pointers.get(e.pointerId);if(!prev)return;
 const old=span();pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
 if(pointers.size===1){
    const rate=zoom*2/(innerWidth*rad);
    yaw-=(e.clientX-prev.x)*rate;pitch+=(e.clientY-prev.y)*rate;
 }else fov*=old/span();
 draw();
};
canvas.onpointerup=canvas.onlostpointercapture=canvas.onpointercancel=e=>{pointers.delete(e.pointerId);draw()};
canvas.onwheel=e=>{e.preventDefault();hideTip();fov+=clamp(e.deltaY*.047,-10,10);draw()};
canvas.ondblclick=()=>{fov=fov>55?48:79;draw()};
window.addEventListener('keydown',e=>{
 if(e.altKey||e.metaKey||e.ctrlKey||$('photoPanel').open||$('linkBox').open)return;
 const angle=fov*.048;
 switch(e.key){
    case 'ArrowLeft':yaw-=angle;break;case 'ArrowRight':yaw+=angle;break;
    case 'ArrowUp':pitch+=angle;break;case 'ArrowDown':pitch-=angle;break;
    case '-':fov+=5;break;case '+':case '=':fov-=5;break;
    case 'PageDown':walk(1);break;case 'PageUp':walk(-1);break;
    case 'Home':home();break;case 'Escape':closePanel();document.body.classList.remove('clean');$('clean').setAttribute('aria-pressed','false');break;
    case 'h':case 'H':clean();break;
    default:return;
 }
 e.preventDefault();hideTip();draw();
});
canvas.addEventListener('webglcontextlost',e=>e.preventDefault());
canvas.addEventListener('webglcontextrestored',()=>{renderer=projector();if(imageRef)renderer.set(imageRef,scene.id);draw()});
window.addEventListener('resize',draw);
window.addEventListener('hashchange',direct);
const openAlbum=houseAlbum(HOUSE.album||[],scenes,()=>scene?.id,(id,target)=>go(id,false,target),closePanel,
    hosted?(entry=>shareLink('photo/'+entry.id,entry.name,true)):null);
direct();
})();
