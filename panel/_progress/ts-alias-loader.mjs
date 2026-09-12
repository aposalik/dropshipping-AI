import { pathToFileURL } from 'node:url';
import { existsSync, statSync } from 'node:fs';
import { join, dirname, resolve as resolvePath } from 'node:path';
const root=process.cwd();
export async function resolve(specifier,context,nextResolve){
  if(specifier.startsWith('@/')){
    const base=join(root,specifier.slice(2));
    for(const p of [base,base+'.ts',base+'.tsx',join(base,'index.ts')]){
      if(existsSync(p) && statSync(p).isFile()) return {url:pathToFileURL(p).href,shortCircuit:true};
    }
  }
  if(specifier.startsWith('.') && context.parentURL){
    const parent=dirname(new URL(context.parentURL).pathname);
    const base=resolvePath(parent,specifier);
    for(const p of [base,base+'.ts',base+'.tsx',join(base,'index.ts')]){
      if(existsSync(p) && statSync(p).isFile()) return {url:pathToFileURL(p).href,shortCircuit:true};
    }
  }
  return nextResolve(specifier,context);
}
