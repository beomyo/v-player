# Video Wall（v-player）

Video Wall 是一个面向 Windows 的本地视频墙 / 媒体墙桌面应用，基于 **Electron + Vite** 构建。选择一个文件夹后，应用会递归扫描其中的视频和图片，并在网格中同时播放视频、展示图片，适合本地素材浏览、多路视频监看和展示墙场景。

## 功能

- **文件夹选择**：点击「选择文件夹」或把文件夹拖到左侧目录栏，递归扫描视频与图片（扫描在 Worker 线程中执行）
- **目录树导航**：左侧按子目录生成目录树，可折叠 / 展开、切换目录；支持收起 / 显示侧栏
- **媒体墙**：网格布局同时展示目录中的媒体；支持调整展示大小（5 档）和列数（1–20）
- **加载筛选**：只加载视频 / 只加载图片 / 都加载
- **视频卡片**：自动播放、播放进度条、时间显示、单个静音、移除；悬停显示控制项
- **图片卡片**：直接显示图片，点击可放大预览，支持滚轮缩放、拖动平移，按 `Esc` 关闭
- **全局控制**：一键静音、全部暂停 / 播放、切换全屏
- **拖拽追加**：把文件或文件夹拖到媒体墙上可追加到当前播放列表
- **自动暂停**：应用窗口隐藏或最小化时自动暂停所有视频，恢复可见后继续播放
- **记忆状态**：自动记住上次打开的文件夹，并保存列数设置
- **目录管理**：目录树右键可关闭当前目录，或将子文件夹移动到根目录下的 `_trash` 目录（应用内回收，不直接永久删除；为防误操作不允许直接删除单个根目录）

### 支持的格式

- 视频：`mp4` `m4v` `webm` `ogv` `ogg` `mov` `avi` `mkv` `mpeg` `mpg` `mpe` `3gp` `3g2` `ts` `mts` `m2ts` `wmv` `flv` `f4v` `asf` `vob`
- 图片：`jpg` `jpeg` `png` `gif` `webp` `bmp` `avif` `tif` `tiff`

> 实际能否播放取决于 Electron / Chromium 自带解码器支持的编码格式，部分特殊编码的视频可能无法播放。

## 技术栈

- Electron 31
- Vite 5
- 原生 HTML / CSS / JavaScript（无前端框架）
- electron-builder（Windows NSIS 打包）

## 快速开始

### 环境要求

- Node.js 18+（建议 20+）
- npm

### 安装与运行

```bash
npm install

# 构建前端并启动 Electron 桌面端
npm run desktop

# 仅启动 Vite 开发服务器（浏览器访问 0.0.0.0）
npm run dev
```

Windows 下也可以直接双击 `start-video-wall.bat`，脚本会执行 `npm run desktop`。

### 其他脚本

```bash
npm run desktop:dev   # 不重新构建前端，直接启动 Electron
npm run build         # 仅构建前端到 dist/
npm run preview       # 预览构建结果
npm run dist:win      # 打包 Windows NSIS 安装包到 release/
```

## 项目结构

```text
src/
  electron-main.cjs      Electron 主进程（窗口、IPC、文件夹与回收站操作）
  preload.cjs            预加载脚本，向渲染层暴露 desktop API
  media-scanner.cjs      媒体扫描（配合 Worker 线程）
  media-worker.cjs       递归扫描 Worker
  media-types.cjs        支持的视频/图片扩展名
  file-operations.cjs    文件/文件夹移入回收站与 _trash
  index.html             页面结构
  app.js                 媒体墙、目录树、播放控制与预览逻辑
  styles.css / loading.css  界面样式
start-video-wall.bat     Windows 一键启动脚本
package.json             依赖、脚本与 electron-builder 配置
```

## 说明

- 上次打开文件夹保存在 Electron 的 `userData` 目录下的 `last-folder.json`。
- 目录树右键删除文件夹时，目标会被移动到当前根目录的 `_trash` 下；媒体卡片移除文件时调用系统回收站。
- 当前项目配置的打包目标为 Windows（NSIS），产物名为 `Video-Wall-Setup-<version>.exe`。
