import test from 'node:test';
import assert from 'node:assert/strict';
import {createCanvas} from '@napi-rs/canvas';
import {darkenAmbientColor,renderMusicAmbientFrame,MUSIC_FALLBACK_PALETTE} from '../overlays/desktop-music-ambient.ts';

function stats(ctx,w,h){
 const pixels=ctx.getImageData(0,0,w,h).data;
 let peak=0,maxLuma=0,minAlpha=255;
 const linear=v=>{v/=255;return v<=.04045?v/12.92:((v+.055)/1.055)**2.4};
 for(let i=0;i<pixels.length;i+=4){
   peak=Math.max(peak,pixels[i],pixels[i+1],pixels[i+2]);
   maxLuma=Math.max(maxLuma,.2126*linear(pixels[i])+.7152*linear(pixels[i+1])+.0722*linear(pixels[i+2]));
   minAlpha=Math.min(minAlpha,pixels[i+3]);
 }
 return {peak,contrast:1.05/(maxLuma+.05),minAlpha};
}

test('pure white artwork never overexposes lyrics, including repeated animation frames',()=>{
 const canvas=createCanvas(240,240),ctx=canvas.getContext('2d');
 const cover=createCanvas(240,240),art=cover.getContext('2d');art.fillStyle='#fff';art.fillRect(0,0,240,240);
 // Simulate prior drawing state that could leak between frames.
 ctx.globalAlpha=.78;ctx.globalCompositeOperation='lighter';
 let brightest=0,lowestContrast=Infinity;
 for(let i=0;i<48;i++){
   renderMusicAmbientFrame(ctx,240,240,['#fff','#fff','#fff'],i*.35,cover);
   const {peak,contrast,minAlpha}=stats(ctx,240,240);
   assert.ok(peak<=108,`channel peak ${peak}`);
   assert.ok(contrast>=5.0,`white lyric contrast ${contrast}`);
   assert.equal(minAlpha,255);
   brightest=Math.max(brightest,peak);lowestContrast=Math.min(lowestContrast,contrast);
 }
 console.log('white artwork worst RGB peak:',brightest,'minimum white contrast:',lowestContrast.toFixed(2));
});

test('palette darkening retains turquoise hue and fallback frame is opaque and readable',()=>{
 const color=darkenAmbientColor(35,244,225);
 const [r,g,b]=color.match(/\d+/g).map(Number);
 assert.ok(g>b&&b>r&&g<=156);
 const canvas=createCanvas(160,240),ctx=canvas.getContext('2d');
 renderMusicAmbientFrame(ctx,160,240,MUSIC_FALLBACK_PALETTE,1,null);
 const measured=stats(ctx,160,240);
 assert.ok(measured.contrast>=5);
 assert.equal(measured.minAlpha,255);
});
