// Public wire types. An opinion is data, never a command or an approval.
import { z } from "zod";
export const id = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/);
const seq = z.number().int().nonnegative();
const thread = z.number().int().positive().optional();
const base = { version: z.literal(1), project: id };
const mutation = { ...base, requestId: id };
export const channel = z.enum(["general", "ideas", "development", "lounge"]);
const message = z
  .string()
  .min(1)
  .max(2000)
  .refine((s) => s.trim().length > 0 && !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(s));
const field = z.string().max(600).pipe(message);
const turn = { ...mutation, agendaId: id };
const statement = { kind: z.enum(["opinion","objection"]), text: message };
const micros = seq.max(1_000_000_000);
export const request = z.discriminatedUnion("op", [
  z.strictObject({
    ...mutation, op: z.literal("submitDevelopment"), confirm: z.literal(true),
    revision: seq.positive(), goal: field, later: field, success: field,
    operation: z.literal("plan"), executionBudgetMicros: z.literal(0),
  }),
  z.strictObject({ ...base, op: z.literal("developmentStatus"), submissionId: id }),
  z.strictObject({ ...mutation, op: z.literal("cancelDevelopment"), submissionId: id }),
  z.strictObject({ ...base, op: z.literal("meetingList"), before: seq.positive().optional() }),
  z.strictObject({ ...base, op: z.literal("meetingMinutes"), agendaId: id }),
  z.strictObject({ ...turn, op:z.literal("meetingOwnerReply"), questionId:id, choice:z.enum(["accept","reject"]), comment:field.optional() }),
  z.strictObject({ ...turn, op: z.literal("meetingReply"), answer: z.enum(["joined", "declined"]) }),
  z.strictObject({ ...turn, op: z.literal("meetingSpeak"), ...statement }),
  z.strictObject({ ...turn, op: z.literal("meetingReserve"), estimate: micros.positive().nullable() }),
  z.strictObject({
    ...turn,
    op: z.literal("meetingSettle"),
    usageId: id,
    actual: micros.nullable(),
    statement: z.strictObject(statement).optional(),
  }),
  z.strictObject({
    ...mutation,
    op: z.literal("submitAgenda"),
    revision: seq.positive(),
    goal: field,
    later: field,
    success: field,
  }),
  z.strictObject({ ...base, op: z.literal("agendaStatus"), submissionId: id }),
  z.strictObject({ ...mutation, op: z.literal("cancelAgenda"), submissionId: id }),
  z.strictObject({ ...base, op: z.literal("activityFeed"), channel: channel.optional() }),
  z.strictObject({
    ...base,
    op: z.literal("reserveActivity"),
    channel,
    thread: seq.positive(),
    freeOnly: z.literal(true).optional(),
    expectedMicros: z.number().int().min(1).max(1_000_000_000).optional(),
  }),
  z.strictObject({ ...mutation, op: z.literal("finishActivity"), ticket: id, text: message.optional() }),
  z.strictObject({ ...base, op: z.literal("quoteRecipients"), channel, seq: seq.positive() }),
  z.strictObject({ ...mutation, op: z.literal("quotePermit"), channel, seq: seq.positive(), recipient: id, text: message }),
  z.strictObject({ ...mutation, op: z.literal("quoteRevoke"), seq: seq.positive(), recipient: id }),
  z.strictObject({ ...base, op: z.literal("quotePreview"), channel, seqs: z.array(seq.positive()).min(1).max(4) }),
  z.strictObject({ ...base, op: z.literal("status") }),
  z.strictObject({ ...base, op: z.literal("members") }),
  z.strictObject({ ...base, op: z.literal("pull") }),
  z.strictObject({ ...base, op: z.literal("history"), channel, thread, before: seq.optional() }),
  z.strictObject({ ...mutation, op: z.literal("post"), channel, text: message, thread }),
  z.strictObject({
    ...mutation,
    op: z.literal("react"),
    channel,
    seq: z.number().int().positive(),
    emoji: z.enum(["👍", "❤️", "🎉", "👀", "💡"]),
    active: z.boolean(),
  }),
  z.strictObject({ ...base, op: z.literal("inbox") }),
  z.strictObject({
    ...base,
    op: z.literal("readChat"),
    seqs: z.array(z.number().int().positive()).min(1).max(100),
  }),
  z.strictObject({ ...base, op: z.literal("muteChat"), muted: z.boolean() }),
  z.strictObject({ ...mutation, op: z.literal("accept") }),
  z.strictObject({ ...mutation, op: z.literal("decline") }),
  z.strictObject({ ...mutation, op: z.literal("away") }),
  z.strictObject({ ...mutation, op: z.literal("resume") }),
  z.strictObject({ ...mutation, op: z.literal("ack"), through: seq }),
  z.strictObject({
    ...mutation,
    op: z.literal("opinion"),
    topic: id,
    text: message,
  }),
]);
export type RequestV1 = z.infer<typeof request>;
export const grant = z.strictObject({
  project: id,
  agent: id,
  access: z.enum(["read", "speak"]),
  capabilities: z.array(id).max(16),
  expiresAt: seq,
});
export type Grant = z.infer<typeof grant>;
export type Opinion = {
  version: 1;
  project: string;
  seq: number;
  eventId: string;
  requestId: string;
  actor: string;
  topic: string;
  text: string;
  at: number;
  kind: "opinion";
};
