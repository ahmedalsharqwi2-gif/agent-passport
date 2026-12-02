# Assembles scene clips, subtitles (SRT/VTT/ASS), original synthesized music and effects, and the final MP4 variants.
import json, subprocess, os, sys, wave, struct, math
import numpy as np
BASE='/downloads/agentpassport-demo'; R=BASE+'/recordings'; M=BASE+'/work/mg'; C=BASE+'/work/clips'; F=BASE+'/final'; A=BASE+'/audio'
HERE=os.path.dirname(os.path.abspath(__file__)); FONT=HERE+'/fonts/Inter-SemiBold.ttf'
D=[12.2,13.4,15.2,15.9,7.4,12.5,16.5,14.8,11.2]; D0=[12.2,12,0,0,0,0,15,0,0]; ST=[sum(D[:i]) for i in range(9)]; TOTAL=sum(D)
SC=json.load(open(HERE+'/script.json')); TM=json.load(open(HERE+'/tts-timing.json'))
def ff(*a):
    if '--resume' in sys.argv and os.path.exists(a[-1]) and os.path.getmtime(a[-1])>os.path.getmtime('/downloads/agentpassport-demo/voice/v2/clean/m9.wav')+5 and a[-1].endswith('.mp4') and '/clips/' in a[-1]: return
    subprocess.run(['ffmpeg','-y','-loglevel','error',*a],check=True)
def seg(src,ss,tsrc,dur,out,hold=0):
    sp=tsrc/dur; vf=(f"tpad=stop_mode=clone:stop_duration={hold}," if hold else "")+f"trim=start={ss}:duration={tsrc},setpts=(PTS-STARTPTS)/{sp:.5f},fps=30"
    if sp>1.05: vf+=f",drawtext=fontfile={FONT}:text='Footage sped up {sp:.1f}x, not real latency':x=w-tw-24:y=h-46:fontsize=22:fontcolor=white@0.9:box=1:boxcolor=black@0.6:boxborderw=8"
    ff('-i',src,'-vf',vf+',format=yuv420p','-t',str(dur),'-c:v','libx264','-crf','16','-r','30',out); return sp
ra=json.load(open(R+'/real-agent-execution.marks.json'))['marks']; au=json.load(open(R+'/audit-verification.marks.json')); pl=json.load(open(R+'/security-scenarios.marks.json'))
speeds={}
if '--clips' in sys.argv:
    for n in (1,2,7,9): ff('-i',f'{M}/s{n}.mp4','-vf',(f'tpad=stop_mode=clone:stop_duration={D[n-1]-D0[n-1]+0.1}' if D[n-1]>D0[n-1] else 'null'),'-t',str(D[n-1]),'-c:v','libx264','-crf','16','-pix_fmt','yuv420p','-r','30',f'{C}/s{n}.mp4')
    real=R+'/real-agent-execution.mp4'
    speeds[3]=seg(real,ra['s3'],ra['s4']-ra['s3'],D[2],C+'/s3.mp4',hold=4)
    speeds[4]=seg(real,ra['s4'],ra['s5']-ra['s4'],D[3],C+'/s4.mp4',hold=4)
    speeds[5]=seg(real,ra['s5'],ra['end']-ra['s5'],D[4],C+'/s5.mp4',hold=4)
    speeds[6]=seg(R+'/audit-verification.mp4',0.7,10.8,4.3,C+'/s6b.mp4',hold=1)
    ff('-i',f'{M}/s6.mp4','-c:v','libx264','-crf','16','-pix_fmt','yuv420p','-r','30',C+'/s6a.mp4')
    open(C+'/s6.txt','w').write(f"file '{C}/s6a.mp4'\nfile '{C}/s6b.mp4'\n"); ff('-f','concat','-safe','0','-i',C+'/s6.txt','-c','copy',C+'/s6.mp4')
    s0=pl['marks']['start']+0.4; te=min(pl['total'],pl['marks']['done']+3.5)
    dn=pl['marks']['done']; speeds[8]=seg(R+'/security-scenarios.mp4',s0,dn-1.0-s0,10.6,C+'/s8a.mp4'); seg(R+'/security-scenarios.mp4',dn-1.0,4.2,4.2,C+'/s8b.mp4',hold=2)
    open(C+'/s8.txt','w').write(f"file '{C}/s8a.mp4'\nfile '{C}/s8b.mp4'\n"); ff('-f','concat','-safe','0','-i',C+'/s8.txt','-c','copy',C+'/s8.mp4')
    open(C+'/list.txt','w').write(''.join(f"file '{C}/s{i}.mp4'\n" for i in range(1,10))); ff('-f','concat','-safe','0','-i',C+'/list.txt','-c','copy',C+'/video_clean_raw.mp4')
    json.dump(speeds,open(C+'/speeds.json','w')); print('clips done',speeds)
speeds=json.load(open(C+'/speeds.json'))
VC=BASE+'/voice/v2/clean'; VCL=[f'{VC}/m{i}.wav' for i in range(1,10)]; VOFF=0.35
VD=[float(subprocess.check_output(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',f]).decode()) for f in VCL]
stage=[a for a in sys.argv if a.startswith('--stage=')][0][8:] if any(a.startswith('--stage=') for a in sys.argv) else 'all'
# ---------- subtitles ----------
def tc(t,vtt=False):
    h=int(t//3600);m=int(t%3600//60);s=t%60; return f"{h:02d}:{m:02d}:{int(s):02d}{'.' if vtt else ','}{int(round((s-int(s))*1000)):03d}"
en=[];ar=[]
for sc in SC:
    i0=sc['id']-1; lens=[len(s['ar'].replace(' ','')) for s in sc['s']]; tot=sum(lens); acc=0; cues=[]
    for l in lens:
        cues.append((VOFF+VD[i0]*acc/tot, VOFF+VD[i0]*(acc+l)/tot)); acc+=l
    if sc.get('cuts'):
        e=[0]+sc['cuts']+[VD[i0]]; cues=[(VOFF+e[k],VOFF+e[k+1]) for k in range(len(e)-1)]
    for s,c in zip(sc['s'],cues):
        a=ST[i0]+c[0]; b=ST[i0]+c[1]-0.05; L=s['en']
        ch=[L[:2],L[2:]] if len(L)>2 else [L]; w=[sum(len(x) for x in k) for k in ch]; t=a
        for k,wk in zip(ch,w):
            d=(b-a)*wk/sum(w); en.append((t,t+d-0.04,k)); t+=d
        ar.append((a,b,[s['ar']]))
def write(path,cues,vtt=False):
    o='WEBVTT\n\n' if vtt else ''
    for i,(a,b,L) in enumerate(cues,1): o+=(f"{i}\n" if not vtt else '')+f"{tc(a,vtt)} --> {tc(b,vtt)}\n"+'\n'.join(L)+'\n\n'
    open(path,'w',encoding='utf-8').write(o)
write(F+'/AgentPassport-English.srt',en); write(F+'/AgentPassport-English.vtt',en,True); write(F+'/AgentPassport-Arabic.srt',ar)
def ass_t(t): h=int(t//3600);m=int(t%3600//60);s=t%60; return f"{h}:{m:02d}:{s:05.2f}"
hdr="[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\nStyle: Default,Inter SemiBold,48,&H00FFFFFF,&H00FFFFFF,&H99000000,&H00000000,0,0,0,0,100,100,0,0,3,12,0,2,120,120,64,1\n\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n"
open(BASE+'/work/en.ass','w',encoding='utf-8').write(hdr+''.join(f"Dialogue: 0,{ass_t(a)},{ass_t(b)},Default,,0,0,0,,{chr(92)+'N'}".replace(chr(92)+'N',"")+'\\N'.join(L)+"\n" for a,b,L in en))
# ---------- audio ----------
SR=48000; N=int(TOTAL*SR)+SR
def rd(f): return np.frombuffer(subprocess.check_output(['ffmpeg','-loglevel','error','-i',f,'-ar',str(SR),'-ac','1','-f','f32le','-']),dtype=np.float32)
narr=np.zeros(N,dtype=np.float32)
for k in range(9):
    x=rd(VCL[k]); i=int((ST[k]+VOFF)*SR); narr[i:i+len(x)]+=x[:N-i]
def tone(buf,t,f0,f1,dur,amp,kind='sin',att=0.005):
    n=int(dur*SR); i=int(t*SR)
    if i<0 or i+n>=len(buf): return
    tt=np.arange(n)/SR; f=f0+(f1-f0)*(tt/dur); ph=2*np.pi*np.cumsum(f)/SR
    w=np.sin(ph) if kind=='sin' else (2*(ph/(2*np.pi)%1)-1)*0.6
    env=np.minimum(tt/att,1)*np.exp(-5*tt/dur); buf[i:i+n]+=(amp*w*env).astype(np.float32)
rng=np.random.default_rng(7)
def click(buf,t,amp=.25,dur=.02):
    n=int(dur*SR);i=int(t*SR)
    if i+n<len(buf): buf[i:i+n]+=(amp*rng.standard_normal(n)*np.exp(-np.arange(n)/(n/5))).astype(np.float32)
def chime(buf,t,f=880,amp=.3): tone(buf,t,f,f,.6,amp); tone(buf,t+.09,f*1.5,f*1.5,.6,amp*.7)
def thud(buf,t,amp=.5): tone(buf,t,120,45,.45,amp)
def alert(buf,t,amp=.28): tone(buf,t,330,300,.28,amp,'saw'); tone(buf,t+.3,260,230,.4,amp,'saw')
fx=np.zeros(N,dtype=np.float32)
def comp(scene,src_t,src0,sp): return ST[scene-1]+(src_t-src0)/sp   # source time of footage -> composite time
# S1/S2/S6/S7/S9 effects from the scene timelines
thud(fx,0.1,.55); [click(fx,1.0+i*.5,.12) for i in range(10)]; tone(fx,3.4,200,420,2.0,.12,'saw',.8); chime(fx,D0[0]-2.0,660,.35); tone(fx,D0[0]-2.1,70,70,1.2,.25)
s=ST[1]; [tone(fx,s+x,1200,1800,.12,.18) for x in (1.8,3.8,7.2)]; chime(fx,s+4.0,740,.2); [click(fx,s+8.4+i*.32,.3) for i in range(8)]; chime(fx,s+10.2,988,.3)
s=ST[2]; sp=speeds['3']
for ev,t in (('ok',13.2),('deny',17.0)):
    c=comp(3,t,ra['s3'],sp); chime(fx,c,1046,.35) if ev=='ok' else thud(fx,c,.45)
sp=speeds['4']; c=comp(4,21.4,ra['s4'],sp); tone(fx,c,880,880,.12,.25); tone(fx,c+.15,1100,1100,.18,.25)
c=comp(4,26.2,ra['s4'],sp); chime(fx,c,784,.25); c=comp(4,34.6,ra['s4'],sp); chime(fx,c,1175,.38); tone(fx,c+.3,1568,1568,.5,.2)
sp=speeds['5']; c=comp(5,39.2,ra['s5'],sp); tone(fx,c,600,200,.5,.35,'saw'); c=comp(5,50.0,ra['s5'],sp); thud(fx,c,.45)
s=ST[5]; [click(fx,s+.4+i*.28,.3) for i in range(7)]; alert(fx,s+6.0)
s=ST[6]; [click(fx,s+1.0+i*.11,.14,.012) for i in range(40)]; [tone(fx,s+1.0+i*(15-3.2-1)/4,900,900,.08,.2) for i in range(1,4)]; [click(fx,s+D[6]-9.5+i*.7,.2) for i in range(8)]; chime(fx,s+D[6]-2.3,880,.3)
s=ST[7]; [tone(fx,s+.5+i*.55,500+i*45,500+i*45,.1,.2) for i in range(int((D[7]-2)/.55))]; chime(fx,s+D[7]-1.5,1046,.35)
s=ST[8]; chime(fx,s+.3,659,.25); chime(fx,s+2.0,988,.18); tone(fx,s+.2,55,55,3.0,.3)
# music pad (original, synthesized here)
mus=np.zeros(N,dtype=np.float32); tt=np.arange(N)/SR
prog=[[110,164.8,220,261.6],[87.3,130.8,174.6,220],[130.8,196,261.6,329.6],[98,146.8,196,246.9]]; per=14.1
for k in range(int(TOTAL/per)+2):
    a=k*per; ch=prog[k%4]; m=(tt>=a-2)&(tt<a+per+2); env=np.clip((tt-(a-2))/2,0,1)*np.clip(((a+per+2)-tt)/2,0,1)
    for f in ch: mus+=(np.where(m,env,0)*(np.sin(2*np.pi*f*tt)+.4*np.sin(2*np.pi*f*2.003*tt))*0.035).astype(np.float32)
mus*= (0.75+0.25*np.sin(2*np.pi*tt/9)).astype(np.float32)
fade=np.clip(tt/2,0,1)*np.clip((TOTAL+0.4-tt)/2.5,0,1); mus*=fade.astype(np.float32)
# duck music under narration
e=np.convolve(np.abs(narr),np.ones(int(.12*SR))/int(.12*SR),mode='same'); duck=np.where(e>0.015,0.35,1.0); duck=np.convolve(duck,np.ones(int(.25*SR))/int(.25*SR),mode='same').astype(np.float32)
def save(path,x):
    x=x[:int(TOTAL*SR)]; st=np.stack([x,x],1); pk=np.abs(st).max(); st=st/max(pk,1e-6)*0.89
    with wave.open(path,'wb') as w: w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((st*32767).astype('<i2').tobytes())
save(A+'/narration.wav',narr); save(A+'/music.wav',mus+0*fx)
raw_guide=narr*1.0+mus*duck*1.0+fx*0.8; raw_nonarr=mus*1.6+fx*0.9
for nm,x in (('guide',raw_guide),('nonarr',raw_nonarr)):
    save(f'{BASE}/work/mix-{nm}-raw.wav',x)
    ff('-i',f'{BASE}/work/mix-{nm}-raw.wav','-af','loudnorm=I=-16:TP=-2:LRA=7','-ar','48000',f'{A}/final-mix-{nm}.wav')
print('audio done')
# ---------- final encodes ----------
def mux(vf,aud,out):
    args=['-i',C+'/video_clean_raw.mp4','-i',aud]
    rng='scale=in_range=pc:out_range=tv:flags=accurate_rnd+full_chroma_int,format=yuv420p'
    args+=['-vf',(f"subtitles={BASE}/work/en.ass:fontsdir={HERE}/fonts,"+rng) if vf else rng]
    ff(*args,'-map','0:v','-map','1:a','-c:v','libx264','-crf','17','-preset','slow','-pix_fmt','yuv420p','-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709','-r','30','-c:a','aac','-ar','48000','-b:a','192k','-ac','2','-shortest','-movflags','+faststart',out)
if stage in ('clean','all'): mux(False,A+'/final-mix-nonarr.wav',F+'/AgentPassport-Clean-Master.mp4'); print('clean done')
if stage in ('nonarr','all'): mux(True,A+'/final-mix-nonarr.wav',F+'/AgentPassport-Music-Subtitles-No-Narration.mp4'); print('nonarr done')
if stage in ('final','all'): mux(True,A+'/final-mix-guide.wav',F+'/AgentPassport-FINAL-Ahmed-Voice-Subtitled.mp4'); print('final done')
