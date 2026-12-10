export const TRADEOFF_ACCESS_KEY = 'ems-magnet-free-tradeoff-sheet';

/** Served from client/public. Vite copies it to the production static directory. */
export const TRADEOFF_SHEET_PDF = '/assets/magnet-free-motor-trade-off-sheet.pdf';

export const TRADEOFF_SHEET_PREVIEW = '/assets/magnet-free-motor-trade-off-sheet-preview.png';

export const TRADEOFF_SHEET_DOWNLOAD_NAME = 'Magnet-Free-Motor-Trade-Off-Sheet.pdf';

export type TradeoffAccess = {
  name: string;
  company: string;
};
