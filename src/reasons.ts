import { defineReasons } from "@wirecat/cli-base/standards"
import { CORE_REASONS } from "@wirecat/cli-core"

/**
 * cli-core's registry refuses a reason listed twice, on every error path, and core is adding CRM reasons of its own
 * (`pipeline.not-found` in 0.586.0); its own entry wins.
 */
const CORE = new Set(CORE_REASONS.map((one) => one.reason))

const NAMED = ["deal", "lead", "person", "organization", "pipeline", "stage"].flatMap(
  (word): [string, string, string][] => [
    [`${word}.ambiguous`, "validation_error", `more than one ${word} has that name; name one by its id`],
    [`${word}.not-found`, "not_found", `no ${word} has exactly that name`],
  ],
)

/** b24's own reasons; the shared ones (`offline.refused`, `query.*`) are cli-core's and cli-base's. */
const OWN: [reason: string, code: string, message: string][] = [
  ["webhook.malformed", "validation_error", "that is not a Bitrix24 incoming webhook address"],
  ["webhook.refused", "authentication_error", "Bitrix24 refused this webhook or application sign-in"],
  ["webhook.scope-missing", "permission_error", "the webhook has no scope for this method"],
  ["bitrix.scope-all-refused", "configuration_error", "b24 never copies the whole CRM; set scope to mine"],
  ["bitrix.access-denied", "permission_error", "the webhook's user may not do this"],
  ["webhook.app-only", "permission_error", "Bitrix24 lets only an installed app call this method, not a webhook"],
  ["method.unknown", "not_found", "Bitrix24 does not know this method, or the webhook has no scope for it"],
  ["employee.delete", "permission_error", "only a Bitrix24 administrator's webhook deletes in the CRM"],
  ["employee.clear", "permission_error", "only a Bitrix24 administrator's webhook sets a field to nothing"],
  ["employee.batch", "permission_error", "only a Bitrix24 administrator's webhook calls batch"],
  ["employee.unbind", "permission_error", "only a Bitrix24 administrator's webhook unlinks records in the CRM"],
  ["employee.merge", "permission_error", "only a Bitrix24 administrator's webhook merges duplicates"],
  ["operation.reused", "conflict", "this operation id was already used for a different request"],
  ["query.bad-value", "validation_error", "a query term takes an id or a number"],
  ["field.unknown-kind", "validation_error", "fields are listed for deals, leads, people and organizations"],
  ["field.ambiguous", "validation_error", "more than one custom field has that label; name one by its code"],
  ["field.unknown", "validation_error", "no custom field has that label or code"],
  ["field.unknown-option", "validation_error", "the list field has no option with that label or id"],
  ["field.not-filterable", "validation_error", "the portal cannot filter a list by this custom field"],
  ["calls-export.off", "configuration_error", "calls export is off until export_calls is on"],
  ["calls-export.ledger-unreadable", "conflict", "the list of calls already written to Bitrix24 cannot be read"],
  ["calls-export.outcome-unknown", "conflict", "an earlier run sent this call and got no answer"],
  ["calls-export.no-call-id", "invalid_response", "Bitrix24 registered a call but gave no CALL_ID"],
  ["bitrix.download-refused", "provider_unavailable", "the server that holds the file refused the download"],
  ["bitrix.download-too-large", "invalid_response", "the file is larger than b24 downloads"],
  ["bitrix.foreign-link", "invalid_response", "the portal gave a download link b24 does not follow"],
  ["bitrix.link-host-unknown", "provider_unavailable", "the host of the download link could not be found"],
  ["body.invalid", "validation_error", "the request body is not one this method takes"],
  ["recording.missing", "not_found", "the call has no recording on the portal"],
  ["recording.not-audio", "invalid_response", "the portal sent something other than audio as the recording"],
  ["id.invalid", "validation_error", "an id is a whole number, such as 7"],
  ...NAMED,
]

const ENTRIES = OWN.filter(([reason]) => !CORE.has(reason))

export const REASONS = defineReasons(ENTRIES.map(([reason, code, message]) => ({ reason, code, message, details: [] })))

/** Detail keys b24's errors carry beyond cli-core's own. */
export const DETAILS = ["fields", "field"]
