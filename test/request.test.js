import test from 'node:test';import assert from 'node:assert/strict';import {request,SIZES,selectImages,menu} from '../lib/request.js';import {defaults,validate} from '../lib/config.js';
function config(){return {...defaults(),profiles:[{id:'qwen',name:'Qwen Turbo',backend:'qwen-sdcpp',variant:'turbo',modelPath:'/models/turbo.gguf',textEncoderPath:'/models/encoder.gguf',vaePath:'/models/vae.safetensors',projectorPath:'/models/mmproj.gguf',tasks:['photograph','edit'],steps:8,guidance:1},{id:'qwen-standard',name:'Qwen standard',backend:'qwen-diffusers',variant:'standard',modelPath:'/models/qwen',tasks:['photograph','edit'],steps:40,guidance:1},{id:'krea',name:'Krea Turbo',backend:'comfy-krea',variant:'turbo',modelPath:'/models/krea-turbo.safetensors',textEncoderPath:'/models/encoder.safetensors',vaePath:'/models/vae.safetensors',tasks:['art'],steps:8,guidance:1},{id:'krea-raw',name:'Krea Raw',backend:'comfy-krea',variant:'standard',modelPath:'/models/krea-raw.safetensors',textEncoderPath:'/models/encoder.safetensors',vaePath:'/models/vae.safetensors',tasks:['art'],steps:52,guidance:3.5}],defaults:{photograph:'qwen',edit:'qwen',art:'krea'},highDefaults:{photograph:'qwen-standard',edit:'qwen-standard',art:'krea-raw'}};}
test('one menu exposes all three operations without adding separate tools',()=>{assert.deepEqual(menu(config()).operations.map(o=>o.action),['edit_image','generate_photograph','generate_art']);});
test('default selects real Turbo weights and high switches to separate non-Turbo weights',()=>{const cfg=config();for(const action of ['generate_photograph','edit_image','generate_art']){const turbo=request({action,prompt:'A vase'},cfg),high=request({action,prompt:'A vase',quality:'high'},cfg);assert.equal(turbo.quality,'fast_normal_quality');assert.equal(turbo.profile.variant,'turbo');assert.equal(high.profile.variant,'standard');assert.notEqual(turbo.profile.modelPath,high.profile.modelPath);}assert.equal(request({action:'generate_photograph',prompt:'A vase'},cfg).steps,8);assert.equal(request({action:'generate_photograph',prompt:'A vase',quality:'high'},cfg).steps,40);assert.equal(request({action:'generate_art',prompt:'Ink art',quality:'high'},cfg).steps,52);assert.equal(menu(cfg).quality.default,'default');});
test('high never falls back to Turbo and explicit profiles must match the requested variant',()=>{const cfg=config();cfg.highDefaults.photograph='';assert.throws(()=>request({action:'generate_photograph',prompt:'A vase',quality:'high'},cfg),/standard/);assert.throws(()=>request({action:'generate_art',prompt:'A vase',quality:'high',profile:'krea'},cfg),/standard/);assert.throws(()=>request({action:'generate_photograph',prompt:'A vase',steps:20},cfg),/Per-call step overrides/);assert.equal(request({action:'generate_photograph',prompt:'A vase',quality:'fast'},cfg).profile.id,'qwen');});
test('the saved default may be standard while explicit fast_normal_quality still selects Turbo',()=>{const cfg=config();cfg.defaultQuality.photograph='standard';assert.equal(request({action:'generate_photograph',prompt:'A vase'},cfg).profile.id,'qwen-standard');assert.equal(request({action:'generate_photograph',prompt:'A vase',quality:'fast_normal_quality'},cfg).profile.id,'qwen');assert.equal(request({action:'generate_art',prompt:'Ink art',quality:'slow_high_quality'},cfg).profile.id,'krea-raw');assert.equal(menu(cfg).defaultPipelines.photograph.name,'Qwen standard');});
test('legacy non-Turbo defaults migrate to high without being relabelled Turbo',()=>{const cfg=config();cfg.defaults.photograph='qwen-standard';delete cfg.highDefaults;cfg.version=1;for(const p of cfg.profiles){p.fastSteps=p.steps;p.highSteps=p.steps;delete p.steps;delete p.variant;}const migrated=validate(cfg);assert.equal(migrated.defaults.photograph,'');assert.equal(migrated.highDefaults.photograph,'qwen-standard');assert.equal(migrated.profiles.find(p=>p.id==='qwen-standard').variant,'standard');});
test('all size presets retain exact requested output pixels; large sizes require explicit opt-in',()=>{for(const [size,[width,height]]of Object.entries(SIZES)){const r=request({action:'generate_art',prompt:'test',size,confirm_large:true},config());assert.equal(r.width,width);assert.equal(r.height,height);}assert.throws(()=>request({action:'generate_art',prompt:'test',size:'4k-portrait'},config()),/explicitly requested/);const r=request({action:'generate_photograph',prompt:'test',width:777,height:333},config());assert.equal(r.width,777);assert.equal(r.height,333);assert.throws(()=>request({action:'generate_art',prompt:'test',width:512},config()),/both pixel dimensions/);});
test('settings reject duplicate profiles, relative paths and unsupported Krea editing',()=>{const cfg=config();validate(cfg);cfg.profiles.push({...cfg.profiles[0]});assert.throws(()=>validate(cfg),/duplicate/);const b=config();b.profiles[2].tasks.push('edit');assert.throws(()=>validate(b),/text-to-image/);});
test('image editing follows attachment order and never accepts arbitrary filesystem paths',()=>{const a={attachmentId:'sha256:'+'a'.repeat(64),mediaType:'image/png'},b={attachmentId:'sha256:'+'b'.repeat(64),mediaType:'image/png'};const events=[{type:'user/message',data:{content:[{type:'image',attachment:a},{type:'image',attachment:b}]}}];assert.deepEqual(selectImages(events),[a,b]);assert.deepEqual(selectImages(events,['b'.repeat(64),'a'.repeat(64)]),[b,a]);assert.throws(()=>selectImages(events,['/etc/passwd']),/complete attachment IDs/);assert.throws(()=>selectImages([]),/Attach between/);});
test('named resolutions and portrait orientation resolve to exact pixels',()=>{
 for(const [size,w,h] of [['SD',854,480],['HD',1280,720],['2K',1920,1080],['4K',3840,2160],['8K',7680,4320],['Square256',256,256],['Square512',512,512],['Square1024',1024,1024]]){
  const r=request({action:'generate_art',prompt:'test',size,orientation:'portrait',confirm_large:true},config());assert.equal(r.width,Math.min(w,h));assert.equal(r.height,Math.max(w,h));
 }
 assert.throws(()=>request({action:'generate_art',prompt:'test',orientation:'sideways'},config()),/Orientation/);
});

test('8K requires explicit opt-in and rejects oversized custom images',()=>{
 const args={action:'generate_art',prompt:'A landscape',size:'8K'};
 assert.throws(()=>request(args,config()),/explicitly requested/);
 const landscape=request({...args,confirm_large:true},config());assert.deepEqual([landscape.width,landscape.height],[7680,4320]);
 const portrait=request({...args,orientation:'portrait',confirm_large:true},config());assert.deepEqual([portrait.width,portrait.height],[4320,7680]);
 assert.throws(()=>request({action:'generate_art',prompt:'test',width:8192,height:8192,confirm_large:true},config()),/33,554,432/);
});

test('native memory settings migrate safely and reject invalid budgets or placements',()=>{
 const original=config(),legacy=validate(original);assert.equal(legacy.profiles[0].nativeWeights,'offload');assert.equal(legacy.profiles[0].nativeVramGiB,0);
 const edited=config();edited.profiles[0].nativeWeights='diffusion';edited.profiles[0].nativeVramGiB=22.695;const result=validate(edited);assert.equal(result.profiles[0].steps,8);assert.equal(result.profiles[0].guidance,1);assert.equal(result.profiles[0].nativeWeights,'diffusion');
 for(const bad of [-1,Infinity,NaN,'23']){edited.profiles[0].nativeVramGiB=bad;assert.throws(()=>validate(edited),/memory policy/);}
 edited.profiles[0].nativeVramGiB=0;edited.profiles[0].nativeWeights='arbitrary';assert.throws(()=>validate(edited),/memory policy/);
});

test('multi-image batch requests validate count and prompts (1..8) cleanly',()=>{
 const cfg=config();
 const byCount=request({action:'generate_art',prompt:'cute dino',count:4},cfg);
 assert.equal(byCount.count,4);assert.equal(byCount.batchMode,'count');assert.deepEqual(byCount.prompts,['cute dino','cute dino','cute dino','cute dino']);
 const byPrompts=request({action:'generate_art',prompts:['dino 1','dino 2','dino 3','dino 4']},cfg);
 assert.equal(byPrompts.count,4);assert.equal(byPrompts.batchMode,'prompts');assert.equal(byPrompts.prompt,'dino 1');
 assert.throws(()=>request({action:'generate_art',prompt:'dino',count:9},cfg),/between 1 and 8/);
 assert.throws(()=>request({action:'generate_art',prompt:'dino',count:0},cfg),/between 1 and 8/);
 assert.throws(()=>request({action:'generate_art',prompts:[]},cfg),/between 1 and 8/);
 assert.throws(()=>request({action:'generate_art',prompts:['a','b'],count:4},cfg),/not both/);
 assert.throws(()=>request({action:'generate_art',prompts:['ok','   ']},cfg),/1–12,000/);
});
