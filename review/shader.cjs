// Run with Node and Playwright from a DataProbe checkout. Pass a second
// checkout as the optional baseline to compare the unchanged rendering paths.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
async function sample(page, root) {
  const source = fs.readFileSync(root + "/packages/app/EmbeddingPlot3D.tsx","utf8");
  const fragment = name => source.split("const " + name + " = /* glsl */ `")[1].split("`")[0];
  return page.evaluate(([orb,halo]) => {
    const c = document.createElement("canvas");
    c.width = c.height = 65;
    const gl = c.getContext("webgl",{alpha:true,antialias:false,premultipliedAlpha:false});
    function compile(type,source) {
      const shader=gl.createShader(type);
      gl.shaderSource(shader,"precision highp float;\n"+source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
      return shader;
    }
    function make(src) {
      const p=gl.createProgram();
      gl.attachShader(p,compile(gl.VERTEX_SHADER,`
        uniform float state, depth;
        varying float vState,vCoc,vDepthNorm,vDepthFade;
        varying vec3 vColor;
        void main(){
          gl_PointSize=64.0;
          gl_Position=vec4(0.,0.,0.,1.);
          vColor=vec3(0.98,0.14,0.20);
          vState=state;vDepthNorm=depth;vCoc=0.;vDepthFade=1.;
        }`));
      gl.attachShader(p,compile(gl.FRAGMENT_SHADER,src));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
      return (state,depth,light=0)=>{
        gl.useProgram(p);
        const loc=name=>gl.getUniformLocation(p,name);
        gl.uniform1f(loc("state"),state);
        gl.uniform1f(loc("depth"),depth);
        gl.uniform1f(loc("uLightMode"),light);
        gl.uniform3f(loc("uAccentColor"),1,.6,.42);
        gl.uniform3f(loc("uSelectedTint"),1,.6,.42);
        gl.uniform3f(loc("uBgColor"),light*.9,light*.9,light*.9);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.drawArrays(gl.POINTS,0,1);
        const rgba=new Uint8Array(4);
        gl.readPixels(41,32,1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
        return [...rgba];
      };
    }
    const bead=make(orb), glow=make(halo);
    return {front:bead(-1,0),back:bead(-1,1),recededHalo:glow(-1,0),
      selected:bead(2,0),neighbour:bead(1,0),normal:bead(0,0),hover:bead(3,0),
      light:[-1,0,1,2,3].map(s=>bead(s,0,1))};
  },[fragment("ORB_FRAGMENT"),fragment("DARK_HALO_FRAGMENT")]);
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.CHROMIUM,args:["--enable-unsafe-swiftshader","--use-angle=swiftshader"]});
  try{
    const page=await browser.newPage();
    const result=await sample(page,process.argv[2]||".");
    console.log("Current",result);
    const spread=p=>Math.max(...p.slice(0,3))-Math.min(...p.slice(0,3));
    assert.deepEqual(result.recededHalo,[0,0,0,0]);
    assert.ok(Math.abs(result.front[3]-28)<=1 && Math.abs(result.back[3]-15)<=1);
    // Compare the displayed colour after source-over compositing on black.
    const visibleSpread=p=>spread(p)*p[3]/255;
    assert.ok(visibleSpread(result.front)<visibleSpread(result.neighbour)*.10);
    assert.ok(spread(result.selected)>20);
    assert.ok(result.selected[3]>240 && result.neighbour[3]>220);
    if(process.argv[3]){
      const before=await sample(page,process.argv[3]);
      console.log("Baseline",before);
      for(const k of ["light","neighbour","normal","hover"]) assert.deepEqual(result[k],before[k]);
    }
  } finally {await browser.close();}
})();
