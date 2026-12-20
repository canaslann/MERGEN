import {useEffect,useRef} from 'react'

type Activity = {lastKey:number, volume:number}
type Mode = 'idle'|'listening'|'thinking'
const circle = 2*Math.PI

// Keep the ribbon and its dust on the same periodic surface.
function renderer(canvas:HTMLCanvasElement, small:boolean){
  const ctx=canvas.getContext('2d')!
  ctx.setTransform(canvas.width/800,0,0,canvas.height/200,0,0)
  ctx.globalCompositeOperation='lighter'
  const gradient=ctx.createLinearGradient(0,0,800,0)
  for(const [x,color] of [
    [0,'#31baae00'], [.17,'#169c78'], [.42,'#51f5ba'], [.62,'#39dfe0'],
    [.83,'#307fdb'], [1,'#286ec600']
  ] as const) gradient.addColorStop(x,color)
  ctx.strokeStyle=ctx.fillStyle=gradient
  let seed=11
  const random=()=> (seed=seed*16807%2147483647)/2147483647
  const particles=Array.from({length:small?0:2300},()=>({
    x:random()*800,t:random(),offset:(random()-.5)*random()**2*132,
    size:.18+random()**4,phase:random()*circle,alpha:.15+.68*random()
  }))
  return (angle:number,energy:number)=>{
    ctx.clearRect(0,0,800,200)
    const glow=.94+.09*Math.sin(2*angle)+.2*energy
    const lift=1+.045*Math.sin(angle)+.13*energy
    for(const [layer,base] of [0.65,3.42].entries()){
      const drift=angle+layer*1.35
      const phase=base+.53*Math.sin(drift)+.13*Math.sin(2*angle)
      function point(x:number,t:number){
        const u=(x-400)/400
        const fade=Math.exp(-4.7*u*u)
        const bend=Math.sin(8*u+phase+2.6*t+.15*Math.sin(7*u-drift))
        const ripple=17*Math.cos(15*u+base-.65*Math.sin(drift))
        return 104+fade*(lift*(bend*(67-32*t)+ripple)+32*(t-.48))
      }
      const count=small?14:48
      for(let i=0;i<count;i++){
        const t=i/(count-1)
        ctx.beginPath()
        for(let x=0;x<=800;x+=small?16:4)ctx.lineTo(x,point(x,t))
        ctx.globalAlpha=glow*(.12+.23*Math.cos(t*Math.PI)**8)
        ctx.lineWidth=small?9:i%6===0?1.2:.73
        ctx.stroke()
        if(!small&&i%3===0){
          ctx.globalAlpha=.046*glow
          ctx.lineWidth=12
          ctx.stroke()
        }
      }
      for(let i=layer;i<particles.length;i+=2){
        const p=particles[i]
        const orbit=angle+p.phase
        const x=p.x+14*Math.sin(orbit)
        const y=point(x,p.t)+p.offset+3*Math.cos(orbit)
        ctx.globalAlpha=p.alpha*glow*(.78+.22*Math.sin(orbit*2))
        ctx.beginPath()
        ctx.arc(x,y,p.size,0,circle)
        ctx.fill()
      }
    }
  }
}

export function Wave({mode='idle',activity,small=false}:{
  mode?:Mode,activity?:{current:Activity},small?:boolean
}){
  const ref=useRef<HTMLCanvasElement>(null)
  const current=useRef(mode)
  useEffect(()=>{current.current=mode},[mode])
  useEffect(()=>{
    const canvas=ref.current!
    const draw=renderer(canvas,small)
    const reduced=matchMedia('(prefers-reduced-motion: reduce)')
    let frame=0,previous=0,angle=0,energy=0,visible=false
    function animate(now:number){
      frame=requestAnimationFrame(animate)
      if(previous && now-previous<1000/30-1)return
      const dt=previous?Math.min(.08,(now-previous)/1000):0
      previous=now
      const input=activity?.current
      const typing=input?Math.max(0,1-(now-input.lastKey)/850):0
      const target=current.current==='thinking'?.6:current.current==='listening'
        ?.1+.9*Math.sqrt(input?.volume??0):.46*typing
      energy+=(target-energy)*(1-Math.exp(-dt*(target>energy?14:5)))
      const speed=current.current==='thinking'?2.6:1+1.4*energy
      angle=(angle+dt*speed*circle/9)%circle
      draw(angle,energy)
    }
    function sync(){
      cancelAnimationFrame(frame)
      previous=0
      if(document.hidden||!visible)return
      if(reduced.matches)draw(0,0)
      else frame=requestAnimationFrame(animate)
    }
    const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;sync()})
    observer.observe(canvas)
    document.addEventListener('visibilitychange',sync)
    reduced.addEventListener('change',sync)
    return ()=>{
      observer.disconnect()
      document.removeEventListener('visibilitychange',sync)
      reduced.removeEventListener('change',sync)
      cancelAnimationFrame(frame)
    }
  },[activity,small])
  return <canvas ref={ref} className={small?'waveMini':'wave'} data-mode={mode}
    width={small?192:1600} height={small?48:400} aria-hidden="true"/>
}
