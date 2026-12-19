'use strict';
function houseAlbum(entries,scenes,current,go,closePanel,sharePhoto){
 const $=id=>document.getElementById(id);
 if(!entries.length)return;
 const dialog=$('photoPanel'),rail=$('photoRail');
 // Open the adjoining area in the album when there is no still at this station.
 const nearby={entry:'living',stairs:'landing',guestpass:'guest',gallery:'landing',hall:'suite',
   suiteview:'suite',study:'east',easthall:'bath',laundry:'bath'};
 const list=[],small=matchMedia('(prefers-reduced-motion: reduce)');
 let index=0,stamp=0,trigger,returnHash='';
 const zoom=photoDetails($('photoImage'),$('photoZoom'),n=>show(index+n));
 function leave(){
    stamp++;zoom.reset();dialog.close();
    $('photoShared').hidden=true;
    if(returnHash&&location.hash.startsWith('#photo/')){
       try{history.replaceState(null,'',returnHash)}catch(e){}
    }
    returnHash='';
    $('photoImage').replaceChildren();
    (trigger?.isConnected&&!trigger.hidden?trigger:$('photos')).focus({preventScroll:true});
 }
 function show(n){
    const g=++stamp;zoom.reset();
    index=((n%entries.length)+entries.length)%entries.length;
    const info=entries[index],room=scenes[info.scene];
    $('photoShared').hidden=true;
    if(sharePhoto&&returnHash){
       try{history.replaceState(null,'','#photo/'+info.id)}catch(e){}
    }
    $('photoName').textContent=info.name;
    $('photoNumber').textContent=HOUSE.floors[room.floor].name+'  ·  \u2066'+String(index+1).padStart(2,'0')+' / '+entries.length+'\u2069';
    $('photoFile').href='photos/'+info.id+'.jpg';
    $('toRoom').textContent='לסיור · '+room.name;
    $('photoImage').setAttribute('aria-busy','true');
    $('photoImage').style.opacity='.28';
    $('photoZoom').disabled=true;
    const img=new Image();img.alt=info.alt||info.name;img.draggable=false;img.dataset.original='photos/'+info.id+'.jpg';
    img.onload=async()=>{
       try{await img.decode()}catch(e){}
       if(g!==stamp)return;
       $('photoImage').replaceChildren(img);$('photoImage').style.opacity='1';
       $('photoImage').removeAttribute('aria-busy');$('photoZoom').disabled=false;
    };
    img.onerror=()=>{
       if(g!==stamp)return;
       const small='photos/screen/'+info.id+'.jpg';
       if(info.screen&&!img.dataset.retried){
         img.dataset.retried='1';
         img.src=img.getAttribute('src')===small?img.dataset.original:small;
         return;
       }
       const retry=document.createElement('button');
       retry.type='button';retry.className='glass';retry.textContent='טעינת התמונה מחדש';
       retry.onclick=()=>show(index);
       $('photoImage').replaceChildren(retry);$('photoImage').style.opacity='1';
       $('photoImage').removeAttribute('aria-busy');
    };
    const pixels=Math.min(devicePixelRatio||1,2)*Math.max(innerWidth,innerHeight);
    img.src='photos/'+(info.screen&&pixels<=info.screen*1.12?'screen/':'')+info.id+'.jpg';
    list.forEach((b,i)=>b.setAttribute('aria-current',String(i===index)));
    list[index].scrollIntoView({inline:'center',block:'nearest',behavior:small.matches?'instant':'smooth'});
 }
 entries.forEach((info,i)=>{
    const button=document.createElement('button');
    const thumb=new Image();
    button.title=info.name;thumb.alt=info.name;
    thumb.draggable=false;thumb.loading='lazy';thumb.src='photos/thumbs/'+info.id+'.jpg';
    button.append(thumb);button.onclick=()=>show(i);rail.append(button);list.push(button);
 });
 $('photos').hidden=false;
 function open(photo,source){
    trigger=source||$('photos');closePanel();
    if(!dialog.open){returnHash=location.hash;dialog.showModal()}
    const scene=current();
    let first=entries.findIndex(x=>photo?x.id===photo:x.scene===scene);
    if(first<0&&nearby[scene])first=entries.findIndex(x=>x.scene===nearby[scene]);
    show(Math.max(first,0));
 }
 if(sharePhoto){
    $('photoShare').hidden=false;
    $('photoShare').onclick=()=>sharePhoto(entries[index]);
 }
 $('photos').onclick=()=>open();
 $('photoClose').onclick=leave;
 dialog.oncancel=e=>{e.preventDefault();if(zoom.active())zoom.reset(true);else leave()};
 $('photoPrev').onclick=()=>show(index-1);$('photoNext').onclick=()=>show(index+1);
 $('toRoom').onclick=()=>{
    const selected=entries[index];leave();
    go(selected.scene,selected.target||null);
 };
 dialog.onkeydown=e=>{
    if(e.altKey||e.metaKey||e.ctrlKey)return;
    if(zoom.key(e.key)){e.preventDefault();return}
    if(e.key==='ArrowLeft')show(index+1);
    else if(e.key==='ArrowRight')show(index-1);
    else if(e.key==='Home')show(0);
    else if(e.key==='End')show(entries.length-1);
    else return;
    e.preventDefault();
 };
 return open;
}
