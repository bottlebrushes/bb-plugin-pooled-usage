import type { SidebarProviderId } from "./preferences.ts";

/** Provider brand-mark geometry lifted from get-bb/bb (MIT). */
export interface ProviderMarkPath {
  d: string;
  fillOpacity?: number;
}

export interface ProviderMark {
  title: string;
  viewBox: string;
  fillRule?: "evenodd";
  path?: string;
  paths?: readonly ProviderMarkPath[];
}

const PROVIDER_MARKS: Readonly<Record<SidebarProviderId, ProviderMark>> = {
  codex: {
    title: "OpenAI",
    viewBox: "0 0 24 24",
    fillRule: "evenodd",
    path: "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.8956zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z",
  },
  claudeCode: {
    title: "Claude",
    viewBox: "0 0 149 149",
    path: "M29.05 98.54L58.19 82.19L58.68 80.77L58.19 79.98H56.77L51.9 79.68L35.25 79.23L20.81 78.63L6.82 77.88L3.3 77.13L0 72.78L0.340004 70.61L3.3 68.62L7.54 68.99L16.91 69.63L30.97 70.6L41.17 71.2L56.28 72.77H58.68L59.02 71.8L58.2 71.2L57.56 70.6L43.01 60.74L27.26 50.32L19.01 44.32L14.55 41.28L12.3 38.43L11.33 32.21L15.38 27.75L20.82 28.12L22.21 28.49L27.72 32.73L39.49 41.84L54.86 53.16L57.11 55.03L58.01 54.39L58.12 53.94L57.11 52.25L48.75 37.14L39.83 21.77L35.86 15.4L34.81 11.58C34.44 10.01 34.17 8.69 34.17 7.08L38.78 0.820007L41.33 0L47.48 0.820007L50.07 3.07001L53.89 11.81L60.08 25.57L69.68 44.28L72.49 49.83L73.99 54.97L74.55 56.54H75.52V55.64L76.31 45.1L77.77 32.16L79.19 15.51L79.68 10.82L82 5.2L86.61 2.16L90.21 3.88L93.17 8.12L92.76 10.86L91 22.3L87.55 40.22L85.3 52.22H86.61L88.11 50.72L94.18 42.66L104.38 29.91L108.88 24.85L114.13 19.26L117.5 16.6H123.87L128.56 23.57L126.46 30.77L119.9 39.09L114.46 46.14L106.66 56.64L101.79 65.04L102.24 65.71L103.4 65.6L121.02 61.85L130.54 60.13L141.9 58.18L147.04 60.58L147.6 63.02L145.58 68.01L133.43 71.01L119.18 73.86L97.96 78.88L97.7 79.07L98 79.44L107.56 80.34L111.65 80.56H121.66L140.3 81.95L145.17 85.17L148.09 89.11L147.6 92.11L140.1 95.93L129.98 93.53L106.36 87.91L98.26 85.89H97.14V86.56L103.89 93.16L116.26 104.33L131.75 118.73L132.54 122.29L130.55 125.1L128.45 124.8L114.84 114.56L109.59 109.95L97.7 99.94H96.91V100.99L99.65 105L114.12 126.75L114.87 133.42L113.82 135.59L110.07 136.9L105.95 136.15L97.48 124.26L88.74 110.87L81.69 98.87L80.83 99.36L76.67 144.17L74.72 146.46L70.22 148.18L66.47 145.33L64.48 140.72L66.47 131.61L68.87 119.72L70.82 110.27L72.58 98.53L73.63 94.63L73.56 94.37L72.7 94.48L63.85 106.63L50.39 124.82L39.74 136.22L37.19 137.23L32.77 134.94L33.18 130.85L35.65 127.21L50.39 108.46L59.28 96.84L65.02 90.13L64.98 89.16H64.64L25.49 114.58L18.52 115.48L15.52 112.67L15.89 108.06L17.31 106.56L29.08 98.46L29.04 98.5L29.05 98.54Z",
  },
  grok: {
    title: "Grok Build",
    viewBox: "0.36 0.5 33.33 32",
    path: "M13.2371 21.0407L24.3186 12.8506C24.8619 12.4491 25.6384 12.6057 25.8973 13.2294C27.2597 16.5185 26.651 20.4712 23.9403 23.1851C21.2297 25.8989 17.4581 26.4941 14.0108 25.1386L10.2449 26.8843C15.6463 30.5806 22.2053 29.6665 26.304 25.5601C29.5551 22.3051 30.562 17.8683 29.6205 13.8673L29.629 13.8758C28.2637 7.99809 29.9647 5.64871 33.449 0.844576C33.5314 0.730667 33.6139 0.616757 33.6964 0.5L29.1113 5.09055V5.07631L13.2343 21.0436 M10.9503 23.0313C7.07343 19.3235 7.74185 13.5853 11.0498 10.2763C13.4959 7.82722 17.5036 6.82767 21.0021 8.2971L24.7595 6.55998C24.0826 6.07017 23.215 5.54334 22.2195 5.17313C17.7198 3.31926 12.3326 4.24192 8.67479 7.90126C5.15635 11.4239 4.0499 16.8403 5.94992 21.4622C7.36924 24.9165 5.04257 27.3598 2.69884 29.826C1.86829 30.7002 1.0349 31.5745 0.36364 32.5L10.9474 23.0341",
  },
  openCode: {
    title: "OpenCode",
    viewBox: "-72 -42 384 384",
    paths: [
      { d: "M180 240H60V120H180V240Z", fillOpacity: 0.45 },
      { d: "M180 60H60V240H180V60ZM240 300H0V0H240V300Z" },
    ],
  },
  antigravity: {
    title: "Gemini",
    viewBox: "0 0 24 24",
    path: "M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81",
  },
};

export function providerMark(providerId: SidebarProviderId): ProviderMark {
  return PROVIDER_MARKS[providerId];
}

/**
 * Measured cumulative vertical area lookup tables for marks whose silhouette
 * is far from rectangular. Linear height clipping removes much less visible
 * area than the reported usage near the tips: a 20% height cut removes only
 * 2.7% of the Gemini star, and a 15% cut removes only 7.7% of the Claude
 * starburst. Each table maps drained area fraction (0..1 in 100 steps) to the
 * bounding-box vertical cut position (0..1) so visual drainage matches usage.
 */
const ANTIGRAVITY_AREA_CUT_Y = [
  0, 0.1479, 0.1854, 0.2104, 0.2313, 0.2479, 0.2625, 0.2771, 0.2896, 0.3,
  0.3104, 0.3187, 0.3292, 0.3375, 0.3458, 0.3521, 0.3604, 0.3667, 0.3729, 0.3792,
  0.3854, 0.3917, 0.3958, 0.4021, 0.4063, 0.4125, 0.4167, 0.4208, 0.4271, 0.4313,
  0.4354, 0.4396, 0.4437, 0.4479, 0.45, 0.4542, 0.4583, 0.4625, 0.4646, 0.4688,
  0.4708, 0.475, 0.4771, 0.4813, 0.4833, 0.4875, 0.4896, 0.4917, 0.4938, 0.4979,
  0.5, 0.5021, 0.5042, 0.5062, 0.5083, 0.5125, 0.5146, 0.5167, 0.5208, 0.5229,
  0.5271, 0.5292, 0.5333, 0.5375, 0.5396, 0.5437, 0.5479, 0.5521, 0.5542, 0.5583,
  0.5625, 0.5667, 0.5729, 0.5771, 0.5813, 0.5854, 0.5917, 0.5958, 0.6021, 0.6062,
  0.6125, 0.6188, 0.625, 0.6312, 0.6375, 0.6458, 0.6521, 0.6604, 0.6687, 0.6792,
  0.6875, 0.6979, 0.7083, 0.7208, 0.7354, 0.75, 0.7667, 0.7875, 0.8146, 0.85, 1,
] as const;

const CLAUDE_AREA_CUT_Y = [
  0, 0.0387, 0.0591, 0.0778, 0.0961, 0.1139, 0.1283, 0.1416, 0.1542, 0.1663,
  0.1781, 0.1896, 0.1995, 0.2088, 0.2177, 0.2264, 0.2349, 0.2432, 0.2514, 0.2594,
  0.2674, 0.2753, 0.2832, 0.2911, 0.299, 0.307, 0.3149, 0.3229, 0.3309, 0.339,
  0.3471, 0.3551, 0.3633, 0.3715, 0.3798, 0.3883, 0.397, 0.405, 0.4123, 0.4193,
  0.426, 0.4325, 0.4389, 0.4451, 0.4513, 0.4577, 0.4642, 0.4704, 0.4761, 0.4814,
  0.4864, 0.4913, 0.4961, 0.5011, 0.5062, 0.5115, 0.5171, 0.5228, 0.5292, 0.5381,
  0.5483, 0.5558, 0.5627, 0.5694, 0.5759, 0.5822, 0.5886, 0.595, 0.6015, 0.6081,
  0.615, 0.622, 0.6293, 0.6371, 0.6455, 0.6544, 0.6629, 0.6713, 0.6798, 0.6883,
  0.6968, 0.7054, 0.7139, 0.7225, 0.7311, 0.7399, 0.7489, 0.7582, 0.7679, 0.7784,
  0.7904, 0.8025, 0.8148, 0.8276, 0.8413, 0.8565, 0.8723, 0.8889, 0.9071, 0.9383, 1,
] as const;

const AREA_CUT_Y: Partial<Record<SidebarProviderId, readonly number[]>> = {
  antigravity: ANTIGRAVITY_AREA_CUT_Y,
  claudeCode: CLAUDE_AREA_CUT_Y,
};

export function calculateDrainClipY(
  providerId: SidebarProviderId,
  usedPercent: number | null,
): { clipY: number; clipHeight: number } {
  if (usedPercent === null || usedPercent <= 0) {
    return { clipY: 0, clipHeight: 1 };
  }
  if (usedPercent >= 100) {
    return { clipY: 1, clipHeight: 0 };
  }

  const usedFraction = usedPercent / 100;

  const areaCutY = AREA_CUT_Y[providerId];
  if (areaCutY !== undefined) {
    const index = usedFraction * 100;
    const lower = Math.floor(index);
    const upper = Math.ceil(index);
    const t = index - lower;
    const yLower = areaCutY[lower]!;
    const yUpper = areaCutY[upper]!;
    const clipY = yLower + t * (yUpper - yLower);
    return { clipY, clipHeight: 1 - clipY };
  }

  const clipY = usedFraction;
  return { clipY, clipHeight: 1 - clipY };
}

let nextDrainId = 0;
const SVG_NS = "http://www.w3.org/2000/svg";
export function createDrainableMark(
  providerId: SidebarProviderId,
  fiveHourPercent: number | null,
  weeklyPercent: number | null,
  options: {
    size?: number;
    strokeWidth?: number;
  } = {},
): SVGSVGElement {
  // Only show the circular ring if there is an active 5-hour limit!
  const hasFiveHour = fiveHourPercent !== null && fiveHourPercent > 0;
  // Size of the coordinate viewport: 28x28
  const viewBoxSize = 28;
  const strokeWidth = options.strokeWidth ?? 1.5;
  const center = viewBoxSize / 2; // 14
  // Every provider icon uses the same 20-unit size, leaving a visible gap inside the ring.
  const iconSize = 20;
  const iconOffset = (viewBoxSize - iconSize) / 2; // 4

  const displaySize = options.size ?? 24;

  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${viewBoxSize} ${viewBoxSize}`);
  svg.setAttribute("width", String(displaySize));
  svg.setAttribute("height", String(displaySize));
  svg.setAttribute("class", "usage-tracker-sidebar__drainable-mark");
  svg.style.overflow = "visible";
  svg.style.flex = "none";

  // 1. Defs: ClipPath with objectBoundingBox for mathematically seamless bottom-up fill
  // Remaining fill: bottom-up fill clipped at clipY
  const { clipY, clipHeight } = calculateDrainClipY(providerId, weeklyPercent);

  const clipId = `drain-box-${providerId}-${++nextDrainId}`;
  const defs = document.createElementNS(SVG_NS, "defs");
  const clipPath = document.createElementNS(SVG_NS, "clipPath");
  clipPath.setAttribute("id", clipId);
  clipPath.setAttribute("clipPathUnits", "objectBoundingBox");

  // In objectBoundingBox coordinates:
  // y ranges from 0 (top of icon) to 1 (bottom of icon).
  // Fills from clipY down to 1.0 (the absolute lowest edge of the icon path!)
  const clipRect = document.createElementNS(SVG_NS, "rect");
  clipRect.setAttribute("x", "0");
  clipRect.setAttribute("y", String(clipY));
  clipRect.setAttribute("width", "1");
  clipRect.setAttribute("height", String(clipHeight));
  clipPath.append(clipRect);
  defs.append(clipPath);
  svg.append(defs);

  // 2. Base Track & Progress Ring: ONLY rendered when a 5-hour limit exists!
  if (hasFiveHour) {
    const radius = 13; // leaves a 2.25-unit gap around the 20-unit icon
    const circumference = 2 * Math.PI * radius;

    // Track circle
    const trackCircle = document.createElementNS(SVG_NS, "circle");
    trackCircle.setAttribute("cx", String(center));
    trackCircle.setAttribute("cy", String(center));
    trackCircle.setAttribute("r", String(radius));
    trackCircle.setAttribute("fill", "none");
    trackCircle.setAttribute("stroke", "currentColor");
    trackCircle.setAttribute("stroke-opacity", "0.22");
    trackCircle.setAttribute("stroke-width", String(strokeWidth));
    svg.append(trackCircle);

    // Progress circle
    const clamped5h = Math.min(100, Math.max(0, fiveHourPercent));
    const offset = circumference * (1 - clamped5h / 100);

    const progressCircle = document.createElementNS(SVG_NS, "circle");
    progressCircle.setAttribute("cx", String(center));
    progressCircle.setAttribute("cy", String(center));
    progressCircle.setAttribute("r", String(radius));
    progressCircle.setAttribute("fill", "none");

    const ringColor =
      clamped5h >= 95
        ? "#ef4444"
        : clamped5h >= 80
          ? "#f59e0b"
          : "currentColor";

    progressCircle.setAttribute("stroke", ringColor);
    progressCircle.setAttribute("stroke-width", String(strokeWidth));
    progressCircle.setAttribute("stroke-linecap", "round");
    progressCircle.setAttribute("stroke-dasharray", String(circumference));
    progressCircle.setAttribute("stroke-dashoffset", String(offset));
    progressCircle.setAttribute("transform", `rotate(-90 ${center} ${center})`);
    progressCircle.style.transition = "stroke-dashoffset 0.4s ease-out";
    svg.append(progressCircle);
  }

  // 3. Provider Icon: same size for every provider.
  const markData = providerMark(providerId);

  // Background outline layer (faint at 0.28 opacity)
  const innerSvgBase = document.createElementNS(SVG_NS, "svg");
  innerSvgBase.setAttribute("viewBox", markData.viewBox);
  innerSvgBase.setAttribute("x", String(iconOffset));
  innerSvgBase.setAttribute("y", String(iconOffset));
  innerSvgBase.setAttribute("width", String(iconSize));
  innerSvgBase.setAttribute("height", String(iconSize));
  innerSvgBase.setAttribute("opacity", "0.28");

  // Foreground filled layer (clipped from bottom up with clipPath)
  const innerSvgFilled = document.createElementNS(SVG_NS, "svg");
  innerSvgFilled.setAttribute("viewBox", markData.viewBox);
  innerSvgFilled.setAttribute("x", String(iconOffset));
  innerSvgFilled.setAttribute("y", String(iconOffset));
  innerSvgFilled.setAttribute("width", String(iconSize));
  innerSvgFilled.setAttribute("height", String(iconSize));

  function appendPaths(target: SVGSVGElement, color?: string, useClip = false) {
    if (markData.path) {
      const p = document.createElementNS(SVG_NS, "path");
      p.setAttribute("d", markData.path);
      if (markData.fillRule) p.setAttribute("fill-rule", markData.fillRule);
      p.setAttribute("fill", color ?? "currentColor");
      if (useClip) p.setAttribute("clip-path", `url(#${clipId})`);
      target.append(p);
    }
    if (markData.paths) {
      for (const item of markData.paths) {
        const p = document.createElementNS(SVG_NS, "path");
        p.setAttribute("d", item.d);
        p.setAttribute("fill", color ?? "currentColor");
        if (item.fillOpacity !== undefined) {
          p.setAttribute("fill-opacity", String(item.fillOpacity));
        }
        if (useClip) p.setAttribute("clip-path", `url(#${clipId})`);
        target.append(p);
      }
    }
  }

  const filledColor = "currentColor";

  appendPaths(innerSvgBase, "currentColor", false);
  appendPaths(innerSvgFilled, filledColor, true);

  svg.append(innerSvgBase, innerSvgFilled);
  return svg;
}
