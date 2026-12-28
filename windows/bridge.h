#pragma once

// WebView2 runs this in the local game's main document after it has loaded.
static constexpr wchar_t RoomBridge[]=LR"webview(
(() => {
  'use strict'
  const api=window.chrome.webview
  const post=msg=>api.postMessage(msg)
  if(typeof canTravel!=='function'||typeof jelly!=='function'||typeof takeOutside!=='function'||
     typeof backHome!=='function'||typeof paintTag!=='function'||!Array.isArray(miniKinds)||
     typeof W!=='number'||W<88||typeof g!=='object')return 'unsupported'
  const width=88,height=108,sheet=new Uint32Array(W*height)
  const rows=Array.from({length:height},(_,y)=>sheet.subarray(y*W,y*W+width))
  const tag=document.createElement('canvas')
  let shared,origin=0,lastCheckAt=-1000,fromPointer=false,tagKey=''
  const normalReturn=backHome,normalTrip=takeOutside
  // The original page still owns the clock, inventory, saved game and colours.
  function frame(showName){
    if(away!=='winD'||!shared)return
    t=performance.now();now=Date.now()
    if(t-lastCheckAt>=220){lastCheckAt=t;check()}
    if(away!=='winD')return
    const old=pixels,a=ox,b=oy,ms=t-origin,phase=ms%12000
    try{
      pixels=sheet;ox=oy=0
      for(const row of rows)row.fill(0)
      jelly(44,91-(phase<700?round(9*abs(sin(phase*PI/350))):0),
        {hue:g.hue,blink:ms%3850<155,look:round(.8*sin(ms/1650)),mood:0,
         squash:.16*sin(ms/450),dirt:darkness(g,now),sick:ill(g,now)},1.72)
      const clock=focusPhase(g,now)
      if(clock.remaining){
        box(24,94,40,12,'fffbea','ad8159',3)
        const c=clock.mode==='break'?'2c836f':'af5540'
        showTime(clock.remaining).split('').forEach((v,i)=>{
          if(v===':'){dot(44,98,c);dot(44,101,c)}
          else num(30+7*i,97,+v,c,1)
        })
      }
      for(let y=0;y<height;y++)shared.set(rows[y],y*width)
    }finally{pixels=old;ox=a;oy=b}
    showName=showName&&isNamed()
    if(showName){
      const key=g.name+'|'+g.gender
      if(key!==tagKey){
        paintTag(tag,{width:124,height:62,under:false,tip:31},2)
        const d=tag.getContext('2d').getImageData(0,0,248,124)
        shared.set(new Uint32Array(d.data.buffer),width*height)
        tagKey=key
      }
    }
    post(showName?'named':'frame')
  }
  api.addEventListener('sharedbufferreceived',event=>{
    shared=new Uint32Array(event.getBuffer())
    if(shared.length!==width*height+248*124){shared=null;post('failed');return}
    miniKinds.push('winD')
    const preview=!!event.additionalData?.preview
    // The page has already loaded its save. Later generations also start at 'start'.
    if(preview&&g.stage==='start'&&g.generation===0){
      now=Date.now();t=performance.now();g.stage='name';g.gender=1;g.name='桃冻'
      g.hue=4;g.music=false;arrive(g,now);show('');settle('rug',true)
      pet.untilWake=now+3600000;pet.nextAct=t+3600000;pet.nextTalk=t+3600000
      save(g);redraw()
    }
    // A pointer release and a key press use the same original canTravel() rules.
    window.addEventListener('pointerup',()=>{
      fromPointer=true
      setTimeout(()=>{fromPointer=false},0)
    },true)
    window.addEventListener('keydown',e=>{
      if(e.code!=='KeyD'&&e.key?.toLowerCase()!=='d')return
      fromPointer=false
      if(e.repeat||e.isComposing||e.keyCode===229||e.ctrlKey||e.altKey||e.metaKey||
         e.target?.isContentEditable||e.target?.matches?.('input,textarea,select')){
        e.stopImmediatePropagation();return
      }
      if(drag)return
      if(away==='winD'&&panel){e.preventDefault();e.stopImmediatePropagation();backHome();return}
    },true)
    takeOutside=function(){
      if(!shared)return normalTrip()
      if(!canTravel())return false
      cancelNameGesture();wake();stopActivity()
      pet.move=null;pet.at='rest';away='winD';++trip
      origin=performance.now();lastCheckAt=-1000
      post(fromPointer?'drop':'out')
      frame(false)
      return true
    }
    backHome=function(close=true){
      const native=away==='winD'
      normalReturn(close)
      if(native){
        last=-1000
        post('home')
      }
    }
    api.addEventListener('message',e=>{
      try{
        if(e.data==='home'){if(away==='winD')backHome();else post('home')}
        if(e.data==='tick'||e.data==='name')frame(e.data==='name')
      }catch(err){if(away==='winD')backHome();post('failed')}
    })
    post('ready')
  },{once:true})
  return 'loaded'
})()
)webview";
