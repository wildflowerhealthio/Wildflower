import { spawnSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Schema } from 'effect'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { parse } from 'yaml'

// Runs the shell of the Claude Review workflow's own steps, read out of the
// workflow file, with a fake `gh` first on the PATH playing GitHub: it answers
// from JSON files in a temporary directory and keeps the statuses written.
const workflowPath = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '.github',
  'workflows',
  'claude-review.yml'
)

const Workflow = Schema.Struct({
  jobs: Schema.Struct({
    review: Schema.Struct({
      steps: Schema.Array(
        Schema.Struct({ name: Schema.String, run: Schema.optional(Schema.String) })
      ),
    }),
  }),
})

const { review: reviewJob } = Schema.decodeUnknownSync(Workflow)(
  parse(readFileSync(workflowPath, 'utf8'))
).jobs

const scriptOf = (stepName: string): string => {
  const script = reviewJob.steps.find(({ name }) => name === stepName)?.run
  if (script === undefined) throw new Error(`The workflow has no step "${stepName}" with a script`)
  return script
}

const DECIDE = scriptOf('Decide whether Claude reads this commit')
const REPORT = scriptOf('Report the verdict')

const HEAD_SHA = 'abcdef0123456789'

// `WORD_ARRIVES_ON` is the start of a status's description: writing that status
// is the moment `reviews-later.json` becomes what GitHub answers. `FAILING` is
// part of a URL whose reads fail.
const fakeGh = `#!/usr/bin/env bash
shift
url= jq= input= state= description=
while [[ $# -gt 0 ]]; do
  case "$1" in
    --jq) jq="$2"; shift ;;
    --input) input="$2"; shift ;;
    -f)
      case "$2" in
        state=*) state="\${2#state=}" ;;
        description=*) description="\${2#description=}" ;;
      esac
      shift ;;
    -X | -H) shift ;;
    --*) ;;
    *) url="$1" ;;
  esac
  shift
done
if [[ -z "$input" && -n "\${FAILING:-}" && "$url" == *"$FAILING"* ]]; then
  echo 'gh: HTTP 502' >&2
  exit 1
fi
case "$url" in
  */statuses/*)
    jq --arg state "$state" --arg description "$description" \\
      '[{context: "Claude Review", $state, $description}] + .' statuses.json > next.json
    mv next.json statuses.json
    if [[ -n "\${WORD_ARRIVES_ON:-}" && "$description" == "$WORD_ARRIVES_ON"* ]]; then
      cp reviews-later.json reviews.json
    fi
    exit ;;
  */labels/*) exit ;;
  */CODEOWNERS*) printf '* @ruthmarks151\\n/free/\\n'; exit ;;
  */pulls/*/reviews)
    if [[ -n "$input" ]]; then
      [[ -z "\${REFUSES_POSTS:-}" ]] || exit 1
      cp "$input" posted.json
      exit
    fi
    file=reviews.json ;;
  */pulls/*/files) file=files.json ;;
  */issues/*/events) file=events.json ;;
  */commits/*/statuses) file=statuses.json ;;
  */commits/*/pulls) file=pulls-of-commit.json ;;
  */pulls/*) file=pull.json ;;
  *) echo "unexpected gh api $url" >&2; exit 1 ;;
esac
if [[ -n "$jq" ]]; then jq -r "$jq" "$file"; else cat "$file"; fi
`

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'claude-review-'))
  mkdirSync(join(dir, 'bin'))
  writeFileSync(join(dir, 'bin', 'gh'), fakeGh)
  chmodSync(join(dir, 'bin', 'gh'), 0o755)
  mkdirSync(join(dir, '.claude-review'))
  writeFileSync(join(dir, '.claude-review', 'change.diff'), '')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

type Word = 'APPROVED' | 'CHANGES_REQUESTED' | 'DISMISSED'

/** A pull request by `ruths-machine` into `main`, as GitHub answers for it. */
interface PullRequest {
  /** Whether its one file has a code owner. */
  readonly isOwned: boolean
  /** What the maintainer has said of its head commit when the step starts. */
  readonly word?: Word
  /** What the maintainer says while the step runs, just as a status starting `on` is written. */
  readonly wordArriving?: { readonly word: Word; readonly on: string }
  /** The description of a failure an earlier run left on the commit. */
  readonly earlierFailure?: string
  readonly baseNow?: string
  /** When its base was last changed; the maintainer's word is of 2 January. */
  readonly baseChangedAt?: string
  /** Part of a URL whose reads fail. */
  readonly failing?: string
  /** Whether GitHub refuses every review posted. */
  readonly refusesPosts?: boolean
}

const reviewsOf = (word: Word | undefined): ReadonlyArray<object> =>
  word === undefined
    ? []
    : [
        {
          user: { login: 'ruthmarks151' },
          state: word,
          commit_id: HEAD_SHA,
          submitted_at: '2026-01-02T00:00:00Z',
        },
      ]

const writeJson = (name: string, value: unknown): void => {
  writeFileSync(join(dir, name), JSON.stringify(value))
}

const readText = (name: string): string => readFileSync(join(dir, name), 'utf8')

const Statuses = Schema.parseJson(
  Schema.Array(Schema.Struct({ state: Schema.String, description: Schema.String }))
)

interface StepResult {
  readonly exitCode: number | null
  /** The statuses the commit has, newest first, as `state: description`. */
  readonly statuses: ReadonlyArray<string>
}

const runStep = (
  script: string,
  pullRequest: PullRequest,
  env: Readonly<Record<string, string>>
): StepResult => {
  writeJson('reviews.json', reviewsOf(pullRequest.word))
  writeJson('reviews-later.json', reviewsOf(pullRequest.wordArriving?.word))
  writeJson('files.json', [{ filename: pullRequest.isOwned ? 'src/owned.ts' : 'free/a.ts' }])
  writeJson(
    'events.json',
    pullRequest.baseChangedAt === undefined
      ? []
      : [{ event: 'base_ref_changed', created_at: pullRequest.baseChangedAt }]
  )
  writeJson('pulls-of-commit.json', [{ number: 7, state: 'open', head: { sha: HEAD_SHA } }])
  writeJson('pull.json', { base: { ref: pullRequest.baseNow ?? 'main' } })
  writeJson(
    'statuses.json',
    pullRequest.earlierFailure === undefined
      ? []
      : [
          {
            context: 'Claude Review',
            state: 'failure',
            description: pullRequest.earlierFailure,
          },
        ]
  )
  writeFileSync(join(dir, 'output'), '')
  const { status: exitCode } = spawnSync('bash', ['-e', '-c', script], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      PATH: `${join(dir, 'bin')}:${process.env['PATH'] ?? ''}`,
      HOME: dir,
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: join(dir, 'output'),
      GITHUB_ACTOR: 'ruthmarks151',
      MAINTAINER: 'ruthmarks151',
      AUTHOR: 'ruths-machine',
      REPO: 'wildflowerhealthio/Wildflower',
      PR: '7',
      BASE_REF: 'main',
      BASE_SHA: '0123456789abcdef',
      HEAD_SHA,
      RUN_URL: 'https://github.example/actions/runs/1',
      FAILING: pullRequest.failing ?? '',
      REFUSES_POSTS: pullRequest.refusesPosts === true ? 'true' : '',
      WORD_ARRIVES_ON: pullRequest.wordArriving?.on ?? '',
      ...env,
    },
  })
  return {
    exitCode,
    statuses: Schema.decodeUnknownSync(Statuses)(readText('statuses.json')).map(
      ({ state, description }) => `${state}: ${description}`
    ),
  }
}

/** What started the run whose deciding step runs. */
interface DecidingEvent {
  readonly isLabelled: boolean
  readonly eventName?: 'pull_request' | 'pull_request_review'
}

/** The status the deciding step leaves, and whether Claude goes on to read. */
const decide = (
  pullRequest: PullRequest,
  { isLabelled, eventName = 'pull_request' }: DecidingEvent
): { readonly status: string | undefined; readonly isRead: boolean } => {
  const { exitCode, statuses } = runStep(DECIDE, pullRequest, {
    ASKED_BY_LABEL: String(isLabelled),
    GITHUB_EVENT_NAME: eventName,
  })
  expect(exitCode).toBe(0)
  return { status: statuses[0], isRead: readText('output').includes('review=true') }
}

type Verdict = 'clean' | 'blocking' | 'none'

const structuredOutputOf = (verdict: Verdict): object | null =>
  verdict === 'none'
    ? null
    : {
        summary: 'Read it.',
        findings:
          verdict === 'clean'
            ? []
            : [{ severity: 'blocking', file: 'free/a.ts', line: 1, problem: 'Loses data.' }],
      }

/** What the reporting step does with `verdict`, after a deciding step for the helpers it writes. */
const report = (
  pullRequest: PullRequest,
  verdict: Verdict
): StepResult & { readonly isPosted: boolean } => {
  runStep(
    DECIDE,
    { isOwned: pullRequest.isOwned },
    {
      ASKED_BY_LABEL: 'true',
      GITHUB_EVENT_NAME: 'pull_request',
    }
  )
  writeJson('result.json', {
    structured_output: structuredOutputOf(verdict),
    duration_ms: 60_000,
    total_cost_usd: 0.4,
    modelUsage: {},
  })
  writeFileSync(join(dir, 'posted.json'), '')
  const result = runStep(REPORT, pullRequest, { OWNED: pullRequest.isOwned ? '1' : '0' })
  return { ...result, isPosted: readText('posted.json') !== '' }
}

const APPROVED = 'success: Approved by ruthmarks151'
const REFUSED = 'failure: ruthmarks151 asked for changes or withdrew an approval'
const BLOCKING = 'failure: Blocking findings: 1 against main'

describe('Claude Review: who reads a commit', () => {
  it.each<{ readonly word: Word; readonly status: string }>([
    { word: 'APPROVED', status: APPROVED },
    { word: 'CHANGES_REQUESTED', status: REFUSED },
    { word: 'DISMISSED', status: REFUSED },
  ])(
    'should have Claude read what the maintainer has $word only when labelled',
    ({ word, status }) => {
      expect([
        decide({ isOwned: true, word }, { isLabelled: true }),
        decide({ isOwned: true, word }, { isLabelled: false }),
      ]).toEqual([
        { status, isRead: true },
        { status, isRead: false },
      ])
    }
  )

  it('should have Claude read an unowned change unasked, and an owned one only when labelled', () => {
    const reading = { status: 'pending: Claude is reading the change', isRead: true }
    expect([
      decide({ isOwned: false }, { isLabelled: false }),
      decide({ isOwned: true }, { isLabelled: false }),
      decide({ isOwned: true }, { isLabelled: true }),
    ]).toEqual([
      reading,
      {
        status: "pending: Needs ruthmarks151's approval: 1 of the files are theirs",
        isRead: false,
      },
      reading,
    ])
  })

  it('should not read again what Claude has found blocking, until the maintainer has spoken', () => {
    const earlierFailure = 'Blocking findings: 1 against main'
    expect([
      decide({ isOwned: false, earlierFailure }, { isLabelled: true }),
      decide({ isOwned: false, earlierFailure, word: 'APPROVED' }, { isLabelled: true }),
    ]).toEqual([
      { status: BLOCKING, isRead: false },
      { status: APPROVED, isRead: true },
    ])
  })

  it('should count no approval from before the base last changed', () => {
    expect(
      decide(
        { isOwned: false, word: 'APPROVED', baseChangedAt: '2026-01-03T00:00:00Z' },
        { isLabelled: false }
      )
    ).toEqual({ status: 'pending: Claude is reading the change', isRead: true })
  })

  it('should start no review from the run an approval or refusal started', () => {
    const { isRead } = decide(
      { isOwned: false, word: 'APPROVED', baseChangedAt: '2026-01-03T00:00:00Z' },
      { isLabelled: false, eventName: 'pull_request_review' }
    )
    expect(isRead).toBe(false)
  })

  it('should leave standing an approval given while it decided', () => {
    expect(
      decide(
        { isOwned: true, wordArriving: { word: 'APPROVED', on: 'Needs ruthmarks151' } },
        { isLabelled: false }
      ).status
    ).toBe(APPROVED)
  })
})

describe('Claude Review: the status a verdict leaves', () => {
  it.each<{ readonly verdict: Verdict; readonly isOwned: boolean; readonly status: string }>([
    { verdict: 'clean', isOwned: false, status: 'success: Nothing blocking' },
    {
      verdict: 'clean',
      isOwned: true,
      status: "pending: Nothing blocking, but needs ruthmarks151's approval",
    },
    { verdict: 'blocking', isOwned: false, status: BLOCKING },
    {
      verdict: 'none',
      isOwned: false,
      status: "failure: No verdict: the review didn't finish. Re-run it, or ask ruthmarks151",
    },
  ])(
    'should be "$status" for a $verdict verdict where the maintainer has said nothing',
    ({ verdict, isOwned, status }) => {
      const { statuses, isPosted } = report({ isOwned }, verdict)
      expect({ status: statuses[0], isPosted }).toEqual({ status, isPosted: verdict !== 'none' })
    }
  )

  it.each<Verdict>(['clean', 'blocking', 'none'])(
    'should be what the maintainer said for a %s verdict, the findings posted all the same',
    (verdict) => {
      const outcomeFor = (word: Word): object => {
        const { statuses, isPosted } = report({ isOwned: true, word }, verdict)
        return { status: statuses[0], isPosted }
      }
      const isPosted = verdict !== 'none'
      expect([outcomeFor('APPROVED'), outcomeFor('CHANGES_REQUESTED')]).toEqual([
        { status: APPROVED, isPosted },
        { status: REFUSED, isPosted },
      ])
    }
  )

  it('should be what the maintainer says just as a pass is written', () => {
    const { statuses } = report(
      {
        isOwned: false,
        wordArriving: { word: 'CHANGES_REQUESTED', on: 'Nothing blocking' },
      },
      'clean'
    )
    expect(statuses.slice(0, 2)).toEqual([REFUSED, 'success: Nothing blocking'])
  })

  it('should not put back an approval withdrawn just as it is written', () => {
    const pullRequest: PullRequest = {
      isOwned: true,
      word: 'APPROVED',
      wordArriving: { word: 'DISMISSED', on: 'Approved by' },
    }
    expect([
      decide(pullRequest, { isLabelled: false }).status,
      report(pullRequest, 'clean').statuses[0],
    ]).toEqual([REFUSED, REFUSED])
  })

  it('should never show a pass on a commit the maintainer has refused', () => {
    const { statuses } = report({ isOwned: false, word: 'CHANGES_REQUESTED' }, 'clean')
    expect(statuses).toEqual([REFUSED])
  })

  it('should keep the record of a blocking finding on a commit the maintainer has approved', () => {
    const { statuses } = report({ isOwned: true, word: 'APPROVED' }, 'blocking')
    expect(statuses).toEqual([APPROVED, APPROVED, BLOCKING])
  })

  it.each<{
    readonly pullRequest: PullRequest
    readonly verdict: Verdict
    readonly status: string
  }>([
    {
      pullRequest: { isOwned: true, word: 'APPROVED' },
      verdict: 'blocking',
      status: APPROVED,
    },
    { pullRequest: { isOwned: false }, verdict: 'clean', status: 'success: Nothing blocking' },
    { pullRequest: { isOwned: false }, verdict: 'blocking', status: BLOCKING },
  ])(
    'should fail the job but still leave "$status" when GitHub refuses the review',
    ({ pullRequest, verdict, status }) => {
      const { exitCode, statuses, isPosted } = report(
        { ...pullRequest, refusesPosts: true },
        verdict
      )
      expect({ isFailed: exitCode !== 0, status: statuses[0], isPosted }).toEqual({
        isFailed: true,
        status,
        isPosted: false,
      })
    }
  )

  it('should fail a clean verdict read against another base', () => {
    const { statuses } = report({ isOwned: false, baseNow: 'next' }, 'clean')
    expect(statuses[0]).toBe('failure: The base is no longer main, which this review read against')
  })

  it.each(['/reviews', '/events'])(
    'should post the findings and never pass when reading %s fails',
    (failing) => {
      const blocking = report({ isOwned: false, failing }, 'blocking')
      const clean = report({ isOwned: false, failing }, 'clean')
      expect(
        [blocking, clean].map(({ exitCode, statuses, isPosted }) => ({
          isFailed: exitCode !== 0,
          statuses,
          isPosted,
        }))
      ).toEqual([
        { isFailed: true, statuses: [BLOCKING], isPosted: true },
        { isFailed: true, statuses: [], isPosted: true },
      ])
    }
  )
})
