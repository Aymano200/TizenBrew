/* Packaged native player for the explicitly installed Yoru module.
 * Only narrow AVPlay controls are exposed by the cross-origin bridge.
 * No arbitrary scripting, headers, certificates, proxy or filesystem access.
 */
(function(){
  'use strict';
  var protocol='yoru-avplay-v1',origin='http://127.0.0.1:8081';
  var frame=document.getElementById('module'),player=document.getElementById('player'),controls=document.getElementById('controls');
  var get=function(id){return document.getElementById(id);};
  var av=null,active=null,hideTimer,prepareTimer;
  function validModule(raw){
    try{
      var u=new URL(raw);
      return u.origin===origin&&/^\/module\/gh\/Aymano200\/Yoru(?:@[a-z0-9._-]+)?\/app\/v0\.3\.1\/index\.html$/i.test(decodeURIComponent(u.pathname));
    }catch(e){return false;}
  }
  function source(raw){
    try{
      var u=new URL(raw);
      if(u.href==='http://127.0.0.1:17864/native-test.mp4')return u.href;
      if(u.protocol!=='https:'||u.username||u.password||! /\.(mp4|m4v|m3u8|mpd|webm|mkv|ts)$/i.test(u.pathname))return null;
      if(/(^|\.)ansembed\.net$/i.test(u.hostname)||/\/(embed(?:-|\/|$)|player(?:\/|$))/i.test(u.pathname))return null;
      return u.href;
    }catch(e){return null;}
  }
  function reply(type,value,id){
    frame.contentWindow.postMessage(Object.assign({protocol:protocol,type:type,id:id},value||{}),origin);
  }
  function current(session){return active===session;}
  function api(){try{return window.webapis&&window.webapis.avplay&&typeof window.webapis.avplay.open==='function'?window.webapis.avplay:null;}catch(e){return null;}}
  function focusModule(){frame.hidden=false;try{frame.focus();}catch(e){}}
  function close(){
    active=null;clearTimeout(prepareTimer);clearTimeout(hideTimer);
    if(av){try{av.stop();}catch(e){}try{av.close();}catch(e){}av=null;}
    player.classList.remove('active');focusModule();
  }
  function fail(session,reason){
    if(!current(session))return;
    var id=session.id;close();
    reply('error',{reason:String(reason&&(reason.message||reason.name||reason)||'Erreur AVPlay').slice(0,160)},id);
  }
  function clock(ms){var s=Math.floor(ms/1000);return Math.floor(s/60)+':'+('0'+s%60).slice(-2);}
  function update(session){
    var d=session.duration,t=session.time;
    get('bar').value=d>0?Math.min(1,t/d):0;
    get('time').textContent=clock(t)+(d>0?' / '+clock(d):'');
  }
  function reveal(){
    controls.hidden=false;clearTimeout(hideTimer);
    if(active&&active.playing&&!get('status').textContent)hideTimer=setTimeout(function(){controls.hidden=true;},4500);
  }
  function readyButtons(ready){
    ['toggle','rewind','forward'].forEach(function(k){get(k).disabled=!ready;});
  }
  function open(m){
    if(active)close();
    var url=source(m.url);
    av=api();
    if(!url||!av){reply('error',{reason:!url?'Source vidéo directe non autorisée':'API Samsung AVPlay indisponible'},m.id);return;}
    var session={id:m.id,time:0,duration:0,ready:false,playing:false};
    active=session;
    frame.hidden=true;player.classList.add('active');
    get('title').textContent=String(m.title||'Yoru').slice(0,200);
    get('status').textContent='Préparation du lecteur natif Samsung…';get('toggle').textContent='Lecture';
    get('next').disabled=!m.next;get('other').disabled=!m.other;readyButtons(false);update(session);reveal();get('exit').focus();
    try{
      av.open(url);
      av.setDisplayRect(0,0,1920,1080);
      if(typeof av.setDisplayMethod==='function')av.setDisplayMethod('PLAYER_DISPLAY_MODE_LETTER_BOX');
      av.setListener({
        onbufferingstart:function(){if(current(session)){get('status').textContent='Mise en mémoire tampon…';reveal();}},
        onbufferingprogress:function(p){if(current(session)){get('status').textContent='Chargement '+p+' %';}},
        onbufferingcomplete:function(){if(current(session)){get('status').textContent='';reveal();}},
        oncurrentplaytime:function(ms){if(current(session)&&Number.isFinite(ms)){session.time=ms;update(session);reply('time',{time:ms},session.id);}},
        onstreamcompleted:function(){if(current(session)){session.playing=false;get('toggle').textContent='Lecture';get('status').textContent='Lecture terminée';reveal();reply('ended',{},session.id);get(get('next').disabled?'exit':'next').focus();}},
        onerror:function(e){fail(session,e);}
      });
      prepareTimer=setTimeout(function(){fail(session,'Délai AVPlay dépassé');},22000);
      av.prepareAsync(function(){
        if(!current(session))return;
        try{
          clearTimeout(prepareTimer);session.duration=av.getDuration();session.ready=true;readyButtons(true);update(session);
          reply('prepared',{duration:session.duration},session.id);
        }catch(e){fail(session,e);}
      },function(e){fail(session,e);});
    }catch(e){fail(session,e);}
  }
  function action(key){
    if(active&&!get(key).disabled)reply('action',{action:key},active.id);
  }
  function launchBrowser(url){
    try{
      var u=new URL(url);
      if(u.origin!=='https://anime-sama.tv'||!/^\/catalogue\/[a-z0-9._/-]*$/i.test(u.pathname)||u.username||u.password)return;
      tizen.application.launchAppControl(new tizen.ApplicationControl('http://tizen.org/appcontrol/operation/view',u.href),null,function(){},function(){});
    }catch(e){}
  }
  window.addEventListener('message',function(e){
    // The source must be this exact frame, not another localhost tab or remote website.
    if(e.origin!==origin||e.source!==frame.contentWindow||!e.data||e.data.protocol!==protocol)return;
    var m=e.data;
    if(m.type==='hello'){reply('hello',{available:!!api()});return;}
    if(m.type==='external'){launchBrowser(m.url);return;}
    if(m.type==='back'&&!active){location.href='index.html';return;}
    if(!Number.isInteger(m.id)||m.id<=0)return;
    if(m.type==='open'){open(m);return;}
    var s=active;
    if(!s||m.id!==s.id)return;
    if(m.type==='close'||m.type==='stop'){close();return;}
    if(!s.ready)return;
    try{
      if(m.type==='play'){
        av.play();s.playing=true;get('status').textContent='';get('toggle').textContent='Pause';reveal();
        get('toggle').focus();
      }else if(m.type==='pause'){
        av.pause();s.playing=false;get('toggle').textContent='Lecture';reveal();
      }else if(m.type==='seek'&&Number.isFinite(m.time)&&s.duration>0){
        av.seekTo(Math.floor(Math.max(0,Math.min(s.duration-250,m.time))));reveal();
      }
    }catch(error){fail(s,error);}
  });
  ['exit','toggle','rewind','forward','next','other'].forEach(function(k){get(k).onclick=function(){action(k);};});
  document.addEventListener('keydown',function(e){
    var key=({37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown',13:'Enter',10009:'Escape',8:'Escape'})[e.keyCode]||e.key;
    if(!active){if(key==='Escape'){e.preventDefault();location.href='index.html';}return;}
    if(key==='Escape'||e.keyCode===413){e.preventDefault();action('exit');return;}
    var map={415:'toggle',19:'toggle',10252:'toggle',412:'rewind',417:'forward'};
    if(map[e.keyCode]){e.preventDefault();if(e.keyCode!==415||!active.playing)if(e.keyCode!==19||active.playing)action(map[e.keyCode]);return;}
    var hidden=controls.hidden;reveal();
    if(hidden){e.preventDefault();get('toggle').focus();return;}
    if(/^Arrow/.test(key)){
      e.preventDefault();
      var buttons=Array.prototype.slice.call(controls.querySelectorAll('button:not(:disabled)'));
      var i=buttons.indexOf(document.activeElement),delta=key==='ArrowLeft'||key==='ArrowUp'?-1:1;
      if(buttons.length)buttons[Math.max(0,Math.min(buttons.length-1,i+delta))].focus();
    }else if(key==='Enter'&&document.activeElement.tagName==='BUTTON'){e.preventDefault();if(!e.repeat)document.activeElement.click();}
  });
  window.addEventListener('pagehide',close);
  get('launcher').onclick=function(){location.href='index.html';};
  var url=new URLSearchParams(location.search).get('module');
  if(validModule(url)){frame.src=url;frame.addEventListener('load',function(){if(!active)focusModule();});}
  else{frame.hidden=true;get('startup').hidden=false;get('notice').textContent='URL du module Yoru invalide.';get('launcher').focus();}
})();
