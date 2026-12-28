import { observeGraphicsContexts, verifyGraphicsContexts } from '../../test-support/webgpu.mjs';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// Pixel comparison of actual Three materials, isolated from Electron, files and services.
const bundle = await build({
  stdin: {
    contents: `
import * as THREE from 'three';
import { requestModelGPUViewport } from './components/assembly/gpu/model-gpu-viewport';
import { createModelSolderMaskSurface, createModelBoardDisplayGroups } from './components/assembly/model-board-surfaces';
import { defaultModelBoardDisplay, modelBoardDisplayColors } from './components/assembly/model-board-display';
import { createModelExplodedView } from './components/assembly/model-exploded-view';
import { createEmptyPCB } from './lib/pcb/layout';
window.checkMaskColors=async()=>{
 const results=[];
 const renderer=await requestModelGPUViewport(new AbortController().signal,error=>{throw error;});
 renderer.setSize(160,160);document.body.append(renderer.domElement);
 const copy=document.createElement('canvas');copy.width=copy.height=160;
 const ctx=copy.getContext('2d',{willReadFrequently:true});
 for(const side of [1,-1])for(const background of [0xffffff,0x202020]){
  const scene=new THREE.Scene();scene.background=new THREE.Color(background);
  scene.add(new THREE.HemisphereLight(0xffffff,0x444444,3));const light=new THREE.DirectionalLight(0xffffff,3);light.position.set(50,-70,100);scene.add(light);
  const root=new THREE.Group();scene.add(root);const groups=createModelBoardDisplayGroups(root,defaultModelBoardDisplay());
  const shape=new THREE.Shape().moveTo(-5,-5).lineTo(5,-5).lineTo(5,5).lineTo(-5,5).closePath();
  const laminate=new THREE.Mesh(new THREE.ExtrudeGeometry(shape,{depth:1.6,bevelEnabled:false}),new THREE.MeshStandardMaterial({color:modelBoardDisplayColors.substrate,roughness:.8}));laminate.position.z=-.8;groups.substrate.add(laminate);
  const mask=createModelSolderMaskSurface(new THREE.ShapeGeometry(shape));mask.position.z=side*.82;mask.userData.modelExplosionLayer=side>0?'F.Mask':'B.Mask';groups.mask.add(mask);
  const explosion=createModelExplodedView(createEmptyPCB(),new THREE.Group(),groups);
  const camera=new THREE.OrthographicCamera(-7,7,7,-7,.1,1000);camera.position.set(0,0,side*100);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  await renderer.compileAsync(scene);
  const sample=()=>{
    renderer.render(scene,camera);
    ctx.clearRect(0,0,160,160);ctx.drawImage(renderer.domElement,0,0);
    return [...ctx.getImageData(90,90,1,1).data];
  };
  explosion.apply({distance:0});const assembled=sample();
  explosion.apply({distance:3});groups.substrate.visible=false;const exploded=sample();
  explosion.apply({distance:0});groups.substrate.visible=true;const restored=sample();
  results.push({side,background,assembled,exploded,restored});
  root.traverse(object=>{if(object.isMesh){object.geometry.dispose();object.material.dispose();}});
 }
 renderer.dispose();return results;
};`,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  write: false,
  platform: 'browser',
});
const browser = await chromium.launch({
  channel: process.platform === 'win32' ? 'msedge' : undefined,
  headless: true,
});
try {
  const page = await browser.newPage();
  await page.addInitScript(observeGraphicsContexts);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  // createEmptyPCB uses crypto.randomUUID, available on trustworthy origins.
  await page.route('http://127.0.0.1/', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }),
  );
  await page.goto('http://127.0.0.1/');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const results = await page.evaluate(() => window.checkMaskColors());
  for (const result of results) {
    assert.ok(
      result.assembled[3] === 255 && result.assembled[1] > result.assembled[0],
      JSON.stringify(result),
    );
    for (const key of ['exploded', 'restored'])
      for (let channel = 0; channel < 4; channel++)
        assert.ok(
          Math.abs(result[key][channel] - result.assembled[channel]) <= 1,
          `Mask color changed on side ${result.side}: ${JSON.stringify(result)}`,
        );
  }
  assert.deepEqual(errors, []);
  console.log('Graphics', await verifyGraphicsContexts(page));
  console.log(JSON.stringify(results, null, 2));
  console.log(
    'Solder-mask pixel colors match assembled/exploded/restored on both sides and light/dark backgrounds.',
  );
} finally {
  await browser.close();
}
