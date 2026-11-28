import { expect } from "chai";
import { network } from "hardhat";
import { parseEther } from "ethers";
import { forkBlockNumber, sepoliaRpcUrl } from "../hardhat.config.js";
import type { Abi_Vault } from "../generated/abis/Vault.js";
import { loadAndExecuteDeploymentsFromFiles } from "../rocketh/environment.js";

// Opt-in via `yarn test:fork` (sets FORK_TESTS=true): it needs a live Sepolia RPC, so plain `yarn test`
// stays fast and offline-friendly even when SEPOLIA_RPC_URL is set in .env for deploys.
const runForkTests = process.env.FORK_TESTS === "true";

// Arachnid's deterministic CREATE2 deployer exists on Sepolia, so code here proves we read real chain state.
const CREATE2_DEPLOYER = "0x4e59b44847b379578588920cA78FbF26c0B4956C";

(runForkTests ? describe : describe.skip)("Vault on a Sepolia fork", function () {
  this.timeout(120_000);

  it("deploys with OWNER_ADDRESS and runs the deposit / withdraw / pause flow", async function () {
    const { provider, ethers } = await network.create({
      network: "hardhat",
      override: {
        forking: {
          enabled: true,
          url: sepoliaRpcUrl,
          ...(forkBlockNumber !== undefined ? { blockNumber: forkBlockNumber } : {}),
        },
      },
    });

    expect(await ethers.provider.getCode(CREATE2_DEPLOYER)).to.not.equal("0x");
    expect(await ethers.provider.getBlockNumber()).to.be.greaterThan(1_000_000);

    const [, admin, user] = await ethers.getSigners();

    const previousOwnerEnv = process.env.OWNER_ADDRESS;
    process.env.OWNER_ADDRESS = admin.address;
    let env;
    try {
      env = await loadAndExecuteDeploymentsFromFiles({ provider });
    } finally {
      if (previousOwnerEnv === undefined) delete process.env.OWNER_ADDRESS;
      else process.env.OWNER_ADDRESS = previousOwnerEnv;
    }

    const { address, abi } = env.get<Abi_Vault>("Vault");
    const vaultAsUser = await ethers.getContractAt(abi, address, user);
    const vaultAsAdmin = await ethers.getContractAt(abi, address, admin);

    expect(await vaultAsUser.owner()).to.equal(admin.address);

    await (await vaultAsUser.deposit({ value: parseEther("1") })).wait();
    expect(await vaultAsUser.balanceOf(user.address)).to.equal(parseEther("1"));

    await (await vaultAsAdmin.pause()).wait();
    await expect(vaultAsUser.withdraw(parseEther("1"))).to.be.revertedWithCustomError(vaultAsUser, "EnforcedPause");
    await (await vaultAsAdmin.unpause()).wait();

    await expect(vaultAsUser.withdraw(parseEther("1"))).to.changeEtherBalances(
      ethers,
      [user, address],
      [parseEther("1"), -parseEther("1")],
    );
    expect(await vaultAsUser.totalDeposits()).to.equal(0n);
  });
});
