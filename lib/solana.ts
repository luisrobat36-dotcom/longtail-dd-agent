/**
 * Minimal Solana JSON-RPC client (no SDK needed).
 * Reads the SPL mint account directly from chain: mint/freeze authority, supply,
 * decimals, token program (SPL Token vs Token-2022) and Token-2022 extensions.
 */

export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

export function rpcUrl(): string {
  return process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com";
}

/** Public label for the RPC (strips any API key in the query string). */
export function rpcLabel(): string {
  try {
    const u = new URL(rpcUrl());
    return `${u.protocol}//${u.host}`;
  } catch {
    return "solana-rpc";
  }
}

async function rpc<T>(method: string, params: unknown[], retries = 2): Promise<T> {
  let lastErr: Error | null = null;
  for (let i = 0; i <= retries; i++) {
    try {
      const res = await fetch(rpcUrl(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        cache: "no-store",
      });
      const json = await res.json();
      if (json.error) throw new Error(`${method}: ${json.error.message ?? "rpc error"} (${json.error.code})`);
      return json.result as T;
    } catch (e) {
      lastErr = e as Error;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastErr ?? new Error(`${method} failed`);
}

export function isLikelyMint(s: string): boolean {
  return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim());
}

export interface MintInfo {
  exists: boolean;
  program: "spl-token" | "spl-token-2022" | "other";
  programId: string;
  decimals: number;
  supplyRaw: string;
  supply: number;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  extensions: { name: string; state?: any }[];
  slot: number;
}

export async function getMintInfo(mint: string): Promise<MintInfo> {
  const r = await rpc<any>("getAccountInfo", [mint, { encoding: "jsonParsed", commitment: "confirmed" }]);
  const v = r?.value;
  if (!v) {
    return {
      exists: false, program: "other", programId: "", decimals: 0, supplyRaw: "0", supply: 0,
      mintAuthority: null, freezeAuthority: null, extensions: [], slot: r?.context?.slot ?? 0,
    };
  }
  const parsed = v.data?.parsed;
  const info = parsed?.info ?? {};
  const program =
    v.owner === TOKEN_PROGRAM ? "spl-token" : v.owner === TOKEN_2022_PROGRAM ? "spl-token-2022" : "other";
  const decimals = Number(info.decimals ?? 0);
  const supplyRaw = String(info.supply ?? "0");
  return {
    exists: true,
    program,
    programId: v.owner,
    decimals,
    supplyRaw,
    supply: Number(supplyRaw) / 10 ** decimals,
    mintAuthority: info.mintAuthority ?? null,
    freezeAuthority: info.freezeAuthority ?? null,
    extensions: Array.isArray(info.extensions)
      ? info.extensions.map((e: any) => ({ name: e.extension, state: e.state }))
      : [],
    slot: r.context?.slot ?? 0,
  };
}

export interface LargestAccounts {
  accounts: { address: string; uiAmount: number }[];
}

/** Top-20 token accounts. Public RPC frequently rate-limits this call; caller must handle errors. */
export async function getLargestAccounts(mint: string): Promise<LargestAccounts> {
  const r = await rpc<any>("getTokenLargestAccounts", [mint, { commitment: "confirmed" }], 1);
  return {
    accounts: (r?.value ?? []).map((a: any) => ({ address: a.address, uiAmount: Number(a.uiAmount ?? 0) })),
  };
}

/** Token-2022 extensions that matter for due diligence. */
export const RISKY_EXTENSIONS: Record<string, string> = {
  permanentDelegate: "Permanent delegate can move or burn any holder's tokens",
  transferFeeConfig: "Transfer fee is charged on every transfer",
  transferHook: "Transfer hook program runs on every transfer (can block sells)",
  nonTransferable: "Token is non-transferable",
  defaultAccountState: "New token accounts may start frozen",
  pausableConfig: "Token transfers can be paused",
};

export const explorer = {
  token: (mint: string) => `https://solscan.io/token/${mint}`,
  account: (a: string) => `https://solscan.io/account/${a}`,
};
