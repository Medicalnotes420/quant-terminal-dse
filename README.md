# Quant Terminal

A free trading terminal for the Dhaka Stock Exchange (DSE) that runs on your own computer: charts, 91 indicators, 100+ drawing tools, alerts, screeners, market overview, seasonals, a strategy tester with quant checks, bar replay and paper trading under DSE rules. No account, no subscription, no ads, no limit on indicators per chart.

It's one small Node.js app with no dependencies. Your watchlists, drawings, alerts and paper account are plain files in the `data` folder, on your machine.

## Install

1. Install Node.js 18 or newer from [nodejs.org](https://nodejs.org) (the LTS version is fine).
2. Put your DSE price files in place (next section).
3. In this folder, run:

```bash
npm run doctor
```

```bash
npm start
```

There's no `npm install` step. Next time, double-click `start.command` (Mac), `start.bat` (Windows) or run `./start.sh` (Linux).

To look around first without your own files, start it on the made-up sample prices (Mac, Linux):

```bash
QT_DSE_DIR=test/fixtures/dse npm start
```

## Your DSE data

Daily history comes from CSV files on your computer. The app only reads them. By default it looks in a folder called `Stockapp` next to this one; the settings below point it elsewhere.

| What | Default place | Needed |
|---|---|---|
| Day-end prices: `dayend_*.csv` with `date,ticker,open,high,low,close,trades,value_mn,volume` | `../Stockapp/data/raw/dse` | Yes |
| Index levels: `market_summary_*.csv` with `date,dsex,ds30,total_volume` | The same folder | For the DSEX and DS30 charts |
| Bonus, rights and split dates: `actions.csv` with `ticker,date,ratio` | `../Stockapp/data/clean/actions.csv` | For the Adjusted button |
| Company facts: `snapshot_YYYY-MM-DD.json.gz` | `../Stockapp/data/fundamentals` | For sectors, categories and Details |

Dates are `YYYY-MM-DD`. Rows with no trades are skipped, because the DSE repeats the last close on those days. On days your files have no DSEX level, the app estimates one from the median share move.

Two parts go online:

- **Hourly bars** (1h, 2h, 4h) come from StockNow, about the last 300 per share. The indices have daily bars only.
- **Today's price** comes from your own quote service, if you set one with `QT_DSE_WORKER` or put its address in `data/worker-url.txt`. Without it, daily charts end at the newest day in your files.

The **Patterns button** reads from Stockapp's pattern service. `start.bat` starts that service for you. On Mac and Linux, start it yourself in the `Stockapp` folder:

```bash
python -m uvicorn chartapp.api:app --host 127.0.0.1 --port 8000
```

Everything else works without it, including the All Chart Patterns indicator.

### Settings

Set these as environment variables before you start the app.

| Variable | What it does |
|---|---|
| `QT_DSE_DIR` | Folder with your `dayend_*.csv` and `market_summary_*.csv` files |
| `QT_DSE_ACTIONS` | Path of `actions.csv` |
| `QT_FUND_DIR` | Folder with the company snapshots |
| `QT_DSE_WORKER` | Address of your quote service, or `off` |
| `QT_STOCKNOW_URL` | Another address for the hourly bars |
| `QT_PATTERNS_URL` | Address of the pattern service (default `http://127.0.0.1:8000`) |
| `QT_DATA_DIR` | Where the app keeps its own files (default `data`) |
| `QT_DSE_ONLY` | `0` turns the other markets back on (see [Other markets](#other-markets-off-by-default)) |
| `QT_NO_OPEN` | `1` stops `scripts/launch.js` opening a browser |
| `PORT`, `HOST` | `PORT=4000` picks a port. `HOST=0.0.0.0` lets a phone on your home network open it (only do that on a network you trust) |

## What's in it

| You get | Notes |
|---|---|
| 15 chart types | Candles, hollow candles, bars, Heikin Ashi, line, line with markers, step, area, baseline, columns, Renko, line break, range bars, Kagi, point & figure |
| Timeframes | 1h, 2h and 4h for shares; daily, weekly, monthly and longer custom ones like 3D or 2W for shares and indices |
| Up to 16 charts at once | 1, 2, 3, 4, 6, 8 or 16 charts, with symbol sync and crosshair sync |
| Adjusted prices | One button adjusts a chart for bonus, rights and split dates. The tester and replay use the prices that traded |
| 91 built-in indicators, no cap per chart | Moving averages, RSI, MACD, Bollinger, Ichimoku, Supertrend, VWAP and anchored VWAP, volume profiles, ADX, pivots, volume tools, candlestick and chart patterns and more. Formulas follow the Pine Script reference |
| Indicators on indicators, any timeframe | Build one indicator on another's output (an SMA of RSI), or show a higher timeframe's value (weekly RSI on a daily chart) without look-ahead |
| Your own indicators | Write one in the Indicator editor tab, or ask your AI agent to add a file to `custom/` |
| 100+ drawing tools | Lines, channels, pitchforks, Fibonacci and Gann tools, patterns, shapes, notes, measures, long and short positions |
| Market panels | Favorites, market overview, all shares with filters, market movers, sectors, your portfolio, and details for each company |
| Screeners | Ready-made and your own, on the last day-end figures |
| Alerts | Up to 5 price or indicator conditions (all or any), or price crossing a drawn trend line, ray or horizontal line. One alert can watch a single symbol or every symbol on a watchlist. Checked every 15 seconds on your machine. Desktop pop-up, sound, and an optional Discord, Slack or Telegram webhook |
| Strategy tester | Rule builder or JSON, fees and slippage, stop loss, take profit, trailing stop, equity curve, trade list, CSV export. DSE shares are tested long only, with at least 0.30% commission, T+2 settlement and the 10% daily limit |
| Bar replay | Pick a start bar, then step or play forward at 0.5x to 10x, on one chart or every chart in the layout. Paper trade while it plays, in a separate practice account |
| Paper trading | Market, limit and stop orders, bracket stop and target, positions and P&L. DSE orders use whole shares, the 0.10 tick and settlement days, with no short selling |
| Seasonals | Each year's path from 1 January, the average year, and a monthly returns table |
| Also | Compare symbols, log scale, chart image download, CSV export of bars and indicator values, light and dark themes |

## Your own data files

The strategy tester's **Your own data** row imports two kinds of CSV, kept in `data/imports/` on your computer.

- **Bars.** Columns `time, open, high, low, close, volume`, one symbol per file. An Alpaca export (`symbol, timestamp, open, ...`), a TradingView export and MetaTrader's separate date and time columns all read as they are. Times can be ISO (`2026-10-14T14:30:00Z`), `2026-10-14 14:30:00` (read as UTC) or Unix seconds. The file charts as `CSV:NAME` on its own timeframe and any longer one, built from its bars (1-minute bars give 5m, 1h, 1D and the rest), and backtests like any other symbol. Charts and tests use the most recent 20,000 bars at the timeframe you pick.
- **Signal.** Columns `time, position`, where position is `1` (long), `0` (flat) or `-1` (short), or the words long, short and flat. Each row is the position to hold from that bar's close; it fills at the next bar's open, like every signal in the tester. The file becomes an indicator (`custom/signal-<name>.js`) and loads into the tester as rules, so **Run on chart** and **Run quant checks** test your strategy exactly as your own code decided it. Open the bars the signal was made on first.

With no settings to vary, a signal gets the deflated Sharpe, cost stress and Monte Carlo checks; walk-forward, overfitting and nearby settings need a setting like an indicator's length. `POST /api/import/bars?name=NAME` and `POST /api/import/signal?name=NAME` take the CSV as the request body, for scripts (see [`docs/api.md`](docs/api.md)).

## Your own indicators

Each custom indicator is a JavaScript file in `custom/`, in one standard format: [`docs/custom-indicators.md`](docs/custom-indicators.md) sets out the inputs, outputs, plotting and how to add one, and [`docs/indicator-template.js`](docs/indicator-template.js) is a file to start from. Every indicator is checked against the format before it loads, and a file that doesn't fit is refused with each problem named. This one is included as an example:

```js
export default {
  name: 'EMA ribbon squeeze',
  overlay: true,
  inputs: [{ key: 'fast', label: 'Fast EMA', type: 'int', default: 8 }, { key: 'slow', label: 'Slow EMA', type: 'int', default: 34 }],
  outputs: [{ key: 'fast', label: 'Fast', kind: 'line', color: '#26a69a' }, { key: 'slow', label: 'Slow', kind: 'line', color: '#ef5350' }],
  calc(bars, p, ta) {
    const close = ta.source(bars, 'close');
    return { fast: ta.ema(close, p.fast), slow: ta.ema(close, p.slow) };
  },
};
```

`ta` has `sma, ema, rma, wma, hma, rsi, atr, stdev, highest, lowest, crossover, crossunder, source` and `compute(id, bars, params)` for any built-in indicator. Return `markers` to put arrows or labels on the chart. To turn a Pine `alertcondition` into an alert, return the signal as an output (1 or 0) and alert on it: [`docs/alert-example.js`](docs/alert-example.js) is a working one.

## Strategy format

The tester and alerts share one rule format, so an AI agent can write strategies for you:

```json
{
  "indicators": { "fast": { "id": "ema", "params": { "length": 9 } }, "slow": { "id": "ema", "params": { "length": 21 } } },
  "entryLong": [{ "left": "fast", "op": "crossesAbove", "right": "slow" }],
  "exitLong": [{ "left": "fast", "op": "crossesBelow", "right": "slow" }],
  "stopLossPct": 5, "feePct": 0.1, "slippagePct": 0.05
}
```

Entry conditions must all be true. Exits need all of theirs too, unless you set `"exitMatch": "any"` to exit on whichever one fires first. `"maxBarsInTrade": 10` closes a trade after 10 bars if nothing else has.

`"spreadPct"` is the bid to ask spread: buys fill at the ask, sells at the bid, and stops trigger on that side (the tester's Live spread button is for crypto pairs only). `"intrabar"` sets how stops and targets fill inside a bar: `"worst"` (stop first when a bar touches both, the default), `"ohlc"` (TradingView's path: open, the nearer of high and low, the other, close) or `"magnifier"` (the real lower-timeframe bars inside each bar, like TradingView's bar magnifier).

Operators: `>`, `<`, `>=`, `<=`, `crossesAbove`, `crossesBelow`, `crosses`. Operands: a number, a price field (`close`, `high`, `hl2`...), an indicator key, or `key.output` such as `macd.signal`. Signals use a bar's close and fill at the next bar's open.

DSE symbols get `"market": "dse"` by itself: long only, at least 0.30% commission, whole shares, the 10% daily limit and no sale before settlement. Set `"settleBars": 3` for Category Z shares.

A backtest shows how rules did on past prices. It doesn't tell you whether the result was luck.

## Drive it from your own code

Everything in the app runs through a local HTTP API on your computer, so your own scripts can use it: bars and quotes, backtests with the quant checks (`POST /api/backtest`), alerts with webhooks, and a live stream of alerts as they fire. [`docs/api.md`](docs/api.md) lists every request. `examples/` has working Python and Rust programs, with nothing extra to install:

```bash
python3 examples/python/quant_terminal.py
cd examples/rust && cargo run --release
```

Add `--listen` to either one to print alerts as they fire.

## Other markets (off by default)

The app was first built for crypto, US stocks and forex. That code is still here, but only DSE and your own CSV symbols are allowed unless you start the server with `QT_DSE_ONLY=0`. Even then, the other markets are mainly for the local API and your own scripts: the app's panels are built for the DSE, and a chart on another market goes back to DSEX when you reload the page.

| Market | Sources | Limits |
|---|---|---|
| Crypto | Binance, then Binance's market-data mirror, Binance.US, Coinbase, Kraken | Live. If Binance is blocked where you are, Coinbase and Kraken take over |
| US stocks, ETFs, NDX | Yahoo when reachable, Nasdaq's public API | About 10 years of daily history. Intraday history is today's session only unless Yahoo is reachable |
| Forex | Yahoo, then Kraken (your own OANDA token goes first, below) | Kraken gives the last 720 bars per timeframe |
| CME futures: NQ, MNQ, ES, MES | Yahoo's continuous front month (type `NQ`, `MNQ`, `MES` or `ES1!`) | About 10 minutes delayed, and the chart says so. Live with your own Polygon futures key (below) |
| Crypto perpetual futures | Binance USD-M futures, then Bybit (type `BTCUSDT.P` or `BTC.P`). `BYBIT:BTCUSDT.P` or `BLOFIN:BTCUSDT.P` picks that exchange's own perpetual | Live |
| Indices, other futures, non-US stocks | Yahoo (type `YAHOO:^FTSE`, `YAHOO:GC=F`, `YAHOO:VOD.L`) | Only when Yahoo isn't rate limiting your connection |
| Economic calendar | Forex Factory's weekly feed | This week only |

`npm run doctor` tells you which sources work from your connection.

### Your own data feed (optional)

The public sources for these markets need no account. If you have a market data key, add it and charts use it first. When your key can't load a chart, the public sources carry it and the chart says why. Every chart's legend names the source it's on.

| Provider | Covers | What it costs |
|---|---|---|
| Alpaca | US stocks and ETFs, any timeframe | A free account at alpaca.markets gives live prices on the IEX feed. Alpaca's paid plan adds the full market feed (`"feed": "sip"`) |
| Polygon (now called Massive) | US stocks, any timeframe | The free plan is end-of-day only, 5 requests a minute. Paid plans are 15-minute delayed or live |
| Polygon futures | NQ, MNQ, ES and MES, 1m to 1D | A Polygon futures plan; the Advanced plan is live. Charts the front contract (NQZ6 and so on), which moves to the next one 8 days before expiry |
| OANDA | Forex and metals (EURUSD, XAUUSD), and anything your account lists as `OANDA:XAU_USD` or `OANDA:NAS100_USD`, 1m to 1D | A token from a free demo account or a real one. These are OANDA's own prices, not exchange data, so `NAS100_USD` is OANDA's index CFD price and not CME futures. What you can chart depends on your account and country |

Put your keys in `data/feeds.json` (make the file with any text editor, and leave out the provider you don't use):

```json
{
  "alpaca": { "keyId": "PK...", "secretKey": "...", "feed": "iex" },
  "polygon": { "apiKey": "..." },
  "oanda": { "token": "...", "account": "practice" }
}
```

For OANDA, use `"account": "practice"` with a demo account's token and `"live"` with a real account's. Each token only works on its own server.

For Alpaca, sign up at alpaca.markets and generate an API key pair in your dashboard (a paper trading account's keys read market data too). Quant Terminal only reads prices with it.

The file stays on your computer. The data folder isn't in git, updates leave it alone, and each key goes only to its own provider, in a request header. A change to the file applies on the next chart load. `npm run doctor` checks each key you added.

## Commands

| Command | What it does |
|---|---|
| `npm start` | Start and open your browser (http://localhost:3777, or the next free port) |
| `npm run serve` | Start without opening a browser |
| `npm run doctor` | Check Node and whether your DSE files can be read |
| `npm test` | Offline tests (indicators, backtester, server) |
| `npm run smoke` | Start the server and check it serves your DSE data (needs DSEX and AL-HAJTEX in your files) |
| `npm run compare -- DSE:AL-HAJTEX 1D 2026-10-11` | Print indicator values for one bar, to check against another charting tool |

## Limits

- It runs on your computer. Close the laptop and alerts stop.
- No broker connection. Paper trading only, on purpose.
- Daily charts are as fresh as your files, unless you add a quote service. Hourly history is short.
- The DSE holiday list is built in and needs a yearly update; its 2027 dates are provisional.
- No social feed, no mobile app, no cloud sync.

## Licence and credits

MIT for this project's code. The chart engine is TradingView's open-source [Lightweight Charts](https://github.com/tradingview/lightweight-charts) (Apache 2.0), and the chart keeps TradingView's attribution logo as its licence asks. Quant Terminal isn't affiliated with or endorsed by TradingView, Inc. See `NOTICE`.

The DSE additions are copyright (c) 2026 itsrasid; the original Quant Terminal code stays under its MIT licence and Lewis Jackson's copyright. See `LICENSE`.

Nothing here is financial advice.
