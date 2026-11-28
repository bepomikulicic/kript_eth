"use client";

import { Address } from "@scaffold-ui/components";
import { formatEther } from "viem";
import { useScaffoldEventHistory, useTargetNetwork } from "~~/hooks/scaffold-eth";

export const VaultEvents = () => {
  const { targetNetwork } = useTargetNetwork();
  // useScaffoldEventHistory is deprecated for production (getLogs load on public RPCs). It is fine for local/Sepolia
  // QA; switch to an indexer (e.g. ponder) before mainnet.
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- acceptable for local and Sepolia, see above
  const { data: deposits, isLoading: depositsLoading } = useScaffoldEventHistory({
    contractName: "Vault",
    eventName: "Deposited",
    watch: true,
  });
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- acceptable for local and Sepolia, see above
  const { data: withdrawals, isLoading: withdrawalsLoading } = useScaffoldEventHistory({
    contractName: "Vault",
    eventName: "Withdrawn",
    watch: true,
  });

  const rows = [
    ...(deposits ?? []).map(event => ({ kind: "Deposit" as const, event })),
    ...(withdrawals ?? []).map(event => ({ kind: "Withdraw" as const, event })),
  ].sort((a, b) => {
    const byBlock = Number((b.event.blockNumber ?? 0n) - (a.event.blockNumber ?? 0n));
    return byBlock !== 0 ? byBlock : (b.event.logIndex ?? 0) - (a.event.logIndex ?? 0);
  });

  return (
    <div className="card bg-base-100 shadow-md">
      <div className="card-body">
        <h2 className="card-title">Activity</h2>
        {depositsLoading || withdrawalsLoading ? (
          <span className="loading loading-dots" />
        ) : rows.length === 0 ? (
          <p className="m-0 opacity-70">No deposits or withdrawals yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table table-sm">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Account</th>
                  <th>Amount</th>
                  <th>Block</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(({ kind, event }) => (
                  <tr key={`${event.transactionHash}-${event.logIndex}`}>
                    <td>
                      <span className={`badge badge-sm ${kind === "Deposit" ? "badge-success" : "badge-info"}`}>
                        {kind}
                      </span>
                    </td>
                    <td>
                      <Address address={event.args.account} chain={targetNetwork} size="sm" />
                    </td>
                    <td>{formatEther(event.args.amount ?? 0n)} ETH</td>
                    <td>{event.blockNumber?.toString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
