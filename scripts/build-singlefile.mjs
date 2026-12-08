#!/usr/bin/env node
/**
 * 零依赖构建香槟粉金粒子圣诞树单文件离线版。
 * 运行：npm run build:single（需要 Node.js 18+）
 * 输出：dist/香槟圣诞树单文件版.html（可直接双击 file:// 离线打开）
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readText = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const readBuf = rel => fs.readFileSync(path.join(root, rel));
const escapeScript = code => code.replace(/<\/script/gi, m => '<\\/' + m.slice(2));

let html = readText('index.html');
const css = readText('style.css');
const threeMin = escapeScript(readText('vendor/three.min.js'));
const sceneJs = escapeScript(readText('scene.js'));
const musicJs = escapeScript(readText('music.js'));
const audioB64 = readBuf('audio/bgm.mp3').toString('base64');

// 移除依赖公网地址的分享卡片 meta（保持离线单文件纯净）
html = html.replace(/<meta\s+(?:property="og:[^"]+"|name="twitter:[^"]+")[^>]*>\n?/g, '');

// 内联样式
const cssTag = '<link rel="stylesheet" href="style.css">';
if (!html.includes(cssTag)) throw new Error('未找到 style.css 标签');
html = html.replace(cssTag, `<style>${css}</style>`);

// 移除 head 中外链脚本，改放到 </body> 前按顺序同步执行
for (const rel of ['vendor/three.min.js', 'scene.js', 'music.js']) {
  const tag = `<script defer src="${rel}"></script>`;
  if (!html.includes(tag)) throw new Error(`未找到脚本标签: ${rel}`);
  html = html.replace(tag, '');
}

// 内联 MP3 音频
const audioAttr = 'src="audio/bgm.mp3"';
if (!html.includes(audioAttr)) throw new Error('未找到 audio/bgm.mp3 引用');
html = html.replace(audioAttr, `src="data:audio/mpeg;base64,${audioB64}"`);

// 写入内联脚本
const bundle = `\n<script>${threeMin}</script>\n<script>${sceneJs}</script>\n<script>${musicJs}</script>\n</body>`;
html = html.replace('</body>', bundle);

const distDir = path.join(root, 'dist');
fs.mkdirSync(distDir, { recursive: true });
const outPath = path.join(distDir, '香槟圣诞树单文件版.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log(`已生成离线单文件: ${outPath} (${fs.statSync(outPath).size.toLocaleString()} bytes)`);
