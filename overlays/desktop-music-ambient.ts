/** Bounded, non-additive album artwork mesh. This is a backdrop, never a light source. */
export const MUSIC_FALLBACK_PALETTE: [string,string,string] = ['#3b0764','#881337','#0c4a6e'];

/** Preserve the hue of bright artwork while bounding both luminance and channel peaks. */
export function darkenAmbientColor(r: number, g: number, b: number): string {
  const channels = [r,g,b].map(n=>Number.isFinite(n)?Math.min(255,Math.max(0,n)):0);
  const peak = Math.max(...channels,1);
  const luma = channels[0]*0.2126 + channels[1]*0.7152 + channels[2]*0.0722;
  const scale = Math.min(1, 156/peak, 103/Math.max(luma,1));
  return `rgb(${channels.map(n=>Math.round(n*scale)).join(', ')})`;
}

/**
 * An opaque base on every frame prevents alpha accumulation. All artwork layers
 * use normal source-over compositing, and a final fixed scrim caps every RGB
 * channel at 107 even if a cover or palette is pure white.
 */
export function renderMusicAmbientFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  palette: readonly string[],
  phase: number,
  cover?: CanvasImageSource | null,
): void {
  if(width<=0||height<=0)return;
  const w=width,h=height;
  ctx.save();
  try {
    ctx.setTransform(1,0,0,1,0,0);
    ctx.globalAlpha=1;
    ctx.globalCompositeOperation='source-over';
    ctx.fillStyle='#09090d';
    ctx.fillRect(0,0,w,h);

    const blobs=[
      {x:w*(0.28+Math.sin(phase*.7)*.2),y:h*(.3+Math.cos(phase*.55)*.18),r:Math.max(w,h)*.72,color:palette[0]||MUSIC_FALLBACK_PALETTE[0]},
      {x:w*(.74+Math.cos(phase*.62)*.18),y:h*(.68+Math.sin(phase*.48)*.2),r:Math.max(w,h)*.76,color:palette[1]||MUSIC_FALLBACK_PALETTE[1]},
      {x:w*(.5+Math.sin(phase*.42+1.8)*.24),y:h*(.52+Math.cos(phase*.52+1.1)*.22),r:Math.max(w,h)*.68,color:palette[2]||MUSIC_FALLBACK_PALETTE[2]},
    ];
    for(const blob of blobs){
      const gradient=ctx.createRadialGradient(blob.x,blob.y,0,blob.x,blob.y,blob.r);
      gradient.addColorStop(0,blob.color);
      gradient.addColorStop(1,'rgba(0,0,0,0)');
      ctx.fillStyle=gradient;
      ctx.globalAlpha=.83;
      ctx.fillRect(0,0,w,h);
    }

    if(cover){
      const layers=[
        {angle:phase*.35,ox:Math.sin(phase*.52)*34,oy:Math.cos(phase*.44)*28,scale:1.55,alpha:.34},
        {angle:-phase*.28+1.6,ox:Math.cos(phase*.47)*40,oy:Math.sin(phase*.58)*32,scale:1.45,alpha:.20},
        {angle:phase*.22+3.1,ox:Math.sin(phase*.65+2.1)*30,oy:Math.cos(phase*.39+.9)*36,scale:1.38,alpha:.12},
      ];
      for(const layer of layers){
        ctx.save();
        try {
          ctx.globalCompositeOperation='source-over';
          ctx.globalAlpha=layer.alpha;
          ctx.translate(w/2+layer.ox,h/2+layer.oy);
          ctx.rotate(layer.angle);
          ctx.drawImage(cover,-w*layer.scale/2,-h*layer.scale/2,w*layer.scale,h*layer.scale);
        } finally {ctx.restore();}
      }
    }

    // The scrim belongs inside the canvas; CSS utility generation cannot bypass it.
    ctx.globalCompositeOperation='source-over';
    ctx.globalAlpha=1;
    ctx.fillStyle='rgba(0,0,0,0.58)';
    ctx.fillRect(0,0,w,h);
  } finally {ctx.restore();}
}
