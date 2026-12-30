import express from "express";
import multer from "multer";
import cors from "cors";
import * as fs from "node:fs";
import * as path from "node:path";
import * as crypto from "node:crypto";
import { enhance, analyze } from "./enhance.js";

const PORT = Number(process.env.PORT ?? 8787);
const OUT_DIR = path.resolve(process.env.PIXMEND_OUT ?? "out");
fs.mkdirSync(OUT_DIR, { recursive: true });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 }, // 30MB
});

const app = express();
app.use(cors());
app.use(express.json());

// 静态输出：GET /out/<id>.<ext>（扩展名与输出格式一致：jpg/png/webp）
app.use("/out", express.static(OUT_DIR, { maxAge: 0 }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "pixmend", version: "0.1.0" });
});

/**
 * POST /api/enhance   multipart: file=<图片>  (可选 maxScale=2 / noise=off / sharpen=auto|0-3)
 * 返回 { id, stats }
 */
app.post("/api/enhance", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "缺少 file 字段（multipart/form-data 上传图片）" });
      return;
    }
    const buf = req.file.buffer;
    // 限制输入像素数（防内存炸）：sharp 默认 limitInputPixels ~268MP，够用
    const maxScale = Math.min(3, Math.max(1, Number(req.query.maxScale ?? req.body?.maxScale ?? 2) || 2));
    const denoise = (req.query.denoise ?? req.body?.denoise) === "off" ? "off" : "auto";
    const shRaw = req.query.sharpen ?? req.body?.sharpen;
    const sharpen = shRaw === undefined || shRaw === "auto" ? "auto" : Math.max(0, Math.min(3, Number(shRaw) || 0));

    const { output, stats } = await enhance(buf, { maxScale, denoise, sharpen });
    const id = crypto.randomBytes(8).toString("hex");
    // 输出保持原格式（png/webp/jpeg），扩展名必须跟着实际格式走
    const ext = stats.output.format === "png" ? "png" : stats.output.format === "webp" ? "webp" : "jpg";
    const outPath = path.join(OUT_DIR, `${id}.${ext}`);
    fs.writeFileSync(outPath, output);

    res.json({
      id,
      inputUrl: null,
      outputUrl: `/out/${id}.${ext}`,
      stats,
    });
  } catch (e) {
    console.error("enhance failed:", e);
    res.status(500).json({ error: (e as Error).message.slice(0, 200) });
  }
});

/** POST /api/analyze  只分析不增强（小程序预览用） */
app.post("/api/analyze", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "缺少 file 字段" });
      return;
    }
    const a = await analyze(req.file.buffer);
    res.json({
      width: a.width,
      height: a.height,
      format: a.format,
      sharpness: Math.round(a.sharpness * 10) / 10,
      noise: Math.round(a.noise * 10) / 10,
      verdict:
        a.sharpness < 50 ? "明显模糊，建议增强" : a.sharpness < 300 ? "偏软，可轻度增强" : "已较清晰，增强力度会自动调小",
    });
  } catch (e) {
    res.status(400).json({ error: (e as Error).message.slice(0, 200) });
  }
});

app.listen(PORT, () => {
  console.log(`pixmend server: http://127.0.0.1:${PORT}`);
  console.log(`  POST /api/enhance  上传图片 → 保真增强`);
  console.log(`  POST /api/analyze  上传图片 → 清晰度/噪声诊断`);
  console.log(`  GET  /out/<id>.<jpg|png|webp> 下载增强结果`);
});
