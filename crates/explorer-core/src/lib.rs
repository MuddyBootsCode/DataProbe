//! Read-only Lance exploration shared by desktop and HTTP hosts.
pub mod etl;
pub mod expand;
pub mod fixture;
pub mod model;
pub mod query;
pub mod service;
pub mod source;
pub mod values;

pub use service::Service;
