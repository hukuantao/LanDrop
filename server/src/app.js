import http from 'node:http';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { config, WEB_DIST, TMP_DIR, FILES_DIR, VERSION } from './config.js';
import { saveMetaNow as flushMeta } from './store.js';
import { createHub } from './ws.js';
import { createApi } from './api.js';
import { getLanAddresses } from './util.js';

/** 启动时清空临时上传目录（上传任务只保存在内存中） */
function clearTmpDir() {
  try {
    for (const f of fs.readdirSync(TMP_DIR)) {
      try {
        fs.unlinkSync(path.join(TMP_DIR, f));
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* ignore */
  }
}

function listenOn(srv, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      srv.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      srv.removeListener('error', onError);
      resolve(srv.address().port);
    };
    srv.once('error', onError);
    srv.once('listening', onListening);
    srv.listen(port, '0.0.0.0');
  });
}

/**
 * 在当前进程内启动 LanDrop 服务（供命令行与桌面端共用）。
 * @param {{ port?: number, fallbackPort?: boolean }} options
 * @returns {Promise<{ server: import('node:http').Server, hub: any, port: number, urls: {name:string,address:string,url:string}[], close: () => Promise<void> }>}
 */
export async function startServer(options = {}) {
  const requestedPort = Number(options.port ?? process.env.PORT ?? config.port ?? 8787);
  const app = express();
  app.disable('x-powered-by');
  app.set('port', requestedPort);
  const server = http.createServer(app);
  const hub = createHub(server);

  app.use('/api', createApi(hub));

  const indexHtml = path.join(WEB_DIST, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(express.static(WEB_DIST, { index: false, maxAge: 0 }));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  } else {
    app.use((req, res) => {
      res
        .status(503)
        .type('html')
        .send('<h3>前端尚未构建</h3><p>请在 web 目录运行 <code>npm install &amp;&amp; npm run build</code>，或直接运行项目根目录的 <code>start.bat</code>。</p>');
    });
  }

  // 统一错误处理
  app.use((err, req, res, next) => {
    console.error('[error]', err);
    if (res.headersSent) return next(err);
    res.status(err.status || 500).json({ error: err.message || '服务器内部错误' });
  });

  clearTmpDir();

  let actualPort;
  try {
    actualPort = await listenOn(server, requestedPort);
  } catch (err) {
    if (err.code === 'EADDRINUSE' && options.fallbackPort && requestedPort !== 0) {
      actualPort = await listenOn(server, 0);
    } else {
      hub.close();
      throw err;
    }
  }

  let closing = false;
  async function close() {
    if (closing) return;
    closing = true;
    flushMeta();
    hub.close();
    await new Promise((resolve) => {
      server.close(() => resolve());
      setTimeout(resolve, 800).unref?.();
    });
  }

  return {
    server,
    hub,
    port: actualPort,
    urls: getLanAddresses(actualPort),
    close,
  };
}

export { config, FILES_DIR, VERSION };
