export type CardDesign = {
  v:1;layout:"inline_editorial"|"stacked";ratio:"4:5"|"1:1"|"16:9";font:"sans"|"serif";
  body_px:number;lead_weight:number;body_weight:number;lead_scale:number;align:"left"|"center"|"justify";
  bg:string;fg:string;padding_pct:number;line_height:number;para_em:number;basis:"image"|"instructions"|"fallback";
};
export const designBounds={
  body_px:[32,88,1],lead_weight:[400,800,1],body_weight:[400,800,1],lead_scale:[1,1.8,.01],
  padding_pct:[4,14,.1],line_height:[1,1.7,.01],para_em:[0,1.5,.01]
} as const;
export const designOptions={
  layout:["inline_editorial","stacked"],ratio:["4:5","1:1","16:9"],font:["sans","serif"],align:["left","center","justify"]
} as const;
export function validDesign(value:unknown):value is CardDesign {
  if (!value || typeof value!=="object" || Array.isArray(value)) return false;
  const d=value as Record<string,unknown>;
  const keys=["v","bg","fg","basis",...Object.keys(designBounds),...Object.keys(designOptions)];
  return Object.keys(d).length===keys.length && keys.every(k=>Object.hasOwn(d,k)) && d.v===1 &&
    ["instructions","image","fallback"].includes(String(d.basis)) &&
    [d.bg,d.fg].every(c=>typeof c==="string" && /^#[0-9a-f]{6}$/i.test(c)) &&
    Object.entries(designOptions).every(([k,options])=>(options as readonly unknown[]).includes(d[k])) &&
    Object.entries(designBounds).every(([k,[min,max,step]])=>{
      const n=d[k];return typeof n==="number" && Number.isFinite(n) && n>=min && n<=max && (step!==1 || Number.isInteger(n));
    });
}
