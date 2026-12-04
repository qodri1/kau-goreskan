(() => {
  const video = document.getElementById("inputVideo");
  const canvas = document.getElementById("outputCanvas");
  const ctx = canvas.getContext("2d");
  const startBtn = document.getElementById("startBtn");
  const stopBtn = document.getElementById("stopBtn");
  const flipBtn = document.getElementById("flipBtn");
  const statusText = document.getElementById("statusText");
  const statusPill = document.getElementById("statusPill");
  const placeholder = document.getElementById("placeholder");
  const fpsLabel = document.getElementById("fpsLabel");

  const TIPS=[4,8,12,16,20], PIPS=[2,6,10,14,18];
  const HOLD_TIME=0.10, HEART_SPAWN_EVERY=2, HEART_MAX_PARTICLES=70;
  const palette=[["#ffb6cb","#e664a0"],["#ff8fc0","#dc4c99"],["#ffd0e8","#e88bbd"],["#c9c7ff","#8983df"],["#f4b7ff","#bd78dc"]];
  const state={stream:null,running:false,processing:false,lastHands:null,lastMask:null,lastSeen:{rain:0,heart:0,disco:0},power:{rain:1,heart:1,disco:1},frame:0,lastFps:performance.now(),fpsCount:0,front:true};
  const hearts=[], drops=[];
  let bolt=null,boltTime=-10,nextBolt=0,rainIntensity=0,discoIntensity=0,wasRain=false;
  let handsDetector=null,segmenter=null,raf=0;

  const rand=(a,b)=>a+Math.random()*(b-a);
  const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
  const handSize=lm=>dist(lm[0],lm[9])+1e-6;
  function fingersUp(lm){
    const up=[dist(lm[4],lm[17])>dist(lm[3],lm[17])];
    for(let i=1;i<5;i++) up.push(dist(lm[TIPS[i]],lm[0])>dist(lm[PIPS[i]],lm[0]));
    return up;
  }
  function thumbDown(lm,up){
    const size=handSize(lm), folded=!up.slice(1).some(Boolean);
    const pointing=lm[4].y>lm[3].y&&lm[3].y>lm[2].y;
    const below=lm[4].y>lm[5].y+.35*size;
    const vertical=Math.abs(lm[4].y-lm[2].y)>Math.abs(lm[4].x-lm[2].x);
    const apart=dist(lm[4],lm[8])>.5*size;
    return folded&&pointing&&below&&vertical&&apart;
  }
  function fingerHeart(lm,up){return dist(lm[4],lm[8])<.45*handSize(lm)&&!up[2]&&!up[3]&&!up[4];}
  function rock(lm,up){return up[1]&&up[4]&&!up[2]&&!up[3];}
  function twoHandHeart(hands){
    if(hands.length<2)return null;
    const [a,b]=hands,ref=(handSize(a)+handSize(b))/2;
    if(dist(a[4],b[4])<.8*ref&&dist(a[8],b[8])<.8*ref)
      return {x:(a[4].x+b[4].x+a[8].x+b[8].x)/4,y:(a[4].y+b[4].y+a[8].y+b[8].y)/4};
    return null;
  }

  function drawHeart(x,y,size,colors,face=true){
    if(size<2)return;
    const [fill,outline]=colors;
    ctx.save();ctx.translate(x,y);ctx.scale(size/16,size/16);
    ctx.beginPath();
    for(let i=0;i<=48;i++){const t=i/48*Math.PI*2,px=16*Math.sin(t)**3,py=-(13*Math.cos(t)-5*Math.cos(2*t)-2*Math.cos(3*t)-Math.cos(4*t));i?ctx.lineTo(px,py):ctx.moveTo(px,py);}
    ctx.closePath();ctx.fillStyle=fill;ctx.fill();ctx.lineWidth=Math.max(.8,size/9);ctx.strokeStyle=outline;ctx.stroke();
    ctx.beginPath();ctx.ellipse(-8,-5,3.2,1.8,-.6,0,Math.PI*2);ctx.fillStyle="#fff";ctx.fill();
    if(face&&size>=15){ctx.fillStyle="#ef91b7";ctx.beginPath();ctx.arc(-8,5,1.8,0,7);ctx.arc(8,5,1.8,0,7);ctx.fill();ctx.fillStyle="#3c1e32";ctx.beginPath();ctx.arc(-5,1.5,1.1,0,7);ctx.arc(5,1.5,1.1,0,7);ctx.fill();ctx.beginPath();ctx.arc(0,5,2,0,Math.PI);ctx.strokeStyle="#3c1e32";ctx.lineWidth=1;ctx.stroke();}
    ctx.restore();
  }
  function sparkle(x,y,s,color="#fff"){
    ctx.save();ctx.translate(x,y);ctx.beginPath();const k=.28,pts=[[0,-s],[s*k,-s*k],[s,0],[s*k,s*k],[0,s],[-s*k,s*k],[-s,0],[-s*k,-s*k]];
    pts.forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.closePath();ctx.fillStyle=color;ctx.fill();ctx.restore();
  }
  function spawnHearts(x,y,count,scale){
    for(let i=0;i<count&&hearts.length<HEART_MAX_PARTICLES;i++){
      const colors=palette[Math.floor(Math.random()*palette.length)];
      hearts.push({kind:Math.random()<.7?"heart":"spark",x:x+rand(-60,60)*scale,y:y+rand(-60,60)*scale,vx:rand(-1.2,1.2)*scale,vy:rand(-4,-2)*scale,size:rand(8,20)*scale,life:Math.floor(rand(30,61)),phase:rand(0,6.28),colors});
    }
  }
  function drawHearts(bigPoints,scale,now){
    for(let i=hearts.length-1;i>=0;i--){const p=hearts[i];p.x+=p.vx+Math.sin(p.phase)*1.2*scale;p.y+=p.vy;p.phase+=.2;p.life--;
      if(p.life<=0){hearts.splice(i,1);continue;}const s=p.size*Math.min(1,p.life/20);
      if(p.kind==="heart")drawHeart(p.x,p.y,s,p.colors);else sparkle(p.x,p.y,s*.9*(.6+.4*Math.sin(p.phase*2)),Math.floor(p.phase)%2?"#96f0ff":"#fff");
    }
    for(const p of bigPoints){const pulse=1+.12*Math.sin(now*9),size=28*scale*pulse,cy=p.y-65*scale;drawHeart(p.x,cy,size,["#cbb6ff","#8c64e6"]);for(let k=0;k<2;k++){const a=now*3+k*3.14;sparkle(p.x+Math.cos(a)*55*scale,cy+Math.sin(a)*45*scale,7*scale);}}
  }
  function jagged(x,y,steps,stepH,spread,drift=0){const pts=[[x,y]];for(let i=0;i<steps;i++){x+=Math.floor(rand(-spread,spread+1))+drift;y+=rand(stepH*.6,stepH*1.2);pts.push([x,y]);}return pts;}
  function makeBolt(w,h){const main=jagged(rand(w*.1,w*.9),0,Math.floor(rand(6,10)),h/8,Math.max(2,w*.05));const paths=[main];for(let i=0;i<2;i++){const n=Math.floor(rand(2,5)),idx=Math.floor(rand(2,main.length-1)),[x,y]=main[idx];paths.push(jagged(x,y,n,h/12,Math.max(2,w*.04),(Math.random()<.5?-1:1)*w*.03));}return paths;}
  function drawRain(active,power,now,w,h,scale){
    rainIntensity+=( (active?1:0)-rainIntensity)*.12;
    if(active){if(!wasRain)nextBolt=now+rand(.3,.8);for(let i=0;i<12*power;i++)drops.push({x:rand(0,w),y:-20,speed:rand(18,32)*scale,len:rand(15,35)*scale});if(now>=nextBolt){bolt=makeBolt(w,h);boltTime=now;nextBolt=now+rand(.7,2)/power;}}
    wasRain=active;
    if(rainIntensity>.02){ctx.fillStyle=`rgba(45,75,125,${.45*rainIntensity})`;ctx.fillRect(0,0,w,h);}
    ctx.strokeStyle="rgba(160,210,255,.9)";ctx.lineWidth=Math.max(1,2*scale);
    for(let i=drops.length-1;i>=0;i--){const d=drops[i];ctx.beginPath();ctx.moveTo(d.x,d.y);ctx.lineTo(d.x-3*scale,d.y+d.len);ctx.stroke();d.x-=2*scale;d.y+=d.speed;if(d.y>h+40)drops.splice(i,1);}
    const age=now-boltTime;
    if(bolt&&age<.35){if(age<.2&&!(age>.09&&age<.12)){for(let j=0;j<bolt.length;j++){ctx.beginPath();bolt[j].forEach((p,i)=>i?ctx.lineTo(...p):ctx.moveTo(...p));ctx.strokeStyle=j?"rgba(255,200,130,.8)":"rgba(255,230,170,.95)";ctx.lineWidth=(j?4:7)*scale;ctx.shadowBlur=18;ctx.shadowColor="#9ddcff";ctx.stroke();ctx.shadowBlur=0;}}
      const flash=.55*Math.max(0,1-age/.35)+.25*Math.max(0,1-Math.abs(age-.13)/.06);if(flash>.01){ctx.fillStyle=`rgba(245,250,255,${flash})`;ctx.fillRect(0,0,w,h);}}
  }
  function hsv(h,s=1,v=1){h=((h%360)+360)%360;const c=v*s,x=c*(1-Math.abs((h/60)%2-1)),m=v-c;let r=0,g=0,b=0;if(h<60)[r,g,b]=[c,x,0];else if(h<120)[r,g,b]=[x,c,0];else if(h<180)[r,g,b]=[0,c,x];else if(h<240)[r,g,b]=[0,x,c];else if(h<300)[r,g,b]=[x,0,c];else[r,g,b]=[c,0,x];return `rgb(${Math.round((r+m)*255)},${Math.round((g+m)*255)},${Math.round((b+m)*255)})`;}
  function drawDisco(active,power,now,w,h,scale,personCanvas){
    discoIntensity+=((active?1:0)-discoIntensity)*.15;const I=discoIntensity;if(I<.02)return;
    const layer=document.createElement("canvas");layer.width=w;layer.height=h;const l=layer.getContext("2d");
    l.fillStyle="rgba(4,7,18,.62)";l.fillRect(0,0,w,h);
    for(let i=0;i<7;i++){const color=hsv(now*80+i*25);const x0=(i+.5)*w/7,angle=Math.sin(now*2.2+i*1.3)*.7,x1=x0+Math.tan(angle)*h;l.fillStyle=color;l.globalAlpha=.18;l.beginPath();l.moveTo(x0-8*scale,0);l.lineTo(x0+8*scale,0);l.lineTo(x1+110*scale,h);l.lineTo(x1-110*scale,h);l.closePath();l.fill();}
    l.globalAlpha=1;
    const emitters=[[0,0],[1,0],[.5,0]];if(power>=2)emitters.push([.25,0],[.75,0]);
    const colors=["#00ff00","#ff334f","#00eaff","#ff38e8","#ffe600"],length=2*Math.hypot(w,h);
    emitters.forEach(([ex,ey],ei)=>{const ox=ex*w,oy=ey*h,base=Math.atan2(h*.6-oy,w/2-ox);for(let k=0;k<5;k++){const a=base+Math.PI/180*55*Math.sin(now*1.7+k*.9+ei*1.3);l.beginPath();l.moveTo(ox,oy);l.lineTo(ox+Math.cos(a)*length,oy+Math.sin(a)*length);l.strokeStyle=colors[ei%colors.length];l.globalAlpha=.65;l.lineWidth=2*scale;l.shadowBlur=12;l.shadowColor=colors[ei%colors.length];l.stroke();l.shadowBlur=0;}});
    for(let i=0;i<20;i++){l.fillStyle="#fff";l.globalAlpha=rand(.3,.9);l.beginPath();l.arc(rand(0,w),rand(0,h),rand(1,3),0,7);l.fill();}
    l.globalAlpha=1;
    // Keep the segmented person in front of the disco beams, matching the Python effect.
    if(personCanvas)l.drawImage(personCanvas,0,0,w,h);
    ctx.save();ctx.globalAlpha=I;ctx.drawImage(layer,0,0);ctx.restore();
    // subtle color wash over the camera image
    ctx.save();ctx.globalAlpha=I*.18;ctx.fillStyle=hsv(now*60);ctx.fillRect(0,0,w,h);ctx.restore();
  }

  function drawSkeleton(landmarks){
    if(!window.drawConnectors||!window.HAND_CONNECTIONS)return;
    window.drawConnectors(ctx,landmarks,window.HAND_CONNECTIONS,{color:"rgba(160,190,255,.75)",lineWidth:2});
    window.drawLandmarks(ctx,landmarks,{color:"#fff",lineWidth:1,radius:2});
  }
  function processResults(results){
    state.lastHands=results.multiHandLandmarks||[];
    state.lastHanded=results.multiHandedness||[];
  }
  function processSegmentation(results){state.lastMask=results.segmentationMask||null;}

  async function initModels(){
    if(!window.Hands||!window.SelfieSegmentation)throw new Error("Library MediaPipe gagal dimuat. Periksa koneksi internet.");
    handsDetector=new Hands({locateFile:file=>`https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`});
    handsDetector.setOptions({maxNumHands:2,modelComplexity:1,minDetectionConfidence:.5,minTrackingConfidence:.5});
    handsDetector.onResults(processResults);
    segmenter=new SelfieSegmentation({locateFile:file=>`https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation/${file}`});
    segmenter.setOptions({modelSelection:1});segmenter.onResults(processSegmentation);
  }
  async function tick(){
    if(!state.running||state.processing)return;
    state.processing=true;
    try{
      const vw=video.videoWidth,vh=video.videoHeight;if(!vw||!vh){state.processing=false;raf=requestAnimationFrame(tick);return;}
      if(canvas.width!==vw||canvas.height!==vh){canvas.width=vw;canvas.height=vh;}
      await handsDetector.send({image:video});
      state.frame++;
      if(state.frame%4===0){try{await segmenter.send({image:video});}catch(e){}}
      const w=canvas.width,h=canvas.height,scale=w/640,now=performance.now()/1000;
      ctx.save();ctx.translate(w,0);ctx.scale(-1,1);ctx.drawImage(video,0,0,w,h);ctx.restore();
      const hands=state.lastHands||[],counts={rain:0,heart:0,disco:0},heartPts=[],bigPts=[];
      const normalizedHands=hands.map(hand=>hand.map(p=>({x:1-p.x,y:p.y,z:p.z})));
      const center=twoHandHeart(normalizedHands);
      normalizedHands.forEach((lm,i)=>{
        const up=fingersUp(lm);let gesture="";
        if(center){counts.heart++;gesture="Love 2 tangan";}
        else if(fingerHeart(lm,up)){counts.heart++;const px=(lm[4].x+lm[8].x)/2*w,py=(lm[4].y+lm[8].y)/2*h;heartPts.push({x:px,y:py,count:2});bigPts.push({x:px,y:py});gesture="Love";}
        else if(thumbDown(lm,up)){counts.rain++;gesture="Jempol bawah";}
        else if(rock(lm,up)){counts.disco++;gesture="Metal";}
        const x=lm[0].x*w,y=lm[0].y*h;
        ctx.save();ctx.fillStyle="#75f0c4";ctx.font=`600 ${Math.max(12,14*scale)}px DM Sans`;ctx.fillText(`${state.lastHanded?.[i]?.label==="Left"?"Kiri":"Kanan"}: ${up.filter(Boolean).length} jari${gesture?" | "+gesture:""}`,x-60*scale,y+40*scale);ctx.restore();
        drawSkeleton(lm);
      });
      if(center){const p={x:center.x*w,y:center.y*h};heartPts.push({...p,count:4});bigPts.push(p);}
      Object.keys(counts).forEach(k=>{if(counts[k]>0){state.lastSeen[k]=now;state.power[k]=Math.min(2,counts[k]);}});
      const rainActive=now-state.lastSeen.rain<HOLD_TIME,discoActive=now-state.lastSeen.disco<HOLD_TIME;
      drawRain(rainActive,state.power.rain,now,w,h,scale);
      // Segmentation is drawn as a soft glow backdrop; the original Python also used it to place the person above lasers.
      let personCanvas=null;
      if(state.lastMask){
        const maskCanvas=document.createElement("canvas");maskCanvas.width=w;maskCanvas.height=h;
        const mctx=maskCanvas.getContext("2d");mctx.translate(w,0);mctx.scale(-1,1);mctx.drawImage(state.lastMask,0,0,w,h);
        personCanvas=document.createElement("canvas");personCanvas.width=w;personCanvas.height=h;
        const pctx=personCanvas.getContext("2d");pctx.translate(w,0);pctx.scale(-1,1);pctx.drawImage(video,0,0,w,h);
        pctx.globalCompositeOperation="destination-in";pctx.drawImage(maskCanvas,0,0,w,h);pctx.globalCompositeOperation="source-over";
      }
      drawDisco(discoActive,state.power.disco,now,w,h,scale,personCanvas);
      state.frame++;
      if(state.frame%HEART_SPAWN_EVERY===0&&hearts.length<HEART_MAX_PARTICLES)heartPts.forEach(p=>spawnHearts(p.x,p.y,p.count,scale));
      drawHearts(bigPts,scale,now);
      ctx.save();ctx.fillStyle="rgba(5,9,17,.55)";ctx.fillRect(8,h-35,Math.min(w-16,Math.max(280,w-16)),27);ctx.fillStyle="#fff";ctx.font=`${Math.max(10,12*scale)}px DM Sans`;ctx.fillText("Jempol bawah = Hujan + Petir  |  Love = Partikel hati  |  Metal = Disko + Laser",16,h-17);ctx.restore();
      state.fpsCount++;const t=performance.now();if(t-state.lastFps>=1000){fpsLabel.textContent=`${state.fpsCount} FPS`;state.fpsCount=0;state.lastFps=t;}
    }catch(err){console.error(err);statusText.textContent="Pemrosesan kamera mengalami kendala.";}
    state.processing=false;
    if(state.running)raf=requestAnimationFrame(tick);
  }

  async function startCamera(){
    startBtn.disabled=true;statusText.textContent="Memuat model deteksi tangan…";
    try{
      await initModels();
      state.stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:state.front?"user":"environment",width:{ideal:640},height:{ideal:480}},audio:false});
      video.srcObject=state.stream;await video.play();state.running=true;
      placeholder.hidden=true;statusPill.classList.add("on");statusPill.querySelector("span").textContent="LIVE";
      statusText.textContent="Kamera aktif — tunjukkan gerakan tangan";stopBtn.disabled=false;flipBtn.disabled=false;
      raf=requestAnimationFrame(tick);
    }catch(err){
      console.error(err);statusText.textContent=err.name==="NotAllowedError"?"Izin kamera ditolak. Izinkan akses kamera di browser.":(err.message||"Tidak dapat memulai kamera.");
      startBtn.disabled=false;
    }
  }
  function stopCamera(){
    state.running=false;cancelAnimationFrame(raf);
    if(state.stream)state.stream.getTracks().forEach(t=>t.stop());
    state.stream=null;video.srcObject=null;ctx.clearRect(0,0,canvas.width,canvas.height);
    placeholder.hidden=false;statusPill.classList.remove("on");statusPill.querySelector("span").textContent="OFFLINE";
    statusText.textContent="Kamera dihentikan";startBtn.disabled=false;stopBtn.disabled=true;flipBtn.disabled=true;
    handsDetector=null;segmenter=null;hearts.length=0;drops.length=0;state.lastSeen={rain:0,heart:0,disco:0};
  }
  startBtn.addEventListener("click",startCamera);stopBtn.addEventListener("click",stopCamera);
  flipBtn.addEventListener("click",async()=>{const wasRunning=state.running;stopCamera();state.front=!state.front;if(wasRunning)await startCamera();});
  window.addEventListener("beforeunload",()=>{if(state.stream)state.stream.getTracks().forEach(t=>t.stop());});
})();
