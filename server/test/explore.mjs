// 探索性测试：造一张"低画质模糊图"，增强后看清晰度/保真度
import sharp from "sharp";
import { enhance, analyze } from "../dist/enhance.js";

const W = 800, H = 600;
// 画一张有文字感/边缘的图：白底 + 黑色几何 + 彩色块
const svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">
<rect width="100%" height="100%" fill="#f5f5f5"/>
<rect x="80" y="60" width="240" height="140" fill="#2563eb"/>
<circle cx="560" cy="150" r="80" fill="#dc2626"/>
<text x="80" y="300" font-size="44" font-family="Arial" font-weight="bold" fill="#111">PIXMEND 清晰度</text>
<text x="80" y="360" font-size="28" font-family="Arial" fill="#333">图片增强测试 sharpness</text>
<rect x="80" y="420" width="640" height="6" fill="#111"/>
<rect x="80" y="450" width="320" height="6" fill="#111"/>
<path d="M80 500 L400 460 L720 540" stroke="#16a34a" stroke-width="6" fill="none"/>
</svg>`;
const base = await sharp(Buffer.from(svg)).png().toBuffer();
// 模糊 + JPEG 低质量压缩，模拟"低画质"
const blurry = await sharp(base).blur(2.2).jpeg({ quality: 55 }).toBuffer();
await sharp(blurry).toFile("test/out-blurry.jpg");

const a = await analyze(blurry);
console.log(`模糊图 ${a.width}x${a.height} 清晰度=${a.sharpness.toFixed(1)} 噪声=${a.noise.toFixed(1)}`);

const { output, stats } = await enhance(blurry, { maxScale: 2 });
await sharp(output).toFile("test/out-enhanced.jpg");
console.log("STATS:", JSON.stringify(stats, null, 2));

// 清晰原图基线
const clean = await analyze(base);
const cleanStats = await enhance(base, { maxScale: 2 });
console.log(`\n清晰原图基线: 清晰度=${clean.sharpness.toFixed(1)} → 增强后=${cleanStats.stats.sharpness.after}, gain=${cleanStats.stats.sharpness.gain} SSIM=${cleanStats.stats.fidelity.ssim}`);

// 断言（探索阶段只打印）
console.log("\n--- 期望 ---");
console.log("模糊图: gain > 1.2 且 SSIM > 0.90 ?", stats.sharpness.gain > 1.2, stats.fidelity.ssim > 0.9);
console.log("清晰图: 不应过度锐化 (gain 温和 < 1.5) 且 SSIM > 0.95 ?", cleanStats.stats.sharpness.gain < 1.5, cleanStats.stats.fidelity.ssim > 0.95);
