export interface RightLabelInput {
  id: 'tp1' | 'tp2' | 'sl';
  label: string;
  price: number;
  priceText: string;
  color: string;
  exactY: number;
}

export interface PositionedRightLabel extends RightLabelInput {
  displayY: number; // Top-left Y of pill (centered around shifted anchor)
  lineY: number; // Exact pixel Y matching the horizontal price line
  pillHeight: number;
}

/**
 * Resolves non-overlapping vertical positions for right-side AI target labels
 * while keeping `lineY` untouched at each price line's exact chart coordinate.
 */
export function resolveNonOverlappingLabelPositions(
  items: RightLabelInput[],
  containerHeight: number,
  pillHeight = 22,
  minGap = 4
): PositionedRightLabel[] {
  if (items.length === 0 || containerHeight <= pillHeight + 4) {
    return [];
  }

  const paddingTop = 4;
  const paddingBottom = 4;
  const minCenter = paddingTop + pillHeight / 2;
  const maxCenter = Math.max(minCenter, containerHeight - paddingBottom - pillHeight / 2);
  const requiredCenterGap = pillHeight + minGap;

  // Sort top-to-bottom by true line coordinate
  const sorted = [...items]
    .filter((item) => Number.isFinite(item.exactY))
    .sort((a, b) => a.exactY - b.exactY);

  const centers = sorted.map((item) => Math.max(minCenter, Math.min(maxCenter, item.exactY)));

  // Forward pass: push lower overlapping labels down
  for (let i = 1; i < centers.length; i++) {
    if (centers[i] - centers[i - 1] < requiredCenterGap) {
      centers[i] = centers[i - 1] + requiredCenterGap;
    }
  }

  // Clamp bottom and push upward if bottom overflow occurred
  if (centers[centers.length - 1] > maxCenter) {
    centers[centers.length - 1] = maxCenter;
    for (let i = centers.length - 2; i >= 0; i--) {
      if (centers[i + 1] - centers[i] < requiredCenterGap) {
        centers[i] = Math.max(minCenter, centers[i + 1] - requiredCenterGap);
      }
    }
  }

  return sorted.map((item, idx) => ({
    ...item,
    lineY: item.exactY,
    displayY: Math.round(centers[idx] - pillHeight / 2),
    pillHeight,
  }));
}
