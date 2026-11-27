/**
 * PPTER 本地静态服务器
 * ------------------------------------------------------------
 * 项目已拆分为 ES Module，直接双击 work.html 会被浏览器的
 * file:// 跨域策略拦截，因此用这个零依赖服务器启动：
 *
 *   node tools/serve.js
 *   node tools/serve.js 5180
 *
 * 默认地址：http://127.0.0.1:5178/          → 产品介绍页 index.html
 *          http://127.0.0.1:5178/work.html → 工作台
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.argv[2] || process.env.PORT || 5178);
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

/**
 * 把 URL 路径安全地映射到项目目录
 * @param {string} urlPath 请求路径
 * @returns {string|null} 本地文件路径
 */
function resolveFile(urlPath) {
  let pathname = decodeURIComponent(String(urlPath || '/').split('?')[0]);
  if (pathname === '/') pathname = '/index.html';
  const filePath = path.resolve(ROOT, '.' + pathname);
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) return null;
  return filePath;
}

const server = http.createServer(function (req, res) {
  const filePath = resolveFile(req.url);
  if (!filePath) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403 Forbidden');
    return;
  }
  fs.stat(filePath, function (statErr, stat) {
    if (statErr || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('404 Not Found: ' + req.url);
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
      'Access-Control-Allow-Origin': '*'
    });
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, HOST, function () {
  console.log('PPTER 已启动：http://' + HOST + ':' + PORT + '/');
  console.log('按 Ctrl+C 停止。');
});
