import { CliError } from "@wirecat/cli-base"
import { annotate } from "@wirecat/cli-base/commands"
import { defineQuery, fieldsHelp, parseLucene, validateQuery } from "@wirecat/cli-base/query"
import {
  answerEntity,
  type BaseEnvironment,
  baseContext,
  environmentOf,
  FETCH,
  fromFile,
  MEETING_QUERY,
  type MeetingStore,
  type MeetingTranscriptReceiptStore,
  queryWordsAfterOptions,
  type refreshMeetingIndex,
  type TranscriptionSpeech,
} from "@wirecat/cli-core"
import { Command } from "commander"
import * as v from "valibot"
import type { Recordings } from "../calls/recordings.js"
import type { CallRecord } from "../calls/source.js"
import type { TranscribeReport } from "../calls/transcribe.js"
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
  write: (report: TranscribeReport, command: Command) => void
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
        `(a missing model, a refused key): then the run stops with stopped: true.\n\n${fieldsHelp(MEETING_QUERY, GUIDE)}`,
    )
    .option("--replace", "transcribe calls that already have a transcript too, replacing it")
    .option("--max-meetings <n>", "at most this many calls transcribed, newest first", count("--max-meetings"), 20)
    .option("--model <model>", "local speech model", DEFAULT_SPEECH_MODEL)
  return command.action(async function (this: Command, words: string[], opts: Record<string, unknown>) {
    const { replace, maxMeetings: limit, model } = opts as { replace?: boolean; maxMeetings: number; model: string }
    const context = baseContext(this, configuration.resolveSettings)
    const query = callQuery(words.join(" ").trim() || DEFAULT_QUERY)
    const { env } = context
    const given = environmentOf<SpeechEnvironment>(this).speech
    const core = await import("@wirecat/cli-core")
    const speech = given ?? core
    const signal = deps.signal()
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
    const report = await context.run(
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
          { query, limit, ...(replace ? { replace } : {}), progress: deps.progress, ...(signal ? { signal } : {}) },
        ),
      { unbounded: true },
    )
    // What a search would do first: without it, search all and memo miss the new transcripts until then.
    if (report.transcribed > 0) {
      const { refreshMeetingIndex } = await import("@wirecat/cli-core")
      await refreshMeetingIndex(deps.store(), deps.accountId())
    }
    deps.write(report, this)
  })
}
