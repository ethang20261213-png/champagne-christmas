(() => {
  const $ = s => document.querySelector(s);
  let noteTimer;
  function note(message) {
    const status = $('#status');
    status.textContent = message;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => {status.textContent = '';}, 1800);
  }
  function setupMusic(){
    const audio=$('#bgm'), button=$('#music'), hint=$('#music-hint');
    const wakeEvents=new AbortController();
    const targetVolume=.60;
    let wakeFinished=false, requested=false, resumeOnShow=false;
    let bridgeInvoked=false, bridgeRetry=false, readinessRetryUsed=false;
    let revision=0, frame=0, timer=0, mediaTick=null;
    let volumeWritable=true;
    function writeVolume(value){
      if(!volumeWritable)return false;
      try{
        audio.volume=value;
        volumeWritable=Math.abs(audio.volume-value)<.001;
      }catch{volumeWritable=false;}
      return volumeWritable;
    }
    writeVolume(0);

    function showPlayback(on){
      button.setAttribute('aria-pressed',String(on));
      button.title=on?'暂停背景音乐（M）':'播放背景音乐（M）';
      button.setAttribute('aria-label',button.title);
    }
    function cancelFade(){
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      if(mediaTick)audio.removeEventListener('timeupdate',mediaTick);
      mediaTick=null;
    }
    function fadeTo(end,duration,done){
      const initial=audio.volume, start=performance.now();
      function step(){
        const progress=Math.min(1,(performance.now()-start)/duration);
        const smooth=progress*progress*(3-2*progress);
        if(!writeVolume(initial+(end-initial)*smooth)){cancelFade();done?.();return;}
        if(progress===1){cancelFade();done?.();return;}
        // 后台标签页可能挂起动画帧，仍需完成淡出并暂停。
        if(document.hidden){
          // 媒体时钟仍会走动，可在后台计时器被限速时继续推进音量。
          clearTimeout(timer);
          timer=setTimeout(step,25);
          if(!mediaTick){mediaTick=step;audio.addEventListener('timeupdate',mediaTick);}
        }else{
          if(mediaTick)cancelFade();
          frame=requestAnimationFrame(step);
        }
      }
      step();
    }
    async function setPlayback(on,announce=false){
      if(on&&requested)return; // 等待同一个 play()，避免重复启动和叠加淡入。
      const ticket=++revision;
      cancelFade();
      requested=on;
      if(!on){
        showPlayback(false);
        if(volumeWritable&&!audio.paused&&audio.volume>0)fadeTo(0,350,()=>audio.pause());
        else {audio.pause();writeVolume(0);}
        if(announce)note('背景音乐已关闭');
        return;
      }
      try{
        if(audio.error)throw audio.error;
        if(audio.paused)writeVolume(.008);
        await audio.play();
        if(ticket!==revision)return;
        finishWake();
        showPlayback(true);
        if(volumeWritable)fadeTo(targetVolume,600);
        if(announce)note('背景音乐已开启');
      }catch(error){
        if(ticket!==revision)return;
        requested=false;
        showPlayback(false);
        if(error.name==='NotAllowedError'){
          if(!wakeFinished)showHint(true);
          else if(announce)note('请再次点击音乐按钮开始播放');
          if(bridgeRetry){bridgeRetry=false;tryAutoPlay();}
        }else if(!wakeFinished&&!audio.error&&!readinessRetryUsed&&
                 (error.name==='AbortError'||audio.readyState<audio.HAVE_FUTURE_DATA)){
          // 解码时序与权限拒绝分开处理。仅就绪补试一次，之后仍可由真实交互唤醒。
          readinessRetryUsed=true;
          if(audio.readyState>=audio.HAVE_FUTURE_DATA)tryAutoPlay();
          else audio.addEventListener('canplay',tryAutoPlay,{once:true,signal:wakeEvents.signal});
        }else if(announce)note('音乐无法播放，请检查 audio/bgm.mp3');
      }
    }
    function showHint(visible){
      button.classList.toggle('needs-tap',visible);
      hint.setAttribute('aria-hidden',String(!visible));
      if(visible)button.setAttribute('aria-describedby','music-hint');
      else button.removeAttribute('aria-describedby');
    }
    function finishWake(){
      wakeFinished=true;bridgeRetry=false;
      wakeEvents.abort();
      showHint(false);
    }
    function tryAutoPlay(){
      if(!wakeFinished&&!document.hidden&&!audio.error)setPlayback(true);
    }
    function wake(event){
      if(wakeFinished||!event.isTrusted||document.hidden||button.contains(event.target))return;
      if('button' in event&&event.button>0)return;
      const el=event.target;
      if(el.isContentEditable||el.closest?.('input,textarea,select'))return;
      // 直接沿可信事件的调用栈进入 play()；进行中的请求由 setPlayback 锁住。
      // 一旦按下阶段已拒绝，抬指和 click 均可用各自的用户激活再次尝试。
      tryAutoPlay();
    }
    function toggle(){
      const wasPlaying=button.getAttribute('aria-pressed')==='true';
      finishWake();
      resumeOnShow=false;
      setPlayback(!wasPlaying,true);
    }
    const listen={capture:true,passive:true,signal:wakeEvents.signal};
    for(const type of ['pointerdown','mousedown','touchstart','pointerup','mouseup','touchend','click','wheel']){
      document.addEventListener(type,wake,listen);
    }
    function wakeFromWeChat(){
      const bridge=window.WeixinJSBridge;
      if(bridgeInvoked||wakeFinished||typeof bridge?.invoke!=='function')return;
      bridgeInvoked=true;
      try{
        bridge.invoke('getNetworkType',{},()=>{
          if(requested&&!wakeFinished)bridgeRetry=true;
          else tryAutoPlay();
        });
      }catch{tryAutoPlay();}
    }
    document.addEventListener('WeixinJSBridgeReady',wakeFromWeChat,{signal:wakeEvents.signal});
    button.addEventListener('click',toggle);
    document.addEventListener('keydown',event=>{
      const el=event.target;
      if(!event.isTrusted||event.repeat||event.isComposing||event.ctrlKey||event.metaKey||event.altKey||
          el.isContentEditable||el.closest?.('input,textarea,select'))return;
      if(event.key.toLowerCase()==='m'){event.preventDefault();toggle();return;}
      if(['Shift','Control','Alt','Meta','AltGraph','CapsLock','NumLock','ScrollLock','Fn','FnLock','Symbol','SymbolLock'].includes(event.key))return;
      wake(event);
    });
    document.addEventListener('visibilitychange',()=>{
      if(document.hidden){
        resumeOnShow=requested&&button.getAttribute('aria-pressed')==='true';
        setPlayback(false);
      }else if(resumeOnShow){
        resumeOnShow=false;
        setPlayback(true);
      }else tryAutoPlay();
    });
    audio.addEventListener('error',()=>{
      // 预加载失败保持待播放；用户按音乐键时显示具体修复提示。
      if(button.getAttribute('aria-pressed')==='true')setPlayback(false);
    });
    // defer 脚本和单文件内联脚本都在 audio 节点就绪后运行。
    tryAutoPlay();
    wakeFromWeChat();
  }
  setupMusic();
})();
