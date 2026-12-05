"""Build the PWA icons from the INK BLEED wordmark in assets/ink-bleed-8640.jpg.

Run from the repo root: python3 scripts/make-icons.py  (needs Pillow)
"""
import sys
from PIL import Image, ImageOps
src=Image.open('assets/ink-bleed-8640.jpg').convert('RGB'); out='icons'
WM=(375,1325,3525,2500)  # INK BLEED wordmark box in the source (x0,y0,x1,y1)
BG=(11,11,11)
def extended(x0,x1,y0,y1):
    """Crop x0..x1, y0..y1 of the source; rows outside the source are mirrored and fade to BG."""
    H=src.height; w=x1-x0; img=Image.new('RGB',(w,y1-y0),BG)
    strip=src.crop((x0,0,x1,H))
    full=Image.new('RGB',(w,3*H)); full.paste(ImageOps.flip(strip),(0,0)); full.paste(strip,(0,H)); full.paste(ImageOps.flip(strip),(0,2*H))
    img=full.crop((0,y0+H,w,y1+H))
    # darken mirrored rows progressively
    dark=Image.new('RGB',img.size,BG); mask=Image.new('L',img.size,0); px=mask.load()
    for y in range(img.size[1]):
        sy=y+y0; d=-sy if sy<0 else (sy-H if sy>=H else 0)
        a=0 if d<=0 else min(255,int(255*(d/170)**0.8))
        mask.paste(a,(0,y,w,y+1))
    return Image.composite(dark,img,mask)
def master(S,pad,vpos):
    ww=WM[2]-WM[0]; side=int(ww*(1+2*pad)); cx=(WM[0]+WM[2])//2; cy=(WM[1]+WM[3])//2
    x0=cx-side//2; y0=cy-int(side*vpos)
    return extended(x0,x0+side,y0,y0+side).resize((S,S),Image.LANCZOS)

plain=master(1024,0.04,0.6); mask=master(1024,0.18,0.57)
for n in (192,512): plain.resize((n,n),Image.LANCZOS).save(f'{out}/icon-{n}.png',optimize=True)
for n in (192,512): mask.resize((n,n),Image.LANCZOS).save(f'{out}/maskable-{n}.png',optimize=True)
plain.resize((180,180),Image.LANCZOS).save(f'{out}/apple-touch-icon.png',optimize=True)
plain.resize((32,32),Image.LANCZOS).save(f'{out}/favicon-32.png',optimize=True)
plain.save('favicon.ico',sizes=[(16,16),(32,32),(48,48)])
