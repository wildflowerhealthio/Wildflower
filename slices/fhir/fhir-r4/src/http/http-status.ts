/**
 * The HTTP status of a FHIR interaction, as its status line: the `"NNN Text"`
 * a server answers any request with, and echoes in a Bundle entry's
 * `response.status` for the request that entry made (FHIR R4 § 3.1.0, and
 * `Bundle.entry.response.status`, which starts with the 3 digit HTTP code and
 * may carry its standard description). A request with no status of its own is
 * given one of two lines that say why.
 *
 * @packageDocumentation
 */
import { Option } from 'effect'

/**
 * The line a request is given when the server said nothing readable for it:
 * it never got an answer, or the answer could not be read or held nothing for
 * it.
 */
const NO_RESPONSE_STATUS = 'No response'

/**
 * The line a request is given when it was never sent: what it carries failed
 * to encode before leaving the client, or the request could not be made (its
 * body did not encode, or its url is not one).
 */
const NOT_SENT_STATUS = 'Not sent'

/**
 * The standard reason phrase of each HTTP status a FHIR server, or a proxy or
 * auth layer in front of one, can plausibly answer with.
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
 * HTTP status `code` as its status line, `"NNN Text"`, or the bare number when
 * it has no phrase in {@link REASON_PHRASES}.
 */
const lineOf = (code: number): string => {
  const phrase = REASON_PHRASES[code]
  return phrase === undefined ? `${code}` : `${code} ${phrase}`
}

/**
 * The HTTP code a status line starts with, `None` for a line with none
 * ({@link NO_RESPONSE_STATUS} and {@link NOT_SENT_STATUS}).
 */
const codeOf = (line: string): Option.Option<number> =>
  Option.liftPredicate(Number.parseInt(line, 10), (code) => !Number.isNaN(code))

/** Whether HTTP status `code` is a success, a `2xx`. */
const isSuccess = (code: number): boolean => code >= 200 && code < 300

/** Whether a status line reports a success: it starts with a `2xx` code. */
const lineIsSuccess = (line: string): boolean => Option.exists(codeOf(line), isSuccess)

export { codeOf, isSuccess, lineIsSuccess, lineOf, NO_RESPONSE_STATUS, NOT_SENT_STATUS }
