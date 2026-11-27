// Use Chrome's actual line breaks and computed fonts from the visible preview.
export async function exportTextCard(figure:HTMLElement) {
  await document.fonts.ready;
  if (figure.scrollHeight>figure.clientHeight+1 || figure.scrollWidth>figure.clientWidth+1)
    throw new Error("Shorten the card copy until it fits the preview, then export again.");
  const canvas=document.createElement("canvas");
  canvas.width=2160; canvas.height=2700;
  const ctx=canvas.getContext("2d");
  if (!ctx) throw new Error("PNG export is unavailable in this browser.");
  const box=figure.getBoundingClientRect();
  ctx.fillStyle=getComputedStyle(figure).backgroundColor;
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.scale(canvas.width/box.width,canvas.height/box.height);
  for (const element of figure.querySelectorAll("strong,p,small")) {
    const node=element.firstChild;
    if (!node || node.nodeType!==Node.TEXT_NODE) continue;
    const style=getComputedStyle(element);
    ctx.font=style.fontWeight+" "+style.fontSize+" "+style.fontFamily;
    ctx.fillStyle=style.color;
    ctx.textBaseline="alphabetic";
    const metrics=ctx.measureText("Mg");
    const range=document.createRange();
    let line="",offset=0,top=NaN,left=0,baseline=0;
    const flush=()=>{if(line)ctx.fillText(line,left,baseline);line="";};
    for (const char of node.textContent || "") {
      range.setStart(node,offset); offset+=char.length; range.setEnd(node,offset);
      if (char==="\n") {flush();top=NaN;continue;}
      const rect=range.getBoundingClientRect();
      if (rect.top!==top) {
        flush(); top=rect.top; left=rect.left-box.left;
        baseline=top-box.top+(rect.height+metrics.fontBoundingBoxAscent-metrics.fontBoundingBoxDescent)/2;
      }
      line+=char;
    }
    flush();
  }
  await downloadCanvas(canvas);
}
export async function downloadCanvas(canvas:HTMLCanvasElement) {
  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
  if (!blob) throw new Error("Could not encode the PNG. Please try again.");
  const url=URL.createObjectURL(blob);
  const link=document.createElement("a"); link.href=url; link.download="acc-text-card.png";
  link.click(); window.setTimeout(()=>URL.revokeObjectURL(url),60000);
}
