//! Market data from Databento DBN files (plain or zstd), the per-day history cache, continuous-contract
//! selection, and the bar check against Databento's own `ohlcv-1m` (roadmap phase 1 acceptance).
//!
//! Files are streamed record by record, so a six-month `trades` download never has to fit in memory.
//! Instrument ids are mapped to raw symbols (`MESZ6`) from the file's symbology, from symbol-mapping
//! records, or from a `definition` file.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{self, BufReader, BufWriter, Read};
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};

use chrono::NaiveDate;
use dbn::decode::dbn::Decoder;
use dbn::decode::{DbnMetadata, DecodeRecordRef};
use dbn::encode::{DbnEncoder, EncodeRecord};
use dbn::{InstrumentDefMsg, InstrumentDefRec, Mbp1Msg, Metadata, OhlcvMsg, SType, Schema, TradeMsg};
use serde::{Deserialize, Serialize};

use crate::bars::{Bar, Timeframe, build_bars};
use crate::calendar::cme_trade_date;
use crate::instruments::{ContractId, Instrument};
use crate::types::{Aggressor, Ns, Quote, Trade, nanos_to_ticks};

const ZSTD_MAGIC: [u8; 4] = [0x28, 0xB5, 0x2F, 0xFD];

#[derive(Debug, thiserror::Error)]
pub enum DataError {
    #[error("{0}")]
    Io(#[from] io::Error),
    #[error("DBN: {0}")]
    Dbn(#[from] dbn::Error),
    #[error("zstd: {0}")]
    Zstd(String),
    #[error("{0}")]
    Other(String),
}

/// What a DBN file holds.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct DbnInfo {
    pub path: String,
    pub compressed: bool,
    pub version: u8,
    pub dataset: String,
    pub schema: Option<String>,
    pub start: Ns,
    pub end: Option<Ns>,
    pub stype_in: Option<String>,
    pub stype_out: String,
    pub records: u64,
    pub trades: u64,
    pub ohlcv: u64,
    pub quotes: u64,
    pub definitions: u64,
    pub other: u64,
    pub first_ts: Option<Ns>,
    pub last_ts: Option<Ns>,
    /// Instrument id → raw symbol.
    pub symbols: BTreeMap<u32, String>,
}

/// One record, borrowed from the decoder.
#[derive(Debug)]
pub enum Rec<'a> {
    Trade(&'a TradeMsg),
    Ohlcv(&'a OhlcvMsg),
    Mbp1(&'a Mbp1Msg),
    Definition(&'a InstrumentDefMsg),
}

fn open_reader(path: &Path) -> Result<(Box<dyn Read>, bool), DataError> {
    let mut head = [0u8; 4];
    let n = File::open(path)?.read(&mut head)?;
    let file = BufReader::new(File::open(path)?);
    if n == 4 && head == ZSTD_MAGIC {
        let dec = ruzstd::decoding::StreamingDecoder::new(file).map_err(|e| DataError::Zstd(e.to_string()))?;
        Ok((Box::new(dec), true))
    } else {
        Ok((Box::new(file), false))
    }
}

fn schema_name(s: Option<Schema>) -> Option<String> {
    s.map(|s| s.as_str().to_string())
}

/// Streams every record of a DBN file through `f`. Stops early when `f` returns `Break`.
pub fn visit(path: &Path, mut f: impl FnMut(&BTreeMap<u32, String>, Rec<'_>) -> ControlFlow<()>) -> Result<DbnInfo, DataError> {
    let (reader, compressed) = open_reader(path)?;
    let mut decoder = Decoder::new(reader)?;
    let meta: Metadata = decoder.metadata().clone();
    let mut info = DbnInfo {
        path: path.display().to_string(),
        compressed,
        version: meta.version,
        dataset: meta.dataset.clone(),
        schema: schema_name(meta.schema),
        start: meta.start,
        end: meta.end.map(std::num::NonZeroU64::get),
        stype_in: meta.stype_in.map(|s| s.as_str().to_string()),
        stype_out: meta.stype_out.as_str().to_string(),
        ..DbnInfo::default()
    };
    // Instrument id → symbol from the metadata (valid for the whole file at our granularity).
    let mut symbols: BTreeMap<u32, String> = BTreeMap::new();
    if meta.stype_out == SType::InstrumentId {
        for m in &meta.mappings {
            for iv in &m.intervals {
                if let Ok(id) = iv.symbol.parse::<u32>() {
                    symbols.entry(id).or_insert_with(|| m.raw_symbol.clone());
                }
            }
        }
    }
    while let Some(rec) = decoder.decode_record_ref()? {
        info.records += 1;
        let ts = rec.header().ts_event;
        info.first_ts = Some(info.first_ts.map_or(ts, |f| f.min(ts)));
        info.last_ts = Some(info.last_ts.map_or(ts, |l| l.max(ts)));
        let flow = if let Some(t) = rec.get::<TradeMsg>() {
            info.trades += 1;
            f(&symbols, Rec::Trade(t))
        } else if let Some(o) = rec.get::<OhlcvMsg>() {
            info.ohlcv += 1;
            f(&symbols, Rec::Ohlcv(o))
        } else if let Some(q) = rec.get::<Mbp1Msg>() {
            info.quotes += 1;
            f(&symbols, Rec::Mbp1(q))
        } else if let Some(d) = rec.get::<InstrumentDefMsg>() {
            info.definitions += 1;
            if let Ok(sym) = d.raw_symbol() {
                symbols.insert(d.hd.instrument_id, sym.to_string());
            }
            f(&symbols, Rec::Definition(d))
        } else if let Some(m) = rec.get::<dbn::SymbolMappingMsg>() {
            info.other += 1;
            // Live data: `stype_out_symbol` is the raw symbol the id stands for (`MESZ6`).
            if let Ok(sym) = dbn::SymbolMappingRec::stype_out_symbol(m) {
                symbols.insert(m.hd.instrument_id, sym.to_string());
            }
            ControlFlow::Continue(())
        } else {
            info.other += 1;
            ControlFlow::Continue(())
        };
        if flow.is_break() {
            break;
        }
    }
    info.symbols = symbols;
    Ok(info)
}

/// Reads only the header and counts records.
pub fn inspect(path: &Path) -> Result<DbnInfo, DataError> {
    let mut seen: BTreeSet<u32> = BTreeSet::new();
    let mut info = visit(path, |_, rec| {
        let id = match rec {
            Rec::Trade(t) => t.hd.instrument_id,
            Rec::Ohlcv(o) => o.hd.instrument_id,
            Rec::Mbp1(q) => q.hd.instrument_id,
            Rec::Definition(d) => d.hd.instrument_id,
        };
        seen.insert(id);
        ControlFlow::Continue(())
    })?;
    // Keep ids that appear in the data even when no symbol is known.
    for id in &seen {
        info.symbols.entry(*id).or_insert_with(|| format!("#{id}"));
    }
    Ok(info)
}

/// Trades for one symbol (or the only/most traded symbol when `symbol` is `None`), in ticks.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct TradeLoad {
    pub info: DbnInfo,
    pub symbol: String,
    pub trades: Vec<Trade>,
    /// Prints that were not a whole number of ticks (counted and skipped).
    pub off_tick: u64,
    /// Trades of other symbols in the file.
    pub other_symbols: BTreeMap<String, u64>,
}

pub fn load_trades(path: &Path, symbol: Option<&str>, tick_nanos: i64) -> Result<TradeLoad, DataError> {
    let mut by_id: BTreeMap<u32, Vec<Trade>> = BTreeMap::new();
    let mut off_tick: BTreeMap<u32, u64> = BTreeMap::new();
    let mut want_id: Option<u32> = None;
    let info = visit(path, |symbols, rec| {
        if let Rec::Trade(t) = rec {
            let id = t.hd.instrument_id;
            if let Some(want) = symbol {
                if want_id.is_none() && symbols.get(&id).is_some_and(|s| s == want) {
                    want_id = Some(id);
                }
            }
            match nanos_to_ticks(t.price, tick_nanos) {
                Some(price) => by_id.entry(id).or_default().push(Trade {
                    ts: t.hd.ts_event,
                    price,
                    size: t.size,
                    aggressor: Aggressor::from_dbn_side(t.side.to_ne_bytes()[0]),
                }),
                None => *off_tick.entry(id).or_default() += 1,
            }
        }
        ControlFlow::Continue(())
    })?;
    let name = |id: u32| info.symbols.get(&id).cloned().unwrap_or_else(|| format!("#{id}"));
    let chosen = match symbol {
        Some(want) => want_id.or_else(|| info.symbols.iter().find(|(_, s)| s.as_str() == want).map(|(id, _)| *id)),
        None => by_id
            .iter()
            .filter(|(id, _)| !name(**id).contains('-'))
            .max_by_key(|(id, v)| (v.iter().map(|t| u64::from(t.size)).sum::<u64>(), std::cmp::Reverse(**id)))
            .map(|(id, _)| *id),
    }
    .ok_or_else(|| DataError::Other(match symbol {
        Some(s) => format!("symbol {s} not found in {}", path.display()),
        None => format!("no trades in {}", path.display()),
    }))?;
    let mut trades = by_id.remove(&chosen).unwrap_or_default();
    // Files are ordered by receive time; bars use the exchange time.
    trades.sort_by_key(|t| t.ts);
    let other_symbols = by_id.iter().map(|(id, v)| (name(*id), v.len() as u64)).collect();
    Ok(TradeLoad { symbol: name(chosen), off_tick: off_tick.get(&chosen).copied().unwrap_or(0), trades, other_symbols, info })
}

/// Top-of-book quotes (`mbp-1`) for one symbol, in ticks.
pub fn load_quotes(path: &Path, symbol: &str, tick_nanos: i64) -> Result<Vec<Quote>, DataError> {
    let mut out = Vec::new();
    visit(path, |symbols, rec| {
        if let Rec::Mbp1(q) = rec {
            if symbols.get(&q.hd.instrument_id).is_some_and(|s| s == symbol) {
                let l = &q.levels[0];
                if let (Some(bid), Some(ask)) = (nanos_to_ticks(l.bid_px, tick_nanos), nanos_to_ticks(l.ask_px, tick_nanos)) {
                    out.push(Quote { ts: q.hd.ts_event, bid, ask, bid_size: l.bid_sz, ask_size: l.ask_sz });
                }
            }
        }
        ControlFlow::Continue(())
    })?;
    out.sort_by_key(|q| q.ts);
    Ok(out)
}

/// One Databento OHLCV bar, still in fixed-point prices.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct OhlcvRow {
    pub ts: Ns,
    pub open: i64,
    pub high: i64,
    pub low: i64,
    pub close: i64,
    pub volume: u64,
}

pub fn load_ohlcv(path: &Path, symbol: &str) -> Result<Vec<OhlcvRow>, DataError> {
    let mut out = Vec::new();
    visit(path, |symbols, rec| {
        if let Rec::Ohlcv(o) = rec {
            if symbols.get(&o.hd.instrument_id).is_some_and(|s| s == symbol) {
                out.push(OhlcvRow { ts: o.hd.ts_event, open: o.open, high: o.high, low: o.low, close: o.close, volume: o.volume });
            }
        }
        ControlFlow::Continue(())
    })?;
    out.sort_by_key(|r| r.ts);
    Ok(out)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BarDiff {
    pub ts: Ns,
    pub ours: Option<[i64; 5]>,
    pub theirs: Option<[i64; 5]>,
}

/// Result of comparing our 1-minute bars with Databento's `ohlcv-1m`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct BarCheck {
    pub symbol: String,
    pub compared: u64,
    pub matched: u64,
    pub mismatched: u64,
    pub only_ours: u64,
    pub only_theirs: u64,
    pub days: BTreeMap<NaiveDate, (u64, u64)>,
    /// The first differences (up to 50), as `[open, high, low, close, volume]` in ticks.
    pub diffs: Vec<BarDiff>,
}

impl BarCheck {
    pub fn all_match(&self) -> bool {
        self.compared > 0 && self.mismatched == 0 && self.only_ours == 0 && self.only_theirs == 0
    }
}

fn row(b: &Bar) -> [i64; 5] {
    [b.open, b.high, b.low, b.close, i64::try_from(b.volume).unwrap_or(i64::MAX)]
}

/// Builds 1-minute bars from `trades` and compares them bar by bar with Databento's.
pub fn check_bars(symbol: &str, trades: &[Trade], theirs: &[OhlcvRow], tick_nanos: i64) -> BarCheck {
    let ours: BTreeMap<Ns, [i64; 5]> = build_bars(trades, Timeframe::M1).iter().map(|b| (b.start, row(b))).collect();
    let mut tmap: BTreeMap<Ns, [i64; 5]> = BTreeMap::new();
    for r in theirs {
        let t = |p: i64| nanos_to_ticks(p, tick_nanos).unwrap_or(i64::MIN);
        tmap.insert(r.ts, [t(r.open), t(r.high), t(r.low), t(r.close), i64::try_from(r.volume).unwrap_or(i64::MAX)]);
    }
    let mut check = BarCheck { symbol: symbol.to_string(), ..BarCheck::default() };
    let mut keys: Vec<Ns> = ours.keys().chain(tmap.keys()).copied().collect();
    keys.sort_unstable();
    keys.dedup();
    for ts in keys {
        let (o, t) = (ours.get(&ts).copied(), tmap.get(&ts).copied());
        let day = check.days.entry(cme_trade_date(ts)).or_default();
        match (o, t) {
            (Some(a), Some(b)) => {
                check.compared += 1;
                if a == b {
                    check.matched += 1;
                    day.0 += 1;
                    continue;
                }
                check.mismatched += 1;
            }
            (Some(_), None) => check.only_ours += 1,
            (None, Some(_)) => check.only_theirs += 1,
            (None, None) => continue,
        }
        day.1 += 1;
        if check.diffs.len() < 50 {
            check.diffs.push(BarDiff { ts, ours: o, theirs: t });
        }
    }
    check
}

/// Daily traded volume per symbol (CME trade dates), for the volume roll.
pub fn daily_volume(path: &Path) -> Result<BTreeMap<NaiveDate, BTreeMap<String, u64>>, DataError> {
    let mut by_id: BTreeMap<(NaiveDate, u32), u64> = BTreeMap::new();
    let info = visit(path, |_, rec| {
        match rec {
            Rec::Trade(t) => *by_id.entry((cme_trade_date(t.hd.ts_event), t.hd.instrument_id)).or_default() += u64::from(t.size),
            Rec::Ohlcv(o) => *by_id.entry((cme_trade_date(o.hd.ts_event), o.hd.instrument_id)).or_default() += o.volume,
            _ => {}
        }
        ControlFlow::Continue(())
    })?;
    let mut out: BTreeMap<NaiveDate, BTreeMap<String, u64>> = BTreeMap::new();
    for ((date, id), v) in by_id {
        let sym = info.symbols.get(&id).cloned().unwrap_or_else(|| format!("#{id}"));
        *out.entry(date).or_default().entry(sym).or_default() += v;
    }
    Ok(out)
}

/// The front contract per day by volume: switch to a later contract once its daily volume passes the
/// current one's, never back to an earlier one. Spreads (symbols with `-`) are ignored.
pub fn front_by_volume(daily: &BTreeMap<NaiveDate, BTreeMap<String, u64>>, instrument: &Instrument) -> BTreeMap<NaiveDate, String> {
    let mut out = BTreeMap::new();
    let mut current: Option<ContractId> = None;
    for (date, vols) in daily {
        let mut contracts: Vec<(ContractId, u64)> = vols
            .iter()
            .filter(|(s, _)| !s.contains('-') && s.starts_with(instrument.root.as_str()))
            .filter_map(|(s, v)| Some((ContractId::parse(s, *date)?, *v)))
            .filter(|(c, _)| c.root == instrument.root)
            .collect();
        contracts.sort();
        let vol_of = |c: &ContractId| contracts.iter().find(|(x, _)| x == c).map_or(0, |(_, v)| *v);
        let pick = match &current {
            None => contracts.iter().max_by_key(|(c, v)| (*v, std::cmp::Reverse(c.clone()))).map(|(c, _)| c.clone()),
            Some(cur) => {
                let cur_vol = vol_of(cur);
                contracts
                    .iter()
                    .filter(|(c, v)| c > cur && *v > cur_vol)
                    .max_by_key(|(_, v)| *v)
                    .map(|(c, _)| c.clone())
                    .or_else(|| Some(cur.clone()))
            }
        };
        if let Some(p) = pick {
            out.insert(*date, p.symbol());
            current = Some(p);
        }
    }
    out
}

/// Summary of one cached day file.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CachedDay {
    pub file: String,
    pub records: u64,
    pub volume: u64,
    pub first_ts: Ns,
    pub last_ts: Ns,
}

/// `manifest.json` next to the day files of one symbol.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CacheManifest {
    pub dataset: String,
    pub symbol: String,
    pub schema: String,
    pub code_version: String,
    pub sources: Vec<String>,
    pub days: BTreeMap<NaiveDate, CachedDay>,
}

/// Where the trades of one symbol and CME trade date live in the cache.
pub fn cache_day_path(cache_root: &Path, dataset: &str, symbol: &str, date: NaiveDate) -> PathBuf {
    cache_root.join(dataset).join("trades").join(symbol).join(format!("{date}.dbn"))
}

struct DayWriter {
    date: NaiveDate,
    encoder: DbnEncoder<BufWriter<File>>,
    day: CachedDay,
}

/// Splits a `trades` file into one DBN file per symbol and CME trade date (append-only: an existing day
/// file is kept unless `replace` is set) and updates each symbol's manifest.
pub fn import_trades(src: &Path, cache_root: &Path, replace: bool) -> Result<BTreeMap<String, CacheManifest>, DataError> {
    let mut writers: BTreeMap<String, DayWriter> = BTreeMap::new();
    let mut manifests: BTreeMap<String, CacheManifest> = BTreeMap::new();
    let mut skipped_days: BTreeSet<(String, NaiveDate)> = BTreeSet::new();
    let mut dataset = String::new();
    let mut error: Option<DataError> = None;
    let header = {
        let (reader, _) = open_reader(src)?;
        Decoder::new(reader)?.metadata().clone()
    };
    dataset.clone_from(&header.dataset);
    if header.schema != Some(Schema::Trades) {
        return Err(DataError::Other(format!("{} is not a trades file ({:?})", src.display(), schema_name(header.schema))));
    }
    let finish = |w: DayWriter, manifests: &mut BTreeMap<String, CacheManifest>, sym: &str| -> Result<(), DataError> {
        let DayWriter { date, encoder, day } = w;
        drop(encoder);
        manifests.get_mut(sym).expect("created with the writer").days.insert(date, day);
        Ok(())
    };
    visit(src, |symbols, rec| {
        let Rec::Trade(t) = rec else { return ControlFlow::Continue(()) };
        let sym = symbols.get(&t.hd.instrument_id).cloned().unwrap_or_else(|| format!("#{}", t.hd.instrument_id));
        let date = cme_trade_date(t.hd.ts_event);
        if skipped_days.contains(&(sym.clone(), date)) {
            return ControlFlow::Continue(());
        }
        let result: Result<(), DataError> = (|| {
            if !manifests.contains_key(&sym) {
                let path = cache_root.join(&dataset).join("trades").join(&sym).join("manifest.json");
                let m = fs::read_to_string(&path).ok().and_then(|raw| serde_json::from_str::<CacheManifest>(&raw).ok()).unwrap_or_else(|| CacheManifest {
                    dataset: dataset.clone(),
                    symbol: sym.clone(),
                    schema: "trades".into(),
                    ..CacheManifest::default()
                });
                manifests.insert(sym.clone(), m);
            }
            if writers.get(&sym).is_none_or(|w| w.date != date) {
                if let Some(old) = writers.remove(&sym) {
                    finish(old, &mut manifests, &sym)?;
                }
                let path = cache_day_path(cache_root, &dataset, &sym, date);
                if path.exists() && !replace {
                    skipped_days.insert((sym.clone(), date));
                    return Ok(());
                }
                fs::create_dir_all(path.parent().expect("has a parent"))?;
                let meta = Metadata::builder()
                    .dataset(dataset.clone())
                    .schema(Some(Schema::Trades))
                    .start(t.hd.ts_event)
                    .stype_in(Some(SType::RawSymbol))
                    .stype_out(SType::InstrumentId)
                    .symbols(vec![sym.clone()])
                    .build();
                let encoder = DbnEncoder::new(BufWriter::new(File::create(&path)?), &meta)?;
                writers.insert(sym.clone(), DayWriter { date, encoder, day: CachedDay { file: path.display().to_string(), first_ts: t.hd.ts_event, ..CachedDay::default() } });
            }
            let w = writers.get_mut(&sym).expect("just inserted");
            w.encoder.encode_record(t)?;
            w.day.records += 1;
            w.day.volume += u64::from(t.size);
            w.day.last_ts = w.day.last_ts.max(t.hd.ts_event);
            Ok(())
        })();
        match result {
            Ok(()) => ControlFlow::Continue(()),
            Err(e) => {
                error = Some(e);
                ControlFlow::Break(())
            }
        }
    })?;
    if let Some(e) = error {
        return Err(e);
    }
    let syms: Vec<String> = writers.keys().cloned().collect();
    for sym in syms {
        let w = writers.remove(&sym).expect("listed");
        finish(w, &mut manifests, &sym)?;
    }
    for (sym, m) in &mut manifests {
        m.code_version = crate::CODE_VERSION.to_string();
        let src_name = src.display().to_string();
        if !m.sources.contains(&src_name) {
            m.sources.push(src_name);
        }
        let path = cache_root.join(&m.dataset).join("trades").join(sym).join("manifest.json");
        fs::create_dir_all(path.parent().expect("has a parent"))?;
        fs::write(&path, serde_json::to_vec_pretty(m).map_err(|e| DataError::Other(e.to_string()))?)?;
    }
    Ok(manifests)
}

/// Simple CSV trades (`ts_ns,price_ticks,size,side`), for hand-made test days and other sources.
pub fn parse_trades_csv(raw: &str) -> Result<Vec<Trade>, DataError> {
    let mut out = Vec::new();
    for (i, line) in raw.lines().enumerate() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') || (i == 0 && line.starts_with("ts")) {
            continue;
        }
        let cols: Vec<&str> = line.split(',').map(str::trim).collect();
        let bad = || DataError::Other(format!("line {}: expected ts_ns,price_ticks,size,side", i + 1));
        if cols.len() < 3 {
            return Err(bad());
        }
        let ts: Ns = cols[0].parse().map_err(|_| bad())?;
        let price = cols[1].parse().map_err(|_| bad())?;
        let size = cols[2].parse().map_err(|_| bad())?;
        let aggressor = cols.get(3).and_then(|s| s.bytes().next()).map_or(Aggressor::None, Aggressor::from_dbn_side);
        out.push(Trade { ts, price, size, aggressor });
    }
    out.sort_by_key(|t| t.ts);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use dbn::{FlagSet, RecordHeader, rtype};

    fn temp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("zenith-trader-data-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    fn trade_msg(id: u32, ts: Ns, px_nanos: i64, size: u32, side_byte: u8) -> TradeMsg {
        TradeMsg {
            hd: RecordHeader::new::<TradeMsg>(rtype::MBP_0, 1, id, ts),
            price: px_nanos,
            size,
            action: std::ffi::c_char::from_ne_bytes(*b"T"),
            side: std::ffi::c_char::from_ne_bytes([side_byte]),
            flags: FlagSet::default(),
            depth: 0,
            ts_recv: ts + 1000,
            ts_in_delta: 0,
            sequence: 0,
        }
    }

    fn write_trades(path: &Path, recs: &[TradeMsg], mappings: &[(&str, u32)]) {
        let start = recs.first().map_or(0, |r| r.hd.ts_event);
        let d = |y, m, day| time::Date::from_calendar_date(y, time::Month::try_from(m).unwrap(), day).unwrap();
        let meta = Metadata::builder()
            .dataset("GLBX.MDP3")
            .schema(Some(Schema::Trades))
            .start(start)
            .stype_in(Some(SType::RawSymbol))
            .stype_out(SType::InstrumentId)
            .mappings(
                mappings
                    .iter()
                    .map(|(sym, id)| dbn::SymbolMapping {
                        raw_symbol: (*sym).to_string(),
                        intervals: vec![dbn::MappingInterval { start_date: d(2026, 11, 1), end_date: d(2026, 12, 31), symbol: id.to_string() }],
                    })
                    .collect(),
            )
            .build();
        let mut enc = DbnEncoder::new(BufWriter::new(File::create(path).unwrap()), &meta).unwrap();
        for r in recs {
            enc.encode_record(r).unwrap();
        }
    }

    #[test]
    fn loads_trades_and_checks_bars() {
        let dir = temp("load");
        let path = dir.join("trades.dbn");
        let base: Ns = 1_764_600_000_000_000_000; // a whole minute
        let tick = 250_000_000;
        let recs = vec![
            trade_msg(7, base + 1, 6000 * 1_000_000_000, 2, b'B'),
            trade_msg(7, base + 2, 6000 * 1_000_000_000 + tick, 1, b'A'),
            trade_msg(9, base + 3, 6100 * 1_000_000_000, 5, b'B'),
            trade_msg(7, base + 60_000_000_000, 6000 * 1_000_000_000 - tick, 3, b'N'),
            trade_msg(7, base + 60_000_000_001, 6000 * 1_000_000_000 + 1, 1, b'B'), // off tick
        ];
        write_trades(&path, &recs, &[("MESZ6", 7), ("MESH7", 9)]);
        let info = inspect(&path).unwrap();
        assert_eq!((info.trades, info.dataset.as_str()), (5, "GLBX.MDP3"));
        assert_eq!(info.symbols.get(&7).map(String::as_str), Some("MESZ6"));
        let load = load_trades(&path, Some("MESZ6"), tick).unwrap();
        assert_eq!(load.trades.len(), 3);
        assert_eq!(load.off_tick, 1);
        assert_eq!(load.trades[1].price, 24001);
        assert_eq!(load.trades[1].aggressor, Aggressor::Sell);
        // Without a symbol, the most traded outright is chosen.
        assert_eq!(load_trades(&path, None, tick).unwrap().symbol, "MESZ6");

        let theirs = vec![
            OhlcvRow { ts: base, open: 6000 * 1_000_000_000, high: 6000 * 1_000_000_000 + tick, low: 6000 * 1_000_000_000, close: 6000 * 1_000_000_000 + tick, volume: 3 },
            OhlcvRow { ts: base + 60_000_000_000, open: 0, high: 0, low: 0, close: 0, volume: 9 },
        ];
        let check = check_bars("MESZ6", &load.trades, &theirs, tick);
        assert_eq!((check.compared, check.matched, check.mismatched), (2, 1, 1));
        assert!(!check.all_match());

        // Cache import: one file per symbol and day, with a manifest.
        let cache = dir.join("cache");
        let manifests = import_trades(&path, &cache, false).unwrap();
        assert_eq!(manifests.len(), 2);
        let day = cme_trade_date(base);
        let cached = cache_day_path(&cache, "GLBX.MDP3", "MESZ6", day);
        assert!(cached.exists());
        let again = load_trades(&cached, None, tick).unwrap();
        assert_eq!(again.trades.len(), 3);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn volume_roll_never_goes_back() {
        let f = crate::instruments::InstrumentFile::builtin();
        let mes = f.get("MES").unwrap();
        let d = |day| NaiveDate::from_ymd_opt(2026, 12, day).unwrap();
        let mut daily: BTreeMap<NaiveDate, BTreeMap<String, u64>> = BTreeMap::new();
        daily.insert(d(8), [("MESZ6".into(), 900), ("MESH7".into(), 100), ("MESZ6-MESH7".into(), 5000)].into_iter().collect());
        daily.insert(d(9), [("MESZ6".into(), 500), ("MESH7".into(), 600)].into_iter().collect());
        daily.insert(d(10), [("MESZ6".into(), 700), ("MESH7".into(), 650)].into_iter().collect());
        let front = front_by_volume(&daily, mes);
        assert_eq!(front[&d(8)], "MESZ6");
        assert_eq!(front[&d(9)], "MESH7");
        assert_eq!(front[&d(10)], "MESH7");
    }

    #[test]
    fn csv_trades() {
        let t = parse_trades_csv("ts_ns,price,size,side\n20,24001,2,A\n10,24000,1,B\n").unwrap();
        assert_eq!(t[0], Trade { ts: 10, price: 24000, size: 1, aggressor: Aggressor::Buy });
        assert!(parse_trades_csv("x").is_err());
    }
}
