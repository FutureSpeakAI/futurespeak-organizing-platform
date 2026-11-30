/** Inventory the installed dependency set without exporting machine-local paths. */
import {spawnSync} from "node:child_process";
import {readFile,writeFile,mkdir,readdir,cp,stat} from "node:fs/promises";
import {existsSync} from "node:fs";
import {resolve} from "node:path";
const root=resolve(process.argv[2]||process.cwd());
const result=spawnSync("pnpm",["licenses","list","--json"],{cwd:root,encoding:"utf8",maxBuffer:20*1024*1024});
if(result.status!==0)throw Error("Dependency license inventory failed.");
const groups=JSON.parse(result.stdout);
const allowed=new Set(["MIT","Apache-2.0","ISC","MPL-2.0","OFL-1.1","LGPL-3.0-or-later","Python-2.0","BSD-3-Clause","CC-BY-4.0","BSD-2-Clause","MIT-0","0BSD","(MIT OR CC0-1.0)","MIT AND ISC","Unlicense"]);
const directory=resolve(root,"LICENSES");await mkdir(directory,{recursive:true});
const dependencies=[];const seen=new Set();
for(const [license,packages]of Object.entries(groups)){
  for(const item of packages){
    for(const path of item.paths||[]){
      // pnpm also reports lock entries for optional packages not installed here.
      if(!existsSync(resolve(path,"package.json")))continue;
      const metadata=JSON.parse(await readFile(resolve(path,"package.json"),"utf8"));
      const key=`${metadata.name}@${metadata.version}`;if(seen.has(key))continue;seen.add(key);
      if(!allowed.has(license))throw Error(`Review the installed license for ${key} before release.`);
      const destination=encodeURIComponent(key);await mkdir(resolve(directory,destination),{recursive:true});
      const notices=[];
      for(const name of await readdir(path)){
        if(!/^(licen[cs]e|notice|copying|copyright)([._-]|$)/i.test(name))continue;
        if((await stat(resolve(path,name))).isDirectory())continue;
        await cp(resolve(path,name),resolve(directory,destination,name));notices.push(`${destination}/${name}`);
      }
      if(!notices.length&&existsSync(resolve(path,"README.md"))){
        await cp(resolve(path,"README.md"),resolve(directory,destination,"README.md"));notices.push(`${destination}/README.md`);
      }
      dependencies.push({name:metadata.name,version:metadata.version,license,homepage:metadata.homepage||"",repository:typeof metadata.repository==="string"?metadata.repository:metadata.repository?.url||"",notices});
    }
  }
}
dependencies.sort((a,b)=>a.name.localeCompare(b.name)||a.version.localeCompare(b.version));
await writeFile(resolve(directory,"dependencies.json"),JSON.stringify({scope:"Installed runtime, build and test dependencies on the verification platform; optional binaries for other platforms retain their own package notices.",dependencies},null,2)+"\n");
await writeFile(resolve(directory,"README.md"),`# Third-party dependency notices

The inventory covers ${dependencies.length} installed dependency versions. Original FutureSpeak.AI application code is AGPL-3.0-only; dependencies retain their own licenses. No copyright assignment is required.

MIT, ISC, BSD, Apache-2.0, Python-2.0 and public-domain/CC0 alternatives are permissive dependencies. Preserve their notices. MPL-2.0 files retain their file-level license and corresponding-source obligations. Font files remain under OFL-1.1, including reserved-font-name restrictions. The LGPL-3.0-or-later libvips binary used by sharp remains separately licensed; preserve notices, replacement/relinking rights, and its corresponding-source availability. See https://github.com/libvips/libvips and the exact package repository/version in dependencies.json. The CC-BY-4.0 compatibility dataset retains attribution. Do not describe the entire dependency tree as AGPL-only.

The copied upstream notices and the exact inventory are in this directory. Native packages for a different deployment platform are also responsible for carrying their upstream licenses; regenerate this inventory on that platform before distributing its binaries. This automated compatibility screen is not a legal opinion.

Regenerate with node scripts/generate-notices.mjs after a frozen dependency installation. Unrecognized installed licenses stop this process instead of silently passing.
`);
console.log(`Copied third-party notices and recognized licenses for ${dependencies.length} installed dependency versions.`);
