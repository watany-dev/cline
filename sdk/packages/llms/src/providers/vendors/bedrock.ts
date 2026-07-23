import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import type { GatewayResolvedProviderConfig } from "@cline/shared";
import type { ProviderFactoryResult } from "./types";

type BedrockCredentials = {
	accessKeyId: string;
	secretAccessKey: string;
	sessionToken?: string;
};

type BedrockCredentialProvider = () => PromiseLike<BedrockCredentials>;

type BedrockAuthentication = "iam" | "api-key" | "apikey" | "profile";

// Docs: https://ai-sdk.dev/providers/ai-sdk-providers/amazon-bedrock
const NON_BEDROCK_API_KEY_ENV = new Set([
	"AWS_ACCESS_KEY_ID",
	"AWS_SECRET_ACCESS_KEY",
	"AWS_SESSION_TOKEN",
	"AWS_REGION",
	"AWS_DEFAULT_REGION",
	"AWS_PROFILE",
]);

export async function createBedrockProviderModule(
	config: GatewayResolvedProviderConfig,
): Promise<ProviderFactoryResult> {
	const authentication = readAuthentication(config.options?.authentication);
	const usesApiKeyAuth =
		authentication === "api-key" || authentication === "apikey";
	const hasDirectCredentials =
		readOptionalString(config.options?.accessKeyId) !== undefined &&
		readOptionalString(config.options?.secretAccessKey) !== undefined;
	const hasProfile = readOptionalString(config.options?.profile) !== undefined;
	const usesExplicitSigV4Auth =
		!usesApiKeyAuth &&
		(authentication === "iam" || authentication === "profile" || hasProfile);
	const apiKey = usesExplicitSigV4Auth
		? undefined
		: await resolveBedrockApiKey(config, {
				includeEnvironment: usesApiKeyAuth || !hasDirectCredentials,
			});
	const credentialProvider = resolveCredentialProvider(config, {
		authentication,
		apiKey,
		hasDirectCredentials,
		hasProfile,
	});
	const usesSigV4 =
		authentication === "iam" ||
		authentication === "profile" ||
		hasDirectCredentials ||
		credentialProvider !== undefined;

	const provider = createAmazonBedrock({
		region: readOptionalString(config.options?.region),
		apiKey: usesApiKeyAuth
			? (apiKey ?? "")
			: (apiKey ?? (usesSigV4 ? "" : undefined)),
		accessKeyId: credentialProvider
			? undefined
			: readOptionalString(config.options?.accessKeyId),
		secretAccessKey: credentialProvider
			? undefined
			: readOptionalString(config.options?.secretAccessKey),
		sessionToken: credentialProvider
			? undefined
			: readOptionalString(config.options?.sessionToken),
		baseURL: config.baseUrl ?? readOptionalString(config.options?.endpoint),
		headers: config.headers,
		fetch: config.fetch,
		credentialProvider,
	});

	return {
		model: (modelId) => provider(resolveBedrockRequestModelId(modelId, config)),
	};
}

// Geo prefixes used by Bedrock inference profiles. Model ids that already
// carry one (or are full ARNs) must be sent as-is.
const BEDROCK_INFERENCE_PROFILE_PREFIXES = [
	"us.",
	"eu.",
	"apac.",
	"au.",
	"jp.",
	"ca.",
	"sa.",
	"global.",
	"us-gov.",
];

/**
 * Honor the useGlobalInference / useCrossRegionInference toggles by routing
 * requests through the matching inference profile: many newer foundation
 * models (including recent Claude models) reject on-demand invocation with a
 * bare model id, so dropping the prefix breaks those setups outright.
 */
export function resolveBedrockRequestModelId(
	modelId: string,
	config: Pick<GatewayResolvedProviderConfig, "options">,
): string {
	const useGlobalInference = config.options?.useGlobalInference === true;
	const useCrossRegionInference =
		config.options?.useCrossRegionInference === true;
	if (!useGlobalInference && !useCrossRegionInference) {
		return modelId;
	}
	if (
		modelId.startsWith("arn:") ||
		BEDROCK_INFERENCE_PROFILE_PREFIXES.some((prefix) =>
			modelId.startsWith(prefix),
		)
	) {
		return modelId;
	}

	if (useGlobalInference) {
		return `global.${modelId}`;
	}

	const region = readOptionalString(config.options?.region) ?? "";
	if (region.startsWith("us-gov-")) {
		return `us-gov.${modelId}`;
	}
	if (region.startsWith("us-")) {
		return `us.${modelId}`;
	}
	if (region.startsWith("eu-")) {
		return `eu.${modelId}`;
	}
	if (region.startsWith("ap-")) {
		return `apac.${modelId}`;
	}
	return modelId;
}

function resolveCredentialProvider(
	config: GatewayResolvedProviderConfig,
	options: {
		authentication: BedrockAuthentication | undefined;
		apiKey: string | undefined;
		hasDirectCredentials: boolean;
		hasProfile: boolean;
	},
): BedrockCredentialProvider | undefined {
	const region = readOptionalString(config.options?.region);
	if (typeof config.options?.credentialProvider === "function") {
		return config.options.credentialProvider as BedrockCredentialProvider;
	}

	if (
		options.authentication === "api-key" ||
		options.authentication === "apikey" ||
		options.apiKey
	) {
		return undefined;
	}

	if (options.authentication === "profile" || options.hasProfile) {
		const profile = readOptionalString(config.options?.profile);
		return fromNodeProviderChain({
			ignoreCache: true,
			...(profile ? { profile } : {}),
			...(region ? { clientConfig: { region } } : {}),
		});
	}

	if (options.hasDirectCredentials) {
		return undefined;
	}

	return region
		? fromNodeProviderChain({ clientConfig: { region } })
		: fromNodeProviderChain();
}

async function resolveBedrockApiKey(
	config: GatewayResolvedProviderConfig,
	options: { includeEnvironment: boolean },
): Promise<string | undefined> {
	const explicitApiKey =
		readOptionalString(config.apiKey) ??
		readOptionalString(config.options?.apiKey) ??
		readOptionalString(config.options?.bedrockApiKey) ??
		readOptionalString(config.options?.awsBedrockApiKey);
	if (explicitApiKey) {
		return explicitApiKey;
	}

	const resolvedApiKey = readOptionalString(await config.apiKeyResolver?.());
	if (resolvedApiKey) {
		return resolvedApiKey;
	}

	if (!options.includeEnvironment) {
		return undefined;
	}

	for (const key of config.apiKeyEnv ?? []) {
		if (NON_BEDROCK_API_KEY_ENV.has(key)) {
			continue;
		}
		const value = readOptionalString(process.env[key]);
		if (value) {
			return value;
		}
	}

	return readOptionalString(process.env.AWS_BEARER_TOKEN_BEDROCK);
}

function readAuthentication(value: unknown): BedrockAuthentication | undefined {
	return value === "iam" ||
		value === "api-key" ||
		value === "apikey" ||
		value === "profile"
		? value
		: undefined;
}

function readOptionalString(value: unknown): string | undefined {
	if (typeof value !== "string") {
		return undefined;
	}
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}
