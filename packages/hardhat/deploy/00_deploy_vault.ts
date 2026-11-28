import "dotenv/config";
import { getAddress, isAddress } from "ethers";
import { deployScript, artifacts } from "../rocketh/deploy.js";

/**
 * Deploys Vault. The owner comes from OWNER_ADDRESS (EOA or smart contract wallet such as a Safe)
 * and falls back to the deployer when it is not set.
 */
export default deployScript(
  async env => {
    const { deployer } = env.namedAccounts;

    const ownerFromEnv = process.env.OWNER_ADDRESS?.trim();
    if (ownerFromEnv && !isAddress(ownerFromEnv)) {
      throw new Error(`OWNER_ADDRESS "${ownerFromEnv}" is not a valid address`);
    }
    const owner = ownerFromEnv ? (getAddress(ownerFromEnv) as `0x${string}`) : deployer;
    console.log(`🔑 Vault owner: ${owner}${ownerFromEnv ? " (OWNER_ADDRESS)" : " (deployer)"}`);

    const vault = await env.deploy("Vault", {
      account: deployer,
      artifact: artifacts.Vault,
      args: [owner],
    });

    const onChainOwner = await env.read(vault, { functionName: "owner" });
    if (getAddress(onChainOwner) !== getAddress(owner)) {
      throw new Error(`Vault owner mismatch: expected ${owner}, got ${onChainOwner}`);
    }
  },
  { tags: ["Vault"] },
);
