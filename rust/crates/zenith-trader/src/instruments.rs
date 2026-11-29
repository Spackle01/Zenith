//! Contract specifications, CME month codes, expiry, first-notice and roll dates.
//!
//! The specs are data (`instruments.json`, embedded; a user file can replace it), not code, so fees and
//! roll offsets can be corrected without a rebuild.

use std::collections::BTreeSet;

use chrono::{Datelike, Duration, NaiveDate, Weekday};
use serde::{Deserialize, Serialize};

const DEFAULT_SPECS: &str = include_str!("instruments.json");

/// CME month codes, January to December.
pub const MONTH_CODES: [char; 12] = ['F', 'G', 'H', 'J', 'K', 'M', 'N', 'Q', 'U', 'V', 'X', 'Z'];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ExpiryRule {
    /// Third Friday of the contract month (equity index futures).
    ThirdFriday,
    /// Third last business day of the contract month (COMEX gold).
    ThirdLastBusinessDay,
    /// Last Friday of the contract month (CME bitcoin).
    LastFriday,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RollMode {
    /// Switch when the next contract's daily volume passes the current one's.
    Volume,
    /// Switch on the calendar roll date.
    Calendar,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RollAnchor {
    LastTrade,
    FirstNotice,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RollRule {
    pub mode: RollMode,
    pub anchor: RollAnchor,
    /// The calendar roll date (and the volume rule's latest switch) is this many business days before the anchor.
    pub business_days_before: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Instrument {
    pub root: String,
    pub name: String,
    pub exchange: String,
    pub dataset: String,
    pub tick_size: String,
    /// Tick size in Databento fixed-point units (1e-9).
    pub tick_nanos: i64,
    /// Value of one tick for one contract, in US cents.
    pub tick_value_cents: i64,
    pub price_decimals: u32,
    /// Listed contract months as CME codes, for example `HMUZ`.
    pub contract_months: String,
    pub expiry: ExpiryRule,
    pub physical_delivery: bool,
    pub roll: RollRule,
    pub fee_per_side_cents: i64,
    pub fee_source: String,
    pub spec_source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct InstrumentFile {
    #[serde(default)]
    pub note: String,
    pub instruments: Vec<Instrument>,
}

/// One futures contract, for example MES December 2026 (`MESZ6`).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct ContractId {
    pub root: String,
    pub year: i32,
    /// 1..=12
    pub month: u32,
}

impl ContractId {
    /// Databento / CME raw symbol with a one-digit year, for example `MESZ6`.
    pub fn symbol(&self) -> String {
        let code = MONTH_CODES[(self.month as usize).saturating_sub(1).min(11)];
        format!("{}{}{}", self.root, code, self.year.rem_euclid(10))
    }

    /// Parses `MESZ6` or `MESZ26`. The year is resolved against `reference` (the nearest matching year
    /// from two years back to eight years ahead).
    pub fn parse(symbol: &str, reference: NaiveDate) -> Option<Self> {
        let s = symbol.trim();
        let digits: String = s.chars().rev().take_while(char::is_ascii_digit).collect();
        if digits.is_empty() || digits.len() > 2 {
            return None;
        }
        let head = &s[..s.len() - digits.len()];
        let code = head.chars().last()?;
        let month = u32::try_from(MONTH_CODES.iter().position(|&c| c == code)? + 1).ok()?;
        let root = &head[..head.len() - code.len_utf8()];
        if root.is_empty() || !root.chars().all(|c| c.is_ascii_alphanumeric()) {
            return None;
        }
        let digits: String = digits.chars().rev().collect();
        let value: i32 = digits.parse().ok()?;
        let ref_year = reference.year();
        let year = if digits.len() == 2 {
            ref_year - ref_year.rem_euclid(100) + value
        } else {
            let base = ref_year - ref_year.rem_euclid(10) + value;
            [base - 10, base, base + 10]
                .into_iter()
                .find(|y| (ref_year - 2..=ref_year + 8).contains(y))?
        };
        Some(Self { root: root.to_string(), year, month })
    }
}

impl InstrumentFile {
    /// The built-in specs.
    pub fn builtin() -> Self {
        serde_json::from_str(DEFAULT_SPECS).expect("embedded instruments.json is valid")
    }

    pub fn from_json(raw: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(raw)
    }

    pub fn get(&self, root: &str) -> Option<&Instrument> {
        self.instruments.iter().find(|i| i.root.eq_ignore_ascii_case(root))
    }

    /// Finds the instrument whose root is the longest prefix of `symbol` (`MESZ6` → MES).
    pub fn for_symbol(&self, symbol: &str) -> Option<&Instrument> {
        self.instruments
            .iter()
            .filter(|i| symbol.starts_with(i.root.as_str()))
            .max_by_key(|i| i.root.len())
    }
}

/// Weekend check plus an optional set of exchange holidays.
pub fn is_business_day(date: NaiveDate, holidays: &BTreeSet<NaiveDate>) -> bool {
    !matches!(date.weekday(), Weekday::Sat | Weekday::Sun) && !holidays.contains(&date)
}

fn last_day_of_month(year: i32, month: u32) -> NaiveDate {
    let (ny, nm) = if month == 12 { (year + 1, 1) } else { (year, month + 1) };
    NaiveDate::from_ymd_opt(ny, nm, 1).expect("valid date") - Duration::days(1)
}

fn nth_weekday(year: i32, month: u32, weekday: Weekday, n: u8) -> NaiveDate {
    NaiveDate::from_weekday_of_month_opt(year, month, weekday, n).expect("valid weekday of month")
}

fn last_weekday(year: i32, month: u32, weekday: Weekday) -> NaiveDate {
    let mut d = last_day_of_month(year, month);
    while d.weekday() != weekday {
        d -= Duration::days(1);
    }
    d
}

/// Steps back `n` business days from `date` (0 = `date` itself, moved to a business day if needed).
pub fn business_days_before(date: NaiveDate, n: u32, holidays: &BTreeSet<NaiveDate>) -> NaiveDate {
    let mut d = date;
    while !is_business_day(d, holidays) {
        d -= Duration::days(1);
    }
    let mut left = n;
    while left > 0 {
        d -= Duration::days(1);
        if is_business_day(d, holidays) {
            left -= 1;
        }
    }
    d
}

impl Instrument {
    pub fn listed_months(&self) -> Vec<u32> {
        self.contract_months
            .chars()
            .filter_map(|c| MONTH_CODES.iter().position(|&m| m == c))
            .filter_map(|i| u32::try_from(i + 1).ok())
            .collect()
    }

    pub fn contract(&self, year: i32, month: u32) -> ContractId {
        ContractId { root: self.root.clone(), year, month }
    }

    /// Last trading day of a contract.
    pub fn last_trade_date(&self, c: &ContractId, holidays: &BTreeSet<NaiveDate>) -> NaiveDate {
        let raw = match self.expiry {
            ExpiryRule::ThirdFriday => nth_weekday(c.year, c.month, Weekday::Fri, 3),
            ExpiryRule::LastFriday => last_weekday(c.year, c.month, Weekday::Fri),
            ExpiryRule::ThirdLastBusinessDay => {
                business_days_before(last_day_of_month(c.year, c.month), 2, holidays)
            }
        };
        business_days_before(raw, 0, holidays)
    }

    /// First notice day for physically delivered contracts: the last business day of the month before.
    pub fn first_notice_date(&self, c: &ContractId, holidays: &BTreeSet<NaiveDate>) -> Option<NaiveDate> {
        if !self.physical_delivery {
            return None;
        }
        let (py, pm) = if c.month == 1 { (c.year - 1, 12) } else { (c.year, c.month - 1) };
        Some(business_days_before(last_day_of_month(py, pm), 0, holidays))
    }

    /// The calendar roll date: from this day on, the next contract is the front.
    pub fn roll_date(&self, c: &ContractId, holidays: &BTreeSet<NaiveDate>) -> NaiveDate {
        let anchor = match self.roll.anchor {
            RollAnchor::FirstNotice => self
                .first_notice_date(c, holidays)
                .unwrap_or_else(|| self.last_trade_date(c, holidays)),
            RollAnchor::LastTrade => self.last_trade_date(c, holidays),
        };
        business_days_before(anchor, self.roll.business_days_before, holidays)
    }

    /// The next `count` listed contracts whose last trade date is on or after `from`.
    pub fn contracts_from(&self, from: NaiveDate, count: usize, holidays: &BTreeSet<NaiveDate>) -> Vec<ContractId> {
        let months = self.listed_months();
        let mut out = Vec::new();
        if months.is_empty() {
            return out;
        }
        let mut year = from.year();
        while out.len() < count && year < from.year() + 20 {
            for &m in &months {
                let c = self.contract(year, m);
                if self.last_trade_date(&c, holidays) >= from {
                    out.push(c);
                    if out.len() == count {
                        break;
                    }
                }
            }
            year += 1;
        }
        out
    }

    /// The front contract on `date` by the calendar rule.
    pub fn front_by_calendar(&self, date: NaiveDate, holidays: &BTreeSet<NaiveDate>) -> Option<ContractId> {
        self.contracts_from(date, 3, holidays)
            .into_iter()
            .find(|c| self.roll_date(c, holidays) > date)
    }

    /// Round-trip fees for one contract, rounded up to whole ticks (used for break-even stops).
    pub fn round_trip_fee_ticks(&self) -> i64 {
        if self.tick_value_cents <= 0 {
            return 0;
        }
        let fees = 2 * self.fee_per_side_cents.max(0);
        (fees + self.tick_value_cents - 1) / self.tick_value_cents
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn builtin_specs_parse() {
        let f = InstrumentFile::builtin();
        let mes = f.get("MES").unwrap();
        assert_eq!(mes.tick_nanos, 250_000_000);
        assert_eq!(mes.tick_value_cents, 125);
        assert_eq!(f.for_symbol("MGCG7").unwrap().root, "MGC");
        assert_eq!(f.for_symbol("MBTF7").unwrap().tick_value_cents, 50);
    }

    #[test]
    fn symbols_round_trip() {
        let r = d(2026, 11, 29);
        let c = ContractId::parse("MESZ6", r).unwrap();
        assert_eq!((c.root.as_str(), c.year, c.month), ("MES", 2026, 12));
        assert_eq!(c.symbol(), "MESZ6");
        assert_eq!(ContractId::parse("MESH7", r).unwrap().year, 2027);
        assert_eq!(ContractId::parse("MESZ26", r).unwrap().year, 2026);
        assert!(ContractId::parse("MES", r).is_none());
        assert!(ContractId::parse("MESA6", r).is_none());
    }

    #[test]
    fn expiry_and_roll_dates() {
        let f = InstrumentFile::builtin();
        let none = BTreeSet::new();
        let mes = f.get("MES").unwrap();
        let z6 = mes.contract(2026, 12);
        // Third Friday of December 2026 is the 18th; the equity roll is the Thursday a week before.
        assert_eq!(mes.last_trade_date(&z6, &none), d(2026, 12, 18));
        assert_eq!(mes.roll_date(&z6, &none), d(2026, 12, 10));
        assert_eq!(mes.front_by_calendar(d(2026, 12, 9), &none).unwrap().symbol(), "MESZ6");
        assert_eq!(mes.front_by_calendar(d(2026, 12, 10), &none).unwrap().symbol(), "MESH7");

        let mgc = f.get("MGC").unwrap();
        let g7 = mgc.contract(2027, 2);
        // February 2027 ends on Sunday the 28th → last business day Fri 26th, third last = Wed 24th.
        assert_eq!(mgc.last_trade_date(&g7, &none), d(2027, 2, 24));
        // First notice: last business day of January 2027 = Fri 29th; roll two business days before.
        assert_eq!(mgc.first_notice_date(&g7, &none), Some(d(2027, 1, 29)));
        assert_eq!(mgc.roll_date(&g7, &none), d(2027, 1, 27));

        let mbt = f.get("MBT").unwrap();
        assert_eq!(mbt.last_trade_date(&mbt.contract(2026, 12), &none), d(2026, 12, 25));
        let holidays: BTreeSet<NaiveDate> = [d(2026, 12, 25)].into_iter().collect();
        assert_eq!(mbt.last_trade_date(&mbt.contract(2026, 12), &holidays), d(2026, 12, 24));
    }

    #[test]
    fn fee_ticks_round_up() {
        let f = InstrumentFile::builtin();
        // 2 × 65¢ = 130¢ over a 125¢ tick → 2 ticks.
        assert_eq!(f.get("MES").unwrap().round_trip_fee_ticks(), 2);
    }
}
