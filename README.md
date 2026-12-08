# 香槟粉金粒子圣诞树

一棵基于 Three.js 与自定义 GLSL 着色器的 3D 香槟粉金粒子圣诞树。63,400 颗柔光粉银粒子沿单一基础螺距单螺旋盘绕入地，树芯点缀深梅紫星钻，顶部悬有暖金星芒与细丝，脚下铺开缓慢流转的金色星海与微雪夜空。[在线体验](https://ethang20261213-png.github.io/champagne-christmas/)

| 桌面 | 手机竖屏 |
| --- | --- |
| <img src="docs/desktop.webp" alt="桌面宽幅画面中的香槟粉金粒子圣诞树、金色星海与花体标题" width="680"> | <img src="docs/mobile.webp" alt="手机竖屏中的完整圣诞树与底部极简控制按钮" width="174"> |

> 姐妹项目：[霜蓝粒子圣诞树 (frost-blue-christmas)](https://github.com/ethang20261213-png/frost-blue-christmas)

## 体验与操作

- **观察树体**：左键拖动（或单指滑动）360° 旋转视角，鼠标滚轮（或双指捏合）缩放。
- **复位视角**：点击右下角复位按钮，或按 `R` 键平滑回到默认角度。
- **背景音乐**：支持首次交互 / 轻触自动唤醒（并兼容微信内置浏览器 `WeixinJSBridgeReady`），右下角音符按钮或 `M` 键可淡入/淡出切换 `9.40 s` 循环原声；切换后台标签页时自动淡出暂停。
- **性能与渲染优化**：无外网 CDN 依赖；采用无分支 `step` 掩码替代 `discard`、点精灵紧凑包围裁剪与确定性顶点洗牌，适配桌面端与移动端触屏浏览。

## 快速开始

使用支持 WebGL 的现代浏览器并开启硬件加速。仓库已内置压缩版 Three.js，无需安装前端依赖。在仓库根目录启动本地静态服务器即可预览：

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Windows 安装了 Python 启动器时可使用 `py -m http.server 8000 --bind 127.0.0.1`。随后在浏览器打开 `http://127.0.0.1:8000/`。

## 构建单文件离线版

安装 Node.js 18 或更高版本，在仓库根目录运行（无需 `npm install`）：

```sh
npm run build:single
```

输出为 `dist/香槟圣诞树单文件版.html`（约 `1.10 MB`），所有样式、Three.js、场景脚本与 `audio/bgm.mp3` 均完整内联，可直接双击以 `file://` 协议离线打开，零外网请求。

## 替换音乐与自定义参数

| 想修改的内容 | 位置 |
| --- | --- |
| 背景音乐 | 替换 [audio/bgm.mp3](audio/bgm.mp3)（保持文件名不变），支持直接循环；[music.js](music.js) 中的 `targetVolume` 控制目标音量。 |
| 螺旋走线与入地淡入 | [scene.js](scene.js) 中的 `calibration`、`helixCenter()` 与 `buildRibbon()` 控制单一基础螺距（`45.32844`，保留逐圈高度校准）、带宽与贴地高度淡入。 |
| 自转速度 | [scene.js](scene.js) 末尾 `draw()` 中 `tree.rotation.y`（`0.082 rad/s`）与 `ground.rotation.y`（`0.088 rad/s`）。 |
| 标题比例与手机布局 | [style.css](style.css) 中的 `h1` 与 `@media (aspect-ratio < 4/5)` 规则。 |

GitHub Pages 直接发布 `main` 分支根目录，线上入口为 [index.html](index.html)。

## 已知视觉说明

- 全周螺旋丝带已通过 360° 连续性与防粘连核验；在 `150°～240°` 背面视角下，树底暖金光团会短暂处于上下两圈深梅紫暗隙之间。
- 贴地右下显影弧（`6.0→9.2 s`）空间位置贴合参考走线，在纯 3D 旋转对称与固定背景约束下 `7.0→9.2 s` 亮度偏柔和，属已知设计取舍。

## 许可与第三方素材

- 本仓库原创代码与页面结构采用 [MIT License](LICENSE) 开源。
- [vendor/three.min.js](vendor/three.min.js) 来自 [Three.js](https://threejs.org/)，采用 MIT 许可，完整许可原文见 [vendor/THREE-LICENSE.txt](vendor/THREE-LICENSE.txt)。
- [audio/bgm.mp3](audio/bgm.mp3) 为 `9.40 s` 演示用背景音乐片段，版权归原权利人所有，不适用 MIT 许可；如需二次分发或商用，请自行替换为拥有合法授权的音频文件。
