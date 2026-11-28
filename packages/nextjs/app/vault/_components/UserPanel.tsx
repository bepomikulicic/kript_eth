"use client";

import { useState } from "react";
import { EtherInput } from "@scaffold-ui/components";
import { formatEther, parseEther } from "viem";
import type { Address } from "viem";
import { TxStatusAlert } from "~~/app/vault/_components/TxStatusAlert";
import { useScaffoldReadContract, useScaffoldWriteContract, useTargetNetwork } from "~~/hooks/scaffold-eth";
import { useTxStatus } from "~~/hooks/useTxStatus";
import { notification } from "~~/utils/scaffold-eth";

const parseAmount = (value: string) => {
  try {
    const amount = parseEther(value || "0");
    return amount > 0n ? amount : undefined;
  } catch {
    return undefined;
  }
};

export const UserPanel = ({ account, paused }: { account?: Address; paused: boolean }) => {
  const { targetNetwork } = useTargetNetwork();
  const [depositValue, setDepositValue] = useState("");
  const [withdrawValue, setWithdrawValue] = useState("");
  // Remounts the uncontrolled EtherInputs to clear them after a confirmed tx.
  const [formKey, setFormKey] = useState(0);

  const { data: balance } = useScaffoldReadContract({
    contractName: "Vault",
    functionName: "balanceOf",
    args: [account],
    query: { enabled: Boolean(account) },
  });
  const { data: maxDeposit } = useScaffoldReadContract({ contractName: "Vault", functionName: "maxDepositPerAccount" });

  const write = useScaffoldWriteContract({ contractName: "Vault" });
  const tx = useTxStatus(write);

  const submit = async (action: "deposit" | "withdraw") => {
    const amount = parseAmount(action === "deposit" ? depositValue : withdrawValue);
    if (!amount) {
      notification.warning("Enter an amount greater than 0");
      return;
    }

    const hash = await tx.track(() =>
      action === "deposit"
        ? write.writeContractAsync({ functionName: "deposit", value: amount })
        : write.writeContractAsync({ functionName: "withdraw", args: [amount] }),
    );
    if (hash) {
      setDepositValue("");
      setWithdrawValue("");
      setFormKey(key => key + 1);
    }
  };

  const disabled = !account || paused || tx.isBusy;

  return (
    <div className="card bg-base-100 shadow-md">
      <div className="card-body gap-4">
        <h2 className="card-title">Your vault</h2>

        <div className="stats stats-vertical sm:stats-horizontal bg-base-200">
          <div className="stat">
            <div className="stat-title">Your balance</div>
            <div className="stat-value text-2xl">{account ? `${formatEther(balance ?? 0n)} ETH` : "—"}</div>
          </div>
          <div className="stat">
            <div className="stat-title">Max per account</div>
            <div className="stat-value text-2xl">
              {maxDeposit === undefined ? "…" : maxDeposit === 0n ? "No limit" : `${formatEther(maxDeposit)} ETH`}
            </div>
          </div>
        </div>

        {!account && <div className="alert alert-soft">Connect a wallet to deposit or withdraw.</div>}
        {paused && <div className="alert alert-warning alert-soft">The vault is paused by the owner.</div>}

        <div key={formKey} className="grid gap-4 sm:grid-cols-2">
          <fieldset className="fieldset">
            <legend className="fieldset-legend">Deposit</legend>
            <EtherInput
              name="deposit"
              placeholder="Amount"
              disabled={disabled}
              onValueChange={({ valueInEth }) => setDepositValue(valueInEth)}
            />
            <button className="btn btn-primary" disabled={disabled} onClick={() => submit("deposit")}>
              Deposit
            </button>
          </fieldset>

          <fieldset className="fieldset">
            <legend className="fieldset-legend">Withdraw</legend>
            <EtherInput
              name="withdraw"
              placeholder="Amount"
              disabled={disabled}
              onValueChange={({ valueInEth }) => setWithdrawValue(valueInEth)}
            />
            <button className="btn btn-secondary" disabled={disabled} onClick={() => submit("withdraw")}>
              Withdraw
            </button>
          </fieldset>
        </div>

        <TxStatusAlert status={tx.status} hash={tx.hash} error={tx.error} chainId={targetNetwork.id} />
      </div>
    </div>
  );
};
