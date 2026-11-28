import { expect } from "chai";
import { network } from "hardhat";
import { parseEther } from "ethers";
import type { Abi_Vault } from "../generated/abis/Vault.js";
import { loadAndExecuteDeploymentsFromFiles } from "../rocketh/environment.js";

const { provider, networkHelpers, ethers } = await network.create();

async function deployFixture() {
  const env = await loadAndExecuteDeploymentsFromFiles({ provider });
  const { address, abi } = env.get<Abi_Vault>("Vault");
  const [deployer, alice, bob] = await ethers.getSigners();
  const vault = await ethers.getContractAt(abi, address);
  // Signer-bound instances keep the ABI types (Contract.connect() returns an untyped BaseContract).
  const vaultAs = (signer: typeof alice) => ethers.getContractAt(abi, address, signer);
  return { vault, vaultAs, deployer, alice, bob };
}

describe("Vault", function () {
  describe("Deployment", function () {
    it("sets the deployer as owner when OWNER_ADDRESS is not set", async function () {
      const { vault, deployer } = await networkHelpers.loadFixture(deployFixture);
      expect(await vault.owner()).to.equal(deployer.address);
      expect(await vault.paused()).to.equal(false);
      expect(await vault.maxDepositPerAccount()).to.equal(0n);
    });
  });

  describe("Deposit", function () {
    it("credits the caller and emits Deposited", async function () {
      const { vault, vaultAs, alice } = await networkHelpers.loadFixture(deployFixture);
      const amount = parseEther("1");

      await expect((await vaultAs(alice)).deposit({ value: amount }))
        .to.emit(vault, "Deposited")
        .withArgs(alice.address, amount, amount);

      expect(await vault.balanceOf(alice.address)).to.equal(amount);
      expect(await vault.totalDeposits()).to.equal(amount);
    });

    it("reverts on zero amount", async function () {
      const { vault, vaultAs, alice } = await networkHelpers.loadFixture(deployFixture);
      await expect((await vaultAs(alice)).deposit({ value: 0 })).to.be.revertedWithCustomError(vault, "ZeroAmount");
    });

    it("enforces the per-account cap, including exactly at the cap", async function () {
      const { vault, vaultAs, alice } = await networkHelpers.loadFixture(deployFixture);
      await vault.setMaxDepositPerAccount(parseEther("1"));

      await (await vaultAs(alice)).deposit({ value: parseEther("1") });
      await expect((await vaultAs(alice)).deposit({ value: 1n }))
        .to.be.revertedWithCustomError(vault, "DepositLimitExceeded")
        .withArgs(parseEther("1") + 1n, parseEther("1"));
    });

    it("rejects plain ETH transfers without calling deposit()", async function () {
      const { vault, alice } = await networkHelpers.loadFixture(deployFixture);
      await expect(alice.sendTransaction({ to: await vault.getAddress(), value: 1n })).to.be.revert(ethers);
    });
  });

  describe("Withdraw", function () {
    it("sends ETH back and emits Withdrawn", async function () {
      const { vault, vaultAs, alice } = await networkHelpers.loadFixture(deployFixture);
      await (await vaultAs(alice)).deposit({ value: parseEther("2") });

      const tx = (await vaultAs(alice)).withdraw(parseEther("0.5"));
      await expect(tx).to.emit(vault, "Withdrawn").withArgs(alice.address, parseEther("0.5"), parseEther("1.5"));
      await expect(tx).to.changeEtherBalances(ethers, [alice, vault], [parseEther("0.5"), -parseEther("0.5")]);
      expect(await vault.totalDeposits()).to.equal(parseEther("1.5"));
    });

    it("reverts on zero amount and on more than the balance", async function () {
      const { vault, vaultAs, alice, bob } = await networkHelpers.loadFixture(deployFixture);
      await (await vaultAs(alice)).deposit({ value: 100n });

      await expect((await vaultAs(alice)).withdraw(0)).to.be.revertedWithCustomError(vault, "ZeroAmount");
      await expect((await vaultAs(alice)).withdraw(101n))
        .to.be.revertedWithCustomError(vault, "InsufficientBalance")
        .withArgs(100n, 101n);
      // Bob cannot touch Alice's funds.
      await expect((await vaultAs(bob)).withdraw(1n))
        .to.be.revertedWithCustomError(vault, "InsufficientBalance")
        .withArgs(0n, 1n);
    });
  });

  describe("Access control", function () {
    it("only the owner can pause, unpause and set the cap", async function () {
      const { vault, vaultAs, alice } = await networkHelpers.loadFixture(deployFixture);

      const asAlice = await vaultAs(alice);
      for (const call of [() => asAlice.pause(), () => asAlice.unpause(), () => asAlice.setMaxDepositPerAccount(1n)]) {
        await expect(call()).to.be.revertedWithCustomError(vault, "OwnableUnauthorizedAccount").withArgs(alice.address);
      }
    });

    it("emits MaxDepositPerAccountUpdated", async function () {
      const { vault } = await networkHelpers.loadFixture(deployFixture);
      await expect(vault.setMaxDepositPerAccount(5n)).to.emit(vault, "MaxDepositPerAccountUpdated").withArgs(0n, 5n);
    });

    it("transfers ownership in two steps", async function () {
      const { vault, vaultAs, deployer, alice } = await networkHelpers.loadFixture(deployFixture);

      await expect(vault.transferOwnership(alice.address))
        .to.emit(vault, "OwnershipTransferStarted")
        .withArgs(deployer.address, alice.address);
      expect(await vault.owner()).to.equal(deployer.address);
      expect(await vault.pendingOwner()).to.equal(alice.address);

      await expect((await vaultAs(alice)).acceptOwnership())
        .to.emit(vault, "OwnershipTransferred")
        .withArgs(deployer.address, alice.address);
      expect(await vault.owner()).to.equal(alice.address);
    });

    it("only the pending owner can accept ownership", async function () {
      const { vault, vaultAs, alice, bob } = await networkHelpers.loadFixture(deployFixture);
      await vault.transferOwnership(alice.address);
      await expect((await vaultAs(bob)).acceptOwnership())
        .to.be.revertedWithCustomError(vault, "OwnableUnauthorizedAccount")
        .withArgs(bob.address);
    });

    it("cannot renounce ownership", async function () {
      const { vault, vaultAs, alice } = await networkHelpers.loadFixture(deployFixture);
      await expect(vault.renounceOwnership()).to.be.revertedWithCustomError(vault, "RenounceOwnershipDisabled");
      await expect((await vaultAs(alice)).renounceOwnership()).to.be.revertedWithCustomError(
        vault,
        "OwnableUnauthorizedAccount",
      );
    });
  });

  describe("Pause", function () {
    it("blocks deposit and withdraw while paused and restores them after unpause", async function () {
      const { vault, vaultAs, deployer, alice } = await networkHelpers.loadFixture(deployFixture);
      await (await vaultAs(alice)).deposit({ value: 10n });

      await expect(vault.pause()).to.emit(vault, "Paused").withArgs(deployer.address);
      await expect((await vaultAs(alice)).deposit({ value: 1n })).to.be.revertedWithCustomError(vault, "EnforcedPause");
      await expect((await vaultAs(alice)).withdraw(1n)).to.be.revertedWithCustomError(vault, "EnforcedPause");
      await expect(vault.pause()).to.be.revertedWithCustomError(vault, "EnforcedPause");

      await expect(vault.unpause()).to.emit(vault, "Unpaused").withArgs(deployer.address);
      await expect(vault.unpause()).to.be.revertedWithCustomError(vault, "ExpectedPause");
      await expect((await vaultAs(alice)).withdraw(10n))
        .to.emit(vault, "Withdrawn")
        .withArgs(alice.address, 10n, 0n);
    });
  });
});
