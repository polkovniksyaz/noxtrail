// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright 2026 polkovniksyaz
//! Validation for links delivered by the desktop's default browser handler.

pub fn parse(input: &str) -> Option<url::Url> {
    if input.len() > 16_384
        || input.bytes().any(|byte| byte.is_ascii_control() || matches!(byte, b' ' | b'"'))
    {
        return None;
    }

    let url = url::Url::parse(input).ok()?;
    if !matches!(url.scheme(), "http" | "https")
        || !input.get(url.scheme().len()..)?.starts_with("://")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return None;
    }
    Some(url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_accepts_an_explicit_web_url() {
        assert_eq!(
            parse("HTTPS://example.test/a?b=%20&x=3").unwrap().as_str(),
            "https://example.test/a?b=%20&x=3"
        );
        for invalid in [
            "file:///C:/Windows", "javascript:alert(1)", "https:example.test",
            "https://", "https://user:password@example.test/", "https://example.test/\" --flag",
            "https://example.test/a\r\n",
        ] {
            assert!(parse(invalid).is_none(), "{invalid:?}");
        }
    }
}
