"use client";

import { useState } from "react";
import { AddressInput, EtherInput } from "@scaffold-ui/components";
import { isAddress, parseEther } from "viem";
import { TxStatusAlert } from "~~/app/vault/_components/TxStatusAlert";
import { useScaffoldWriteContract, useTargetNetwork } from "~~/hooks/scaffold-eth";
import { useTxStatus } from "~~/hooks/useTxStatus";
import { notification } from "~~/utils/scaffold-eth";

/**
 * Owner-only actions. Visibility is a UX convenience; the contract's onlyOwner is what enforces access.
 */
export const AdminPanel = ({ paused }: { paused: boolean }) => {
  const { targetNetwork } = useTargetNetwork();
  const [maxDepositValue, setMaxDepositValue] = useState("");
  const [newOwner, setNewOwner] = useState("");

  const write = useScaffoldWriteContract({ contractName: "Vault" });
  const tx = useTxStatus(write);

  const togglePause = () => tx.track(() => write.writeContractAsync({ functionName: paused ? "unpause" : "pause" }));

  const setMaxDeposit = () => {
    let newMax: bigint;
    try {
      newMax = parseEther(maxDepositValue || "0");
    } catch {
      notification.warning("Enter a valid amount (0 removes the limit)");
      return;
    }
    return tx.track(() => write.writeContractAsync({ functionName: "setMaxDepositPerAccount", args: [newMax] }));
  };

  const transferOwnership = () => {
    if (!isAddress(newOwner)) {
      notification.warning("Enter a valid address");
      return;
    }
    return tx.track(() => write.writeContractAsync({ functionName: "transferOwnership", args: [newOwner] }));
  };

  return (
    <div className="card bg-base-100 shadow-md border border-warning">
      <div className="card-body gap-4">
        <h2 className="card-title">
          Admin <span className="badge badge-warning badge-sm">owner only</span>
        </h2>

        <div className="flex items-center gap-3">
          <span>
            Status:{" "}
            <span className={`badge ${paused ? "badge-error" : "badge-success"}`}>{paused ? "Paused" : "Active"}</span>
          </span>
          <button className="btn btn-sm btn-warning" disabled={tx.isBusy} onClick={togglePause}>
            {paused ? "Unpause" : "Pause"}
          </button>
        </div>

        <fieldset className="fieldset">
          <legend className="fieldset-legend">Max balance per account (0 = no limit)</legend>
          <EtherInput
            name="maxDeposit"
            placeholder="Amount"
            disabled={tx.isBusy}
            onValueChange={({ valueInEth }) => setMaxDepositValue(valueInEth)}
          />
          <button className="btn btn-sm btn-outline" disabled={tx.isBusy} onClick={setMaxDeposit}>
            Set limit
          </button>
        </fieldset>

        <fieldset className="fieldset">
          <legend className="fieldset-legend">Transfer ownership (new owner must accept)</legend>
          <AddressInput name="newOwner" placeholder="New owner address" value={newOwner} onChange={setNewOwner} />
          <button className="btn btn-sm btn-outline" disabled={tx.isBusy} onClick={transferOwnership}>
            Start transfer
          </button>
        </fieldset>

        <TxStatusAlert status={tx.status} hash={tx.hash} error={tx.error} chainId={targetNetwork.id} />
      </div>
    </div>
  );
};

/** Shown to the pending owner (EOA or a smart contract wallet such as a Safe) to complete Ownable2Step. */
export const AcceptOwnershipPanel = () => {
  const { targetNetwork } = useTargetNetwork();
  const write = useScaffoldWriteContract({ contractName: "Vault" });
  const tx = useTxStatus(write);

  return (
    <div className="card bg-base-100 shadow-md border border-info">
      <div className="card-body gap-3">
        <h2 className="card-title">Pending ownership</h2>
        <p className="m-0">You have been proposed as the new owner of this vault.</p>
        <button
          className="btn btn-info"
          disabled={tx.isBusy}
          onClick={() => tx.track(() => write.writeContractAsync({ functionName: "acceptOwnership" }))}
        >
          Accept ownership
        </button>
        <TxStatusAlert status={tx.status} hash={tx.hash} error={tx.error} chainId={targetNetwork.id} />
      </div>
    </div>
  );
};
