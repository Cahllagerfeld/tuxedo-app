//! Rendering only. Views build elements from the state they are given and report what the
//! person does as actions; they do no I/O and never touch the session.

pub mod empty;
pub mod fields;
pub mod layout;
pub mod notice;
pub mod row;
pub mod sidebar;
pub mod style;
