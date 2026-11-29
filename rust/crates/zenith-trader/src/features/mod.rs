//! Chart features computed from closed bars and finished daily profiles (roadmap phase 2).
//!
//! Nothing here reads a bar that hasn't closed or a profile of a day that hasn't ended, so a feature at
//! time T is the same whether the data stops at T or runs on (the look-ahead check in the tests).

pub mod fvg;
pub mod indicators;
pub mod levels;
pub mod zones;
