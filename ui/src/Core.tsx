import {useEffect,useRef} from 'react'

export type Pulse='idle'|'listen'|'hear'|'think'|'write'|'act'|'speak'|'halted'
export type Activity={current:{lastKey:number,volume:number}}

// MERGEN's presence. One bundle of strings forms a ring while nothing has been
// said, then opens like a bow and becomes the upper edge of the message box.
// amplitude, speed, spread between strings, brightness
const moods:Record<Pulse,[number,number,number,number]>={
  idle:[.55,.34,1,.85],listen:[.6,.55,1.1,1],hear:[.65,.85,1.2,1],think:[.8,1.8,1.5,1],
  write:[.5,1.3,.7,1],act:[.95,2.6,.5,1],speak:[.6,.95,1.2,1],halted:[.05,.05,.15,.35]
}
const TAU=Math.PI*2
const strings=26,steps=168
const ease=(x:number)=>x<.5?4*x*x*x:1-(-2*x+2)**3/2

export function Core({pulse,activity}:{pulse:Pulse,activity:Activity}){
  const ref=useRef<HTMLCanvasElement>(null)
  const now=useRef(pulse)
  now.current=pulse
  useEffect(()=>{
    const canvas=ref.current!
    const ctx=canvas.getContext('2d')!
    const still=matchMedia('(prefers-reduced-motion: reduce)')
    const mood=[...moods.idle]
    // Light pages need ink instead of light.
    let ink=false
    const tint=()=>{ink=getComputedStyle(canvas).getPropertyValue('--wave').trim()==='light'}
    tint()
    const watch=new MutationObserver(tint)
    watch.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']})
    let frame=0,last=0,clock=0,open=-1,energy=0,warm=0,size=0
    const place={x:0,y:0,length:0}
    function draw(time:number){
      frame=requestAnimationFrame(draw)
      const dt=Math.min(.05,(time-last)/1000)
      // Quiet lines need few frames. The language model shares this machine.
      const calm=open===1&&now.current==='idle'&&energy<.02
      if(time-last<(still.matches?400:calm?80:24))return
      last=time
      const stage=canvas.parentElement!
      const box=stage.getBoundingClientRect()
      const scale=Math.min(devicePixelRatio||1,2)
      const w=Math.round(box.width*scale),h=Math.round(box.height*scale)
      if(!w||!h)return
      if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h}
      const spot=stage.querySelector('.coreSpot')
      const edge=stage.querySelector('.compose>.box')
      const a=spot?.getBoundingClientRect(),b=edge?.getBoundingClientRect()
      if(!a&&!b){ctx.clearRect(0,0,w,h);return}
      const goal=a?0:1
      if(open<0||still.matches)open=goal
      open+=Math.sign(goal-open)*Math.min(Math.abs(goal-open),dt/.75)
      const m=ease(open)
      const ring=a?{x:a.left+a.width/2-box.left,y:a.top-box.top+a.height*.14,length:Math.PI*a.height*.74}:undefined
      const line=b?{x:b.left+b.width/2-box.left,y:b.top-box.top+.5,length:b.width-44}:undefined
      if(ring)size=a!.height
      const from=ring||place,to=line||place
      if(ring&&open===0)Object.assign(place,ring)
      if(line&&open===1)Object.assign(place,line)
      const mix=(p:number,q:number,k=m)=>p+(q-p)*k
      const x=mix(from.x,to.x),top=mix(from.y,to.y),length=mix(from.length,to.length)
      const goalMood=moods[now.current]
      for(let i=0;i<4;i++)mood[i]+=(goalMood[i]-mood[i])*(1-Math.exp(-dt*4))
      const typing=Math.max(0,1-(time-activity.current.lastKey)/600)
      const heard=Math.min(1,activity.current.volume)
      const level=Math.max(typing*.35,Math.sqrt(heard))
      energy+=(level-energy)*(1-Math.exp(-dt*(level>energy?18:6)))
      warm+=((now.current==='halted'?1:0)-warm)*(1-Math.exp(-dt*5))
      if(!still.matches)clock+=dt*(mood[1]+energy*1.4)
      const [strength,,spread,light]=mood
      // Ring strings breathe widely. The edge of the message box stays readable.
      const reach=mix(size*.105,9)*(strength+energy*.62)
      const gap=mix(size*.0075,.42)*spread*(1+energy*.35)
      const angle=TAU*(1-m)
      const radius=angle>.004?length/angle:0
      ctx.setTransform(scale,0,0,scale,0,0)
      ctx.clearRect(0,0,box.width,box.height)
      ctx.globalCompositeOperation=ink?'source-over':'lighter'
      const color=ctx.createLinearGradient(x-mix(length/TAU,length/2),0,x+mix(length/TAU,length/2),0)
      const tone=(l:number,alpha:number)=>`hsla(${174-157*warm} ${72+warm*20}% ${ink?66-l*.62:l}% / ${alpha})`
      const tip=mix(.9,0)
      color.addColorStop(0,tone(38,tip))
      color.addColorStop(.28,tone(52,1))
      color.addColorStop(.56,tone(72,1))
      color.addColorStop(.8,tone(48,1))
      color.addColorStop(1,tone(36,tip))
      ctx.strokeStyle=color
      const count=Math.round(mix(strings,9))
      for(let s=0;s<count;s++){
        const k=count>1?s/(count-1)*2-1:0
        ctx.beginPath()
        for(let j=0;j<=steps;j++){
          const u=j/steps,q=u*TAU
          const pinned=mix(1,Math.sin(Math.PI*u)**.8)
          const swell=.55+.45*Math.sin(2*q-clock*.7+k*.6)
          const wave=Math.sin(3*q+clock*1.3+k*1.7)*swell
            +.42*Math.sin(5*q-clock*1.9+k*2.7)
            +energy*.5*Math.sin(11*q+clock*5+k*.9)
          const d=pinned*(reach*wave*(.55+.45*k*k)+k*gap*count*.5)
          let px,py,nx=0,ny=-1
          if(radius){
            const at=(u-.5)*angle
            nx=Math.sin(at);ny=-Math.cos(at)
            px=x+radius*nx;py=top+radius+radius*ny
          }else{px=x+(u-.5)*length;py=top}
          px+=nx*d;py+=ny*d
          if(j)ctx.lineTo(px,py);else ctx.moveTo(px,py)
        }
        const core=1-Math.abs(k)
        ctx.globalAlpha=light*(.16+.46*core**2.4)
        ctx.lineWidth=.7+.7*core
        ctx.stroke()
        if(s%6===3||count<strings&&s===(count>>1)){
          ctx.globalAlpha=light*mix(.05,.09)*(1+energy)
          ctx.lineWidth=mix(13,7)
          ctx.stroke()
        }
      }
      ctx.globalAlpha=1
    }
    function sync(){cancelAnimationFrame(frame);last=performance.now();if(!document.hidden)frame=requestAnimationFrame(draw)}
    document.addEventListener('visibilitychange',sync)
    sync()
    return ()=>{watch.disconnect();document.removeEventListener('visibilitychange',sync);cancelAnimationFrame(frame)}
  },[])
  return <canvas ref={ref} className="core" data-pulse={pulse} aria-hidden="true"/>
}

// A short live line for places where MERGEN is busy inside the page.
export function Ripple(){
  return <svg className="ripple" viewBox="0 0 48 16" aria-hidden="true"><path d="M0 8q6-9 12 0t12 0 12 0 12 0 12 0 12 0"/></svg>
}
