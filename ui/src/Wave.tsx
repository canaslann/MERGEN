import { useEffect, useRef } from 'react'

// A deterministic, layered ribbon. Render once at high resolution to stay idle during inference.
export function Wave() {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const ctx = ref.current!.getContext('2d')!
    ctx.setTransform(2,0,0,2,0,0)
    ctx.clearRect(0,0,800,200)
    ctx.globalCompositeOperation = 'lighter'
    const gradient = ctx.createLinearGradient(0,0,800,0)
    for (const [x, color] of [
      [0,'#31baae00'], [.17,'#169c78'], [.42,'#51f5ba'], [.62,'#39dfe0'],
      [.83,'#307fdb'], [1,'#286ec600']
    ] as const) gradient.addColorStop(x,color)
    ctx.strokeStyle = ctx.fillStyle = gradient
    let seed = 11
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647
    function point(x:number, t:number, phase:number) {
      const u = (x-400)/400
      const fade = Math.exp(-4.7*u*u)
      const bend = Math.sin(8*u + phase + 2.6*t)
      return 104 + fade * (bend * (67-32*t) + 17*Math.cos(u*15+phase) + 32*(t-.48))
    }
    for (const phase of [0.65, 3.42]) {
      for (let i = 0; i < 62; i++) {
        const t = i/61
        ctx.beginPath()
        for (let x=0; x<=800; x+=2) ctx.lineTo(x,point(x,t,phase))
        ctx.globalAlpha = .12 + .23*Math.pow(Math.cos(t*Math.PI),8)
        ctx.lineWidth = i%7 === 0 ? 1 : .55
        ctx.stroke()
        ctx.globalAlpha = .012
        ctx.lineWidth = 12
        ctx.stroke()
      }
      for (let i=0; i<1800; i++) {
        const x = random()*800
        const y = point(x,random(),phase) + (random()-.5)*Math.pow(random(),2)*132
        const radius = .15+random()**4*.95
        ctx.globalAlpha = random()*.85
        ctx.beginPath()
        ctx.arc(x,y,radius,0,Math.PI*2)
        ctx.fill()
      }
    }
  },[])
  return <canvas className="wave" ref={ref} width="1600" height="400" aria-hidden="true"/>
}
