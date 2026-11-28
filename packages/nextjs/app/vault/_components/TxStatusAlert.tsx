import type { Hash } from "viem";
import type { TxStatus } from "~~/hooks/useTxStatus";
import { getBlockExplorerTxLink } from "~~/utils/scaffold-eth";

type TxStatusAlertProps = {
  status: TxStatus;
  hash?: Hash;
  error?: string;
  chainId: number;
};

const STATUS_VIEW: Record<Exclude<TxStatus, "idle">, { className: string; label: string; spinner?: boolean }> = {
  awaitingSignature: { className: "alert-info", label: "Waiting for wallet confirmation…", spinner: true },
  pending: { className: "alert-warning", label: "Transaction sent, waiting to be mined…", spinner: true },
  confirmed: { className: "alert-success", label: "Transaction confirmed" },
  failed: { className: "alert-error", label: "Transaction failed" },
};

export const TxStatusAlert = ({ status, hash, error, chainId }: TxStatusAlertProps) => {
  if (status === "idle") return null;

  const view = STATUS_VIEW[status];
  const explorerLink = hash ? getBlockExplorerTxLink(chainId, hash) : "";

  return (
    <div role="status" className={`alert ${view.className} alert-soft text-sm py-2`}>
      {view.spinner && <span className="loading loading-spinner loading-sm" />}
      <div className="flex flex-col min-w-0">
        <span className="font-semibold">{view.label}</span>
        {error && <span className="break-words">{error}</span>}
        {hash &&
          (explorerLink ? (
            <a href={explorerLink} target="_blank" rel="noreferrer" className="link font-mono truncate">
              {hash}
            </a>
          ) : (
            <span className="font-mono truncate">{hash}</span>
          ))}
      </div>
    </div>
  );
};
