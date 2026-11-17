export const yuan = (micros: number) => `¥${(micros / 1_000_000).toFixed(4)}`;
export interface WalletSummary {
  balance_micros: number;
  held_micros: number;
  available_micros: number;
  spent: number;
  requests: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
}
export const usageState: Record<string, string> = {
  running: "生成中",
  settled: "已结算",
  failed: "未扣费",
  review: "待对账（余额冻结）",
};
export interface ModelRoute {
  id: string;
  name: string;
  tool: string;
  model: string;
  input_rate: number;
  output_rate: number;
  cache_read_rate: number;
  cache_write_rate: number;
  max_output: number;
  version: number;
}
