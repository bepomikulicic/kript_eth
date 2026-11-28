import * as chains from "viem/chains";

export type ScaffoldConfig = {
  targetNetworks: readonly chains.Chain[];
  pollingInterval: number;
  alchemyApiKey: string;
  rpcOverrides?: Record<number, string>;
  walletConnectProjectId: string;
  burnerWalletMode: "localNetworksOnly" | "allNetworks" | "disabled";
};

export const DEFAULT_ALCHEMY_API_KEY = "IZYEU2cWBgnFmgiTAgpWD";

// Selected with NEXT_PUBLIC_TARGET_NETWORK. A local Sepolia fork keeps chainId 31337, so it uses "local".
const TARGET_NETWORKS = {
  local: [chains.hardhat],
  sepolia: [chains.sepolia],
} as const;

type TargetNetworkKey = keyof typeof TARGET_NETWORKS;

const isTargetNetworkKey = (key: string): key is TargetNetworkKey => Object.hasOwn(TARGET_NETWORKS, key);

// NEXT_PUBLIC_* vars must be referenced literally so Next.js can inline them into the client bundle.
const targetNetworkKey = process.env.NEXT_PUBLIC_TARGET_NETWORK || "local";
if (!isTargetNetworkKey(targetNetworkKey)) {
  throw new Error(
    `Invalid NEXT_PUBLIC_TARGET_NETWORK "${targetNetworkKey}". Expected one of: ${Object.keys(TARGET_NETWORKS).join(", ")}`,
  );
}

const sepoliaRpcUrl = process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL;

const scaffoldConfig = {
  // The networks on which your DApp is live
  targetNetworks: TARGET_NETWORKS[targetNetworkKey],

  // The interval at which your front-end polls the RPC servers for new data
  // it has no effect if you only target the local network (default is 4000)
  pollingInterval: 3000,

  // This is ours Alchemy's default API key.
  // You can get your own at https://dashboard.alchemyapi.io
  // It's recommended to store it in an env variable:
  // .env.local for local testing, and in the Vercel/system env config for live apps.
  alchemyApiKey: process.env.NEXT_PUBLIC_ALCHEMY_API_KEY || DEFAULT_ALCHEMY_API_KEY,

  // If you want to use a different RPC for a specific network, you can add it here.
  // The key is the chain ID, and the value is the HTTP RPC URL
  // NEXT_PUBLIC_SEPOLIA_RPC_URL ends up in the browser bundle: use a key restricted to your domain.
  rpcOverrides: (sepoliaRpcUrl ? { [chains.sepolia.id]: sepoliaRpcUrl } : {}) as Record<number, string>,

  // This is ours WalletConnect's default project ID.
  // You can get your own at https://cloud.walletconnect.com
  // It's recommended to store it in an env variable:
  // .env.local for local testing, and in the Vercel/system env config for live apps.
  walletConnectProjectId: process.env.NEXT_PUBLIC_WALLET_CONNECT_PROJECT_ID || "3a8170812b534d0ff9d794f19a901d64",

  // Configure Burner Wallet visibility:
  // - "localNetworksOnly": only show when all target networks are local (hardhat/anvil)
  // - "allNetworks": show on any configured target networks
  // - "disabled": completely disable
  burnerWalletMode: "localNetworksOnly",
} as const satisfies ScaffoldConfig;

export default scaffoldConfig;
