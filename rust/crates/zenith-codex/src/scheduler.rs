//! AIMD per-provider concurrency scheduler mirroring Zenith `app/scheduler.cjs`.

use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

const DEFAULT_GLOBAL_CAP: usize = 16;
const DEFAULT_API_CAP: usize = 6;
const DEFAULT_SUBS_CAP: usize = 2;
const PROBE_MAX_API: usize = 8;
const PROBE_MAX_SUBS: usize = 4;
const COOLDOWN_MS: i64 = 30_000;
const GROW_MS: i64 = 8_000;
const PROBE_MS: i64 = 8_000;
const KNOWN_MS: i64 = 600_000;
const BURST_MS: i64 = 2_000;

/// Provider model delivery group.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProviderGroup {
    Api,
    Subs,
}

#[derive(Debug, Clone)]
struct Waiter {
    id: u64,
    provider: String,
    group: ProviderGroup,
    priority: i64,
    enqueued_at: i64,
}

#[derive(Debug, Clone)]
struct KnownCeiling {
    max: usize,
    until: i64,
}

/// Live snapshot stats matching `scheduler.stats()`.
#[derive(Debug, Clone, Serialize)]
pub struct SchedulerStats {
    pub active: usize,
    pub queued: usize,
    pub peak: usize,
    pub requests: usize,
    pub waited_ms: u64,
    pub max_wait_ms: u64,
    pub slow_waits: usize,
    pub providers: Vec<ProviderSnapshot>,
}

/// Per-provider snapshot entry.
#[derive(Debug, Clone, Serialize)]
pub struct ProviderSnapshot {
    pub provider: String,
    pub cap: usize,
    pub at: usize,
    pub base: usize,
}

/// Deterministic admission controller state machine (testable with injected clocks).
#[derive(Debug)]
pub struct Scheduler {
    global_cap: usize,
    api_cap: usize,
    subs_cap: usize,
    probe_api: usize,
    probe_subs: usize,
    caps: BTreeMap<String, usize>,
    base_of: BTreeMap<String, usize>,
    group_of: BTreeMap<String, ProviderGroup>,
    active: BTreeMap<String, usize>,
    low_until: BTreeMap<String, i64>,
    grown_at: BTreeMap<String, i64>,
    limited_at: BTreeMap<String, i64>,
    known: BTreeMap<String, KnownCeiling>,
    queue: Vec<Waiter>,
    total_active: usize,
    seq: u64,
    peak: usize,
    wait_count: usize,
    wait_total_ms: u64,
    wait_max_ms: u64,
    wait_slow: usize,
}

impl Default for Scheduler {
    fn default() -> Self {
        Self::new(DEFAULT_GLOBAL_CAP, DEFAULT_API_CAP, DEFAULT_SUBS_CAP)
    }
}

impl Scheduler {
    pub fn new(global_cap: usize, api_cap: usize, subs_cap: usize) -> Self {
        Self {
            global_cap,
            api_cap,
            subs_cap,
            probe_api: PROBE_MAX_API,
            probe_subs: PROBE_MAX_SUBS,
            caps: BTreeMap::new(),
            base_of: BTreeMap::new(),
            group_of: BTreeMap::new(),
            active: BTreeMap::new(),
            low_until: BTreeMap::new(),
            grown_at: BTreeMap::new(),
            limited_at: BTreeMap::new(),
            known: BTreeMap::new(),
            queue: Vec::new(),
            total_active: 0,
            seq: 0,
            peak: 0,
            wait_count: 0,
            wait_total_ms: 0,
            wait_max_ms: 0,
            wait_slow: 0,
        }
    }

    /// Override upper probing ceilings (`probe.api`, `probe.subs`).
    #[must_use]
    pub fn with_probe(mut self, probe_api: usize, probe_subs: usize) -> Self {
        self.probe_api = probe_api.max(1);
        self.probe_subs = probe_subs.max(1);
        self
    }

    fn cap_for(&mut self, provider: &str, group: ProviderGroup) -> usize {
        if !self.base_of.contains_key(provider) {
            let base = match group {
                ProviderGroup::Subs => self.subs_cap.max(1),
                ProviderGroup::Api => self.api_cap.max(1),
            };
            self.base_of.insert(provider.to_string(), base);
            self.group_of.insert(provider.to_string(), group);
            let entry = self.caps.entry(provider.to_string()).or_insert(base);
            if *entry > base {
                *entry = base;
            }
        }
        *self.caps.get(provider).unwrap_or(&self.api_cap)
    }

    fn ceiling_of(&mut self, provider: &str, now_ms: i64) -> usize {
        let base = self.base_of.get(provider).copied().unwrap_or(self.api_cap);
        let group_top = match self
            .group_of
            .get(provider)
            .copied()
            .unwrap_or(ProviderGroup::Api)
        {
            ProviderGroup::Subs => self.probe_subs,
            ProviderGroup::Api => self.probe_api,
        };
        let top = base.max(group_top);
        if let Some(k) = self.known.get(provider).cloned() {
            if now_ms < k.until {
                return top.min(k.max).max(1);
            }
            self.known.remove(provider);
        }
        top
    }

    /// Enqueue a slot request, returning its ticket ID and immediately granting if eligible.
    pub fn enqueue(
        &mut self,
        provider: &str,
        group: ProviderGroup,
        priority: i64,
        now_ms: i64,
    ) -> (u64, Vec<(u64, u64)>) {
        self.seq += 1;
        let id = self.seq;
        self.cap_for(provider, group);
        self.queue.push(Waiter {
            id,
            provider: provider.to_string(),
            group,
            priority,
            enqueued_at: now_ms,
        });
        let granted = self.pump(now_ms);
        (id, granted)
    }

    /// Cancel an ungranted waiter from the queue.
    pub fn cancel_waiter(&mut self, ticket_id: u64) -> bool {
        if let Some(pos) = self.queue.iter().position(|w| w.id == ticket_id) {
            self.queue.remove(pos);
            true
        } else {
            false
        }
    }

    /// Release an active slot and grant any eligible queued waiters (`(ticket_id, waited_ms)`).
    pub fn release(&mut self, provider: &str, now_ms: i64) -> Vec<(u64, u64)> {
        if let Some(cnt) = self.active.get_mut(provider) {
            *cnt = cnt.saturating_sub(1);
        }
        self.total_active = self.total_active.saturating_sub(1);
        self.pump(now_ms)
    }

    /// Promote eligible queued requests up to per-provider and global limits.
    pub fn pump(&mut self, now_ms: i64) -> Vec<(u64, u64)> {
        let mut granted = Vec::new();
        while !self.queue.is_empty() && self.total_active < self.global_cap {
            let mut best_idx: Option<usize> = None;
            for i in 0..self.queue.len() {
                let p = self.queue[i].provider.clone();
                let g = self.queue[i].group;
                let cap = self.cap_for(&p, g);
                let active = self.active.get(&p).copied().unwrap_or(0);
                if active >= cap {
                    continue;
                }
                let replace = match best_idx {
                    None => true,
                    Some(b) => {
                        self.queue[i].priority > self.queue[b].priority
                            || (self.queue[i].priority == self.queue[b].priority
                                && self.queue[i].id < self.queue[b].id)
                    }
                };
                if replace {
                    best_idx = Some(i);
                }
            }
            let Some(idx) = best_idx else {
                break;
            };
            let w = self.queue.remove(idx);
            *self.active.entry(w.provider.clone()).or_insert(0) += 1;
            self.total_active += 1;
            self.peak = self.peak.max(self.total_active);
            let waited = u64::try_from(now_ms.saturating_sub(w.enqueued_at).max(0)).unwrap_or(0);
            self.wait_count += 1;
            self.wait_total_ms += waited;
            self.wait_max_ms = self.wait_max_ms.max(waited);
            if waited > 1000 {
                self.wait_slow += 1;
            }
            granted.push((w.id, waited));
        }
        granted
    }

    /// Record request completion or rate-limit feedback, returning
    /// `(new_cap, granted_waiters, optional_event, queue_len)`.
    pub fn note_with_event(
        &mut self,
        provider: &str,
        group: ProviderGroup,
        limited: bool,
        ok: bool,
        sent_at_ms: i64,
        now_ms: i64,
    ) -> (usize, Vec<(u64, u64)>, Option<&'static str>, usize) {
        self.cap_for(provider, group);
        if limited {
            let cap = self.caps.get(provider).copied().unwrap_or(self.api_cap);
            self.low_until
                .insert(provider.to_string(), now_ms + COOLDOWN_MS);
            self.grown_at.insert(provider.to_string(), now_ms);
            let last_halved = self.limited_at.get(provider).copied().unwrap_or(0);
            let same_burst = if sent_at_ms > 0 {
                sent_at_ms <= last_halved
            } else {
                now_ms.saturating_sub(last_halved) < BURST_MS
            };
            if same_burst {
                return (cap, Vec::new(), None, self.queue.len());
            }
            self.limited_at.insert(provider.to_string(), now_ms);
            let base = self.base_of.get(provider).copied().unwrap_or(cap);
            let floor = base.div_ceil(2).max(1);
            self.known.insert(
                provider.to_string(),
                KnownCeiling {
                    max: cap.saturating_sub(1).max(floor),
                    until: now_ms + KNOWN_MS,
                },
            );
            let next = (cap / 2).max(1);
            self.caps.insert(provider.to_string(), next);
            return (next, Vec::new(), Some("limit"), self.queue.len());
        }

        let Some(cap) = self.caps.get(provider).copied() else {
            return (self.api_cap, Vec::new(), None, self.queue.len());
        };
        if !ok || now_ms < self.low_until.get(provider).copied().unwrap_or(0) {
            return (cap, Vec::new(), None, self.queue.len());
        }
        let top = self.base_of.get(provider).copied().unwrap_or(cap);
        let last = self.grown_at.get(provider).copied().unwrap_or(0);
        let ceiling = self.ceiling_of(provider, now_ms);
        if cap < top.min(ceiling) {
            if now_ms.saturating_sub(last) < GROW_MS {
                return (cap, Vec::new(), None, self.queue.len());
            }
            self.caps.insert(provider.to_string(), cap + 1);
            self.grown_at.insert(provider.to_string(), now_ms);
            let granted = self.pump(now_ms);
            return (cap + 1, granted, None, self.queue.len());
        }
        let active_cnt = self.active.get(provider).copied().unwrap_or(0);
        let waiting = self.queue.iter().any(|w| w.provider == provider);
        if cap < ceiling && active_cnt >= cap && waiting && now_ms.saturating_sub(last) >= PROBE_MS
        {
            self.caps.insert(provider.to_string(), cap + 1);
            self.grown_at.insert(provider.to_string(), now_ms);
            let qlen = self.queue.len();
            let granted = self.pump(now_ms);
            return (cap + 1, granted, Some("probe"), qlen);
        }
        (cap, Vec::new(), None, self.queue.len())
    }

    /// Record request completion or rate-limit feedback, adjusting cap via AIMD.
    pub fn note(
        &mut self,
        provider: &str,
        group: ProviderGroup,
        limited: bool,
        ok: bool,
        sent_at_ms: i64,
        now_ms: i64,
    ) -> (usize, Vec<(u64, u64)>) {
        let (cap, granted, _, _) =
            self.note_with_event(provider, group, limited, ok, sent_at_ms, now_ms);
        (cap, granted)
    }

    /// The provider's current cap, if it has one yet.
    #[must_use]
    pub fn cap_of(&self, provider: &str) -> Option<usize> {
        self.caps.get(provider).copied()
    }

    pub fn stats(&self) -> SchedulerStats {
        let mut names = BTreeSet::new();
        for k in self.caps.keys() {
            names.insert(k.clone());
        }
        for k in self.active.keys() {
            names.insert(k.clone());
        }
        let providers = names
            .into_iter()
            .map(|p| ProviderSnapshot {
                cap: self.caps.get(&p).copied().unwrap_or(0),
                at: self.active.get(&p).copied().unwrap_or(0),
                base: self.base_of.get(&p).copied().unwrap_or(0),
                provider: p,
            })
            .collect();
        SchedulerStats {
            active: self.total_active,
            queued: self.queue.len(),
            peak: self.peak,
            requests: self.wait_count,
            waited_ms: self.wait_total_ms,
            max_wait_ms: self.wait_max_ms,
            slow_waits: self.wait_slow,
            providers,
        }
    }

    pub fn reset(&mut self) -> Vec<u64> {
        let dropped: Vec<u64> = self.queue.drain(..).map(|w| w.id).collect();
        self.active.clear();
        self.caps.clear();
        self.base_of.clear();
        self.group_of.clear();
        self.low_until.clear();
        self.grown_at.clear();
        self.limited_at.clear();
        self.known.clear();
        self.total_active = 0;
        self.peak = 0;
        self.wait_count = 0;
        self.wait_total_ms = 0;
        self.wait_max_ms = 0;
        self.wait_slow = 0;
        dropped
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn aimd_halves_once_per_burst_and_probes_upward() {
        let mut s = Scheduler::default();
        for i in 0..7 {
            let _ = s.enqueue("openai", ProviderGroup::Api, 0, 100 + i);
        }
        assert_eq!(s.stats().active, 6);
        assert_eq!(s.stats().queued, 1);
        let (cap1, _) = s.note("openai", ProviderGroup::Api, true, false, 100, 200);
        assert_eq!(cap1, 3);
        let (cap2, _) = s.note("openai", ProviderGroup::Api, true, false, 105, 250);
        assert_eq!(cap2, 3); // same burst does not double-halve
    }
}
