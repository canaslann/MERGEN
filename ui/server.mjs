import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const port = Number(process.env.MERGEN_UI_PORT || 4317)
const host = '127.0.0.1:' + port
const files = new Map([
  ['/', ['index.html', 'text/html']],
  ['/main.js', ['dist/main.js', 'text/javascript']],
  ['/main.css', ['dist/main.css', 'text/css']],
  ['/mark.svg', ['mark.svg', 'image/svg+xml']],
].map(([path, [file, type]]) => [path, { type, data: readFileSync(new URL(file, import.meta.url)) }]))

// A single engine owns the local Ollama lock. Release it after three idle minutes.
let worker, active, idle
function stop() {
  clearTimeout(idle)
  worker?.kill()
  worker = undefined
}
function start() {
  const child = spawn('target/release/examples/ui_worker.exe', [], {
    cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'],
    env: { ...process.env, MERGEN_GPU_BACKEND: 'vulkan', OLLAMA_VULKAN: 'true', CUDA_VISIBLE_DEVICES: '-1' }
  })
  worker = child
  function fail() {
    if (worker !== child) return
    stop()
    active?.end('{"error":"engine"}\n')
    active = undefined
  }
  child.on('error', fail).on('close', fail)
  child.stdin.on('error', fail)
  createInterface({input:child.stdout}).on('line', line => {
    if (worker !== child || !active) return
    let event
    try { event = JSON.parse(line) } catch { return fail() }
    active.write(line + '\n')
    if (event.done || event.error) {
      active.end()
      active = undefined
      idle = setTimeout(stop, 180000)
    }
  })
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  if (req.headers.host !== host) return res.writeHead(403).end()
  const file = files.get(req.url)
  if (req.method === 'GET' && file)
    return res.writeHead(200, {'Content-Type':file.type + '; charset=utf-8'}).end(file.data)
  if (req.method !== 'POST' || req.url !== '/chat' ||
      req.headers.origin !== 'http://' + host || req.headers['content-type'] !== 'application/json')
    return res.writeHead(403).end()
  try {
    let data = ''
    req.setEncoding('utf8')
    for await (const chunk of req) {
      data += chunk
      if (data.length > 512000) return res.writeHead(413).end()
    }
    const body = JSON.parse(data)
    if (typeof body.prompt !== 'string' || !body.prompt.trim()) return res.writeHead(400).end()
    if (active) return res.writeHead(409).end()
    clearTimeout(idle)
    if (!worker) start()
    active = res
    res.on('close', () => {
      if (active === res) {
        active = undefined
        stop()
      }
    })
    res.writeHead(200, {'Content-Type':'application/x-ndjson'})
    res.flushHeaders()
    worker.stdin.write(JSON.stringify(body) + '\n')
  } catch {
    res.writeHead(400).end()
  }
})
server.on('error', err => {
  console.error(err.message)
  process.exitCode = 1
})
server.listen(port, '127.0.0.1', () => {
  const url = 'http://' + host
  console.log('MERGEN  ' + url + '  (Ctrl+C to stop / durdurmak için Ctrl+C)')
  if (process.argv.includes('--open')) spawn('rundll32.exe', ['url.dll,FileProtocolHandler', url], {windowsHide:true}).unref()
})
process.on('exit', stop)
