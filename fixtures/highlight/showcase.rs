use std::collections::HashMap;

#[derive(Debug, Clone)]
pub struct Config {
    pub name: String,
    pub retries: u32,
    values: HashMap<String, String>,
}

impl Config {
    /// Reads `name` from the environment, or `default`.
    pub fn from_env(name: &str, default: &str) -> Self {
        let name = std::env::var(name).unwrap_or_else(|_| default.to_owned());
        Self { name, retries: 3, values: HashMap::new() }
    }

    pub fn get(&self, key: &str) -> Option<&str> {
        self.values.get(key).map(String::as_str)
    }
}
