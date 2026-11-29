import { defineConfig } from 'vite';
import { join, dirname, basename } from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { ServerResponse } from 'node:http';
import { startKatago, type Session } from './src/node/katago.ts';

// In `npm run dev` (plain browser) the app talks to one resident KataGo through these endpoints.
// Same line protocol as the Tauri commands: "o:<stdout>", "e:<stderr>", "x:<exit code>".
//   GET  /api/engine/events  (re)starts KataGo and streams its output
//   POST /api/engine/send    one query line to KataGo's stdin
//   POST /api/llm/start      (re)starts llama-server with the model path in the body; answers its port
const ENGINE = {
  exe: join(import.meta.dirname, 'engine', 'katago', 'katago.exe'),
  model: join(import.meta.dirname, 'engine', 'b18c384nbt.bin.gz'),
  config: join(import.meta.dirname, 'analysis.cfg'),
};

let session: Session | null = null;
let stream: ServerResponse | null = null;
let llm: ChildProcess | null = null;
const LLM_PORT = 8093;

export default defineConfig({
  clearScreen: false,
  server: { port: 5173, strictPort: true, proxy: { '/llm': { target: 'http://127.0.0.1:8093', rewrite: p => p.replace(/^\/llm/, '') } } },
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
  plugins: [{
    name: 'katago-bridge',
    configureServer(server) {
      server.middlewares.use('/api/engine/events', (_req, res) => {
        session?.kill();
        stream?.end();
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
        stream = res;
        const s = startKatago(ENGINE,
          (kind, line) => { if (stream === res) res.write(kind + ':' + line + '\n'); },
          code => { if (stream === res) res.end('x:' + code + '\n'); if (session === s) session = null; });
        session = s;
        res.on('close', () => { if (session === s) { s.kill(); session = null; } });
      });
      server.middlewares.use('/api/llm/start', (req, res) => {
        let model = '';
        req.on('data', c => { model += c; });
        req.on('end', () => {
          llm?.kill();
          // Same flags as llm_start in src-tauri/src/lib.rs.
          llm = spawn(join(import.meta.dirname, 'engine', 'llama', 'llama-server.exe'),
            ['-m', basename(model.trim()), '--host', '127.0.0.1', '--port', String(LLM_PORT),
              '-c', '4096', '-np', '1', '-ngl', '99', '--jinja', '--no-webui'],
            { cwd: dirname(model.trim()), stdio: 'ignore', windowsHide: true });
          llm.on('error', () => { llm = null; });   // a bad path must not take the dev server down
          res.end(String(LLM_PORT));
        });
      });
      server.httpServer?.on('close', () => llm?.kill());
      server.middlewares.use('/api/engine/send', (req, res) => {
        let body = '';
        req.on('data', c => { body += c; });
        req.on('end', () => {
          if (!session) { res.statusCode = 409; res.end('engine not running'); return; }
          session.send(body);
          res.end('ok');
        });
      });
    },
  }],
});
