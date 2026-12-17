export type DrawingToolType =
  | 'select'
  | 'horizontal_line'
  | 'vertical_line'
  | 'trend_line'
  | 'ray'
  | 'extended_line'
  | 'info_line'
  | 'parallel_channel'
  | 'regression_trend'
  | 'rectangle'
  | 'circle'
  | 'fib_retracement'
  | 'fib_extension'
  | 'fib_channel'
  | 'brush'
  | 'text'
  | 'arrow'
  | 'price_range'
  | 'date_range'
  | 'long_position'
  | 'short_position'
  | 'risk_reward'
  | 'price_alert_line'
  | 'sr_zone';

export type PersistedDrawingToolType = Exclude<DrawingToolType, 'select'>;

export interface ChartPoint {
  time: number; // Unix seconds
  price: number;
}

export interface DrawingStyle {
  color: string;
  lineStyle: 'solid' | 'dashed' | 'dotted';
  lineWidth: number;
  opacity?: number;
}

export interface ChartDrawing {
  id: string;
  symbol: string;
  source?: 'manual' | 'ai';
  toolType: PersistedDrawingToolType;
  points: ChartPoint[];
  style: DrawingStyle;
  text?: string;
  locked: boolean;
  hidden: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export function requiredPointsForTool(tool: PersistedDrawingToolType): number {
  switch (tool) {
    case 'horizontal_line':
    case 'vertical_line':
    case 'text':
    case 'price_alert_line':
      return 1;
    case 'parallel_channel':
    case 'fib_extension':
    case 'fib_channel':
    case 'long_position':
    case 'short_position':
    case 'risk_reward':
      return 3;
    case 'brush':
      return 2; // Minimum; brush collects continuous points while dragging
    default:
      return 2;
  }
}

export const DRAWING_COLORS = [
  '#38BDF8', // Sky
  '#10B981', // Emerald
  '#F59E0B', // Amber
  '#EF4444', // Rose
  '#A855F7', // Purple
  '#EC4899', // Pink
  '#94A3B8', // Slate
];
