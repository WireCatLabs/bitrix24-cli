import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { isCliError } from "@wirecat/cli-base"
import type { QueryAst } from "@wirecat/cli-base/query"
import {
  formatMeetingReference,
  type MeetingRecognitionSegment,
  type MeetingStore,
  type MeetingTranscriptionSource,
  type MeetingTranscriptReceiptStore,
  type Pcm,
  type RunBudget,
  type TimedText,
  type TranscriptionEngine,
  transcribeMeeting,
} from "@wirecat/cli-core"
import { attachmentOf, type Recordings } from "./recordings.js"
import type { CallRecord } from "./source.js"

export type Recognize = (pcm: Pcm) => Promise<TimedText[]>

export interface Recognition {
  engine: string
  model: string
  version?: string
}

export interface TranscribeOptions {
  /** Which stored calls, in `meetings list`'s query language. */
  query: QueryAst
  limit: number
  /** Calls that already have a transcript are transcribed again too. */
  replace?: boolean
  now?: () => number
  progress?: (line: string) => void
  /** Checked before each call: once it aborts, the run stops after the call it is on and keeps what it did. */
  signal?: AbortSignal
  /** Asked before each call: it says no once the next call would not end before the run's deadline. */
  budget?: Pick<RunBudget, "take">
}

/** The report, and which calls it finished and left: the shared report shape has no room for them. */
export interface TranscribeRun {
  report: TranscribeReport
  transcribed: number[]
  /** The calls not reached before the run stopped, newest first; empty unless `report.stopped`. */
  left: number[]
}

export interface TranscribeReport {
  transcribed: number
  audio_ms: number
  failed: FailedCall[]
  remaining: number
  /**
   * True when the run stopped early: on its signal, or on a cause that refuses every call (a speech model gone from
   * this computer), listed last in `failed`.
   */
  stopped: boolean
}

export interface FailedCall {
  meeting: number
  ref: string
  reason: string
  message: string
  /** Who heard the audio: `the local model gigaam-v3`. */
  engine: string
  /** The exact command that fixes the cause or runs the call again, when there is one. */
  fix: string | null
}

export interface TranscribePorts {
  store: MeetingStore & MeetingTranscriptReceiptStore
  accountId: number
  /** The call read again from the portal, for a fresh recording link. */
  record: (callId: string) => Promise<CallRecord | null>
  recordings: Recordings
  /** Keeps a recording downloaded for transcription, when `download_recordings` is on. */
  keep: boolean
  /** The channels of a recording: two when they are separate, else one. */
  decode: (bytes: Uint8Array) => Promise<Pcm[]>
  recognize: Recognize
  recognition: Recognition
  engine: Pick<TranscriptionEngine, "label" | "failure">
}

/** cli-core's decoder reads at most an hour of audio (`LONGEST_AUDIO_SECONDS`). */
export const LONGEST_CALL_MS = 60 * 60 * 1000

const durationMsOf = (channels: readonly Pcm[]) =>
  Math.floor(channels.reduce((longest, { samples, rate }) => Math.max(longest, (samples.length / rate) * 1000), 0))

export interface CallSides {
  /** Null for a callback or an informational call (`CALL_TYPE` 4 and 5): no person answered, so no side is named. */
  direction: "in" | "out" | null
  manager: string | null
}

/**
 * Each channel's speaker: the employee on the first channel, the client on the second, on calls in both directions.
 * Who speaks first does not say who answered: on outgoing calls the employee often speaks first (the client picks up
 * in silence), the callee's voice menu or a word heard in the ringing comes first, and a recording can start
 * mid-conversation; that guess swapped or dropped the roles on 6 of 24 real calls (2026-12-06). The channel's loudness
 * under each line put the employee on the first channel in all 24, for 5 employees, incoming and outgoing. A callback
 * or an informational call (no direction) keeps the channel numbers: no person may have answered.
 */
const speakersOf = (channels: readonly TimedText[][], sides: CallSides): (string | null)[] => {
  if (channels.length < 2) return channels.map(() => null)
  if (channels.length !== 2 || !sides.direction) return channels.map((_, channel) => `Channel ${channel + 1}`)
  return [sides.manager ? `Manager (${sides.manager})` : "Manager", "Client"]
}

/** The channels as one dialogue, in order of who started speaking. */
export const dialogue = (
  channels: readonly TimedText[][],
  durationMs: number,
  sides: CallSides = { direction: null, manager: null },
): MeetingRecognitionSegment[] => {
  const speakers = speakersOf(channels, sides)
  return channels
    .flatMap((pieces, channel) =>
      pieces.map(({ start, end, text }) => ({
        startMs: Math.floor(start * 1000),
        endMs: Math.min(durationMs, Math.ceil(end * 1000)),
        text,
        speaker: speakers[channel] ?? null,
      })),
    )
    .filter(({ startMs, endMs, text }) => endMs > startMs && text.trim())
    .sort((a, b) => a.startMs - b.startMs)
}

const transcriptionSource = (
  bytes: Uint8Array,
  format: string,
  channels: readonly Pcm[],
  recognize: Recognize,
  recognition: Recognition,
  sides: CallSides,
): MeetingTranscriptionSource => {
  const durationMs = durationMsOf(channels)
  const hash = createHash("sha256").update(bytes).digest("hex")
  return {
    describe: async () => ({
      id: hash.slice(0, 32),
      contentHash: hash,
      size: bytes.byteLength,
      durationMs,
      format,
      sampleRate: channels[0]?.rate ?? 8000,
      channels: channels.length,
      recognition: { ...recognition, timing: "recognition-segments" },
    }),
    async *segments() {
      const pieces: TimedText[][] = []
      for (const channel of channels) pieces.push(await recognize(channel))
      yield* dialogue(pieces, durationMs, sides)
    },
  }
}

/** The recording kept on this computer, else downloaded from the call's fresh link and, when the owner keeps them, kept. */
const recordingOf = async (ports: TranscribePorts, callId: string) => {
  const kept = await ports.recordings.find(callId)
  if (kept) return { bytes: new Uint8Array(await readFile(kept)), format: kept.slice(kept.lastIndexOf(".") + 1), kept }
  const record = await ports.record(callId)
  if (!record?.CALL_RECORD_URL) return null
  const { bytes, extension } = await ports.recordings.fetch(record)
  return { bytes, format: extension, record, extension }
}

/** Calls the query names that have no transcript yet, newest first; one that fails is reported and the rest go on. */
export const transcribeCalls = async (ports: TranscribePorts, options: TranscribeOptions): Promise<TranscribeRun> => {
  const { store, accountId } = ports
  const calls = (await store.meetings({ accountId, query: options.query })).sort(
    (a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0),
  )
  const pending: typeof calls = []
  const report: TranscribeReport = { transcribed: 0, audio_ms: 0, failed: [], remaining: 0, stopped: false }
  const run: TranscribeRun = { report, transcribed: [], left: [] }
  const stopAt = (index: number, stopped = true) => {
    report.remaining = pending.length - index
    report.stopped = stopped
    if (stopped) run.left = pending.slice(index).map(({ id }) => id)
  }
  const failed = (meeting: number, reason: string, message: string, fix: string | null = null): FailedCall => ({
    meeting,
    ref: formatMeetingReference({ type: "meeting", accountId, meetingId: meeting }),
    reason,
    message,
    engine: ports.engine.label,
    fix,
  })
  for (const call of calls) {
    const details = await store.meeting(call.id)
    if (!details || !(options.replace || details.transcripts.length === 0)) continue
    if ((call.durationMs ?? 0) > LONGEST_CALL_MS)
      report.failed.push(failed(call.id, "recording.too-long", "the call is longer than 60 minutes"))
    else pending.push(call)
  }
  // A call with no recording costs one read of the portal, so it does not count against the limit.
  let tried = 0
  for (const [index, call] of pending.entries()) {
    const spent = tried >= options.limit
    // The deadline cuts a call it catches halfway and the whole answer with it, so a call that would not end in time
    // is not started.
    if (spent || options.signal?.aborted || options.budget?.take()) {
      stopAt(index, !spent)
      break
    }
    const step = `${tried + 1}/${Math.min(pending.length, options.limit)} meeting ${call.id}`
    try {
      tried++
      const found = await recordingOf(ports, call.externalId)
      if (!found) {
        tried--
        report.failed.push(failed(call.id, "recording.missing", "the call has no recording on the portal"))
        options.progress?.(`${step} failed: recording.missing`)
        continue
      }
      const channels = await ports.decode(found.bytes)
      const person = ["1", "2", "3"].includes(String(call.metadata?.callType))
      const sides = { direction: person ? (call.direction ?? null) : null, manager: call.manager?.name ?? null }
      const source = transcriptionSource(found.bytes, found.format, channels, ports.recognize, ports.recognition, sides)
      const now = (options.now ?? Date.now)()
      await transcribeMeeting(source, store, { accountId, externalId: call.externalId, now }, { apply: true })
      if (ports.keep && found.record && found.extension) {
        const path = await ports.recordings.write(call.externalId, found.bytes, found.extension)
        await keepAttachment(store, call.id, attachmentOf(path, found.bytes.byteLength, found.record), now)
      }
      report.transcribed++
      run.transcribed.push(call.id)
      report.audio_ms += durationMsOf(channels)
      options.progress?.(`${step} transcribed`)
    } catch (error) {
      // The run's deadline stops a download or a recognition halfway, whatever error that throws; the calls finished
      // so far are the answer, not a failure.
      if (options.signal?.aborted) {
        stopAt(index)
        break
      }
      if (isCliError(error) && error.code === "cancelled") throw error
      const known = ports.engine.failure(error, `meetings transcribe id:${call.id}`)
      const reason = known?.reason ?? (isCliError(error) ? String(error.details.reason ?? error.code) : "unexpected")
      // Only b24's and cli-core's own errors are worded for the answer; any other may carry a path or a link.
      const message = known?.message ?? (isCliError(error) ? error.message : "the call could not be transcribed")
      report.failed.push(failed(call.id, reason, message, known?.fix ?? null))
      options.progress?.(`${step} failed: ${reason}`)
      // The same cause would refuse every call after it.
      if (known?.stopsRun) {
        stopAt(index + 1)
        options.progress?.(`stopped: ${message}`)
        break
      }
    }
  }
  return run
}

/** Names the kept file as the call's attachment, so `meetings show` gives its `local_path`. */
const keepAttachment = async (
  store: MeetingStore,
  id: number,
  attachment: ReturnType<typeof attachmentOf>,
  now: number,
) => {
  const details = await store.meeting(id)
  if (!details) return
  const {
    id: _,
    createdAt,
    updatedAt,
    meetingSeriesId,
    eventId,
    participantsCount,
    manager,
    direction,
    clientPhone,
    ...meeting
  } = details.meeting
  await store.saveMeeting({ meeting, attachments: [attachment], now })
}
