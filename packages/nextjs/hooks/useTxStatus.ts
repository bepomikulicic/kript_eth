import { useEffect, useRef, useState } from "react";
import type { Hash } from "viem";
import { getParsedError } from "~~/utils/scaffold-eth";

/**
 * Lifecycle of a write as the UI shows it. A tx is only "confirmed" after its receipt succeeded,
 * never right after the wallet returns a hash.
 * Future: Safe adds "awaitingSafeSignatures" (it returns a safeTxHash, not a tx hash, until enough owners sign).
 */
export type TxStatus = "idle" | "awaitingSignature" | "pending" | "confirmed" | "failed";

type WriteState = {
  isMining: boolean;
  data?: Hash;
  reset: () => void;
};

type TxResult = {
  status: "idle" | "confirmed" | "failed";
  hash?: Hash;
  error?: string;
};

/**
 * Derives a TxStatus from a useScaffoldWriteContract result.
 * Its writeContractAsync resolves only after the receipt, while `data` holds the hash as soon as the wallet returns it.
 */
export const useTxStatus = (write: WriteState) => {
  const [result, setResult] = useState<TxResult>({ status: "idle" });
  const latestHash = useRef<Hash | undefined>(undefined);

  useEffect(() => {
    latestHash.current = write.data;
  }, [write.data]);

  const status: TxStatus = write.isMining ? (write.data ? "pending" : "awaitingSignature") : result.status;

  const track = async (send: () => Promise<Hash | undefined>) => {
    // Clear the previous hash so a new tx never shows the old one while it is being simulated or signed.
    write.reset();
    setResult({ status: "idle" });
    try {
      const hash = await send();
      // undefined means the hook bailed out before sending (wallet not connected, wrong network) and already notified.
      setResult(hash ? { status: "confirmed", hash } : { status: "idle" });
      return hash;
    } catch (error) {
      setResult({ status: "failed", hash: latestHash.current, error: getParsedError(error) });
    }
  };

  return {
    status,
    hash: write.isMining ? write.data : result.hash,
    error: result.error,
    isBusy: write.isMining,
    track,
  };
};
