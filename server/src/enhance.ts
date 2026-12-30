import sharp from "sharp";
import { sharpnessScore, estimateNoise, ssim, psnr, lowPassGray, type Gray } from "./metrics.js";

export interface EnhanceOptions {
  /** 放大倍数上限：1=不放大, 2=最多放大2倍（默认 2） */
  maxScale?: number;
  /** 放大后最长边上限（默认 3200） */
  maxSide?: number;
  /** 降噪：auto=仅噪声高时轻度降噪；off=不降噪 */
  denoise?: "auto" | "off";
  /** 锐化强度 0-3：auto 按清晰度自适应；0=不锐化 */
  sharpen?: number | "auto";
}

export interface EnhanceStats {
  input: { width: number; height: number; format: string; bytes: number };
  output: { width: number; height: number; format: string; bytes: number };
  /** 作用在原图尺度上的清晰度对比（Laplacian 方差） */
  sharpness: { before: number; after: number; gain: number };
  /** 降噪前噪声估计 */
  noise: number;
  /** 保真度：增强结果缩回原尺寸 vs 原图（结构相似度 SSIM，0..1，越高越保真） */
  fidelity: { ssim: number; psnr: number };
  upscaled: boolean;
  scale: number;
  applied: { denoise: boolean; sharpenAmount: number };
}

async function toGray(buf: Buffer, w: number, h: number): Promise<Gray> {
  const raw = await sharp(buf).resize(w, h, { fit: "fill" }).greyscale().raw().toBuffer();
  return { data: new Uint8Array(raw), w, h };
}

/** 读取基本信息 + 原图清晰度/噪声 */
export async function analyze(buf: Buffer) {
  const meta = await sharp(buf).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  const gray = await toGray(buf, w, h);
  return {
    width: w,
    height: h,
    format: meta.format ?? "unknown",
    hasAlpha: Boolean(meta.hasAlpha),
    sharpness: sharpnessScore(gray),
    noise: estimateNoise(gray),
    gray,
  };
}

/**
 * 保真增强管线（纯光学增强，不生成/不改变内容）：
 *   1. auto-rotate（只按 EXIF 摆正，不改像素内容）
 *   2. 自适应轻度降噪（噪声估计高时 median 3x3，防锐化放大噪点）
 *   3. Lanczos3 放大（最多 maxScale 倍 / 最长边 maxSide 上限）
 *   4. 自适应反锐化掩模 USM（edge-aware amount，越模糊力度越大，但不过冲）
 *
 * 保真度：增强后缩回原尺寸 → 与原图算 SSIM/PSNR，确保结构不变。
 */
export async function enhance(buf: Buffer, opts: EnhanceOptions = {}): Promise<{ output: Buffer; stats: EnhanceStats }> {
  const maxScale = opts.maxScale ?? 2;
  const maxSide = opts.maxSide ?? 3200;
  const denoiseMode = opts.denoise ?? "auto";

  const info = await analyze(buf);
  const { width: w, height: h } = info;

  // ---- 1) 决定是否降噪 ----
  // Immerkaer 噪声估计：> 5 认为有明显噪声；锐化会放大噪声，所以先轻度 median 3x3
  const doDenoise = denoiseMode === "auto" && info.noise > 5;

  // ---- 2) 决定放大 ----
  const longest = Math.max(w, h);
  const scale = Math.min(maxScale, Math.max(1, maxSide / longest));
  const tw = Math.round(w * scale);
  const th = Math.round(h * scale);
  const upscaled = scale > 1.001;

  // ---- 3) 决定锐化强度（0..3）----
  // 清晰度低 → 更大力度；已有锐利画面（平滑后 Laplacian 方差高）→ 力度指数衰减，
  // 避免对本来就清晰的图过度锐化。经验校准（真实截图实测 86~324）：
  //   13 → 1.75 | 50 → 1.5 | 100 → 1.22 | 174 → 0.92 | 300 → 0.61 | 1000 → 0.26
  const v = info.sharpness;
  const autoAmount = 0.25 + 1.6 * Math.exp(-Math.max(0, v) / 200);
  const sharpenAmount =
    opts.sharpen === "auto" || opts.sharpen === undefined
      ? autoAmount
      : Math.max(0, Math.min(3, opts.sharpen));

  // ---- 4) 管线 ----
  let img = sharp(buf, { failOn: "none" }).rotate();
  if (doDenoise) img = img.median(3);
  if (upscaled) img = img.resize(tw, th, { kernel: "lanczos3" });

  // USM 参数：sigma 适度（避免光晕），m1 阈值避免噪声区过冲，m2 强度
  if (sharpenAmount > 0) {
    img = img.sharpen({
      sigma: 1.0 + 0.4 * Math.min(sharpenAmount, 2), // 1.0 ~ 1.8
      m1: 0.6, // 平坦区阈值
      m2: 0.8 + 0.9 * sharpenAmount, // 强度
    });
  }

  // 输出：保持原格式（jpg/webp/png），jpg 高质量重编码
  const meta = await sharp(buf).metadata();
  const fmt = meta.format === "png" ? "png" : meta.format === "webp" ? "webp" : "jpeg";
  if (fmt === "jpeg") img = img.jpeg({ quality: 93, chromaSubsampling: "4:4:4" });
  else if (fmt === "webp") img = img.webp({ quality: 93 });
  else img = img.png({ compressionLevel: 6 });

  const { data: outBuf, info: outInfo } = await img.toBuffer({ resolveWithObject: true });

  // ---- 5) 保真度度量：输出缩回原尺寸 vs 原图 ----
  // 用低通后的「宏观结构」比较：降噪会去掉像素级噪声，但那不是「内容」；
  // 只要宏观结构一致（SSIM 高），就说明画面内容没变。
  const outGray = await toGray(outBuf, w, h);
  const macroA = lowPassGray(info.gray, 2);
  const macroB = lowPassGray(outGray, 2);
  const structSim = ssim(macroA, macroB);
  const p = psnr(macroA, macroB);

  // 清晰度对比：统一在原图分辨率上比较（输出缩回原尺寸后）
  const sharpBefore = info.sharpness;
  const sharpAfter = sharpnessScore(outGray);
  const gain = sharpBefore > 0 ? sharpAfter / sharpBefore : 0;

  const stats: EnhanceStats = {
    input: { width: w, height: h, format: info.format, bytes: buf.length },
    output: { width: outInfo.width, height: outInfo.height, format: fmt, bytes: outBuf.length },
    sharpness: { before: Math.round(sharpBefore * 10) / 10, after: Math.round(sharpAfter * 10) / 10, gain: Math.round(gain * 100) / 100 },
    noise: Math.round(info.noise * 10) / 10,
    fidelity: { ssim: Math.round(structSim * 10000) / 10000, psnr: Math.round(p * 100) / 100 },
    upscaled,
    scale: Math.round(scale * 100) / 100,
    applied: { denoise: doDenoise, sharpenAmount: Math.round(sharpenAmount * 100) / 100 },
  };

  return { output: outBuf, stats };
}
