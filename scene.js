(() => {
  'use strict';
  const T = THREE;
  const canvas = document.querySelector('#scene');
  const renderer = new T.WebGLRenderer({canvas, antialias:true, alpha:false, powerPreference:'high-performance'});
  renderer.setClearColor(0x020101);
  const scene = new T.Scene(), camera = new T.PerspectiveCamera();
  const tree = new T.Group(), beacon = new T.Group();
  scene.add(tree, beacon);
  // Ground-ring aspect is calibrated in the rendered 1230 × 720 reference view.
  const distance = 1250, elevation = 29.2*Math.PI/180, pivotHeight = 104;
  const sine = Math.sin(elevation), cosine = Math.cos(elevation);
  const tau = 2 * Math.PI;
  const uniforms = { clock:{value:0}, pixels:{value:1} };
  let seed = 3793817;
  function random() {
    seed = (Math.imul(1664525,seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const clamp = T.MathUtils.clamp;
  const between = (a,b) => a + random() * (b-a);
  function worldPoint(u,v,z) {
    const k = (v-445)/distance;
    const y = (z*(sine+k*cosine)-k*distance)/(cosine-k*sine);
    return new T.Vector3((u-631)*(distance-y*sine-z*cosine)/distance,y,z);
  }
  function cloud() { return {positions:[],colors:[],traits:[]}; }
  function grain(data,x,y,z,color,size,phase,kind) {
    data.positions.push(x,y,z); data.colors.push(...color); data.traits.push(size,phase,kind);
  }
  const standardLighting='if(kind< -1.5)shine*=.29+.75*smoothstep(-.48,.59,depth/max(1.,length(p.xz)));';
  // 丝带专用着色器优化：仅作用于 ribbonLighting=true 的 body 丝带，绝不影响雪场/地面/星芒等锁定图层
  // 1) 将静态径向倒数、近面柔化系数与末端衰减系数预计算为顶点属性 ribbonMeta，省去每帧 6.34 万次 length/div/smoothstep
  // 2) 合并 radial 与 mv 矩阵计算为单次线性组合，并剔除亮度 <0.002（不足半个 8-bit 灰阶）的不可见末端粒子
  // 3) 点精灵紧凑包围系数 K=0.88（片元按相同系数还原物理半径），裁去 <0.45% 不可见外圈，并以无分支 step 掩码替代 discard（在 Screen 混合下输出 0 与丢弃逐比特等价，规避 Metal TBDR 管线停顿）
  // 4) 上传 GPU 前对丝带 63,400 个顶点做独立种子确定性洗牌，消除沿螺旋顺序提交引发的 Apple TBDR 同像素 RAW 混合阻塞
  const ribbonPointClip = 0.88;
  const ribbonVertexShader = `
        uniform float clock, pixels;
        attribute vec3 ink, trait, ribbonMeta;
        varying vec3 lightColor;
        void main(){
          vec3 p=position;
          vec4 radial=modelViewMatrix[0]*p.x+modelViewMatrix[2]*p.z;
          float nd=radial.z*ribbonMeta.x;
          float shine=(.93+.07*sin(clock*2.4+trait.y))*(.18+.86*smoothstep(-.52,.54,nd));
          shine*=1.-ribbonMeta.y*smoothstep(.44,.93,nd);
          // 纯视深对称的树背自然遮挡（严格满足 GLSL edge0 < edge1）：延展入地段转至前半球(nd>=-0.05)时恒为 1.0 满亮，仅在绕入树芯正后方(nd<-0.05)时自然暗入背影
          shine*=1.-ribbonMeta.z*(1.-smoothstep(-0.30,-0.05,nd));
          lightColor=ink*shine;
          if(lightColor.r<.002){gl_Position=vec4(2.,2.,2.,1.);gl_PointSize=0.;return;}
          vec4 mv=radial+modelViewMatrix[1]*p.y+modelViewMatrix[3];
          gl_Position=projectionMatrix*mv;
          gl_PointSize=clamp(trait.x*pixels*1250./max(330.,-mv.z),1.,100.*pixels)*${ribbonPointClip.toFixed(2)};
        }`;
  const ribbonFragmentShader = `
        varying vec3 lightColor;
        void main(){
          vec2 q=(gl_PointCoord*2.-1.)*${ribbonPointClip.toFixed(2)};
          float rr=dot(q,q);
          float mask=step(rr,${(ribbonPointClip * ribbonPointClip).toFixed(4)});
          gl_FragColor=vec4(lightColor*(exp(-7.*rr)*mask),1.);
        }`;
  function points(parent,data,order,softMix=false,ribbonLighting=false) {
    const geom = new T.BufferGeometry();
    geom.setAttribute('position',new T.Float32BufferAttribute(data.positions,3));
    geom.setAttribute('ink',new T.Float32BufferAttribute(data.colors,3));
    geom.setAttribute('trait',new T.Float32BufferAttribute(data.traits,3));
    if(data.velocity)geom.setAttribute('velocity',new T.Float32BufferAttribute(data.velocity,3));
    if(data.ribbonMeta)geom.setAttribute('ribbonMeta',new T.Float32BufferAttribute(data.ribbonMeta,3));
    const mat = new T.ShaderMaterial({
      defines:data.velocity ? {SNOW:1} : {},
      uniforms, transparent:true, blending:T.AdditiveBlending, depthWrite:false, depthTest:false,
      vertexShader: ribbonLighting ? ribbonVertexShader : `
        uniform float clock, pixels;
        attribute vec3 ink, trait;
        #ifdef SNOW
        attribute vec3 velocity;
        #endif
        varying vec3 lightColor;
        void main(){
          vec3 p=position;
          float phase=trait.y, kind=trait.z;
          float shine=.93+.07*sin(clock*2.4+phase*63.);
          #ifdef SNOW
          float lifetime=14.+9.*phase;
          float age=mod(clock+phase*92.,lifetime);
          p+=velocity*(age-.5*lifetime);
          shine=(.95+.05*sin(clock*1.3+phase*41.))*smoothstep(0.,.55,min(age,lifetime-age));
          #else
          if(kind>.5)shine=.60+.40*pow(.5+.5*sin(clock*(1.7+phase*2.)+phase*50.),2.);
          #endif
          if(kind<-.5){
            float depth=(modelViewMatrix*vec4(p.x,0.,p.z,0.)).z;
            ${standardLighting}
            else shine*=1.-.85*smoothstep(120.,365.,-depth);
          }
          vec4 mv=modelViewMatrix*vec4(p,1.);
          gl_Position=projectionMatrix*mv;
          gl_PointSize=clamp(trait.x*pixels*1250./max(330.,-mv.z),1.,(kind>1.5 ? (trait.x>14. ? 48. : 17.) : 100.)*pixels);
          if(kind>1.5 && trait.x>4.4 && trait.x<7.7){
            vec2 ndc=gl_Position.xy/gl_Position.w;
            float nearCrown=1.-smoothstep(.08,.44,length((ndc-vec2(.025,.15))*vec2(1.5,1.)));
            shine*=1.+.21*nearCrown;
          }
          lightColor=ink*shine;
        }`,
      fragmentShader: ribbonLighting ? ribbonFragmentShader : `
        varying vec3 lightColor;
        void main(){
          vec2 q=gl_PointCoord*2.-1.;
          float rr=dot(q,q);
          if(rr>1.)discard;
          gl_FragColor=vec4(lightColor,exp(-7.*rr));
        }`
    });
    if(softMix){
      // Screen-blend translucent glitter so overlapping grains keep their rose-silver midtones.
      mat.blending=T.CustomBlending;
      mat.blendEquation=T.AddEquation;
      mat.blendSrc=T.OneMinusDstColorFactor;
      mat.blendDst=T.OneFactor;
      if(!ribbonLighting){
        // 仅作用于 tree 内部 softMix=true 的 highlights 与 inside（非锁定图层）：
        // 1) Screen 混合下以无分支 step 掩码替代 discard，数学逐比特等价且避免 Metal TBDR 管线停顿
        // 2) inside 6,100 颗暗梅紫体光（kind<.5，单粒峰值 R=0.066）外圈 r>0.80 处亮度 <0.19/255 不可见，紧凑裁剪至 K=0.80 减少 36% 大点精灵过绘
        mat.vertexShader=mat.vertexShader
          .replace('varying vec3 lightColor;','varying vec3 lightColor;\n        varying float pointClip;')
          .replace('gl_PointSize=clamp(trait.x*pixels*1250./max(330.,-mv.z),1.,(kind>1.5 ? (trait.x>14. ? 48. : 17.) : 100.)*pixels);',
            'pointClip=kind<.5?.80:1.;\n          gl_PointSize=clamp(trait.x*pixels*1250./max(330.,-mv.z),1.,100.*pixels)*pointClip;');
        mat.fragmentShader=`
        varying vec3 lightColor;
        varying float pointClip;
        void main(){
          vec2 q=(gl_PointCoord*2.-1.)*pointClip;
          float rr=dot(q,q);
          float mask=step(rr,pointClip*pointClip);
          gl_FragColor=vec4(lightColor*(exp(-7.*rr)*mask),1.);
        }`;
      }
    }
    const obj=new T.Points(geom,mat);
    obj.frustumCulled=false; obj.renderOrder=order; parent.add(obj);
    return obj;
  }

  const body=cloud(), inside=cloud();
  const baseY=47.6, tipY=210.3, treeH=tipY-baseY, tipR=13, baseR=84.6;
  const endTurn=4.55, origEndTurn=4.125, freezeTurn=3.91;
  // Sampled at equal turn intervals over 0..4.5. lift/flare are small offsets
  // from the common pitch and cone radius; spread/round/roll/glow describe the section.
  const calibration = {
    phase: 3.09667,
    radius: 12.13364,
    growth: 19.25772,
    height: 208.44677,
    pitch: 45.32844,
    axis: -0.96877,
    lift: [1.36087, 2.8174, 2.59347, -1.4005, -1.24341, 5.46475, 3.7431, 2.1499, 2.7415, 4.0268, 4.7822, 2.60001, -5.79717, -4.566, -3.42273, 0.916, 0.6308, 0.36, 0.16091],
    flare: [-0.43382, 0.311, 1.0628, 0.80471, -0.449, -2.90081, -1.0783, -1.4857, -1.773, -1.9169, -2.0236, -2.0006, -1.8274, -0.61401, -1.60923, -2.593, -0.7856, -0.8182, -1.14211],
    spread: [5.59189, 2.43342, 3.979, 5.10091, 5.4521, 4.16575, 7.905, 4.86259, 6.5693, 6.33719],
    glow: [1.05832, 1.007, 0.9271, 0.8438, 1.2209, 1.3092, 1.3405, 1.34556, 1.36351, 1.3629, 1.3223, 1.2477, 1.2313, 1.29486, 1.3605, 1.4371, 1.4474, 1.313, 1.14234],
    round: [0.7848, 0.815, 0.8636, 1.2093, 1.1615, 1.0419, 1.11015, 1.14187, 0.2971, 0.96915],
    roll: [-0.00246, -0.0345, -0.1156, -0.2029, -0.1663, 0.1552, 0.12668, 0.0552, 0.0138, 0.0072, -0.01356, -0.0541, -0.08153, -0.04562, -0.0193, -0.0624, -0.0911, -0.0817, -0.04044]
  };
  function correction(turn,values){
    const u=clamp(turn*(values.length-1)/4.5,0,values.length-1);
    const i=Math.min(Math.floor(u),values.length-2), f=u-i;
    const a=values[i], b=values[i+1];
    const m0=i?(b-values[i-1])*.5:b-a;
    const m1=i+2<values.length?(values[i+2]-a)*.5:b-a;
    return a+(m0+((3*(b-a)-2*m0-m1)+(m0+m1-2*(b-a))*f)*f)*f;
  }
  function helixCenter(turn){
    const c=calibration;
    const y=c.height-c.pitch*turn+correction(turn,c.lift);
    const r=c.radius+c.growth*turn+correction(turn,c.flare);
    const th=c.phase+turn*tau;
    // h 沿用 origEndTurn=4.125 口径，确保已验上三圈与前弧带宽/截面零偏移
    return {x:c.axis+r*Math.cos(th),y,z:r*Math.sin(th),r,th,h:Math.min(1,turn/origEndTurn)};
  }
  function ribbonWidth(h){
    return correction(h*4,calibration.spread);
  }
  function buildRibbon(body){
    body.ribbonMeta=[];
    let extSlots=0;
    // 第 1 段：严格沿用 9 次 random() 消费顺序，逐比特冻结 n <= freezeTurn 的已验主螺旋与正面底弧样本
    for(let i=0;i<63400;i++){
      const r0=random(), r1=random(), r2=random(), r3=random(), r4=random(), r5=random(), r6=random(), r7=random(), r8=random();
      const n=origEndTurn*Math.pow((i+r0)/63400,.64);
      if(n>freezeTurn){ extSlots++; continue; }
      const p=helixCenter(n);
      const before=helixCenter(Math.max(0,n-.001)), after=helixCenter(n+.001);
      const tx=after.x-before.x, ty=after.y-before.y, tz=after.z-before.z;
      const slope=(after.r-before.r)/(before.y-after.y);
      const inv=1/Math.hypot(1,slope), nx=Math.cos(p.th)*inv, ny=slope*inv, nz=Math.sin(p.th)*inv;
      const bx=ny*tz-nz*ty, by=nz*tx-nx*tz, bz=nx*ty-ny*tx;
      const tipWidth=.35+.65*T.MathUtils.smoothstep(n,0,.16);
      // 第一圈前缘正中极局部微收（保首屏上层 FWHM = 13.0 px）
      const crownTrim=1-.07*Math.exp(-(((n-.68)/.065)**2));
      // 取消原 facing 正前抹黑后，对首屏正前底弧(n≈3.78)与 t6 左缘做极微静态平衡，保原带宽与肩线精度
      const footTrim=1-0.07*Math.exp(-(((n-3.78)/.085)**2))-0.06*T.MathUtils.smoothstep(n,3.84,freezeTurn);
      const footGlow=1-0.12*Math.exp(-(((n-3.78)/.085)**2));
      const rho=Math.sqrt(8*(1-Math.cbrt(1-r1))), angle=r2*tau;
      const along=rho*Math.cos(angle)*ribbonWidth(p.h)*crownTrim*footTrim*tipWidth/Math.hypot(bx,by,bz);
      const outward=rho*Math.sin(angle)*(1.1+1.60*p.h)*footTrim*tipWidth*correction(n,calibration.round)
        +along*Math.hypot(bx,by,bz)*correction(n,calibration.roll);
      const energy=(.126+r3*(.295-.126))*(r4<.042?1.65:1)*correction(n,calibration.glow)*footGlow;
      const px=p.x+bx*along+nx*outward, py=p.y+by*along+ny*outward, pz=p.z+bz*along+nz*outward;
      const rad=Math.max(1,Math.hypot(px,pz));
      const nearFactor=.045*T.MathUtils.smoothstep(rad,22,48);
      const occ=0.76*T.MathUtils.smoothstep(n,freezeTurn-0.06,freezeTurn);
      body.ribbonMeta.push(1/rad,nearFactor,occ);
      const kind=-2-T.MathUtils.smoothstep(n,origEndTurn-.46,origEndTurn-.14);
      grain(body,px,py,pz,
        [energy,energy*(.70+r5*.11),energy*(.77+r6*.11)],2.6+r7*(4.65-2.6),r8*63,kind);
    }
    // 第 2 段：以独立局部种子将剩余槽位沿纯等距单螺旋延续至树脚地面暗坑 (freezeTurn, endTurn]，
    // 随世界高度 y 平滑收宽淡入地面星海（不弯回粘连、不截断断空、总丝带粒子数恒为 63,400）
    let es=987654321;
    const er=()=>{ es=(Math.imul(1664525,es)+1013904223)>>>0; return es/4294967296; };
    const wKeep=ribbonWidth(freezeTurn/origEndTurn)*(1-0.06);
    const rndKeep=correction(freezeTurn,calibration.round);
    const rollKeep=correction(freezeTurn,calibration.roll);
    const gKeep=correction(freezeTurn,calibration.glow);
    for(let i=0;i<extSlots;i++){
      const u=(i+er())/extSlots;
      const n=freezeTurn+u*(endTurn-freezeTurn);
      const p=helixCenter(n);
      const before=helixCenter(n-.001), after=helixCenter(n+.001);
      const tx=after.x-before.x, ty=after.y-before.y, tz=after.z-before.z;
      const slope=(after.r-before.r)/Math.max(1e-4,before.y-after.y);
      const inv=1/Math.hypot(1,slope), nx=Math.cos(p.th)*inv, ny=slope*inv, nz=Math.sin(p.th)*inv;
      let bx=ny*tz-nz*ty, by=nz*tx-nx*tz, bz=nx*ty-ny*tx;
      const bLen=Math.max(1e-5,Math.hypot(bx,by,bz));
      bx/=bLen; by/=bLen; bz/=bLen;
      // 按世界高度 y 严格单调淡入与柔和蓬松收宽，避免硬断面、细硬丝线及穿入地面以下
      const hNorm=T.MathUtils.smoothstep(p.y,5.5,24.5);
      const wScale=0.66+(1-0.66)*Math.pow(hNorm,0.55);
      const baseW=wKeep*0.88*wScale;
      const rho=Math.sqrt(8*(1-Math.cbrt(1-er()))), angle=er()*tau;
      const along=rho*Math.cos(angle)*baseW;
      const outScale=Math.min(1.0,wScale*1.34);
      const outward=rho*Math.sin(angle)*(1.1+1.60*p.h)*outScale*rndKeep + along*rollKeep;
      // 纯高度严格单调淡入（f(0)=0, f(1)=1，在 [0,1] 上导数恒正），使 6->9.2s 右下显影弧与全周贴地段柔和蓬松
      const eFade=Math.pow(hNorm,0.82)*T.MathUtils.lerp(1.28,1.0,hNorm);
      const energy=(.126+er()*(.295-.126))*(er()<.042?1.65:1)*gKeep*1.48*eFade;
      const px=p.x+bx*along+nx*outward, py=Math.max(0.5,p.y+by*along+ny*outward), pz=p.z+bz*along+nz*outward;
      const rad=Math.max(1,Math.hypot(px,pz));
      const nearFactor=.045*T.MathUtils.smoothstep(rad,22,48);
      // 树身越近地面越宽厚，纯对称树背遮挡随贴地高度平滑加深（前半球 nd>=nd_hi 恒为 1.0 满亮）
      const occExt=T.MathUtils.lerp(0.97,0.76,hNorm);
      body.ribbonMeta.push(1/rad,nearFactor,occExt);
      const szScale=T.MathUtils.lerp(1.12,1.18,Math.pow(hNorm,0.5));
      grain(body,px,py,pz,
        [energy,energy*(.70+er()*.11),energy*(.77+er()*.11)],(2.6+er()*(4.65-2.6))*szScale,er()*63,-3);
    }
  }
  buildRibbon(body);
  const highlights=cloud();
  for(let i=0;i<640;i++){
    const index=Math.floor(random()*body.positions.length/3)*3;
    const tipLight=clamp(-body.traits[index+2]-2,0,1);
    const mask=T.MathUtils.smoothstep(body.colors[index],.015,.10)*(1-.75*tipLight);
    grain(highlights,body.positions[index],body.positions[index+1],body.positions[index+2],
      [.97*mask,.82*mask,.87*mask],between(4.2,7.5),random(),1);
  }
  // 在 highlights 采样后对丝带 63,400 个顶点做独立种子确定性洗牌：
  // Screen 混合满足交换律与结合律，打散螺旋顺序可彻底消除 Apple Metal TBDR 同像素 RAW 串行阻塞，同时保持全部粒子与亮点采样不变
  {
    const count=body.positions.length/3;
    let shuffleSeed=1357924681;
    for(let i=count-1;i>0;i--){
      shuffleSeed=(Math.imul(1664525,shuffleSeed)+1013904223)>>>0;
      const j=Math.floor((shuffleSeed/4294967296)*(i+1));
      const a=i*3, b=j*3;
      for(let k=0;k<3;k++){
        let tmp=body.positions[a+k]; body.positions[a+k]=body.positions[b+k]; body.positions[b+k]=tmp;
        tmp=body.colors[a+k]; body.colors[a+k]=body.colors[b+k]; body.colors[b+k]=tmp;
        tmp=body.traits[a+k]; body.traits[a+k]=body.traits[b+k]; body.traits[b+k]=tmp;
        tmp=body.ribbonMeta[a+k]; body.ribbonMeta[a+k]=body.ribbonMeta[b+k]; body.ribbonMeta[b+k]=tmp;
      }
    }
  }
  points(tree,body,3,true,true);
  points(tree,highlights,4,true);
  // 树体内部璀璨星钻与深暗梅紫体光，外廓严格贴合饱满圆锥边界
  // Keep the independent interior population stable when the ribbon is resampled.
  seed=298558089;
  for(let i=0;i<3700;i++){
    const yNorm=Math.pow(random(),.44);
    const maxR=(tipR*.75+(baseR*.95-tipR*.75)*Math.pow(yNorm,.90));
    const radius=maxR*Math.pow(random(),.55), a=random()*tau;
    const g=random(), v=between(.11,.81), warm=random();
    const diamond=g>(yNorm>.42?.915:.962);
    const champagne=warm>.80;
    const color=diamond ? (champagne?[1.24,1.10,.86]:[1.23,1.20,1.23]) : [v*.78,v*(.55+.13*warm),v*(.60+.14*warm)];
    const size=diamond ? 5.4+3.8*g*g : 2.5+g*g*4.3;
    grain(inside,radius*Math.cos(a),tipY-treeH*yNorm,radius*Math.sin(a),
      color.map(channel=>channel*(1-0.22*Math.exp(-((yNorm-.66)**2)/.035))),size,random(),1);
  }
  for(let i=0;i<6100;i++){
    const yNorm=Math.sqrt(random());
    const maxR=(tipR*.7+(baseR*.96-tipR*.7)*Math.pow(yNorm,.90));
    const r=maxR*Math.sqrt(random()), a=random()*tau;
    grain(inside,r*Math.cos(a),tipY-treeH*yNorm,r*Math.sin(a),[.066,.020,.032],between(6.2,9.0),random(),0);
  }
  points(tree,inside,2,true);

  const filament=cloud();
  const starPos=worldPoint(631,211,0);
  const root=worldPoint(631,222,0);
  const split=worldPoint(631,224.1,0);
  const asVector=turn=>{
    const p=helixCenter(turn);
    return new T.Vector3(p.x,p.y,p.z);
  };
  function tangentAt(turn){
    return asVector(turn+.0001).sub(asVector(turn)).normalize();
  }
  // The two edges of the tiny hook cross in projection. Their different depths
  // reveal the opening progressively higher as the crown turns through the shot.
  const departure=worldPoint(631.3,225.1,.4).sub(split);
  const hook=new T.CubicBezierCurve3(root,worldPoint(630.8,222.8,-.1),
    split.clone().sub(departure.clone().multiplyScalar(.42)),split);
  const left=new T.CurvePath(), shoulder=worldPoint(632.4,233.1,5.7);
  const descent=worldPoint(632.0,236.2,7.4).sub(shoulder);
  left.add(new T.CubicBezierCurve3(split,split.clone().add(departure),
    shoulder.clone().sub(descent),shoulder));
  const leftEnd=asVector(0);
  left.add(new T.CubicBezierCurve3(shoulder,shoulder.clone().addScaledVector(descent,1.6),
    leftEnd.clone().addScaledVector(tangentAt(0),-1.5),leftEnd));
  const right=new T.CurvePath(), lip=worldPoint(628.0,228.0,-3.4);
  const outwards=worldPoint(628.3,229.7,-3.8).sub(lip);
  right.add(new T.CubicBezierCurve3(split,split.clone().addScaledVector(departure,.4),
    lip.clone().sub(outwards),lip));
  const bulge=worldPoint(642.3,245,-10.8), lower=worldPoint(644.7,248,-9.6).sub(bulge);
  right.add(new T.CubicBezierCurve3(lip,lip.clone().addScaledVector(outwards,3.5),
    bulge.clone().sub(lower.clone().multiplyScalar(2.)),bulge));
  const rightEnd=asVector(.30);
  right.add(new T.CubicBezierCurve3(bulge,bulge.clone().add(lower),
    rightEnd.clone().addScaledVector(tangentAt(.30),-2),rightEnd));
  function dustCurve(curve,radius,light,diameter,tintEnd){
    const count=Math.ceil(curve.getLength()*18);
    for(let i=0;i<count;i++){
      const u=(i+random())/count,p=curve.getPointAt(u);
      const rose=tintEnd?T.MathUtils.smoothstep(u,.68,1):0;
      const k=between(.70,1)*light*(1-.32*rose);
      grain(filament,p.x+between(-radius,radius),p.y+between(-radius,radius),p.z+between(-radius,radius),
        [k,k*(.82-.10*rose),k*(.49+.39*rose)],diameter*between(.9,1.1),random(),0);
    }
  }
  dustCurve(hook,.30,.110,2.75,false);
  dustCurve(left,.78,.124,4.7,true);
  dustCurve(right,.56,.049,3.15,true);
  for(let i=0;i<440;i++){
    const u=random(),p=helixCenter(.27*u),w=.80+1.8*u,v=between(.045,.16);
    grain(filament,p.x+between(-w,w),p.y+between(-w,w),p.z+between(-w,w),
      [v,v*.79,v*(.70+.2*u)],between(2.3,3.8),random(),0);
  }
  points(tree,filament,4);
  function luminousTexture(star) {
    const c=document.createElement('canvas'); c.width=c.height=256;
    const ctx=c.getContext('2d'), mid=128;
    const g=ctx.createRadialGradient(mid,mid,1,mid,mid,star?104:124);
    const stops=star ? [
      [0,'#fff0cc'],[.40,'rgba(255,215,149,.65)'],[.62,'rgba(236,174,82,.18)'],[1,'rgba(217,151,64,0)']
    ] : [
      [0,'#fffceb'],[.13,'#fff5d9'],[.27,'rgba(255,231,178,.91)'],[.52,'rgba(248,199,120,.48)'],[1,'rgba(226,160,75,0)']
    ];
    for(const [offset,color] of stops)g.addColorStop(offset,color);
    ctx.fillStyle=g;ctx.fillRect(0,0,256,256);
    if(!star){
      // Short anisotropic diffraction rays stay inside the soft champagne halo.
      ctx.save();ctx.translate(mid,mid);ctx.rotate(-.16);
      for(const [length,width] of [[64,6.2],[42,4.2],[58,5.5],[40,4.0]]){
        const ray=ctx.createLinearGradient(0,0,length,0);
        ray.addColorStop(0,'#fffce6');ray.addColorStop(.40,'rgba(255,239,194,.88)');
        ray.addColorStop(1,'rgba(255,212,142,0)');
        ctx.fillStyle=ray;ctx.beginPath();ctx.moveTo(0,-width);ctx.lineTo(length,0);
        ctx.lineTo(0,width);ctx.fill();ctx.rotate(Math.PI/2);
      }
      ctx.restore();
    }
    if(star){
      ctx.beginPath();
      for(let i=0;i<10;i++){
        const a=i*Math.PI/5-Math.PI/2,r=i%2?32.48:67.2;
        const x=mid+r*Math.cos(a),y=mid+r*Math.sin(a);
        if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
      }
      ctx.closePath();ctx.shadowColor='#ffe5a5';ctx.shadowBlur=17;
      ctx.fillStyle='#fffbe6';ctx.fill();
      ctx.globalAlpha=.30;ctx.fill();ctx.globalAlpha=1;
      ctx.shadowBlur=0;ctx.lineWidth=1.8;ctx.strokeStyle='#fff0be';ctx.stroke();
    }
    const texture=new T.CanvasTexture(c);
    texture.colorSpace=T.SRGBColorSpace;
    return texture;
  }
  function sprite(texture,size,where,order){
    const material=new T.SpriteMaterial({map:texture,transparent:true,depthTest:false,depthWrite:false,toneMapped:false});
    const spr=new T.Sprite(material);
    spr.scale.set(size,size,1);spr.renderOrder=order;where.add(spr);return spr;
  }
  const star=sprite(luminousTexture(true),52,scene,6);
  star.position.copy(starPos);
  // 树底正前中央暖金光团贴合最底圈正面，随相机方位角保持在正前方可见
  const footLocal=worldPoint(630,444,baseR+1);
  const amber=sprite(luminousTexture(false),26,beacon,5);
  amber.position.copy(footLocal);
  // The accepted beacon and its warm specks have their own deterministic stream.
  seed=2630657303;
  const sparks=cloud();
  for(let i=0;i<120;i++){
    const a=random()*tau, r=Math.pow(random(),.67)*10, k=between(.08,.36);
    grain(sparks,footLocal.x+r*Math.cos(a),footLocal.y+Math.sin(a)*r,footLocal.z+between(-1,1),
      [k,k*.82,k*.51],between(2.4,4.4),random(),1);
  }
  points(beacon,sparks,6);

  // Equal-population direction bins measured on each side at 30 fps.
  // Columns: angle bounds (degrees from down), then 5th/50th/95th speed in reference pixels/s.
  const leftDrift=[
    [-156.2,-93.2,3.5,17.4,77.2],
    [-92.4,-39.6,24.3,52.0,80.7],
    [-38.8,-17.7,16.6,31.3,54.7],
    [-16.7,10.7,12.0,24.9,42.3],
    [11.8,31.1,11.9,21.6,31.4],
    [31.5,45.6,15.7,26.6,39.2],
    [45.8,53.2,16.1,25.3,36.2],
    [54.1,62.1,13.6,26.1,33.4],
    [62.4,73.0,18.8,25.5,36.9],
    [73.7,95.9,16.2,26.9,37.2],
    [96.2,105.2,10.7,22.7,38.8],
    [105.9,146.5,6.6,15.2,33.5]
  ], rightDrift=[
    [-89.1,-56.0,8.7,49.0,124.5],
    [-55.4,-33.9,8.2,56.2,94.7],
    [-32.8,-14.7,5.6,33.7,59.0],
    [-13.1,0.3,10.5,31.1,44.4],
    [1.8,14.4,13.8,27.7,37.6],
    [14.7,26.6,8.9,25.4,36.9],
    [28.1,36.7,11.3,26.5,36.6],
    [36.9,45.5,8.3,25.2,36.3],
    [46.8,54.1,14.7,25.6,34.7],
    [54.6,66.0,8.1,25.5,33.9],
    [66.8,78.4,7.8,22.8,39.2],
    [78.5,88.0,14.4,31.0,44.4]
  ];
  seed=2244350549;
  const snowBudget=34000, skyDust=cloud();
  skyDust.velocity=[];
  for(let i=0;i<snowBudget;i++){
    const x=between(-2240,2240), z=between(-1250,980), y=between(-30,1020);
    const depth=Math.max(240,distance-y*sine-z*cosine)/distance;
    const rightWeight=T.MathUtils.smoothstep(x/depth,-170,170);
    const band=pickDrift(random()<rightWeight ? rightDrift : leftDrift);
    const angle=between(band[0],band[1])*Math.PI/180;
    const quantile=random();
    const speed=quantile<.5 ? T.MathUtils.lerp(band[2],band[3],quantile*2)
                            : T.MathUtils.lerp(band[3],band[4],(quantile-.5)*2);
    const dx=speed*Math.sin(angle)*depth, fall=speed*Math.cos(angle)*depth;
    skyDust.velocity.push(dx,-fall*cosine,fall*sine);
    const group=random(), bokeh=group<.017, bright=group>0.79;
    const diameter=bokeh?between(18,34):bright?between(7.2,10.1):between(2.5,5.9);
    const size=diameter*depth;
    const light=bokeh?between(.022,.075):bright?between(.50,.88):between(0.14,0.52);
    const warm=bokeh?.55:between(.80,.98);
    grain(skyDust,x,y,z,[light,light*(.59+.41*warm),light*warm],size,random(),2);
  }
  function pickDrift(bins){return bins[Math.floor(random()*bins.length)];}
  const snow=points(scene,skyDust,1);
  // Broad arc crests dissolve into irregular azimuthal patches and scattered gold grains.
  const ground=new T.Group(), sand=cloud();
  scene.add(ground);
  for(let i=0;i<228000;i++){
    const r=Math.sqrt(random())*660, a=random()*tau;
    const hollow=clamp((r-74)/30,0,1);
    const fade=Math.exp(-Math.pow(r/395,2.45));
    const bandBreak=clamp((r-125)/250,0,1);
    const phaseDrift=Math.sin(a*4+r*.013)+.55*Math.sin(a*7-r*.030);
    const patch=.5+.5*Math.sin(3*a+.021*r+.75*Math.sin(5*a-.027*r));
    const crest=.5+.5*Math.cos(r*.148+1.25*Math.sin(r*.035)+1.30*Math.sin(a*2+r*.018)+(.55+.65*bandBreak)*phaseDrift);
    const ridges=.05+.95*Math.pow(crest,2.5);
    const ridgeDensity=(.42+.50*bandBreak)+(1.-.68*bandBreak)*(.21+.49*patch)*ridges;
    if(random()>(.026+.974*hollow)*fade*ridgeDensity)continue;
    const glint=random(), gold=random(), lum=(.092+.46*Math.pow(glint,1.6))*(1.-.15*bandBreak);
    const valley=1-ridges;
    const shade=1-.13*valley*(1-.50*bandBreak);
    const size=2.65+Math.pow(random(),1.8)*4.1+(glint>.973?1.5:0);
    const light=lum*shade*(glint>.973?1.34:1.0);
    grain(sand,r*Math.cos(a),between(-1.6,1.6),r*Math.sin(a),
      [light,light*(.80+.17*gold),light*(.46+.41*(1-gold))],size,random(),-1);
  }
  // Pinhole glints along the shadowed near rim. The underlying hollow stays dark.
  const shadowDust=cloud();
  for(let i=0;i<104;i++){
    const a=random()*tau,r=between(36,92),value=between(.25,.78);
    grain(shadowDust,r*Math.cos(a),between(-1.2,2.0),r*Math.sin(a),
      [value,value*.94,value*between(.75,.98)],between(4.4,7.0),random(),-1);
  }
  points(ground,shadowDust,0);
  const sandCloud=points(ground,sand,0);
  const bedMesh=new T.PlaneGeometry(1900,1900);
  bedMesh.rotateX(-Math.PI/2);
  const bed=new T.Mesh(bedMesh,new T.ShaderMaterial({
    vertexShader:'varying vec2 local; void main(){local=position.xz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader:`varying vec2 local;
      void main(){float r=length(local); float a=atan(local.y,local.x);
        float haze=exp(-pow(r/405.,2.35))*smoothstep(68.,120.,r);
        float ring=.79+.14*cos(.148*r+1.25*sin(.035*r)+1.05*sin(2.*a+.018*r));
        float footDust=exp(-pow(abs(r-61.)/44.,2.));
        gl_FragColor=vec4((vec3(2.,1.,1.)+footDust*vec3(13.,8.,5.)+haze*ring*vec3(22.,14.,10.))/255.,1.);}`,
    depthWrite:false,depthTest:false
  }));
  bed.renderOrder=-2;ground.add(bed);
  const groundCount=sandCloud.geometry.attributes.position.count;
  let portrait=false, scaleX=1,scaleY=1, anchorX=631,anchorY=445;
  let ratio=1, quality=1;
  const pose={yaw:0,pitch:elevation,zoom:1}, target={...pose};
  const pointers=new Map(); let pinch=0;
  const pointerDistance=()=>{
    const [a,b]=pointers.values();return a&&b?Math.hypot(a.x-b.x,a.y-b.y):0;
  };
  canvas.addEventListener('pointerdown',event=>{
    if(event.button!==0 && event.pointerType==='mouse')return;
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    pinch=pointerDistance();
  });
  canvas.addEventListener('pointermove',event=>{
    const old=pointers.get(event.pointerId); if(!old)return;
    const dx=event.clientX-old.x, dy=event.clientY-old.y;
    old.x=event.clientX;old.y=event.clientY;
    if(pointers.size===1){
      target.yaw-=dx*.006;target.pitch=clamp(target.pitch+dy*.0034,.16,1.10);
    }else{
      const now=pointerDistance();
      if(pinch>3)target.zoom=clamp(target.zoom*now/pinch,.67,2.8);
      pinch=now;
    }
  });
  for(const type of ['pointerup','pointercancel','lostpointercapture']){
    canvas.addEventListener(type,e=>{pointers.delete(e.pointerId);pinch=pointerDistance();});
  }
  canvas.addEventListener('wheel',event=>{
    event.preventDefault();
    const unit=event.deltaMode===1?16:event.deltaMode===2?innerHeight:1;
    target.zoom=clamp(target.zoom*Math.exp(-event.deltaY*unit*.0014),.67,2.8);
  },{passive:false});
  let phaseReset=null;
  const signedAngle=a=>T.MathUtils.euclideanModulo(a+Math.PI,tau)-Math.PI;
  function reset(){
    phaseReset={elapsed:0,tree:signedAngle(tree.rotation.y),ground:signedAngle(ground.rotation.y)};
    pose.yaw=T.MathUtils.euclideanModulo(pose.yaw+Math.PI,tau)-Math.PI;
    Object.assign(target,{yaw:0,pitch:elevation,zoom:1});
  }
  document.querySelector('#reset').addEventListener('click',reset);
  document.addEventListener('keydown',e=>{if(!e.repeat&&!e.metaKey&&!e.ctrlKey&&e.key.toLowerCase()==='r')reset();});
  function resize(){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    portrait=w/h<.8;
    // 强制全尺寸等比缩放（scaleX === scaleY），彻底避免分屏/窄窗口挤压树体或把扁平星海拉圆
    const uniformScale=portrait ? (w*.45/180) : Math.min(w/1230, h/720);
    scaleX=uniformScale; scaleY=uniformScale;
    anchorX=portrait?w*.50:w*631/1230;anchorY=portrait?h*.595:h*445/720;
    ratio=Math.min(devicePixelRatio||1,portrait?1.4:2)*quality;
    renderer.setPixelRatio(ratio);renderer.setSize(w,h,false);
    sandCloud.geometry.setDrawRange(0, Math.round(groundCount*(portrait?.9:1)));
    snow.geometry.setDrawRange(0,Math.round(snowBudget*(portrait?.76:1)*Math.max(.75,quality)));
  }
  new ResizeObserver(resize).observe(canvas);resize();
  const pivot=new T.Vector3(0,pivotHeight,0), back=new T.Vector3(), up=new T.Vector3(), aim=new T.Vector3();
  function updateView(){
    const ey=pose.pitch,az=pose.yaw;
    back.set(Math.sin(az)*Math.cos(ey),Math.sin(ey),Math.cos(az)*Math.cos(ey));
    up.set(-Math.sin(az)*Math.sin(ey),Math.cos(ey),-Math.cos(az)*Math.sin(ey));
    camera.position.copy(pivot).addScaledVector(back,distance-pivotHeight*sine).addScaledVector(up,-pivotHeight*cosine);
    camera.up.copy(up);aim.copy(camera.position).sub(back);camera.lookAt(aim);
    const w=canvas.clientWidth,h=canvas.clientHeight;
    const fx=distance*scaleX*pose.zoom,fy=distance*scaleY*pose.zoom;
    camera.projectionMatrix.makePerspective(-anchorX/fx,(w-anchorX)/fx,anchorY/fy,-(h-anchorY)/fy,1,6000);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    uniforms.pixels.value=scaleY*ratio*pose.zoom;
    beacon.rotation.y=az;
  }
  let t=0,last=0,frameWindow=0,frameCount=0;
  function draw(stamp){
    requestAnimationFrame(draw);
    if(document.hidden){last=0;return;}
    const dt=last?Math.min((stamp-last)/1000,.12):0;last=stamp;t+=dt;
    const blend=1-Math.exp(-dt*12);
    for(const key of ['yaw','pitch','zoom']){
      pose[key]+=(target[key]-pose[key])*blend;
      if(Math.abs(target[key]-pose[key])<.00002)pose[key]=target[key];
    }
    if(portrait && dt>0){
      frameWindow+=dt;
      frameCount++;
      if(frameWindow>=1.2){
        if(frameCount/frameWindow<55 && quality>.74){
          quality=Math.max(.74,quality-.12);
          resize();
        }
        frameWindow=0;frameCount=0;
      }
    }
    updateView();uniforms.clock.value=t;
    if(phaseReset){
      phaseReset.elapsed+=dt;
      const u=Math.min(1,phaseReset.elapsed/.72);
      const remaining=1-u*u*(3-2*u);
      tree.rotation.y=phaseReset.tree*remaining;
      ground.rotation.y=phaseReset.ground*remaining;
      if(u===1)phaseReset=null;
    }else{
      // 柔和缓慢自转，既保留优雅流转感又不显急促
      tree.rotation.y=(tree.rotation.y-.082*dt)%tau;
      ground.rotation.y=(ground.rotation.y-.088*dt)%tau;
    }
    amber.material.opacity=.94+.06*Math.sin(t*2.1);
    renderer.render(scene,camera);
    if(!canvas.dataset.ready)canvas.dataset.ready='true';
  }
  requestAnimationFrame(draw);
})();
