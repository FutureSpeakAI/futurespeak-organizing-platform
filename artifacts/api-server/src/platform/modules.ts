export const moduleDefaults:Record<string,boolean>={issues:true,community:true,organizing:true,support:true,advertising:true,distribution:true};
export const kindModule:Record<string,string>={issue:"issues","issue-update":"issues",topic:"community",comment:"community",initiative:"organizing",event:"organizing",task:"organizing",ad:"advertising",social:"distribution"};
export function moduleEnabled(kind:string,modules?:Record<string,boolean>|null){return !kindModule[kind]||modules?.[kindModule[kind]]!==false;}
