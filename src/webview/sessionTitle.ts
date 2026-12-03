export function summarizeSessionTitle(message: string): string {
	const normalized = normalizeTitleSource(message);
	if (!normalized) {
		return "New Session";
	}

	const withoutCommand = normalized.replace(/^\/\S+\s+/, "").trim();
	const cleaned = stripTitleNoise(withoutCommand || normalized);
	const sentence = cleaned.split(/[.!?。！？]/u)[0]?.trim() || cleaned;
	const maxLength = hasCjk(sentence) ? 18 : 36;
	const clipped = clipTitle(sentence, maxLength);

	return clipped || "New Session";
}

export function resolveNewSessionTitle(payload: {
	message: string;
	title?: string;
}): string {
	const explicitTitle =
		typeof payload.title === "string" ? payload.title.trim() : "";
	if (explicitTitle && explicitTitle !== "New Session") {
		return explicitTitle;
	}
	return summarizeSessionTitle(payload.message);
}

function normalizeTitleSource(message: string): string {
	return message.replace(/\s+/g, " ").trim();
}

function stripTitleNoise(message: string): string {
	return message
		.replace(
			/^(?:请帮我|帮我|请你|请|麻烦你|麻烦|我想让你|我需要你|需要你)\s*/u,
			"",
		)
		.replace(/^(?:please\s+)?(?:help me\s+(?:to\s+)?)?/iu, "")
		.replace(/^[#>*\-\d.()\[\]\s]+/u, "")
		.trim();
}

function hasCjk(value: string): boolean {
	return /[㐀-鿿豈-﫿]/u.test(value);
}

function clipTitle(value: string, maxLength: number): string {
	const chars = [...value];
	if (chars.length <= maxLength) {
		return value;
	}

	const clipped = chars
		.slice(0, maxLength)
		.join("")
		.replace(/[\s,.;:!?，。；：！？、-]+$/u, "")
		.trim();

	if (hasCjk(clipped)) {
		return clipped.replace(/\s+[A-Za-z0-9_-]+$/u, "").trim();
	}

	return clipped;
}
