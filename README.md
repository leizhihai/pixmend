# pixmend 画质修复

**修复低画质模糊，但不改变画面内容。**

微信小程序 + 本地 Node 服务：选一张模糊图片 → 一键修复 → 对比滑块看效果 → 保存到相册。

## 为什么强调「不改变画面内容」

市面上很多「AI 超分 / 高清修复」用生成式模型**脑补细节**——可能把字改掉、把脸换掉、把纹理编出来。pixmend 只做**纯光学增强**，不生成任何新内容：

| 步骤 | 做什么 | 不会做什么 |
|---|---|---|
| 自适应轻度降噪 | 噪声估计高时 3×3 median 去噪点 | 不模糊细节、不改结构 |
| Lanczos3 放大 | 最多 2 倍（默认），最长边上限 3200 | 不生成新像素内容，只插值 |
| 反锐化掩模 USM | 按原图清晰度自适应强度 | 不过冲、不制造光晕 |

并且每次处理都计算**保真度**（SSIM / PSNR，宏观结构对比）给你看——越接近 1 越说明内容没变。

## 结构

```
pixmend/
├── server/        Node 服务（sharp + express）：增强管线 + HTTP API + CLI
└── miniprogram/   微信小程序：选图 / 上传 / 对比滑块 / 指标 / 保存相册
```

## 服务端

```bash
cd server
npm install && npm run build

# CLI 直接处理图片
node dist/cli.js 图片.jpg                 # → 图片-enhanced.jpg
node dist/cli.js 图片.jpg --dry           # 只看诊断（清晰度/噪声）
node dist/cli.js 图片.jpg --max-scale 3   # 最多放大 3 倍
node dist/cli.js 图片.jpg --sharpen 1.5   # 手动锐化强度 0-3

# 启动 HTTP 服务（小程序用）
node dist/server.js                       # http://127.0.0.1:8787
```

API：

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/analyze` | 上传图片（multipart `file`）→ 尺寸/清晰度/噪声/判断 |
| POST | `/api/enhance` | 上传图片 → 增强，返回 `outputUrl` + `stats` |
| GET | `/out/<id>.<ext>` | 下载增强结果（扩展名同输出格式：jpg/png/webp） |
| GET | `/api/health` | 健康检查 |

## 小程序

1. 微信开发者工具 → 导入 `miniprogram/` 目录（测试号即可，`project.config.json` 里 appid 是 `touristappid`）
2. 详情 → 本地设置 → 勾选 **不校验合法域名**（因为连的是 `http://127.0.0.1:8787`）
3. 先启动服务端 `node server/dist/server.js`
4. 编译预览：选图 → 「一键修复画质」→ 拖动对比滑块 → 「保存到相册」

> 上线需把 `app.js` 里的 `baseUrl` 换成已备案的 HTTPS 域名，并在小程序后台配置合法域名。

## 指标说明

- **清晰度**：3×3 二项式平滑后的 Laplacian 方差（越大越清晰；先平滑防噪声误判）
- **噪声估计**：Immerkaer 快速估计（>5 才触发降噪）
- **SSIM / PSNR**：增强结果缩回原尺寸后与原图比（先低通比宏观结构——降噪去掉的像素噪声不算内容变化）

## 测试

```bash
cd server && npm test   # 13 项
```

## License

MIT
