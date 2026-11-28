import { VaultDashboard } from "./_components/VaultDashboard";
import type { NextPage } from "next";
import { getMetadata } from "~~/utils/scaffold-eth/getMetadata";

export const metadata = getMetadata({
  title: "Vault",
  description: "Deposit and withdraw ETH from the Vault contract",
});

const VaultPage: NextPage = () => {
  return (
    <div className="flex flex-col items-center grow px-4 py-10">
      <VaultDashboard />
    </div>
  );
};

export default VaultPage;
