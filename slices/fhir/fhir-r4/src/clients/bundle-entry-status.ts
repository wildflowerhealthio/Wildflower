/**
 * A bundle entry's status line: the `"NNN Text"` a server echoes in an
 * entry's `response.status`, and the two sentinels an entry with no such
 * line is given. Reads, searches and writes sent as one `POST /` Bundle all
 * read their entries' statuses through it.
 *
 * @packageDocumentation
 */

/**
 * The status an entry gets when the server said nothing readable for it:
 * the request never got an answer, or the answer could not be read or held
 * no entry for it.
 */
const NO_RESPONSE_STATUS = 'No response'

/**
 * The status an entry gets when nothing was sent, so nothing was
 * written: a resource failed to encode before leaving the client, or the
 * request could not be made (its body did not encode, or its url is not
 * one).
 */
const NOT_SENT_STATUS = 'Not sent'

/**
 * The standard reason phrase of each HTTP status a FHIR server, or a proxy or
 * auth layer in front of one, can plausibly answer a `POST /` with.
 */
const REASON_PHRASES: Readonly<Record<number, string>> = {
  200: 'OK',
  201: 'Created',
  204: 'No Content',
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  408: 'Request Timeout',
  409: 'Conflict',
  412: 'Precondition Failed',
  413: 'Content Too Large',
  415: 'Unsupported Media Type',
  422: 'Unprocessable Entity',
  429: 'Too Many Requests',
  500: 'Internal Server Error',
  501: 'Not Implemented',
  502: 'Bad Gateway',
  503: 'Service Unavailable',
  504: 'Gateway Timeout',
}

/**
 * HTTP status `code` as `"NNN Text"`, the form an entry's `response.status`
 * takes, or the bare number when it has no phrase in {@link REASON_PHRASES}.
 */
const statusLine = (code: number): string => {
  const phrase = REASON_PHRASES[code]
  return phrase === undefined ? `${code}` : `${code} ${phrase}`
}

/**
 * The leading numeric HTTP code of a status line, or `NaN` when it has none
 * ({@link NO_RESPONSE_STATUS} and {@link NOT_SENT_STATUS}).
 */
const statusCode = (status: string): number => Number.parseInt(status, 10)

/** Whether HTTP status `code` is a success, a `2xx`. */
const successCode = (code: number): boolean => code >= 200 && code < 300

/**
 * Whether an `entry.response.status` string reports success — FHIR echoes the
 * HTTP status verbatim (`"200 OK"`, `"201 Created"`, `"404 Not Found"`), so we
 * read the leading three digits.
 */
const statusOk = (status: string): boolean => successCode(statusCode(status))

export { NO_RESPONSE_STATUS, NOT_SENT_STATUS, statusCode, statusLine, statusOk, successCode }
