//! Server-side sanitization of HTML message bodies.
//!
//! A message body is hostile input: it may carry scripts, event handlers, forms, iframes or
//! remote resources that would leak the reader to the sender. The body is cleaned here, before
//! it is stored in the API response; the web UI renders the result in a sandboxed iframe as a
//! second layer.

use std::borrow::Cow;
use std::collections::{BTreeMap, HashSet};

const MAX_STYLE_BYTES: usize = 32 * 1024;
const MAX_DECL_VALUE_BYTES: usize = 512;
const MAX_SELECTOR_BYTES: usize = 256;

fn email_builder() -> ammonia::Builder<'static> {
    let mut builder = ammonia::Builder::default();
    builder
        .add_tags(["center", "font"])
        .add_clean_content_tags(["title", "noscript", "template"])
        .add_generic_attributes(["style", "class", "dir", "role"])
        .add_tag_attributes(
            "table",
            [
                "align",
                "bgcolor",
                "border",
                "cellpadding",
                "cellspacing",
                "width",
                "height",
            ],
        )
        .add_tag_attributes("img", ["width", "height", "align", "border"])
        .add_tag_attributes("font", ["color", "face", "size"])
        .link_rel(Some("noopener noreferrer"))
        .set_tag_attribute_value("a", "target", "_blank");
    for tag in ["tr", "td", "th", "tbody", "thead", "tfoot"] {
        builder.add_tag_attributes(
            tag,
            [
                "align", "valign", "bgcolor", "width", "height", "colspan", "rowspan",
            ],
        );
    }
    for tag in ["div", "p", "h1", "h2", "h3", "h4", "h5", "h6", "hr"] {
        builder.add_tag_attributes(tag, ["align", "width"]);
    }
    builder
}

/// Remove everything dangerous from an HTML body and force links to open safely:
/// no scripts, event handlers, forms, iframes or remote resources (`src`, `srcset`,
/// `background`, CSS `url()`), no `cid:` images. Links keep `rel="noopener noreferrer"`
/// and `target="_blank"`.
///
/// Images lose every source: remote and `cid:` sources must not be fetched, and inline
/// images are offered to the reader as downloadable attachments instead.
pub(crate) fn sanitize_html(input: &str) -> String {
    let (css, body_input) = extract_and_sanitize_styles(input);
    let clean_body = email_builder()
        .attribute_filter(strip_remote)
        .clean(&body_input)
        .to_string();
    prepend_style(css, clean_body)
}

/// Images are either owner-resolved CID URLs or explicitly opted-in HTTPS resources.
/// No arbitrary relative URL from a message is admitted into the application origin.
pub(crate) fn sanitize_mail_html(
    input: &str,
    inline: &BTreeMap<String, String>,
    remote: bool,
) -> String {
    let inline = inline.clone();
    let (css, body_input) = extract_and_sanitize_styles(input);
    let clean_body = email_builder()
        .url_schemes(HashSet::from(["https", "http", "mailto", "cid"]))
        .attribute_filter(move |element, attribute, value| {
            if attribute == "src" && element == "img" {
                if let Some(cid) = value.strip_prefix("cid:") {
                    return inline.get(cid).map(|url| Cow::Owned(url.clone()));
                }
                return (remote
                    && url::Url::parse(value).is_ok_and(|url| {
                        url.scheme() == "https"
                            && url.username().is_empty()
                            && url.password().is_none()
                    }))
                .then_some(Cow::Borrowed(value));
            }
            if attribute == "href" && value.to_ascii_lowercase().starts_with("cid:") {
                return None;
            }
            strip_remote(element, attribute, value)
        })
        .clean(&body_input)
        .to_string();
    prepend_style(css, clean_body)
}

fn prepend_style(css: String, body: String) -> String {
    if css.is_empty() {
        body
    } else {
        format!("<style>{css}</style>{body}")
    }
}

/// Attribute-level filter: drop remote sources and sanitize inline `style` attributes.
fn strip_remote<'u>(_element: &str, attribute: &str, value: &'u str) -> Option<Cow<'u, str>> {
    match attribute.to_ascii_lowercase().as_str() {
        "src" | "srcset" | "background" => None,
        "style" => sanitize_inline_style(value).map(Cow::Owned),
        _ => Some(Cow::Borrowed(value)),
    }
}

fn strip_css_comments(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(start) = rest.find("/*") {
        out.push_str(&rest[..start]);
        match rest[start + 2..].find("*/") {
            Some(end) => {
                out.push(' ');
                rest = &rest[start + 2 + end + 2..];
            }
            None => return out,
        }
    }
    out.push_str(rest);
    out
}

fn has_blocked_css_construct(raw: &str, max_len: usize) -> bool {
    if raw.is_empty() || raw.len() > max_len {
        return true;
    }
    if raw.chars().any(|ch| {
        ch == '\\'
            || ch == '<'
            || ch == '>'
            || ch == '{'
            || ch == '}'
            || (ch.is_control() && ch != '\t')
    }) {
        return true;
    }
    let compact: String = raw
        .chars()
        .filter(|ch| !ch.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect();
    [
        "url(",
        "image-set(",
        "expression(",
        "javascript:",
        "vbscript:",
        "data:",
        "@import",
        "behavior",
        "-moz-binding",
        "attr(",
    ]
    .iter()
    .any(|pat| compact.contains(pat))
}

fn is_allowed_css_prop(prop: &str) -> bool {
    matches!(
        prop,
        "color"
            | "font"
            | "font-family"
            | "font-size"
            | "font-style"
            | "font-weight"
            | "font-variant"
            | "line-height"
            | "letter-spacing"
            | "word-spacing"
            | "text-align"
            | "text-decoration"
            | "text-decoration-color"
            | "text-decoration-line"
            | "text-decoration-style"
            | "text-indent"
            | "text-transform"
            | "white-space"
            | "word-break"
            | "word-wrap"
            | "overflow-wrap"
            | "hyphens"
            | "direction"
            | "unicode-bidi"
            | "vertical-align"
            | "display"
            | "box-sizing"
            | "width"
            | "min-width"
            | "max-width"
            | "height"
            | "min-height"
            | "max-height"
            | "margin"
            | "margin-top"
            | "margin-right"
            | "margin-bottom"
            | "margin-left"
            | "padding"
            | "padding-top"
            | "padding-right"
            | "padding-bottom"
            | "padding-left"
            | "overflow"
            | "overflow-x"
            | "overflow-y"
            | "float"
            | "clear"
            | "visibility"
            | "opacity"
            | "object-fit"
            | "flex"
            | "flex-direction"
            | "flex-wrap"
            | "flex-grow"
            | "flex-shrink"
            | "flex-basis"
            | "align-items"
            | "align-self"
            | "justify-content"
            | "gap"
            | "row-gap"
            | "column-gap"
            | "background"
            | "background-color"
            | "border"
            | "border-top"
            | "border-right"
            | "border-bottom"
            | "border-left"
            | "border-width"
            | "border-style"
            | "border-color"
            | "border-top-width"
            | "border-right-width"
            | "border-bottom-width"
            | "border-left-width"
            | "border-top-style"
            | "border-right-style"
            | "border-bottom-style"
            | "border-left-style"
            | "border-top-color"
            | "border-right-color"
            | "border-bottom-color"
            | "border-left-color"
            | "border-radius"
            | "border-top-left-radius"
            | "border-top-right-radius"
            | "border-bottom-right-radius"
            | "border-bottom-left-radius"
            | "border-collapse"
            | "border-spacing"
            | "outline"
            | "box-shadow"
            | "table-layout"
            | "empty-cells"
            | "caption-side"
            | "list-style"
            | "list-style-type"
            | "list-style-position"
    )
}

fn sanitize_inline_style(raw: &str) -> Option<String> {
    let cleaned = strip_css_comments(raw);
    let mut decls = Vec::new();
    for item in cleaned.split(';') {
        let Some((prop_raw, val_raw)) = item.split_once(':') else {
            continue;
        };
        let prop = prop_raw.trim().to_ascii_lowercase();
        let val = val_raw.trim();
        if !is_allowed_css_prop(&prop) || has_blocked_css_construct(val, MAX_DECL_VALUE_BYTES) {
            continue;
        }
        decls.push(format!("{prop}: {val}"));
    }
    (!decls.is_empty()).then(|| decls.join("; "))
}

fn sanitize_selector_list(raw: &str) -> Option<String> {
    let selectors: Vec<&str> = raw
        .split(',')
        .map(str::trim)
        .filter(|sel| {
            !sel.is_empty()
                && !sel.contains('@')
                && !sel.contains(';')
                && !has_blocked_css_construct(sel, MAX_SELECTOR_BYTES)
        })
        .collect();
    (!selectors.is_empty()).then(|| selectors.join(", "))
}

fn sanitize_stylesheet_rules(css: &str, out: &mut String) {
    let bytes = css.as_bytes();
    let mut i = 0;
    let mut start = 0;
    while i < bytes.len() && out.len() < MAX_STYLE_BYTES {
        match bytes[i] {
            b';' => {
                // Skip standalone top-level statements like @import / @charset.
                start = i + 1;
                i += 1;
            }
            b'{' => {
                let header = css[start..i].trim();
                let mut depth = 1usize;
                let body_start = i + 1;
                i += 1;
                while i < bytes.len() && depth > 0 {
                    match bytes[i] {
                        b'{' => depth += 1,
                        b'}' => depth -= 1,
                        _ => {}
                    }
                    i += 1;
                }
                if depth != 0 {
                    break;
                }
                let body = &css[body_start..i - 1];
                start = i;
                if let Some(rest_at) = header.strip_prefix('@') {
                    let at_name = rest_at
                        .split(|c: char| c.is_whitespace() || c == '(')
                        .next()
                        .unwrap_or("")
                        .to_ascii_lowercase();
                    if at_name == "media"
                        && !header.contains(';')
                        && !has_blocked_css_construct(header, MAX_SELECTOR_BYTES)
                    {
                        let mut inner = String::new();
                        sanitize_stylesheet_rules(body, &mut inner);
                        let inner_trimmed = inner.trim();
                        if !inner_trimmed.is_empty()
                            && out.len() + header.len() + inner_trimmed.len() + 6 <= MAX_STYLE_BYTES
                        {
                            out.push_str(header);
                            out.push_str(" { ");
                            out.push_str(inner_trimmed);
                            out.push_str(" }\n");
                        }
                    }
                    continue;
                }
                if let (Some(sel), Some(decls)) =
                    (sanitize_selector_list(header), sanitize_inline_style(body))
                {
                    let rule_len = sel.len() + decls.len() + 6;
                    if out.len() + rule_len <= MAX_STYLE_BYTES {
                        out.push_str(&sel);
                        out.push_str(" { ");
                        out.push_str(&decls);
                        out.push_str(" }\n");
                    }
                }
            }
            _ => i += 1,
        }
    }
}

fn extract_and_sanitize_styles(input: &str) -> (String, String) {
    let lower = input.to_ascii_lowercase();
    let mut html_out = String::with_capacity(input.len());
    let mut css_out = String::new();
    let mut cursor = 0usize;

    while let Some(rel_start) = lower[cursor..].find("<style") {
        let tag_start = cursor + rel_start;
        let after_kw = tag_start + "<style".len();
        let next_ch = lower.as_bytes().get(after_kw).copied();
        if !matches!(next_ch, Some(b'>' | b' ' | b'\t' | b'\r' | b'\n' | b'/')) {
            html_out.push_str(&input[cursor..after_kw]);
            cursor = after_kw;
            continue;
        }
        html_out.push_str(&input[cursor..tag_start]);
        let Some(gt_rel) = lower[after_kw..].find('>') else {
            cursor = input.len();
            break;
        };
        let content_start = after_kw + gt_rel + 1;
        let Some(end_rel) = lower[content_start..].find("</style") else {
            cursor = input.len();
            break;
        };
        let content_end = content_start + end_rel;
        let stripped_css = strip_css_comments(&input[content_start..content_end]);
        sanitize_stylesheet_rules(&stripped_css, &mut css_out);
        let close_tag_search = content_end + "</style".len();
        if let Some(close_gt) = lower[close_tag_search..].find('>') {
            cursor = close_tag_search + close_gt + 1;
        } else {
            cursor = input.len();
            break;
        }
    }
    if cursor < input.len() {
        html_out.push_str(&input[cursor..]);
    }
    (css_out.trim().to_owned(), html_out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn personal_images_require_owner_mapping_or_explicit_remote_opt_in() {
        let inline = BTreeMap::from([(
            "known@example.org".into(),
            "/api/v1/mail/messages/m/parts/b".into(),
        )]);
        let input = "<img src=\"cid:known@example.org\"><img src=\"cid:foreign@example.org\"><img src=\"/api/private\"><img src=\"https://example.org/image.png\" srcset=\"https://example.org/other.png\">";
        let private = sanitize_mail_html(input, &inline, false);
        assert!(
            private.contains("/api/v1/mail/messages/m/parts/b"),
            "{private}"
        );
        assert!(!private.contains("foreign"));
        assert!(!private.contains("/api/private"));
        assert!(!private.contains("https://"));
        let allowed = sanitize_mail_html(input, &inline, true);
        assert!(allowed.contains("https://example.org/image.png"));
        assert!(!allowed.contains("srcset"));
    }

    #[test]
    fn script_is_removed() {
        let clean = sanitize_html("<p>hi</p><script>alert(1)</script>");
        assert_eq!(clean, "<p>hi</p>");
    }

    #[test]
    fn event_handler_is_removed() {
        let clean =
            sanitize_html("<img src=\"https://example.com/x.png\" onerror=\"alert(1)\" alt=\"x\">");
        assert!(!clean.contains("onerror"), "{clean}");
        assert!(!clean.contains("alert"), "{clean}");
    }

    #[test]
    fn remote_image_is_stripped() {
        let clean = sanitize_html(
            "<img src=\"https://tracker.example.com/open.png\" srcset=\"https://cdn.example.com/x.png 2x\" alt=\"logo\">",
        );
        assert!(!clean.contains("http"), "{clean}");
        assert!(!clean.contains("src"), "{clean}");
        assert!(clean.contains("alt=\"logo\""), "{clean}");
    }

    #[test]
    fn cid_image_is_stripped() {
        let clean = sanitize_html("<img src=\"cid:part1@example.org\" alt=\"inline\">");
        assert!(!clean.contains("cid:"), "{clean}");
        assert!(!clean.contains("src"), "{clean}");
    }

    #[test]
    fn css_url_is_stripped() {
        let clean =
            sanitize_html("<div style=\"background:url(https://tracker.example.com/x)\">a</div>");
        assert!(!clean.contains("url("), "{clean}");
        assert!(!clean.contains("tracker.example.com"), "{clean}");
    }

    #[test]
    fn form_and_iframe_are_stripped() {
        let clean = sanitize_html(
            "<form action=\"https://example.com/steal\"><input name=\"pw\"></form><iframe src=\"https://example.com\"></iframe>",
        );
        assert!(!clean.contains("form"), "{clean}");
        assert!(!clean.contains("input"), "{clean}");
        assert!(!clean.contains("iframe"), "{clean}");
    }

    #[test]
    fn javascript_link_is_stripped() {
        let clean = sanitize_html("<a href=\"javascript:alert(1)\">click</a>");
        assert!(!clean.contains("javascript:"), "{clean}");
    }

    #[test]
    fn links_open_safely() {
        let clean = sanitize_html("<a href=\"https://example.org/docs\">docs</a>");
        assert!(
            clean.contains("href=\"https://example.org/docs\""),
            "{clean}"
        );
        assert!(clean.contains("rel=\"noopener noreferrer\""), "{clean}");
        assert!(clean.contains("target=\"_blank\""), "{clean}");
    }

    #[test]
    fn title_noscript_and_template_text_are_dropped() {
        let clean = sanitize_mail_html(
            "<html><head><title>Leaked Subject</title></head><body><noscript>Enable JS</noscript><template><p>Hidden</p></template><p>Body</p></body></html>",
            &BTreeMap::new(),
            false,
        );
        assert!(!clean.contains("Leaked Subject"), "{clean}");
        assert!(!clean.contains("Enable JS"), "{clean}");
        assert!(!clean.contains("Hidden"), "{clean}");
        assert!(clean.contains("<p>Body</p>"), "{clean}");
    }

    #[test]
    fn safe_styles_classes_and_table_attributes_survive_while_unsafe_css_is_stripped() {
        let input = concat!(
            "<style>",
            "@import url(https://evil.example/a.css);",
            "@font-face { src: url(https://evil.example/font.woff2); }",
            ".header-logo img { height: 50px; background: u r l(https://evil.example/t); }",
            "@media (max-width: 600px) { .wrap { width: 100%; position: fixed; } }",
            "</style>",
            "<table class=\"wrap\" bgcolor=\"#fafafa\" cellpadding=\"12\" align=\"center\">",
            "<tr><td style=\"color: #2e2e2e; padding: 16px; position: fixed; background-image: url(https://evil.example/bg)\">",
            "<div class=\"header-logo\"><img src=\"https://gitlab.example/logo.png\" height=\"50\"></div>",
            "</td></tr></table>",
        );
        let clean = sanitize_mail_html(input, &BTreeMap::new(), true);
        assert!(clean.contains("<style>"), "{clean}");
        assert!(
            clean.contains(".header-logo img { height: 50px }"),
            "{clean}"
        );
        assert!(
            clean.contains("@media (max-width: 600px) { .wrap { width: 100% } }"),
            "{clean}"
        );
        assert!(!clean.contains("evil.example"), "{clean}");
        assert!(!clean.contains("@import"), "{clean}");
        assert!(!clean.contains("@font-face"), "{clean}");
        assert!(!clean.contains("position"), "{clean}");
        assert!(!clean.contains("background-image"), "{clean}");
        assert!(clean.contains("bgcolor=\"#fafafa\""), "{clean}");
        assert!(clean.contains("cellpadding=\"12\""), "{clean}");
        assert!(clean.contains("align=\"center\""), "{clean}");
        assert!(
            clean.contains("style=\"color: #2e2e2e; padding: 16px\""),
            "{clean}"
        );
        assert!(clean.contains("class=\"header-logo\""), "{clean}");
        assert!(clean.contains("height=\"50\""), "{clean}");
    }

    #[test]
    fn obfuscated_css_urls_and_breakout_are_blocked() {
        let input = concat!(
            "<style>.bad { background: \\75rl(https://evil.example/x); } .x</style><script>alert(1)</script> { color: red; }</style>",
            "<p style=\"color: red; background: u\\72l(https://evil.example/p); behavior: url(#default)\">ok</p>",
        );
        let clean = sanitize_html(input);
        assert!(!clean.contains("evil.example"), "{clean}");
        assert!(!clean.contains("<script"), "{clean}");
        assert!(!clean.contains("alert(1)"), "{clean}");
        assert!(!clean.contains("behavior"), "{clean}");
        assert!(clean.contains("style=\"color: red\""), "{clean}");
    }
}
