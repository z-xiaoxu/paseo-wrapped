import { Platform } from "react-native";
import type { WrappedMetric, WrappedStatsOutput } from "../shared/stats";
import { heatmapLayout } from "./charts";
import { type BentoPalette, getProviderColor, orderProviders } from "./theme";

// Minimal DOM declarations without adding "DOM" to tsconfig.json.
interface CanvasCtx2D {
  fillStyle: string;
  strokeStyle: string;
  lineWidth: number;
  font: string;
  textAlign: "left" | "right" | "center";
  textBaseline: "top" | "middle" | "alphabetic";
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): void;
  closePath(): void;
  fill(): void;
  stroke(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  measureText(text: string): { width: number };
}

interface HtmlCanvasEl {
  width: number;
  height: number;
  getContext(id: "2d"): CanvasCtx2D | null;
  toDataURL(type: string): string;
}

interface HtmlAnchorEl {
  href: string;
  download: string;
  click(): void;
}

declare const document: {
  createElement(tag: "canvas"): HtmlCanvasEl;
  createElement(tag: "a"): HtmlAnchorEl;
};

function roundRectPath(ctx: CanvasCtx2D, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawRoundedCard(
  ctx: CanvasCtx2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  bg: string,
  border?: string,
) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = bg;
  ctx.fill();
  if (border && border !== "transparent") {
    ctx.strokeStyle = border;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

export interface ExportPosterLabels {
  brandTitle: string;
  periodLabel: string;
  scopeBadge: string;
  mainModelKicker: string;
  mainModelSub: string;
  concurrentLabel: string;
  hoursLabel: string;
  busiestLabel: string;
  busiestValue: string;
  promptsLabel: string;
  threadLabel: string;
  activeDaysLabel: string;
  filename: string;
}

export function exportWrappedPosterPng(
  data: WrappedStatsOutput,
  metric: WrappedMetric,
  palette: BentoPalette,
  labels: ExportPosterLabels,
): boolean {
  if (Platform.OS !== "web") {
    return false;
  }

  const W = 2400;
  const H = 1350;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

  const fontSans = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Inter", "PingFang SC", sans-serif';

  // Canvas background
  ctx.fillStyle = palette.canvasBg;
  ctx.fillRect(0, 0, W, H);

  const pad = 64;
  const gap = 24;

  // Header
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = palette.headerFg;
  ctx.font = `800 58px ${fontSans}`;
  ctx.fillText(labels.brandTitle, pad, pad + 48);

  const brandW = ctx.measureText(labels.brandTitle).width;
  ctx.fillStyle = palette.headerMuted;
  ctx.font = `600 24px ${fontSans}`;
  ctx.fillText(labels.scopeBadge, pad + brandW + 24, pad + 44);

  ctx.textAlign = "right";
  ctx.fillStyle = palette.headerMuted;
  ctx.font = `600 38px ${fontSans}`;
  ctx.fillText(labels.periodLabel, W - pad, pad + 46);

  const topY = pad + 82;
  const gridH = H - topY - pad;
  const totalW = W - pad * 2;
  const leftW = Math.round((totalW - gap) * 0.475);
  const rightW = totalW - gap - leftW;
  const rightX = pad + leftW + gap;

  // 1. Left Hero Card
  drawRoundedCard(ctx, pad, topY, leftW, gridH, 40, palette.heroBg, palette.cardBorder);
  const hx = pad + 48;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillStyle = palette.heroMuted;
  ctx.font = `500 30px ${fontSans}`;
  ctx.fillText(labels.mainModelKicker, hx, topY + 46);

  // 4-point sparkle
  const sx = hx + 28;
  const sy = topY + 132;
  ctx.fillStyle = palette.heroAccent;
  ctx.beginPath();
  ctx.moveTo(sx, sy - 26);
  ctx.quadraticCurveTo(sx + 6, sy - 6, sx + 26, sy);
  ctx.quadraticCurveTo(sx + 6, sy + 6, sx, sy + 26);
  ctx.quadraticCurveTo(sx - 6, sy + 6, sx - 26, sy);
  ctx.quadraticCurveTo(sx - 6, sy - 6, sx, sy - 26);
  ctx.closePath();
  ctx.fill();

  const mm = data.mainModel[metric];
  ctx.fillStyle = palette.heroAccent;
  ctx.font = `800 76px ${fontSans}`;
  ctx.fillText(mm.name, hx + 68, topY + 92, leftW - 140);

  ctx.fillStyle = palette.heroFg;
  ctx.font = `600 34px ${fontSans}`;
  ctx.fillText(labels.mainModelSub, hx, topY + 188);

  // Legend
  const activeProvs = orderProviders(data.providers[metric]);
  let lx = hx;
  const ly = topY + 264;
  ctx.font = `600 26px ${fontSans}`;
  for (const p of activeProvs) {
    drawRoundedCard(ctx, lx, ly + 4, 20, 20, 5, getProviderColor(p));
    ctx.fillStyle = palette.heroFg;
    ctx.fillText(p, lx + 30, ly);
    lx += ctx.measureText(p).width + 64;
  }

  // Stacked bars
  const chartX = hx;
  const chartY = topY + 328;
  const chartW = leftW - 96;
  const chartH = gridH - 328 - 84;
  const bCount = Math.max(data.buckets.length, 1);
  const colGap = 16;
  const colW = (chartW - colGap * (bCount - 1)) / bCount;

  data.buckets.forEach((b, idx) => {
    const cx = chartX + idx * (colW + colGap);
    const counts = b[metric];
    const entries = orderProviders(counts);
    const total = entries.reduce((a, p) => a + (counts[p] ?? 0), 0);

    if (total > 0) {
      const segGap = 6;
      const availH = chartH - segGap * Math.max(0, entries.length - 1);
      let curBottom = chartY + chartH;
      for (const p of entries) {
        const segH = Math.max(8, (counts[p] / total) * availH);
        drawRoundedCard(ctx, cx, curBottom - segH, colW, segH, 14, getProviderColor(p));
        curBottom -= segH + segGap;
      }
    }

    ctx.textAlign = "center";
    ctx.fillStyle = palette.heroMuted;
    ctx.font = `500 24px ${fontSans}`;
    ctx.fillText(b.label, cx + colW / 2, chartY + chartH + 18, colW + 8);
  });

  // Right 4 rows
  const rowH = (gridH - gap * 3) / 4;
  const r1y = topY;
  const r2y = topY + (rowH + gap);
  const r3y = topY + (rowH + gap) * 2;
  const r4y = topY + (rowH + gap) * 3;

  const r1LeftW = Math.round((rightW - gap) * 0.56);
  const r1RightW = rightW - gap - r1LeftW;

  // 2. Concurrent
  drawRoundedCard(ctx, rightX, r1y, r1LeftW, rowH, 40, palette.blueBg, palette.cardBorder);
  ctx.textAlign = "left";
  ctx.fillStyle = palette.blueFg;
  ctx.font = `800 112px ${fontSans}`;
  ctx.fillText(String(data.peakConcurrent.count), rightX + 44, r1y + 34);
  ctx.fillStyle = palette.blueMuted;
  ctx.font = `500 30px ${fontSans}`;
  ctx.fillText(labels.concurrentLabel, rightX + 44, r1y + 168);

  // 3. Peak Day Hours
  const peakHrsText =
    data.peakDayHours.hours >= 10
      ? String(Math.round(data.peakDayHours.hours))
      : String(data.peakDayHours.hours);
  drawRoundedCard(
    ctx,
    rightX + r1LeftW + gap,
    r1y,
    r1RightW,
    rowH,
    40,
    palette.pinkBg,
    palette.cardBorder,
  );
  ctx.fillStyle = palette.pinkFg;
  ctx.font = `800 112px ${fontSans}`;
  ctx.fillText(peakHrsText, rightX + r1LeftW + gap + 44, r1y + 34);
  ctx.fillStyle = palette.pinkMuted;
  ctx.font = `500 30px ${fontSans}`;
  ctx.fillText(labels.hoursLabel, rightX + r1LeftW + gap + 44, r1y + 168, r1RightW - 60);

  // 4. Busiest Hour
  drawRoundedCard(ctx, rightX, r2y, rightW, rowH, 40, palette.limeBg, palette.cardBorder);
  ctx.fillStyle = palette.limeFg;
  ctx.font = `800 112px ${fontSans}`;
  ctx.fillText(labels.busiestValue, rightX + 44, r2y + 34);
  ctx.fillStyle = palette.limeMuted;
  ctx.font = `500 30px ${fontSans}`;
  ctx.fillText(labels.busiestLabel, rightX + 44, r2y + 168);

  // 24h Bars (locked to prompts)
  const hourly = data.hourlyPrompts;
  const bh = data.busiestHour;
  const maxHr = Math.max(...hourly, 0.01);
  const hbW = 540;
  const hbH = rowH - 84;
  const hbX = rightX + rightW - hbW - 44;
  const hbY = r2y + 42;
  const barGap = 8;
  const barW = (hbW - barGap * 23) / 24;
  hourly.forEach((val, h) => {
    const empty = val <= 0;
    const hPx = empty ? 8 : Math.max(16, Math.round((val / maxHr) * hbH));
    const color = !empty && h === bh ? palette.hourBarPeakBg : palette.hourBarBg;
    drawRoundedCard(ctx, hbX + h * (barW + barGap), hbY + hbH - hPx, barW, hPx, barW / 2, color);
  });

  // 5 & 6. Prompts + Longest Thread
  const r3LeftW = Math.round((rightW - gap) * 0.53);
  const r3RightW = rightW - gap - r3LeftW;

  drawRoundedCard(ctx, rightX, r3y, r3LeftW, rowH, 40, palette.redBg, palette.cardBorder);
  ctx.fillStyle = palette.redFg;
  ctx.font = `800 112px ${fontSans}`;
  ctx.fillText(data.totalPrompts.toLocaleString(), rightX + 44, r3y + 34, r3LeftW - 72);
  ctx.fillStyle = palette.redMuted;
  ctx.font = `500 30px ${fontSans}`;
  ctx.fillText(labels.promptsLabel, rightX + 44, r3y + 168);

  drawRoundedCard(
    ctx,
    rightX + r3LeftW + gap,
    r3y,
    r3RightW,
    rowH,
    40,
    palette.mintBg,
    palette.cardBorder,
  );
  ctx.fillStyle = palette.mintFg;
  ctx.font = `800 112px ${fontSans}`;
  ctx.fillText(data.longestThread.prompts.toLocaleString(), rightX + r3LeftW + gap + 44, r3y + 34);
  ctx.fillStyle = palette.mintMuted;
  ctx.font = `500 30px ${fontSans}`;
  ctx.fillText(labels.threadLabel, rightX + r3LeftW + gap + 44, r3y + 168, r3RightW - 60);

  // 7. Active Days + Heatmap
  drawRoundedCard(ctx, rightX, r4y, rightW, rowH, 40, palette.creamBg, palette.cardBorder);
  ctx.fillStyle = palette.creamFg;
  ctx.font = `800 112px ${fontSans}`;
  ctx.fillText(String(data.activeDays), rightX + 44, r4y + 34);
  ctx.fillStyle = palette.creamMuted;
  ctx.font = `500 30px ${fontSans}`;
  ctx.fillText(labels.activeDaysLabel, rightX + 44, r4y + 168);

  const { rows, offset } = heatmapLayout(data.heatmap);
  const cols = Math.ceil((data.heatmap.length + offset) / rows);
  const scale = Math.min(rows === 1 ? 2 : 1, (rightW * 0.5) / (Math.max(1, cols) * 29));
  const cellSz = 22 * scale;
  const cellGap = 7 * scale;
  const hmW = cols * cellSz + Math.max(0, cols - 1) * cellGap;
  const hmH = rows * cellSz + (rows - 1) * cellGap;
  const hmX = rightX + rightW - hmW - 44;
  const hmY = r4y + (rowH - hmH) / 2;
  const maxHm = Math.max(...data.heatmap.map((c) => c.prompts), 0.01);

  data.heatmap.forEach((cell, i) => {
    const col = Math.floor((i + offset) / rows);
    const row = (i + offset) % rows;
    const val = cell.prompts;
    let lv = 0;
    if (val > 0) {
      const r = val / maxHm;
      lv = r > 0.75 ? 4 : r > 0.45 ? 3 : r > 0.2 ? 2 : 1;
    }
    drawRoundedCard(
      ctx,
      hmX + col * (cellSz + cellGap),
      hmY + row * (cellSz + cellGap),
      cellSz,
      cellSz,
      6,
      palette.heatmapLevels[lv],
    );
  });

  // Trigger download
  const url = canvas.toDataURL("image/png");
  const a = document.createElement("a");
  a.href = url;
  a.download = labels.filename;
  a.click();
  return true;
}
