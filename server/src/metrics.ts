/** 图像质量指标：清晰度（Laplacian 方差）、噪声估计（Immerkaer）、SSIM、PSNR */

export interface Gray {
  data: Uint8Array;
  w: number;
  h: number;
}

/** 清晰度评分：灰度图 3x3 Laplacian 响应的方差（越大越清晰）。
 *  先做 3x3 二项式平滑抑制像素级噪声（噪声会被 Laplacian 误判成边缘），
 *  度量的是「感知清晰度」而非噪声量。 */
export function sharpnessScore(g: Gray): number {
  const { data, w, h } = g;
  if (w < 3 || h < 3) return 0;
  // 3x3 二项式平滑 [1 2 1] ⊗ [1 2 1] / 16（原地不入库，避免改原数据）
  const sm = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1), y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1), x1 = Math.min(w - 1, x + 1);
      sm[y * w + x] =
        (data[y0 * w + x0] + 2 * data[y0 * w + x] + data[y0 * w + x1] +
          2 * data[y * w + x0] + 4 * data[y * w + x] + 2 * data[y * w + x1] +
          data[y1 * w + x0] + 2 * data[y1 * w + x] + data[y1 * w + x1]) >> 4;
    }
  }
  let sum = 0;
  let sum2 = 0;
  const n = (w - 2) * (h - 2);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      const lap = 4 * sm[i] - sm[i - 1] - sm[i + 1] - sm[i - w] - sm[i + w];
      sum += lap;
      sum2 += lap * lap;
    }
  }
  const mean = sum / n;
  return sum2 / n - mean * mean;
}

/** 噪声标准差估计（Immerkaer 1996 快速算法，灰度 0..255） */
export function estimateNoise(g: Gray): number {
  const { data, w, h } = g;
  if (w < 3 || h < 3) return 0;
  let sum = 0;
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      const r =
        data[i - w - 1] - 2 * data[i - w] + data[i - w + 1] -
        2 * data[i - 1] + 4 * data[i] - 2 * data[i + 1] +
        data[i + w - 1] - 2 * data[i + w] + data[i + w + 1];
      sum += Math.abs(r);
    }
  }
  return Math.sqrt(Math.PI / 2) * (sum / (6 * (w - 2) * (h - 2)));
}

/** 低通：对灰度图做 sigma 高斯模糊（用于「宏观结构」比较，忽略像素级噪声） */
export function lowPassGray(g: Gray, sigma: number): Gray {
  const n = g.w * g.h;
  const f = new Float64Array(n);
  for (let i = 0; i < n; i++) f[i] = g.data[i];
  const b = gaussianBlur(f, g.w, g.h, sigma);
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = Math.max(0, Math.min(255, Math.round(b[i])));
  return { data: out, w: g.w, h: g.h };
}

/** 一维高斯核 */
function gaussKernel(sigma: number, radius: number): number[] {
  const k: number[] = [];
  let s = 0;
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    k.push(v);
    s += v;
  }
  return k.map((v) => v / s);
}

/** 可分离高斯模糊（边界按有效区域：只对 core 区域计算，SSIM 用全图 valid 窗口） */
function gaussianBlur(src: Float64Array, w: number, h: number, sigma: number): Float64Array {
  const radius = Math.max(1, Math.ceil(3 * sigma));
  const k = gaussKernel(sigma, radius);
  const tmp = new Float64Array(w * h);
  const out = new Float64Array(w * h);
  // 水平
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let t = -radius; t <= radius; t++) {
        const xx = Math.min(w - 1, Math.max(0, x + t));
        s += src[row + xx] * k[t + radius];
      }
      tmp[row + x] = s;
    }
  }
  // 垂直
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let t = -radius; t <= radius; t++) {
        const yy = Math.min(h - 1, Math.max(0, y + t));
        s += tmp[yy * w + x] * k[t + radius];
      }
      out[y * w + x] = s;
    }
  }
  return out;
}

/**
 * SSIM（Wang et al. 2004 标准实现）：灰度、8bit、高斯窗 11x11 σ=1.5、K1=0.01、K2=0.03、L=255。
 * 两张图必须同尺寸。
 */
export function ssim(a: Gray, b: Gray): number {
  if (a.w !== b.w || a.h !== b.h) throw new Error("ssim: 尺寸不一致");
  const { w, h } = a;
  const n = w * h;
  const A = new Float64Array(n);
  const B = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    A[i] = a.data[i];
    B[i] = b.data[i];
  }
  const sigma = 1.5;
  const C1 = (0.01 * 255) ** 2;
  const C2 = (0.03 * 255) ** 2;

  const muA = gaussianBlur(A, w, h, sigma);
  const muB = gaussianBlur(B, w, h, sigma);
  const AA = new Float64Array(n);
  const BB = new Float64Array(n);
  const AB = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    AA[i] = A[i] * A[i];
    BB[i] = B[i] * B[i];
    AB[i] = A[i] * B[i];
  }
  const muAA = gaussianBlur(AA, w, h, sigma);
  const muBB = gaussianBlur(BB, w, h, sigma);
  const muAB = gaussianBlur(AB, w, h, sigma);

  let total = 0;
  for (let i = 0; i < n; i++) {
    const sA2 = Math.max(0, muAA[i] - muA[i] * muA[i]);
    const sB2 = Math.max(0, muBB[i] - muB[i] * muB[i]);
    const sAB = muAB[i] - muA[i] * muB[i];
    total += ((2 * muA[i] * muB[i] + C1) * (2 * sAB + C2)) / ((muA[i] ** 2 + muB[i] ** 2 + C1) * (sA2 + sB2 + C2));
  }
  return total / n;
}

/** PSNR（dB），同尺寸灰度图 */
export function psnr(a: Gray, b: Gray): number {
  if (a.w !== b.w || a.h !== b.h) throw new Error("psnr: 尺寸不一致");
  const n = a.w * a.h;
  let se = 0;
  for (let i = 0; i < n; i++) {
    const d = a.data[i] - b.data[i];
    se += d * d;
  }
  const mse = se / n;
  if (mse === 0) return 99;
  return 10 * Math.log10((255 * 255) / mse);
}
