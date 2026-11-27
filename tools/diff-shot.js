/**
 * PPTER 截图对比
 * ------------------------------------------------------------
 * 逐像素比较两张截图，输出差异比例与差异图。
 *   node tools/diff-shot.js a.png b.png out.png
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { PNG } = require('./node_modules/pngjs');
const pixelmatchMod = require('./node_modules/pixelmatch');
const pixelmatch = typeof pixelmatchMod === 'function' ? pixelmatchMod : pixelmatchMod.default;

const a = process.argv[2];
const b = process.argv[3];
const out = process.argv[4] || 'diff.png';

if (!a || !b) {
  console.error('用法：node tools/diff-shot.js <a.png> <b.png> [out.png]');
  process.exit(2);
}

const imgA = PNG.sync.read(fs.readFileSync(path.resolve(a)));
const imgB = PNG.sync.read(fs.readFileSync(path.resolve(b)));

if (imgA.width !== imgB.width || imgA.height !== imgB.height) {
  console.log('尺寸不同：' + imgA.width + '×' + imgA.height + ' vs ' + imgB.width + '×' + imgB.height);
  process.exit(1);
}

const diff = new PNG({ width: imgA.width, height: imgA.height });
const changed = pixelmatch(imgA.data, imgB.data, diff.data, imgA.width, imgA.height, { threshold: 0.1 });
const total = imgA.width * imgA.height;
fs.writeFileSync(path.resolve(out), PNG.sync.write(diff));

console.log('差异像素：' + changed + ' / ' + total + '（' + (changed / total * 100).toFixed(3) + '%）');
console.log('差异图：' + out);
process.exitCode = changed > 0 ? 1 : 0;