import { sampleCloud } from './particle-dynamics.js';
import { cloudMappingGLSL } from './deep-space.js';
import { SOCIALS, portraitScaleForWidth } from './social-layout.js';
import { createPortraitPointField, portraitPointFieldGLSL } from './portrait-point-field.js';
import { createSocialHoverPulse } from './social-hover-pulse.js';

const GLYPHS = {
  kick: {url: new URL('./assets/kick-mark.svg', import.meta.url).href, color: 0x53fc18, seed: 0x4b49434b, count: 8000},
  twitch: {url: new URL('./assets/twitch-glitch-mask.svg', import.meta.url).href, color: 0x9146ff, seed: 0x54574954, count: 9200},
  youtube: {url: new URL('./assets/youtube-social.svg', import.meta.url).href, color: 0xff435a, seed: 0x59545542, count: 8800},
  starvios: {url: new URL('./assets/starvios-social.svg', import.meta.url).href, color: 0xff53a2, seed: 0x53544152, count: 6400},
  instagram: {url: new URL('./assets/instagram-social.svg', import.meta.url).href, color: 0xe66aaf, seed: 0x494e5354, count: 9200},
  tiktok: {url: new URL('./assets/tiktok-social.svg', import.meta.url).href, color: 0x80deda, seed: 0x544b544b, count: 9200}
};
// The host owns labels/real links and ordering; this module only draws their glyphs.
const DEFINITIONS = SOCIALS.map(({id}) => {
  if (!GLYPHS[id]) throw new Error('Social particle glyph missing: ' + id);
  return {id, ...GLYPHS[id]};
});
// The glyphs form almost together with AMY, a beat behind her. Measured on one wheel
// step (1440x900, three runs): her grains fly from amyGather .06 to .60 in ~667 ms.
// The glyphs' target spans amyGather .14-.72, i.e. ~120 ms after her at both ends, and
// is then followed in time, so no scroll speed can play them faster than she forms.
// GLYPH_SPAN leaves ~24 ms between consecutive glyphs.
const ENTRANCE_FROM=.14,ENTRANCE_TO=.72,ENTRANCE_SECONDS=.67,EXIT_SECONDS=.5,GLYPH_SPAN=.82;
function random(seed) { let n = seed >>> 0; return () => { n ^= n << 13; n ^= n >>> 17; n ^= n << 5; return (n >>> 0) / 4294967296; }; }

const vertexShader = `
attribute vec4 aMotion;
attribute vec3 aCloud;
attribute float aEnergy;
uniform vec3 uTarget;
uniform float uSize,uTime,uGather,uRelease,uBirth,uOutflow,uReduced,uInteraction;
uniform float uGrainScale,uTilt;
uniform vec2 uNebulaAxis;
uniform float uCloudScale;
varying float vSeed,vVisibility,vFormation,vEnergy,vGlow;
varying vec3 vDust;
${cloudMappingGLSL}
${portraitPointFieldGLSL}
void main(){
 float seed=aMotion.z, phase=seed*6.2831853;
 // Arrival order as in AMY's fusion: grain first, then distance from the glyph's core.
 float order=clamp(seed*.68+clamp(length(aMotion.xy)*1.5,0.0,1.0)*.32,0.0,1.0);
 float gather=smoothstep(order*.34,.66+order*.34,uGather);
 float release=smoothstep(fract(seed*7.13+.17)*.18,.82+fract(seed*7.13+.17)*.18,uRelease);
 float formed=gather*(1.0-release);
 mat2 tilt=mat2(cos(uTilt),sin(uTilt),-sin(uTilt),cos(uTilt));
 vec3 target=uTarget+vec3(tilt*(aMotion.xy*uSize),0.0);
 vec3 corner=vec3(tilt*((position.xy-aMotion.xy)*uSize*uGrainScale),position.z*uSize);
 vec3 cloud=nebulaCloud(aCloud,uNebulaAxis)*mix(.28,1.0,uBirth);
 cloud.xy*=uCloudScale;
 cloud+=vec3(sin(uTime*.31+aCloud.z*2.1)*.055,cos(uTime*.27+aCloud.x*2.4)*.045,sin(uTime*.23+aCloud.y*2.3)*.070);
 vec3 entry=nebulaTransit(cloud,target,gather,seed,1.0);
 vec3 exitCloud=cloud;
 vec3 center=nebulaTransit(entry,exitCloud,release,seed,-.75);
 center.x+=uOutflow*5.2;
 center.y+=sin(uOutflow*3.14159265)*.14;
 if(gather>=1.0&&release<=0.0)center=target;
 float presence=uBirth*(1.0-uOutflow),grow=1.0,swell=0.0;
 vVisibility=presence;vGlow=0.0;
 if(uReduced>.5){center=target;vVisibility*=uGather*(1.0-uRelease);}
 else center=mix(center,applyPortraitPointField(center,seed),uInteraction*formed);
 vSeed=seed;vFormation=formed;vEnergy=aEnergy;
 vDust=nebulaDustColor(seed,aCloud.x*1.35+aCloud.z*.42);
 if(uReduced<.5){
  // Every grain is in flight within the first third of its path, and the ones
  // absent from the resting dust swell from nothing instead of switching on.
  vVisibility*=mix(.24,1.0,clamp(formed/.35,0.0,1.0));
  float born=(seed/max(presence,.0001)-.24)/.76;
  if(born>0.0)grow=smoothstep(0.0,1.0,(formed-born*.35)/.30);
  // Speed lights and swells the grain; both are spent as it lands on the glyph.
  if(formed>0.0&&formed<1.0){
   vGlow=pow(max(0.0,sin(pow(formed,1.25)*3.14159265)),1.2);
   swell=max(0.0,sin(formed*3.14159265))*.30;
  }
 }
 gl_Position=projectionMatrix*modelViewMatrix*vec4(center+corner*(uReduced>.5?1.0:(mix(.28,1.0,formed)+swell)*grow),1.0);
}`;
const fragmentShader = `
uniform vec3 uBrand;
varying float vSeed,vVisibility,vFormation,vEnergy,vGlow;
varying vec3 vDust;
void main(){
 if(vVisibility<=0.0||vSeed>=vVisibility)discard;
 vec3 neutral=vec3(.76,.79,.85);
 vec3 tint=mix(neutral,uBrand,pow(vFormation,1.5)*.72);
 tint=mix(vDust,tint,smoothstep(0.0,.55,vFormation));
 gl_FragColor=vec4(tint*vEnergy*(1.0+vGlow*1.6),1.0);
}`;

async function rasterize(url) {
  const image = new Image(); image.src = url; await image.decode();
  const canvas = document.createElement('canvas');
  // A viewBox-only SVG can report 0×0 in some browsers; a square canvas keeps its
  // proportions (preserveAspectRatio) and the opaque-bounds crop below finds the mark.
  const aspect = image.naturalWidth && image.naturalHeight ? image.naturalHeight / image.naturalWidth : 1;
  canvas.width = 512; canvas.height = Math.round(512 * aspect);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
  let left = canvas.width, top = canvas.height, right = 0, bottom = 0;
  for (let y=0;y<canvas.height;y++) for(let x=0;x<canvas.width;x++) if(data[(y*canvas.width+x)*4+3]>190){left=Math.min(left,x);top=Math.min(top,y);right=Math.max(right,x);bottom=Math.max(bottom,y);}
  const width=right-left+1,height=bottom-top+1,guard=Math.max(2,Math.ceil(width*.007)),pixels=[];
  for(let y=top+guard;y<=bottom-guard;y++)for(let x=left+guard;x<=right-guard;x++){
    let solid=true;for(const dx of [-guard,0,guard])for(const dy of [-guard,0,guard])if(data[((y+dy)*canvas.width+x+dx)*4+3]<225)solid=false;
    if(solid)pixels.push(y*canvas.width+x);
  }
  if(!pixels.length)throw new Error('Máscara de plataforma vacía: '+url);
  return { pixels, sourceWidth:canvas.width, left,top,width,height };
}

function buildGeometry(THREE, mask, seed, count) {
  const rand=random(seed),positions=new Float32Array(count*12),motion=new Float32Array(count*16),cloud=new Float32Array(count*12),energy=new Float32Array(count*4),indices=new Uint32Array(count*6);
  for(let q=0;q<count;q++){
    const pixel=mask.pixels[Math.floor(rand()*mask.pixels.length)],py=Math.floor(pixel/mask.sourceWidth),px=pixel-py*mask.sourceWidth;
    const x=(px-mask.left+.5)/mask.width-.5,y=(mask.height*.5-(py-mask.top+.5))/mask.width;
    const radius=.0035+rand()*.0025,angle=rand()*Math.PI*2,cs=Math.cos(angle),sn=Math.sin(angle),phase=rand();
    // The old procedural cloud (replaced by sampleCloud) drew 15 values per particle; keep them so the seeded sequence is unchanged.
    for(let d=0;d<15;d++)rand();
    const sourceCloud=sampleCloud(q,seed);
    const e=.19+rand()*.62;
    for(let k=0;k<4;k++){
      const v=q*4+k,lx=(k===0||k===3?-radius:radius),ly=k<2?-radius:radius;
      positions.set([x+lx*cs-ly*sn,y+lx*sn+ly*cs,0],v*3);motion.set([x,y,phase,0],v*4);cloud.set(sourceCloud,v*3);energy[v]=e;
    }
    indices.set([q*4,q*4+1,q*4+2,q*4,q*4+2,q*4+3],q*6);
  }
  const geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));geometry.setAttribute('aMotion',new THREE.BufferAttribute(motion,4));geometry.setAttribute('aCloud',new THREE.BufferAttribute(cloud,3));geometry.setAttribute('aEnergy',new THREE.BufferAttribute(energy,1));geometry.setIndex(new THREE.BufferAttribute(indices,1));
  return geometry;
}

export async function createPlatformMeshes({ THREE, scene, camera }) {
  const groups=[];
  // Resolve every mask first; a failed image can retry without duplicate scene meshes.
  const masks=await Promise.all(DEFINITIONS.map(definition=>rasterize(definition.url)));
  for(const [index,definition]of DEFINITIONS.entries()){
    const mask=masks[index],field=createPortraitPointField(THREE);
    const uniforms={...field.uniforms,uTarget:{value:new THREE.Vector3()},uSize:{value:1},uTime:{value:0},uGather:{value:1},uRelease:{value:0},uBirth:{value:1},uOutflow:{value:0},uReduced:{value:0},uInteraction:{value:1},uPointerStrength:field.uniforms.uPointPointerStrength,uBrand:{value:new THREE.Color(definition.color)},uNebulaAxis:{value:new THREE.Vector2(.86,-.51)},uCloudScale:{value:1}};
    uniforms.uGrainScale={value:1.32};uniforms.uTilt={value:[-.18,.18,-.13,.13,.16,-.16][index]};
    const material=new THREE.ShaderMaterial({uniforms,vertexShader,fragmentShader,side:THREE.DoubleSide,depthWrite:true,depthTest:true});
    const mesh=new THREE.Mesh(buildGeometry(THREE,mask,definition.seed,definition.count),material);mesh.name='platform-'+definition.id;mesh.frustumCulled=false;scene.add(mesh);
    // Match the shader's tilted, enlarged corners without changing source arrays.
    const p=mesh.geometry.attributes.position.array,m=mesh.geometry.attributes.aMotion.array;
    const cs=Math.cos(uniforms.uTilt.value),sn=Math.sin(uniforms.uTilt.value),bounds={left:Infinity,right:-Infinity,bottom:Infinity,top:-Infinity};
    for(let v=0;v<p.length/3;v++){
      const x=m[v*4]+(p[v*3]-m[v*4])*uniforms.uGrainScale.value,y=m[v*4+1]+(p[v*3+1]-m[v*4+1])*uniforms.uGrainScale.value;
      const rx=x*cs-y*sn,ry=x*sn+y*cs;
      bounds.left=Math.min(bounds.left,rx);bounds.right=Math.max(bounds.right,rx);bounds.bottom=Math.min(bounds.bottom,ry);bounds.top=Math.max(bounds.top,ry);
    }
    const group={id:definition.id,mesh,uniforms,field,aspect:mask.height/mask.width,bounds};
    group.pulse=createSocialHoverPulse({THREE,scene,group});groups.push(group);
  }
  const projected=new THREE.Vector3();
  let viewportWidth=innerWidth,viewportHeight=innerHeight;
  // value follows the scroll target in time; glyphs holds each icon's own share of it.
  const entrance={value:0,target:0,glyphs:Object.fromEntries(groups.map(group=>[group.id,0]))};
  let lastTime=NaN;
  const api={
    groups,
    entranceValue(){return entrance.value;},
    entranceStats(){return {value:entrance.value,target:entrance.target,settled:entrance.value===entrance.target,glyphs:{...entrance.glyphs}};},
    layout({width,height,camera:nextCamera}){
      camera=nextCamera;viewportWidth=width;viewportHeight=height;
      const worldPerPixel=(camera.right-camera.left)/width;
      const glyphPixels=Math.min(122,Math.max(51,51+(width-320)*.23),height*.14);
      const photoHalf=portraitScaleForWidth(width)*width/(camera.right-camera.left);
      const radiusX=photoHalf+glyphPixels*.65+Math.min(100,Math.max(52,width*.065))+75;
      const orbit=[[-.78,-.58],[.96,-.72],[-1.08,-.05],[1.06,.08],[-.98,.62],[.88,.76]];
      const narrow=width<700&&height>width;
      const stagger=Math.max(.3,Math.min(1,(height-500)/344));
      const upper=Math.max(124,height*.5-photoHalf-glyphPixels*.5-65);
      const lower=Math.min(height-140,height*.5+photoHalf+glyphPixels*.5+45);
      const mobileX=[.20,.54,.83,.16,.49,.81],mobileY=[-38,-75,-22,38,72,18];
      for(const [index,group]of groups.entries()){
        const size=glyphPixels/Math.max(1,group.aspect)*worldPerPixel;
        const bounds=group.bounds,halfWidth=(bounds.right-bounds.left)*size/worldPerPixel*.5,halfHeight=(bounds.top-bounds.bottom)*size/worldPerPixel*.5;
        const safeX=Math.max(58,halfWidth+12);
        const px=Math.max(safeX,Math.min(width-safeX,narrow?width*mobileX[index]:width*.5+orbit[index][0]*radiusX));
        const py=Math.max(82+halfHeight,Math.min(height-64-30-halfHeight,narrow?(index<3?upper:lower)+mobileY[index]*stagger:height*.5-15+orbit[index][1]*height*.40));
        // Place the actual rotated bounds center; horizontal labels follow it.
        const x=camera.left+px/width*(camera.right-camera.left)-(bounds.left+bounds.right)*size*.5;
        const y=camera.top-py/height*(camera.top-camera.bottom)-(bounds.bottom+bounds.top)*size*.5;
        group.uniforms.uSize.value=size;group.uniforms.uTarget.value.set(x,y,.12);
        group.field.resize(camera,height);
        // AMY's exact field, in the glyph's spatial units: same force/seed response.
        group.uniforms.uPointFieldScale.value=glyphPixels*worldPerPixel;
        const blend=Math.max(0,Math.min(1,(width/height-.5)/.7));
        group.uniforms.uNebulaAxis.value.set(.48+.38*blend,-.88+.37*blend).normalize();
        group.uniforms.uCloudScale.value=camera.top/1.08;
      }
      // Reflect the final right-hand centers, including their viewport clamps.
      // Narrow screens retain the upper/lower arcs rather than overlapping pairs.
      if(!narrow){
        const reference=api.anchors();
        for(const [left,right]of [[0,1],[2,3],[4,5]]){
          const group=groups[left],anchor=reference[groups[right].id];
          const b=group.bounds,size=group.uniforms.uSize.value;
          group.uniforms.uTarget.value.set(
            camera.left+(width-anchor.x)/width*(camera.right-camera.left)-(b.left+b.right)*size*.5,
            camera.top-anchor.y/height*(camera.top-camera.bottom)-(b.bottom+b.top)*size*.5,.12);
        }
      }
      const anchors=api.anchors();
      for(const group of groups)group.pulse.layout(anchors[group.id],width,height,worldPerPixel);
    },
    anchors(){const anchors={};for(const group of groups){const b=group.bounds,size=group.uniforms.uSize.value;projected.copy(group.uniforms.uTarget.value);projected.x+=(b.left+b.right)*size*.5;projected.y+=(b.bottom+b.top)*size*.5;projected.project(camera);const pixels=size/(camera.right-camera.left)*viewportWidth;anchors[group.id]={x:(projected.x+1)*viewportWidth*.5,y:(1-projected.y)*viewportHeight*.5,width:(b.right-b.left)*pixels,height:(b.top-b.bottom)*pixels};}return anchors;},
    update({phase,time,mode,reduced,animated=false,pointer,pointerStrength,hoverActive=false,paused=false,pixelRatio=1}){
      // Controlled, paused and reduced frames take the scroll's logo value directly.
      const live=animated&&!reduced&&mode==='portrait',elapsed=time-lastTime;lastTime=time;
      const target=live?Math.max(phase.logoGather,Math.min(1,(phase.amyGather-ENTRANCE_FROM)/(ENTRANCE_TO-ENTRANCE_FROM))):phase.logoGather;
      if(!live)entrance.value=target;
      else if(elapsed>0){
        // Once the chapter is already closing, finish under its dissolve.
        const step=Math.min(elapsed,.05)*(phase.phase==='labelsOut'?5:1);
        entrance.value=target>entrance.value?Math.min(target,entrance.value+step/ENTRANCE_SECONDS):Math.max(target,entrance.value-step/EXIT_SECONDS);
      }
      entrance.target=target;
      const formedAll=entrance.value>=1;
      for(let index=0;index<groups.length;index++){const group=groups[index],u=group.uniforms;
        // Each glyph leaves promptly and lands softly.
        const share=formedAll?1:1-Math.pow(1-Math.max(0,Math.min(1,(entrance.value-index*(1-GLYPH_SPAN)/(groups.length-1))/GLYPH_SPAN)),1.5);
        entrance.glyphs[group.id]=share;u.uTime.value=time;u.uGather.value=share;u.uRelease.value=phase.logoRelease;u.uBirth.value=phase.birth;u.uOutflow.value=phase.outflow;u.uReduced.value=reduced?1:0;u.uInteraction.value=phase.interaction;group.field.update({pointer,strength:pointerStrength,enabled:mode==='portrait'&&phase.interaction>0,reduced});group.mesh.visible=mode==='portrait'&&phase.birth*(1-phase.outflow)>0;}
      const pulsePermitted=mode==='portrait'&&!reduced&&!paused&&phase.birth>=1&&formedAll&&phase.logoRelease<=0&&phase.outflow<=0&&phase.interaction>=.99;
      for(const group of groups)group.pulse.update(time,pulsePermitted,hoverActive,pointer,pixelRatio);
    }
  };
  return api;
}
