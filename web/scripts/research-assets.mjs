import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
const fonts=path.resolve(import.meta.dirname,'../node_modules/@excalidraw/excalidraw/dist/prod/fonts')
function files(root){return readdirSync(root,{withFileTypes:true}).flatMap(entry=>{const file=path.join(root,entry.name);return entry.isDirectory()?files(file):[file]})}
export function researchAssets(){return {
 name:'research-local-fonts',
 generateBundle(){for(const file of files(fonts))if(file.endsWith('.woff2'))this.emitFile({type:'asset',fileName:'research-assets/fonts/'+path.relative(fonts,file).split(path.sep).join('/'),source:readFileSync(file)})},
 configureServer(server){server.middlewares.use('/research-assets/fonts',(request,response,next)=>{const name=decodeURIComponent((request.url||'').split('?')[0]);const file=path.resolve(fonts,'.'+name);if(!file.startsWith(fonts+path.sep)||!file.endsWith('.woff2'))return next();try{if(!statSync(file).isFile())return next();response.setHeader('Content-Type','font/woff2');response.end(readFileSync(file))}catch{next()}})}
}}
