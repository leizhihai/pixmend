// pixmend 测试：指标计算 + 保真增强管线（造图验证，不依赖真实照片）
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { sharpnessScore, estimateNoise, ssim, psnr, lowPassGray } from "../dist/metrics.js";
import { enhance, analyze } from "../dist/enhance.js";

const W = 640, H = 480;
const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
<rect width="100%" height="100%" fill="#f8fafc"/>
<rect x="60" y="50" width="180" height="110" fill="#2563eb"/>
<circle cx="460" cy="110" r="64" fill="#dc2626"/>
<text x="60" y="250" font-size="40" font-weight="bold" font-family="Arial" fill="#111">PIXMEND 清晰度</text>
<text x="60" y="300" font-size="24" font-family="Arial" fill="#333">sharpness test 12345</text>
<rect x="60" y="340" width="520" height="5" fill="#111"/>
<path d="M60 400 L320 360 L580 440" stroke="#16a34a" stroke-width="5" fill="none"/>
</svg>`;

async function toGray(buf, w, h) {
  const raw = await sharp(buf).resize(w, h, { fit: "fill" }).greyscale().raw().toBuffer();
  return { data: new Uint8Array(raw), w, h };
}

test("sharpnessScore: 清晰图 > 模糊图", async () => {
  const clean = await sharp(Buffer.from(svg)).png().toBuffer();
  const blur = await sharp(clean).blur(2.5).toBuffer();
  const a = await toGray(clean, W, H);
  const b = await toGray(blur, W, H);
  assert.ok(sharpnessScore(a) > sharpnessScore(b) * 2, "清晰图 Laplacian 方差应明显更大");
});

test("sharpnessScore: 纯噪声图的分数被平滑压制（不虚高）", async () => {
  const noise = new Uint8Array(200 * 200);
  for (let i = 0; i < noise.length; i++) noise[i] = (Math.random() * 255) | 0;
  const g = { data: noise, w: 200, h: 200 };
  const sNoise = sharpnessScore(g);
  // 未平滑的原始 Laplacian 方差（作为对照）
  let s = 0, s2 = 0, c = 0;
  for (let y = 1; y < 200 - 1; y++)
    for (let x = 1; x < 200 - 1; x++) {
      const i = y * 200 + x;
      const lap = 4 * noise[i] - noise[i - 1] - noise[i + 1] - noise[i - 200] - noise[i + 200];
      s += lap; s2 += lap * lap; c++;
    }
  const raw = s2 / c - (s / c) ** 2;
  const flat = new Uint8Array(200 * 200).fill(128);
  assert.equal(sharpnessScore({ data: flat, w: 200, h: 200 }), 0);
  // 平滑后噪声得分应比未平滑低 10 倍以上（证明噪声不被误当清晰度）
  assert.ok(sNoise < raw / 10, `噪声不应虚高: smoothed=${sNoise} raw=${raw}`);
  assert.ok(sNoise < 5000, `噪声得分应被压制: ${sNoise}`);
});

test("estimateNoise: 干净图 < 噪声图", async () => {
  const clean = await sharp(Buffer.from(svg)).png().raw().toBuffer({ resolveWithObject: true });
  const noisy = Buffer.from(clean.data);
  for (let i = 0; i < noisy.length; i++) {
    noisy[i] = Math.max(0, Math.min(255, noisy[i] + (Math.random() - 0.5) * 70));
  }
  const gClean = await toGray(Buffer.from(svg), W, H);
  const gNoisy = await toGray(
    await sharp(noisy, { raw: { width: clean.info.width, height: clean.info.height, channels: clean.info.channels } }).jpeg({ quality: 90 }).toBuffer(),
    W, H,
  );
  assert.ok(estimateNoise(gClean) < 3, "干净图噪声估计应很小");
  assert.ok(estimateNoise(gNoisy) > 8, "噪声图噪声估计应明显");
});

test("ssim: 同图=1，不同图<1；尺寸不一致报错", async () => {
  const clean = await sharp(Buffer.from(svg)).png().toBuffer();
  const blur = await sharp(clean).blur(3).toBuffer();
  const a = await toGray(clean, W, H);
  const b = await toGray(blur, W, H);
  assert.ok(Math.abs(ssim(a, a) - 1) < 1e-6);
  assert.ok(ssim(a, b) < 0.99);
  assert.throws(() => ssim(a, { ...b, w: b.w - 1 }));
});

test("psnr: 同图=99，模糊图有限", async () => {
  const clean = await sharp(Buffer.from(svg)).png().toBuffer();
  const blur = await sharp(clean).blur(3).toBuffer();
  const a = await toGray(clean, W, H);
  const b = await toGray(blur, W, H);
  assert.equal(psnr(a, a), 99);
  assert.ok(psnr(a, b) < 60 && psnr(a, b) > 10);
});

test("lowPassGray: 平滑后保留宏观结构", async () => {
  const clean = await sharp(Buffer.from(svg)).png().toBuffer();
  const g = await toGray(clean, W, H);
  const lp = lowPassGray(g, 2);
  assert.equal(lp.w, W);
  // 平滑不改变整体均值太多
  const meanOf = (x) => x.data.reduce((s, v) => s + v, 0) / x.data.length;
  assert.ok(Math.abs(meanOf(g) - meanOf(lp)) < 3);
});

test("enhance: 模糊图 → 清晰度提升 + 高保真（SSIM≥0.95）+ 放大", async () => {
  const blurry = await sharp(Buffer.from(svg)).blur(2.2).jpeg({ quality: 55 }).toBuffer();
  const { output, stats } = await enhance(blurry, { maxScale: 2 });
  assert.ok(stats.sharpness.gain > 1.1, `清晰度应提升, gain=${stats.sharpness.gain}`);
  assert.ok(stats.fidelity.ssim >= 0.95, `SSIM 应高, got ${stats.fidelity.ssim}`);
  assert.equal(stats.upscaled, true);
  assert.equal(stats.output.width, W * 2);
  assert.equal(stats.output.height, H * 2);
  assert.ok(output.length > 0);
});

test("enhance: 已清晰图不过度锐化（SSIM 仍高）", async () => {
  const clean = await sharp(Buffer.from(svg)).png().toBuffer();
  const { stats } = await enhance(clean, { maxScale: 1 });
  assert.ok(stats.fidelity.ssim >= 0.97, `SSIM=${stats.fidelity.ssim}`);
  assert.ok(stats.applied.sharpenAmount < 1.0, "清晰图锐化力度应自动调小");
});

test("enhance: 噪声图自动降噪，保真度仍高（宏观结构不变）", async () => {
  const base = await sharp(Buffer.from(svg)).png().raw().toBuffer({ resolveWithObject: true });
  const noisy = Buffer.from(base.data);
  for (let i = 0; i < noisy.length; i++) {
    noisy[i] = Math.max(0, Math.min(255, noisy[i] + (Math.random() - 0.5) * 70));
  }
  const buf = await sharp(noisy, { raw: { width: base.info.width, height: base.info.height, channels: base.info.channels } }).jpeg({ quality: 85 }).toBuffer();
  const { stats } = await enhance(buf, { maxScale: 1 });
  assert.equal(stats.applied.denoise, true, "噪声图应触发自动降噪");
  assert.ok(stats.fidelity.ssim >= 0.9, `降噪后宏观 SSIM 应高, got ${stats.fidelity.ssim}`);
});

test("enhance: 小图 maxSide 限制（不超过 3200 最长边）", async () => {
  const big = await sharp(Buffer.from(svg)).resize(3000, 2250).png().toBuffer();
  const { stats } = await enhance(big, { maxScale: 3, maxSide: 3200 });
  assert.ok(Math.max(stats.output.width, stats.output.height) <= 3200, `got ${stats.output.width}x${stats.output.height}`);
});

test("enhance: png 进 png 出、webp 进 webp 出、jpeg 进 jpeg 出", async () => {
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  const webp = await sharp(Buffer.from(svg)).webp().toBuffer();
  const jpg = await sharp(Buffer.from(svg)).jpeg().toBuffer();
  assert.equal((await enhance(png)).stats.output.format, "png");
  assert.equal((await enhance(webp)).stats.output.format, "webp");
  assert.equal((await enhance(jpg)).stats.output.format, "jpeg");
});

test("enhance: 手写 sharpen=0 不锐化", async () => {
  const blurry = await sharp(Buffer.from(svg)).blur(2).jpeg().toBuffer();
  const { stats } = await enhance(blurry, { maxScale: 1, sharpen: 0 });
  assert.equal(stats.applied.sharpenAmount, 0);
});

test("analyze: 返回尺寸/清晰度/噪声", async () => {
  const blurry = await sharp(Buffer.from(svg)).blur(2).jpeg().toBuffer();
  const a = await analyze(blurry);
  assert.equal(a.width, W);
  assert.equal(a.height, H);
  assert.ok(a.sharpness > 0);
  assert.ok(a.noise >= 0);
});
