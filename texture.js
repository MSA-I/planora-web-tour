'use strict';
// WebGL always keeps the smaller, whole sphere for motion and failure recovery.
// A bounded array texture overlays the visible native-resolution cells at rest.
const DetailGPU=(()=>{
 const fragment=`#version 300 es
 precision highp float;
 precision highp sampler2DArray;
 precision highp usampler2D;
 in vec2 pos;
 out vec4 color;
 uniform sampler2D pano;
 uniform sampler2D panoPrev;
 uniform sampler2DArray detail;
 uniform usampler2D addresses;
 uniform vec4 lens;
 uniform float rotation;
 uniform float crossFadeAlpha;
 uniform vec2 grid;
 void main(){
  vec2 xy=pos*lens.xy;
  float side=cos(lens.w)-xy.y*sin(rotation);
  float up=sin(lens.w)+xy.y*cos(rotation);
  float lon=atan(xy.x,side)+lens.z;
  float lat=atan(up,length(vec2(xy.x,side)));
  vec2 uv=vec2(.5+lon*.15915494309,.5-lat*.31830988618);
  vec2 dx=dFdx(uv),dy=dFdy(uv);
  dx.x-=round(dx.x);dy.x-=round(dy.x);
  // Each unit of longitude covers cos(latitude) times the surface arc at
  // the equator. Use that physical footprint for filtering and LOD selection
  // so a steep view retains sharp edges near the ceiling and the floor.
  vec2 metric=vec2(max(0.,cos(lat)),1.);
  dx*=metric;dy*=metric;
  vec4 cur=textureGrad(pano,uv,dx,dy);
  vec4 prv=textureGrad(panoPrev,uv,dx,dy);
  color=mix(prv,cur,crossFadeAlpha);
  if(grid.x>0.){
    vec2 pt=vec2(fract(uv.x),clamp(uv.y,0.,.99999994))*grid;
    int layer=int(texelFetch(addresses,ivec2(pt),0).r)-1;
    if(layer>=0){
      vec2 scale=grid*(1024./1040.);
      vec2 st=(fract(pt)*1024.+8.)/1040.;
      vec4 hi=textureGrad(detail,vec3(st,float(layer)),dx*scale,dy*scale);
      float rho=max(length(dx*scale),length(dy*scale))*1040.;
      color=mix(hi,color,smoothstep(3.1,5.5,rho));
    }
  }
 }`;
 function cells(sx,sy,yaw,pitch,r,cols,rows,capacity){
  const seen=new Map(),c=Math.cos(pitch),s=Math.sin(pitch),ia=1/(2*Math.PI);
  for(let j=-16;j<=16;j++){
    const y=j*sy/16,side=c-y*Math.sin(r),up=s+y*Math.cos(r);
    for(let i=-21;i<=21;i++){
      const x=i*sx/21;
      const u=(1.5+(Math.atan2(x,side)+yaw)*ia)%1;
      const v=.5-Math.atan2(up,Math.sqrt(x*x+side*side))/Math.PI;
      const cell=Math.min(rows-1,Math.floor(v*rows))*cols+Math.floor(u*cols);
      const cost=(i/21)**2+(j/16)**2;
      // Count projected area, favouring the current centre of attention.
      // Near the poles a full ring of 16 tiles can occupy just a few pixels.
      seen.set(cell,(seen.get(cell)||0)+1/(.085+cost));
    }
  }
  return [...seen.keys()].sort((a,b)=>seen.get(b)-seen.get(a)).slice(0,capacity);
 }
 function create(gl,program,load,draw){
   const grid=gl.getUniformLocation(program,'grid');
   const array=gl.createTexture(),map=gl.createTexture();
   const compact=matchMedia('(pointer:coarse)').matches || navigator.deviceMemory<=4;
   const capacity=compact?16:28, side=1040;
   const data=new Uint8Array(16*8);
   const slots=new Array(capacity).fill(-1);
   let name='',cols=0,rows=0,epoch=0,timer,previous='',pending=0,queue=[],inUse=new Set();
   const loaded=new Set(),failed=new Set(),retries=new Set();
   let available=!!HOUSE.detail&&Object.values(HOUSE.detail).some(w=>w>0);
   gl.activeTexture(gl.TEXTURE1);
   gl.bindTexture(gl.TEXTURE_2D_ARRAY,array);
   gl.uniform1i(gl.getUniformLocation(program,'detail'),1);
   gl.texStorage3D(gl.TEXTURE_2D_ARRAY,available?3:1,gl.RGBA8,available?side:1,available?side:1,available?capacity:1);
   if(gl.getError()!==gl.NO_ERROR){
      available=false;
      gl.bindTexture(gl.TEXTURE_2D_ARRAY,gl.createTexture());
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY,1,gl.RGBA8,1,1,1);
   }
   gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
   gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
   gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
   gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
   gl.activeTexture(gl.TEXTURE2);
   gl.bindTexture(gl.TEXTURE_2D,map);
   gl.uniform1i(gl.getUniformLocation(program,'addresses'),2);
   gl.texStorage2D(gl.TEXTURE_2D,1,gl.R8UI,16,8);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.NEAREST);
   gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.NEAREST);
   gl.activeTexture(gl.TEXTURE0);
   function publish(){
     gl.activeTexture(gl.TEXTURE2);
     gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,16,8,gl.RED_INTEGER,gl.UNSIGNED_BYTE,data);
     gl.activeTexture(gl.TEXTURE0);
     document.body.dataset.tiles=String(loaded.size);
   }
   function select(id){
      epoch++;clearTimeout(timer);previous='';
      name=id;cols=available?(HOUSE.detail[id]||0)/1024:0;rows=cols/2;
      gl.uniform2f(grid,cols,rows);
      loaded.clear();failed.clear();retries.clear();queue=[];inUse.clear();
      slots.fill(-1);data.fill(0);publish();
      document.body.dataset.detail=cols?'loading':'base';
   }
   function locate(cell){return (cell%cols)+Math.floor(cell/cols)*16}
   const canvases=[520,260].map(n=>{
      let el=document.createElement('canvas');el.width=n;el.height=n;
      const ctx=el.getContext('2d',{alpha:false});ctx.imageSmoothingEnabled=true;
      ctx.imageSmoothingQuality='medium';return ctx;
   });
   function store(cell,image){
      let slot=slots.indexOf(-1);
      if(slot===-1)slot=slots.findIndex(k=>!inUse.has(k));
      if(slot===-1)return;
      const old=slots[slot];
      if(old!==-1){data[locate(old)]=0;loaded.delete(old)}
      gl.activeTexture(gl.TEXTURE1);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,0,0,0,slot,side,side,1,gl.RGBA,gl.UNSIGNED_BYTE,image);
      let source=image;
      canvases.forEach((ctx,i)=>{
         const n=ctx.canvas.width;ctx.drawImage(source,0,0,n,n);source=ctx.canvas;
         gl.texSubImage3D(gl.TEXTURE_2D_ARRAY,i+1,0,0,slot,n,n,1,gl.RGBA,gl.UNSIGNED_BYTE,source);
      });
      gl.activeTexture(gl.TEXTURE0);
      if(gl.getError()!==gl.NO_ERROR)throw new Error('Texture upload failed');
      loaded.add(cell);slots[slot]=cell;data[locate(cell)]=slot+1;
      publish();draw();
   }
   const active=new Set();
   async function fetchTile(cell,serial){
     const key='tiles/'+name+'/'+cell;
     try{
       const uri=await load(key,false);
       if(serial!==epoch||!inUse.has(cell))return;
       const im=new Image();im.src=uri;await im.decode();
       if(serial!==epoch||!inUse.has(cell)||gl.isContextLost())return;
       if(im.width!==side||im.height!==side)throw new Error('Invalid texture dimensions');
       store(cell,im);
     }catch(err){
       if(serial===epoch&&inUse.has(cell)){
          if(HOUSE.web&&!retries.has(cell)){
             retries.add(cell);queue.push(cell);
          }else{failed.add(cell);console.warn('Panorama tile',key,err)}
       }
     }finally{active.delete(serial+'-'+cell);pending--;pump()}
   }
   function pump(){
     while(pending<(compact?2:3) && queue.length){
        const cell=queue.shift(),key=epoch+'-'+cell;
        if(loaded.has(cell)||failed.has(cell)||active.has(key))continue;
        active.add(key);pending++;fetchTile(cell,epoch);
     }
     if(cols&&!timer&&!pending&&!queue.length){
       document.body.dataset.detail=failed.size?'partial':'ready';
     }
   }
   function request(sx,sy,yaw,pitch,r){
     if(!cols)return;
     const id=[sx,sy,yaw,pitch].join(' ');
     if(id===previous)return;
     previous=id;clearTimeout(timer);queue=[];
     document.body.dataset.detail='loading';
     timer=setTimeout(()=>{
       timer=0;
       const order=cells(sx,sy,yaw,pitch,r,cols,rows,capacity);
       inUse=new Set(order);
       queue=order.filter(k=>!loaded.has(k));
       pump();
     },115);
   }
   return {select,request};
 }
 return {create,fragment,cells};
})();
