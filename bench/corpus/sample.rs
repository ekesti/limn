use std::collections::HashMap;
use std::fmt;
use std::time::{Duration, Instant};

/* Outer block comment /* with nested telemetry note */ still active. */

/// Supported eviction strategies for bounded in-memory segment caches.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EvictionPolicy {
    Lru,
    Fifo,
}

#[derive(Debug, Clone)]
pub struct CacheConfig {
    pub max_entries: usize,
    pub ttl: Duration,
    pub policy: EvictionPolicy,
    pub namespace: &'static str,
}

impl Default for CacheConfig {
    fn default() -> Self {
        Self {
            max_entries: 1024,
            ttl: Duration::from_secs(300),
            policy: EvictionPolicy::Lru,
            namespace: "default",
        }
    }
}

#[derive(Debug, Clone)]
pub struct Entry<'a, V> {
    pub key: &'a str,
    pub value: V,
    pub inserted_at: Instant,
    pub hits: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum CacheError {
    EmptyKey,
    ZeroCapacity,
}

impl fmt::Display for CacheError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::EmptyKey => write!(f, r#"cache error: key must not be """#),
            Self::ZeroCapacity => write!(f, "cache error: max_entries must be > 0"),
        }
    }
}

pub trait MetricsSink {
    fn record_hit(&mut self, namespace: &'static str);
    fn record_miss(&mut self, namespace: &'static str);
}

pub struct SegmentCache<'a, V, M: MetricsSink> {
    config: CacheConfig,
    entries: HashMap<String, Entry<'a, V>>,
    order: Vec<String>,
    metrics: M,
}

impl<'a, V: Clone, M: MetricsSink> SegmentCache<'a, V, M> {
    pub fn try_new(config: CacheConfig, metrics: M) -> Result<Self, CacheError> {
        if config.max_entries == 0 {
            return Err(CacheError::ZeroCapacity);
        }
        Ok(Self {
            entries: HashMap::with_capacity(config.max_entries),
            order: Vec::with_capacity(config.max_entries),
            config,
            metrics,
        })
    }

    pub fn get(&mut self, key: &str, now: Instant) -> Option<V> {
        if let Some(entry) = self.entries.get_mut(key) {
            if now.duration_since(entry.inserted_at) <= self.config.ttl {
                entry.hits += 1;
                let value = entry.value.clone();
                if self.config.policy == EvictionPolicy::Lru {
                    if let Some(pos) = self.order.iter().position(|k| k == key) {
                        let item = self.order.remove(pos);
                        self.order.push(item);
                    }
                }
                self.metrics.record_hit(self.config.namespace);
                return Some(value);
            }
        }
        self.entries.remove(key);
        self.metrics.record_miss(self.config.namespace);
        None
    }

    pub fn insert(&mut self, key: &'a str, value: V, now: Instant) -> Result<(), CacheError> {
        if key.is_empty() {
            return Err(CacheError::EmptyKey);
        }
        if !self.entries.contains_key(key) && self.entries.len() >= self.config.max_entries {
            if let Some(oldest) = self.order.first().cloned() {
                self.order.remove(0);
                self.entries.remove(&oldest);
            }
        }
        let owned = key.to_owned();
        self.order.retain(|k| k != key);
        self.order.push(owned.clone());
        self.entries.insert(
            owned,
            Entry {
                key,
                value,
                inserted_at: now,
                hits: 0,
            },
        );
        Ok(())
    }

    pub fn format_banner(&self) -> String {
        let banner = r#"{"status":"ok","unit":"bytes"}"#;
        format!("[{}] count={} spec={banner}", self.config.namespace, self.entries.len())
    }
}
