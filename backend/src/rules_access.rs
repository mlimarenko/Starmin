//! Global and per-user access policy for personal webmail delivery rules.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use sqlx::{Executor, PgPool, Postgres};
use utoipa::ToSchema;

use crate::error::{AppError, AppResult};

const MAX_USERNAME_BYTES: usize = 320;
const MAX_OVERRIDES: usize = 1000;

/// One user-specific exception overriding the default webmail delivery rules policy.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct RulesAccessOverride {
    pub(crate) username: String,
    pub(crate) allowed: bool,
}

/// Access policy governing whether webmail users may manage personal delivery rules.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub(crate) struct RulesAccessPolicy {
    pub(crate) default_allowed: bool,
    #[serde(default)]
    pub(crate) overrides: Vec<RulesAccessOverride>,
}

/// Canonical normalized form for matching and storing a user's binding username.
pub(crate) fn normalize_username(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > MAX_USERNAME_BYTES
        || trimmed
            .chars()
            .any(|ch| ch.is_whitespace() || ch.is_control())
    {
        return Err(AppError::invalid(
            "rules.invalid_user",
            "User identifier must be 1..=320 non-whitespace characters",
        ));
    }
    Ok(trimmed.to_lowercase())
}

/// Load the current policy and sorted override list.
pub(crate) async fn load(pool: &PgPool) -> AppResult<RulesAccessPolicy> {
    let default_allowed = sqlx::query_scalar::<_, Option<bool>>(
        "SELECT default_allowed FROM webmail_rules_policy WHERE id = 1",
    )
    .fetch_optional(pool)
    .await?
    .flatten()
    .unwrap_or(true);

    let rows = sqlx::query_as::<_, (String, bool)>(
        "SELECT username, allowed FROM webmail_rules_overrides ORDER BY username ASC",
    )
    .fetch_all(pool)
    .await?;

    let overrides = rows
        .into_iter()
        .map(|(username, allowed)| RulesAccessOverride { username, allowed })
        .collect();

    Ok(RulesAccessPolicy {
        default_allowed,
        overrides,
    })
}

fn validate_policy(policy: &RulesAccessPolicy) -> AppResult<Vec<RulesAccessOverride>> {
    if policy.overrides.len() > MAX_OVERRIDES {
        return Err(AppError::invalid(
            "rules.too_many_overrides",
            "At most 1000 user overrides are supported",
        ));
    }
    let mut seen = BTreeSet::new();
    let mut normalized = Vec::with_capacity(policy.overrides.len());
    for entry in &policy.overrides {
        let username = normalize_username(&entry.username)?;
        if !seen.insert(username.clone()) {
            return Err(AppError::invalid(
                "rules.duplicate_user",
                "Duplicate user override in rules access policy",
            ));
        }
        normalized.push(RulesAccessOverride {
            username,
            allowed: entry.allowed,
        });
    }
    normalized.sort_by(|left, right| left.username.cmp(&right.username));
    Ok(normalized)
}

/// Atomically replace the rules access policy and all user overrides.
pub(crate) async fn save(
    pool: &PgPool,
    policy: &RulesAccessPolicy,
) -> AppResult<RulesAccessPolicy> {
    let normalized = validate_policy(policy)?;
    let mut tx = pool.begin().await?;

    sqlx::query(
        "INSERT INTO webmail_rules_policy (id, default_allowed, updated_at) VALUES (1, $1, now()) \
         ON CONFLICT (id) DO UPDATE SET default_allowed = excluded.default_allowed, updated_at = now()",
    )
    .bind(policy.default_allowed)
    .execute(&mut *tx)
    .await?;

    sqlx::query("DELETE FROM webmail_rules_overrides")
        .execute(&mut *tx)
        .await?;

    for entry in &normalized {
        sqlx::query(
            "INSERT INTO webmail_rules_overrides (username, allowed, updated_at) VALUES ($1, $2, now())",
        )
        .bind(&entry.username)
        .bind(entry.allowed)
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;
    Ok(RulesAccessPolicy {
        default_allowed: policy.default_allowed,
        overrides: normalized,
    })
}

/// Whether `username` may access personal delivery rules under the active policy.
pub(crate) async fn is_allowed<'e, E>(executor: E, username: &str) -> AppResult<bool>
where
    E: Executor<'e, Database = Postgres>,
{
    let normalized = username.trim().to_lowercase();
    let allowed = sqlx::query_scalar::<_, bool>(
        "SELECT COALESCE(\
            (SELECT allowed FROM webmail_rules_overrides WHERE username = $1),\
            (SELECT default_allowed FROM webmail_rules_policy WHERE id = 1),\
            true\
        )",
    )
    .bind(&normalized)
    .fetch_one(executor)
    .await?;
    Ok(allowed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_username_trims_lowercases_and_rejects_invalid() {
        assert_eq!(
            normalize_username("  Alice@Example.ORG ").unwrap(),
            "alice@example.org"
        );
        assert_eq!(normalize_username("alice").unwrap(), "alice");
        for bad in ["", "   ", "alice smith", "alice\n@example.org"] {
            assert_eq!(
                normalize_username(bad).unwrap_err().code(),
                "rules.invalid_user"
            );
        }
        let oversized = "a".repeat(MAX_USERNAME_BYTES + 1);
        assert_eq!(
            normalize_username(&oversized).unwrap_err().code(),
            "rules.invalid_user"
        );
    }

    #[test]
    fn validate_policy_deduplicates_case_insensitively_and_sorts() {
        let duplicate = RulesAccessPolicy {
            default_allowed: false,
            overrides: vec![
                RulesAccessOverride {
                    username: "Alice@Example.org".into(),
                    allowed: true,
                },
                RulesAccessOverride {
                    username: "alice@example.org".into(),
                    allowed: false,
                },
            ],
        };
        assert_eq!(
            validate_policy(&duplicate).unwrap_err().code(),
            "rules.duplicate_user"
        );

        let valid = RulesAccessPolicy {
            default_allowed: false,
            overrides: vec![
                RulesAccessOverride {
                    username: "Bob".into(),
                    allowed: true,
                },
                RulesAccessOverride {
                    username: " alice@example.com ".into(),
                    allowed: false,
                },
            ],
        };
        let normalized = validate_policy(&valid).unwrap();
        assert_eq!(
            normalized,
            vec![
                RulesAccessOverride {
                    username: "alice@example.com".into(),
                    allowed: false,
                },
                RulesAccessOverride {
                    username: "bob".into(),
                    allowed: true,
                },
            ]
        );
    }

    #[test]
    fn validate_policy_enforces_override_cap() {
        let oversized = RulesAccessPolicy {
            default_allowed: true,
            overrides: (0..=MAX_OVERRIDES)
                .map(|index| RulesAccessOverride {
                    username: format!("user-{index}@example.org"),
                    allowed: false,
                })
                .collect(),
        };
        assert_eq!(
            validate_policy(&oversized).unwrap_err().code(),
            "rules.too_many_overrides"
        );
    }
}
