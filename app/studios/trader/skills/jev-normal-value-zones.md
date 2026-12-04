---
id: jev-normal-value-zones
title: Normal Price Baselines & Value Area Reference
use: How JEV compares live price against 24h mean/z-score, 4h/7d percentiles, and Volume Profile VAL/POC/VAH.
sources: Trading/Beta.Derneff.Strategie.docx §3, §5 · Zenith JEV System-1 Design
license: Own
---

# Normal Price Baselines & Value Area Reference

## Multi-Horizon Anchors
1. **24h Normal (`mean_24h`, `zscore_24h`, `pct_24h`)**:
   - `zscore_24h <= -0.75` or `pct_24h <= 35%` = **Below Normal (Discount)**.
   - `-0.5` to `+0.5` = **Normal / Fair Value**.
   - `zscore_24h >= +0.75` or `pct_24h >= 70%` = **Above Normal (Premium — sell zone, not buy zone)**.
2. **Volume Profile (`val_prev`, `poc_prev`, `vah_prev`)**:
   - **VAL (Value Area Low)**: institutional discount edge — prime buy-low reaction zone.
   - **POC (Point of Control)**: fair value magnet — natural first mean-reversion target.
   - **VAH (Value Area High)**: premium edge — prime sell-high / take-profit zone.
3. **4h & 45m Timing (`pct_4h`, `range_pos_pct`)**:
   - Used to time the exact 10-second dip bounce inside a discounted 24h/VAL setup, and to spot exhaustion at the top of a rally.
