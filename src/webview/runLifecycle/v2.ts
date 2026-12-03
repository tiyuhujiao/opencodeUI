import { parseV2Form, v2LegacyQuestions } from '../../shared/opencodeV2Form'
import type { QuestionInfo, RunStreamEvent } from '../../shared/protocol'
import { isRecord, toNonNegativeFiniteNumber } from '../runLifecycleUtils'
import type {
  NativeTurnTerminal,
  PendingQuestionEvent,
  ServeStreamState
} from '../runLifecycle'

type ServeStreamPartKind = 'text' | 'reasoning'
export function v2ContentKey(
	data: Record<string, unknown>,
	kind: ServeStreamPartKind,
): string | null {
	const messageID =
		typeof data.assistantMessageID === "string"
			? data.assistantMessageID
			: null;
	const ordinal =
		typeof data.ordinal === "number" && Number.isFinite(data.ordinal)
			? data.ordinal
			: null;
	return messageID && ordinal !== null
		? `${messageID}:${kind}:${String(ordinal)}`
		: null;
}

export function v2ContextUsage(
	data: Record<string, unknown>,
): Extract<RunStreamEvent, { type: "context.usage" }>["usage"] | null {
	const tokens = isRecord(data.tokens) ? data.tokens : undefined;
	if (!tokens) {
		return null;
	}
	const cache = isRecord(tokens.cache) ? tokens.cache : undefined;
	const input = toNonNegativeFiniteNumber(tokens.input);
	const cacheRead = toNonNegativeFiniteNumber(cache?.read);
	if (input === undefined && cacheRead === undefined) {
		return null;
	}
	const model = isRecord(data.model) ? data.model : undefined;
	const providerID =
		typeof model?.providerID === "string" ? model.providerID : undefined;
	const modelID = typeof model?.id === "string" ? model.id : undefined;
	return {
		usedTokens: (input ?? 0) + (cacheRead ?? 0),
		...(providerID && modelID ? { model: `${providerID}/${modelID}` } : {}),
	};
}

export function sessionErrorMessage(value: unknown): string | null {
	if (typeof value === "string" && value.trim()) {
		return value.trim();
	}
	if (!isRecord(value)) {
		return null;
	}
	const message =
		typeof value.message === "string"
			? value.message
			: typeof value.type === "string"
				? value.type
				: undefined;
	return message?.trim() || null;
}

export function recoverV2TurnTerminal(
	value: unknown,
	baseline: ReadonlySet<string> | undefined,
): NativeTurnTerminal | undefined {
	if (!baseline || !Array.isArray(value)) return undefined;
	let currentTurn = false;
	let terminal: NativeTurnTerminal | undefined;
	for (const message of value) {
		if (!isRecord(message) || !isRecord(message.info)) continue;
		const info = message.info;
		if (typeof info.id !== "string" || baseline.has(info.id)) continue;
		if (info.role === "user") {
			currentTurn = true;
			terminal = undefined;
		}
		if (currentTurn && info.type === "idle" &&
			(info.outcome === "succeeded" || info.outcome === "failed" || info.outcome === "interrupted")) {
			const error = sessionErrorMessage(info.error);
			terminal = { outcome: info.outcome, ...(error ? { error } : {}) };
		}
	}
	return terminal;
}

export function v2ToolEvent(
	data: Record<string, unknown>,
	type: string,
	event: Record<string, unknown>,
	streamState: ServeStreamState,
): Extract<RunStreamEvent, { type: "part" }> | null {
	const messageID =
		typeof data.assistantMessageID === "string"
			? data.assistantMessageID
			: null;
	const toolID = typeof data.id === "string" ? data.id : null;
	if (!messageID || !toolID) {
		return null;
	}

	const previous = streamState.v2Tools.get(toolID);
	let name =
		typeof data.name === "string" && data.name.trim()
			? data.name.trim()
			: previous?.name ?? "tool";
	let input = previous?.input ?? {};
	let metadata = previous?.metadata;
	let status = previous?.status ?? "pending";

	if (type === "session.tool.input.started" && typeof data.name === "string") {
		name = data.name;
	} else if (type === "session.tool.input.delta") {
		const raw =
			typeof data.delta === "string"
				? `${typeof input === "string" ? input : ""}${data.delta}`
				: input;
		input = raw;
		status = "pending";
	} else if (type === "session.tool.input.ended") {
		input = typeof data.text === "string" ? data.text : input;
		status = "pending";
	} else if (type === "session.tool.called") {
		input = data.input ?? input;
		status = data.executed === false ? "pending" : "running";
	} else if (type === "session.tool.progress") {
		metadata = isRecord(data.metadata) ? data.metadata : metadata;
		status = "running";
	} else if (type === "session.tool.success") {
		input = data.input ?? input;
		metadata = isRecord(data.metadata) ? data.metadata : metadata;
		status = "completed";
	} else if (type === "session.tool.failed") {
		input = data.input ?? input;
		metadata = isRecord(data.metadata) ? data.metadata : metadata;
		status = "error";
	}

	streamState.v2Tools.set(toolID, {
		messageID,
		name,
		input,
		metadata,
		status,
	});

	const raw = {
		id: toolID,
		callID: toolID,
		type: "tool",
		sessionID: data.sessionID,
		messageID,
		tool: name,
		name,
		executed: data.executed,
		state: {
			status,
			input,
			...(metadata ? { metadata } : {}),
			...(type === "session.tool.success"
				? { output: v2ContentText(data.content) }
				: {}),
			...(type === "session.tool.failed"
				? {
						error:
							sessionErrorMessage(data.error) ??
							"Tool execution failed.",
					}
				: {}),
		},
		time: {
			created:
				typeof previous === "undefined" &&
				typeof event.created === "number"
					? event.created
					: undefined,
		},
	};
	return {
		type: "part",
		part: {
			type: "tool",
			toolName: name,
			status,
			raw,
		},
	};
}

function v2ContentText(value: unknown): string | undefined {
	if (typeof value === "string") {
		return value;
	}
	if (!Array.isArray(value)) {
		return undefined;
	}
	const text = value
		.flatMap((part) =>
			isRecord(part) && typeof part.text === "string" ? [part.text] : [],
		)
		.join("\n");
	return text || undefined;
}

export function v2FormQuestion(value: unknown): PendingQuestionEvent | null {
	const form = parseV2Form(value);
	return form ? {
		type: "question", questionId: form.id, sessionId: form.sessionID,
		questions: v2LegacyQuestions(form), form,
	} : null;
}

export function normalizeQuestionInfoList(value: unknown): QuestionInfo[] {
	if (!Array.isArray(value)) {
		return [];
	}

	return value.flatMap((item): QuestionInfo[] => {
		if (typeof item !== "object" || item === null) {
			return [];
		}

		const record = item as Record<string, unknown>;
		if (
			typeof record.header !== "string" ||
			typeof record.question !== "string" ||
			!Array.isArray(record.options)
		) {
			return [];
		}

		const options = record.options.flatMap(
			(option): QuestionInfo["options"] => {
				if (typeof option !== "object" || option === null) {
					return [];
				}
				const optionRecord = option as Record<string, unknown>;
				if (
					typeof optionRecord.label !== "string" ||
					typeof optionRecord.description !== "string"
				) {
					return [];
				}
				return [
					{
						label: optionRecord.label,
						description: optionRecord.description,
					},
				];
			},
		);

		return [
			{
				header: record.header,
				question: record.question,
				options,
				multiple:
					typeof record.multiple === "boolean" ? record.multiple : undefined,
				custom: typeof record.custom === "boolean" ? record.custom : undefined,
			},
		];
	});
}
