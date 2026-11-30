/**
 * Build a new, allowlisted source tree. Never push the workspace's Git history:
 * it can contain installation configuration or private design work.
 */
import {cp,mkdir,readdir,readFile,writeFile,stat} from "node:fs/promises";
import {existsSync} from "node:fs";
import {resolve,relative,basename} from "node:path";
const root=resolve(import.meta.dirname,"..");
const releaseName=process.argv[2]||"public-release";
if(!/^[a-z0-9-]+$/.test(releaseName))throw Error("Choose a simple release directory name.");
const target=resolve(root,"generated-artifacts",releaseName);
const entries=["artifacts/api-server","artifacts/futurespeak","lib","scripts","docs",".github","package.json","pnpm-lock.yaml","pnpm-workspace.yaml","tsconfig.json","tsconfig.base.json",".gitignore",".dockerignore",".env.example","Dockerfile","compose.yaml","LICENSE","NOTICE.md","README.md","SECURITY.md","CONTRIBUTING.md","GOVERNANCE.md","CODE_OF_CONDUCT.md"];
if(existsSync(resolve(root,"LICENSES")))entries.push("LICENSES");
const forbiddenNames=new Set(["node_modules","dist",".git",".local",".agents","generated-artifacts","private-installation",".cache",".tsbuildinfo","artifact.toml"]);
await mkdir(target,{recursive:true});
// Refuse reuse, rather than leaving stale or private files in an older release.
if((await readdir(target)).length)throw Error("Release destination is not empty. Choose a fresh export directory after inspecting the previous export.");
for(const entry of entries)await cp(resolve(root,entry),resolve(target,entry),{recursive:true,filter:p=>!forbiddenNames.has(basename(p))&&!basename(p).endsWith(".tsbuildinfo")&&(!basename(p).startsWith(".env")||basename(p)===".env.example")});
const prohibited=(process.env.RELEASE_FORBIDDEN_TERMS||"").split("|").filter(Boolean).map(v=>v.toLowerCase());
async function inspect(directory){
  for(const name of await readdir(directory)){
    const path=resolve(directory,name);if((await stat(path)).isDirectory()){await inspect(path);continue;}
    const content=await readFile(path,"utf8");
    if(prohibited.some(term=>content.toLowerCase().includes(term)))throw Error(`Private installation text found in release file ${relative(target,path)}. Release stopped.`);
    if(/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[A-Z0-9]{16}/.test(content))throw Error(`Potential credential found in ${relative(target,path)}. Release stopped.`);
  }
}
await inspect(target);
// Replit's sandbox is deliberately not part of this product or its runtime.
const workspace=await readFile(resolve(target,"pnpm-workspace.yaml"),"utf8");
// Workspace-host optimizations must not remove native packages needed by an
// adopter's different operating system, architecture or libc.
await writeFile(resolve(target,"pnpm-workspace.yaml"),workspace.split("\n").filter(line=>!/^  ['"][^'"]+['"]:\s*['"]-['"]\s*$/.test(line)).join("\n"));
console.log("Allowlisted generic source copied and initial content scan passed. Install with pnpm, inventory dependency licenses, test, and inspect a fresh Git history before publication.");
