import Schema from '@deepseek-ai/schemastery';import {defineTool} from '@deepseek-ai/dsh-tools';import {randomBytes,timingSafeEqual} from 'node:crypto';import {ImageRuntime} from './lib/runtime.js';
export const inject=['tools','attachments','webServer','sandboxPolicy'];
export const Config=Schema.object({dataDir:Schema.string().default('')});
const imageSchema={type:'object',additionalProperties:false,properties:{attachmentId:{type:'string',required:true},mediaType:{type:'string',required:true},bytes:{type:'integer',required:true},width:{type:'integer',required:true},height:{type:'integer',required:true},name:{type:'string'}}};
export async function apply(ctx,config){
 const runtime=new ImageRuntime(ctx,config.dataDir);await runtime.init();const token=randomBytes(32).toString('hex'),connection={path:'/plugins/dsh-image-tools/action',token};
 ctx.inject(['modelScheduler'],scope=>{scope.effect(()=>{runtime.scheduler=scope.get('modelScheduler');return()=>{runtime.scheduler=null;};});});
 ctx.on('webserver/index-inject',(items,peer)=>{if(peer&&peer.principal?.kind!=='owner')return;items.push({kind:'global',name:'__DSH_IMAGE_TOOLS__',value:connection});});
 ctx.inject(['connection'],scope=>scope.effect(()=>ctx.webServer.register({kind:'exact',path:'/plugins/dsh-image-tools/connection',handler:async(req,res,peer)=>{res.setHeader('Cache-Control','no-store');if(req.method!=='GET'||req.headers.origin&&req.headers.origin!==ctx.webServer.getOrigin()){res.writeHead(403);res.end();return;}if(peer){if(peer.principal?.kind!=='owner'){res.writeHead(403);res.end();return;}}else if(typeof scope.connection?.authorizeIndex==='function'){if(!(await scope.connection.authorizeIndex(req,res))||res.writableEnded)return;}else{res.writeHead(401);res.end();return;}res.setHeader('Content-Type','application/json');res.end(JSON.stringify(connection));}})));
 ctx.effect(()=>ctx.webServer.register({kind:'exact',path:connection.path,handler:async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type','application/json');const a=Buffer.from((req.headers.authorization||'').replace(/^Bearer /,'')),b=Buffer.from(token);
  if(a.length!==b.length||!timingSafeEqual(a,b)){res.writeHead(401);res.end(JSON.stringify({error:'Owner capability required.'}));return;}
  if(req.method!=='POST'||!String(req.headers['content-type']).startsWith('application/json')||req.headers.origin&&req.headers.origin!==ctx.webServer.getOrigin()){res.writeHead(403);res.end('{}');return;}
  try{let body='',size=0;for await(const chunk of req){size+=chunk.length;if(size>1048576)throw Error('Request too large.');body+=chunk;}const {action,payload={}}=JSON.parse(body);if(!['list','configure','browse','cancel','setup','menu','devices','import','scanModels','progress','recommended','recommendedDownload','recommendedCancel'].includes(action))throw Error('Render images from an active conversation using Image Tools.');const result=await runtime.action(action,payload);
   res.end(JSON.stringify({result}));}catch(e){res.writeHead(400);res.end(JSON.stringify({error:e.message}));}
 }}));
 const parameters={
  prompt:{type:'string',description:'Describe the desired image in plain language. Omit when passing prompts. For a photo, name the subject, setting, framing and light when useful. For art, name the medium or visual style and the composition. For an edit, say what should change and what must stay the same. Identify multiple input images by their order. Preserve requested exact text in quotes and keep the user’s stated constraints.'},
  prompts:{type:'array',items:{type:'string'},description:'Optional array of 1–8 distinct image prompts to render in ONE single tool call (and one GPU handoff). Omit prompt when passing prompts.'},
  count:{type:'integer',description:'Optional number of variations (1–8, default 1) to generate from a single prompt in ONE single tool call (and one GPU handoff). Omit when using prompts.'},
  mode:{type:'string',enum:['photo','art','edit'],default:'photo',description:'Choose photo for photographs and realistic scenes (Qwen Turbo), art for illustrations, cartoons, stylized graphics, and concept art (Krea Turbo), or edit to edit or combine attached conversation images (Qwen Turbo). Defaults to photo.'},
  image_ids:{type:'array',items:{type:'string'},description:'For an image edit or reference, pass 1–10 complete conversation image attachment IDs in input order (or omit with mode="edit" to automatically use the latest attached images).'},
  size:{type:'string',enum:['Square256','Square512','Square1024','SD','HD','2K','4K','8K','square-256','square-512','square-1024','720p-landscape','720p-portrait','1080p-landscape','1080p-portrait','4k-landscape','4k-portrait','8k-landscape','8k-portrait'],description:'Defaults to Square512. HD and larger sizes require an explicit user request and confirm_large=true.'},
  orientation:{type:'string',enum:['landscape','portrait'],description:'Optional orientation for nonsquare presets.'},
  width:{type:'integer',description:'Custom width in pixels. Supply height too and omit size.'},
  height:{type:'integer',description:'Custom height in pixels. Supply width too and omit size.'},
  confirm_large:{type:'boolean',description:'Set true for HD or large custom dimensions explicitly requested by the user.'},
  seed:{type:'integer',description:'Optional seed for a repeatable render.'},
  execution:{type:'string',enum:['auto','gpu','igpu','cpu'],description:'Optional device override. Omit to use the saved device policy.'},
 };
 const output={schema:{type:'object',additionalProperties:false,properties:{data:{type:'string',required:true},image:imageSchema,images:{type:'array',items:imageSchema}}},render:(_args,value)=>[{type:'text',text:value.data},...((value.images?.length?value.images:value.image?[value.image]:[]).map(attachment=>({type:'image',attachment})))]};
 const tool=defineTool({
  name:'create_image',
  description:'Create 1–8 new local images or edit conversation images in a single tool call (sharing one GPU handoff). Choose photo for photographs/realistic scenes (Qwen Turbo), art for illustrations, cartoons, and stylized graphics (Krea Turbo), or edit to modify/combine attached conversation images (Qwen Turbo). When the user asks for multiple images or variations (e.g. "make 4 pictures"), pass count (1–8) for variations of one prompt or prompts (array of 1–8 distinct prompts) in ONE single call instead of making separate calls.',
  parameters,output,timeoutMs:14400000,isConcurrencySafe:()=>false,
  presentCall:args=>({card:'generic',title:'Create image',kind:'other',rawInput:args}),
  async execute(args,exec){
   if(!exec.agent)throw Error('Use an active conversation for image generation.');
   const {mode='photo',prompt,prompts,count,image_ids,size,orientation,width,height,confirm_large,seed,execution}=args;
   let action=mode==='art'?'generate_art':mode==='edit'?'edit_image':'generate_photograph';
   if(image_ids?.length){
    if(mode==='art')throw Error('Choose photo or edit to edit or reference images with Qwen Turbo.');
    action='edit_image';
   }
   const result=await runtime.action(action,{action,prompt,prompts,count,image_ids,size,orientation,width,height,confirm_large,seed,execution,quality:'fast_normal_quality'},exec);
   const {image,images,...data}=result;
   const paths=data.paths?.length?data.paths:(data.path?[data.path]:[]);
   const markdownHint=paths.length>1?'\nDisplay the finished images with Markdown:\n'+paths.map((p,i)=>`![Image ${i+1}](<${p}>)`).join('\n'):image?'\nDisplay the finished image with Markdown: ![Image](<'+data.path+'>).':'';
   return {data:JSON.stringify({...data,action})+markdownHint,...(image?{image}:{}),...(images?.length>1?{images}:{})};
  },
 });
 ctx.effect(()=>ctx.tools.register(tool));
 ctx.effect(()=>()=>runtime.dispose());
}
