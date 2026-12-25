export type CurrencyCode =
  | 'USD'
  | 'EUR'
  | 'GBP'
  | 'CNY'
  | 'CHF'
  | 'JPY'
  | 'CAD'
  | 'AUD'
  | 'ZAR'
  | 'MUR';

export type UiLanguage = 'mg' | 'fr' | 'en';

export interface CorridorMeta {
  code: CurrencyCode;
  name: string;
  nameFr: string;
  nameMg: string;
  region: string;
  regionFr: string;
  flag: string;
  tvSymbol: string;
  quickAmounts: number[];
  decimals: number;
}

export const CORRIDORS: CorridorMeta[] = [
  {
    code: 'USD',
    name: 'US Dollar',
    nameFr: 'Dollar américain',
    nameMg: 'Dolara amerikana',
    region: 'Global Reserve',
    regionFr: 'Réserve mondiale',
    flag: '🇺🇸',
    tvSymbol: 'FX_IDC:USDMGA',
    quickAmounts: [100, 500, 1000, 5000],
    decimals: 2,
  },
  {
    code: 'EUR',
    name: 'Euro',
    nameFr: 'Euro',
    nameMg: 'Eoro',
    region: 'Eurozone · Main Trade',
    regionFr: 'Zone euro · commerce',
    flag: '🇪🇺',
    tvSymbol: 'FX:EURUSD',
    quickAmounts: [100, 500, 1000, 5000],
    decimals: 2,
  },
  {
    code: 'GBP',
    name: 'British Pound',
    nameFr: 'Livre sterling',
    nameMg: 'Livra anglisy',
    region: 'United Kingdom',
    regionFr: 'Royaume-Uni',
    flag: '🇬🇧',
    tvSymbol: 'FX:GBPUSD',
    quickAmounts: [100, 500, 1000, 5000],
    decimals: 2,
  },
  {
    code: 'CNY',
    name: 'Chinese Yuan',
    nameFr: 'Yuan chinois',
    nameMg: 'Yuan sinoa',
    region: 'China · Import Corridor',
    regionFr: 'Chine · importations',
    flag: '🇨🇳',
    tvSymbol: 'FX_IDC:USDCNY',
    quickAmounts: [1000, 5000, 10000, 50000],
    decimals: 2,
  },
  {
    code: 'ZAR',
    name: 'South African Rand',
    nameFr: 'Rand sud-africain',
    nameMg: 'Rand afrika atsimo',
    region: 'SADC · Regional',
    regionFr: 'SADC · régional',
    flag: '🇿🇦',
    tvSymbol: 'FX:USDZAR',
    quickAmounts: [1000, 5000, 10000, 50000],
    decimals: 2,
  },
  {
    code: 'MUR',
    name: 'Mauritian Rupee',
    nameFr: 'Roupie mauricienne',
    nameMg: 'Rupia maorisiana',
    region: 'Indian Ocean · COI',
    regionFr: 'Océan Indien · COI',
    flag: '🇲🇺',
    tvSymbol: 'FX_IDC:USDMUR',
    quickAmounts: [1000, 5000, 25000, 100000],
    decimals: 2,
  },
  {
    code: 'CHF',
    name: 'Swiss Franc',
    nameFr: 'Franc suisse',
    nameMg: 'Franc soisa',
    region: 'Switzerland',
    regionFr: 'Suisse',
    flag: '🇨🇭',
    tvSymbol: 'FX:USDCHF',
    quickAmounts: [100, 500, 1000, 5000],
    decimals: 2,
  },
  {
    code: 'CAD',
    name: 'Canadian Dollar',
    nameFr: 'Dollar canadien',
    nameMg: 'Dolara kanadiana',
    region: 'North America',
    regionFr: 'Amérique du Nord',
    flag: '🇨🇦',
    tvSymbol: 'FX:USDCAD',
    quickAmounts: [100, 500, 1000, 5000],
    decimals: 2,
  },
  {
    code: 'AUD',
    name: 'Australian Dollar',
    nameFr: 'Dollar australien',
    nameMg: 'Dolara aostralianina',
    region: 'Asia-Pacific',
    regionFr: 'Asie-Pacifique',
    flag: '🇦🇺',
    tvSymbol: 'FX:AUDUSD',
    quickAmounts: [100, 500, 1000, 5000],
    decimals: 2,
  },
  {
    code: 'JPY',
    name: 'Japanese Yen',
    nameFr: 'Yen japonais',
    nameMg: 'Yen japoney',
    region: 'Japan',
    regionFr: 'Japon',
    flag: '🇯🇵',
    tvSymbol: 'FX:USDJPY',
    quickAmounts: [10000, 50000, 100000, 500000],
    decimals: 2,
  },
];

export type MarketCategory =
  | 'stocks'
  | 'futures'
  | 'commodities'
  | 'funds'
  | 'bonds'
  | 'etfs';

export interface MarketMeta {
  code: string;
  /** Yahoo Finance ticker used for live quotes and OHLC history. */
  yahooSymbol: string;
  name: string;
  nameFr: string;
  nameMg: string;
  category: MarketCategory;
  flag: string;
  decimals: number;
  /** How Yahoo serves intraday candles for this instrument. */
  intraday: 'minute' | 'futures' | 'daily';
  /** TradingView symbol for the optional TV chart mode. */
  tvSymbol: string;
}

export const MARKET_ASSETS = [
  // ---------- Actions ----------
  { code: 'AAPL', yahooSymbol: 'AAPL', name: 'Apple', nameFr: 'Apple', nameMg: 'Apple', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:AAPL' },
  { code: 'MSFT', yahooSymbol: 'MSFT', name: 'Microsoft', nameFr: 'Microsoft', nameMg: 'Microsoft', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:MSFT' },
  { code: 'NVDA', yahooSymbol: 'NVDA', name: 'NVIDIA', nameFr: 'NVIDIA', nameMg: 'NVIDIA', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:NVDA' },
  { code: 'AMZN', yahooSymbol: 'AMZN', name: 'Amazon', nameFr: 'Amazon', nameMg: 'Amazon', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:AMZN' },
  { code: 'GOOGL', yahooSymbol: 'GOOGL', name: 'Alphabet', nameFr: 'Alphabet', nameMg: 'Alphabet', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:GOOGL' },
  { code: 'META', yahooSymbol: 'META', name: 'Meta Platforms', nameFr: 'Meta Platforms', nameMg: 'Meta Platforms', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:META' },
  { code: 'TSLA', yahooSymbol: 'TSLA', name: 'Tesla', nameFr: 'Tesla', nameMg: 'Tesla', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:TSLA' },
  { code: 'AVGO', yahooSymbol: 'AVGO', name: 'Broadcom', nameFr: 'Broadcom', nameMg: 'Broadcom', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:AVGO' },
  { code: 'BRKB', yahooSymbol: 'BRK-B', name: 'Berkshire Hathaway B', nameFr: 'Berkshire Hathaway B', nameMg: 'Berkshire Hathaway B', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NYSE:BRK.B' },
  { code: 'JPM', yahooSymbol: 'JPM', name: 'JPMorgan Chase', nameFr: 'JPMorgan Chase', nameMg: 'JPMorgan Chase', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NYSE:JPM' },
  { code: 'V', yahooSymbol: 'V', name: 'Visa', nameFr: 'Visa', nameMg: 'Visa', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NYSE:V' },
  { code: 'KO', yahooSymbol: 'KO', name: 'Coca-Cola', nameFr: 'Coca-Cola', nameMg: 'Coca-Cola', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NYSE:KO' },
  { code: 'DIS', yahooSymbol: 'DIS', name: 'Walt Disney', nameFr: 'Walt Disney', nameMg: 'Walt Disney', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NYSE:DIS' },
  { code: 'NFLX', yahooSymbol: 'NFLX', name: 'Netflix', nameFr: 'Netflix', nameMg: 'Netflix', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:NFLX' },
  { code: 'AMD', yahooSymbol: 'AMD', name: 'AMD', nameFr: 'AMD', nameMg: 'AMD', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:AMD' },
  { code: 'INTC', yahooSymbol: 'INTC', name: 'Intel', nameFr: 'Intel', nameMg: 'Intel', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:INTC' },
  { code: 'BA', yahooSymbol: 'BA', name: 'Boeing', nameFr: 'Boeing', nameMg: 'Boeing', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NYSE:BA' },
  { code: 'XOM', yahooSymbol: 'XOM', name: 'Exxon Mobil', nameFr: 'Exxon Mobil', nameMg: 'Exxon Mobil', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NYSE:XOM' },
  { code: 'WMT', yahooSymbol: 'WMT', name: 'Walmart', nameFr: 'Walmart', nameMg: 'Walmart', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NYSE:WMT' },
  { code: 'COST', yahooSymbol: 'COST', name: 'Costco', nameFr: 'Costco', nameMg: 'Costco', category: 'stocks', flag: '📈', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:COST' },
  // ---------- Futurs ----------
  { code: 'ES', yahooSymbol: 'ES=F', name: 'E-mini S&P 500 Future', nameFr: 'Future E-mini S&P 500', nameMg: 'Future E-mini S&P 500', category: 'futures', flag: '📊', decimals: 2, intraday: 'futures', tvSymbol: 'CME_MINI:ES1!' },
  { code: 'NQ', yahooSymbol: 'NQ=F', name: 'E-mini Nasdaq 100 Future', nameFr: 'Future E-mini Nasdaq 100', nameMg: 'Future E-mini Nasdaq 100', category: 'futures', flag: '📊', decimals: 2, intraday: 'futures', tvSymbol: 'CME_MINI:NQ1!' },
  { code: 'YM', yahooSymbol: 'YM=F', name: 'E-mini Dow Future', nameFr: 'Future E-mini Dow', nameMg: 'Future E-mini Dow', category: 'futures', flag: '📊', decimals: 2, intraday: 'futures', tvSymbol: 'CBOT:YM1!' },
  { code: 'RTY', yahooSymbol: 'RTY=F', name: 'E-mini Russell 2000 Future', nameFr: 'Future E-mini Russell 2000', nameMg: 'Future E-mini Russell 2000', category: 'futures', flag: '📊', decimals: 2, intraday: 'futures', tvSymbol: 'CME_MINI:RTY1!' },
  { code: 'ZB', yahooSymbol: 'ZB=F', name: 'US Treasury Bond Future', nameFr: 'Future obligation d’État US', nameMg: 'Future trosa amerikanina', category: 'futures', flag: '📊', decimals: 2, intraday: 'futures', tvSymbol: 'CBOT:ZB1!' },
  { code: 'ZN', yahooSymbol: 'ZN=F', name: '10Y T-Note Future', nameFr: 'Future T-Note 10 ans', nameMg: 'Future T-Note 10 taona', category: 'futures', flag: '📊', decimals: 2, intraday: 'futures', tvSymbol: 'CBOT:ZN1!' },
  { code: '6E', yahooSymbol: '6E=F', name: 'Euro FX Future', nameFr: 'Future Euro FX', nameMg: 'Future Euro FX', category: 'futures', flag: '📊', decimals: 4, intraday: 'futures', tvSymbol: 'CME:6E1!' },
  { code: '6J', yahooSymbol: '6J=F', name: 'Japanese Yen Future', nameFr: 'Future Yen japonais', nameMg: 'Future Yen japoney', category: 'futures', flag: '📊', decimals: 6, intraday: 'futures', tvSymbol: 'CME:6J1!' },
  { code: '6B', yahooSymbol: '6B=F', name: 'British Pound Future', nameFr: 'Future Livre sterling', nameMg: 'Future Livre anglisy', category: 'futures', flag: '📊', decimals: 4, intraday: 'futures', tvSymbol: 'CME:6B1!' },
  { code: '6A', yahooSymbol: '6A=F', name: 'Australian Dollar Future', nameFr: 'Future Dollar australien', nameMg: 'Future Dolara aostralianina', category: 'futures', flag: '📊', decimals: 4, intraday: 'futures', tvSymbol: 'CME:6A1!' },
  // ---------- Matières premières ----------
  { code: 'XAU', yahooSymbol: 'GC=F', name: 'Gold', nameFr: 'Or', nameMg: 'Volamena', category: 'commodities', flag: '🥇', decimals: 2, intraday: 'futures', tvSymbol: 'OANDA:XAUUSD' },
  { code: 'XAG', yahooSymbol: 'SI=F', name: 'Silver', nameFr: 'Argent', nameMg: 'Volafotsy', category: 'commodities', flag: '🥈', decimals: 2, intraday: 'futures', tvSymbol: 'OANDA:XAGUSD' },
  { code: 'WTI', yahooSymbol: 'CL=F', name: 'Crude Oil WTI', nameFr: 'Pétrole brut WTI', nameMg: 'Solika WTI', category: 'commodities', flag: '🛢️', decimals: 2, intraday: 'futures', tvSymbol: 'NYMEX:CL1!' },
  { code: 'BRENT', yahooSymbol: 'BZ=F', name: 'Brent Crude Oil', nameFr: 'Pétrole Brent', nameMg: 'Solika Brent', category: 'commodities', flag: '🛢️', decimals: 2, intraday: 'futures', tvSymbol: 'NYMEX:BZ1!' },
  { code: 'NATGAS', yahooSymbol: 'NG=F', name: 'Natural Gas', nameFr: 'Gaz naturel', nameMg: 'Gazy voajanahary', category: 'commodities', flag: '🔥', decimals: 3, intraday: 'futures', tvSymbol: 'NYMEX:NG1!' },
  { code: 'COPPER', yahooSymbol: 'HG=F', name: 'Copper', nameFr: 'Cuivre', nameMg: 'Varahina', category: 'commodities', flag: '🔶', decimals: 3, intraday: 'futures', tvSymbol: 'COMEX:HG1!' },
  { code: 'CORN', yahooSymbol: 'ZC=F', name: 'Corn', nameFr: 'Maïs', nameMg: 'Katsaka', category: 'commodities', flag: '🌽', decimals: 2, intraday: 'futures', tvSymbol: 'CBOT:ZC1!' },
  { code: 'WHEAT', yahooSymbol: 'ZW=F', name: 'Wheat', nameFr: 'Blé', nameMg: 'Varimbazaha', category: 'commodities', flag: '🌾', decimals: 2, intraday: 'futures', tvSymbol: 'CBOT:ZW1!' },
  { code: 'SOY', yahooSymbol: 'ZS=F', name: 'Soybean', nameFr: 'Soja', nameMg: 'Soja', category: 'commodities', flag: '🫘', decimals: 2, intraday: 'futures', tvSymbol: 'CBOT:ZS1!' },
  { code: 'COFFEE', yahooSymbol: 'KC=F', name: 'Coffee', nameFr: 'Café', nameMg: 'Kafe', category: 'commodities', flag: '☕', decimals: 2, intraday: 'futures', tvSymbol: 'ICEUS:KC1!' },
  // ---------- Fonds ----------
  { code: 'VFIAX', yahooSymbol: 'VFIAX', name: 'Vanguard 500 Index Admiral', nameFr: 'Vanguard 500 Index Admiral', nameMg: 'Vanguard 500 Index Admiral', category: 'funds', flag: '🏦', decimals: 2, intraday: 'daily', tvSymbol: 'NASDAQ:VFIAX' },
  { code: 'VTSAX', yahooSymbol: 'VTSAX', name: 'Vanguard Total Stock Market Admiral', nameFr: 'Vanguard Total Stock Market Admiral', nameMg: 'Vanguard Total Stock Market Admiral', category: 'funds', flag: '🏦', decimals: 2, intraday: 'daily', tvSymbol: 'NASDAQ:VTSAX' },
  { code: 'FXAIX', yahooSymbol: 'FXAIX', name: 'Fidelity 500 Index', nameFr: 'Fidelity 500 Index', nameMg: 'Fidelity 500 Index', category: 'funds', flag: '🏦', decimals: 2, intraday: 'daily', tvSymbol: 'NASDAQ:FXAIX' },
  { code: 'VTIAX', yahooSymbol: 'VTIAX', name: 'Vanguard Total International Stock Admiral', nameFr: 'Vanguard Total International Stock Admiral', nameMg: 'Vanguard Total International Stock Admiral', category: 'funds', flag: '🏦', decimals: 2, intraday: 'daily', tvSymbol: 'NASDAQ:VTIAX' },
  { code: 'VBTLX', yahooSymbol: 'VBTLX', name: 'Vanguard Total Bond Market Admiral', nameFr: 'Vanguard Total Bond Market Admiral', nameMg: 'Vanguard Total Bond Market Admiral', category: 'funds', flag: '🏦', decimals: 2, intraday: 'daily', tvSymbol: 'NASDAQ:VBTLX' },
  { code: 'AGTHX', yahooSymbol: 'AGTHX', name: 'American Funds Growth Fund of America A', nameFr: 'American Funds Growth Fund of America A', nameMg: 'American Funds Growth Fund of America A', category: 'funds', flag: '🏦', decimals: 2, intraday: 'daily', tvSymbol: 'NASDAQ:AGTHX' },
  { code: 'VWELX', yahooSymbol: 'VWELX', name: 'Vanguard Wellington Investor', nameFr: 'Vanguard Wellington Investor', nameMg: 'Vanguard Wellington Investor', category: 'funds', flag: '🏦', decimals: 2, intraday: 'daily', tvSymbol: 'NASDAQ:VWELX' },
  { code: 'PRGFX', yahooSymbol: 'PRGFX', name: 'T. Rowe Price Growth Stock', nameFr: 'T. Rowe Price Growth Stock', nameMg: 'T. Rowe Price Growth Stock', category: 'funds', flag: '🏦', decimals: 2, intraday: 'daily', tvSymbol: 'NASDAQ:PRGFX' },
  { code: 'DODFX', yahooSymbol: 'DODFX', name: 'Dodge & Cox International Stock', nameFr: 'Dodge & Cox International Stock', nameMg: 'Dodge & Cox International Stock', category: 'funds', flag: '🏦', decimals: 2, intraday: 'daily', tvSymbol: 'NASDAQ:DODFX' },
  { code: 'TRBCX', yahooSymbol: 'TRBCX', name: 'T. Rowe Price Blue Chip Growth', nameFr: 'T. Rowe Price Blue Chip Growth', nameMg: 'T. Rowe Price Blue Chip Growth', category: 'funds', flag: '🏦', decimals: 2, intraday: 'daily', tvSymbol: 'NASDAQ:TRBCX' },
  { code: 'SWPPX', yahooSymbol: 'SWPPX', name: 'Schwab S&P 500 Index', nameFr: 'Schwab S&P 500 Index', nameMg: 'Schwab S&P 500 Index', category: 'funds', flag: '🏦', decimals: 2, intraday: 'daily', tvSymbol: 'NASDAQ:SWPPX' },
  { code: 'FCNTX', yahooSymbol: 'FCNTX', name: 'Fidelity Contrafund', nameFr: 'Fidelity Contrafund', nameMg: 'Fidelity Contrafund', category: 'funds', flag: '🏦', decimals: 2, intraday: 'daily', tvSymbol: 'NASDAQ:FCNTX' },
  // ---------- Obligations ----------
  { code: 'TLT', yahooSymbol: 'TLT', name: 'iShares 20+ Year Treasury Bond ETF', nameFr: 'iShares 20+ Year Treasury Bond ETF', nameMg: 'iShares 20+ Year Treasury Bond ETF', category: 'bonds', flag: '📜', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:TLT' },
  { code: 'IEF', yahooSymbol: 'IEF', name: 'iShares 7-10 Year Treasury Bond ETF', nameFr: 'iShares 7-10 Year Treasury Bond ETF', nameMg: 'iShares 7-10 Year Treasury Bond ETF', category: 'bonds', flag: '📜', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:IEF' },
  { code: 'SHY', yahooSymbol: 'SHY', name: 'iShares 1-3 Year Treasury Bond ETF', nameFr: 'iShares 1-3 Year Treasury Bond ETF', nameMg: 'iShares 1-3 Year Treasury Bond ETF', category: 'bonds', flag: '📜', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:SHY' },
  { code: 'LQD', yahooSymbol: 'LQD', name: 'iShares Investment Grade Corporate Bond ETF', nameFr: 'iShares Investment Grade Corporate Bond ETF', nameMg: 'iShares Investment Grade Corporate Bond ETF', category: 'bonds', flag: '📜', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:LQD' },
  { code: 'HYG', yahooSymbol: 'HYG', name: 'iShares High Yield Corporate Bond ETF', nameFr: 'iShares High Yield Corporate Bond ETF', nameMg: 'iShares High Yield Corporate Bond ETF', category: 'bonds', flag: '📜', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:HYG' },
  { code: 'AGG', yahooSymbol: 'AGG', name: 'iShares Core U.S. Aggregate Bond ETF', nameFr: 'iShares Core U.S. Aggregate Bond ETF', nameMg: 'iShares Core U.S. Aggregate Bond ETF', category: 'bonds', flag: '📜', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:AGG' },
  { code: 'BND', yahooSymbol: 'BND', name: 'Vanguard Total Bond Market ETF', nameFr: 'Vanguard Total Bond Market ETF', nameMg: 'Vanguard Total Bond Market ETF', category: 'bonds', flag: '📜', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:BND' },
  { code: 'TIP', yahooSymbol: 'TIP', name: 'iShares TIPS Bond ETF', nameFr: 'iShares TIPS Bond ETF', nameMg: 'iShares TIPS Bond ETF', category: 'bonds', flag: '📜', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:TIP' },
  { code: 'EMB', yahooSymbol: 'EMB', name: 'iShares Emerging Markets Bond ETF', nameFr: 'iShares Emerging Markets Bond ETF', nameMg: 'iShares Emerging Markets Bond ETF', category: 'bonds', flag: '📜', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:EMB' },
  { code: 'JNK', yahooSymbol: 'JNK', name: 'SPDR Bloomberg High Yield Bond ETF', nameFr: 'SPDR Bloomberg High Yield Bond ETF', nameMg: 'SPDR Bloomberg High Yield Bond ETF', category: 'bonds', flag: '📜', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:JNK' },
  // ---------- ETF ----------
  { code: 'SPY', yahooSymbol: 'SPY', name: 'SPDR S&P 500 ETF Trust', nameFr: 'SPDR S&P 500 ETF Trust', nameMg: 'SPDR S&P 500 ETF Trust', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:SPY' },
  { code: 'QQQ', yahooSymbol: 'QQQ', name: 'Invesco QQQ Trust', nameFr: 'Invesco QQQ Trust', nameMg: 'Invesco QQQ Trust', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:QQQ' },
  { code: 'VOO', yahooSymbol: 'VOO', name: 'Vanguard S&P 500 ETF', nameFr: 'Vanguard S&P 500 ETF', nameMg: 'Vanguard S&P 500 ETF', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:VOO' },
  { code: 'VTI', yahooSymbol: 'VTI', name: 'Vanguard Total Stock Market ETF', nameFr: 'Vanguard Total Stock Market ETF', nameMg: 'Vanguard Total Stock Market ETF', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:VTI' },
  { code: 'IWM', yahooSymbol: 'IWM', name: 'iShares Russell 2000 ETF', nameFr: 'iShares Russell 2000 ETF', nameMg: 'iShares Russell 2000 ETF', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:IWM' },
  { code: 'DIA', yahooSymbol: 'DIA', name: 'SPDR Dow Jones Industrial Average ETF', nameFr: 'SPDR Dow Jones Industrial Average ETF', nameMg: 'SPDR Dow Jones Industrial Average ETF', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:DIA' },
  { code: 'GLD', yahooSymbol: 'GLD', name: 'SPDR Gold Shares', nameFr: 'SPDR Gold Shares', nameMg: 'SPDR Gold Shares', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:GLD' },
  { code: 'SLV', yahooSymbol: 'SLV', name: 'iShares Silver Trust', nameFr: 'iShares Silver Trust', nameMg: 'iShares Silver Trust', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:SLV' },
  { code: 'XLE', yahooSymbol: 'XLE', name: 'Energy Select Sector SPDR', nameFr: 'Energy Select Sector SPDR', nameMg: 'Energy Select Sector SPDR', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:XLE' },
  { code: 'XLK', yahooSymbol: 'XLK', name: 'Technology Select Sector SPDR', nameFr: 'Technology Select Sector SPDR', nameMg: 'Technology Select Sector SPDR', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:XLK' },
  { code: 'XLF', yahooSymbol: 'XLF', name: 'Financial Select Sector SPDR', nameFr: 'Financial Select Sector SPDR', nameMg: 'Financial Select Sector SPDR', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:XLF' },
  { code: 'XLV', yahooSymbol: 'XLV', name: 'Health Care Select Sector SPDR', nameFr: 'Health Care Select Sector SPDR', nameMg: 'Health Care Select Sector SPDR', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:XLV' },
  { code: 'XLU', yahooSymbol: 'XLU', name: 'Utilities Select Sector SPDR', nameFr: 'Utilities Select Sector SPDR', nameMg: 'Utilities Select Sector SPDR', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:XLU' },
  { code: 'ARKK', yahooSymbol: 'ARKK', name: 'ARK Innovation ETF', nameFr: 'ARK Innovation ETF', nameMg: 'ARK Innovation ETF', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:ARKK' },
  { code: 'EEM', yahooSymbol: 'EEM', name: 'iShares MSCI Emerging Markets ETF', nameFr: 'iShares MSCI Emerging Markets ETF', nameMg: 'iShares MSCI Emerging Markets ETF', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:EEM' },
  { code: 'EFA', yahooSymbol: 'EFA', name: 'iShares MSCI EAFE ETF', nameFr: 'iShares MSCI EAFE ETF', nameMg: 'iShares MSCI EAFE ETF', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:EFA' },
  { code: 'VNQ', yahooSymbol: 'VNQ', name: 'Vanguard Real Estate ETF', nameFr: 'Vanguard Real Estate ETF', nameMg: 'Vanguard Real Estate ETF', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:VNQ' },
  { code: 'SCHD', yahooSymbol: 'SCHD', name: 'Schwab US Dividend Equity ETF', nameFr: 'Schwab US Dividend Equity ETF', nameMg: 'Schwab US Dividend Equity ETF', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:SCHD' },
  { code: 'VIG', yahooSymbol: 'VIG', name: 'Vanguard Dividend Appreciation ETF', nameFr: 'Vanguard Dividend Appreciation ETF', nameMg: 'Vanguard Dividend Appreciation ETF', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'AMEX:VIG' },
  { code: 'SMH', yahooSymbol: 'SMH', name: 'VanEck Semiconductor ETF', nameFr: 'VanEck Semiconductor ETF', nameMg: 'VanEck Semiconductor ETF', category: 'etfs', flag: '🧺', decimals: 2, intraday: 'minute', tvSymbol: 'NASDAQ:SMH' },
] as const satisfies readonly MarketMeta[];

export type MarketCode = (typeof MARKET_ASSETS)[number]['code'];

export const MARKET_CATEGORIES: MarketCategory[] = [
  'stocks',
  'futures',
  'commodities',
  'funds',
  'bonds',
  'etfs',
];

export function isMarketCode(value: string | null | undefined): value is MarketCode {
  return !!value && MARKET_ASSETS.some((a) => a.code === value);
}

export function marketMeta(code: string | null | undefined): MarketMeta | null {
  if (!code) return null;
  return (MARKET_ASSETS as readonly MarketMeta[]).find((a) => a.code === code) ?? null;
}

export function marketName(meta: MarketMeta, language: UiLanguage): string {
  if (language === 'mg') return meta.nameMg;
  if (language === 'en') return meta.name;
  return meta.nameFr;
}

export type CryptoCode =
  | 'BTC'
  | 'ETH'
  | 'SOL'
  | 'XRP'
  | 'ADA'
  | 'DOGE'
  | 'LTC'
  | 'LINK';

/** Any quoted asset: fiat corridors, cryptocurrencies and listed markets. */
export type AssetCode = CurrencyCode | CryptoCode | MarketCode;

export interface CryptoMeta {
  code: CryptoCode;
  name: string;
  nameFr: string;
  nameMg: string;
  flag: string;
  /** Kraken public pair used for the live USD ticker / daily candles. */
  krakenPair: string;
  /** Possible keys of the pair in Kraken's ticker response. */
  krakenKeys: string[];
  /** Kraken WebSocket v2 symbol (e.g. BTC/USD). */
  krakenWsSymbol: string;
  tvSymbol: string;
}

export const CRYPTO_ASSETS: CryptoMeta[] = [
  { code: 'BTC', name: 'Bitcoin', nameFr: 'Bitcoin', nameMg: 'Bitcoin', flag: '₿', krakenPair: 'XBTUSD', krakenKeys: ['XXBTZUSD', 'XBTUSD', 'BTCUSD'], krakenWsSymbol: 'BTC/USD', tvSymbol: 'COINBASE:BTCUSD' },
  { code: 'ETH', name: 'Ethereum', nameFr: 'Ethereum', nameMg: 'Ethereum', flag: 'Ξ', krakenPair: 'ETHUSD', krakenKeys: ['XETHZUSD', 'ETHUSD'], krakenWsSymbol: 'ETH/USD', tvSymbol: 'COINBASE:ETHUSD' },
  { code: 'SOL', name: 'Solana', nameFr: 'Solana', nameMg: 'Solana', flag: '◎', krakenPair: 'SOLUSD', krakenKeys: ['SOLUSD'], krakenWsSymbol: 'SOL/USD', tvSymbol: 'COINBASE:SOLUSD' },
  { code: 'XRP', name: 'Ripple XRP', nameFr: 'Ripple XRP', nameMg: 'Ripple XRP', flag: '✕', krakenPair: 'XRPUSD', krakenKeys: ['XXRPZUSD', 'XRPUSD'], krakenWsSymbol: 'XRP/USD', tvSymbol: 'COINBASE:XRPUSD' },
  { code: 'ADA', name: 'Cardano', nameFr: 'Cardano', nameMg: 'Cardano', flag: '₳', krakenPair: 'ADAUSD', krakenKeys: ['ADAUSD'], krakenWsSymbol: 'ADA/USD', tvSymbol: 'COINBASE:ADAUSD' },
  { code: 'DOGE', name: 'Dogecoin', nameFr: 'Dogecoin', nameMg: 'Dogecoin', flag: 'Ð', krakenPair: 'XDGUSD', krakenKeys: ['XDGZUSD', 'XDGUSD', 'DOGEUSD'], krakenWsSymbol: 'DOGE/USD', tvSymbol: 'COINBASE:DOGEUSD' },
  { code: 'LTC', name: 'Litecoin', nameFr: 'Litecoin', nameMg: 'Litecoin', flag: 'Ł', krakenPair: 'LTCUSD', krakenKeys: ['XLTCZUSD', 'LTCUSD'], krakenWsSymbol: 'LTC/USD', tvSymbol: 'COINBASE:LTCUSD' },
  { code: 'LINK', name: 'Chainlink', nameFr: 'Chainlink', nameMg: 'Chainlink', flag: '⬡', krakenPair: 'LINKUSD', krakenKeys: ['LINKUSD', 'LINKZUSD'], krakenWsSymbol: 'LINK/USD', tvSymbol: 'COINBASE:LINKUSD' },
];

export function isCryptoCode(value: string | null | undefined): value is CryptoCode {
  return !!value && CRYPTO_ASSETS.some((c) => c.code === value);
}

/** Currencies highlighted on the home screen, in display order. */
export const FEATURED_CODES: CurrencyCode[] = ['USD', 'EUR', 'GBP', 'CNY', 'ZAR', 'MUR'];

export function currencyName(meta: CorridorMeta, language: UiLanguage): string {
  if (language === 'mg') return meta.nameMg;
  if (language === 'en') return meta.name;
  return meta.nameFr;
}

export function currencyRegion(meta: CorridorMeta, language: UiLanguage): string {
  return language === 'en' ? meta.region : meta.regionFr;
}

const LOCALES: Record<UiLanguage, string> = {
  mg: 'fr-MG',
  fr: 'fr-FR',
  en: 'en-US',
};

export function formatNumber(value: number, decimals = 0, language: UiLanguage = 'fr'): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat(LOCALES[language], {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export interface PairQuote {
  code: AssetCode;
  rateMga: number;
  bidMga: number;
  askMga: number;
  change24hPct: number | null;
  usdCross: number;
}

export interface FxSnapshotResponse {
  base: 'MGA';
  timestamp: number;
  source: string;
  eurUsd: number | null;
  quotes: Record<AssetCode, PairQuote>;
}

export interface HistoryPoint {
  date: string;
  rate: number;
  /** Optional real OHLCV candle data (populated for Kraken crypto feeds). */
  o?: number;
  h?: number;
  l?: number;
  c?: number;
  v?: number;
}

export interface HistoryResponse {
  currency: AssetCode | 'MGA';
  range: 'live' | 'today' | '7d' | '1m' | '3m';
  points: HistoryPoint[];
  high: number | null;
  low: number | null;
  changePct: number | null;
}

export const API_BASE_PATH = '';

export function formatMga(value: number, decimals = 0): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatForeign(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}
