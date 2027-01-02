//! FHIR's `id` grammar, for the code that writes a resource id into a URL path.

/// Whether `id` matches the FHIR `id` grammar `[A-Za-z0-9\-\.]{1,64}`. Such an
/// id holds no `/`, `?`, `#`, `$` or space, so it is one path segment wherever
/// it is written: a percent-decoded path segment that passes can't re-target
/// or break a sub-request URI.
#[must_use]
pub fn is_fhir_id(id: &str) -> bool {
    (1..=64).contains(&id.len())
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'.')
}

#[cfg(test)]
mod tests {
    use super::is_fhir_id;

    #[test]
    fn fhir_ids_are_alphanumerics_dashes_and_dots_up_to_64() {
        assert!(is_fhir_id("doc-1.2"));
        assert!(is_fhir_id(&"a".repeat(64)));
        assert!(!is_fhir_id(""));
        assert!(!is_fhir_id(&"a".repeat(65)));
        assert!(!is_fhir_id("doc-1/_history/1"));
        assert!(!is_fhir_id("doc-1/$everything"));
        assert!(!is_fhir_id("doc-1?_summary=true"));
        assert!(!is_fhir_id("doc-1#fragment"));
        assert!(!is_fhir_id("doc_1"));
    }
}
