/** Create a generic corresponding-source archive from the explicit allowlist. */
import {spawnSync} from "node:child_process";
import {resolve} from "node:path";
import {stat} from "node:fs/promises";
const root=resolve(import.meta.dirname,"..");
const name=`source-bundle-${Date.now()}`;
const exported=spawnSync(process.execPath,[resolve(root,"scripts/prepare-release.mjs"),name],{cwd:root,stdio:"inherit"});
if(exported.status!==0)throw Error("Source allowlist or privacy scan failed.");
const archive=resolve(root,"generated-artifacts/futurespeak-source.tar.gz");
const packaged=spawnSync("tar",["-C",resolve(root,"generated-artifacts",name),"-czf",archive,"."],{cwd:root,stdio:"inherit"});
if(packaged.status!==0)throw Error("Source archive creation failed.");
console.log(`Created corresponding-source archive (${(await stat(archive)).size} bytes). This is preparation, not public repository publication.`);
