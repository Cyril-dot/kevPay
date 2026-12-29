/**
 * Provider builder — One Wallet ONLY.
 *
 * kevPay has exactly one gateway: One Wallet (direct Ghana MoMo
 * prompt, Ed25519 webhooks, admin-set key). It registers
 * asynchronously via ensureOneWalletProvider() because its key
 * lives in the database (admin settings), ONEWALLET_API_KEY env
 * second. Selected = active, never substituted: unconfigured or
 * disabled answers an honest 503, never another rail.
 *
 * The mock adapter registers in test mode only, as an internal
 * test double. It is never admin-visible, never env-configured
 * as a gateway, and never the live default.
 */

import type { PaymentProvider, ProviderConfigRow } from "@kevpay/providers-contract";
import { MockProviderV1 } from "@kevpay/provider-mock";
import { getOneWalletSettings, type Vault } from "@kevpay/db";

export interface BuiltProviders {
  providers: Map<string, PaymentProvider>;
  defaultProviderKey: string;
  summary: Array<{ key: string; mode: string; priority: number; source: string }>;
}

function has(...vars: Array<string | undefined>): boolean {
  return vars.every((v) => typeof v === "string" && v.trim().length > 0);
}

export function buildProviders(
  env: NodeJS.ProcessEnv = process.env,
): BuiltProviders {
  const providers = new Map<string, PaymentProvider>();
  const summary: BuiltProviders["summary"] = [];
  const mode: "test" | "live" = env.KEVPAY_MODE === "live" ? "live" : "test";

  if (mode === "test") {
    providers.set(
      "mock",
      new MockProviderV1({
        providerKey: "mock",
        adapterVersion: "v1",
        mode,
        enabled: true,
        priority: 99,
        weight: 1,
        baseUrl: "https://mock.local",
        credentials: { callbackToken: "e2e-mock-callback-token" },
      }),
    );
    summary.push({ key: "mock", mode: "test", priority: 99, source: "internal test double, test mode only" });
  }

  return { providers, defaultProviderKey: "onewallet", summary };
}

const ONEWALLET_ADAPTER_SPECIFIER: string = "@kevpay/provider-onewallet";

type OneWalletAdapterCtor = new (cfg: ProviderConfigRow) => PaymentProvider & {
  refreshWebhookKeys?: () => Promise<boolean>;
};

export interface OneWalletRegistration {
  registered: boolean;
  source: string;
  enabled: boolean;
  mode: "live" | "test" | null;
  error?: string;
}

/**
 * Register (or re-register) the One Wallet adapter on a live
 * provider map — the reload path that lets admin-saved keys and
 * the enabled toggle take effect WITHOUT a deploy or restart.
 *
 * Credential resolution, in order:
 *   1. admin-stored onewallet_settings (the onewallet_settings table),
 *      decrypted with the Vault — needs `sql` and `vault`;
 *   2. environment: ONEWALLET_API_KEY only. There is NO webhook
 *      secret env var and none must be added: deliveries are
 *      Ed25519-signed against One Wallet's published public
 *      keys, and the ingress route is tokenless.
 *
 * A stored row with enabled = false unregisters the adapter and
 * reports disabled — even when an env key exists. Selected =
 * active, never substituted: routing then answers honest 503s
 * (resolveGatewayKey), it does not fall over to another rail.
 * A key that is not ok_live_…/ok_test_… is refused with the
 * format error rather than registered to fail at first charge.
 *
 * On success the Ed25519 webhook key cache is preloaded
 * (best-effort) so verifyCallback — which must not do I/O — has
 * keys from the first delivery.
 */
export async function ensureOneWalletProvider(
  built: BuiltProviders,
  opts: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    sql?: any;
    vault?: Vault | null;
    env?: NodeJS.ProcessEnv;
    /** Drop the existing registration and rebuild from current credentials. */
    force?: boolean;
  } = {},
): Promise<OneWalletRegistration> {
  const env = opts.env ?? process.env;

  if (built.providers.has("onewallet") && !opts.force) {
    const existing = built.providers.get("onewallet")!;
    return { registered: true, source: "already-registered", enabled: true, mode: existing.mode };
  }

  let apiKey = env.ONEWALLET_API_KEY;
  let source = "ONEWALLET_API_KEY env";
  let enabled = true;
  if (opts.sql) {
    try {
      const stored = await getOneWalletSettings(opts.sql, opts.vault ?? null);
      if (stored) {
        enabled = stored.enabled;
        if (stored.apiKey) {
          apiKey = stored.apiKey;
          source = "admin onewallet_settings";
        }
      }
    } catch {
      // A settings read must never block registration from env.
    }
  }

  if (!enabled) {
    built.providers.delete("onewallet");
    return {
      registered: false,
      source,
      enabled: false,
      mode: null,
      error: "One Wallet is switched off in Admin Settings — nothing sent.",
    };
  }

  if (!has(apiKey)) {
    built.providers.delete("onewallet");
    return {
      registered: false,
      source: "none",
      enabled,
      mode: null,
      error: "One Wallet is not configured (admin settings or ONEWALLET_API_KEY env).",
    };
  }

  const mode: "live" | "test" | null = apiKey!.startsWith("ok_live_")
    ? "live"
    : apiKey!.startsWith("ok_test_")
      ? "test"
      : null;
  if (!mode || !/^ok_(live|test)_[A-Za-z0-9]{20,}$/.test(apiKey!)) {
    built.providers.delete("onewallet");
    return {
      registered: false,
      source,
      enabled,
      mode: null,
      error: "Key format looks wrong — expected ok_live_… or ok_test_…",
    };
  }

  let mod: unknown;
  try {
    mod = await import(ONEWALLET_ADAPTER_SPECIFIER);
  } catch {
    return { registered: false, source, enabled, mode, error: "One Wallet adapter package @kevpay/provider-onewallet is not installed yet." };
  }
  const Ctor = (mod as { OneWalletProviderV1?: unknown }).OneWalletProviderV1 as OneWalletAdapterCtor | undefined;
  if (typeof Ctor !== "function") {
    return { registered: false, source, enabled, mode, error: "One Wallet adapter package does not export OneWalletProviderV1." };
  }

  const row: ProviderConfigRow = {
    providerKey: "onewallet",
    adapterVersion: "v1",
    mode,
    enabled: true,
    priority: 0,
    weight: 1,
    // Read-only base, exactly like FastPay: the host is fixed,
    // only the key is admin-set.
    baseUrl: "https://www.onenwallet.com/v1",
    credentials: {
      apiKey: apiKey!,
      enabled: "true",
    },
  };

  const provider = new Ctor(row);
  built.providers.set("onewallet", provider);
  built.summary.push({ key: "onewallet", mode, priority: 0, source: `${source} (direct MoMo prompt, Ed25519 webhooks)` });
  // Preload the webhook signing keys off the verify path.
  // Best-effort: a failed fetch leaves verifyCallback failing
  // closed until healthCheck / the next reload refreshes it,
  // and the status poller still settles charges meanwhile.
  try {
    await provider.refreshWebhookKeys?.();
  } catch {
    /* fail closed, documented above */
  }
  return { registered: true, source, enabled, mode };
}

/** One Wallet is always the default — the only gateway. */
export function applyOneWalletDefault(built: BuiltProviders, oneWalletActive: boolean): void {
  if (oneWalletActive && built.providers.has("onewallet")) {
    built.defaultProviderKey = "onewallet";
  }
}

export function describeProviders(built: BuiltProviders): string[] {
  const lines: string[] = [];
  lines.push("");
  lines.push("gateways registered:");
  if (built.summary.length === 0) {
    lines.push("  none. Set credentials in .env, or nothing can take a payment.");
    return lines;
  }
  for (const s of built.summary) {
    const isDefault = s.key === built.defaultProviderKey ? "  <- default" : "";
    lines.push(`  ${s.key.padEnd(12)} ${s.mode.padEnd(5)} priority ${String(s.priority).padStart(2)}  ${s.source}${isDefault}`);
  }
  return lines;
}
