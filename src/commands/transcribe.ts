import { CliError } from "@wirecat/cli-base"
import { annotate } from "@wirecat/cli-base/commands"
import { defineQuery, fieldsHelp, parseLucene, validateQuery } from "@wirecat/cli-base/query"
import {
  answerEntity,
  type BaseEnvironment,
  baseContext,
  deadlineMargin,
  environmentOf,
  FETCH,
  fromFile,
  MEETING_QUERY,
  type MeetingStore,
  type MeetingTranscriptReceiptStore,
  processesElsewhereWhen,
  queryWordsAfterOptions,
  type refreshMeetingIndex,
  runBudgetOf,
  speechLeavesMachine,
  type TranscriptionSpeech,
} from "@wirecat/cli-core"
import { Command } from "commander"
import * as v from "valibot"
import type { Recordings } from "../calls/recordings.js"
import type { CallRecord } from "../calls/source.js"
import type { TranscribeReport, TranscribeRun } from "../calls/transcribe.js"
import { configuration, DOWNLOAD_RECORDINGS } from "../config.js"
import { IDENTITY } from "../identity.js"
import { DEFAULT_SPEECH_MODEL } from "./models.js"

export type Speech = Partial<TranscriptionSpeech> &
  Pick<typeof import("@wirecat/cli-core"), "decodeChannels" | "mixDown">

/** A test hands in its own speech engine here; the real one needs a model hundreds of MB large. */
export interface SpeechEnvironment extends BaseEnvironment {
  speech?: Speech
}

export interface TranscribeDeps {
  store: () => MeetingStore & MeetingTranscriptReceiptStore & Parameters<typeof refreshMeetingIndex>[0]
  accountId: () => number
  record: () => (callId: string) => Promise<CallRecord | null>
  recordings: () => Recordings
  signal: () => AbortSignal | undefined
  progress: (line: string) => void
  write: (report: TranscribeReport, command: Command, resume?: Resume) => void
}

/** The run that goes on where a stopped one ended: the words of `meetings transcribe` and why. */
export interface Resume {
  args: Record<string, unknown>
  why: string
}

const SHOWN_IDS = 10

const meetingsOf = (ids: readonly number[]) =>
  ids.length === 0
    ? ""
    : ` (meeting ${ids.slice(0, SHOWN_IDS).join(", ")}${ids.length > SHOWN_IDS ? ` and ${ids.length - SHOWN_IDS} more` : ""})`

interface Rerun {
  words: string
  replace: boolean
  limit: number
  /** Given on the command line, so the next run keeps it (WC-LIFE-16: the same budget and timeout). */
  maxMeetings?: number
  timeout?: unknown
  timeLimit: boolean
}

/**
 * Without --replace the same words go on: a call with a transcript now is skipped. With it they would hear the
 * finished calls again, so the rest are named by id, at most the --max-meetings the next run would take.
 */
const resumeOf = (run: TranscribeRun, rerun: Rerun): Resume => {
  const why = rerun.timeLimit ? "the run stopped before its time limit" : "the run stopped"
  const done = `${run.transcribed.length} transcribed and saved${meetingsOf(run.transcribed)}`
  const left = `${run.left.length} not reached${meetingsOf(run.left)}`
  const ids = run.left.slice(0, Math.max(1, rerun.limit))
  const query = rerun.replace ? ids.map((id) => `id:${id}`).join(" OR ") : rerun.words
  return {
    args: {
      ...(query ? { query } : {}),
      ...(rerun.replace ? { replace: true } : {}),
      ...(rerun.maxMeetings === undefined ? {} : { max_meetings: rerun.maxMeetings }),
      ...(rerun.timeout === undefined ? {} : { timeout: rerun.timeout }),
    },
    why: `${why}: ${done}, ${left}; this goes on with the rest`,
  }
}

const count = (name: string) => (text: string) => {
  const value = Number(text)
  if (!Number.isSafeInteger(value) || value < 0) throw new CliError("validation_error", `${name} takes a whole number`)
  return value
}

/** Without a query: every call of at least five seconds; shorter ones are mostly no answer. */
export const DEFAULT_QUERY = "duration_ms>=5000"

const GUIDE = "https://github.com/WireCatLabs/cli-core/blob/main/docs/search/query-language.md"

const callQuery = (text: string) => {
  const context = { command: "meetings transcribe", guide: GUIDE }
  const query = parseLucene(text, { defaultField: "none", ...context })
  validateQuery(query, MEETING_QUERY, context)
  return query
}

const REPORT = v.strictObject({
  transcribed: v.number(),
  audio_ms: v.number(),
  failed: v.array(
    v.strictObject({
      meeting: v.number(),
      ref: v.string(),
      reason: v.string(),
      message: v.string(),
      engine: v.string(),
      fix: v.nullable(v.string()),
    }),
  ),
  remaining: v.number(),
  stopped: v.boolean(),
})

export const transcribeCommand = (deps: TranscribeDeps): Command => {
  const command = queryWordsAfterOptions(
    answerEntity(
      processesElsewhereWhen(
        annotate(new Command("transcribe"), {
          effects: FETCH,
          cooperative: true,
          partial: true,
          query: defineQuery(MEETING_QUERY),
          examples: [
            `${IDENTITY.command} work meetings transcribe --max-meetings 20 --json`,
            `${IDENTITY.command} work meetings transcribe "duration_ms>=60000" --json`,
          ],
        }),
        speechLeavesMachine({ profileSettings: false }),
      ),
      "call_transcription_report",
      REPORT,
    ),
  )
    .summary("turn call recordings into text, with the transcription wcat models speech chose")
    .description(
      "read each call's recording and recognize it with a local speech model; when WireCat's shared speech setting " +
        "chose a service (wcat models speech set openai), the speech goes there instead, and the run says so first",
    )
    .argument("[query...]", `field:value terms that pick the calls (default ${DEFAULT_QUERY}) — the fields are below`)
    .addHelpText(
      "after",
      `\nThe calls the query names that have no transcript yet, newest first, at most --max-meetings of them; without ` +
        `a query, ${DEFAULT_QUERY}. A recording kept by download_recordings is read from this computer, any other is ` +
        `downloaded from the portal. A call that fails is listed and the rest go on, unless the cause would refuse every call ` +
        `(a missing model, a refused key): then the run stops with stopped: true. So does a run near its time limit ` +
        `(--timeout; 15 minutes in a terminal by default): it starts no call that would not end in time, keeps every transcript it ` +
        `finished, and its next step runs the calls it did not reach.\n\n${fieldsHelp(MEETING_QUERY, GUIDE)}`,
    )
    .option("--replace", "transcribe calls that already have a transcript too, replacing it")
    .option("--max-meetings <n>", "at most this many calls transcribed, newest first", count("--max-meetings"), 20)
    .option("--model <model>", "local speech model", DEFAULT_SPEECH_MODEL)
  return command.action(async function (this: Command, words: string[], opts: Record<string, unknown>) {
    const { replace, maxMeetings: limit, model } = opts as { replace?: boolean; maxMeetings: number; model: string }
    const context = baseContext(this, configuration.resolveSettings)
    const typed = words.join(" ").trim()
    const query = callQuery(typed || DEFAULT_QUERY)
    const { env } = context
    const environment = environmentOf<SpeechEnvironment>(this)
    const given = environment.speech
    const core = await import("@wirecat/cli-core")
    const speech = given ?? core
    // The budget keeps a call from starting when it would not end in time; this cuts one that runs longer than the
    // calls before it, early enough to still answer with the calls finished: at the deadline itself nothing is printed.
    const deadline = environment.deadline?.()
    const cut = deadline
      ? AbortSignal.timeout(Math.max(0, deadline.endsAt - deadlineMargin(deadline) - Date.now()))
      : undefined
    const outer = deps.signal()
    const signal = cut && outer ? AbortSignal.any([outer, cut]) : (cut ?? outer)
    const budget = runBudgetOf(this)
    const offline = context.settings.offline === true
    // b24 has no transcribe_* settings of its own: the engine is WireCat's shared speech setting, local when unset.
    const engine = await core.transcriptionEngine({
      app: IDENTITY,
      profile: context.settings.profile,
      env,
      keyring: context.keyring,
      configured: {},
      model,
      notify: deps.progress,
      offline,
      signal,
      speech: given,
    })
    const { transcribeCalls } = await import("../calls/transcribe.js")
    const record = offline
      ? async () => {
          throw new CliError(
            "permission_error",
            "--offline reads only recordings kept on this computer (download_recordings), and this call's is on the " +
              "portal; run it without --offline to download it",
            { reason: "offline.refused" },
          )
        }
      : deps.record()
    // Unbounded: run() already stops this cooperative command at its deadline by its signal, and it answers with what
    // it finished; the run's own deadline would throw that answer away instead.
    const run = await context.run(
      () =>
        transcribeCalls(
          {
            store: deps.store(),
            accountId: deps.accountId(),
            record,
            recordings: deps.recordings(),
            keep: fromFile<boolean>(context.settings, DOWNLOAD_RECORDINGS, false).value === true,
            decode: async (bytes) => {
              const { channels, mixed } = await speech.decodeChannels(bytes)
              return mixed || channels.length !== 2 ? [speech.mixDown(channels)] : channels
            },
            recognize: (pcm) => engine.recognize(pcm),
            recognition: engine.recognition,
            engine,
          },
          {
            query,
            limit,
            ...(replace ? { replace } : {}),
            progress: deps.progress,
            ...(signal ? { signal } : {}),
            budget,
          },
        ),
      { unbounded: true },
    )
    const { report } = run
    const timeLimit = !outer?.aborted && (cut?.aborted === true || budget.stopped !== null)
    // A time limit that let no call finish would stop the same way again: no step, so an agent does not loop on it.
    const resume =
      report.stopped && run.left.length > 0 && !(timeLimit && run.transcribed.length === 0)
        ? resumeOf(run, {
            words: typed,
            replace: replace === true,
            limit,
            ...(this.getOptionValueSource("maxMeetings") === "cli" ? { maxMeetings: limit } : {}),
            timeout: this.optsWithGlobals().timeout,
            timeLimit,
          })
        : undefined
    if (resume) deps.progress(`stopped: ${resume.why}`)
    // What a search would do first: without it, search all and memo miss the new transcripts until then.
    if (report.transcribed > 0) {
      const { refreshMeetingIndex } = await import("@wirecat/cli-core")
      await refreshMeetingIndex(deps.store(), deps.accountId())
    }
    deps.write(report, this, resume)
  })
}
