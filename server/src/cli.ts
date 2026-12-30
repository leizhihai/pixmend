#!/usr/bin/env node
/**
 * pixmend CLI —— 本地图片保真增强
 *
 *   pixmend <图片>                 增强（自动选参数），输出 原名-enhanced.jpg
 *   pixmend <图片> -o out.jpg     指定输出
 *   pixmend <图片> --dry          只分析不输出
 *   pixmend <图片> --max-scale 3   允许放大到 3 倍
 *   pixmend <图片> --sharpen 1.5   手动锐化强度（0-3）
 *   pixmend <图片> --denoise off   关降噪
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { enhance, analyze } from "./enhance.js";

const HELP = `pixmend — 图片保真增强（不改变画面内容）

用法:
  pixmend <图片> [选项]
  pixmend <图片> -o out.jpg

选项:
  -o, --out <文件>      输出路径（默认: 原名-enhanced.jpg）
  --max-scale <n>       最大放大倍数 1-3（默认 2）
  --max-side <px>       输出最长边上限（默认 3200）
  --sharpen <0-3|auto>  锐化强度（默认 auto 自适应）
  --denoise auto|off    降噪（默认 auto）
  --dry                 只诊断，不输出文件
  --json                JSON 输出
  -h, --help

原理: 轻度降噪 → Lanczos 放大 → 反锐化掩模 USM（纯光学增强，不生成/不改内容）
指标: 清晰度增益、保真度 SSIM/PSNR（宏观结构对比，越高越说明内容没变）

退出码: 0=成功 1=处理失败 2=用法错误`;

interface Args {
  input?: string;
  out?: string;
  maxScale: number;
  maxSide: number;
  sharpen: number | "auto";
  denoise: "auto" | "off";
  dry: boolean;
  json: boolean;
  help: boolean;
}

function parse(argv: string[]): Args {
  const a: Args = { maxScale: 2, maxSide: 3200, sharpen: "auto", denoise: "auto", dry: false, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "-o" || x === "--out") a.out = argv[++i];
    else if (x === "--max-scale") a.maxScale = Math.max(1, Math.min(3, Number(argv[++i]) || 2));
    else if (x === "--max-side") a.maxSide = Math.max(256, Number(argv[++i]) || 3200);
    else if (x === "--sharpen") {
      const v = argv[++i];
      a.sharpen = v === "auto" ? "auto" : Math.max(0, Math.min(3, Number(v) || 0));
    }
    else if (x === "--denoise") a.denoise = argv[++i] === "off" ? "off" : "auto";
    else if (x === "--dry") a.dry = true;
    else if (x === "--json") a.json = true;
    else if (x === "-h" || x === "--help") a.help = true;
    else if (x.startsWith("--")) { console.error(`未知参数: ${x}`); process.exit(2); }
    else if (!a.input) a.input = x;
  }
  return a;
}

async function main() {
  const args = parse(process.argv.slice(2));
  if (args.help || !args.input) {
    console.log(HELP);
    process.exit(args.help ? 0 : 2);
  }
  if (!fs.existsSync(args.input)) {
    console.error(`文件不存在: ${args.input}`);
    process.exit(2);
  }
  const buf = fs.readFileSync(args.input);
  try {
    if (args.dry) {
      const a = await analyze(buf);
      const out = {
        文件: args.input,
        尺寸: `${a.width}×${a.height}`,
        格式: a.format,
        清晰度: Math.round(a.sharpness * 10) / 10,
        噪声估计: Math.round(a.noise * 10) / 10,
        判断: a.sharpness < 50 ? "明显模糊，建议增强" : a.sharpness < 300 ? "偏软，可轻度增强" : "已较清晰",
      };
      console.log(JSON.stringify(out, null, 2));
      process.exit(0);
    }
    const { output, stats } = await enhance(buf, {
      maxScale: args.maxScale,
      maxSide: args.maxSide,
      sharpen: args.sharpen,
      denoise: args.denoise,
    });
    const outPath = args.out ?? args.input.replace(/(\.[^.\\/]+)?$/, "") + "-enhanced.jpg";
    fs.writeFileSync(outPath, output);
    if (args.json) {
      console.log(JSON.stringify({ output: outPath, stats }, null, 2));
    } else {
      console.log(`✓ ${args.input} → ${outPath}`);
      console.log(`  尺寸: ${stats.input.width}×${stats.input.height} → ${stats.output.width}×${stats.output.height}（${stats.scale}x）`);
      console.log(`  清晰度: ${stats.sharpness.before} → ${stats.sharpness.after}（增益 ${stats.sharpness.gain}x）`);
      console.log(`  保真度: SSIM ${stats.fidelity.ssim} / PSNR ${stats.fidelity.psnr}dB（越接近 1 越说明内容没变）`);
      console.log(`  处理: 降噪=${stats.applied.denoise ? "是" : "否"} · 锐化=${stats.applied.sharpenAmount}`);
    }
    process.exit(0);
  } catch (e) {
    console.error(`处理失败: ${(e as Error).message}`);
    process.exit(1);
  }
}

main();
