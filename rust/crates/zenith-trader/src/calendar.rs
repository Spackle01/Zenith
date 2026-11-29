//! Time: CME Globex sessions (America/Chicago) and the strategy's windows (Europe/Berlin), DST-aware.
//!
//! CME Globex for MES, MGC and MBT runs Sunday to Friday, 17:00 to 16:00 Chicago time, with a daily
//! one-hour break. The trade date of a session is the calendar day it closes on. The strategy's windows
//! are written in Berlin time; the New York window moves by `dst_gap_shift_min` in the weeks when the US
//! and Europe are not both on summer (or winter) time.

use std::collections::BTreeSet;

use chrono::{DateTime, Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime, Offset, TimeZone, Timelike, Utc, Weekday};
use chrono_tz::Tz;
use serde::{Deserialize, Serialize};

use crate::types::{NS_PER_SEC, Ns};

pub const BERLIN: Tz = chrono_tz::Europe::Berlin;
pub const CHICAGO: Tz = chrono_tz::America::Chicago;
pub const NEW_YORK: Tz = chrono_tz::America::New_York;

/// Normal Berlin − New York offset: 6 hours.
const NORMAL_NY_GAP_MIN: i32 = 360;

pub fn ns_to_utc(ns: Ns) -> DateTime<Utc> {
    let secs = i64::try_from(ns / NS_PER_SEC).unwrap_or(i64::MAX);
    let nanos = u32::try_from(ns % NS_PER_SEC).unwrap_or(0);
    DateTime::from_timestamp(secs, nanos).unwrap_or(DateTime::<Utc>::MIN_UTC)
}

pub fn utc_to_ns(dt: DateTime<Utc>) -> Ns {
    let secs = u64::try_from(dt.timestamp()).unwrap_or(0);
    secs * NS_PER_SEC + u64::from(dt.timestamp_subsec_nanos())
}

/// Local wall time in `tz` → UTC nanoseconds. A time inside a spring-forward gap moves one hour later;
/// an ambiguous autumn time takes the earlier instant.
pub fn local_to_ns(tz: Tz, date: NaiveDate, time: NaiveTime) -> Ns {
    let naive = NaiveDateTime::new(date, time);
    let resolved = tz
        .from_local_datetime(&naive)
        .earliest()
        .or_else(|| tz.from_local_datetime(&(naive + Duration::hours(1))).earliest())
        .expect("a local time resolves after a one-hour shift");
    utc_to_ns(resolved.with_timezone(&Utc))
}

fn hm(h: u32, m: u32) -> NaiveTime {
    NaiveTime::from_hms_opt(h, m, 0).expect("valid time")
}

/// Exchange holidays and early closes (Chicago time). Filled from CME's holiday calendar; empty means
/// "weekends only", which the data health check must flag on a US holiday.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct HolidayCalendar {
    #[serde(default)]
    pub closed: BTreeSet<NaiveDate>,
    /// Trade date → early close time (Chicago), as "HH:MM".
    #[serde(default)]
    pub early_close: std::collections::BTreeMap<NaiveDate, String>,
    #[serde(default)]
    pub source: String,
}

impl HolidayCalendar {
    fn early_close_time(&self, date: NaiveDate) -> Option<NaiveTime> {
        self.early_close.get(&date).and_then(|s| parse_hhmm(s))
    }
}

/// The CME Globex trade date of a timestamp.
pub fn cme_trade_date(ns: Ns) -> NaiveDate {
    let ct = ns_to_utc(ns).with_timezone(&CHICAGO);
    let mut td = ct.date_naive();
    if ct.time() >= hm(17, 0) {
        td += Duration::days(1);
    }
    match td.weekday() {
        Weekday::Sat => td + Duration::days(2),
        Weekday::Sun => td + Duration::days(1),
        _ => td,
    }
}

/// Open and close (UTC ns) of the Globex session for `trade_date`: 17:00 CT the day before to 16:00 CT
/// (or the early close). Monday's session opens on Sunday evening.
pub fn cme_session_bounds(trade_date: NaiveDate, holidays: &HolidayCalendar) -> (Ns, Ns) {
    let open = local_to_ns(CHICAGO, trade_date - Duration::days(1), hm(17, 0));
    let close_time = holidays.early_close_time(trade_date).unwrap_or(hm(16, 0));
    (open, local_to_ns(CHICAGO, trade_date, close_time))
}

/// Whether Globex is open for these products at `ns`.
pub fn cme_is_open(ns: Ns, holidays: &HolidayCalendar) -> bool {
    let td = cme_trade_date(ns);
    if matches!(td.weekday(), Weekday::Sat | Weekday::Sun) || holidays.closed.contains(&td) {
        return false;
    }
    let (open, close) = cme_session_bounds(td, holidays);
    ns >= open && ns < close
}

/// Berlin − New York offset on `date` minus the normal six hours, in minutes (−60 in the gap weeks).
pub fn ny_berlin_gap_minutes(date: NaiveDate) -> i32 {
    let noon = Utc.from_utc_datetime(&NaiveDateTime::new(date, hm(12, 0)));
    let berlin = noon.with_timezone(&BERLIN).offset().fix().local_minus_utc();
    let ny = noon.with_timezone(&NEW_YORK).offset().fix().local_minus_utc();
    (berlin - ny) / 60 - NORMAL_NY_GAP_MIN
}

mod hhmm {
    use chrono::NaiveTime;
    use serde::{Deserialize, Deserializer, Serializer};

    #[allow(clippy::trivially_copy_pass_by_ref)] // serde's `with` contract takes `&T`
    pub fn serialize<S: Serializer>(t: &NaiveTime, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&t.format("%H:%M").to_string())
    }

    pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<NaiveTime, D::Error> {
        let raw = String::deserialize(d)?;
        super::parse_hhmm(&raw).ok_or_else(|| serde::de::Error::custom(format!("bad time {raw:?}, expected HH:MM")))
    }

    pub mod opt {
        use chrono::NaiveTime;
        use serde::{Deserialize, Deserializer, Serializer};

        #[allow(clippy::ref_option)]
        pub fn serialize<S: Serializer>(t: &Option<NaiveTime>, s: S) -> Result<S::Ok, S::Error> {
            match t {
                Some(t) => s.serialize_str(&t.format("%H:%M").to_string()),
                None => s.serialize_none(),
            }
        }

        pub fn deserialize<'de, D: Deserializer<'de>>(d: D) -> Result<Option<NaiveTime>, D::Error> {
            let raw = Option::<String>::deserialize(d)?;
            match raw {
                None => Ok(None),
                Some(r) => super::super::parse_hhmm(&r)
                    .map(Some)
                    .ok_or_else(|| serde::de::Error::custom(format!("bad time {r:?}, expected HH:MM"))),
            }
        }
    }
}

pub fn parse_hhmm(raw: &str) -> Option<NaiveTime> {
    NaiveTime::parse_from_str(raw.trim(), "%H:%M").ok()
}

/// One strategy window in Berlin time (rulebook `windows:`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WindowSpec {
    pub name: String,
    #[serde(with = "hhmm")]
    pub prep: NaiveTime,
    #[serde(with = "hhmm")]
    pub open: NaiveTime,
    #[serde(with = "hhmm")]
    pub close: NaiveTime,
    #[serde(default, with = "hhmm::opt", skip_serializing_if = "Option::is_none")]
    pub hard_close: Option<NaiveTime>,
    #[serde(default = "yes")]
    pub enabled: bool,
    /// Minutes to shift the window in the US/EU DST gap weeks (New York window: −60).
    #[serde(default)]
    pub dst_gap_shift_min: i32,
}

fn yes() -> bool {
    true
}

/// A Berlin night period with no new entries (rulebook `no_new_trades:`), may wrap past midnight.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NightLock {
    #[serde(with = "hhmm")]
    pub from: NaiveTime,
    #[serde(with = "hhmm")]
    pub to: NaiveTime,
}

/// The rulebook's time settings with the plan's defaults (file 03 §7).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SessionRules {
    pub windows: Vec<WindowSpec>,
    pub no_new_trades: Vec<NightLock>,
    pub weekends: bool,
}

impl Default for SessionRules {
    fn default() -> Self {
        Self {
            windows: vec![
                WindowSpec { name: "europe".into(), prep: hm(8, 0), open: hm(8, 30), close: hm(11, 30), hard_close: None, enabled: false, dst_gap_shift_min: 0 },
                WindowSpec { name: "newyork".into(), prep: hm(15, 0), open: hm(15, 30), close: hm(17, 30), hard_close: Some(hm(18, 0)), enabled: true, dst_gap_shift_min: -60 },
                WindowSpec { name: "evening".into(), prep: hm(18, 30), open: hm(19, 0), close: hm(22, 0), hard_close: None, enabled: false, dst_gap_shift_min: 0 },
            ],
            no_new_trades: vec![NightLock { from: hm(23, 0), to: hm(5, 0) }],
            weekends: false,
        }
    }
}

/// A window resolved to timestamps for one Berlin calendar day.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResolvedWindow {
    pub name: String,
    pub date: NaiveDate,
    pub enabled: bool,
    pub shifted_min: i32,
    pub prep_ns: Ns,
    pub open_ns: Ns,
    pub close_ns: Ns,
    pub hard_close_ns: Option<Ns>,
    /// Berlin wall times after the shift, "HH:MM".
    pub local: [String; 3],
}

impl SessionRules {
    /// The windows of one Berlin calendar day (none on weekends unless `weekends`).
    pub fn windows_on(&self, date: NaiveDate) -> Vec<ResolvedWindow> {
        if !self.weekends && matches!(date.weekday(), Weekday::Sat | Weekday::Sun) {
            return Vec::new();
        }
        let gap = ny_berlin_gap_minutes(date);
        self.windows
            .iter()
            .map(|w| {
                let shift = if gap == 0 { 0 } else { w.dst_gap_shift_min };
                let at = |t: NaiveTime| {
                    let shifted = t.overflowing_add_signed(Duration::minutes(i64::from(shift))).0;
                    (local_to_ns(BERLIN, date, shifted), shifted)
                };
                let (prep_ns, prep_t) = at(w.prep);
                let (open_ns, open_t) = at(w.open);
                let (close_ns, close_t) = at(w.close);
                ResolvedWindow {
                    name: w.name.clone(),
                    date,
                    enabled: w.enabled,
                    shifted_min: shift,
                    prep_ns,
                    open_ns,
                    close_ns,
                    hard_close_ns: w.hard_close.map(|t| at(t).0),
                    local: [
                        prep_t.format("%H:%M").to_string(),
                        open_t.format("%H:%M").to_string(),
                        close_t.format("%H:%M").to_string(),
                    ],
                }
            })
            .collect()
    }

    /// Whether `ns` falls into a night lock (Berlin time).
    pub fn in_night_lock(&self, ns: Ns) -> bool {
        let t = ns_to_utc(ns).with_timezone(&BERLIN).time();
        let t = hm(t.hour(), t.minute());
        self.no_new_trades.iter().any(|l| {
            if l.from <= l.to {
                t >= l.from && t < l.to
            } else {
                t >= l.from || t < l.to
            }
        })
    }

    /// The enabled window that contains `ns` (open ≤ ns < close), if any.
    pub fn active_window(&self, ns: Ns) -> Option<ResolvedWindow> {
        let date = ns_to_utc(ns).with_timezone(&BERLIN).date_naive();
        self.windows_on(date)
            .into_iter()
            .find(|w| w.enabled && ns >= w.open_ns && ns < w.close_ns)
    }
}

/// Berlin calendar date of a timestamp.
pub fn berlin_date(ns: Ns) -> NaiveDate {
    ns_to_utc(ns).with_timezone(&BERLIN).date_naive()
}

/// Formats a timestamp as Berlin wall time, for logs and the UI.
pub fn berlin_string(ns: Ns) -> String {
    ns_to_utc(ns).with_timezone(&BERLIN).format("%Y-%m-%d %H:%M:%S%.3f %Z").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(y, m, day).unwrap()
    }

    #[test]
    fn trade_date_follows_the_chicago_evening_open() {
        // Tue 2026-12-01 16:30 CT (break) → trade date is still Tuesday; 17:00 CT → Wednesday.
        let break_ns = local_to_ns(CHICAGO, d(2026, 12, 1), hm(16, 30));
        let evening = local_to_ns(CHICAGO, d(2026, 12, 1), hm(17, 0));
        assert_eq!(cme_trade_date(break_ns), d(2026, 12, 1));
        assert_eq!(cme_trade_date(evening), d(2026, 12, 2));
        // Sunday evening belongs to Monday; Friday evening (closed) maps to Monday too.
        let sunday = local_to_ns(CHICAGO, d(2026, 11, 29), hm(18, 0));
        assert_eq!(cme_trade_date(sunday), d(2026, 11, 30));
        let none = HolidayCalendar::default();
        assert!(cme_is_open(sunday, &none));
        assert!(!cme_is_open(break_ns, &none));
        let friday_evening = local_to_ns(CHICAGO, d(2026, 12, 4), hm(18, 0));
        assert!(!cme_is_open(friday_evening, &none));
    }

    #[test]
    fn session_bounds_in_utc() {
        let (open, close) = cme_session_bounds(d(2026, 12, 1), &HolidayCalendar::default());
        // Winter: CT = UTC−6 → open Mon 23:00 UTC, close Tue 22:00 UTC.
        assert_eq!(ns_to_utc(open).to_rfc3339(), "2026-11-30T23:00:00+00:00");
        assert_eq!(ns_to_utc(close).to_rfc3339(), "2026-12-01T22:00:00+00:00");
    }

    #[test]
    fn new_york_window_moves_in_the_dst_gap() {
        let rules = SessionRules::default();
        // Normal winter day: 15:30 Berlin = 14:30 UTC.
        let normal = rules.windows_on(d(2026, 12, 1));
        let ny = normal.iter().find(|w| w.name == "newyork").unwrap();
        assert_eq!(ny.shifted_min, 0);
        assert_eq!(ns_to_utc(ny.open_ns).to_rfc3339(), "2026-12-01T14:30:00+00:00");
        // 2027-03-15: US already on summer time (since 14 Mar), Berlin not yet (28 Mar) → gap week.
        assert_eq!(ny_berlin_gap_minutes(d(2027, 3, 15)), -60);
        let gap = rules.windows_on(d(2027, 3, 15));
        let ny = gap.iter().find(|w| w.name == "newyork").unwrap();
        assert_eq!(ny.shifted_min, -60);
        assert_eq!(ny.local[1], "14:30");
        // The NYSE open stays 09:30 New York = 13:30 UTC.
        assert_eq!(ns_to_utc(ny.open_ns).to_rfc3339(), "2027-03-15T13:30:00+00:00");
        // Autumn gap: Berlin back on winter time 2026-10-25, US on 2026-11-01.
        assert_eq!(ny_berlin_gap_minutes(d(2026, 10, 27)), -60);
        assert_eq!(ny_berlin_gap_minutes(d(2026, 11, 2)), 0);
        // Weekends have no windows.
        assert!(rules.windows_on(d(2026, 12, 5)).is_empty());
    }

    #[test]
    fn night_lock_wraps_midnight() {
        let rules = SessionRules::default();
        assert!(rules.in_night_lock(local_to_ns(BERLIN, d(2026, 12, 1), hm(23, 30))));
        assert!(rules.in_night_lock(local_to_ns(BERLIN, d(2026, 12, 2), hm(4, 59))));
        assert!(!rules.in_night_lock(local_to_ns(BERLIN, d(2026, 12, 2), hm(5, 0))));
        assert!(!rules.in_night_lock(local_to_ns(BERLIN, d(2026, 12, 2), hm(15, 45))));
    }

    #[test]
    fn active_window_and_serde() {
        let rules = SessionRules::default();
        let inside = local_to_ns(BERLIN, d(2026, 12, 1), hm(16, 0));
        assert_eq!(rules.active_window(inside).unwrap().name, "newyork");
        assert!(rules.active_window(local_to_ns(BERLIN, d(2026, 12, 1), hm(9, 0))).is_none());
        let json = serde_json::to_string(&rules).unwrap();
        assert!(json.contains("\"open\":\"15:30\""));
        let back: SessionRules = serde_json::from_str(&json).unwrap();
        assert_eq!(back, rules);
    }
}
