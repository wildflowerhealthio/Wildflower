//! Where a Wildflower server registers OAuth clients: the authorization
//! server serves the RFC 7591 registration endpoint at
//! [`REGISTRATION_ENDPOINT_PATH`], and the FHIR server's SMART discovery
//! advertises it as `registration_endpoint`. The one place the path is
//! spelled.

/// The registration endpoint's path on the server's origin. Each client's
/// RFC 7592 configuration endpoint is this path with the client's id as one
/// more segment.
pub const REGISTRATION_ENDPOINT_PATH: &str = "/authorization/register";
