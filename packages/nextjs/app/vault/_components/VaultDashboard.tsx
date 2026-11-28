"use client";

import { Address, Balance } from "@scaffold-ui/components";
import { formatEther, isAddressEqual } from "viem";
import type { Address as AddressType } from "viem";
import { useAccount } from "wagmi";
import { AcceptOwnershipPanel, AdminPanel } from "~~/app/vault/_components/AdminPanel";
import { UserPanel } from "~~/app/vault/_components/UserPanel";
import { VaultEvents } from "~~/app/vault/_components/VaultEvents";
import { useDeployedContractInfo, useScaffoldReadContract, useTargetNetwork } from "~~/hooks/scaffold-eth";

const isSameAddress = (a?: AddressType, b?: AddressType) => Boolean(a && b && isAddressEqual(a, b));

export const VaultDashboard = () => {
  const { address: account } = useAccount();
  const { targetNetwork } = useTargetNetwork();
  const { data: vaultInfo, isLoading: vaultInfoLoading } = useDeployedContractInfo({ contractName: "Vault" });

  // Ownership comes from chain reads (refreshed on new blocks), so the admin view follows ownership transfers.
  const { data: owner } = useScaffoldReadContract({ contractName: "Vault", functionName: "owner" });
  const { data: pendingOwner } = useScaffoldReadContract({ contractName: "Vault", functionName: "pendingOwner" });
  const { data: paused } = useScaffoldReadContract({ contractName: "Vault", functionName: "paused" });
  const { data: totalDeposits } = useScaffoldReadContract({ contractName: "Vault", functionName: "totalDeposits" });

  if (vaultInfoLoading) {
    return <span className="loading loading-spinner loading-lg" />;
  }

  if (!vaultInfo) {
    return (
      <div className="alert alert-warning max-w-xl">
        Vault is not deployed on {targetNetwork.name}. Run <code>yarn deploy</code> (or check
        NEXT_PUBLIC_TARGET_NETWORK).
      </div>
    );
  }

  const isOwner = isSameAddress(account, owner);
  const isPendingOwner = isSameAddress(account, pendingOwner);

  return (
    <div className="flex flex-col gap-6 w-full max-w-3xl">
      <div className="card bg-base-100 shadow-md">
        <div className="card-body gap-2">
          <h1 className="card-title text-3xl">Vault</h1>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
            <span className="flex items-center gap-2">
              Contract: <Address address={vaultInfo.address} chain={targetNetwork} size="sm" />
            </span>
            <span className="flex items-center gap-2">
              Owner: <Address address={owner} chain={targetNetwork} size="sm" />
            </span>
            <span className="flex items-center gap-2">
              Held: <Balance address={vaultInfo.address} chain={targetNetwork} />
            </span>
            <span>Total deposits: {totalDeposits === undefined ? "…" : `${formatEther(totalDeposits)} ETH`}</span>
          </div>
        </div>
      </div>

      <UserPanel account={account} paused={Boolean(paused)} />
      {isOwner && <AdminPanel paused={Boolean(paused)} />}
      {isPendingOwner && <AcceptOwnershipPanel />}
      <VaultEvents />
    </div>
  );
};
